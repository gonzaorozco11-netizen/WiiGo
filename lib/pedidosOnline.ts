import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica, urlTienda } from "@/lib/urlPublica";
import { fechaHoraArgentina } from "@/lib/horarios";
import { leerMailsResumen, PARAMETRO_MAILS_RESUMEN } from "@/lib/resumenTurno";

// Los pedidos de la tienda online (partes 3 y 4, Gonzalo 2026-11-16).
//
// El cliente arma el pedido en app.wiigo.com.ar/tienda, entra con su DNI y
// elige cómo paga:
//   - TRANSFERENCIA al alias de Mercado Pago, a precio de góndola. El equipo
//     ve la plata y la confirma (sin link de pago: la comisión es cara).
//   - AL_RETIRAR, en la caja: efectivo (precio de efectivo), QR o posnet.
// El equipo lo mueve en «Pedidos online» en tres pasos: 1 Nuevos → 2 Armando
// → 3 Listos. Al cliente le llega un mail en cada paso, y lo sigue en la tienda.
//
// La venta (canal ONLINE) se crea recién al entregar, con lo que se llevó de
// verdad: si faltó algo, la venta, el stock y los puntos ya salen bien, y lo
// que haya que devolver de una transferencia queda anotado en el pedido.
// Tablas: sql/tienda-pedidos.sql.

export const FALTA_SQL_ONLINE = "Falta correr sql/tienda-pedidos.sql en Supabase.";

/**
 * PAGANDO (24/11, Gonzalo: «que el pedido figure solo cuando está pago»): con tarjeta, el
 * pedido nace así mientras el cliente paga dentro de «Finalizar compra». No lo ve nadie
 * (ni el cliente en su seguimiento ni el equipo), no reserva stock y no manda mails. Al
 * aprobarse el pago pasa a NUEVO; si no se paga, se cancela solo y en silencio
 * (MOTIVO_PAGO_INCOMPLETO). Ver lib/pagoTarjetaOnline.ts y sql/tienda-pago-embebido.sql.
 */
export type EstadoOnline = "PAGANDO" | "NUEVO" | "ARMANDO" | "LISTO" | "ENTREGADO" | "CANCELADO";
/** TARJETA (18/11): débito, crédito o dinero en cuenta por Nave (lib/nave.ts, sql/tienda-pago-tarjeta.sql). */
export type PagoOnline = "TRANSFERENCIA" | "AL_RETIRAR" | "TARJETA";
/** Se paga antes de armarlo (transferencia o tarjeta): si falta algo o se cancela, hay que devolver. */
export const pagaAntes = (pago: PagoOnline) => pago === "TRANSFERENCIA" || pago === "TARJETA";
export const ESTADOS_ABIERTOS: EstadoOnline[] = ["NUEVO", "ARMANDO", "LISTO"];

// Lo que el cliente necesita para transferir. El alias sale de Configuración
// (MP_ALIAS_TRANSFERENCIA, el mismo de la caja); lo demás son los datos de la
// cuenta que pasó Gonzalo.
export const CUENTA_TRANSFERENCIA = {
  alias: "wiigo.bienestar",
  cvu: "0000003100030560010001",
  titular: "NUOVO IMPERO S.A.S.",
  link: "https://mpago.la/2JN6J7p",
};

export async function datosTransferencia(supabase: SupabaseClient) {
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", "MP_ALIAS_TRANSFERENCIA").maybeSingle();
  const alias = (data?.valor as string | null)?.trim();
  return { ...CUENTA_TRANSFERENCIA, alias: alias || CUENTA_TRANSFERENCIA.alias };
}

/** El código de retiro: WG- y cuatro letras o números que no se confunden (sin 0/O, 1/I/L). */
export function codigoRetiro() {
  const letras = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const n = crypto.getRandomValues(new Uint32Array(4));
  return `WG-${Array.from(n, (x) => letras[x % letras.length]).join("")}`;
}

