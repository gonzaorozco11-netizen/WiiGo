"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import { obtenerSesionConPermisos, tienePermiso, PERMISOS } from "@/lib/permisos";
import type { SupabaseClient } from "@supabase/supabase-js";
import { transferenciasPendientes } from "@/lib/transferenciasPendientes";
import { after } from "next/server";
import { mandarResumenDeTurno, turnoDeCierre } from "@/lib/resumenTurno";
import { vueltosSinDevolver, faltaSqlVueltoEmpleado, AVISO_FALTA_SQL_VUELTO_EMPLEADO, type VueltoAlEquipo } from "@/lib/vueltoEmpleado";
import { moverSaldo, saldoDe } from "@/lib/saldoFavor";

const pesosAr = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

async function usuarioActual() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return session?.nombre ?? null;
}

async function sesionActual() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return session ? { idUsuario: session.sub as string, nombre: (session.nombre as string) ?? null } : null;
}

/** Administración: puede cerrar la caja de cualquiera, recontar sobres y cambiar el fondo de cambio. */
async function puedeAdministrarCaja() {
  return tienePermiso(await obtenerSesionConPermisos(), PERMISOS.VER_CAJA_ADMIN);
}

/** Si el error es porque todavía no se corrió sql/llamados-y-caja.sql. */
const faltaColumna = (mensaje: string) => /column|schema cache|does not exist/i.test(mensaje);

const BUCKET_ARQUEOS = "arqueos-caja";

