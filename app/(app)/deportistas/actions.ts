"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { MAX_LETRAS_DEPORTE, MAX_PRODUCTOS_GRUPO, usuarioInstagram } from "@/lib/deportistas";

// Base de Datos → Deportistas (Gonzalo, 2026-12-04). Por ahora los carga WiiGo:
// datos, foto, carreras con foto y lo que usa de WiiGo. Sin SQL.

const SIN_PERMISO = "No tenés permiso para cargar deportistas.";

async function puede(): Promise<boolean> {
  const sesion = await obtenerSesionConPantallas();
  return puedeVerPantalla(sesion, "deportistas");
}

function refrescar() {
  revalidatePath("/deportistas");
  revalidatePath("/asesor", "layout");
}

const texto = (v: unknown, max = 300) => {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  return s ? s.slice(0, max) : null;
};

const FOCO = /^\d{1,3}% \d{1,3}%$/;

export type DatosDeportista = {
  nombre: string;
  apellido: string;
  deporte: string;
  frase: string;
  linea: string;
  chip_1: string;
  chip_2: string;
  chip_3: string;
  instagram: string;
  team: string;
  fecha_nacimiento: string;
  id_profesional: string;
  foto_foco: string;
  proxima_nombre: string;
  proxima_lugar: string;
  proxima_fecha: string;
};

function limpiarDatos(d: DatosDeportista): { error: string } | { fila: Record<string, unknown> } {
  const nombre = texto(d.nombre, 60);
  if (!nombre) return { error: "Falta el nombre." };
  const deporte = texto(d.deporte, 40)?.toUpperCase() ?? null;
  if (!deporte) return { error: "Falta el deporte." };
  if (deporte.length > MAX_LETRAS_DEPORTE) return { error: `El deporte puede tener hasta ${MAX_LETRAS_DEPORTE} letras (así entra igual en todas las historias). Usá la versión corta.` };
  const instagramCrudo = texto(d.instagram, 120);
  const instagram = usuarioInstagram(instagramCrudo);
  if (instagramCrudo && !instagram) return { error: "El Instagram no es válido: poné solo el usuario, por ejemplo nicodies." };
  const nacimiento = texto(d.fecha_nacimiento, 10);
  if (nacimiento && !/^\d{4}-\d{2}-\d{2}$/.test(nacimiento)) return { error: "La fecha de nacimiento no es válida." };
  const foco = texto(d.foto_foco, 10);
  const proximaFecha = texto(d.proxima_fecha, 10);
  if (proximaFecha && !/^\d{4}-\d{2}-\d{2}$/.test(proximaFecha)) return { error: "La fecha de la próxima carrera no es válida." };
  const proximaNombre = texto(d.proxima_nombre, 80);
  if (proximaFecha && !proximaNombre) return { error: "Falta el nombre de la próxima carrera." };
  return {
    fila: {
      proxima_nombre: proximaNombre,
      proxima_lugar: texto(d.proxima_lugar, 80),
      proxima_fecha: proximaFecha,
      nombre,
      apellido: texto(d.apellido, 60),
      deporte,
      frase: texto(d.frase, 160),
      linea: texto(d.linea, 70),
      chip_1: texto(d.chip_1, 22),
      chip_2: texto(d.chip_2, 22),
      chip_3: texto(d.chip_3, 22),
      instagram,
      team: texto(d.team, 60),
      fecha_nacimiento: nacimiento,
      id_profesional: texto(d.id_profesional, 40),
      foto_foco: foco && FOCO.test(foco) ? foco : null,
    },
  };
}

export async function crearDeportista(d: DatosDeportista): Promise<{ error: string | null; id?: string }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const r = limpiarDatos(d);
  if ("error" in r) return { error: r.error };
  const { data, error } = await getSupabaseServerClient().from("deportistas").insert(r.fila).select("id_deportista").single();
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null, id: data.id_deportista as string };
}

export async function guardarDeportista(id: string, d: DatosDeportista): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const r = limpiarDatos(d);
  if ("error" in r) return { error: r.error };
  const { error } = await getSupabaseServerClient().from("deportistas").update(r.fila).eq("id_deportista", id);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

/** Publicar = sale en la pantalla del local. Pide lo mínimo para no mostrar una ficha a medias. */
export async function publicarDeportista(id: string, publicado: boolean): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const supabase = getSupabaseServerClient();
  if (publicado) {
    const { data } = await supabase.from("deportistas").select("foto, frase").eq("id_deportista", id).maybeSingle();
    if (!data?.foto) return { error: "Antes de publicarlo, subí su foto principal." };
    if (!data?.frase) return { error: "Antes de publicarlo, cargá su frase." };
  }
  const { error } = await supabase.from("deportistas").update({ publicado }).eq("id_deportista", id);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

/** Dar de baja: deja de verse en todos lados (no se borra nada). */
export async function bajaDeportista(id: string): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const { error } = await getSupabaseServerClient().from("deportistas").update({ estado: "INACTIVO", publicado: false }).eq("id_deportista", id);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

