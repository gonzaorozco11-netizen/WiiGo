import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";

// Retiros sin cobrar (Gonzalo, 31/12; maqueta «Retiros sin cobrar»): la marca habilita a una
// persona (una influencer) a llevarse productos sin pagar.
//
//   HABILITADO → la marca lo cargó. El stock todavía no cambia.
//   APARTADO   → el operativo los sacó de la góndola: ACÁ baja el stock.
//   ENTREGADO  → la persona vino y firmó. Queda como merma (no es una venta).
//   DEVUELTO   → no vino: volvieron a la góndola y se sumaron al stock.
//   CANCELADO  → la marca se arrepintió antes de que los apartaran.
//
// Si la marca cancela cuando ya estaban apartados, sigue en APARTADO con `cancelado_en`
// hasta que el operativo los devuelve: el stock tiene que decir lo que hay en la góndola.
// Los de WiiGo Dietética los habilita Gonzalo desde /retiros y los paga WiiGo.

export const FALTA_SQL_RETIROS = "Falta preparar la base: Gonzalo tiene que correr sql/retiros-sin-cobrar.sql en Supabase.";
export const PLAZOS_RETIRO = [
  { dias: 0, texto: "Hoy" },
  { dias: 1, texto: "Mañana" },
  { dias: 7, texto: "7 días" },
  { dias: 15, texto: "15 días" },
] as const;

export type EstadoRetiro = "HABILITADO" | "APARTADO" | "ENTREGADO" | "DEVUELTO" | "CANCELADO";
export type ItemRetiro = { idVariante: string; nombre: string; cantidad: number; apartado?: number; foto?: string | null };
export type Retiro = {
  id: string;
  idMarca: string;
  marca: string;
  nombre: string;
  instagram: string | null;
  hasta: string;
  items: ItemRetiro[];
  estado: EstadoRetiro;
  habilitadoEn: string;
  habilitadoPor: string | null;
  cerradoEn: string | null;
  cerradoPor: string | null;
  publico: boolean;
  /** Pasó la fecha sin que viniera. */
  vencido: boolean;
  /** La marca lo canceló (si está apartado, falta devolverlo). */
  cancelado: boolean;
  costo: number | null;
  error: string | null;
};
export type PedidoRetiro = { nombre: string; instagram: string; dias: number; items: { idVariante: string; cantidad: number }[] };

const hoy = () => fechaHoraArgentina().fecha;
export const unidades = (items: ItemRetiro[]) => items.reduce((a, i) => a + (i.apartado ?? i.cantidad), 0);
/** Los que de verdad se llevan: si uno no alcanzó y quedó en 0, no se nombra. */
export const textoItems = (items: ItemRetiro[]) =>
  items
    .map((i) => ({ n: i.apartado ?? i.cantidad, nombre: i.nombre }))
    .filter((i) => i.n > 0)
    .map((i) => `${i.n} × ${i.nombre}`)
    .join(", ");
export const fechaCorta = (iso: string) => iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/");

/** «https://instagram.com/cami/», «@cami» o «cami» → «@cami». Undefined si no es un usuario posible. */
export function limpiarInstagram(texto: string): string | null | undefined {
  const t = texto.trim();
  if (!t) return null;
  const u = t
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?].*$/, "");
  return /^[a-z0-9._]{1,30}$/i.test(u) ? `@${u.toLowerCase()}` : undefined;
}

const COLUMNAS =
  "id_retiro, id_marca, nombre, instagram, hasta, items, estado, habilitado_en, habilitado_por, cancelado_en, cerrado_en, cerrado_por, publico_en, costo, error, marcas(nombre)";

/** Sin las firmas, que son imágenes. `null` si falta correr el SQL. */
export async function leerRetiros(
  supabase: SupabaseClient,
  f: { idMarca?: string; idLocal?: string; abiertos?: boolean; tope?: number }
): Promise<Retiro[] | null> {
  let q = supabase.from("retiros_sin_cobrar").select(COLUMNAS).order("habilitado_en", { ascending: false }).limit(f.tope ?? 60);
  if (f.idMarca) q = q.eq("id_marca", f.idMarca);
  if (f.idLocal) q = q.eq("id_local", f.idLocal);
  if (f.abiertos) q = q.in("estado", ["HABILITADO", "APARTADO"]);
  const { data, error } = await q;
  if (error) return null;
  const dia = hoy();
  return (data ?? []).map((r) => ({
    id: r.id_retiro as string,
    idMarca: r.id_marca as string,
    marca: (r.marcas as unknown as { nombre: string } | null)?.nombre ?? "",
    nombre: r.nombre as string,
    instagram: (r.instagram as string | null) ?? null,
    hasta: r.hasta as string,
    items: (r.items as ItemRetiro[] | null) ?? [],
    estado: r.estado as EstadoRetiro,
    habilitadoEn: r.habilitado_en as string,
    habilitadoPor: (r.habilitado_por as string | null) ?? null,
    cerradoEn: (r.cerrado_en as string | null) ?? null,
    cerradoPor: (r.cerrado_por as string | null) ?? null,
    publico: !!r.publico_en,
    vencido: (r.hasta as string) < dia,
    cancelado: !!r.cancelado_en,
    costo: r.costo == null ? null : Number(r.costo),
    error: (r.error as string | null) ?? null,
  }));
}

