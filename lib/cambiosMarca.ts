import type { SupabaseClient } from "@supabase/supabase-js";
import { diasHasta, estadoVencimientos, finDeMes, textoFecha } from "@/lib/vencimientos";

// Cambio de productos por vencer (Gonzalo, 30/12): la marca viene, se lleva lo que
// está por vencer y lo cambia por otro igual con fecha nueva, o no deja nada. Lo
// carga el operativo en la tablet (/vencimientos/cambio) y firman los dos.
//
// - El stock queda en: lo que había − lo que se llevó + lo que dejó.
// - Las fechas: sale lo que vence antes y entra cada fecha nueva con su cantidad.
// - Lo que ya se había dado de baja por vencido («apartado») no está en el stock:
//   se marca devuelto, y si lo cambian, lo nuevo suma.

export const FALTA_SQL_CAMBIOS = "Falta preparar la base: Gonzalo tiene que correr sql/cambios-marca.sql en Supabase.";

export type ItemCambio = {
  /** `v:<variante>` lo que está en la góndola, `m:<merma>` lo vencido que ya se apartó. */
  clave: string;
  idProducto: string;
  idVariante: string;
  nombre: string;
  hay: number;
  /** De esos, cuántos vencen en los próximos 3 meses: es lo que se propone llevar. */
  porVencer: number;
  /** La fecha que vence primero, ya escrita. */
  vence: string | null;
  dias: number | null;
  /** Vence en los próximos 3 meses, ya venció o está apartado. */
  urge: boolean;
  apartado: boolean;
};
export type MarcaCambio = { idMarca: string; nombre: string; items: ItemCambio[] };

export type FechaNueva = { dia: number | null; mes: number; anio: number; cantidad: number };
export type LoteNuevo = { vence: string; soloMes: boolean; cantidad: number };

const esWiigo = (marca: string) => /wiigo/i.test(marca);

