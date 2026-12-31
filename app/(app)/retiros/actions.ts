"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { localDeSesion } from "@/lib/fraccionado";
import { calcularCostoMerma } from "@/lib/costoMerma";
import { fechaHoraArgentina } from "@/lib/horarios";
import { cancelarRetiroDe, crearRetiro, moverStockRetiro, type ItemRetiro, type PedidoRetiro } from "@/lib/retiros";

// Retiros sin cobrar en la tablet (31/12): apartar (baja el stock), entregar con firma, o
// volver a la góndola si no vino (suma el stock). Cada paso primero «toma» el retiro
// cambiándole el estado: si dos tablets tocan a la vez, la segunda no hace nada.

type R = Promise<{ error: string | null }>;
const firmaValida = (f: unknown): f is string => typeof f === "string" && f.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f);
const YA = "Este retiro cambió recién. Volvé a la lista y mirá cómo quedó.";

async function equipo() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "retiros") || puedeVerPantalla(sesion, "pos") || puedeVerPantalla(sesion, "compras-recepcion"))) return null;
  const supabase = getSupabaseServerClient();
  const idLocal = await localDeSesion(supabase, sesion.idUsuario);
  return idLocal ? { sesion, supabase, idLocal } : null;
}

function refrescar() {
  for (const r of ["/retiros", "/stock", "/portal", "/"]) revalidatePath(r);
}

type Guardado = { nombre: string; instagram: string | null; hasta: string; estado: string; cancelado_en: string | null; items: ItemRetiro[] };

async function leer(supabase: ReturnType<typeof getSupabaseServerClient>, id: string, idLocal: string) {
  const { data } = await supabase
    .from("retiros_sin_cobrar")
    .select("nombre, instagram, hasta, estado, cancelado_en, items")
    .eq("id_retiro", id)
    .eq("id_local", idLocal)
    .maybeSingle();
  return data as Guardado | null;
}

const vencido = (r: Guardado) => r.hasta < fechaHoraArgentina().fecha;

/** Los sacó de la góndola. `cuantos` dice cuántos encontró de cada uno (puede haber menos). */
export async function apartarRetiro(id: string, cuantos: Record<string, number>): R {
  const e = await equipo();
  if (!e) return { error: "No tenés habilitado esto." };
  const { sesion, supabase, idLocal } = e;
  const r = await leer(supabase, String(id), idLocal);
  if (!r || r.estado !== "HABILITADO") return { error: YA };
  if (vencido(r)) return { error: "Ya se pasó la fecha: que la marca lo habilite de nuevo." };
  const items: ItemRetiro[] = [];
  for (const i of r.items) {
    const n = Number(cuantos?.[i.idVariante]);
    if (!Number.isInteger(n) || n < 0 || n > i.cantidad) return { error: `Revisá cuántos hay de ${i.nombre}.` };
    items.push({ ...i, apartado: n });
  }
  if (!items.some((i) => i.apartado)) return { error: "No apartaste ninguno." };

  const { data, error } = await supabase
    .from("retiros_sin_cobrar")
    .update({ estado: "APARTADO", items, apartado_en: new Date().toISOString(), apartado_por: sesion.nombre })
    .eq("id_retiro", id)
    .eq("estado", "HABILITADO")
    .select("id_retiro");
  if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  if (!data?.length) return { error: YA };
  return mover(items, -1, `Apartado para ${r.nombre} (retiro sin cobrar)`, String(id), e);
}

/** No vino (o la marca lo canceló): vuelven a la góndola y se suman al stock. */
export async function devolverRetiro(id: string): R {
  const e = await equipo();
  if (!e) return { error: "No tenés habilitado esto." };
  const { sesion, supabase, idLocal } = e;
  const r = await leer(supabase, String(id), idLocal);
  if (!r || r.estado !== "APARTADO") return { error: YA };
  const { data, error } = await supabase
    .from("retiros_sin_cobrar")
    .update({ estado: "DEVUELTO", cerrado_en: new Date().toISOString(), cerrado_por: sesion.nombre })
    .eq("id_retiro", id)
    .eq("estado", "APARTADO")
    .select("id_retiro");
  if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  if (!data?.length) return { error: YA };
  return mover(r.items, 1, `Volvió a la góndola: ${r.nombre} no lo retiró`, String(id), e);
}

async function mover(items: ItemRetiro[], signo: 1 | -1, motivo: string, id: string, e: NonNullable<Awaited<ReturnType<typeof equipo>>>): R {
  const fallaron: string[] = [];
  for (const i of items) {
    if (!i.apartado) continue;
    const err = await moverStockRetiro(e.supabase, { idVariante: i.idVariante, idLocal: e.idLocal, delta: signo * i.apartado, motivo, idRetiro: id, quien: e.sesion.nombre }).catch((x) => String(x?.message ?? x));
    if (err) fallaron.push(`${i.nombre}: ${err}`);
  }
  return cerrar(fallaron, id, e);
}