/** Lo que la tablet tiene que hacer: apartar, entregar o devolver. Lo vencido sin apartar ya no cuenta. */
export function paraLaTablet(retiros: Retiro[]): Retiro[] {
  const orden = (r: Retiro) => (r.estado === "APARTADO" && (r.vencido || r.cancelado) ? 0 : r.estado === "HABILITADO" ? 1 : 2);
  return retiros.filter((r) => r.estado === "APARTADO" || (r.estado === "HABILITADO" && !r.vencido)).sort((a, b) => orden(a) - orden(b) || a.hasta.localeCompare(b.hasta));
}

/** Las fotos se buscan al mostrarlas, para no guardar direcciones viejas. */
export async function conFotos(supabase: SupabaseClient, retiros: Retiro[]): Promise<Retiro[]> {
  const ids = [...new Set(retiros.flatMap((r) => r.items.map((i) => i.idVariante)))];
  if (!ids.length) return retiros;
  const { data } = await supabase.from("variantes_producto").select("id_variante, productos(imagen)").in("id_variante", ids);
  const foto = new Map((data ?? []).map((v) => [v.id_variante as string, (v.productos as unknown as { imagen: string | null } | null)?.imagen ?? null]));
  return retiros.map((r) => ({ ...r, items: r.items.map((i) => ({ ...i, foto: foto.get(i.idVariante) ?? null })) }));
}

/** Lo ya prometido a otras personas que todavía no se apartó: sigue en el stock, pero no se puede dar dos veces. */
async function prometido(supabase: SupabaseClient, idMarca: string, idLocal: string): Promise<Map<string, number>> {
  const abiertos = (await leerRetiros(supabase, { idMarca, idLocal, abiertos: true, tope: 300 })) ?? [];
  const m = new Map<string, number>();
  for (const r of abiertos) if (r.estado === "HABILITADO" && !r.vencido) for (const i of r.items) m.set(i.idVariante, (m.get(i.idVariante) ?? 0) + i.cantidad);
  return m;
}