/** Sube la foto del arqueo (data:image/jpeg;base64,...). Crea el depósito la primera vez. */
async function subirFotoArqueo(supabase: SupabaseClient, idTurno: string, foto: string) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(foto);
  if (!m) return { path: null, error: "La foto no se pudo leer. Sacala de nuevo." };
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > 6_000_000) return { path: null, error: "La foto es demasiado grande." };
  const path = `${idTurno}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
  const subir = () => supabase.storage.from(BUCKET_ARQUEOS).upload(path, buffer, { upsert: true, contentType: `image/${m[1]}` });
  let { error } = await subir();
  if (error && /not found|bucket/i.test(error.message)) {
    await supabase.storage.createBucket(BUCKET_ARQUEOS, { public: false });
    ({ error } = await subir());
  }
  return error ? { path: null, error: `No se pudo guardar la foto: ${error.message}` } : { path, error: null };
}

// Usado por POS y Cobros en Efectivo para saber a qué turno estampar una
// venta que se está cobrando ahora mismo. Si no hay ninguno abierto,
// devuelve null y esos módulos rechazan la venta — no se puede cobrar
// sin un turno de caja abierto en ese local.
export async function turnoAbiertoDeLocal(supabase: SupabaseClient, idLocal: string) {
  const { data } = await supabase
    .from("turnos")
    .select("id_turno")
    .eq("id_local", idLocal)
    .eq("estado", "ABIERTO")
    .maybeSingle();
  return data?.id_turno ?? null;
}

// Next.js redacta en producción el mensaje de un Error tirado desde una
// Server Action (queda solo un digest genérico en el navegador) — por eso
// esta función no throwea para errores esperables: devuelve { error }.
//
// cambioEsperado: lo que tenía que tener el sobre de cambio. Si se abre con
// otro monto queda registrado, y administración lo ve.
export async function abrirTurno(idLocal: string, montoInicial: number, cambioEsperado?: number): Promise<{ error: string | null }> {
  if (montoInicial < 0) return { error: "El fondo inicial no puede ser negativo" };

  try {
    const supabase = getSupabaseServerClient();
    const existente = await turnoAbiertoDeLocal(supabase, idLocal);
    if (existente) return { error: "Ya hay un turno abierto en este local — cerralo antes de abrir uno nuevo." };

    const sesion = await sesionActual();
    const base = {
      id_local: idLocal,
      usuario_apertura: sesion?.nombre ?? null,
      monto_inicial_efectivo: montoInicial,
      estado: "ABIERTO",
    };
    let { error } = await supabase.from("turnos").insert({
      ...base,
      id_usuario_apertura: sesion?.idUsuario ?? null,
      cambio_esperado: cambioEsperado ?? null,
    });
    if (error && faltaColumna(error.message)) ({ error } = await supabase.from("turnos").insert(base));
    if (error) {
      // El índice único de un solo turno abierto por local.
      if (/duplicate|unique/i.test(error.message)) return { error: "Ya hay un turno abierto en este local — cerralo antes de abrir uno nuevo." };
      return { error: friendlyDbError(error) };
    }

    revalidatePath("/turnos");
    revalidatePath("/ficha-asistencia");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo abrir el turno" };
  }
}

// El arqueo cuenta PLATA QUE PASÓ POR EL CAJÓN, no ventas válidas. Son dos
// preguntas distintas y confundirlas descuadra la caja:
//
//   PAGADA   entró la plata y ahí sigue.
//   ANULADA  entró la plata igual —se cobró en este turno— y después salió
//            por el reintegro, que se resta más abajo. Si no se cuenta la
//            entrada pero sí la salida, el cajón cierra con un faltante del
//            tamaño de la venta anulada.
//
// Una pendiente de Self Checkout que nadie confirmó no estampa turno, así que
// no entra por ningún lado: ahí no hubo plata.
//
// El vuelto se registra como salida aparte: total_cobrado es lo que el
// cliente entregó en mano (bruto), total es lo que realmente queda en la
// venta (neto) — la diferencia es el vuelto que salió de la caja.
async function resumenTurno(supabase: SupabaseClient, idTurno: string) {
  const { data: ventas, error } = await supabase
    .from("ventas")
    .select("*")
    .eq("id_turno", idTurno)
    .in("estado", ["PAGADA", "ANULADA"]);
  if (error) throw new Error(friendlyDbError(error));

  // Lo que se devolvió por Mercado Pago de las ventas de este turno: el renglón
  // «Mercado Pago» es lo que entró menos lo que volvió a salir por ahí
  // (Gonzalo, 16/11). Una venta anulada y devuelta por transferencia da $0.
  const idsMp = (ventas ?? []).filter((v) => v.medio_pago !== "EFECTIVO" && v.medio_pago !== "POSNET").map((v) => v.id_venta as string);
  const { data: devueltoMp } = idsMp.length
    ? await supabase.from("devoluciones").select("monto_devuelto").in("id_venta", idsMp).eq("medio", "MERCADO_PAGO")
    : { data: [] as { monto_devuelto: number | null }[] };
  const totalDevueltoMp = (devueltoMp ?? []).reduce((a, d) => a + (Number(d.monto_devuelto) || 0), 0);

  // El posnet va aparte de Mercado Pago: se controla contra el cierre de lote
  // del aparato, separado en débito y crédito (lo que marcó la cajera).
  const idsPagoPosnet = (ventas ?? []).filter((v) => v.medio_pago === "POSNET" && v.id_pago).map((v) => v.id_pago as string);
  const formaPorPago = new Map<string, string>();
  if (idsPagoPosnet.length > 0) {
    const { data: pagos } = await supabase.from("pagos").select("id_pago, forma_pago_cliente").in("id_pago", idsPagoPosnet);
    for (const p of pagos ?? []) formaPorPago.set(p.id_pago as string, (p.forma_pago_cliente as string) ?? "");
  }

  let totalEfectivo = 0;
  let totalRedondeo = 0;
  let totalRecibidoEfectivo = 0;
  // El vuelto que quedó en la cuenta del cliente (lib/saldoFavor.ts): entró al
  // cajón y se quedó ahí, pero no es venta: es plata de clientes (28/11).
  let totalVueltoGuardado = 0;
  // El vuelto que el cliente dejó (turistas sin cambio, 28/11): también quedó en el cajón.
  let totalVueltoDejado = 0;
  // El vuelto que alguien del equipo dio de su plata (4/12, lib/vueltoEmpleado.ts):
  // la plata del cliente quedó entera en el cajón.
  let totalVueltoEmpleado = 0;
  const vueltosEmpleado: { numero: number; nombre: string; monto: number }[] = [];
  let totalMercadoPago = 0;
  let totalPosnetDebito = 0;
  let totalPosnetCredito = 0;
  let cantidadPosnetDebito = 0;
  let cantidadPosnetCredito = 0;
  let cantidadVentas = 0;
  for (const v of ventas ?? []) {
    // El contador sí es de ventas: una anulada no se vendió.
    if (v.estado === "PAGADA") cantidadVentas++;
    if (v.medio_pago === "EFECTIVO") {
      // Redondeo (17/12): faltaron unos pesos que puso WiiGo; al cajón entró el total menos eso.
      const red = Number(v.redondeo_efectivo ?? 0) || 0;
      totalRedondeo += red;
      totalEfectivo += (v.total ?? 0) - red;
      totalRecibidoEfectivo += v.total_cobrado ?? v.total ?? 0;
      totalVueltoGuardado += Number(v.vuelto_guardado ?? 0) || 0;
      totalVueltoDejado += Number(v.vuelto_dejado ?? 0) || 0;
      const deSuPlata = Number(v.vuelto_empleado ?? 0) || 0;
      if (deSuPlata > 0) {
        totalVueltoEmpleado += deSuPlata;
        vueltosEmpleado.push({ numero: (v.numero as number) ?? 0, nombre: (v.vuelto_empleado_nombre as string | null) ?? "Alguien del equipo", monto: deSuPlata });
      }
    } else if (v.medio_pago === "POSNET") {
      // Una anulada se anula también en el aparato: no entra al cierre de lote.
      if (v.estado !== "PAGADA") continue;
      if (formaPorPago.get(v.id_pago as string) === "POSNET_CREDITO") {
        totalPosnetCredito += v.total ?? 0;
        cantidadPosnetCredito++;
      } else {
        totalPosnetDebito += v.total ?? 0;
        cantidadPosnetDebito++;
      }
    } else {
      totalMercadoPago += v.total ?? 0;
    }
  }

  // Solo los gastos pagados con el efectivo de este turno tocan el
  // arqueo — los pagados por transferencia, tarjeta o desde Caja
  // Administración no salen de esta caja física.
  const { data: gastos } = await supabase
    .from("gastos")
    .select("monto")
    .eq("id_turno", idTurno)
    .eq("medio_pago", "EFECTIVO_TURNO")
    .eq("anulado", false);
  const totalGastosEfectivo = (gastos ?? []).reduce((acc, g) => acc + (g.monto ?? 0), 0);

  // Mismo criterio para los pagos a proveedores hechos en efectivo de este
  // turno — el importe ahí se guarda negativo (resta saldo), por eso se
  // invierte el signo para sumarlo como salida de caja.
  const { data: pagosProveedor } = await supabase
    .from("movimientos_cuenta_proveedor")
    .select("importe")
    .eq("id_turno", idTurno)
    .eq("medio_pago", "EFECTIVO_TURNO");
  const totalPagosProveedorEfectivo = (pagosProveedor ?? []).reduce((acc, m) => acc - (m.importe ?? 0), 0);

  // Toda la plata devuelta desde este cajón, se haya anulado la venta entera
  // o devuelto un solo producto.
  //
  // Antes esto se leía de `ventas` filtrando por estado ANULADA, y por eso las
  // devoluciones PARCIALES no aparecían nunca: la venta sigue PAGADA, así que
  // el billete salía del cajón sin que el arqueo lo supiera. Con varias
  // devoluciones parciales en el día, al cerrar faltaba plata y la diferencia
  // quedaba a nombre de quien contó.
  //
  // La tabla `devoluciones` tiene las dos clases con todo lo que hace falta:
  // cuánto se devolvió, por qué medio y de qué turno salió. Y un reintegro en
  // efectivo exige turno abierto (ver registrarDevolucion), así que ninguno
  // puede quedar sin arqueo.
  //
  // El filtro por medio es el que hace falta: una venta cobrada por Mercado
  // Pago y reintegrada por Mercado Pago no toca este cajón, y una cobrada por
  // QR pero devuelta en efectivo sí lo vacía aunque nunca haya entrado acá.
  const { data: devoluciones } = await supabase
    .from("devoluciones")
    .select("monto_devuelto")
    .eq("id_turno", idTurno)
    .eq("medio", "EFECTIVO_TURNO");
  const totalDevolucionesEfectivo = (devoluciones ?? []).reduce(
    (acc, d) => acc + (d.monto_devuelto ?? 0),
    0
  );

  return {
    totalEfectivo,
    totalMercadoPago: totalMercadoPago - totalDevueltoMp,
    totalPosnetDebito,
    totalPosnetCredito,
    cantidadPosnetDebito,
    cantidadPosnetCredito,
    totalVueltoEntregado: totalRecibidoEfectivo - totalEfectivo - totalVueltoGuardado - totalVueltoDejado - totalVueltoEmpleado,
    totalVueltoGuardado,
    totalVueltoDejado,
    totalVueltoEmpleado,
    vueltosEmpleado,
    totalRedondeo,
    totalGastosEfectivo,
    totalPagosProveedorEfectivo,
    totalDevolucionesEfectivo,
    cantidadVentas,
  };
}

export async function resumenTurnoAbierto(idTurno: string) {
  const supabase = getSupabaseServerClient();
  const { data: turno, error } = await supabase
    .from("turnos")
    .select("monto_inicial_efectivo, id_local")
    .eq("id_turno", idTurno)
    .maybeSingle();
  if (error) throw new Error(friendlyDbError(error));
  if (!turno) throw new Error("No se encontró el turno");

  const [resumen, pendientes] = await Promise.all([
    resumenTurno(supabase, idTurno),
    turno.id_local ? transferenciasPendientes(supabase, turno.id_local as string) : Promise.resolve([]),
  ]);
  return {
    ...resumen,
    // Devoluciones por transferencia sin mandar: la caja no cierra hasta marcarlas.
    transferenciasPendientes: pendientes,
    montoInicial: turno.monto_inicial_efectivo,
    efectivoEsperado:
      turno.monto_inicial_efectivo +
      resumen.totalEfectivo +
      resumen.totalVueltoGuardado +
      resumen.totalVueltoDejado +
      resumen.totalVueltoEmpleado -
      resumen.totalGastosEfectivo -
      resumen.totalPagosProveedorEfectivo -
      resumen.totalDevolucionesEfectivo,
  };
}

export type ArqueoCierre = {
  /** Cantidad de billetes por valor ("20000": 5, ...) y "otros": monto suelto en billetes chicos y monedas. */
  billetes: Record<string, number>;
  /** Lo que queda en el sobre de cambio para el turno siguiente. */
  cambioDejado: number;
  /** Foto de la plata contada y los sobres (data:image/jpeg;base64,...). */
  foto?: string | null;
  /** Firma del arqueo (data:image/png;base64,...). */
  firma?: string | null;
};

// Cierre con arqueo. La caja la cierra quien la abrió, o administración.
//
// Con sobre de cambio (arqueo.cambioDejado): a la Caja Administración pasa
// solo la recaudación (lo contado menos el cambio que queda para el
// siguiente). Antes pasaba todo lo contado y el fondo de cambio se sumaba
// una y otra vez en cada turno.
export async function cerrarTurno(
  idTurno: string,
  efectivoContado: number,
  observaciones: string,
  arqueo?: ArqueoCierre
): Promise<{ error: string | null }> {
  if (efectivoContado < 0) return { error: "El efectivo contado no puede ser negativo" };

  try {
    const supabase = getSupabaseServerClient();
    const { data: turno, error: errorTurno } = await supabase.from("turnos").select("*").eq("id_turno", idTurno).maybeSingle();
    if (errorTurno) return { error: friendlyDbError(errorTurno) };
    if (!turno) return { error: "No se encontró el turno" };
    if (turno.estado !== "ABIERTO") return { error: "Este turno ya está cerrado" };

    const sesion = await sesionActual();
    const admin = await puedeAdministrarCaja();
    const esQuienAbrio =
      (Boolean(turno.id_usuario_apertura) && turno.id_usuario_apertura === sesion?.idUsuario) || turno.usuario_apertura === sesion?.nombre;
    if (!admin && !esQuienAbrio) {
      return { error: `Esta caja la abrió ${turno.usuario_apertura ?? "otra persona"}: la cierra esa persona o administración.` };
    }
    if (!admin && (!arqueo?.foto || !arqueo?.firma)) return { error: "Para cerrar la caja falta la foto de la plata contada y tu firma." };

    // Una devolución por transferencia que nadie mandó traba la caja (Gonzalo, 16/11).
    if (turno.id_local) {
      const pendientes = await transferenciasPendientes(supabase, turno.id_local as string);
      if (pendientes.length > 0) {
        const p = pendientes[0];
        return {
          error: `Antes de cerrar la caja: falta mandarle ${pesosAr(p.monto)} por transferencia${p.cliente ? ` a ${p.cliente}` : ""} (venta #${p.numeroVenta}). Mandala desde Mercado Pago y tocá «Ya la envié».`,
        };
      }
    }

    const resumen = await resumenTurno(supabase, idTurno);
    const efectivoEsperado =
      turno.monto_inicial_efectivo +
      resumen.totalEfectivo +
      resumen.totalVueltoGuardado +
      resumen.totalVueltoDejado +
      resumen.totalVueltoEmpleado -
      resumen.totalGastosEfectivo -
      resumen.totalPagosProveedorEfectivo -
      resumen.totalDevolucionesEfectivo;
    const diferencia = efectivoContado - efectivoEsperado;
    if (diferencia !== 0 && !observaciones.trim()) return { error: "La caja no cuadra: escribí qué pasó antes de cerrar." };

    const usuario = sesion?.nombre ?? (await usuarioActual());
    const cambioDejado = arqueo ? Math.min(Math.max(0, arqueo.cambioDejado), efectivoContado) : null;
    const recaudacion = cambioDejado !== null ? efectivoContado - cambioDejado : efectivoContado;

    let fotoPath: string | null = null;
    if (arqueo?.foto) {
      const subida = await subirFotoArqueo(supabase, idTurno, arqueo.foto);
      if (subida.error) return { error: subida.error };
      fotoPath = subida.path;
    }

    const base = {
      estado: "CERRADO",
      usuario_cierre: usuario,
      fecha_cierre: new Date().toISOString(),
      efectivo_esperado: efectivoEsperado,
      efectivo_contado: efectivoContado,
      diferencia_efectivo: diferencia,
      total_mercado_pago: resumen.totalMercadoPago,
      total_vuelto_entregado: resumen.totalVueltoEntregado,
      total_gastos_efectivo: resumen.totalGastosEfectivo,
      total_pagos_proveedor_efectivo: resumen.totalPagosProveedorEfectivo,
      cantidad_ventas: resumen.cantidadVentas,
      observaciones: observaciones || null,
    };
    const extra = arqueo
      ? {
          id_usuario_cierre: sesion?.idUsuario ?? null,
          conteo_billetes: arqueo.billetes,
          cambio_dejado: cambioDejado,
          recaudacion,
          foto_arqueo: fotoPath,
          firma_cierre: arqueo.firma ?? null,
        }
      : { id_usuario_cierre: sesion?.idUsuario ?? null };
    // Solo si sigue abierto: si dos personas cierran a la vez, cierra una sola.
    let { data: cerrado, error } = await supabase.from("turnos").update({ ...base, ...extra }).eq("id_turno", idTurno).eq("estado", "ABIERTO").select("id_turno");
    if (error && faltaColumna(error.message)) {
      ({ data: cerrado, error } = await supabase.from("turnos").update(base).eq("id_turno", idTurno).eq("estado", "ABIERTO").select("id_turno"));
    }
    if (error) return { error: friendlyDbError(error) };
    if (!cerrado || cerrado.length === 0) return { error: "Este turno ya está cerrado" };

    // La recaudación entra a la Caja Administración — es el único lugar
    // donde se junta la plata de todos los cierres, para que administración
    // sepa cuánto tiene sin sumar a mano. El sobre de cambio queda en el local.
    const { data: local } = await supabase.from("locales").select("nombre").eq("id_local", turno.id_local).maybeSingle();
    const { error: errorMov } = await supabase.from("movimientos_caja_admin").insert({
      tipo: "INGRESO_TURNO",
      monto: recaudacion,
      id_turno: idTurno,
      descripcion: `Cierre de turno — ${local?.nombre ?? "Local"} — ${usuario ?? "—"}${cambioDejado !== null ? " (sobre de recaudación)" : ""}`,
      usuario,
    });
    if (errorMov) console.error("No se pudo registrar el cierre en la Caja Administración:", errorMov.message);

    // El resumen del turno por mail al dueño sale ahora, con todas las ventas hasta el
    // cierre (Gonzalo, 27/11). Después de responder: el mail nunca demora el cierre.
    const cierre = new Date();
    after(async () => {
      const r = await mandarResumenDeTurno(turnoDeCierre(cierre)).catch((e) => ({ motivo: (e as Error).message }));
      console.log("Resumen al cerrar la caja:", r.motivo);
    });

    revalidatePath("/turnos");
    revalidatePath("/gastos-ingresos");
    revalidatePath("/ficha-asistencia");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cerrar el turno" };
  }
}

