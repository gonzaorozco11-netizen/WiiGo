"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionMarca, motivoSinSesionMarca } from "@/lib/marcaSesion";
import { TOPE_MUESTRAS_MES, PARA_MUESTRA } from "@/lib/ofertasMuestras";

// «Dar de muestra para que conozcan tu producto» (Gonzalo, 19/12). La marca elige
// cuántas unidades; salen de su stock como merma MUESTRA (no se cobran ni se
// liquidan) y la tablet del local avisa para abrirlas. Ver lib/ofertasMuestras.ts.
export async function darMuestra(idVariante: string, cantidad: number, para: "DEGUSTACION" | "REGALO"): Promise<{ error: string | null }> {
  try {
    const sesion = await obtenerSesionMarca();
    if (!sesion) return { error: await motivoSinSesionMarca() };
    if (!Number.isInteger(cantidad) || cantidad <= 0) return { error: "Elegí cuántas unidades." };
    const supabase = getSupabaseServerClient();

    // Que sea suyo: el id de marca sale de la sesión, nunca del navegador.
    const { data: v } = await supabase
      .from("variantes_producto")
      .select("id_variante, id_producto, productos!inner(id_marca, nombre)")
      .eq("id_variante", idVariante)
      .maybeSingle();
    const prod = v?.productos as unknown as { id_marca: string; nombre: string } | undefined;
    if (!v || prod?.id_marca !== sesion.idMarca) return { error: "Ese producto no es tuyo." };

    // Tope por mes, contando todas las variantes del producto.
    const { data: varsProd } = await supabase.from("variantes_producto").select("id_variante").eq("id_producto", v.id_producto as string);
    const inicioMes = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 8) + "01T00:00:00-03:00";
    const { data: yaDadas } = await supabase
      .from("mermas")
      .select("cantidad")
      .eq("motivo", "MUESTRA")
      .in("id_variante", (varsProd ?? []).map((x) => x.id_variante as string))
      .gte("fecha", inicioMes);
    const dadas = (yaDadas ?? []).reduce((a, m) => a + Number(m.cantidad ?? 0), 0);
    if (dadas + cantidad > TOPE_MUESTRAS_MES) {
      const quedan = Math.max(0, TOPE_MUESTRAS_MES - dadas);
      return { error: quedan ? `Este mes podés dar ${quedan} más de este producto.` : `Ya diste ${TOPE_MUESTRAS_MES} este mes de este producto. El mes que viene podés de nuevo.` };
    }

    const { data: st } = await supabase.from("stock").select("id_local, cantidad").eq("id_variante", idVariante).gt("cantidad", 0).order("cantidad", { ascending: false });
    const fila = (st ?? [])[0];
    if (!fila || Number(fila.cantidad) < cantidad) return { error: `En el local hay ${fila ? fila.cantidad : 0}.` };

    const usuario = `${sesion.nombreMarca} (${sesion.nombreUsuario})`;
    const detalle = PARA_MUESTRA[para] ?? PARA_MUESTRA.DEGUSTACION;
    const { error: e1 } = await supabase.from("mermas").insert({
      id_variante: idVariante,
      id_local: fila.id_local,
      cantidad,
      motivo: "MUESTRA",
      detalle,
      costo_unitario: null,
      usuario,
    });
    if (e1) return { error: friendlyDbError(e1) };
    const { error: e2 } = await supabase
      .from("stock")
      .update({ cantidad: Number(fila.cantidad) - cantidad, fecha_actualizacion: new Date().toISOString() })
      .eq("id_variante", idVariante)
      .eq("id_local", fila.id_local as string);
    if (e2) return { error: friendlyDbError(e2) };
    await supabase.from("movimientos_stock").insert({
      id_variante: idVariante,
      id_local: fila.id_local,
      tipo: "MERMA",
      cantidad: -cantidad,
      motivo: `MUESTRA — ${detalle}`,
      usuario,
    });

    revalidatePath("/portal");
    revalidatePath("/stock");
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo mandar la muestra." };
  }
}
