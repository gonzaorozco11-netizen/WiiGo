import type { SupabaseClient } from "@supabase/supabase-js";

// Desde qué mes rige el presentismo (Gonzalo, 3/12/2026: «en noviembre de momento
// no había presentismo»; arranca en diciembre, al 8,33 %). Se guarda en
// configuracion PRESENTISMO_DESDE = «YYYY-MM». Antes de ese mes no se suma nunca
// (planilla, Sueldos, ficha, tablero y cierre); sin la fila, rige siempre.

export const PARAMETRO_PRESENTISMO_DESDE = "PRESENTISMO_DESDE";

export async function presentismoDesde(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_PRESENTISMO_DESDE).maybeSingle();
  const v = String(data?.valor ?? "").trim();
  return /^\d{4}-\d{2}$/.test(v) ? v : null;
}

/** ¿Ese mes («YYYY-MM») cobra presentismo? */
export function rigePresentismo(periodo: string, desde: string | null): boolean {
  return !desde || periodo >= desde;
}
