"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { esRolInterno } from "@/lib/rolesInternos";
import { friendlyDbError } from "@/lib/errors";
import { telefonoArgentino } from "@/lib/telefonoArgentino";
import { cargarGondola, nombreCortoZona, ubicacionDe } from "@/lib/gondola";
import { insertarRenglonesVenta } from "@/lib/costoAlVender";
import { confirmarCobro, cancelarPedido } from "@/app/(app)/cobros-efectivo/actions";
import {
  COLUMNAS_PEDIDO,
  ESTADOS_ABIERTOS,
  FALTA_SQL_ONLINE,
  avisarCliente,
  cuantosHay,
  MOTIVO_PAGO_INCOMPLETO,
  itemsDe,
  palabraCoincide,
  totalesDe,
  pagaAntes,
  vencerPedidosOnline,
  type EstadoOnline,
  type FilaPedidoOnline,
  type ItemOnline,
  type PagoOnline,
} from "@/lib/pedidosOnline";

// «Pedidos online» (Gonzalo, 2026-11-16, maqueta aprobada): tres columnas,
// 1 Nuevos → 2 Armando → 3 Listos. Tarjetas chicas que abren una ventana con
// los productos y su lugar en la góndola, y UN botón para el paso siguiente.
// Si falta algo, «Falta» en el producto: el total se recalcula, y si ya
// transfirió queda «Devolver $X». Ver lib/pedidosOnline.ts.

async function sesionQueVe() {
  const s = await obtenerSesionConPantallas();
  return s && esRolInterno(s.rol) && (puedeVerPantalla(s, "pedidos-online") || puedeVerPantalla(s, "pedidos")) ? s : null;
}
const SIN_PERMISO = "No tenés habilitados los pedidos online.";

export type ItemEquipo = ItemOnline & { ubicacion: string | null };
export type PedidoOnlineEquipo = {
  idPedido: string;
  numero: number;
  codigo: string;
  estado: EstadoOnline;
  pago: PagoOnline;
  pagoOk: boolean;
  nombre: string;
  dni: string;
  creado: string;
  items: ItemEquipo[];
  totalLista: number;
  totalEfectivo: number;
  original: number;
  devolver: number;
  devuelto: boolean;
  motivo: string | null;
  entregadoAt: string | null;
  canceladoAt: string | null;
  listoAt: string | null;
  /** Su WhatsApp (10 dígitos), si lo dejó en la tienda (28/11). */
  telefono: string | null;
};

function armar(f: FilaPedidoOnline, ubicacion: (idProducto: string) => string | null, telefono: string | null = null): PedidoOnlineEquipo {
  const items = itemsDe(f).map((i) => ({ ...i, ubicacion: ubicacion(i.idProducto) }));
  const t = totalesDe(items);
  return {
    idPedido: f.id_pedido,
    numero: Number(f.numero),
    codigo: f.codigo,
    estado: f.estado,
    pago: f.pago,
    pagoOk: Boolean(f.pago_ok_at),
    nombre: f.nombre,
    dni: f.dni,
    creado: f.creado,
    items,
    totalLista: t.lista,
    totalEfectivo: t.efectivo,
    original: t.original,
    devolver: Number(f.devolver) || 0,
    devuelto: Boolean(f.devuelto_at),
    motivo: f.motivo_cancelacion,
    entregadoAt: f.entregado_at,
    canceladoAt: f.cancelado_at,
    listoAt: f.listo_at,
    telefono,
  };
}

/** El WhatsApp de cada cliente (lo deja al hacer el pedido en la tienda). */
async function telefonosDe(supabase: SupabaseClient, filas: FilaPedidoOnline[]) {
  const ids = [...new Set(filas.map((f) => f.id_cliente).filter(Boolean))];
  if (!ids.length) return new Map<string, string>();
  const { data } = await supabase.from("clientes").select("id_cliente, telefono").in("id_cliente", ids);
  return new Map(((data ?? []) as { id_cliente: string; telefono: string | null }[]).filter((c) => c.telefono).map((c) => [c.id_cliente, c.telefono as string]));
}

