"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { localDeSesion } from "@/lib/fraccionado";
import { textoFecha } from "@/lib/vencimientos";
import { FALTA_SQL_CAMBIOS, lotesNuevos, productosParaCambiar, sacarDeLotes, type FechaNueva, type ItemCambio, type LoteGuardado, type LoteNuevo } from "@/lib/cambiosMarca";

export type PedidoCambio = {
  /** Lo arma la tablet: si toca dos veces, la segunda no hace nada. */
  id: string;
  idMarca: string;
  vino: string;
  firmaMarca: string | null;
  firmaLocal: string | null;
  items: { clave: string; lleva: number; deja: FechaNueva[] }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const firmaValida = (f: unknown): f is string => typeof f === "string" && f.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f);

/** Se revisa todo antes de tocar nada; recién ahí se guarda el cambio firmado y se aplica. */
export async function registrarCambio(p: PedidoCambio): Promise<{ error?: string; ok?: true }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "vencimientos") || puedeVerPantalla(sesion, "compras-recepcion"))) return { error: "No tenés habilitado registrar cambios." };
  if (!UUID.test(String(p.id))) return { error: "Recargá la pantalla y probá de nuevo." };
  const vino = String(p.vino ?? "").trim().slice(0, 80);
  if (vino.length < 3) return { error: "Escribí el nombre de quien vino." };
  if (!firmaValida(p.firmaMarca) || !firmaValida(p.firmaLocal)) return { error: "Faltan las dos firmas." };
  if (!p.items?.length) return { error: "No elegiste ningún producto." };

  const supabase = getSupabaseServerClient();
  const idLocal = await localDeSesion(supabase, sesion.idUsuario);
  if (!idLocal) return { error: "Tu usuario no tiene un local asignado." };
  const marca = (await productosParaCambiar(supabase, idLocal))?.find((m) => m.idMarca === p.idMarca);
  if (!marca) return { error: "No encontré productos de esa marca." };

  const cambios: { item: ItemCambio; lleva: number; deja: LoteNuevo[] }[] = [];
  for (const x of p.items) {
    const item = marca.items.find((i) => i.clave === x.clave);
    if (!item) return { error: "Uno de los productos cambió mientras cargabas. Volvé a empezar." };
    if (cambios.some((c) => c.item.clave === item.clave)) return { error: "Hay un producto repetido. Volvé a empezar." };
    const lleva = Math.round(Number(x.lleva));
    if (!(lleva >= 1)) return { error: `¿Cuántos se lleva de ${item.nombre}?` };
    if (lleva > item.hay) return { error: `De ${item.nombre} hay ${item.hay}: no se puede llevar ${lleva}.` };
    if (item.apartado && lleva !== item.hay) return { error: `${item.nombre} está apartado: se lleva los ${item.hay}.` };
    const deja = lotesNuevos(x.deja ?? []);
    if (typeof deja === "string") return { error: `${item.nombre}: ${deja}` };
    cambios.push({ item, lleva, deja });
  }

  const { error: e0 } = await supabase.from("cambios_marca").insert({
    id_cambio: p.id,
    id_marca: p.idMarca,
    id_local: idLocal,
    usuario: sesion.nombre,
    vino_nombre: vino,
    vino_firma: p.firmaMarca,
    local_firma: p.firmaLocal,
    items: cambios.map((c) => ({ nombre: c.item.nombre, idVariante: c.item.idVariante, lleva: c.lleva, vencia: c.item.vence, deja: c.deja })),
  });
  if (e0) {
    if (e0.code === "23505") return { ok: true };
    return { error: /cambios_marca/.test(e0.message) ? FALTA_SQL_CAMBIOS : "No se pudo guardar. Probá de nuevo." };
  }

  const fallaron: string[] = [];
  for (const c of cambios) {
    const err = await aplicar(supabase, c, { idLocal, idCambio: p.id, quien: sesion.nombre, marca: marca.nombre }).catch((e) => String(e?.message ?? e));
    if (err) fallaron.push(`${c.item.nombre}: ${err}`);
  }
  for (const r of ["/vencimientos", "/stock", "/compras/recepcion", "/"]) revalidatePath(r);
  if (fallaron.length) {
    await supabase.from("cambios_marca").update({ error: fallaron.join(" · ").slice(0, 1000) }).eq("id_cambio", p.id);
    return { error: `El cambio quedó firmado, pero falta corregir a mano: ${fallaron.join(" · ")}. No lo cargues de nuevo: avisale a Gonzalo.` };
  }
  return { ok: true };
}