async function cerrar(fallaron: string[], id: string, e: NonNullable<Awaited<ReturnType<typeof equipo>>>): R {
  if (fallaron.length) await e.supabase.from("retiros_sin_cobrar").update({ error: fallaron.join(" · ").slice(0, 1000) }).eq("id_retiro", id);
  refrescar();
  return { error: fallaron.length ? `Quedó guardado, pero falta corregir a mano: ${fallaron.join(" · ")}. No lo repitas: avisale a Gonzalo.` : null };
}

/** Vino, firmó y se lo llevó. El stock ya había bajado al apartar: acá queda como merma. */
export async function entregarRetiro(id: string, firma: string | null): R {
  const e = await equipo();
  if (!e) return { error: "No tenés habilitado esto." };
  if (!firmaValida(firma)) return { error: "Falta la firma." };
  const { sesion, supabase, idLocal } = e;
  const r = await leer(supabase, String(id), idLocal);
  if (!r || r.estado !== "APARTADO") return { error: YA };
  if (r.cancelado_en) return { error: "La marca lo canceló: no lo entregues, volvelo a la góndola." };
  if (vencido(r)) return { error: "Ya se pasó la fecha: que la marca lo habilite de nuevo." };
  const { data, error } = await supabase
    .from("retiros_sin_cobrar")
    .update({ estado: "ENTREGADO", firma, cerrado_en: new Date().toISOString(), cerrado_por: sesion.nombre })
    .eq("id_retiro", id)
    .eq("estado", "APARTADO")
    .is("cancelado_en", null)
    .select("id_retiro");
  if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  if (!data?.length) return { error: YA };

  // La merma: a un proveedor por liquidación (Alifrut) hay que pagársela igual; la de una
  // marca es de la marca. Motivo OTRO y no MUESTRA, que le haría abrirlos a la tablet.
  const fallaron: string[] = [];
  let costo = 0;
  for (const i of r.items) {
    if (!i.apartado) continue;
    const c = await calcularCostoMerma(i.idVariante, i.apartado).catch(() => null);
    if (c && c.duenio !== "CONSIGNACION") costo += c.costo;
    const { error: e1 } = await supabase.from("mermas").insert({
      id_variante: i.idVariante,
      id_local: idLocal,
      cantidad: i.apartado,
      motivo: "OTRO",
      detalle: `Retiro sin cobrar: ${r.nombre}${r.instagram ? ` (${r.instagram})` : ""}`,
      costo_unitario: c ? Math.round((c.costo / i.apartado) * 100) / 100 : null,
      usuario: sesion.nombre,
    });
    if (e1) fallaron.push(`${i.nombre}: no quedó anotado como merma`);
  }
  if (costo) await supabase.from("retiros_sin_cobrar").update({ costo }).eq("id_retiro", id);
  return cerrar(fallaron, String(id), e);
}

// ---------------------------------------------------------------- Gonzalo: los propios

const soloDuenio = async () => {
  const sesion = await obtenerSesionConPantallas();
  return sesion?.rol === "admin" ? sesion : null;
};

/** Lo de WiiGo lo habilita Gonzalo. Lo de una marca, solo la marca desde su portal. */
export async function habilitarRetiroPropio(idMarca: string, p: PedidoRetiro): R {
  const sesion = await soloDuenio();
  if (!sesion) return { error: "Esto lo habilita Gonzalo." };
  const supabase = getSupabaseServerClient();
  const { data: m } = await supabase.from("marcas").select("tipo_comercializacion").eq("id_marca", String(idMarca)).maybeSingle();
  if (m?.tipo_comercializacion !== "PROPIA") return { error: "Lo de una marca lo habilita la marca, desde su portal." };
  const r = await crearRetiro(supabase, String(idMarca), sesion.nombre, p);
  if (!r.error) refrescar();
  return r;
}

export async function cancelarRetiroPropio(idMarca: string, id: string): R {
  if (!(await soloDuenio())) return { error: "Esto lo cancela Gonzalo." };
  const r = await cancelarRetiroDe(getSupabaseServerClient(), String(idMarca), String(id));
  if (!r.error) refrescar();
  return r;
}

/** La firma pesa: se trae solo cuando Gonzalo la quiere ver. */
export async function firmaDeRetiro(id: string): Promise<{ firma: string | null }> {
  if (!(await soloDuenio())) return { firma: null };
  const { data } = await getSupabaseServerClient().from("retiros_sin_cobrar").select("firma").eq("id_retiro", String(id)).maybeSingle();
  return { firma: (data?.firma as string | null) ?? null };
}