export async function listarPedidosOnline(): Promise<{ disponible: boolean; activos: PedidoOnlineEquipo[]; historial: Historial }> {
  const vacio: Historial = { error: null, filas: [], total: 0, resumen: { clientes: 0, pedidos: 0, monto: 0 } };
  if (!(await sesionQueVe())) return { disponible: true, activos: [], historial: vacio };
  const supabase = getSupabaseServerClient();
  await vencerPedidosOnline(supabase);
  const activosRes = await supabase.from("pedidos_online").select(COLUMNAS_PEDIDO).in("estado", ESTADOS_ABIERTOS).order("creado");
  if (activosRes.error) return { disponible: false, activos: [], historial: vacio };

  // El lugar de cada producto en la góndola, para ir directo a buscarlo.
  const activos = (activosRes.data ?? []) as FilaPedidoOnline[];
  const idLocal = activos.find((a) => a.id_local)?.id_local ?? null;
  const [gondola, telefonos, historial] = await Promise.all([
    idLocal ? cargarGondola(supabase, idLocal).catch(() => null) : Promise.resolve(null),
    telefonosDe(supabase, activos),
    historialPedidosOnline({}),
  ]);
  const ubicacion = (idProducto: string) => {
    const u = ubicacionDe(gondola ?? [], idProducto);
    return u ? `${nombreCortoZona(gondola ?? [], u.modulo)} · fila ${u.fila} · lugar ${u.columna}` : null;
  };
  return { disponible: true, activos: activos.map((a) => armar(a, ubicacion, telefonos.get(a.id_cliente) ?? null)), historial };
}

/* ---------- Historial (Gonzalo, 28/11): todos los pedidos ya cerrados, con buscador ---------- */

export type FilaHistorial = PedidoOnlineEquipo & {
  /** Lo que se cobró de verdad (la venta); si no hay venta, el total del pedido. */
  cobrado: number;
  /** Cómo pagó en la caja, si pagaba al retirar (EFECTIVO, POSNET…). */
  medioVenta: string | null;
  /** Qué número de compra online es para ese cliente (1 = la primera). */
  compraN: number;
};
export type Historial = {
  error: string | null;
  filas: FilaHistorial[];
  /** Cuántos hay con ese filtro (para «Ver más»). */
  total: number;
  /** De todos los entregados: clientes distintos, pedidos y plata. */
  resumen: { clientes: number; pedidos: number; monto: number };
};