// La palabra secreta para retirar (Gonzalo, 16/11, «como Mercado Libre»): en
// la estación el cliente dice su DNI y una palabra fácil. Sale del código del
// pedido con una clave que solo tiene el servidor: no hace falta guardarla, y
// la tablet nunca la ve (solo pregunta si la que dijo el cliente es correcta).
// Palabras cortas, sin tilde ni ñ, que se escriben sin dudar.
const PALABRAS = [
  "MANGO", "KIWI", "COCO", "PERA", "UVA", "MIEL", "AVENA", "CHIA", "NUEZ", "CACAO",
  "MENTA", "CANELA", "PALTA", "BANANA", "CEREZA", "DURAZNO", "CIRUELA", "FRUTILLA", "QUINOA", "TRIGO",
  "ARROZ", "OLIVA", "SEMILLA", "HOJA", "SOL", "LUNA", "MAR", "RIO", "NUBE", "FLOR",
  "ROCA", "PLAYA", "MONTE", "BOSQUE", "VIENTO", "ROBLE", "PINO", "OLIVO", "TIGRE", "PUMA",
  "ZORRO", "PANDA", "KOALA", "BALLENA", "GATO", "PERRO", "LORO", "BUHO", "OSO", "LOBO",
  "AZUL", "VERDE", "ROJO", "NARANJA", "LILA", "CIELO", "ARENA", "LAGO", "ISLA", "VOLCAN",
  "PIANO", "GUITARRA", "TAMBOR", "FLAUTA", "RADIO", "LIBRO", "MAPA", "BARCO", "TREN", "AVION",
  "COMETA", "PLANETA", "ESTRELLA", "TRUENO", "LLUVIA", "NIEVE", "VERANO", "PRIMAVERA", "FUEGO", "GIRASOL",
];

export function palabraSecreta(codigo: string): string {
  const h = createHmac("sha256", `${process.env.AUTH_SECRET ?? ""}|palabra-retiro-v1`).update(codigo).digest();
  return PALABRAS[h.readUInt32BE(0) % PALABRAS.length];
}

// La llave del link con que se vuelve de pagar (Gonzalo, 2/1/2027): entrando desde Instagram y
// pagando con MODO, «Volver a la tienda» abre otro navegador, donde el cliente no está adentro.
// Con esta llave ve ESE pedido sin DNI ni código. No abre la cuenta ni muestra la palabra secreta.
export const DIAS_LLAVE_PEDIDO = 7;
export function llavePedido(codigo: string): string {
  return createHmac("sha256", `${process.env.AUTH_SECRET ?? ""}|ver-pedido-v1`).update(codigo).digest("hex").slice(0, 32);
}
export function llaveValida(codigo: string, dada: string): boolean {
  const buena = Buffer.from(llavePedido(codigo));
  const otra = Buffer.from(dada);
  return buena.length === otra.length && timingSafeEqual(buena, otra);
}

/** Compara sin mayúsculas, tildes ni espacios: «mango », «Mangó» y «MANGO» valen igual. */
export function palabraCoincide(codigo: string, dicha: string): boolean {
  const limpia = dicha.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z]/g, "").toUpperCase();
  return limpia.length > 0 && limpia === palabraSecreta(codigo);
}

/**
 * Sin pagar se guarda hasta el día siguiente a las 21 de Argentina. Si ese día es domingo
 * (el local está cerrado), hasta el lunes a las 21 (28/11: un pedido del sábado vencía el
 * domingo y se cancelaba sin que el cliente pudiera ir a buscarlo).
 */
export function venceDe(desde = new Date()) {
  const hoy = fechaHoraArgentina(desde).fecha;
  let vence = new Date(new Date(`${hoy}T21:00:00-03:00`).getTime() + 24 * 3600_000);
  if (fechaHoraArgentina(vence).diaSemanaISO === 7) vence = new Date(vence.getTime() + 24 * 3600_000);
  return vence.toISOString();
}

export const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

