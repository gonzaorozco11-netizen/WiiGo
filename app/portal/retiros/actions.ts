"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionMarca, motivoSinSesionMarca } from "@/lib/marcaSesion";
import { cancelarRetiroDe, crearRetiro, type PedidoRetiro } from "@/lib/retiros";

// Lo que la marca hace con sus retiros sin cobrar (31/12). El id de marca sale
// siempre de la sesión, nunca del navegador. Ver lib/retiros.ts.

type R = Promise<{ error: string | null }>;

function refrescar() {
  for (const r of ["/portal", "/retiros", "/"]) revalidatePath(r);
}

export async function habilitarRetiro(p: PedidoRetiro): R {
  const sesion = await obtenerSesionMarca();
  if (!sesion) return { error: await motivoSinSesionMarca() };
  const r = await crearRetiro(getSupabaseServerClient(), sesion.idMarca, `${sesion.nombreMarca} (${sesion.nombreUsuario})`, p);
  if (!r.error) refrescar();
  return r;
}

export async function cancelarRetiro(id: string): R {
  const sesion = await obtenerSesionMarca();
  if (!sesion) return { error: await motivoSinSesionMarca() };
  const r = await cancelarRetiroDe(getSupabaseServerClient(), sesion.idMarca, String(id));
  if (!r.error) refrescar();
  return r;
}

export async function marcarPublico(id: string, publico: boolean): R {
  const sesion = await obtenerSesionMarca();
  if (!sesion) return { error: await motivoSinSesionMarca() };
  const { data, error } = await getSupabaseServerClient()
    .from("retiros_sin_cobrar")
    .update({ publico_en: publico ? new Date().toISOString() : null })
    .eq("id_retiro", String(id))
    .eq("id_marca", sesion.idMarca)
    .eq("estado", "ENTREGADO")
    .select("id_retiro");
  if (error || !data?.length) return { error: "No se pudo guardar. Probá de nuevo." };
  refrescar();
  return { error: null };
}
