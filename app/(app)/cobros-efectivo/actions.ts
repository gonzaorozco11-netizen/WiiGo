"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import { turnoAbiertoDeLocal } from "@/app/(app)/turnos/actions";
import {
  calcularBeneficioReferido,
  registrarReferido,
  puntosExtraPorMonto,
  resolverReferidoVenta,
  cerrarReferidoVenta,
} from "@/lib/referidosProfesionales";
import { registrarCanje, esProfesionalActivo } from "@/lib/canjesProfesionales";
import { calcularCanjePuntos, aplicarCanjePuntos, calcularPuntosGanados } from "@/lib/puntosWiigo";
import { facturarAlAcreditarse } from "@/lib/arca/config";
import { descontarStockDeVenta } from "@/lib/stockVenta";
import { CLAVE_COMISION_COBRO, POSNET_POR_DEFECTO } from "@/lib/formasPago";
import { aplicarUsoSaldo, moverSaldo, validarVueltoAGuardar } from "@/lib/saldoFavor";
import { quienCobra, validarVueltoEmpleado, faltaSqlVueltoEmpleado, AVISO_FALTA_SQL_VUELTO_EMPLEADO } from "@/lib/vueltoEmpleado";
import { AVISO_PAGO_EN_CURSO, hayPagoEnCurso } from "@/lib/pagoTardio";
import type { SupabaseClient } from "@supabase/supabase-js";

async function usuarioActual() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return session?.nombre ?? null;
}

// Coincide con las tasas que se cargan en Configuración → Comisión de
// Mercado Pago (ver guardarConfigMercadoPago) — cada forma de pago del
// cliente tiene su propia comisión, no hay una tasa única de MP.
// Las del posnet no van acá: este cobro es solo de Mercado Pago.
const FORMAS_PAGO_MP: Record<string, string> = Object.fromEntries(
  Object.entries(CLAVE_COMISION_COBRO).filter(([forma]) => !forma.startsWith("POSNET_"))
);

async function tasaComisionMp(supabase: SupabaseClient, formaPago: string) {
  const clave = FORMAS_PAGO_MP[formaPago];
  if (!clave) return 0;
  const { data } = await supabase
    .from("configuracion")
    .select("parametro, valor")
    .in("parametro", [clave, "IVA_GENERAL_PORCENTAJE"]);
  const cfg = Object.fromEntries((data ?? []).map((r) => [r.parametro, Number(r.valor ?? 0)]));
  return { base: cfg[clave] ?? 0, ivaGeneral: cfg.IVA_GENERAL_PORCENTAJE ?? 21 };
}

