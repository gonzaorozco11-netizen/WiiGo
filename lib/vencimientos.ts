import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";

// Vencimientos (Gonzalo, 16/12; maqueta «Sellos de los productos», pantallas 5 a 8).
// - Envasado: las fechas las cargan los operativos en la revisión (vencimientos_lotes),
//   cada fecha con cuántas unidades. Al vender, el sistema supone lo peor: que se
//   llevaron la MÁS NUEVA (así nunca se pasa un vencimiento). Si había fechas distintas
//   y se vendió, pide «Controlar fechas» para saber cuáles quedaron.
// - Fraccionado: sale solo de las tandas de Fraccionar (cada una con su vencimiento).
// - Vuelve a pedir fechas cuando entra mercadería nueva después de la última revisión.

// 18/12 (Gonzalo: «las barritas Crudda tienen distintos sabores… pueden haber distintas
// fechas»): en lo que tiene sabores, cada fecha es de UN sabor y todo se cuenta sabor por
// sabor (lo que hay, lo que se vendió, lo que falta cargar). Lo de un solo sabor, igual que antes.
export type Lote = { vence: string; soloMes: boolean; cantidad: number; idVariante?: string | null; sabor?: string; /** Solo fraccionado: la tanda de Fraccionar y su lote. */ tanda?: string; lote?: string | null };
export type Sabor = { id: string; nombre: string; hay: number };
export type VencProducto = {
  id: string;
  nombre: string;
  marca: string;
  idMarca: string | null;
  fraccionado: boolean;
  hay: number;
  /** Lo que el sistema cree que hay en la góndola, de la que vence antes a la última. */
  lotes: Lote[];
  /** Todas las fechas cargadas (antes de descontar lo vendido): para «Controlar fechas». */
  cargados: Lote[];
  necesitaFechas: boolean;
  control: boolean;
  sinFecha: boolean;
  sinFechaUnidades: number;
  /** Solo si tiene más de un sabor: cada uno con lo que hay. */
  sabores: Sabor[] | null;
};

/** «12/03/2027» o «mar 2027», con el sabor adelante si tiene. */
export function textoLote(l: Lote) {
  return `${l.sabor ? `${l.sabor}: ` : ""}${textoFecha(l)}`;
}

const ENTRADAS = ["RECEPCION", "COMPRA_PROVEEDOR"];

async function todas<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const filas: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await armar(desde, desde + 999);
    if (error) throw new Error(error.message);
    filas.push(...(data ?? []));
    if ((data ?? []).length < 1000) return filas;
  }
}

/** Último día del mes (para «vence 03/2027»: dura hasta fin de marzo). */
export function finDeMes(anio: number, mes: number) {
  const d = new Date(Date.UTC(anio, mes, 0));
  return d.toISOString().slice(0, 10);
}

export function textoFecha(l: { vence: string; soloMes: boolean }) {
  const [a, m, d] = l.vence.split("-");
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return l.soloMes ? `${MESES[Number(m) - 1]} ${a}` : `${d}/${m}/${a}`;
}

/** Días que faltan (negativo: ya venció), contando en hora de Argentina. */
export function diasHasta(vence: string) {
  const hoy = fechaHoraArgentina(new Date()).fecha;
  return Math.round((new Date(`${vence}T12:00:00Z`).getTime() - new Date(`${hoy}T12:00:00Z`).getTime()) / 86400000);
}

/** Toma de la más vieja a la más nueva hasta cubrir lo que hay (lo peor: lo viejo sigue ahí). */
function lotesQueQuedan(lotes: Lote[], hay: number): Lote[] {
  const orden = [...lotes].sort((a, b) => a.vence.localeCompare(b.vence));
  const salida: Lote[] = [];
  let falta = hay;
  for (const l of orden) {
    if (falta <= 0) break;
    const n = Math.min(l.cantidad, falta);
    salida.push({ ...l, cantidad: n });
    falta -= n;
  }
  return salida;
}

/**
 * El estado de vencimientos de todos los productos activos. Si todavía no se corrió
 * sql/sellos-productos.sql, devuelve null.
 */
