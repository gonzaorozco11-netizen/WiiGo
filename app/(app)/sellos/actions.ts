"use server";

import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { OCTOGONOS, esSinTacc } from "@/lib/sellos";

// «Guardar y siguiente» de la pantalla Sellos (16/12). Devuelve { error } como dato:
// Next 16 esconde el mensaje de un throw.
export async function guardarSellos(
  idProducto: string,
  sellos: string[],
  octogonos: string[],
  sinSellos: boolean,
  // Vencimientos (16/12): las fechas de la góndola. null = no se tocaron (producto sin stock).
  fechas: { lotes: LoteIn[]; sinFecha: boolean } | null = null,
  // «Tiene otro sello» (16/12): texto libre que le llega a Gonzalo.
  otroSello: string | null = null
): Promise<{ error?: string; ok?: true; revisadoPor?: string }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "sellos")) return { error: "No tenés habilitada la pantalla Sellos." };
  const supabase = getSupabaseServerClient();

  const [{ data: prod }, { data: filtros }] = await Promise.all([
    supabase.from("productos").select("id_producto, id_granel").eq("id_producto", idProducto).maybeSingle(),
    supabase.from("filtros_producto").select("id_filtro, nombre").eq("estado", "ACTIVO"),
  ]);
  if (!prod) return { error: "Ese producto no existe." };
  if (prod.id_granel) return { error: "Lo fraccionamos nosotros: no lleva sellos." };
  const activos = new Map((filtros ?? []).map((f) => [f.id_filtro as string, f.nombre as string]));
  // Solo sellos que existen; a lo fraccionado nuestro nunca le queda Sin TACC.
  const elegidos = sinSellos ? [] : [...new Set(sellos)].filter((id) => activos.has(id) && !(prod.id_granel && esSinTacc(activos.get(id)!)));
  const octo = sinSellos ? [] : [...new Set(octogonos)].filter((o) => (OCTOGONOS as readonly string[]).includes(o));

  const lotes = fechas && !fechas.sinFecha ? limpiarLotes(fechas.lotes) : [];
  if (fechas && !fechas.sinFecha && lotes === null) return { error: "Revisá las fechas: alguna no es válida." };
  if (lotes?.some((l) => l.idVariante) && (await faltaSqlSabor(supabase))) return { error: FALTA_SQL_SABOR };
  const ahora = new Date().toISOString();

  // Primero la revisión: si todavía no se corrió sql/sellos-productos.sql, no se toca nada.
  const { error: errRev } = await supabase.from("sellos_revision").upsert(
    {
      id_producto: idProducto,
      octogonos: octo,
      sin_sellos: sinSellos,
      revisado_por: sesion.nombre,
      revisado_en: ahora,
      ...(fechas ? { fechas_en: ahora, sin_fecha: fechas.sinFecha, stock_al_revisar: (lotes ?? []).reduce((a, l) => a + l.cantidad, 0) } : {}),
      ...(otroSello?.trim() ? { otro_sello: otroSello.trim().slice(0, 80), otro_sello_resuelto: false } : {}),
    },
    { onConflict: "id_producto" }
  );
  if (errRev) {
    if (/sellos_revision|otro_sello/.test(errRev.message)) return { error: "Falta preparar la base: hay que correr sql/sellos-productos.sql en Supabase." };
    return { error: "No se pudo guardar. Probá de nuevo." };
  }

  const ids = [...activos.keys()];
  const { data: tenia } = await supabase.from("producto_filtros").select("id_filtro").eq("id_producto", idProducto).in("id_filtro", ids);
  const ya = new Set((tenia ?? []).map((t) => t.id_filtro as string));
  const sacar = [...ya].filter((id) => !elegidos.includes(id));
  const poner = elegidos.filter((id) => !ya.has(id));
  if (sacar.length) {
    const { error } = await supabase.from("producto_filtros").delete().eq("id_producto", idProducto).in("id_filtro", sacar);
    if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  }
  if (poner.length) {
    const { error } = await supabase.from("producto_filtros").insert(poner.map((id_filtro) => ({ id_producto: idProducto, id_filtro })));
    if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  }
  if (fechas) {
    const err = await reemplazarLotes(supabase, idProducto, lotes ?? [], sesion.nombre, ahora);
    if (err) return { error: err };
  }
  return { ok: true, revisadoPor: sesion.nombre };
}