export async function historialPedidosOnline(op: { q?: string; estado?: "ENTREGADO" | "CANCELADO"; desde?: number; cantidad?: number }): Promise<Historial> {
  const vacio: Historial = { error: null, filas: [], total: 0, resumen: { clientes: 0, pedidos: 0, monto: 0 } };
  if (!(await sesionQueVe())) return { ...vacio, error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const estado = op.estado === "CANCELADO" ? "CANCELADO" : "ENTREGADO";
  const desde = Math.max(0, Math.floor(op.desde ?? 0));
  const cantidad = Math.min(50, Math.max(1, Math.floor(op.cantidad ?? 10)));

  let consulta = supabase
    .from("pedidos_online")
    .select(COLUMNAS_PEDIDO, { count: "exact" })
    .eq("estado", estado)
    .order(estado === "ENTREGADO" ? "entregado_at" : "cancelado_at", { ascending: false, nullsFirst: false })
    .order("creado", { ascending: false });
  // Un pago con tarjeta empezado y no terminado nunca fue un pedido (24/11).
  if (estado === "CANCELADO") consulta = consulta.or(`motivo_cancelacion.is.null,motivo_cancelacion.neq."${MOTIVO_PAGO_INCOMPLETO}"`);
  // Busca por nombre, DNI o número de pedido.
  const q = (op.q ?? "").trim().replace(/[,()%*]/g, " ").replace(/\s+/g, " ").slice(0, 60);
  if (q) {
    const digitos = q.replace(/[#.\s]/g, "");
    if (/^\d+$/.test(digitos)) consulta = consulta.or(`dni.ilike.%${digitos}%${digitos.length <= 6 ? `,numero.eq.${digitos}` : ""}`);
    else consulta = consulta.ilike("nombre", `%${q}%`);
  }
  const [pagina, entregados] = await Promise.all([
    consulta.range(desde, desde + cantidad - 1),
    // Para el resumen y el «3.ª compra»: todos los entregados, livianos.
    supabase.from("pedidos_online").select("id_pedido, id_cliente, dni, id_venta, total_lista, entregado_at, creado").eq("estado", "ENTREGADO").order("creado"),
  ]);
  if (pagina.error) return { ...vacio, error: FALTA_SQL_ONLINE };

  const todos = (entregados.data ?? []) as { id_pedido: string; id_cliente: string | null; dni: string; id_venta: string | null; total_lista: number; creado: string }[];
  const filas = (pagina.data ?? []) as FilaPedidoOnline[];
  const idsVenta = [...new Set([...todos.map((t) => t.id_venta), ...filas.map((f) => f.id_venta)].filter((x): x is string => !!x))];
  const [ventasRes, telefonos] = await Promise.all([
    idsVenta.length ? supabase.from("ventas").select("id_venta, total, medio_pago").in("id_venta", idsVenta) : Promise.resolve({ data: [] }),
    telefonosDe(supabase, filas),
  ]);
  const venta = new Map(((ventasRes.data ?? []) as { id_venta: string; total: number; medio_pago: string | null }[]).map((v) => [v.id_venta, v]));

  // Qué número de compra es cada pedido entregado para su cliente.
  const nroCompra = new Map<string, number>();
  const porCliente = new Map<string, number>();
  for (const t of todos) {
    const quien = t.id_cliente ?? t.dni;
    const n = (porCliente.get(quien) ?? 0) + 1;
    porCliente.set(quien, n);
    nroCompra.set(t.id_pedido, n);
  }
  const monto = todos.reduce((s, t) => s + (t.id_venta && venta.get(t.id_venta) ? Number(venta.get(t.id_venta)!.total) || 0 : Number(t.total_lista) || 0), 0);

  return {
    error: null,
    total: pagina.count ?? filas.length,
    resumen: { clientes: porCliente.size, pedidos: todos.length, monto },
    filas: filas.map((f) => {
      const base = armar(f, () => null, telefonos.get(f.id_cliente) ?? null);
      const v = f.id_venta ? venta.get(f.id_venta) : undefined;
      return { ...base, cobrado: v ? Number(v.total) || 0 : base.totalLista, medioVenta: v?.medio_pago ?? null, compraN: nroCompra.get(f.id_pedido) ?? 0 };
    }),
  };
}

async function traer(supabase: SupabaseClient, idPedido: string) {
  const { data, error } = await supabase.from("pedidos_online").select(COLUMNAS_PEDIDO).eq("id_pedido", idPedido).maybeSingle();
  return { fila: (data as FilaPedidoOnline | null) ?? null, error };
}

/**
 * Al retirar: el cliente dice su DNI y su palabra secreta (como Mercado Libre).
 * La tablet no conoce la palabra: pregunta acá si es la correcta.
 */
export async function verificarPalabraOnline(idPedido: string, palabra: string): Promise<{ error: string | null; ok: boolean }> {
  const s = await sesionQueVe();
  if (!s) return { error: SIN_PERMISO, ok: false };
  const { fila } = await traer(getSupabaseServerClient(), idPedido);
  if (!fila || fila.estado !== "LISTO") return { error: "Ese pedido no está listo para entregar.", ok: false };
  return { error: null, ok: palabraCoincide(fila.codigo, palabra) };
}

/**
 * El Dueño entrega sin la palabra (21/11: el #1010 lo retiraron y nadie lo marcó;
 * al día siguiente el cliente ya no estaba para decirla). Solo admin: el equipo
 * sigue necesitando la palabra.
 */
export async function autorizarSinPalabra(idPedido: string): Promise<{ error: string | null; ok: boolean }> {
  const s = await sesionQueVe();
  if (!s || s.rol !== "admin") return { error: "Solo el Dueño puede entregar sin la palabra.", ok: false };
  const { fila } = await traer(getSupabaseServerClient(), idPedido);
  if (!fila || fila.estado !== "LISTO") return { error: "Ese pedido no está listo para entregar.", ok: false };
  return { error: null, ok: true };
}

function refrescar() {
  revalidatePath("/pedidos-online");
}

/**
 * «Cargar WhatsApp» (Gonzalo, 28/11): el cliente no lo dejó en la tienda (pedidos de antes, o
 * llamó por teléfono). Queda en su ficha de cliente, para este pedido y los que vengan.
 */
export async function guardarWhatsAppPedido(idPedido: string, crudo: string): Promise<{ error: string | null; telefono?: string }> {
  if (!(await sesionQueVe())) return { error: SIN_PERMISO };
  const telefono = telefonoArgentino(crudo);
  if (!telefono) return { error: "Revisá el número: con la característica, por ejemplo 261 555-1234." };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila?.id_cliente) return { error: "No se encontró el cliente de ese pedido." };
  const { error } = await supabase.from("clientes").update({ telefono }).eq("id_cliente", fila.id_cliente);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null, telefono };
}

/** «Llegó la transferencia»: el equipo la vio en la cuenta de Mercado Pago. */
export async function confirmarTransferencia(idPedido: string): Promise<{ error: string | null }> {
  const s = await sesionQueVe();
  if (!s) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("pedidos_online")
    .update({ pago_ok_at: new Date().toISOString(), pago_ok_por: s.nombre })
    .eq("id_pedido", idPedido)
    .eq("pago", "TRANSFERENCIA")
    .is("pago_ok_at", null)
    .in("estado", ESTADOS_ABIERTOS)
    .select("id_pedido")
    .maybeSingle();
  if (error) return { error: FALTA_SQL_ONLINE };
  if (!data) return { error: "Ese pedido ya tenía la transferencia confirmada." };
  await avisarCliente(supabase, idPedido, "PAGO_OK");
  refrescar();
  return { error: null };
}

/** Paso 1 → 2. Con transferencia, solo después de ver la plata. */
export async function aceptarPedidoOnline(idPedido: string): Promise<{ error: string | null }> {
  if (!(await sesionQueVe())) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila || fila.estado !== "NUEVO") return { error: "Ese pedido ya no está en Nuevos." };
  if (fila.pago === "TRANSFERENCIA" && !fila.pago_ok_at) return { error: "Primero tiene que llegar la transferencia." };
  if (fila.pago === "TARJETA" && !fila.pago_ok_at) return { error: "Todavía no entró el pago con tarjeta." };
  const { data } = await supabase
    .from("pedidos_online")
    .update({ estado: "ARMANDO", aceptado_at: new Date().toISOString() })
    .eq("id_pedido", idPedido)
    .eq("estado", "NUEVO")
    .select("id_pedido")
    .maybeSingle();
  if (!data) return { error: "Ese pedido ya no está en Nuevos." };
  await avisarCliente(supabase, idPedido, "ACEPTADO");
  refrescar();
  return { error: null };
}