// Next.js redacta en producción el mensaje de un Error tirado desde una
// Server Action (queda solo un digest genérico en el navegador) — por eso
// esta función no throwea para errores esperables: devuelve { error }.
export async function confirmarCobro(
  idVenta: string,
  montoRecibido: number,
  formaPagoMp?: string,
  usuarioOverride?: string,
  // El posnet conectado a la caja (24/11): lo que informó Nave del pago (tarjeta, cuotas, cupón).
  nave?: { cupon?: string | null; detalle?: string | null },
  // Sin cambio (28/11): cuánto del vuelto queda en la cuenta del cliente. Si la
  // compra se hizo sin DNI, `dni` dice de quién es (y la venta pasa a ser suya).
  // `dejaVuelto` (28/11): lo que el cliente no quiere que se le dé (un turista sin
  // cambio): queda en la caja, sin cuenta ni DNI.
  // `vueltoEmpleado` (4/12): la parte que el operativo le da de su plata (lib/vueltoEmpleado.ts).
  saldo?: { guardarVuelto?: number; dni?: string; dejaVuelto?: number; vueltoEmpleado?: number }
): Promise<{ error: string | null; vueltoGuardado?: number; vueltoDejado?: number; vueltoEmpleado?: number }> {
  try {
    const supabase = getSupabaseServerClient();

    const { data: venta, error: errorVenta } = await supabase
      .from("ventas")
      .select(
        "id_venta, numero, canal, id_cliente, id_local, total, estado, medio_pago, id_codigo_profesional, id_profesional_canje, marcas_canje, puntos_canjeados"
      )
      .eq("id_venta", idVenta)
      .maybeSingle();
    if (errorVenta) return { error: friendlyDbError(errorVenta) };
    if (!venta) return { error: "No se encontró el pedido" };
    if (venta.estado !== "PENDIENTE_PAGO") return { error: "Este pedido ya no está pendiente de pago" };

    const total = venta.total ?? 0;
    if (montoRecibido < total) return { error: "El monto recibido es menor al total del pedido" };
    if (!venta.id_local) return { error: "Este pedido no tiene local asignado" };

    const idTurno = await turnoAbiertoDeLocal(supabase, venta.id_local);
    // Un pedido de la tienda online pagado por transferencia no pasa por el
    // cajón: se puede entregar sin turno abierto (queda sin turno, como en la
    // cuenta de Mercado Pago). Todo lo demás sigue exigiendo el turno.
    if (!idTurno && venta.canal !== "ONLINE") {
      return { error: "No hay un turno de caja abierto en este local — abrilo en Turnos antes de confirmar cobros." };
    }

    // select("*"): `id_combo` (sql/combos.sql) puede no existir todavía y pedirla por nombre trabaría el cobro.
    const { data: detalle, error: errorDetalle } = await supabase
      .from("detalle_ventas")
      .select("*")
      .eq("id_venta", idVenta);
    if (errorDetalle) return { error: friendlyDbError(errorDetalle) };
    const lineas = detalle ?? [];
    const lineasPuntos = lineas.map((l) => ({
      idMarca: (l.id_marca as string | null) ?? null,
      importe: Number(l.subtotal ?? l.precio_unitario * l.cantidad) || 0,
    }));

    // Acá ya no se frena por stock. Antes, si dos pedidos se armaron con la
    // misma última unidad (dos totems, o totem + mostrador), el segundo se
    // rechazaba en este punto — pero con Mercado Pago el cliente YA pagó
    // cuando llega el webhook, y rechazar dejaba una venta pendiente para
    // siempre con la plata cobrada. El stock se valida al armar el pedido;
    // si igual llegó acá sin stock, se descuenta lo que haya y la venta queda
    // marcada a revisar (ver lib/stockVenta.ts).
    const usuario = usuarioOverride ?? (await usuarioActual());
    const esMercadoPago = venta.medio_pago === "MERCADO_PAGO";
    // Tienda online pagada con tarjeta por Nave (18/11): el mismo Nave del posnet, con su
    // comisión de débito o crédito. No pasa por el aparato del local: va sin turno, así no
    // se mezcla con el cierre de lote del posnet.
    // El posnet conectado a la caja (24/11) también llega acá: la venta queda pendiente hasta
    // que Nave dice que el pago se aprobó (lib/navePosnet.ts). Ese sí va al turno.
    const esNave = venta.medio_pago === "POSNET";
    const esNaveOnline = esNave && venta.canal === "ONLINE";

  // El vuelto que queda en su cuenta (lib/saldoFavor.ts): solo en efectivo.
  let vueltoGuardado = 0;
  let clienteNuevo: string | null = null;
  if (!esMercadoPago && !esNave && (saldo?.guardarVuelto ?? 0) > 0) {
    if (!venta.id_cliente) {
      const dni = String(saldo?.dni ?? "").replace(/\D/g, "");
      if (!dni) return { error: "Para guardar el vuelto en su cuenta, escribí el DNI del cliente." };
      const { data: c } = await supabase.from("clientes").select("id_cliente").eq("dni", dni).maybeSingle();
      if (!c) return { error: "Ese DNI no es del WiiGo Club: sumalo en Clientes o dale el vuelto en efectivo." };
      clienteNuevo = c.id_cliente as string;
      venta.id_cliente = clienteNuevo;
    }
    const v = validarVueltoAGuardar(saldo!.guardarVuelto!, montoRecibido - total);
    if ("error" in v) return { error: v.error };
    vueltoGuardado = v.monto;
  }
  let vueltoDejado = 0;
  if (!esMercadoPago && !esNave && (saldo?.dejaVuelto ?? 0) > 0) {
    vueltoDejado = Math.round(Number(saldo!.dejaVuelto) || 0);
    if (vueltoGuardado + vueltoDejado > Math.round(montoRecibido - total)) return { error: "Lo que deja es más que el vuelto: revisá los montos." };
  }
  // Sin cambio en la caja, el operativo se lo da de su plata (4/12): queda a su nombre.
  let vueltoEmpleado = 0;
  const cajero = await quienCobra();
  if (!esMercadoPago && !esNave && (saldo?.vueltoEmpleado ?? 0) > 0) {
    const v = validarVueltoEmpleado(saldo!.vueltoEmpleado!, montoRecibido - total, vueltoGuardado + vueltoDejado);
    if ("error" in v) return { error: v.error };
    vueltoEmpleado = v.monto;
  }

  let pagoInsert: Record<string, unknown>;
  if (esNave) {
    const forma = formaPagoMp === "POSNET_DEBITO" ? "POSNET_DEBITO" : "POSNET_CREDITO";
    const { data: cfg } = await supabase.from("configuracion").select("parametro, valor").in("parametro", [CLAVE_COMISION_COBRO[forma], "IVA_GENERAL_PORCENTAJE"]);
    const valores = Object.fromEntries((cfg ?? []).map((r) => [r.parametro, Number(r.valor ?? 0)]));
    const tasa = valores[CLAVE_COMISION_COBRO[forma]] ?? (forma === "POSNET_DEBITO" ? POSNET_POR_DEFECTO.debito : POSNET_POR_DEFECTO.credito);
    const comisionImporte = Math.round(total * (tasa / 100));
    const ivaComisionImporte = Math.round(comisionImporte * ((valores.IVA_GENERAL_PORCENTAJE ?? 21) / 100));
    pagoInsert = {
      id_venta: idVenta,
      medio: "POSNET",
      proveedor_pago: "NAVE",
      forma_pago_cliente: forma,
      importe_bruto: total,
      comision_porcentaje: tasa,
      comision_importe: comisionImporte,
      iva_comision: ivaComisionImporte,
      neto_acreditado: total - comisionImporte - ivaComisionImporte,
      fecha_pago: new Date().toISOString(),
      estado: "ACREDITADO",
      ...(esNaveOnline
        ? {
            fecha_acreditacion: new Date().toISOString(),
            estado_conciliacion: "CONCILIADO",
            observaciones: `Tienda online · tarjeta por Nave (${forma === "POSNET_DEBITO" ? "débito" : "crédito"}) · comisión ${tasa}% + IVA · entregó ${usuario ?? "personal"}`,
          }
        : {
            // Como el posnet marcado a mano: se controla con el cierre de lote.
            id_operacion_externa: nave?.cupon ?? null,
            estado_conciliacion: "PENDIENTE",
            observaciones: `Venta mostrador · ${usuario ?? "personal"} · Posnet conectado · ${nave?.detalle ?? (forma === "POSNET_DEBITO" ? "débito" : "crédito")} · comisión ${tasa}% + IVA`,
          }),
    };
  } else if (esMercadoPago) {
    if (!formaPagoMp || !FORMAS_PAGO_MP[formaPagoMp]) return { error: "Elegí cómo pagó el cliente por Mercado Pago" };
    const { base: tasa, ivaGeneral } = await tasaComisionMp(supabase, formaPagoMp);
    // Mercado Pago cobra la comisión + IVA sobre esa comisión (ej. débito
    // 1,39% + 21% de IVA) — la tasa cargada en Configuración es la base.
    const comisionImporte = Math.round(total * (tasa / 100));
    const ivaComisionImporte = Math.round(comisionImporte * (ivaGeneral / 100));
    pagoInsert = {
      id_venta: idVenta,
      medio: "MERCADO_PAGO",
      forma_pago_cliente: formaPagoMp,
      importe_bruto: total,
      comision_porcentaje: tasa,
      comision_importe: comisionImporte,
      iva_comision: ivaComisionImporte,
      neto_acreditado: total - comisionImporte - ivaComisionImporte,
      fecha_pago: new Date().toISOString(),
      fecha_acreditacion: new Date().toISOString(),
      estado: "ACREDITADO",
      estado_conciliacion: "CONCILIADO",
      observaciones: `Confirmado por ${usuario ?? "personal"} · Mercado Pago (${formaPagoMp}) · comisión ${tasa}% + IVA`,
    };
  } else {
    const vuelto = montoRecibido - total;
    // El efectivo no tiene comisión ni conciliación externa: neto = bruto,
    // y queda acreditado en el momento (a diferencia de una liquidación de
    // Mercado Pago, que se concilia después).
    pagoInsert = {
      id_venta: idVenta,
      medio: "EFECTIVO",
      forma_pago_cliente: "EFECTIVO",
      importe_bruto: total,
      neto_acreditado: total,
      fecha_pago: new Date().toISOString(),
      fecha_acreditacion: new Date().toISOString(),
      estado: "ACREDITADO",
      estado_conciliacion: "CONCILIADO",
      observaciones: `Confirmado por ${usuario ?? "personal"} · Pagó con $${montoRecibido} · Vuelto $${vuelto - vueltoGuardado - vueltoDejado - vueltoEmpleado}${vueltoGuardado > 0 ? ` + $${vueltoGuardado} a su cuenta` : ""}${vueltoDejado > 0 ? ` + $${vueltoDejado} que dejó` : ""}${vueltoEmpleado > 0 ? ` + $${vueltoEmpleado} de la plata de ${cajero.nombre ?? usuario ?? "el operativo"}` : ""}`,
    };
  }

  const { data: pago, error: errorPago } = await supabase.from("pagos").insert(pagoInsert).select("id_pago").single();
  if (errorPago) return { error: friendlyDbError(errorPago) };

  // El .eq("estado", "PENDIENTE_PAGO") es a propósito: si el cliente
  // cancela el pedido desde el totem justo en el instante en que el
  // personal confirma el cobro, esto evita que la venta quede marcada
  // "PAGADA" después de haber sido cancelada (o viceversa).
  const { data: ventaActualizada, error: errorVentaUpdate } = await supabase
    .from("ventas")
    .update({
      estado: "PAGADA",
      id_pago: pago.id_pago,
      total_cobrado: montoRecibido,
      id_turno: esNaveOnline ? null : idTurno,
      ...(vueltoGuardado > 0 ? { vuelto_guardado: vueltoGuardado } : {}),
      ...(vueltoDejado > 0 ? { vuelto_dejado: vueltoDejado } : {}),
      ...(vueltoEmpleado > 0
        ? { vuelto_empleado: vueltoEmpleado, vuelto_empleado_id_usuario: cajero.idUsuario, vuelto_empleado_nombre: cajero.nombre ?? usuario }
        : {}),
      ...(clienteNuevo ? { id_cliente: clienteNuevo } : {}),
    })
    .eq("id_venta", idVenta)
    .eq("estado", "PENDIENTE_PAGO")
    .select("id_venta")
    .maybeSingle();
  if (errorVentaUpdate) {
    // El pago recién insertado no puede quedar suelto si la venta no se pudo marcar.
    await supabase.from("pagos").delete().eq("id_pago", pago.id_pago);
    return { error: faltaSqlVueltoEmpleado(errorVentaUpdate.message) ? AVISO_FALTA_SQL_VUELTO_EMPLEADO : friendlyDbError(errorVentaUpdate) };
  }
  if (!ventaActualizada) {
    // El pago ya se había insertado antes de descubrir la cancelación —
    // se deshace para no dejar un cobro huérfano sin venta pagada detrás.
    await supabase.from("pagos").delete().eq("id_pago", pago.id_pago);
    return { error: "Este pedido se canceló justo antes de confirmarse — no se cobró nada." };
  }

  // El saldo a favor: lo que usó se le descuenta ahora que pagó, y el vuelto guardado se le suma.
  if (venta.id_cliente) {
    await aplicarUsoSaldo(supabase, idVenta, usuario);
    if (vueltoGuardado > 0) {
      const g = await moverSaldo(supabase, { idCliente: venta.id_cliente, monto: vueltoGuardado, tipo: "VUELTO", idVenta, usuario });
      if (g.error) {
        await supabase.from("ventas").update({ vuelto_guardado: 0 }).eq("id_venta", idVenta);
        vueltoGuardado = 0;
      }
    }
  }

  const stock = await descontarStockDeVenta(supabase, {
    idVenta,
    numeroVenta: (venta.numero as number) ?? 0,
    idLocal: venta.id_local,
    lineas: lineas.map((l) => ({ idVariante: l.id_variante as string, cantidad: l.cantidad as number })),
    motivo:
      venta.canal === "POS"
        ? esNave
          ? "Venta mostrador (posnet)"
          : "Venta mostrador (QR Mercado Pago)"
        : venta.canal === "ONLINE"
          ? esNaveOnline
            ? "Venta tienda online (tarjeta)"
            : "Venta tienda online (transferencia)"
          : "Venta Self Checkout",
    usuario,
  });
  if (stock.error) return { error: stock.error };

  // El referido de profesional recién se registra acá (no al armar el
  // pedido) — así un carrito abandonado antes de pagar nunca genera un
  // referido ni comisión. El % de cada marca se vuelve a calcular con la
  // config vigente de ahora mismo (normalmente pasan pocos minutos entre el
  // pedido y el cobro, así que en la práctica es el mismo % que vio el
  // cliente al armar el carrito).
  //
  // A quién le suma: a la del código que se guardó en la venta, o —si nadie
  // lo dijo— a la profesional de la que el cliente es paciente. El paciente
  // tiene su beneficio solo en su primera compra (lib/pacientesProfesional.ts).
  let puntosExtra = 0;
  let descuentoBeneficioReal = 0;
  const referido = await resolverReferidoVenta(supabase, {
    idCodigo: venta.id_codigo_profesional,
    idCliente: venta.id_cliente,
    compradorEsProfesional: false,
    idVentaActual: idVenta,
  });
  if (!referido.error && referido.idCodigo && referido.idProfesional) {
    const resultado = await calcularBeneficioReferido(
      supabase,
      // Los renglones de un combo no suman para la profesional (lib/combos.ts).
      (detalle ?? []).filter((d) => !d.id_combo).map((d) => ({
        idVariante: d.id_variante,
        idDetalleVenta: d.id_detalle,
        idProducto: null,
        idMarca: d.id_marca,
        cantidad: d.cantidad,
        precioUnitario: d.precio_unitario,
        importe: d.subtotal ?? d.precio_unitario * d.cantidad,
      })),
      { conBeneficioCliente: referido.conBeneficioCliente }
    );
    descuentoBeneficioReal = resultado.descuentoTotal;
    await registrarReferido(supabase, {
      idVenta,
      idCliente: venta.id_cliente,
      idCodigo: referido.idCodigo,
      idProfesional: referido.idProfesional,
      idLocal: venta.id_local,
      usosActuales: referido.usosActuales,
      totalVenta: total,
      resultado,
      contarUso: referido.contarUso,
    });
    await cerrarReferidoVenta(supabase, referido, venta.id_cliente, resultado.descuentoTotal + resultado.puntosExtraMonto);
    if (venta.id_cliente) puntosExtra = await puntosExtraPorMonto(supabase, resultado.puntosExtraMonto);
  }

  // Mismo criterio que arriba: el canje con puntos propios de un profesional
  // recién se descuenta de su saldo cuando se confirma el cobro, no al armar
  // el pedido. El monto por marca se recalcula sumando los productos reales
  // de esa marca en esta venta — nunca se confía en un monto guardado.
  let descuentoCanjeProfesionalReal = 0;
  if (venta.id_profesional_canje && venta.marcas_canje && venta.marcas_canje.length > 0) {
    const subtotalPorMarca = new Map<string, number>();
    for (const d of detalle ?? []) {
      if (!d.id_marca || !venta.marcas_canje.includes(d.id_marca)) continue;
      subtotalPorMarca.set(d.id_marca, (subtotalPorMarca.get(d.id_marca) ?? 0) + (d.subtotal ?? d.precio_unitario * d.cantidad));
    }
    descuentoCanjeProfesionalReal = [...subtotalPorMarca.values()].reduce((acc, m) => acc + m, 0);
    await registrarCanje(supabase, {
      idProfesional: venta.id_profesional_canje,
      idVenta,
      porMarca: [...subtotalPorMarca.entries()].map(([idMarca, monto]) => ({ idMarca, monto })),
      usuario,
    });
  }

  // El descuento por puntos WiiGo del cliente se aplica recién acá (mismo
  // criterio que el referido y el canje de profesional de arriba) —
  // recalculado desde el subtotal real de la venta, nunca desde el número
  // que se guardó al armar el pedido.
  if (venta.id_cliente && (venta.puntos_canjeados ?? 0) > 0) {
    const subtotalReal = (detalle ?? []).reduce((acc, d) => acc + (d.subtotal ?? d.precio_unitario * d.cantidad), 0);
    const montoAntesDePuntos = Math.max(subtotalReal - descuentoBeneficioReal - descuentoCanjeProfesionalReal, 0);
    const infoPuntos = await calcularCanjePuntos(supabase, venta.id_cliente, montoAntesDePuntos, lineasPuntos);
    await aplicarCanjePuntos(supabase, venta.id_cliente, infoPuntos.puntosNecesarios);
  }

  // Sin cliente identificado no hay a quién sumarle los puntos, así que
  // la venta queda con 0 aunque la regla general esté activa. Un profesional
  // no suma puntos de club en sus propias compras (ver esProfesionalActivo).
  // Los puntos extra por código de profesional (para el cliente referenciado)
  // se suman aparte, arriba de los normales.
  let esProfesional = false;
  if (venta.id_cliente) {
    const { data: clienteDni } = await supabase.from("clientes").select("dni").eq("id_cliente", venta.id_cliente).maybeSingle();
    esProfesional = await esProfesionalActivo(supabase, clienteDni?.dni ?? null);
  }
  // La primera compra con el descuento de una profesional no suma puntos del
  // club: ya tiene su beneficio (Gonzalo, 2026-11-02). Las siguientes, sí.
  const conBienvenida = descuentoBeneficioReal > 0;
  const puntosGenerados =
    (venta.id_cliente && !esProfesional && !conBienvenida ? await calcularPuntosGanados(supabase, lineasPuntos, total) : 0) + puntosExtra;
  await supabase.from("ventas").update({ puntos_generados: puntosGenerados }).eq("id_venta", idVenta);

  if (venta.id_cliente && puntosGenerados > 0) {
    const { data: cliente } = await supabase
      .from("clientes")
      .select("puntos")
      .eq("id_cliente", venta.id_cliente)
      .maybeSingle();
    await supabase
      .from("clientes")
      .update({ puntos: (cliente?.puntos ?? 0) + puntosGenerados })
      .eq("id_cliente", venta.id_cliente);
  }

  // Recién acá se factura: el cobro ya está acreditado. Nunca tira error —
  // si ARCA falla, la venta queda cobrada igual y aparece en Ventas como
  // pendiente de facturar (ver lib/arca/config.ts).
  await facturarAlAcreditarse(idVenta, venta.medio_pago as string);

    // Los avisos los dispara la pantalla en un pedido aparte, no se esperan
    // acá: ver el encabezado de lib/avisosEnviar.ts.
    revalidatePath("/cobros-efectivo");
    revalidatePath("/clientes");
    revalidatePath("/ventas");
    return { error: null, vueltoGuardado, vueltoDejado, vueltoEmpleado };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo confirmar el cobro" };
  }
}

export async function cancelarPedido(idVenta: string, motivo: string): Promise<{ error: string | null; pagoEnCurso?: boolean }> {
  try {
    const supabase = getSupabaseServerClient();
    // Con QR: si el cliente ya pagó, no se cancela (30/12, lib/pagoTardio.ts).
    if (await hayPagoEnCurso(supabase, idVenta)) return { error: AVISO_PAGO_EN_CURSO, pagoEnCurso: true };
    const { error } = await supabase
      .from("ventas")
      .update({
        estado: "CANCELADA",
        motivo_cancelacion: motivo || "Cancelado por el personal",
        fecha_cancelacion: new Date().toISOString(),
      })
      .eq("id_venta", idVenta)
      .eq("estado", "PENDIENTE_PAGO");
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/cobros-efectivo");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cancelar el pedido" };
  }
}