const DIAS_SEMANA = ["", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
/** «mañana» o «el lunes»: hasta cuándo se guarda (para los mails). */
export function hastaCuando(vence: string, ahora = new Date()) {
  const v = fechaHoraArgentina(vence);
  const manana = fechaHoraArgentina(new Date(ahora.getTime() + 24 * 3600_000)).fecha;
  return v.fecha === manana ? "mañana" : v.fecha === fechaHoraArgentina(ahora).fecha ? "hoy" : `el ${DIAS_SEMANA[v.diaSemanaISO]}`;
}

export type ItemOnline = {
  idItem: string;
  idVariante: string;
  idProducto: string;
  idMarca: string | null;
  nombre: string;
  variante: string | null;
  cantidad: number;
  /** null = estaban todos. */
  hay: number | null;
  precioLista: number;
  precioEfectivo: number;
  armado: boolean;
};

export type FilaPedidoOnline = {
  id_pedido: string;
  numero: number;
  codigo: string;
  id_cliente: string;
  id_local: string | null;
  nombre: string;
  dni: string;
  email: string | null;
  pago: PagoOnline;
  pago_ok_at: string | null;
  estado: EstadoOnline;
  total_lista: number;
  total_efectivo: number;
  devolver: number;
  devuelto_at: string | null;
  motivo_cancelacion: string | null;
  creado: string;
  aceptado_at: string | null;
  listo_at: string | null;
  entregado_at: string | null;
  cancelado_at: string | null;
  vence: string;
  id_venta: string | null;
  /** Pago con tarjeta por Nave (sql/tienda-pago-tarjeta.sql; sin correrlo no vienen). */
  nave_pedido_id?: string | null;
  nave_pago_id?: string | null;
  nave_forma?: string | null;
  pedidos_online_items?: Record<string, unknown>[] | null;
};

export function itemsDe(fila: FilaPedidoOnline): ItemOnline[] {
  return (fila.pedidos_online_items ?? []).map((i) => ({
    idItem: i.id_item as string,
    idVariante: i.id_variante as string,
    idProducto: i.id_producto as string,
    idMarca: (i.id_marca as string | null) ?? null,
    nombre: i.nombre as string,
    variante: (i.variante as string | null) ?? null,
    cantidad: Number(i.cantidad),
    hay: i.hay == null ? null : Number(i.hay),
    precioLista: Number(i.precio_lista),
    precioEfectivo: Number(i.precio_efectivo),
    armado: Boolean(i.armado),
  }));
}

export const cuantosHay = (i: Pick<ItemOnline, "cantidad" | "hay">) => (i.hay == null ? i.cantidad : i.hay);

/** Los totales con lo que hay (si faltó algo, ya descontado). */
export function totalesDe(items: ItemOnline[]) {
  const lista = items.reduce((t, i) => t + cuantosHay(i) * i.precioLista, 0);
  const efectivo = items.reduce((t, i) => t + cuantosHay(i) * i.precioEfectivo, 0);
  const original = items.reduce((t, i) => t + i.cantidad * i.precioLista, 0);
  return { lista, efectivo, original, falto: original - lista };
}

export const COLUMNAS_PEDIDO =
  "*, pedidos_online_items(id_item, id_variante, id_producto, id_marca, nombre, variante, cantidad, hay, precio_lista, precio_efectivo, armado)";

/**
 * El paso que ve el cliente (0 a 4): Recibido, Aceptado, Armando, Listo, Retirado.
 * El equipo tiene tres columnas; el cliente ve «Armando» cuando ya tildaron algo.
 */
export function pasoCliente(estado: EstadoOnline, items: ItemOnline[]) {
  if (estado === "NUEVO" || estado === "PAGANDO") return 0;
  if (estado === "ARMANDO") return items.some((i) => i.armado || i.hay != null) ? 2 : 1;
  if (estado === "LISTO") return 3;
  if (estado === "ENTREGADO") return 4;
  return -1;
}

/**
 * Lo que ya está EN UNA BOLSA de un pedido online (tildado, o lo que se encontró
 * al marcar «Falta») y todavía no se entregó. Sigue en el stock del sistema
 * hasta la entrega, pero ya no está en la góndola: el conteo del turno lo
 * descuenta para no dar diferencias falsas (Gonzalo, 16/11, opción A).
 * Si la tabla no está o falla, devuelve vacío: el conteo sigue como siempre.
 */
export async function enBolsasOnline(supabase: SupabaseClient, idLocal: string, idsVariante: string[]): Promise<Map<string, { n: number; pedidos: number[] }>> {
  const bolsas = new Map<string, { n: number; pedidos: number[] }>();
  if (idsVariante.length === 0) return bolsas;
  const { data, error } = await supabase
    .from("pedidos_online_items")
    .select("id_variante, cantidad, hay, armado, pedidos_online!inner(numero, estado, id_local)")
    .in("id_variante", idsVariante)
    .in("pedidos_online.estado", ["ARMANDO", "LISTO"])
    .eq("pedidos_online.id_local", idLocal);
  if (error) return bolsas;
  for (const f of data ?? []) {
    const n = f.armado ? Number(f.cantidad) || 0 : Number(f.hay ?? 0) || 0;
    if (n <= 0) continue;
    const ped = f.pedidos_online as unknown as { numero: number };
    const b = bolsas.get(f.id_variante as string) ?? { n: 0, pedidos: [] };
    b.n += n;
    if (!b.pedidos.includes(ped.numero)) b.pedidos.push(ped.numero);
    bolsas.set(f.id_variante as string, b);
  }
  return bolsas;
}

/**
 * Lo que no encontraron armando un pedido online desde `desde` («Falta», o el
 * pedido cancelado por «No hay nada»), con cuándo pasó. El stock no se toca:
 * el conteo del turno lo pide para que alguien lo cuente de verdad.
 * Si la tabla no está o falla, devuelve vacío.
 */
export async function faltasOnlineRecientes(supabase: SupabaseClient, idLocal: string, desde: string): Promise<{ idVariante: string; cuando: string }[]> {
  const { data, error } = await supabase
    .from("pedidos_online_items")
    .select("id_variante, cantidad, hay, pedidos_online!inner(id_local, listo_at, cancelado_at, creado)")
    .not("hay", "is", null)
    .eq("pedidos_online.id_local", idLocal)
    .gte("pedidos_online.creado", desde);
  if (error) return [];
  const faltas: { idVariante: string; cuando: string }[] = [];
  for (const f of data ?? []) {
    if (Number(f.hay) >= Number(f.cantidad)) continue;
    const p = f.pedidos_online as unknown as { listo_at: string | null; cancelado_at: string | null; creado: string };
    faltas.push({ idVariante: f.id_variante as string, cuando: p.listo_at ?? p.cancelado_at ?? p.creado });
  }
  return faltas;
}

/** Cuánto de cada variante está comprometido en pedidos online abiertos (todavía no salió del stock). */
export async function reservadoPorVariante(supabase: SupabaseClient, idsVariante: string[], salvoPedido?: string): Promise<Map<string, number>> {
  const reservado = new Map<string, number>();
  if (idsVariante.length === 0) return reservado;
  const { data, error } = await supabase
    .from("pedidos_online_items")
    .select("id_variante, cantidad, hay, id_pedido, pedidos_online!inner(estado)")
    .in("id_variante", idsVariante)
    .in("pedidos_online.estado", ESTADOS_ABIERTOS);
  if (error) return reservado;
  for (const r of data ?? []) {
    if (salvoPedido && r.id_pedido === salvoPedido) continue;
    const n = r.hay == null ? Number(r.cantidad) : Number(r.hay);
    reservado.set(r.id_variante as string, (reservado.get(r.id_variante as string) ?? 0) + n);
  }
  return reservado;
}

/**
 * Los que vencieron sin pagar se cancelan solos (el día siguiente a las 21).
 * Una transferencia ya confirmada no se cancela sola: esa plata hay que
 * devolverla o entregar el pedido, lo decide el equipo.
 * Lo corre el cron de las 21:05 (api/cron/aplicar-cambios) y, por las dudas,
 * cada vez que alguien mira la lista.
 */
export async function vencerPedidosOnline(supabase: SupabaseClient): Promise<number> {
  const ahora = new Date().toISOString();
  const { data, error } = await supabase
    .from("pedidos_online")
    .update({ estado: "CANCELADO", cancelado_at: ahora, motivo_cancelacion: "No se retiró a tiempo (venció)" })
    .in("estado", ESTADOS_ABIERTOS)
    .is("pago_ok_at", null)
    .lt("vence", ahora)
    .select("id_pedido");
  if (error) return 0;
  // Con tarjeta y sin pagar (20/11, Gonzalo: a los 20 min): el link de Nave dura 15
  // (lib/pagoTarjetaOnline.ts); a los 20 se cancela y la mercadería vuelve a estar disponible.
  const { data: tarjeta } = await supabase
    .from("pedidos_online")
    .update({ estado: "CANCELADO", cancelado_at: ahora, motivo_cancelacion: MOTIVO_TARJETA_SIN_PAGAR })
    .eq("estado", "NUEVO")
    .eq("pago", "TARJETA")
    .is("pago_ok_at", null)
    .lt("creado", new Date(Date.now() - 20 * 60_000).toISOString())
    .select("id_pedido");
  const todos = [...(data ?? []), ...(tarjeta ?? [])];
  for (const p of todos) await avisarCliente(supabase, p.id_pedido as string, "CANCELADO");
  // Los que quedaron pagando (24/11): el cliente nunca los vio como pedido, así que se
  // cancelan sin mail. Si el pago entra igual más tarde, vuelven solos (registrarPagoTarjeta).
  const { data: pagando } = await supabase
    .from("pedidos_online")
    .update({ estado: "CANCELADO", cancelado_at: ahora, motivo_cancelacion: MOTIVO_PAGO_INCOMPLETO })
    .eq("estado", "PAGANDO")
    .is("pago_ok_at", null)
    .lt("creado", new Date(Date.now() - 20 * 60_000).toISOString())
    .select("id_pedido");
  return todos.length + (pagando?.length ?? 0);
}

/**
 * Los recordatorios al cliente de un pedido listo que no vino a buscar (Gonzalo, 28/11):
 *   · «Tu pedido te espera»: a las 3 h de estar listo, entre las 9 y las 20:30 (si queda fuera,
 *     sale a la mañana siguiente).
 *   · «Último día»: el día que vence (los que pagan al retirar), entre las 17 y las 21.
 * Uno de cada uno por pedido (sql/pedidos-online-recordatorios.sql: recordado_at, ultimo_dia_at).
 * Se marca antes de mandar: si dos corridas se pisan, sale uno solo. Lo corre el cron
 * recordatorios-online cada hora. Los domingos no (el local está cerrado).
 */
export async function recordarPedidosOnline(supabase: SupabaseClient): Promise<{ recordatorios: number; ultimoDia: number; error?: string }> {
  const a = fechaHoraArgentina();
  const salida = { recordatorios: 0, ultimoDia: 0 };
  if (a.diaSemanaISO === 7) return salida;
  const ahora = new Date();
  const marcar = async (id: string, columna: "recordado_at" | "ultimo_dia_at") => {
    const { data } = await supabase.from("pedidos_online").update({ [columna]: ahora.toISOString() }).eq("id_pedido", id).is(columna, null).select("id_pedido");
    return (data ?? []).length > 0;
  };

  if (a.minutosDelDia >= 17 * 60 && a.minutosDelDia < 21 * 60) {
    const { data, error } = await supabase
      .from("pedidos_online")
      .select("id_pedido")
      .eq("estado", "LISTO")
      .is("pago_ok_at", null)
      .is("ultimo_dia_at", null)
      .gte("vence", new Date(`${a.fecha}T00:00:00-03:00`).toISOString())
      .lte("vence", new Date(`${a.fecha}T23:59:59-03:00`).toISOString());
    if (error) return { ...salida, error: "Falta correr sql/pedidos-online-recordatorios.sql" };
    for (const p of (data ?? []) as { id_pedido: string }[]) {
      if (!(await marcar(p.id_pedido, "ultimo_dia_at"))) continue;
      await avisarCliente(supabase, p.id_pedido, "ULTIMO_DIA");
      salida.ultimoDia++;
    }
  }

  if (a.minutosDelDia >= 9 * 60 && a.minutosDelDia < 20 * 60 + 30) {
    const { data, error } = await supabase
      .from("pedidos_online")
      .select("id_pedido, ultimo_dia_at")
      .eq("estado", "LISTO")
      .is("recordado_at", null)
      .lte("listo_at", new Date(ahora.getTime() - 3 * 3600_000).toISOString());
    if (error) return { ...salida, error: "Falta correr sql/pedidos-online-recordatorios.sql" };
    for (const p of (data ?? []) as { id_pedido: string; ultimo_dia_at: string | null }[]) {
      // Si ya le llegó el del último día, este sobra: se marca y no se manda.
      if (!(await marcar(p.id_pedido, "recordado_at")) || p.ultimo_dia_at) continue;
      await avisarCliente(supabase, p.id_pedido, "RECORDATORIO");
      salida.recordatorios++;
    }
  }
  return salida;
}

/** El motivo con que se cancela solo un pedido con tarjeta que no se pagó (ver arriba). */
export const MOTIVO_TARJETA_SIN_PAGAR = "No se pagó con tarjeta a tiempo";
/** Un pago con tarjeta que se empezó y no se terminó (PAGANDO): no se muestra en ningún lado. */
export const MOTIVO_PAGO_INCOMPLETO = "Pago con tarjeta sin completar";
/** ¿Es un pedido que nunca existió para el cliente ni para el equipo (pago empezado y no terminado)? */
export const esPagoIncompleto = (p: Pick<FilaPedidoOnline, "estado" | "motivo_cancelacion">) =>
  p.estado === "PAGANDO" || (p.estado === "CANCELADO" && p.motivo_cancelacion === MOTIVO_PAGO_INCOMPLETO);

/* ---------------- mails ---------------- */

export type AvisoCliente = "RECIBIDO" | "PAGO_OK" | "ACEPTADO" | "LISTO" | "RECORDATORIO" | "ULTIMO_DIA" | "ENTREGADO" | "CANCELADO";

const PIE = "WiiGo · Estaciones de Bienestar · Arístides Villanueva 256, Mendoza · Lunes a sábado de 9 a 13 y de 17 a 21";
/** La estación en Google Maps (la misma búsqueda que usa la tienda en public/tienda/app.js). */
const MAPA_ESTACION = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("Arístides Villanueva 256, Mendoza, Argentina");

function escapar(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
}

/** Un mail al cliente con lo que pasó con su pedido. Nunca tira: el mail es lo accesorio. */
export async function avisarCliente(supabase: SupabaseClient, idPedido: string, tipo: AvisoCliente): Promise<void> {
  try {
    const { data } = await supabase.from("pedidos_online").select(COLUMNAS_PEDIDO).eq("id_pedido", idPedido).maybeSingle();
    const p = data as FilaPedidoOnline | null;
    if (!p?.email) return;
    const items = itemsDe(p);
    const t = totalesDe(items);
    const base = baseUrlPublica("https://app.wiigo.com.ar");
    const tienda = urlTienda();
    const boton = { texto: "Seguir mi pedido", url: `${tienda}?pedido=${encodeURIComponent(p.codigo)}` };
    const nombre = escapar(p.nombre.split(" ")[0] ?? p.nombre);
    const faltaron = items.filter((i) => i.hay != null && i.hay < i.cantidad);
    const textoFaltas = faltaron
      .map((i) => `${escapar(i.nombre)}${i.variante ? ` — ${escapar(i.variante)}` : ""}: ${i.hay === 0 ? "no había" : `había ${i.hay} de ${i.cantidad}`}`)
      .join("<br>");
    const pagaAlRetirar = p.pago === "AL_RETIRAR";
    const conTarjeta = p.pago === "TARJETA";

    let asunto = "";
    let html = "";
    let texto = "";
    if (tipo === "RECIBIDO") {
      const cuenta = await datosTransferencia(supabase);
      asunto = `Recibimos tu pedido #${p.numero}`;
      html = plantilla({
        titulo: `¡Gracias, ${nombre}!`,
        bajada: `Recibimos tu pedido #${p.numero}.`,
        destacado: palabraSecreta(p.codigo),
        detalle: ["Tu palabra secreta para retirar. En la estación decí tu DNI y esta palabra."],
        franja: pagaAlRetirar
          ? { titulo: "Pagás al retirar", texto: `En efectivo ${pesos(t.efectivo)} · con tarjeta o QR ${pesos(t.lista)}. Te lo guardamos hasta ${hastaCuando(p.vence)} a las 21.` }
          : conTarjeta && p.pago_ok_at
            ? { titulo: `Pagaste ${pesos(t.lista)} con tarjeta ✓`, texto: "Ya está pago. Te avisamos apenas esté listo para retirar." }
            : conTarjeta
            ? { titulo: `Pagá ${pesos(t.lista)} con tarjeta`, texto: `Si no terminaste el pago, tocá «Seguir mi pedido» y después «Pagar con tarjeta». Apenas entra, armamos tu pedido.` }
            : { titulo: `Transferí ${pesos(t.lista)}`, texto: `Alias <b>${escapar(cuenta.alias)}</b> · CVU ${cuenta.cvu} · ${cuenta.titular}.<br>En el concepto poné «Pedido #${p.numero}». Apenas la vemos, armamos tu pedido.` },
        boton,
        tono: pagaAlRetirar || (conTarjeta && p.pago_ok_at) ? "verde" : "ambar",
        pie: PIE,
        base,
      });
      texto = `Recibimos tu pedido #${p.numero}. Para retirar: tu DNI y la palabra secreta ${palabraSecreta(p.codigo)}. ${pagaAlRetirar ? `Pagás al retirar: efectivo ${pesos(t.efectivo)} o tarjeta/QR ${pesos(t.lista)}.` : conTarjeta && p.pago_ok_at ? `Pagaste ${pesos(t.lista)} con tarjeta: ya está pago.` : conTarjeta ? `Pagá ${pesos(t.lista)} con tarjeta desde «Seguir mi pedido».` : `Transferí ${pesos(t.lista)} al alias ${cuenta.alias} (CVU ${cuenta.cvu}).`} ${boton.url}`;
    } else if (tipo === "PAGO_OK") {
      asunto = conTarjeta ? `Recibimos tu pago · pedido #${p.numero}` : `Recibimos tu transferencia · pedido #${p.numero}`;
      html = plantilla({
        titulo: conTarjeta ? "¡Listo el pago!" : "¡Llegó tu transferencia!",
        bajada: `Pedido #${p.numero} · ${pesos(t.lista)}`,
        cuerpo: conTarjeta ? "Tu pago con tarjeta entró. El equipo toma tu pedido y empieza a armarlo." : "Ya la vimos en la cuenta. El equipo toma tu pedido y empieza a armarlo.",
        boton,
        pie: PIE,
        base,
      });
      texto = `${conTarjeta ? "Recibimos tu pago con tarjeta" : "Recibimos tu transferencia"} del pedido #${p.numero}. ${boton.url}`;
    } else if (tipo === "ACEPTADO") {
      asunto = `Estamos armando tu pedido #${p.numero}`;
      html = plantilla({ titulo: "¡Manos a la obra!", bajada: `El equipo aceptó tu pedido #${p.numero} y lo está armando.`, cuerpo: "Te avisamos apenas esté listo para retirar.", boton, pie: PIE, base });
      texto = `Estamos armando tu pedido #${p.numero}. ${boton.url}`;
    } else if (tipo === "LISTO") {
      asunto = `Tu pedido #${p.numero} está listo para retirar`;
      const devolver = Number(p.devolver) || 0;
      html = plantilla({
        titulo: "¡Está listo!",
        emoji: "🛍️",
        bajada: `Tu pedido #${p.numero} te espera en la estación.`,
        destacado: palabraSecreta(p.codigo),
        detalle: ["En la estación decí tu DNI y esta palabra secreta.",pagaAlRetirar ? `A pagar: efectivo ${pesos(t.efectivo)} · tarjeta o QR ${pesos(t.lista)}` : "Ya está pago."],
        franja: faltaron.length
          ? {
              titulo: "No encontramos todo",
              texto: `${textoFaltas}<br>${devolver > 0 ? `Te devolvemos <b>${pesos(devolver)}</b> ${conTarjeta ? "a la misma tarjeta" : "por transferencia"}.` : `El total quedó en <b>${pesos(t.lista)}</b>.`}`,
            }
          : undefined,
        tono: faltaron.length ? "ambar" : "verde",
        boton,
        // La dirección abre el mapa (Gonzalo, 16/11). Google Maps: en el celu abre la app si la tiene.
        nota: `<a href="${MAPA_ESTACION}" style="color:#3f5536;font-weight:bold">📍 Arístides Villanueva 256 · Cómo llegar</a><br>Lunes a sábado de 9 a 13 y de 17 a 21.`,
        pie: PIE,
        base,
      });
      texto = `Tu pedido #${p.numero} está listo. Para retirar: tu DNI y la palabra secreta ${palabraSecreta(p.codigo)}.${faltaron.length ? ` Faltó: ${faltaron.map((i) => i.nombre).join(", ")}.` : ""} ${boton.url}`;
    } else if (tipo === "RECORDATORIO" || tipo === "ULTIMO_DIA") {
      // Recordatorios (Gonzalo, 28/11: «así el cliente no se olvida»): a las 3 h de listo y, si
      // vence, el último día a las 17. Los manda el cron recordatorios-online, una vez cada uno.
      const ultimo = tipo === "ULTIMO_DIA";
      asunto = ultimo ? `Último día para retirar tu pedido #${p.numero}` : `Tu pedido #${p.numero} te espera`;
      html = plantilla({
        titulo: ultimo ? "¡Hoy es el último día!" : `${nombre}, tu pedido te espera`,
        emoji: ultimo ? "⏰" : "🛍️",
        bajada: ultimo ? `Tu pedido #${p.numero} te espera hasta hoy a las 21. Después se cancela.` : `Tu pedido #${p.numero} está listo en la estación.`,
        destacado: palabraSecreta(p.codigo),
        detalle: ["En la estación decí tu DNI y esta palabra secreta.", pagaAlRetirar ? `A pagar: efectivo ${pesos(t.efectivo)} · tarjeta o QR ${pesos(t.lista)}` : "Ya está pago."],
        tono: ultimo ? "ambar" : "verde",
        boton,
        nota: `<a href="${MAPA_ESTACION}" style="color:#3f5536;font-weight:bold">📍 Arístides Villanueva 256 · Cómo llegar</a><br>Lunes a sábado de 9 a 13 y de 17 a 21.`,
        pie: PIE,
        base,
      });
      texto = ultimo
        ? `Hoy es el último día para retirar tu pedido #${p.numero}: te espera hasta las 21. Tu DNI y la palabra secreta ${palabraSecreta(p.codigo)}. ${boton.url}`
        : `Tu pedido #${p.numero} te espera en Arístides Villanueva 256 (lunes a sábado de 9 a 13 y de 17 a 21). Tu DNI y la palabra secreta ${palabraSecreta(p.codigo)}. ${boton.url}`;
    } else if (tipo === "ENTREGADO") {
      const { data: venta } = p.id_venta ? await supabase.from("ventas").select("puntos_generados").eq("id_venta", p.id_venta).maybeSingle() : { data: null };
      const puntos = Number(venta?.puntos_generados ?? 0);
      asunto = `¡Gracias por tu compra en WiiGo!`;
      html = plantilla({
        titulo: `¡Gracias, ${nombre}!`,
        bajada: `Retiraste tu pedido #${p.numero}.`,
        destacado: puntos > 0 ? `+${puntos} puntos` : undefined,
        detalle: puntos > 0 ? ["Ya están en tu cuenta del WiiGo Club."] : undefined,
        boton: { texto: "Volver a la tienda", url: tienda },
        pie: PIE,
        base,
      });
      texto = `Retiraste tu pedido #${p.numero}.${puntos > 0 ? ` Sumaste ${puntos} puntos en el WiiGo Club.` : ""}`;
    } else {
      const devolver = Number(p.devolver) || 0;
      asunto = `Se canceló tu pedido #${p.numero}`;
      html = plantilla({
        titulo: "Tu pedido se canceló",
        tono: "ambar",
        bajada: `Pedido #${p.numero}${p.motivo_cancelacion ? ` · ${escapar(p.motivo_cancelacion)}` : ""}`,
        cuerpo:
          devolver > 0
            ? conTarjeta
              ? `Ya habías pagado: te devolvemos <b>${pesos(devolver)}</b> a la misma tarjeta (puede tardar unos días en verse).`
              : `Ya habías transferido: te devolvemos <b>${pesos(devolver)}</b> a la misma cuenta.`
            : "Si querés, armalo de nuevo cuando quieras.",
        boton: { texto: "Ir a la tienda", url: tienda },
        pie: PIE,
        base,
      });
      texto = `Se canceló tu pedido #${p.numero}.${devolver > 0 ? ` Te devolvemos ${pesos(devolver)}.` : ""}`;
    }
    const r = await enviarMail({ para: [p.email], asunto, html, texto });
    if (!r.ok) console.error(`[pedidos-online] no salió el mail ${tipo} del pedido ${p.numero}:`, r.error);
  } catch (e) {
    console.error("[pedidos-online] mail al cliente:", e);
  }
}

/** Un pedido nuevo: mail a los mails del Dueño (Configuración → Resumen por mail). */
export async function avisarPedidoNuevoAlDueno(supabase: SupabaseClient, idPedido: string): Promise<void> {
  try {
    const [{ data: cfg }, { data }] = await Promise.all([
      supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_MAILS_RESUMEN).maybeSingle(),
      supabase.from("pedidos_online").select(COLUMNAS_PEDIDO).eq("id_pedido", idPedido).maybeSingle(),
    ]);
    const mails = leerMailsResumen(cfg?.valor as string | null);
    const p = data as FilaPedidoOnline | null;
    if (!p || mails.length === 0) return;
    const items = itemsDe(p);
    const t = totalesDe(items);
    const base = baseUrlPublica("https://app.wiigo.com.ar");
    const asunto = `🛒 Pedido online #${p.numero} · ${pesos(t.lista)}`;
    await enviarMail({
      para: mails,
      asunto,
      html: plantilla({
        titulo: `Pedido online #${p.numero}`,
        bajada: `${escapar(p.nombre)} · ${p.pago === "TRANSFERENCIA" ? "paga por transferencia" : p.pago === "TARJETA" ? "paga con tarjeta (Nave)" : "paga al retirar"}`,
        destacado: pesos(t.lista),
        detalle: items.map((i) => `${i.cantidad} × ${escapar(i.nombre)}${i.variante ? ` — ${escapar(i.variante)}` : ""}`),
        boton: base ? { texto: "Ver pedidos online", url: `${base}/pedidos-online` } : undefined,
        base,
      }),
      texto: `Pedido online #${p.numero} de ${p.nombre}: ${pesos(t.lista)}. ${base}/pedidos-online`,
    });
  } catch (e) {
    console.error("[pedidos-online] mail al dueño:", e);
  }
}