export async function estadoVencimientos(supabase: SupabaseClient): Promise<VencProducto[] | null> {
  type Prod = { id_producto: string; nombre: string; id_marca: string | null; id_granel: string | null; marcas: { nombre: string } | null };
  type Var = { id_variante: string; id_producto: string; nombre: string | null; orden: number | null };
  type St = { id_variante: string; cantidad: number };
  type Lt = { id_producto: string; id_variante?: string | null; vence: string; solo_mes: boolean; cantidad: number };
  type Rev = { id_producto: string; fechas_en: string | null; sin_fecha: boolean | null };
  type Fr = { id_fraccionado: string; lote: string | null; id_variante_bolsa: string; bolsitas: number | null; vencimiento: string | null; fecha: string };

  let lotes: Lt[], revs: Rev[];
  try {
    [lotes, revs] = await Promise.all([
      // Con el sabor; si todavía no se corrió sql/vencimientos-por-sabor.sql, sin él.
      todas<Lt>((a, b) => supabase.from("vencimientos_lotes").select("id_producto, id_variante, vence, solo_mes, cantidad").order("id_lote").range(a, b)).catch(() =>
        todas<Lt>((a, b) => supabase.from("vencimientos_lotes").select("id_producto, vence, solo_mes, cantidad").order("id_lote").range(a, b))
      ),
      todas<Rev>((a, b) => supabase.from("sellos_revision").select("id_producto, fechas_en, sin_fecha").order("id_producto").range(a, b)),
    ]);
  } catch {
    return null;
  }
  const desdeRev = revs.map((r) => r.fechas_en).filter((x): x is string => !!x).sort()[0];

  const [productos, variantes, stock, tandas, entradas] = await Promise.all([
    todas<Prod>((a, b) => supabase.from("productos").select("id_producto, nombre, id_marca, id_granel, marcas(nombre)").eq("estado", "ACTIVO").order("id_producto").range(a, b).returns<Prod[]>()),
    todas<Var>((a, b) => supabase.from("variantes_producto").select("id_variante, id_producto, nombre, orden").eq("estado", "ACTIVO").order("id_variante").range(a, b)),
    todas<St>((a, b) => supabase.from("stock").select("id_variante, cantidad").order("id_stock").range(a, b)),
    supabase
      .from("fraccionados")
      .select("id_fraccionado, lote, id_variante_bolsa, bolsitas, vencimiento, fecha")
      .gt("bolsitas", 0)
      .order("fecha", { ascending: false })
      .limit(3000)
      .then((r) => ((r.data ?? []) as Fr[])),
    desdeRev
      ? supabase
          .from("movimientos_stock")
          .select("id_variante, fecha")
          .in("tipo", ENTRADAS)
          .gt("cantidad", 0)
          .gte("fecha", desdeRev)
          .limit(5000)
          .then((r) => ((r.data ?? []) as { id_variante: string; fecha: string }[]))
      : Promise.resolve([] as { id_variante: string; fecha: string }[]),
  ]);

  const prodDeVar = new Map(variantes.map((v) => [v.id_variante, v.id_producto]));
  const varsDe = new Map<string, Var[]>();
  for (const v of variantes) (varsDe.get(v.id_producto) ?? varsDe.set(v.id_producto, []).get(v.id_producto)!).push(v);
  const hay = new Map<string, number>();
  const hayVar = new Map<string, number>();
  for (const s of stock) {
    const p = prodDeVar.get(s.id_variante);
    if (p) hay.set(p, (hay.get(p) ?? 0) + Number(s.cantidad ?? 0));
    hayVar.set(s.id_variante, (hayVar.get(s.id_variante) ?? 0) + Number(s.cantidad ?? 0));
  }
  const lotesDe = new Map<string, Lote[]>();
  for (const l of lotes)
    (lotesDe.get(l.id_producto) ?? lotesDe.set(l.id_producto, []).get(l.id_producto)!).push({ vence: l.vence, soloMes: !!l.solo_mes, cantidad: Number(l.cantidad), idVariante: l.id_variante ?? null });
  const rev = new Map(revs.map((r) => [r.id_producto, r]));
  const ultimaEntrada = new Map<string, string>();
  for (const m of entradas) {
    const p = prodDeVar.get(m.id_variante);
    if (p && (!ultimaEntrada.has(p) || m.fecha > ultimaEntrada.get(p)!)) ultimaEntrada.set(p, m.fecha);
  }
  const tandasDe = new Map<string, Fr[]>();
  for (const t of tandas) {
    const p = prodDeVar.get(t.id_variante_bolsa);
    if (p) (tandasDe.get(p) ?? tandasDe.set(p, []).get(p)!).push(t);
  }

  return productos.map((p) => {
    const n = Math.max(0, hay.get(p.id_producto) ?? 0);
    const base = { id: p.id_producto, nombre: p.nombre, marca: p.marcas?.nombre ?? "", idMarca: p.id_marca, hay: n };
    if (p.id_granel) {
      // Las bolsitas en la góndola son las de las últimas tandas (atrás las nuevas, adelante las viejas).
      const salida: Lote[] = [];
      let falta = n, sinFechaUnidades = 0;
      for (const t of tandasDe.get(p.id_producto) ?? []) {
        if (falta <= 0) break;
        const k = Math.min(Number(t.bolsitas ?? 0), falta);
        if (t.vencimiento) salida.push({ vence: t.vencimiento, soloMes: false, cantidad: k, tanda: t.id_fraccionado, lote: t.lote });
        else sinFechaUnidades += k;
        falta -= k;
      }
      sinFechaUnidades += Math.max(0, falta);
      salida.sort((a, b) => a.vence.localeCompare(b.vence));
      return { ...base, fraccionado: true, lotes: salida, cargados: salida, necesitaFechas: false, control: false, sinFecha: false, sinFechaUnidades, sabores: null };
    }
    const r = rev.get(p.id_producto);
    const entro = ultimaEntrada.get(p.id_producto);
    const vars = (varsDe.get(p.id_producto) ?? []).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || String(a.nombre).localeCompare(String(b.nombre), "es"));

    if (vars.length > 1) {
      // Con sabores: cada cuenta, sabor por sabor. Las fechas viejas sin sabor no cuentan (hay que volver a cargarlas).
      const sabores: Sabor[] = vars.map((v) => ({ id: v.id_variante, nombre: v.nombre ?? "", hay: Math.max(0, hayVar.get(v.id_variante) ?? 0) }));
      const todos = lotesDe.get(p.id_producto) ?? [];
      let falta = false, control = false, sinFechaUnidades = 0;
      const cargados: Lote[] = [], lotesHoy: Lote[] = [];
      for (const s of sabores) {
        const delSabor = todos.filter((l) => l.idVariante === s.id).map((l) => ({ ...l, sabor: s.nombre })).sort((a, b) => a.vence.localeCompare(b.vence));
        const total = delSabor.reduce((a, l) => a + l.cantidad, 0);
        if (!r?.sin_fecha && s.hay > total) falta = true;
        if (s.hay > 0 && s.hay < total && new Set(delSabor.map((l) => l.vence)).size > 1) control = true;
        const quedan = lotesQueQuedan(delSabor, s.hay);
        sinFechaUnidades += Math.max(0, s.hay - quedan.reduce((a, l) => a + l.cantidad, 0));
        cargados.push(...delSabor);
        lotesHoy.push(...quedan);
      }
      lotesHoy.sort((a, b) => a.vence.localeCompare(b.vence));
      const necesitaFechas = n > 0 && (!r?.fechas_en || (!!entro && entro > r.fechas_en) || falta);
      return {
        ...base,
        fraccionado: false,
        lotes: lotesHoy,
        cargados,
        necesitaFechas,
        control: !necesitaFechas && control,
        sinFecha: !!r?.sin_fecha,
        sinFechaUnidades: r?.sin_fecha ? 0 : sinFechaUnidades,
        sabores,
      };
    }

    const cargados = (lotesDe.get(p.id_producto) ?? []).sort((a, b) => a.vence.localeCompare(b.vence));
    const total = cargados.reduce((a, l) => a + l.cantidad, 0);
    const necesitaFechas = n > 0 && (!r?.fechas_en || (!!entro && entro > r.fechas_en) || (!r.sin_fecha && n > total));
    const distintas = new Set(cargados.map((l) => l.vence)).size;
    const control = !necesitaFechas && n > 0 && n < total && distintas > 1;
    const lotesHoy = lotesQueQuedan(cargados, n);
    const conFecha = lotesHoy.reduce((a, l) => a + l.cantidad, 0);
    return {
      ...base,
      fraccionado: false,
      lotes: lotesHoy,
      cargados,
      necesitaFechas,
      control,
      sinFecha: !!r?.sin_fecha,
      sinFechaUnidades: r?.sin_fecha ? 0 : Math.max(0, n - conFecha),
      sabores: null,
    };
  });
}

export type GrupoVence = "VENCIDO" | "MES" | "DOS" | "TRES";
/** En qué grupo de «Por vencer» cae la fecha que vence primero (o null si falta más de 3 meses). */
export function grupoDe(p: VencProducto): GrupoVence | null {
  const primera = p.lotes[0];
  if (!primera || p.hay <= 0) return null;
  const d = diasHasta(primera.vence);
  if (d < 0) return "VENCIDO";
  if (d <= 31) return "MES";
  if (d <= 62) return "DOS";
  if (d <= 92) return "TRES";
  return null;
}