/** Tildar un producto mientras se arma. */
export async function marcarItemOnline(idItem: string, armado: boolean): Promise<{ error: string | null }> {
  if (!(await sesionQueVe())) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("pedidos_online_items").update({ armado, ...(armado ? { hay: null } : {}) }).eq("id_item", idItem);
  return { error: error ? FALTA_SQL_ONLINE : null };
}

/**
 * «Falta»: cuántos se encontraron (0 = no había). null lo deshace.
 * Se puede cambiar mientras se arma; recién al tocar «Listo» queda como
 * diferencia de stock (así un toque equivocado no ensucia nada).
 */
export async function marcarFaltaOnline(idItem: string, hay: number | null): Promise<{ error: string | null }> {
  if (!(await sesionQueVe())) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { data: item } = await supabase.from("pedidos_online_items").select("cantidad, id_pedido, pedidos_online!inner(estado)").eq("id_item", idItem).maybeSingle();
  if (!item) return { error: "No se encontró ese producto." };
  const estado = (item.pedidos_online as unknown as { estado: string } | null)?.estado;
  if (estado !== "ARMANDO") return { error: "Solo se marca lo que falta mientras se arma el pedido." };
  const n = hay == null ? null : Math.floor(Number(hay));
  if (n != null && (!(n >= 0) || n >= Number(item.cantidad))) return { error: "Elegí cuántos encontraste." };
  const { error } = await supabase.from("pedidos_online_items").update({ hay: n, armado: false }).eq("id_item", idItem);
  return { error: error ? FALTA_SQL_ONLINE : null };
}