/** Habilitar a una persona. `idMarca` sale siempre de la sesión (o de la marca propia que eligió el Dueño). */
export async function crearRetiro(supabase: SupabaseClient, idMarca: string, quien: string, p: PedidoRetiro): Promise<{ error: string | null }> {
  const nombre = String(p.nombre ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (nombre.length < 3) return { error: "Escribí el nombre de quien va a retirar." };
  const instagram = limpiarInstagram(String(p.instagram ?? ""));
  if (instagram === undefined) return { error: "Revisá el Instagram: es el usuario, por ejemplo @camila." };
  if (!PLAZOS_RETIRO.some((x) => x.dias === p.dias)) return { error: "Elegí hasta cuándo puede venir." };

  const pedidos = new Map<string, number>();
  for (const i of Array.isArray(p.items) ? p.items.slice(0, 60) : []) {
    const n = Number(i.cantidad);
    if (!Number.isInteger(n) || n < 1 || n > 99) return { error: "Revisá las cantidades." };
    pedidos.set(String(i.idVariante), (pedidos.get(String(i.idVariante)) ?? 0) + n);
  }
  if (!pedidos.size) return { error: "Elegí al menos un producto." };

  const ids = [...pedidos.keys()];
  const [{ data: vars, error: e1 }, { data: st }] = await Promise.all([
    supabase.from("variantes_producto").select("id_variante, nombre, productos!inner(nombre, id_marca, estado)").in("id_variante", ids),
    supabase.from("stock").select("id_variante, id_local, cantidad").in("id_variante", ids),
  ]);
  if (e1) return { error: "No se pudieron leer los productos. Probá de nuevo." };
  type P = { nombre: string; id_marca: string; estado: string };
  const nombres = new Map<string, string>();
  for (const v of vars ?? []) {
    const pr = v.productos as unknown as P;
    if (pr.id_marca !== idMarca || pr.estado !== "ACTIVO") return { error: "Uno de los productos no es tuyo o ya no está a la venta." };
    nombres.set(v.id_variante as string, v.nombre && v.nombre !== "Único" ? `${pr.nombre} — ${v.nombre}` : pr.nombre);
  }
  if (nombres.size !== ids.length) return { error: "No encontré uno de los productos. Recargá la pantalla." };

  // El local que tiene todo. Con uno solo, es ese.
  const locales = [...new Set((st ?? []).map((s) => s.id_local as string))];
  let falta = "No hay unidades en el local.";
  for (const idLocal of locales) {
    const dado = await prometido(supabase, idMarca, idLocal);
    const corto = ids.find((id) => {
      const hay = Number((st ?? []).find((s) => s.id_variante === id && s.id_local === idLocal)?.cantidad ?? 0);
      const libre = Math.max(0, hay - (dado.get(id) ?? 0));
      if (libre >= pedidos.get(id)!) return false;
      falta = `De ${nombres.get(id)} ${libre === 1 ? "queda 1" : `quedan ${libre}`} para dar.`;
      return true;
    });
    if (corto) continue;
    const { error } = await supabase.from("retiros_sin_cobrar").insert({
      id_marca: idMarca,
      id_local: idLocal,
      nombre,
      instagram,
      hasta: new Date(new Date(`${hoy()}T12:00:00Z`).getTime() + p.dias * 86400000).toISOString().slice(0, 10),
      items: ids.map((id) => ({ idVariante: id, nombre: nombres.get(id)!, cantidad: pedidos.get(id)! })),
      habilitado_por: quien,
    });
    if (error) return { error: /retiros_sin_cobrar/.test(error.message) ? FALTA_SQL_RETIROS : "No se pudo guardar. Probá de nuevo." };
    return { error: null };
  }
  return { error: falta };
}

/** La marca se arrepiente. Si ya estaba apartado, el operativo todavía tiene que devolverlo. */
export async function cancelarRetiroDe(supabase: SupabaseClient, idMarca: string, id: string): Promise<{ error: string | null }> {
  const ahora = new Date().toISOString();
  const { data, error } = await supabase
    .from("retiros_sin_cobrar")
    .update({ estado: "CANCELADO", cancelado_en: ahora })
    .eq("id_retiro", id)
    .eq("id_marca", idMarca)
    .eq("estado", "HABILITADO")
    .select("id_retiro");
  if (error) return { error: "No se pudo cancelar. Probá de nuevo." };
  if (data?.length) return { error: null };
  const { data: d2 } = await supabase
    .from("retiros_sin_cobrar")
    .update({ cancelado_en: ahora })
    .eq("id_retiro", id)
    .eq("id_marca", idMarca)
    .eq("estado", "APARTADO")
    .select("id_retiro");
  return { error: d2?.length ? null : "Ya no se puede cancelar: el retiro ya se cerró." };
}

/**
 * Mueve el stock de un producto y lo anota. Se cambia solo si nadie lo tocó en el medio (una
 * venta del tótem). Si hay que sacar más de lo que dice el sistema, manda lo que está en la mano,
 * como en una venta (lib/stockVenta.ts): queda en 0 con un ajuste para revisar.
 */
export async function moverStockRetiro(
  supabase: SupabaseClient,
  d: { idVariante: string; idLocal: string; delta: number; motivo: string; idRetiro: string; quien: string }
): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    const ahora = new Date().toISOString();
    const { data: st, error: e0 } = await supabase.from("stock").select("cantidad").eq("id_variante", d.idVariante).eq("id_local", d.idLocal).maybeSingle();
    if (e0) return "no se pudo leer el stock";
    const hay = Number(st?.cantidad ?? 0);
    const queda = Math.max(0, hay + d.delta);
    const fila = { cantidad: queda, fecha_actualizacion: ahora };
    const { data, error } = st
      ? await supabase.from("stock").update(fila).eq("id_variante", d.idVariante).eq("id_local", d.idLocal).eq("cantidad", hay).select("id_stock")
      : await supabase.from("stock").insert({ id_variante: d.idVariante, id_local: d.idLocal, ...fila }).select("id_stock");
    if (error) return "no se pudo cambiar el stock";
    if (!data?.length) continue;
    const base = { id_variante: d.idVariante, id_local: d.idLocal, tipo: "AJUSTE", id_referencia: d.idRetiro, fecha: ahora, usuario: d.quien };
    const sobra = queda - (hay + d.delta);
    const { error: e2 } = await supabase
      .from("movimientos_stock")
      .insert([
        { ...base, cantidad: d.delta, motivo: d.motivo },
        ...(sobra > 0 ? [{ ...base, cantidad: sobra, motivo: `Se apartó sin stock registrado: había ${hay} y se sacaron ${-d.delta}. A revisar.` }] : []),
      ]);
    return e2 ? "el stock cambió, pero no quedó anotado en el historial" : null;
  }
  return "no se pudo cambiar el stock";
}