// El historial de arqueos. Administración ve todos; cada uno del equipo ve
// solo los suyos: los que abrió o cerró él (pedido de Gonzalo, 2026-10-22).
export async function historialTurnos(idLocal: string) {
  const supabase = getSupabaseServerClient();
  const admin = await puedeAdministrarCaja();
  const { data, error } = await supabase
    .from("turnos")
    .select("*")
    .eq("id_local", idLocal)
    .eq("estado", "CERRADO")
    .order("fecha_cierre", { ascending: false })
    .limit(admin ? 50 : 300);
  if (error) throw new Error(friendlyDbError(error));
  if (admin) return data ?? [];
  const sesion = await sesionActual();
  if (!sesion) return [];
  const esSuyo = (t: Record<string, unknown>) =>
    t.id_usuario_apertura === sesion.idUsuario ||
    t.id_usuario_cierre === sesion.idUsuario ||
    (Boolean(sesion.nombre) && (t.usuario_apertura === sesion.nombre || t.usuario_cierre === sesion.nombre));
  return (data ?? []).filter(esSuyo).slice(0, 50);
}

/**
 * Administración cuenta el sobre de recaudación de un turno. Si da distinto
 * de lo que contó el operativo, queda marcado, y el ingreso a la Caja
 * Administración pasa a ser lo que contó administración (la plata real).
 */
