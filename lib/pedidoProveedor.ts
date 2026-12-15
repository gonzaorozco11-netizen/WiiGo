import type { SupabaseClient } from "@supabase/supabase-js";
import { ESTADOS_ABIERTOS } from "@/lib/estadosOrden";
import { ESTADO_GRANEL, asegurarGraneles } from "@/lib/granel";

// El pedido a Alifrut que arma el equipo del local (Gonzalo, 2026-11-12).
//
// Los chicos lo arman con lo que llegó al mínimo, Gonzalo lo carga a mano en
// la web de Alifrut y marca lo que no tienen. Es la orden de compra de
// siempre (ordenes_compra_proveedor): sin enviar mientras Gonzalo no la cargó,
// enviada cuando la cargó, y se recibe en Recepción como cualquier otra.
//
// La cuenta:
//   - Se pide lo que llegó a su mínimo («con esto o menos, se pide») y se
//     llena hasta el máximo. En los ganchos de la pared es 5 y 8: cinco en el
//     blistero y tres en el cajón (lib/minimosGancho.ts).
//   - Las bolsitas no se le piden a Alifrut: se le pide el granel en kilos.
//     Si en el depósito ya hay granel, primero se fracciona; se pide lo que
//     falta, redondeado al kilo (o a la bolsa entera, si Alifrut vende así).
//   - Lo envasado se pide por unidad, o por caja si Alifrut vende la caja.
//   - Lo que ya está pedido y no llegó se descuenta, esté enviado o no.

export const PARAMETRO_NO_TENIA = "ALIFRUT_NO_TENIA";
/** Con esto empiezan las observaciones de los pedidos que arma el equipo: así se distinguen de los de Compras. */
export const MARCA_ARMADO_EN_LOCAL = "Armado en el local";

/**
 * El proveedor del pedido: el que liquida por lo vendido (Alifrut), que es el
 * que tiene el granel y la mercadería de la marca propia.
 */
export async function proveedorDelPedido(supabase: SupabaseClient): Promise<{ id: string; nombre: string } | null> {
  const { data } = await supabase
    .from("proveedores")
    .select("id_proveedor, nombre")
    .eq("estado", "ACTIVO")
    .eq("modo_facturacion", "LIQUIDACION_VENTA")
    .order("nombre")
    .limit(1);
  const p = data?.[0];
  return p ? { id: p.id_proveedor as string, nombre: p.nombre as string } : null;
}

/**
 * Cuántos productos hay para pedir hoy: lo que se va juntando para el
 * próximo pedido (Gonzalo pide cuando quiere, 2026-11-12). La misma cuenta
 * que la pantalla, así el número coincide con lo que después ve ahí.
 */
export async function cuantosParaPedir(supabase: SupabaseClient, idProveedor: string, idLocal: string): Promise<number> {
  const s = await sugerirPedidoProveedor(supabase, idProveedor, idLocal, { asegurarGranel: false });
  // Lo que no se vendió en 30 días no cuenta como pendiente (va aparte, sin tildar).
  return s.granel.filter((g) => g.pedirG > 0 && !g.sinVentas).length + s.envasados.filter((e) => !e.sinVentas).length;
}

export type PedidoEsperando = { idOrden: string; idProveedor: string; quien: string; fecha: string; productos: number };

/** Los pedidos que armó el equipo y todavía nadie cargó en el proveedor. */
export async function pedidosEsperando(supabase: SupabaseClient): Promise<PedidoEsperando[]> {
  const { data } = await supabase
    .from("ordenes_compra_proveedor")
    .select("id_orden, id_proveedor, usuario, fecha_alta, detalle_orden_compra(id_detalle)")
    .eq("estado", "PENDIENTE")
    .is("enviada_el", null)
    .like("observaciones", `${MARCA_ARMADO_EN_LOCAL}%`)
    .order("fecha_alta", { ascending: true });
  return (data ?? []).map((o) => ({
    idOrden: o.id_orden as string,
    idProveedor: o.id_proveedor as string,
    quien: (o.usuario as string | null) ?? "el equipo",
    fecha: o.fecha_alta as string,
    productos: ((o.detalle_orden_compra as unknown[]) ?? []).length,
  }));
}

