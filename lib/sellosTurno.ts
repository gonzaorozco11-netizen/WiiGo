import type { SupabaseClient } from "@supabase/supabase-js";
import { pendiente } from "@/lib/sellos";
import { fechaHoraArgentina } from "@/lib/horarios";
import { estadoVencimientos } from "@/lib/vencimientos";

/**
 * Para el Inicio (16/12): cuántos revisó esta persona desde que fichó, cuántos envasados
 * faltan (sellos o fechas) y cuántos piden «Controlar fechas». Solo lo cerrado de fábrica.
 * Si todavía no se corrió sql/sellos-productos.sql, devuelve null (no se muestra).
 */
/**
 * Para la pantalla Revisar productos (19/12): cuántos revisó esta persona desde que fichó hoy
 * (si no fichó, desde las 0 h). Con eso la pantalla corta a los 15 del turno.
 */
export async function hechosEnElTurno(supabase: SupabaseClient, sesion: { idUsuario: string; nombre: string }) {
  const hoy = fechaHoraArgentina().fecha;
  let desde = `${hoy}T00:00:00-03:00`;
  const { data: u } = await supabase.from("usuarios").select("id_persona").eq("id_usuario", sesion.idUsuario).maybeSingle();
  if (u?.id_persona) {
    const { data: f } = await supabase.from("fichajes").select("fecha_hora").eq("id_persona", u.id_persona).eq("tipo", "ENTRADA").gte("fecha_hora", desde).order("fecha_hora", { ascending: false }).limit(1);
    if (f?.[0]?.fecha_hora) desde = f[0].fecha_hora as string;
  }
  const { count } = await supabase.from("sellos_revision").select("id_producto", { count: "exact", head: true }).eq("revisado_por", sesion.nombre).gte("revisado_en", desde);
  return count ?? 0;
}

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