// Lo que faltó al armar NO toca el stock (Gonzalo, 16/11): si el chico no lo
// encontró porque estaba en el depósito o mal acomodado, le borraba todo el
// stock de un toque. Ese producto sale solo en el próximo conteo del turno
// (lib/conteoStock.ts, «No lo encontraron para un pedido online»): si el
// conteo confirma que no hay, ahí se ajusta y la diferencia le llega a Gonzalo.

/** Paso 2 → 3. Con lo que faltó, el total nuevo y lo que hay que devolver. */
export async function marcarListoOnline(idPedido: string): Promise<{ error: string | null }> {
  const s = await sesionQueVe();
  if (!s) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila || fila.estado !== "ARMANDO") return { error: "Ese pedido ya no está armándose." };
  const items = itemsDe(fila);
  if (items.some((i) => !i.armado && i.hay == null)) return { error: "Tildá cada producto o marcá lo que falta." };
  if (items.every((i) => i.hay === 0)) return { error: "No hay nada de este pedido: cancelalo." };
  const t = totalesDe(items);
  const devolver = pagaAntes(fila.pago) && fila.pago_ok_at ? Math.max(0, t.falto) : 0;
  const { data } = await supabase
    .from("pedidos_online")
    .update({ estado: "LISTO", listo_at: new Date().toISOString(), devolver })
    .eq("id_pedido", idPedido)
    .eq("estado", "ARMANDO")
    .select("id_pedido")
    .maybeSingle();
  if (!data) return { error: "Ese pedido ya no está armándose." };
  await avisarCliente(supabase, idPedido, "LISTO");
  refrescar();
  revalidatePath("/stock/conteos");
  return { error: null };
}

export async function cancelarPedidoOnline(idPedido: string, motivo: string): Promise<{ error: string | null }> {
  const s = await sesionQueVe();
  if (!s) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila || !ESTADOS_ABIERTOS.includes(fila.estado)) return { error: "Ese pedido ya estaba cerrado." };
  const items = itemsDe(fila);
  // Ya transfirió o pagó con tarjeta: se le devuelve todo.
  const devolver = pagaAntes(fila.pago) && fila.pago_ok_at ? totalesDe(items).original : 0;
  const { data } = await supabase
    .from("pedidos_online")
    .update({ estado: "CANCELADO", cancelado_at: new Date().toISOString(), motivo_cancelacion: (motivo || "Cancelado por el equipo").slice(0, 200), devolver })
    .eq("id_pedido", idPedido)
    .in("estado", ESTADOS_ABIERTOS)
    .select("id_pedido")
    .maybeSingle();
  if (!data) return { error: "Ese pedido ya estaba cerrado." };
  // «No hay nada»: lo que no se encontró sale en el próximo conteo del turno (no se toca el stock).
  await avisarCliente(supabase, idPedido, "CANCELADO");
  refrescar();
  return { error: null };
}

/** Las líneas de la venta: lo que se lleva de verdad (si faltó algo, ya descontado). */
function renglones(items: ItemOnline[], precio: "lista" | "efectivo") {
  return items
    .filter((i) => cuantosHay(i) > 0)
    .map((i) => {
      const unitario = precio === "lista" ? i.precioLista : i.precioEfectivo;
      return { idVariante: i.idVariante, idMarca: i.idMarca, cantidad: cuantosHay(i), unitario, subtotal: unitario * cuantosHay(i) };
    });
}

/**
 * Paso 3, pagado por transferencia: se entrega y queda la venta (canal ONLINE,
 * Mercado Pago · Transferencia, precio de góndola) con confirmarCobro — el
 * mismo cobro de la caja: stock, puntos, profesional y factura.
 * Si había que devolver plata, primero se confirma que se devolvió.
 */
