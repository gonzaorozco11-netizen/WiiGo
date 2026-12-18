"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { estadoVencimientos, diasHasta, textoFecha } from "@/lib/vencimientos";
import { registrarMerma } from "@/app/(app)/stock/actions";

// Dar de baja lo vencido (Gonzalo, 18/12: «eso hay que darlo de baja así luego la
// marca se lo lleva pero que no figure el stock»). Un botón en «Por vencer»:
// - descuenta del stock como merma por VENCIMIENTO (mismo camino que /stock);
// - saca esas unidades de las fechas cargadas, para que no siga figurando vencido;
// - si es de una marca, queda en «Para devolverle a la marca» (Compras → Recepción)
//   hasta que se le entrega (ver mermasVencidasADevolver en reposicion/actions.ts).
export async function darDeBajaVencido(idProducto: string): Promise<{ error: string | null; unidades?: number }> {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "vencimientos")) return { error: "No tenés permiso para esto." };
  const supabase = getSupabaseServerClient();

  const venc = await estadoVencimientos(supabase);
  const p = venc?.find((x) => x.id === idProducto);
  if (!p) return { error: "No encontré el producto." };
  const vencidos = p.lotes.filter((l) => diasHasta(l.vence) < 0);
  if (!vencidos.length) return { error: "Este producto ya no tiene nada vencido." };

  // Variante de cada fecha: la del sabor, o la única del producto.
  const { data: vars } = await supabase.from("variantes_producto").select("id_variante").eq("id_producto", idProducto).eq("estado", "ACTIVO");
  const unica = vars?.length === 1 ? (vars[0].id_variante as string) : null;

  let total = 0;
  for (const l of vencidos) {
    const idVariante = l.idVariante ?? unica;
    if (!idVariante) return { error: "Este producto tiene sabores y la fecha no dice de cuál: dalo de baja desde Stock." };

    // De qué local sale (hoy hay uno solo, pero por las dudas el que tenga stock).
    const { data: st } = await supabase.from("stock").select("id_local, cantidad").eq("id_variante", idVariante).gt("cantidad", 0);
    let falta = l.cantidad;
    for (const s of st ?? []) {
      if (falta <= 0) break;
      const n = Math.min(falta, Number(s.cantidad));
      const r = await registrarMerma(idVariante, s.id_local as string, n, "VENCIMIENTO", `Venció ${textoFecha(l)} — para que la marca lo retire`);
      if (r.error) return { error: r.error };
      falta -= n;
      total += n;
    }
    const dadas = l.cantidad - falta;
    if (dadas <= 0 || p.fraccionado) continue;

    // Sacarlas de las fechas cargadas: si no, la cuenta «lo viejo sigue ahí» lo vuelve a mostrar.
    let q = supabase.from("vencimientos_lotes").select("id_lote, cantidad").eq("id_producto", idProducto).eq("vence", l.vence).order("id_lote");
    if (l.idVariante) q = q.eq("id_variante", l.idVariante);
    const { data: lotes } = await q;
    let resta = dadas;
    for (const lt of lotes ?? []) {
      if (resta <= 0) break;
      const c = Number(lt.cantidad);
      if (c <= resta) await supabase.from("vencimientos_lotes").delete().eq("id_lote", lt.id_lote);
      else await supabase.from("vencimientos_lotes").update({ cantidad: c - resta }).eq("id_lote", lt.id_lote);
      resta -= Math.min(c, resta);
    }
  }

  revalidatePath("/vencimientos");
  revalidatePath("/stock");
  revalidatePath("/compras/recepcion");
  return { error: null, unidades: total };
}
