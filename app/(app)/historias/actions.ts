"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { aprobarHistoria, buscarCompraParaHistoria, type CompraParaValidar } from "@/lib/historias";

// Historias de Instagram (Gonzalo, 28/11): llega la mención, se busca el número
// de compra que se ve en la foto y se toca «Se subió» → 200 puntos y mail.

const SIN_PERMISO = "No tenés habilitado Historias.";

export async function buscarCompra(numero: number): Promise<{ error?: string; compra?: CompraParaValidar }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "historias")) return { error: SIN_PERMISO };
  const n = Math.round(Number(numero));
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
