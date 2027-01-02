"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { hayClaveIA } from "@/lib/ia";
import { equipoParaTareas, resolverPara } from "@/lib/tareasEquipo";
import { crearTareaOficina, leerTarea, loQueCambio } from "@/lib/oficina";
import { aprenderDe, estudiar } from "@/lib/oficinaAprende";
import { EQUIPOS, agenteDe, type IdAgente, type Leccion, type Tarea } from "@/lib/oficinaAgentes";

// La oficina es solo del Dueño: ve los números del negocio y es quien aprueba.
async function dueno() {
  const s = await obtenerSesionConPantallas();
  return s?.rol === "admin" ? { nombre: s.nombre, supabase: getSupabaseServerClient() } : null;
}
const NO = "La oficina es solo para el Dueño.";
type RTarea = Promise<{ error: string | null; tarea?: Tarea | null; aviso?: string; leccion?: Leccion }>;

export async function pedirTarea(pedido: string, area?: string): RTarea {
  const d = await dueno();
  if (!d) return { error: NO };
  const limpio = pedido.trim().slice(0, 600);
  if (limpio.length < 5) return { error: "Contame qué necesitás." };
  if (!hayClaveIA()) return { error: "Falta conectar la inteligencia artificial en Vercel." };
  try {
    const r = await crearTareaOficina(d.supabase, limpio, EQUIPOS.some((e) => e.id === area) ? area : undefined);
    return "error" in r ? { error: r.error } : { error: null, tarea: await leerTarea(d.supabase, r.id) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo armar la carpeta." };
  }
}

/** Aprobar: queda lista para usar y las tareas elegidas le llegan al equipo en Mis Tareas. */
export async function aprobar(id: string, tareasElegidas: number[], diseno = 0, igual = false): RTarea {
  const d = await dueno();
  if (!d) return { error: NO };
  const t = await leerTarea(d.supabase, id);
  if (!t || t.estado !== "PARA_APROBAR") return { error: "Esa ya no está para aprobar.", tarea: t };
  const aviso = igual ? null : await loQueCambio(d.supabase, t.pieza);
  if (aviso) return { error: null, aviso };
  // Primero se cierra: si se toca dos veces, las tareas del equipo no se duplican.
  const { data, error } = await d.supabase.from("oficina_tareas").update({ estado: "APROBADA", resuelto_en: new Date().toISOString(), ...(t.pieza ? { pieza: { ...t.pieza, diseno } } : {}) }).eq("id_tarea", id).eq("estado", "PARA_APROBAR").select("id_tarea");
  if (error) return { error: error.message };
  if (!data?.length) return { error: null, tarea: await leerTarea(d.supabase, id) };
  const elegidas = t.equipo.filter((_, i) => tareasElegidas.includes(i));
  if (elegidas.length) {
    const equipo = await equipoParaTareas(d.supabase);
    const { error: e } = await d.supabase.from("tareas_equipo").insert(
      elegidas.map((x) => ({ titulo: x.titulo, propuesta_por: "admin", ...resolverPara(x.para, equipo), vence: x.cuando, estado: "ACTIVA", aprobado_en: new Date().toISOString(), aprobado_por: d.nombre }))
    );
    if (e) return { error: `Quedó aprobada, pero las tareas del equipo no se crearon: ${e.message}`, tarea: await leerTarea(d.supabase, id) };
    revalidatePath("/mis-tareas");
  }
  return { error: null, tarea: await leerTarea(d.supabase, id) };
}

async function anotar(supabase: ReturnType<typeof getSupabaseServerClient>, agente: IdAgente, texto: string, idTarea: string | null) {
  const { data } = await supabase.from("oficina_lecciones").insert({ agente, texto, id_tarea: idTarea }).select("id_leccion").single();
  return data ? { id: data.id_leccion as string, agente, texto } : undefined;
}

/** Sacar la regla general lleva unos segundos: se hace después de contestar, sin hacer esperar. */
const aprenderDespues = (supabase: ReturnType<typeof getSupabaseServerClient>, d: Parameters<typeof aprenderDe>[1]) =>
  after(async () => {
    await aprenderDe(supabase, d).catch((e) => console.error(`[oficina] no pudo aprender: ${e instanceof Error ? e.message : e}`));
  });

/** Pedir un cambio: vuelve a quien corresponde, pasa de nuevo por Control y queda en su cuaderno. */
export async function pedirCambio(id: string, agente: IdAgente, texto: string): RTarea {
  const d = await dueno();
  if (!d) return { error: NO };
  const limpio = texto.trim().slice(0, 300);
  if (!limpio) return { error: "Escribí qué le cambiás." };
  if (!agenteDe(agente)) return { error: "Elegí a quién se lo pedís." };
  const t = await leerTarea(d.supabase, id);
  if (!t || t.estado !== "PARA_APROBAR") return { error: "Esa ya no está para cambiar.", tarea: t };
  // Si el cambio no es de Diseño y hay una pieza, Diseño la rehace con lo nuevo antes de Control.
  const vuelta: IdAgente[] = agente === "con" ? ["con"] : !t.pieza ? [agente, "con"] : agente === "dis" ? ["dis", "con"] : [agente, "dis", "con"];
  const { data, error } = await d.supabase
    .from("oficina_tareas")
    .update({ estado: "EN_CAMINO", ruta: [...t.ruta, ...vuelta], cambios: t.cambios + 1, pedido: `${t.pedido}\nCambio que pidió Gonzalo: ${limpio}`, error: null, trabajando_desde: null })
    .eq("id_tarea", id)
    .eq("estado", "PARA_APROBAR")
    .select("id_tarea");
  if (error) return { error: error.message };
  const leccion = data?.length ? await anotar(d.supabase, agente, limpio, id) : undefined;
  if (leccion) aprenderDespues(d.supabase, { idTarea: id, pedido: t.pedido, pieza: t.pieza, decision: "CAMBIO", motivo: limpio, aQuien: agente });
  return { error: null, tarea: await leerTarea(d.supabase, id), leccion };
}

export async function noVa(id: string, motivo: string): RTarea {
  const d = await dueno();
  if (!d) return { error: NO };
  const { data, error } = await d.supabase.from("oficina_tareas").update({ estado: "NO_VA", resuelto_en: new Date().toISOString() }).eq("id_tarea", id).in("estado", ["PARA_APROBAR", "EN_CAMINO"]).select("id_tarea");
  if (error) return { error: error.message };
  const limpio = motivo.trim().slice(0, 300);
  const tarea = await leerTarea(d.supabase, id);
  const responsable = tarea?.ruta[0] ?? "ten";
  const leccion = data?.length && limpio ? await anotar(d.supabase, responsable, `No va: ${limpio}`, id) : undefined;
  if (leccion && tarea) aprenderDespues(d.supabase, { idTarea: id, pedido: tarea.pedido, pieza: tarea.pieza, decision: "NO_VA", motivo: limpio, aQuien: responsable });
  return { error: null, tarea, leccion };
}

export async function ensenar(agente: IdAgente, texto: string): Promise<{ error: string | null; leccion?: Leccion }> {
  const d = await dueno();
  if (!d) return { error: NO };
  const limpio = texto.trim().slice(0, 300);
  if (!limpio || !agenteDe(agente)) return { error: "Escribí qué querés que aprenda." };
  const leccion = await anotar(d.supabase, agente, limpio, null);
  return leccion ? { error: null, leccion } : { error: "No se pudo guardar." };
}

/** Que estudie ahora, sin esperar al lunes. */
export async function queEstudie(agente: IdAgente): Promise<{ error: string | null; lecciones?: Leccion[] }> {
  const d = await dueno();
  if (!d) return { error: NO };
  if (!agenteDe(agente)) return { error: "No encontré a ese agente." };
  if (!hayClaveIA()) return { error: "Falta conectar la inteligencia artificial en Vercel." };
  try {
    return { error: null, lecciones: await estudiar(d.supabase, agente) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No pudo estudiar." };
  }
}

export async function olvidar(idLeccion: string): Promise<{ error: string | null }> {
  const d = await dueno();
  if (!d) return { error: NO };
  const { error } = await d.supabase.from("oficina_lecciones").delete().eq("id_leccion", idLeccion);
  return { error: error?.message ?? null };
}