export async function confirmarRecuento(idTurno: string, monto: number): Promise<{ error: string | null }> {
  if (!(await puedeAdministrarCaja())) return { error: "Solo administración puede recontar los sobres." };
  if (!(monto >= 0)) return { error: "Escribí cuánto había en el sobre." };
  const supabase = getSupabaseServerClient();
  const usuario = await usuarioActual();
  const { error } = await supabase
    .from("turnos")
    .update({ recuento: monto, recuento_por: usuario, recuento_en: new Date().toISOString() })
    .eq("id_turno", idTurno);
  if (error) return { error: faltaColumna(error.message) ? "Falta correr sql/llamados-y-caja.sql en Supabase." : friendlyDbError(error) };
  await supabase
    .from("movimientos_caja_admin")
    .update({ monto })
    .eq("id_turno", idTurno)
    .eq("tipo", "INGRESO_TURNO");
  revalidatePath("/turnos");
  revalidatePath("/gastos-ingresos");
  return { error: null };
}

export type VentaEfectivoArqueo = { numero: number; fecha: string; total: number; cobrado: number | null; redondeo: number; anulada: boolean };

/**
 * Arqueos (17/12): por qué la caja debería tener lo que debería tener, renglón
 * por renglón, y las ventas en efectivo del turno. Solo administración.
 */
