"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { aprobarHistoria, buscarCompraParaHistoria, numeroPorInstagram, type CompraParaValidar } from "@/lib/historias";

// Historias de Instagram (Gonzalo, 28/11): llega la mención, se busca el número
// de compra que se ve en la foto y se toca «Se subió» → 200 puntos y mail.

const SIN_PERMISO = "No tenés habilitado Historias.";

/** Por número de compra o por el @ de Instagram de la mención (28/11). */
export async function buscarCompra(texto: string): Promise<{ error?: string; compra?: CompraParaValidar }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "historias")) return { error: SIN_PERMISO };
  const q = String(texto ?? "").trim();
  if (/[a-z@._]/i.test(q)) {
    const numero = await numeroPorInstagram(getSupabaseServerClient(), q);
    if (!numero) return { error: `Nadie compartió su historia con el usuario @${q.replace(/^@+/, "")}. Probá con el número de compra de la foto.` };
    const compra = await buscarCompraParaHistoria(getSupabaseServerClient(), numero);
    return compra ? { compra } : { error: "No se encontró esa compra." };
  }
  const n = Math.round(Number(q.replace(/\D/g, "")));
  if (!Number.isFinite(n) || n <= 0) return { error: "Escribí el número de compra que se ve en la historia." };
  const compra = await buscarCompraParaHistoria(getSupabaseServerClient(), n);
  if (!compra) return { error: `No hay una compra pagada con el número ${n}.` };
  return { compra };
}

export async function marcarSubida(idVenta: string, dni?: string): Promise<{ error?: string; puntos?: number; mail?: boolean; nombre?: string }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "historias")) return { error: SIN_PERMISO };
  const r = await aprobarHistoria(getSupabaseServerClient(), idVenta, sesion.nombre ?? null, dni ?? null);
  if (!r.error) revalidatePath("/historias");
  return r;
}