export type LineaParaCargar = {
  idDetalle: string;
  nombreProveedor: string;
  /** La marca de fábrica, según la lista del proveedor. */
  marca: string | null;
  rubro: string;
  /** Lo que dice nuestro sistema, por si el nombre del proveedor no alcanza. */
  nombreNuestro: string;
  esGranel: boolean;
  /** Gramos si es granel; unidades si no. */
  cantidad: number;
  /** Kilos por bolsa (granel en bolsa) o unidades por caja: el paso para subir o bajar. */
  paso: number;
  unidadVenta: "KG" | "BULTO" | "CAJA" | "UNIDAD";
  /** Lo envasado que el proveedor vende por kilo (una granola de 1 kg): cuántos kilos es cada unidad. */
  kgPorUnidad: number | null;
};

/** El pedido como lo ve Gonzalo para cargarlo en la web del proveedor: con sus nombres y por rubro. */
export async function pedidoParaCargar(
  supabase: SupabaseClient,
  idOrden: string
): Promise<{ idOrden: string; proveedor: string; quien: string; fecha: string; enviado: boolean; estado: string; lineas: LineaParaCargar[] } | null> {
  const { data: orden } = await supabase
    .from("ordenes_compra_proveedor")
    .select("id_orden, estado, enviada_el, usuario, fecha_alta, proveedores(nombre)")
    .eq("id_orden", idOrden)
    .maybeSingle();
  if (!orden) return null;
  const { data: det } = await supabase
    .from("detalle_orden_compra")
    .select("id_detalle, id_variante, cantidad_solicitada, variantes_producto(nombre, productos(nombre, estado, id_granel, peso_neto_g))")
    .eq("id_orden", idOrden);
  type D = {
    id_detalle: string;
    cantidad_solicitada: number;
    variantes_producto: { nombre: string | null; productos: { nombre: string; estado: string; id_granel: string | null; peso_neto_g: number | null } | null } | null;
  };
  const filas = (det ?? []) as unknown as D[];
  const idsGranel = [...new Set(filas.map((f) => f.variantes_producto?.productos?.id_granel).filter((x): x is string => Boolean(x)))];
  const { data: costos } = idsGranel.length
    ? await supabase.from("costos_granel").select("id_granel, nombre, unidad, kg_bulto, id_item").in("id_granel", idsGranel)
    : { data: [] as Record<string, unknown>[] };
  const costoDe = new Map((costos ?? []).map((c) => [c.id_granel as string, c]));
  const idsItem = (costos ?? []).map((c) => c.id_item as string | null).filter((x): x is string => Boolean(x));
  const { data: items } = idsItem.length
    ? await supabase.from("catalogo_proveedor").select("id_item, nombre, categoria, marca").in("id_item", idsItem)
    : { data: [] as Record<string, unknown>[] };
  const itemDe = new Map((items ?? []).map((i) => [i.id_item as string, i]));

  const lineas: LineaParaCargar[] = filas.map((f) => {
    const p = f.variantes_producto?.productos;
    const c = p?.id_granel ? costoDe.get(p.id_granel) : undefined;
    const it = c?.id_item ? itemDe.get(c.id_item as string) : undefined;
    const esGranel = p?.estado === ESTADO_GRANEL;
    const unidad = (c?.unidad as string | undefined) ?? "UNIDAD";
    const unidadVenta: LineaParaCargar["unidadVenta"] = esGranel ? (unidad === "BULTO" ? "BULTO" : "KG") : unidad === "CAJA" ? "CAJA" : "UNIDAD";
    const porBulto = Math.max(1, Number(c?.kg_bulto ?? 1));
    const nombreNuestro = (p?.nombre ?? "Producto").replace(/ · a granel$/, "");
    return {
      idDetalle: f.id_detalle,
      nombreProveedor: ((it?.nombre as string | undefined) ?? (c?.nombre as string | undefined) ?? nombreNuestro).replace(/\s+-\s+\(.*\)$/, ""),
      marca: ((it?.marca as string | undefined) ?? "").trim() || null,
      rubro: (it?.categoria as string | undefined) ?? "Otros",
      nombreNuestro,
      esGranel,
      cantidad: Number(f.cantidad_solicitada ?? 0),
      paso: esGranel ? (unidadVenta === "BULTO" ? porBulto * 1000 : 1000) : unidadVenta === "CAJA" ? Math.round(porBulto) : 1,
      unidadVenta,
      kgPorUnidad: !esGranel && (unidad === "KG" || unidad === "BULTO") && Number(p?.peso_neto_g ?? 0) > 0 ? Number(p?.peso_neto_g) / 1000 : null,
    };
  });
  lineas.sort((a, b) => a.rubro.localeCompare(b.rubro, "es") || a.nombreProveedor.localeCompare(b.nombreProveedor, "es"));
  return {
    idOrden,
    proveedor: ((orden.proveedores as unknown as { nombre: string } | null)?.nombre as string) ?? "el proveedor",
    quien: (orden.usuario as string | null) ?? "el equipo",
    fecha: orden.fecha_alta as string,
    enviado: Boolean(orden.enviada_el),
    estado: orden.estado as string,
    lineas,
  };
}

