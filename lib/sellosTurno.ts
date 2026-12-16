import type { SupabaseClient } from "@supabase/supabase-js";
import { pendiente } from "@/lib/sellos";
import { estadoVencimientos } from "@/lib/vencimientos";

/**
 * Para el Inicio (16/12): cuántos revisó esta persona desde que fichó, cuántos envasados
 * faltan (sellos o fechas) y cuántos piden «Controlar fechas». Solo lo cerrado de fábrica.
 * Si todavía no se corrió sql/sellos-productos.sql, devuelve null (no se muestra).
 */
export async function sellosDelTurno(supabase: SupabaseClient, nombre: string, desde: string | null) {
  const { data: revs, error } = await supabase.from("sellos_revision").select("id_producto, revisado_por, revisado_en").limit(5000);
  if (error) return null;
  const venc = await estadoVencimientos(supabase).catch(() => null);
  const revisados = new Set((revs ?? []).map((r) => r.id_producto as string));
  const envasados = (venc ?? []).filter((p) => !p.fraccionado);
  const faltan = envasados.filter((p) => pendiente({ revisado: revisados.has(p.id), necesitaFechas: p.necesitaFechas })).length;
  const controlar = envasados.filter((p) => p.control).length;
  const desdeMs = desde ? new Date(desde).getTime() : NaN;
  const hechos = Number.isFinite(desdeMs) ? (revs ?? []).filter((r) => r.revisado_por === nombre && new Date(r.revisado_en as string).getTime() >= desdeMs).length : 0;
  return { hechos, faltan, controlar, venc };
}