/** Un producto: primero el stock con su movimiento, después las fechas. Devuelve qué falló, o null. */
async function aplicar(
  supabase: SupabaseClient,
  c: { item: ItemCambio; lleva: number; deja: LoteNuevo[] },
  d: { idLocal: string; idCambio: string; quien: string; marca: string }
): Promise<string | null> {
  const { item, lleva, deja } = c;
  const nuevos = deja.reduce((a, l) => a + l.cantidad, 0);
  const ahora = new Date().toISOString();

  if (item.apartado) {
    // Ya no está en el stock: se marca entregado. Si otra persona lo entregó recién, no se repite.
    const { data, error } = await supabase
      .from("mermas")
      .update({ devuelto_a_marca_el: ahora, devuelto_a_marca_por: d.quien })
      .eq("id_merma", item.clave.slice(2))
      .is("devuelto_a_marca_el", null)
      .select("id_merma");
    if (error || !data?.length) return "ya figuraba entregado";
  }

  const sale = item.apartado ? 0 : lleva;
  if (sale || nuevos) {
    // Se cambia solo si nadie lo tocó en el medio (una venta del tótem): si no, se vuelve a leer.
    let listo = false;
    for (let i = 0; i < 4 && !listo; i++) {
      const { data: st } = await supabase.from("stock").select("cantidad").eq("id_variante", item.idVariante).eq("id_local", d.idLocal).maybeSingle();
      const hay = Number(st?.cantidad ?? 0);
      if (hay < sale) return `quedan ${hay} en el stock y se llevó ${lleva}`;
      const fila = { cantidad: hay - sale + nuevos, fecha_actualizacion: ahora };
      const { data, error } = st
        ? await supabase.from("stock").update(fila).eq("id_variante", item.idVariante).eq("id_local", d.idLocal).eq("cantidad", hay).select("id_stock")
        : await supabase.from("stock").insert({ id_variante: item.idVariante, id_local: d.idLocal, ...fila }).select("id_stock");
      if (error) return "no se pudo cambiar el stock";
      listo = !!data?.length;
    }
    if (!listo) return "no se pudo cambiar el stock";
    const base = { id_variante: item.idVariante, id_local: d.idLocal, tipo: "AJUSTE", id_referencia: d.idCambio, fecha: ahora, usuario: d.quien };
    const movs = [
      ...(sale ? [{ ...base, cantidad: -sale, motivo: `Cambio por la marca: ${d.marca} se llevó ${sale}${item.vence ? ` (${item.vence})` : ""}` }] : []),
      ...(nuevos ? [{ ...base, cantidad: nuevos, motivo: `Cambio por la marca: ${d.marca} dejó ${deja.map((l) => `${l.cantidad} que ${l.cantidad === 1 ? "vence" : "vencen"} ${textoFecha(l)}`).join(", ")}` }] : []),
    ];
    const { error } = await supabase.from("movimientos_stock").insert(movs);
    if (error) return "el stock cambió, pero no quedó anotado en el historial";
  }

  // Las fechas. En lo que tiene sabores, cada una es de su sabor; si no, van sin sabor (como en Revisar productos).
  const { data: vars } = await supabase.from("variantes_producto").select("id_variante").eq("id_producto", item.idProducto).eq("estado", "ACTIVO");
  const conSabor = (vars ?? []).length > 1;
  if (sale) {
    let q = supabase.from("vencimientos_lotes").select("id_lote, vence, cantidad").eq("id_producto", item.idProducto);
    if (conSabor) q = q.eq("id_variante", item.idVariante);
    const { data: lotes, error } = await q;
    if (error) return "el stock está bien, falta corregir las fechas";
    const { borrar, achicar } = sacarDeLotes((lotes ?? []) as LoteGuardado[], sale);
    if (borrar.length && (await supabase.from("vencimientos_lotes").delete().in("id_lote", borrar)).error) return "el stock está bien, falta corregir las fechas";
    if (achicar && (await supabase.from("vencimientos_lotes").update({ cantidad: achicar.cantidad }).eq("id_lote", achicar.id_lote)).error) return "el stock está bien, falta corregir las fechas";
  }
  if (deja.length) {
    const { error } = await supabase.from("vencimientos_lotes").insert(
      deja.map((l) => ({
        id_producto: item.idProducto,
        vence: l.vence,
        solo_mes: l.soloMes,
        cantidad: l.cantidad,
        cargado_por: d.quien,
        cargado_en: ahora,
        ...(conSabor ? { id_variante: item.idVariante } : {}),
      }))
    );
    if (error) return "el stock está bien, falta cargar las fechas nuevas";
  }
  return null;
}