/** Lo que el proveedor no tenía la última vez (id_variante → fecha), para avisarle al equipo. */
export async function cargarNoTenia(supabase: SupabaseClient): Promise<Record<string, string>> {
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_NO_TENIA).maybeSingle();
  try {
    const v = data?.valor ? JSON.parse(data.valor as string) : {};
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export type BolsitaPedido = {
  idVariante: string;
  nombre: string;
  gramos: number;
  hay: number;
  minimo: number;
  maximo: number;
  /** Bolsitas que faltan para llegar al máximo. */
  faltan: number;
  /** Cuántas de esas salen del granel que ya está en el depósito. */
  delDeposito: number;
  /** Unidades vendidas en los últimos 30 días (null = producto nuevo, todavía con mínimo y máximo). */
  vendidos30: number | null;
  motivo: MotivoPedido;
};

export type LineaGranel = {
  idGranel: string;
  /** La variante del granel interno: es lo que va en la orden, en gramos. */
  idVarianteGranel: string;
  nombreProveedor: string;
  /** La marca de fábrica, según la lista del proveedor. */
  marca: string | null;
  rubro: string;
  unidad: "KG" | "BULTO";
  /** Kilos por bolsa, si el proveedor vende en bolsa. */
  kgBulto: number;
  enDepositoG: number;
  enCaminoG: number;
  bolsitas: BolsitaPedido[];
  /** Gramos que hay que pedir, ya redondeados al kilo o a la bolsa. 0 = alcanza con el depósito. */
  pedirG: number;
  noTenia: string | null;
  /** Ninguna de sus bolsitas se vendió en 30 días: va aparte y sin tildar. */
  sinVentas: boolean;
};

export type LineaEnvasado = {
  idVariante: string;
  nombre: string;
  nombreProveedor: string;
  /** La marca de fábrica, según la lista del proveedor. */
  marca: string | null;
  rubro: string;
  hay: number;
  minimo: number;
  maximo: number;
  enCamino: number;
  /** Unidades por caja si el proveedor vende la caja (barritas x16); 1 si vende por unidad. */
  porCaja: number;
  /** Unidades a pedir, ya redondeadas a la caja. */
  pedir: number;
  noTenia: string | null;
  /** Unidades vendidas en los últimos 30 días (null = producto nuevo, todavía con mínimo y máximo). */
  vendidos30: number | null;
  /** No se vendió en 30 días: va aparte y sin tildar. */
  sinVentas: boolean;
  motivo: MotivoPedido;
};

/*
 * Cuánto pedir según lo vendido (Gonzalo, 10/12: «hay cosas que me pide volver a comprar pero todavía
 * no se vende ninguno»):
 * - Se mira lo vendido en los últimos 30 días en el local.
 * - Si se vende: se pide cuando lo que queda no alcanza para una semana, y lo justo para cubrir
 *   2 semanas (vende 6 por semana y quedan 3 → pide 9). [15/12: pasó a 10 y 21 días, ver abajo.]
 * - Si no se vendió ninguno: va aparte, «Sin ventas en 30 días», SIN tildar (con lo del mínimo y máximo,
 *   por si lo quiere pedir igual).
 * - Producto nuevo (menos de 30 días a la venta): igual, por lo vendido en los días que lleva (mínimo 7).
 *   (10/12 iba con mínimo y máximo; 11/12 se cambió: los pedía sin haberse vendido.)
 */
/*
 * Reposición semanal (Gonzalo, 15/12: «que el mismo sistema me haga los pedidos, yo los autorizo… tanto
 * de productos sin stock como los que tienen rotación… que reponga 1 vez por semana»):
 * - Como se repone una vez por semana, se pide lo que no alcanza para 10 días (la semana + lo que tarda
 *   en llegar) y se compra para 21.
 * - Los 20 más vendidos llevan 25 % más de colchón.
 * - Lo que se vendió alguna vez en 60 días nunca queda en menos de 2 (piso de góndola): si baja, se pide.
 * - Sin stock y vendido en 60 días: entra tildado. Sin ventas en 60 días: aparte, sin tildar (como antes).
 */
export const DIAS_VENTAS = 30;
export const DIAS_A_CUBRIR = 21;
const DIAS_AVISO = 10;
const DIAS_ALGUNA_VENTA = 60;
const PISO_GONDOLA = 2;
const TOP_MAS_VENDIDOS = 20;
const COLCHON_TOP = 1.25;

/** Por qué está en el pedido: se muestra en cada renglón. */
export type MotivoPedido = "SIN_STOCK" | "TOP" | "ROTACION" | "PISO" | "MIN_MAX" | "SIN_VENTAS";

type Calculo = { faltan: number; vendidos30: number | null; sinVentas: boolean; motivo: MotivoPedido } | null;
/**
 * `dias`: los días que lleva a la venta, hasta 30 (mínimo 7). Un producto nuevo se mide igual, por lo que
 * vendió en los días que lleva (11/12, Gonzalo: el maní con chocolate, la garrapiñada y el pistacho se
 * embolsaron 4, por debajo del mínimo de 5, y los pedía sin haberse vendido). `dias` null = no se pudieron
 * leer las ventas: se pide como antes, con mínimo y máximo.
 */
function cuantoFalta(p: { stock: number; minimo: number; maximo: number; enCamino: number; vendidos: number; vendidos60: number; dias: number | null; top: boolean }): Calculo {
  const porMinMax = () => (p.maximo > 0 && p.stock <= p.minimo ? Math.max(0, p.maximo - p.stock - p.enCamino) : 0);
  const tiene = p.stock + p.enCamino;
  if (p.dias === null) {
    const f = porMinMax();
    return f > 0 ? { faltan: f, vendidos30: null, sinVentas: false, motivo: "MIN_MAX" } : null;
  }
  if (p.vendidos <= 0) {
    // Se vendió en los últimos 60 días pero no en 30: que no quede en menos de 2.
    if (p.vendidos60 > 0) {
      const f = Math.max(0, PISO_GONDOLA - tiene);
      return f > 0 ? { faltan: f, vendidos30: 0, sinVentas: false, motivo: p.stock <= 0 ? "SIN_STOCK" : "PISO" } : null;
    }
    const f = porMinMax();
    return f > 0 ? { faltan: f, vendidos30: 0, sinVentas: true, motivo: "SIN_VENTAS" } : null;
  }
  const porDia = p.vendidos / p.dias;
  const colchon = p.top ? COLCHON_TOP : 1;
  const necesita = Math.max(PISO_GONDOLA, porDia * DIAS_AVISO * colchon);
  // Alcanza hasta la próxima reposición (y un poco más): todavía no.
  if (tiene >= necesita) return null;
  const cubrir = Math.max(PISO_GONDOLA, Math.ceil(porDia * DIAS_A_CUBRIR * colchon));
  const f = Math.max(0, cubrir - tiene);
  const motivo: MotivoPedido = p.stock <= 0 ? "SIN_STOCK" : p.top ? "TOP" : tiene < PISO_GONDOLA && porDia * DIAS_AVISO < PISO_GONDOLA ? "PISO" : "ROTACION";
  return f > 0 ? { faltan: f, vendidos30: p.vendidos, sinVentas: false, motivo } : null;
}

/**
 * Cualquier producto del proveedor, para el buscador de la pantalla (Gonzalo, 15/12: «que haya un
 * buscador ahí mismo para ver cuántas me quedan», y poder sumar lo que la cuenta no pidió).
 * Las bolsitas se piden por su granel (en kilos); lo envasado, por unidad o caja.
 */
export type ProductoBuscable = {
  idVariante: string;
  nombre: string;
  marca: string | null;
  hay: number;
  minimo: number;
  maximo: number;
  enCamino: number;
  vendidos30: number | null;
  /** Lo que va en la orden: la variante del granel (bolsitas) o la misma variante (envasado). */
  idPedir: string;
  esGranel: boolean;
  /** Para el granel: nombre del granel en el proveedor, kilos por bolsa y lo que hay en el depósito. */
  nombrePedir: string;
  kgBulto: number;
  enDepositoG: number;
  porCaja: number;
};

export type PedidoSugerido = {
  granel: LineaGranel[];
  envasados: LineaEnvasado[];
  todos?: ProductoBuscable[];
};

type Prod = { id_producto: string; nombre: string; estado: string; id_granel: string | null; id_envase: string | null; peso_neto_g: number | null; fecha_alta: string | null };

/**
 * Lo que habría que pedirle hoy a un proveedor para un local.
 * Nunca tira: si algo no se puede leer, esa parte sale vacía.
 */
export async function sugerirPedidoProveedor(
  supabase: SupabaseClient,
  idProveedor: string,
  idLocal: string,
  opciones: { asegurarGranel?: boolean } = {}
): Promise<PedidoSugerido> {
  // Cualquier producto que se empezó a embolsar tiene su granel (lib/granel.ts).
  // El contador de Mis Tareas no lo hace: es solo mirar.
  if (opciones.asegurarGranel !== false) await asegurarGraneles(supabase).catch(() => 0);

  const { data: prodsData } = await supabase
    .from("productos")
    .select("id_producto, nombre, estado, id_granel, id_envase, peso_neto_g, fecha_alta")
    .eq("id_proveedor_liquidacion", idProveedor)
    .in("estado", ["ACTIVO", ESTADO_GRANEL])
    .range(0, 4999);
  const prods = (prodsData ?? []) as Prod[];
  if (prods.length === 0) return { granel: [], envasados: [] };

  const { data: varsData } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre, stock_minimo, stock_objetivo")
    .in("id_producto", prods.map((p) => p.id_producto))
    .eq("estado", "ACTIVO")
    .range(0, 9999);
  const vars = (varsData ?? []) as { id_variante: string; id_producto: string; nombre: string | null; stock_minimo: number | null; stock_objetivo: number | null }[];
  const ids = vars.map((v) => v.id_variante);

  const idsGranel = [...new Set(prods.map((p) => p.id_granel).filter((x): x is string => Boolean(x)))];
  const desdeVentas = new Date(Date.now() - DIAS_ALGUNA_VENTA * 86400000).toISOString();
  const desde30 = new Date(Date.now() - DIAS_VENTAS * 86400000).toISOString();
  const [stockRes, ordenesRes, costosRes, noTenia, ventasRes] = await Promise.all([
    supabase.from("stock").select("id_variante, cantidad").eq("id_local", idLocal).in("id_variante", ids).range(0, 9999),
    supabase.from("ordenes_compra_proveedor").select("id_orden").eq("id_proveedor", idProveedor).eq("id_local", idLocal).in("estado", ESTADOS_ABIERTOS),
    idsGranel.length
      ? supabase.from("costos_granel").select("id_granel, nombre, unidad, kg_bulto, id_item").in("id_granel", idsGranel)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    cargarNoTenia(supabase),
    // Lo vendido en el local en los últimos 30 días (todas las ventas cobradas; se filtra por variante abajo).
    supabase
      .from("detalle_ventas")
      .select("id_variante, cantidad, ventas!inner(estado, id_local, fecha)")
      .eq("ventas.estado", "PAGADA")
      .eq("ventas.id_local", idLocal)
      .gte("ventas.fecha", desdeVentas)
      .range(0, 49999),
  ]);
  // Si no se pudieron leer las ventas, se pide como antes (mínimo y máximo) en vez de no pedir nada.
  const ventasOk = !ventasRes.error;
  const vendidos = new Map<string, number>();
  const vendidos60 = new Map<string, number>();
  for (const d of ventasRes.data ?? []) {
    const id = d.id_variante as string | null;
    if (!id) continue;
    vendidos60.set(id, (vendidos60.get(id) ?? 0) + Number(d.cantidad ?? 0));
    const fecha = (d.ventas as unknown as { fecha: string } | null)?.fecha ?? "";
    if (fecha >= desde30) vendidos.set(id, (vendidos.get(id) ?? 0) + Number(d.cantidad ?? 0));
  }
  // Los 20 más vendidos del proveedor en 30 días: llevan más colchón.
  const top = new Set(
    vars
      .map((v) => [v.id_variante, vendidos.get(v.id_variante) ?? 0] as const)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_MAS_VENDIDOS)
      .map(([id]) => id)
  );
  // Días a la venta, entre 7 y 30 (sin fecha de alta, 30).
  const diasALaVenta = (p: Prod): number | null => {
    if (!ventasOk) return null;
    if (!p.fecha_alta) return DIAS_VENTAS;
    const d = Math.floor((Date.now() - new Date(`${p.fecha_alta.slice(0, 10)}T12:00:00Z`).getTime()) / 86400000);
    return Math.min(DIAS_VENTAS, Math.max(DIAS_AVISO, d));
  };
  const hay = new Map<string, number>();
  for (const s of stockRes.data ?? []) hay.set(s.id_variante as string, (hay.get(s.id_variante as string) ?? 0) + Number(s.cantidad ?? 0));

  // Pedido y todavía no llegado (en cualquier orden abierta, enviada o no).
  const enCamino = new Map<string, number>();
  const idsOrden = (ordenesRes.data ?? []).map((o) => o.id_orden as string);
  if (idsOrden.length) {
    const { data: det } = await supabase.from("detalle_orden_compra").select("id_variante, cantidad_solicitada, cantidad_recibida").in("id_orden", idsOrden);
    for (const d of det ?? []) {
      const falta = Number(d.cantidad_solicitada ?? 0) - Number(d.cantidad_recibida ?? 0);
      if (falta > 0) enCamino.set(d.id_variante as string, (enCamino.get(d.id_variante as string) ?? 0) + falta);
    }
  }

  // Cómo lo llama y en qué rubro lo pone el proveedor: así se encuentra en su web.
  const costos = (costosRes.data ?? []) as { id_granel: string; nombre: string; unidad: string | null; kg_bulto: number | null; id_item: string | null }[];
  const costoDe = new Map(costos.map((c) => [c.id_granel, c]));
  const idsItem = costos.map((c) => c.id_item).filter((x): x is string => Boolean(x));
  const { data: items } = idsItem.length
    ? await supabase.from("catalogo_proveedor").select("id_item, nombre, categoria, marca").in("id_item", idsItem)
    : { data: [] as Record<string, unknown>[] };
  const itemDe = new Map((items ?? []).map((i) => [i.id_item as string, i as { nombre: string; categoria: string | null; marca: string | null }]));
  const datosProveedor = (idGranel: string | null) => {
    const c = idGranel ? costoDe.get(idGranel) : undefined;
    const it = c?.id_item ? itemDe.get(c.id_item) : undefined;
    // La marca de fábrica de la lista del proveedor (Gonzalo, 19/11: «que figuren entre paréntesis las marcas»).
    return { nombre: it?.nombre ?? c?.nombre ?? null, rubro: it?.categoria ?? "Otros", costo: c, marca: it?.marca?.trim() || null };
  };

  const variantesDe = new Map<string, typeof vars>();
  for (const v of vars) variantesDe.set(v.id_producto, [...(variantesDe.get(v.id_producto) ?? []), v]);
  const nombreDe = (p: Prod, v: (typeof vars)[number]) => (v.nombre && v.nombre !== "Único" ? `${p.nombre} — ${v.nombre}` : p.nombre);

  // El granel interno de cada costo (su stock son los gramos del depósito).
  const varianteGranel = new Map<string, string>();
  for (const p of prods) {
    if (p.estado !== ESTADO_GRANEL || !p.id_granel) continue;
    const v = (variantesDe.get(p.id_producto) ?? [])[0];
    if (v) varianteGranel.set(p.id_granel, v.id_variante);
  }

  // El buscador: todo lo que se vende de este proveedor, con lo que queda.
  const todos: ProductoBuscable[] = [];
  for (const p of prods) {
    if (p.estado !== "ACTIVO") continue;
    const prov = datosProveedor(p.id_granel);
    const esBolsita = Boolean(p.id_envase) && Boolean(p.id_granel) && Number(p.peso_neto_g ?? 0) > 0;
    const idVarGranel = p.id_granel ? varianteGranel.get(p.id_granel) : undefined;
    const granelOk = esBolsita && Boolean(idVarGranel);
    for (const v of variantesDe.get(p.id_producto) ?? []) {
      todos.push({
        idVariante: v.id_variante,
        nombre: nombreDe(p, v),
        marca: prov.marca,
        hay: hay.get(v.id_variante) ?? 0,
        minimo: Number(v.stock_minimo ?? 0),
        maximo: Number(v.stock_objetivo ?? 0),
        enCamino: enCamino.get(v.id_variante) ?? 0,
        vendidos30: ventasOk ? vendidos.get(v.id_variante) ?? 0 : null,
        idPedir: granelOk ? (idVarGranel as string) : v.id_variante,
        esGranel: granelOk,
        nombrePedir: prov.nombre ?? p.nombre,
        kgBulto: granelOk && prov.costo?.unidad === "BULTO" ? Math.max(1, Number(prov.costo?.kg_bulto ?? 1)) : 1,
        enDepositoG: granelOk ? Math.max(0, hay.get(idVarGranel as string) ?? 0) : 0,
        porCaja: !granelOk && prov.costo?.unidad === "CAJA" ? Math.max(1, Math.round(Number(prov.costo?.kg_bulto ?? 1))) : 1,
      });
    }
  }
  todos.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  // Lo que es de una marca que trabaja directo con WiiGo (Doña Juana, 15/12) no se le pide a Alifrut:
  // lo trae la marca. Se compara la marca de la lista de Alifrut con las marcas cargadas.
  const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const { data: marcasData } = await supabase.from("marcas").select("nombre").eq("estado", "ACTIVA");
  const marcasPropias = new Set((marcasData ?? []).map((m) => norm(String(m.nombre ?? ""))).filter((x) => x.length > 2));

  const granel = new Map<string, LineaGranel>();
  // Bolsitas sin ventas: su granel va aparte (y sin tildar) solo si ninguna bolsita de ese granel se vende.
  const granelSinVentas = new Map<string, LineaGranel>();
  const envasados: LineaEnvasado[] = [];

  for (const p of prods) {
    if (p.estado !== "ACTIVO") continue;
    for (const v of variantesDe.get(p.id_producto) ?? []) {
      const minimo = Number(v.stock_minimo ?? 0);
      const maximo = Number(v.stock_objetivo ?? 0);
      const stock = hay.get(v.id_variante) ?? 0;
      const calc = cuantoFalta({
        stock, minimo, maximo,
        enCamino: enCamino.get(v.id_variante) ?? 0,
        vendidos: vendidos.get(v.id_variante) ?? 0,
        vendidos60: vendidos60.get(v.id_variante) ?? 0,
        dias: diasALaVenta(p),
        top: top.has(v.id_variante),
      });
      if (!calc) continue;
      const prov = datosProveedor(p.id_granel);
      if (prov.marca && marcasPropias.has(norm(prov.marca))) continue;

      const esBolsita = Boolean(p.id_envase) && Boolean(p.id_granel) && Number(p.peso_neto_g ?? 0) > 0;
      const idVarGranel = p.id_granel ? varianteGranel.get(p.id_granel) : undefined;
      if (esBolsita && idVarGranel && p.id_granel) {
        const faltan = calc.faltan;
        const mapa = calc.sinVentas ? granelSinVentas : granel;
        let linea = mapa.get(p.id_granel);
        if (!linea) {
          const unidad = prov.costo?.unidad === "BULTO" ? "BULTO" : "KG";
          linea = {
            idGranel: p.id_granel,
            idVarianteGranel: idVarGranel,
            nombreProveedor: prov.nombre ?? p.nombre,
            marca: prov.marca,
            rubro: prov.rubro,
            unidad,
            kgBulto: unidad === "BULTO" ? Math.max(1, Number(prov.costo?.kg_bulto ?? 1)) : 1,
            enDepositoG: Math.max(0, hay.get(idVarGranel) ?? 0),
            enCaminoG: enCamino.get(idVarGranel) ?? 0,
            bolsitas: [],
            pedirG: 0,
            noTenia: noTenia[idVarGranel] ?? null,
            sinVentas: calc.sinVentas,
          };
          mapa.set(p.id_granel, linea);
        }
        linea.bolsitas.push({ idVariante: v.id_variante, nombre: nombreDe(p, v), gramos: Number(p.peso_neto_g), hay: stock, minimo, maximo, faltan, delDeposito: 0, vendidos30: calc.vendidos30, motivo: calc.motivo });
        continue;
      }

      const porCaja = prov.costo?.unidad === "CAJA" ? Math.max(1, Math.round(Number(prov.costo?.kg_bulto ?? 1))) : 1;
      const llegando = enCamino.get(v.id_variante) ?? 0;
      const faltan = calc.faltan;
      envasados.push({
        motivo: calc.motivo,
        vendidos30: calc.vendidos30,
        sinVentas: calc.sinVentas,
        idVariante: v.id_variante,
        nombre: nombreDe(p, v),
        nombreProveedor: prov.nombre ?? p.nombre,
        marca: prov.marca,
        rubro: prov.rubro,
        hay: stock,
        minimo,
        maximo,
        enCamino: llegando,
        porCaja,
        pedir: Math.ceil(faltan / porCaja) * porCaja,
        noTenia: noTenia[v.id_variante] ?? null,
      });
    }
  }

  // Un granel con alguna bolsita que se vende va en la lista normal; sus bolsitas sin ventas no se reponen.
  for (const [idG, g] of granelSinVentas) if (!granel.has(idG)) granel.set(idG, g);

  // Granel: primero lo del depósito (las más vacías primero), después se pide.
  for (const g of granel.values()) {
    let deposito = g.enDepositoG;
    let camino = g.enCaminoG;
    g.bolsitas.sort((a, b) => a.hay - b.hay);
    let faltaG = 0;
    for (const b of g.bolsitas) {
      // Lo que está en el depósito se fracciona ya.
      const deDeposito = Math.min(b.faltan, Math.floor(deposito / b.gramos));
      deposito -= deDeposito * b.gramos;
      b.delDeposito = deDeposito;
      // Lo que ya viene en camino cuenta como si estuviera: no se pide dos veces.
      const resto = b.faltan - deDeposito;
      const deCamino = Math.min(resto, Math.floor(camino / b.gramos));
      camino -= deCamino * b.gramos;
      faltaG += (resto - deCamino) * b.gramos;
    }
    const paso = g.kgBulto * 1000;
    g.pedirG = faltaG > 0 ? Math.ceil(faltaG / paso) * paso : 0;
  }

  const porRubro = <T extends { rubro: string; nombreProveedor: string }>(a: T, b: T) =>
    a.rubro.localeCompare(b.rubro, "es") || a.nombreProveedor.localeCompare(b.nombreProveedor, "es");
  return {
    granel: [...granel.values()].sort(porRubro),
    envasados: envasados.sort(porRubro),
    todos,
  };
}