// idVariante (18/12): de qué sabor es la fecha, en lo que tiene sabores.
type LoteIn = { vence: string; soloMes: boolean; cantidad: number; idVariante?: string | null };

/** Fechas válidas (AAAA-MM-DD, entre 2020 y 2045) y cantidades de 1 a 999; las repetidas (mismo sabor) se suman. */
function limpiarLotes(lotes: LoteIn[]): LoteIn[] | null {
  const por = new Map<string, LoteIn>();
  for (const l of lotes ?? []) {
    const n = Math.round(Number(l.cantidad));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.vence)) || l.vence < "2020-01-01" || l.vence > "2045-12-31" || !Number.isFinite(n) || n < 1 || n > 999) return null;
    const idVariante = l.idVariante ? String(l.idVariante) : null;
    const k = `${l.vence}|${l.soloMes ? 1 : 0}|${idVariante ?? ""}`;
    const ya = por.get(k);
    por.set(k, { vence: l.vence, soloMes: !!l.soloMes, cantidad: (ya?.cantidad ?? 0) + n, idVariante });
  }
  return [...por.values()];
}

async function reemplazarLotes(supabase: ReturnType<typeof getSupabaseServerClient>, idProducto: string, lotes: LoteIn[], quien: string, ahora: string) {
  // Los sabores tienen que ser de este producto.
  const conSabor = lotes.some((l) => l.idVariante);
  if (conSabor) {
    if (await faltaSqlSabor(supabase)) return FALTA_SQL_SABOR;
    const { data: vars } = await supabase.from("variantes_producto").select("id_variante").eq("id_producto", idProducto);
    const suyos = new Set((vars ?? []).map((v) => v.id_variante as string));
    if (lotes.some((l) => l.idVariante && !suyos.has(l.idVariante))) return "Alguno de los sabores no es de este producto. Recargá la pantalla.";
  }
  const { error: e1 } = await supabase.from("vencimientos_lotes").delete().eq("id_producto", idProducto);
  if (e1) return "No se pudieron guardar las fechas. Probá de nuevo.";
  if (!lotes.length) return null;
  const { error: e2 } = await supabase.from("vencimientos_lotes").insert(
    lotes.map((l) => ({
      id_producto: idProducto,
      vence: l.vence,
      solo_mes: l.soloMes,
      cantidad: l.cantidad,
      cargado_por: quien,
      cargado_en: ahora,
      ...(conSabor ? { id_variante: l.idVariante ?? null } : {}),
    }))
  );
  return e2 ? "No se pudieron guardar las fechas. Probá de nuevo." : null;
}

const FALTA_SQL_SABOR = "Falta preparar la base para las fechas por sabor: Gonzalo tiene que correr sql/vencimientos-por-sabor.sql en Supabase.";
/** ¿Todavía no se corrió sql/vencimientos-por-sabor.sql? (se mira antes de borrar nada). */
async function faltaSqlSabor(supabase: ReturnType<typeof getSupabaseServerClient>) {
  const { error } = await supabase.from("vencimientos_lotes").select("id_variante").limit(1);
  return !!error;
}

/** Gonzalo ya decidió qué hacer con un «otro sello» (lo sumó como preferencia o no): sale de la lista. */
export async function resolverOtroSello(idProducto: string): Promise<{ error?: string; ok?: true }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "catalogo-asesor")) return { error: "No tenés habilitado Catálogo asesor." };
  const { error } = await getSupabaseServerClient().from("sellos_revision").update({ otro_sello_resuelto: true }).eq("id_producto", idProducto);
  return error ? { error: "No se pudo guardar. Probá de nuevo." } : { ok: true };
}

/** «Controlar fechas» (16/12): después de una venta, las fechas que quedaron en la góndola. */
export async function guardarControlFechas(idProducto: string, lotes: LoteIn[]): Promise<{ error?: string; ok?: true }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "sellos")) return { error: "No tenés habilitada la pantalla Revisar productos." };
  const limpios = limpiarLotes(lotes);
  if (limpios === null) return { error: "Revisá las cantidades." };
  const supabase = getSupabaseServerClient();
  const ahora = new Date().toISOString();
  const err = await reemplazarLotes(supabase, idProducto, limpios, sesion.nombre, ahora);
  if (err) return { error: err };
  await supabase.from("sellos_revision").update({ fechas_en: ahora, stock_al_revisar: limpios.reduce((a, l) => a + l.cantidad, 0) }).eq("id_producto", idProducto);
  return { ok: true };
}
