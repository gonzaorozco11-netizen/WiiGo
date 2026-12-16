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
  sinSellos: boolean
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

  // Primero la revisión: si todavía no se corrió sql/sellos-productos.sql, no se toca nada.
  const { error: errRev } = await supabase.from("sellos_revision").upsert(
    { id_producto: idProducto, octogonos: octo, sin_sellos: sinSellos, revisado_por: sesion.nombre, revisado_en: new Date().toISOString() },
    { onConflict: "id_producto" }
  );
  if (errRev) {
    if (/sellos_revision/.test(errRev.message)) return { error: "Falta preparar la base: hay que correr sql/sellos-productos.sql en Supabase." };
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
  return { ok: true, revisadoPor: sesion.nombre };
}