export async function entregarPedidoOnline(idPedido: string, yaDevolvi: boolean): Promise<{ error: string | null; idVenta?: string }> {
  const s = await sesionQueVe();
  if (!s) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila || fila.estado !== "LISTO") return { error: "Ese pedido no está listo para entregar." };
  if (!pagaAntes(fila.pago) || !fila.pago_ok_at) return { error: "Este pedido se cobra en la caja." };
  if (!fila.id_local) return { error: "El pedido no tiene local." };
  const conTarjeta = fila.pago === "TARJETA";
  const devolver = Number(fila.devolver) || 0;
  if (devolver > 0 && !fila.devuelto_at && !yaDevolvi)
    return { error: `Antes de entregarlo, devolvele ${"$" + Math.round(devolver).toLocaleString("es-AR")}${conTarjeta ? " desde Nave (Cobros → esa venta → Devolver)" : ""}.` };

  const lineas = renglones(itemsDe(fila), "lista");
  const total = lineas.reduce((t, l) => t + l.subtotal, 0);

  // La venta se arma pendiente y la confirma confirmarCobro, como en la caja.
  const { data: venta, error: errorVenta } = await supabase
    .from("ventas")
    .insert({
      canal: "ONLINE",
      id_cliente: fila.id_cliente,
      id_local: fila.id_local,
      subtotal: total,
      descuento: 0,
      descuento_puntos: 0,
      puntos_canjeados: 0,
      total,
      estado: "PENDIENTE_PAGO",
      // Con tarjeta entró por Nave (el mismo que el posnet): así lleva su comisión (18/11).
      medio_pago: conTarjeta ? "POSNET" : "MERCADO_PAGO",
      usuario: s.nombre,
      terminal: "ONLINE",
      factura_doc_tipo: 96,
      factura_doc_nro: fila.dni,
    })
    .select("id_venta, numero")
    .single();
  if (errorVenta) return { error: friendlyDbError(errorVenta) };
  const { error: errorDetalle } = await insertarRenglonesVenta(
    supabase,
    lineas.map((l) => ({ id_venta: venta.id_venta as string, id_variante: l.idVariante, id_marca: l.idMarca, cantidad: l.cantidad, precio_unitario: l.unitario, subtotal: l.subtotal }))
  );
  if (errorDetalle) {
    await cancelarPedido(venta.id_venta as string, "No se pudo armar la venta del pedido online").catch(() => null);
    return { error: friendlyDbError(errorDetalle) };
  }
  const cobro = await confirmarCobro(
    venta.id_venta as string,
    total,
    conTarjeta ? (fila.nave_forma === "POSNET_DEBITO" ? "POSNET_DEBITO" : "POSNET_CREDITO") : "TRANSFERENCIA",
    s.nombre
  );
  if (cobro.error) {
    await cancelarPedido(venta.id_venta as string, "No se pudo confirmar el cobro del pedido online").catch(() => null);
    return { error: cobro.error };
  }

  const ahora = new Date().toISOString();
  await supabase
    .from("pedidos_online")
    .update({
      estado: "ENTREGADO",
      entregado_at: ahora,
      id_venta: venta.id_venta,
      ...(devolver > 0 && !fila.devuelto_at ? { devuelto_at: ahora, devuelto_por: s.nombre } : {}),
    })
    .eq("id_pedido", idPedido);
  await avisarCliente(supabase, idPedido, "ENTREGADO");
  refrescar();
  revalidatePath("/ventas");
  return { error: null, idVenta: venta.id_venta as string };
}

/**
 * El Dueño entrega SIN abrir la caja del local (Gonzalo, 17/12: «la caja es de
 * los operativos»), y dice cómo le pagaron:
 * - EFECTIVO: precio de efectivo; la plata entra a la Caja Administración.
 * - TRANSFERENCIA: transferencia o QR a precio de lista; no pasa por ninguna caja.
 * Solo el Dueño.
 */