/** Sube una foto (ya achicada en el navegador) y devuelve su dirección. */
export async function subirFotoDeportista(formData: FormData): Promise<{ url?: string; error?: string }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const archivo = formData.get("archivo") as File | null;
  if (!archivo || archivo.size === 0) return { error: "Elegí una foto primero." };
  if (!archivo.type.startsWith("image/")) return { error: "Eso no es una imagen." };
  if (archivo.size > 8 * 1024 * 1024) return { error: "La foto no puede pesar más de 8 MB." };
  const supabase = getSupabaseServerClient();
  const extension = archivo.type === "image/webp" ? "webp" : archivo.type === "image/png" ? "png" : "jpg";
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const { error } = await supabase.storage.from("fotos-deportistas").upload(path, archivo, { upsert: false, contentType: archivo.type || undefined });
  if (error) return { error: error.message.includes("not found") ? "Falta correr sql/deportistas.sql en Supabase (no está el lugar para las fotos)." : error.message };
  return { url: supabase.storage.from("fotos-deportistas").getPublicUrl(path).data.publicUrl };
}

function urlValida(url: string | null) {
  return !url || /^https:\/\//.test(url);
}

export async function cambiarFotoDeportista(id: string, url: string | null, foco: string | null): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  if (!urlValida(url)) return { error: "Foto no válida." };
  const { error } = await getSupabaseServerClient()
    .from("deportistas")
    .update({ foto: url, foto_foco: foco && FOCO.test(foco) ? foco : null })
    .eq("id_deportista", id);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

export type DatosCarrera = { nombre: string; lugar: string; anio: string; km: string; categoria: string; foto: string | null; foto_foco: string };

function limpiarCarrera(c: DatosCarrera): { error: string } | { fila: Record<string, unknown> } {
  const nombre = texto(c.nombre, 80);
  if (!nombre) return { error: "Falta el nombre de la carrera." };
  const anio = c.anio.trim() ? Number(c.anio) : null;
  if (anio !== null && (!Number.isInteger(anio) || anio < 1950 || anio > 2100)) return { error: "El año no es válido." };
  const km = c.km.trim() ? Number(c.km.replace(",", ".")) : null;
  if (km !== null && (!Number.isFinite(km) || km <= 0 || km > 2000)) return { error: "Los kilómetros no son válidos." };
  if (!urlValida(c.foto)) return { error: "Foto no válida." };
  const foco = texto(c.foto_foco, 10);
  return {
    fila: { nombre, lugar: texto(c.lugar, 80), anio, km, categoria: texto(c.categoria ?? "", 20), foto: c.foto, foto_foco: foco && FOCO.test(foco) ? foco : null },
  };
}

export async function guardarCarrera(idDeportista: string, idCarrera: string | null, c: DatosCarrera): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const r = limpiarCarrera(c);
  if ("error" in r) return { error: r.error };
  const supabase = getSupabaseServerClient();
  const grabar = (fila: Record<string, unknown>) =>
    idCarrera
      ? supabase.from("carreras_deportista").update(fila).eq("id_carrera", idCarrera).eq("id_deportista", idDeportista)
      : supabase.from("carreras_deportista").insert({ ...fila, id_deportista: idDeportista });
  let { error } = await grabar(r.fila);
  // Sin sql/deportistas-categoria.sql todavía: guarda lo demás.
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    const { categoria: _sinColumna, ...resto } = r.fila;
    void _sinColumna;
    ({ error } = await grabar(resto));
  }
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

export async function borrarCarrera(idCarrera: string): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const { error } = await getSupabaseServerClient().from("carreras_deportista").delete().eq("id_carrera", idCarrera);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}

export async function agregarProductoDeportista(
  idDeportista: string,
  idProducto: string,
  grupo: "CARRERA" | "DIA",
  cuando: string,
  titulo: string
): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  if (grupo !== "CARRERA" && grupo !== "DIA") return { error: "Grupo no válido." };
  const supabase = getSupabaseServerClient();
  const { count } = await supabase.from("productos_deportista").select("id", { count: "exact", head: true }).eq("id_deportista", idDeportista).eq("grupo", grupo);
  // 6 por grupo (3 filas de 2): es lo que entra prolijo en la pantalla del local.
  if ((count ?? 0) >= MAX_PRODUCTOS_GRUPO)
    return { error: `Ya tiene ${MAX_PRODUCTOS_GRUPO} productos en ese grupo: es lo que entra en la pantalla. Sacá uno para sumar otro.` };
  const { error } = await supabase
    .from("productos_deportista")
    .insert({ id_deportista: idDeportista, id_producto: idProducto, grupo, titulo: texto(titulo, 24), cuando: texto(cuando, 28), orden: (count ?? 0) + 1 });
  if (error) return { error: error.code === "23505" ? "Ese producto ya está en su lista." : friendlyDbError(error) };
  refrescar();
  return { error: null };
}

export async function quitarProductoDeportista(id: string): Promise<{ error: string | null }> {
  if (!(await puede())) return { error: SIN_PERMISO };
  const { error } = await getSupabaseServerClient().from("productos_deportista").delete().eq("id", id);
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}
