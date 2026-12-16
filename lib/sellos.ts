// Sellos de los productos (Gonzalo, 16/12; maqueta «Sellos de los productos»).
// Los sellos son las preferencias de la pantalla asesora (filtros_producto): lo que
// el equipo toca acá llena solo esas preferencias. Los octógonos y quién revisó
// quedan en sellos_revision (sql/sellos-productos.sql).

export const OCTOGONOS = [
  "Exceso en azúcares",
  "Exceso en grasas totales",
  "Exceso en grasas saturadas",
  "Exceso en sodio",
  "Exceso en calorías",
  "Contiene edulcorantes",
  "Contiene cafeína",
] as const;

/** Lo que embolsamos nosotros no puede ir como Sin TACC: se fracciona en un lugar compartido. */
export function esSinTacc(nombreFiltro: string) {
  return /T\s*A\s*C\s*C|GLUTEN/i.test(nombreFiltro);
}

/** Un emoji para que el botón se reconozca de un vistazo. */
export function iconoSello(nombre: string) {
  const n = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/TACC|GLUTEN/.test(n)) return "🌾";
  if (/AZUCAR/.test(n)) return "🍬";
  if (/VEGAN/.test(n)) return "🌱";
  if (/LACTOSA/.test(n)) return "🥛";
  if (/ORGANIC/.test(n)) return "🍃";
  if (/KOSHER/.test(n)) return "✡";
  if (/SODIO/.test(n)) return "🧂";
  if (/OCTOGONO|SELLOS/.test(n)) return "⬡";
  return "✓";
}

/** Cuántos productos revisa cada operativo por turno (Gonzalo, 16/12). */
export const SELLOS_POR_TURNO = 15;

/**
 * Para el Inicio: cuántos revisó esta persona desde que fichó y cuántos envasados
 * faltan en total. Solo lo cerrado de fábrica: lo que fraccionamos no lleva sellos.
 * Si todavía no se corrió sql/sellos-productos.sql, devuelve null (no se muestra).
 */
export async function sellosDelTurno(supabase: import("@supabase/supabase-js").SupabaseClient, nombre: string, desde: string | null) {
  const { data: revs, error } = await supabase.from("sellos_revision").select("id_producto, revisado_por, revisado_en").limit(5000);
  if (error) return null;
  const { data: prods } = await supabase.from("productos").select("id_producto").eq("estado", "ACTIVO").is("id_granel", null).limit(5000);
  const revisados = new Set((revs ?? []).map((r) => r.id_producto as string));
  const faltan = (prods ?? []).filter((p) => !revisados.has(p.id_producto as string)).length;
  const desdeMs = desde ? new Date(desde).getTime() : NaN;
  const hechos = Number.isFinite(desdeMs) ? (revs ?? []).filter((r) => r.revisado_por === nombre && new Date(r.revisado_en as string).getTime() >= desdeMs).length : 0;
  return { hechos, faltan };
}

export type ProductoSellos = {
  id: string;
  nombre: string;
  marca: string;
  imagen: string | null;
  fraccionado: boolean;
  hay: number;
  sellos: string[]; // id_filtro que ya tiene
  octogonos: string[];
  revisado: boolean;
  revisadoPor: string | null;
};