export async function detalleArqueo(idTurno: string): Promise<
  | { error: string }
  | { error: null; montoInicial: number; firma: string | null; resumen: Awaited<ReturnType<typeof resumenTurno>>; ventas: VentaEfectivoArqueo[] }
> {
  if (!(await puedeAdministrarCaja())) return { error: "Solo administración ve el detalle de los arqueos." };
  try {
    const supabase = getSupabaseServerClient();
    const [{ data: turno }, resumen, { data: ventas }] = await Promise.all([
      supabase.from("turnos").select("monto_inicial_efectivo, firma_cierre").eq("id_turno", idTurno).maybeSingle(),
      resumenTurno(supabase, idTurno),
      supabase.from("ventas").select("*").eq("id_turno", idTurno).eq("medio_pago", "EFECTIVO").in("estado", ["PAGADA", "ANULADA"]).order("fecha", { ascending: true }),
    ]);
    return {
      error: null,
      montoInicial: Number(turno?.monto_inicial_efectivo ?? 0),
      firma: (turno?.firma_cierre as string | null) ?? null,
      resumen,
      ventas: (ventas ?? []).map((v) => ({
        numero: (v.numero as number) ?? 0,
        fecha: v.fecha as string,
        total: Number(v.total ?? 0),
        cobrado: v.total_cobrado == null ? null : Number(v.total_cobrado),
        redondeo: Number(v.redondeo_efectivo ?? 0) || 0,
        anulada: v.estado === "ANULADA",
      })),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo armar el detalle" };
  }
}

/** Link temporal (10 minutos) para ver la foto de un arqueo. */
export async function urlFotoArqueo(path: string): Promise<string | null> {
  if (!(await puedeAdministrarCaja())) return null;
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.storage.from(BUCKET_ARQUEOS).createSignedUrl(path, 60 * 10);
  return data?.signedUrl ?? null;
}

/** El sobre de cambio con el que abre cada turno de un local. */
export async function actualizarFondoCambio(idLocal: string, monto: number): Promise<{ error: string | null }> {
  if (!(await puedeAdministrarCaja())) return { error: "Solo administración puede cambiar el fondo de cambio." };
  if (!(monto >= 0)) return { error: "El monto no es válido." };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("locales").update({ fondo_cambio: monto }).eq("id_local", idLocal);
  if (error) return { error: faltaColumna(error.message) ? "Falta correr sql/llamados-y-caja.sql en Supabase." : friendlyDbError(error) };
  revalidatePath("/turnos");
  return { error: null };
}

// Detalle de un turno para poder auditar rápido dónde está una diferencia
// de arqueo: cada venta con hora, medio de pago y qué productos incluía.
export async function ventasDeTurno(idTurno: string) {
  const supabase = getSupabaseServerClient();
  const { data: ventas, error } = await supabase
    .from("ventas")
    // select("*"): las columnas del vuelto (sql/saldo-favor.sql, sql/vuelto-empleado.sql) pueden faltar todavía.
    .select("*")
    .eq("id_turno", idTurno)
    .eq("estado", "PAGADA")
    .order("fecha", { ascending: true });
  if (error) throw new Error(friendlyDbError(error));

  const idsVenta = (ventas ?? []).map((v) => v.id_venta);
  const { data: detalle } = await supabase
    .from("detalle_ventas")
    .select("id_venta, id_variante, cantidad")
    .in("id_venta", idsVenta.length > 0 ? idsVenta : ["00000000-0000-0000-0000-000000000000"]);

  const idsVariante = [...new Set((detalle ?? []).map((d) => d.id_variante))];
  const { data: variantes } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre")
    .in("id_variante", idsVariante.length > 0 ? idsVariante : ["00000000-0000-0000-0000-000000000000"]);
  const variantePorId = new Map((variantes ?? []).map((v) => [v.id_variante, v]));
  const idsProducto = [...new Set((variantes ?? []).map((v) => v.id_producto))];
  const { data: productos } = await supabase
    .from("productos")
    .select("id_producto, nombre")
    .in("id_producto", idsProducto.length > 0 ? idsProducto : ["00000000-0000-0000-0000-000000000000"]);
  const productoPorId = new Map((productos ?? []).map((p) => [p.id_producto, p]));

  const detallePorVenta = new Map<string, string[]>();
  for (const d of detalle ?? []) {
    const variante = variantePorId.get(d.id_variante);
    const producto = variante ? productoPorId.get(variante.id_producto) : undefined;
    const nombre = `${producto?.nombre ?? "Producto"}${
      variante && variante.nombre !== "Único" ? ` — ${variante.nombre}` : ""
    }`;
    const arr = detallePorVenta.get(d.id_venta) ?? [];
    arr.push(`${nombre} x${d.cantidad}`);
    detallePorVenta.set(d.id_venta, arr);
  }

  return (ventas ?? []).map((v) => ({
    idVenta: v.id_venta,
    numero: v.numero,
    fecha: v.fecha,
    medioPago: v.medio_pago,
    total: v.total ?? 0,
    totalCobrado: v.total_cobrado,
    usuario: v.usuario,
    productos: (detallePorVenta.get(v.id_venta) ?? []).join(", "),
    vueltoGuardado: Number(v.vuelto_guardado ?? 0) || 0,
    vueltoDejado: Number(v.vuelto_dejado ?? 0) || 0,
    vueltoEmpleado: Number(v.vuelto_empleado ?? 0) || 0,
    vueltoEmpleadoNombre: (v.vuelto_empleado_nombre as string | null) ?? null,
  }));
}

// ---------- Vuelto de su plata (Gonzalo, 4/12: lib/vueltoEmpleado.ts) ----------

/** Lo que el Dueño le tiene que devolver a cada uno. Solo administración. */
export async function vueltosDelEquipo(): Promise<VueltoAlEquipo[]> {
  if (!(await puedeAdministrarCaja())) return [];
  return vueltosSinDevolver(getSupabaseServerClient());
}

/** «Ya se lo transferí»: salda esas ventas (las de una persona). */
export async function yaLeDevolviElVuelto(idsVenta: string[]): Promise<{ error: string | null }> {
  if (!(await puedeAdministrarCaja())) return { error: "Solo administración puede marcarlo." };
  if (idsVenta.length === 0) return { error: null };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase
    .from("ventas")
    .update({ vuelto_empleado_devuelto_el: new Date().toISOString(), vuelto_empleado_devuelto_por: await usuarioActual() })
    .in("id_venta", idsVenta)
    .gt("vuelto_empleado", 0)
    .is("vuelto_empleado_devuelto_el", null);
  if (error) return { error: faltaSqlVueltoEmpleado(error.message) ? AVISO_FALTA_SQL_VUELTO_EMPLEADO : friendlyDbError(error) };
  revalidatePath("/turnos");
  revalidatePath("/");
  return { error: null };
}

/** Las personas del equipo (para elegir quién puso el vuelto, al marcarlo después). */
export async function equipoParaVuelto(): Promise<{ idUsuario: string; nombre: string }[]> {
  if (!(await puedeAdministrarCaja())) return [];
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("usuarios").select("id_usuario, nombre, id_marca, id_profesional").eq("estado", "ACTIVO").order("nombre");
  return (data ?? [])
    .filter((u) => !u.id_marca && !u.id_profesional)
    .map((u) => ({ idUsuario: u.id_usuario as string, nombre: (u.nombre as string) ?? "—" }));
}

/**
 * Marcar después (venta ya cobrada) que el vuelto lo puso alguien del equipo.
 * Sale primero de lo que había quedado en la cuenta del cliente (se le saca el
 * saldo: el vuelto ya lo recibió en mano), después de lo que «dejó», y lo que
 * falte, de lo que el sistema creía que salió de la caja: eso sí cambia lo que
 * tenía que haber, y si el turno ya cerró se corrige su diferencia.
 */
export async function marcarVueltoEmpleado(idVenta: string, idUsuario: string, monto: number): Promise<{ error: string | null; aviso?: string }> {
  if (!(await puedeAdministrarCaja())) return { error: "Solo administración puede marcarlo." };
  const supabase = getSupabaseServerClient();
  const { data: v, error } = await supabase.from("ventas").select("*").eq("id_venta", idVenta).maybeSingle();
  if (error) return { error: friendlyDbError(error) };
  if (!v) return { error: "No se encontró la venta." };
  if (v.medio_pago !== "EFECTIVO") return { error: "Solo en ventas cobradas en efectivo." };
  if (!("vuelto_empleado" in v)) return { error: AVISO_FALTA_SQL_VUELTO_EMPLEADO };
  if ((Number(v.vuelto_empleado) || 0) > 0) return { error: `Esta venta ya tiene anotado el vuelto de ${v.vuelto_empleado_nombre ?? "alguien del equipo"}.` };

  const vuelto = Math.round((Number(v.total_cobrado) || 0) - (Number(v.total) || 0));
  const m = Math.round(Number(monto) || 0);
  if (m <= 0) return { error: "Escribí cuánto puso." };
  if (m > vuelto) return { error: `El vuelto de esta venta fue de ${pesosAr(vuelto)}: no puede ser más.` };

  const { data: persona } = await supabase.from("usuarios").select("id_usuario, nombre").eq("id_usuario", idUsuario).maybeSingle();
  if (!persona) return { error: "Elegí quién puso la plata." };

  const guardado = Number(v.vuelto_guardado) || 0;
  const dejado = Number(v.vuelto_dejado) || 0;
  const deGuardado = Math.min(guardado, m);
  const deDejado = Math.min(dejado, m - deGuardado);
  const deCaja = m - deGuardado - deDejado;
  const quien = await usuarioActual();

  // El saldo que había quedado a favor del cliente se le saca: el vuelto ya lo tuvo en mano.
  let aviso: string | undefined;
  if (deGuardado > 0 && v.id_cliente) {
    const disponible = await saldoDe(supabase, v.id_cliente as string);
    if (disponible < deGuardado) {
      return { error: `Ese vuelto había quedado en la cuenta del cliente y ya usó parte (le quedan ${pesosAr(disponible)} de ${pesosAr(deGuardado)}). Revisalo en Clientes antes de marcarlo.` };
    }
    const s = await moverSaldo(supabase, { idCliente: v.id_cliente as string, monto: -deGuardado, tipo: "AJUSTE", idVenta, usuario: quien });
    if (s.error) return { error: s.error };
    const { data: c } = await supabase.from("clientes").select("nombre, apellido").eq("id_cliente", v.id_cliente).maybeSingle();
    aviso = `A ${[c?.nombre, c?.apellido].filter(Boolean).join(" ") || "el cliente"} se le sacaron los ${pesosAr(deGuardado)} de saldo a favor.`;
  }

  const { error: errorVenta } = await supabase
    .from("ventas")
    .update({
      vuelto_guardado: guardado - deGuardado,
      vuelto_dejado: dejado - deDejado,
      vuelto_empleado: m,
      vuelto_empleado_id_usuario: persona.id_usuario,
      vuelto_empleado_nombre: persona.nombre,
    })
    .eq("id_venta", idVenta);
  if (errorVenta) return { error: friendlyDbError(errorVenta) };

  // Lo que el sistema creía que había salido de la caja: con el turno cerrado, la diferencia se corrige.
  if (deCaja > 0 && v.id_turno) {
    const { data: t } = await supabase
      .from("turnos")
      .select("estado, efectivo_esperado, diferencia_efectivo, total_vuelto_entregado")
      .eq("id_turno", v.id_turno)
      .maybeSingle();
    if (t?.estado === "CERRADO") {
      await supabase
        .from("turnos")
        .update({
          efectivo_esperado: (Number(t.efectivo_esperado) || 0) + deCaja,
          diferencia_efectivo: (Number(t.diferencia_efectivo) || 0) - deCaja,
          total_vuelto_entregado: Math.max(0, (Number(t.total_vuelto_entregado) || 0) - deCaja),
        })
        .eq("id_turno", v.id_turno);
    }
  }

  revalidatePath("/turnos");
  revalidatePath("/");
  return { error: null, aviso };
}