export async function entregarSinCajaDueno(idPedido: string, medio: "EFECTIVO" | "TRANSFERENCIA"): Promise<{ error: string | null; idVenta?: string }> {
  const s = await obtenerSesionConPantallas();
  if (!s || s.rol !== "admin") return { error: "Solo el Dueño puede cobrar sin abrir la caja." };
  const supabase = getSupabaseServerClient();
  const { fila } = await traer(supabase, idPedido);
  if (!fila || fila.estado !== "LISTO") return { error: "Ese pedido no está listo para entregar." };
  if (fila.pago !== "AL_RETIRAR") return { error: "Este pedido ya estaba pago: entregalo con «Entregar»." };
  if (!fila.id_local) return { error: "El pedido no tiene local." };

  const efectivo = medio === "EFECTIVO";
  const lineas = renglones(itemsDe(fila), efectivo ? "efectivo" : "lista");
  const total = lineas.reduce((t, l) => t + l.subtotal, 0);
  const { data: venta, error: errorVenta } = await supabase
    .from("ventas")
    .insert({
      canal: "ONLINE",
      id_cliente: fila.id_cliente,
      id_local: fila.id_local,
      subtotal: total,
      descuento: 0,
      descuento_puntos: 0,
      puntos_canjeados: 0,
      total,
      estado: "PENDIENTE_PAGO",
      medio_pago: efectivo ? "EFECTIVO" : "MERCADO_PAGO",
      usuario: s.nombre,
      terminal: "ONLINE",
      factura_doc_tipo: 96,
      factura_doc_nro: fila.dni,
    })
    .select("id_venta, numero")
    .single();
  if (errorVenta) return { error: friendlyDbError(errorVenta) };
  const { error: errorDetalle } = await insertarRenglonesVenta(
    supabase,
    lineas.map((l) => ({ id_venta: venta.id_venta as string, id_variante: l.idVariante, id_marca: l.idMarca, cantidad: l.cantidad, precio_unitario: l.unitario, subtotal: l.subtotal }))
  );
  if (errorDetalle) {
    await cancelarPedido(venta.id_venta as string, "No se pudo armar la venta del pedido online").catch(() => null);
    return { error: friendlyDbError(errorDetalle) };
  }
  // Canal ONLINE: confirmarCobro no pide turno abierto.
  const cobro = await confirmarCobro(venta.id_venta as string, total, efectivo ? undefined : "TRANSFERENCIA", s.nombre);
  if (cobro.error) {
    await cancelarPedido(venta.id_venta as string, "No se pudo confirmar el cobro del pedido online").catch(() => null);
    return { error: cobro.error };
  }
  // En efectivo la plata la tiene el Dueño: entra a la Caja Administración.
  if (efectivo) {
    const { error: errorCaja } = await supabase.from("movimientos_caja_admin").insert({
      tipo: "DEPOSITO_MANUAL",
      monto: total,
      descripcion: `Pedido online ${fila.codigo} · ${fila.nombre ?? ""} · cobrado en efectivo por el Dueño (venta #${String(venta.numero).padStart(4, "0")})`,
      usuario: s.nombre,
    });
    if (errorCaja) console.error("No se pudo anotar en la Caja Administración:", errorCaja.message);
  }

  await supabase.from("pedidos_online").update({ estado: "ENTREGADO", entregado_at: new Date().toISOString(), id_venta: venta.id_venta }).eq("id_pedido", idPedido);
  await avisarCliente(supabase, idPedido, "ENTREGADO");
  refrescar();
  revalidatePath("/ventas");
  return { error: null, idVenta: venta.id_venta as string };
}

/**
 * Lo llama la caja (POS) cuando cobró un pedido que se pagaba al retirar: la
 * venta pasa a canal ONLINE (así se sabe cuáles son de la tienda) y el pedido
 * queda entregado.
 */
export async function entregarOnlineDesdeCaja(idPedido: string, idVenta: string): Promise<{ error: string | null }> {
  const s = await obtenerSesionConPantallas();
  if (!s || !esRolInterno(s.rol) || !(puedeVerPantalla(s, "pos") || puedeVerPantalla(s, "pedidos-online") || puedeVerPantalla(s, "pedidos"))) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  const { data } = await supabase
    .from("pedidos_online")
    .update({ estado: "ENTREGADO", entregado_at: new Date().toISOString(), id_venta: idVenta })
    .eq("id_pedido", idPedido)
    .in("estado", ESTADOS_ABIERTOS)
    .select("id_pedido")
    .maybeSingle();
  if (!data) return { error: null };
  await supabase.from("ventas").update({ canal: "ONLINE" }).eq("id_venta", idVenta);
  await avisarCliente(supabase, idPedido, "ENTREGADO");
  revalidatePath("/pedidos-online");
  revalidatePath("/ventas");
  return { error: null };
}