/** Lo que cada marca se puede llevar de ese local. `null` si falta la base de vencimientos. */
export async function productosParaCambiar(supabase: SupabaseClient, idLocal: string): Promise<MarcaCambio[] | null> {
  const venc = await estadoVencimientos(supabase);
  if (!venc) return null;
  const propios = venc.filter((p) => p.idMarca && !p.fraccionado && !esWiigo(p.marca));
  const porProducto = new Map(propios.map((p) => [p.id, p]));

  type Var = { id_variante: string; id_producto: string; nombre: string | null };
  const variantes: Var[] = [];
  const stock = new Map<string, number>();
  for (let i = 0; ; i += 1000) {
    const { data } = await supabase.from("variantes_producto").select("id_variante, id_producto, nombre").eq("estado", "ACTIVO").order("id_variante").range(i, i + 999);
    variantes.push(...((data ?? []) as Var[]));
    if ((data ?? []).length < 1000) break;
  }
  for (let i = 0; ; i += 1000) {
    const { data } = await supabase.from("stock").select("id_variante, cantidad").eq("id_local", idLocal).order("id_stock").range(i, i + 999);
    for (const s of data ?? []) stock.set(s.id_variante as string, Number(s.cantidad ?? 0));
    if ((data ?? []).length < 1000) break;
  }

  const marcas = new Map<string, MarcaCambio>();
  const de = (idMarca: string, nombre: string) => marcas.get(idMarca) ?? marcas.set(idMarca, { idMarca, nombre, items: [] }).get(idMarca)!;
  const varPorId = new Map(variantes.map((v) => [v.id_variante, v]));
  const nombreDe = (v: Var) => {
    const p = porProducto.get(v.id_producto)!;
    return v.nombre && v.nombre !== "Único" ? `${p.nombre} — ${v.nombre}` : p.nombre;
  };

  for (const v of variantes) {
    const p = porProducto.get(v.id_producto);
    const hay = stock.get(v.id_variante) ?? 0;
    if (!p || hay <= 0) continue;
    const suyos = p.lotes.filter((l) => !p.sabores || l.idVariante === v.id_variante);
    const primera = suyos[0];
    const dias = primera ? diasHasta(primera.vence) : null;
    const porVencer = Math.min(hay, suyos.filter((l) => diasHasta(l.vence) <= 92).reduce((a, l) => a + l.cantidad, 0));
    de(p.idMarca!, p.marca).items.push({
      clave: `v:${v.id_variante}`,
      idProducto: p.id,
      idVariante: v.id_variante,
      nombre: nombreDe(v),
      hay,
      porVencer,
      vence: primera ? textoFecha(primera) : null,
      dias,
      urge: dias !== null && dias <= 92,
      apartado: false,
    });
  }

  const { data: mermas } = await supabase
    .from("mermas")
    .select("id_merma, id_variante, cantidad")
    .eq("id_local", idLocal)
    .eq("motivo", "VENCIMIENTO")
    .ilike("detalle", "%para que la marca lo retire%")
    .is("devuelto_a_marca_el", null)
    .limit(300);
  for (const m of mermas ?? []) {
    const v = varPorId.get(m.id_variante as string);
    const p = v && porProducto.get(v.id_producto);
    if (!v || !p) continue;
    de(p.idMarca!, p.marca).items.push({
      clave: `m:${m.id_merma}`,
      idProducto: p.id,
      idVariante: v.id_variante,
      nombre: nombreDe(v),
      hay: Number(m.cantidad) || 0,
      porVencer: Number(m.cantidad) || 0,
      vence: "vencido",
      dias: -1,
      urge: true,
      apartado: true,
    });
  }

  for (const m of marcas.values()) m.items.sort((a, b) => (a.dias ?? 9999) - (b.dias ?? 9999) || a.nombre.localeCompare(b.nombre, "es"));
  return [...marcas.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** Pasa las fechas que puso el operativo a lotes. Devuelve un texto si alguna está mal. */
export function lotesNuevos(fechas: FechaNueva[]): LoteNuevo[] | string {
  const por = new Map<string, LoteNuevo>();
  for (const f of fechas) {
    const { mes, anio } = f;
    const dia = f.dia || null;
    const cantidad = Math.round(Number(f.cantidad));
    if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(anio) || anio < 2020 || anio > 2045) return "Poné el mes y el año de los nuevos.";
    if (!(cantidad >= 1 && cantidad <= 999)) return "Revisá cuántos nuevos dejó.";
    const fin = finDeMes(anio, mes);
    if (dia !== null && (!Number.isInteger(dia) || dia < 1 || dia > Number(fin.slice(8)))) return "Ese día no existe en ese mes: revisá la fecha.";
    const vence = dia ? `${fin.slice(0, 8)}${String(dia).padStart(2, "0")}` : fin;
    if (diasHasta(vence) < 0) return "Una de las fechas nuevas ya pasó: revisala en el paquete.";
    const clave = `${vence}|${dia ? 0 : 1}`;
    por.set(clave, { vence, soloMes: !dia, cantidad: (por.get(clave)?.cantidad ?? 0) + cantidad });
  }
  return [...por.values()];
}

export type LoteGuardado = { id_lote: string; vence: string; cantidad: number };

/** Qué hacer con las fechas guardadas al sacar `n` unidades, empezando por lo que vence antes. */
export function sacarDeLotes(lotes: LoteGuardado[], n: number): { borrar: string[]; achicar: { id_lote: string; cantidad: number } | null } {
  const borrar: string[] = [];
  let falta = n;
  for (const l of [...lotes].sort((a, b) => a.vence.localeCompare(b.vence))) {
    if (falta <= 0) break;
    const c = Number(l.cantidad);
    if (c > falta) return { borrar, achicar: { id_lote: l.id_lote, cantidad: c - falta } };
    borrar.push(l.id_lote);
    falta -= c;
  }
  return { borrar, achicar: null };
}

// ---------------------------------------------------------------- lo que ve la marca

export type CambioGuardado = {
  id: string;
  fecha: string;
  vino: string;
  recibio: string | null;
  items: { nombre: string; lleva: number; vencia: string | null; deja: LoteNuevo[] }[];
};

/** Los últimos cambios de una marca, sin las firmas (son imágenes). Sin la tabla, ninguno. */
export async function cambiosDeMarca(supabase: SupabaseClient, idMarca: string, tope = 20): Promise<CambioGuardado[]> {
  const { data, error } = await supabase
    .from("cambios_marca")
    .select("id_cambio, fecha, vino_nombre, usuario, items")
    .eq("id_marca", idMarca)
    .order("fecha", { ascending: false })
    .limit(tope);
  if (error) return [];
  return (data ?? []).map((c) => ({
    id: c.id_cambio as string,
    fecha: c.fecha as string,
    vino: c.vino_nombre as string,
    recibio: (c.usuario as string | null) ?? null,
    items: (c.items as CambioGuardado["items"] | null) ?? [],
  }));
}
