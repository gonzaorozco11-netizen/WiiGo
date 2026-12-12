import type { SupabaseClient } from "@supabase/supabase-js";

// Deportistas WiiGo (Gonzalo, 2026-12-04). Ver sql/deportistas.sql.
// Reglas que pidió Gonzalo y que no hay que romper:
// - La tarjeta de Instagram no lleva nada que se venza: ni números, ni edad, ni
//   team (cambian de team). Lo que cambia vive en la ficha (pantalla y web).
// - El deporte sale de los que se van cargando (16 letras como máximo) y se
//   muestra siempre con la misma letra y tamaño: nunca se achica.
// - En las carreras no va ni el puesto ni el tiempo («no importa»).
// - Por ahora sin código ni descuento, y entran gratis.

export const MAX_LETRAS_DEPORTE = 16;
/** Productos por grupo: 3 filas de 2 es lo que entra prolijo en la pantalla del local. */
export const MAX_PRODUCTOS_GRUPO = 6;
/** Cómo se llaman los dos grupos de «Lo que usa» (Nicolás, 4/12: lo que lleva y con qué se suplementa antes). */
export const GRUPOS_PRODUCTO = { CARRERA: "En carrera", DIA: "Antes de la carrera" } as const;

export type CarreraDeportista = {
  id_carrera: string;
  nombre: string;
  lugar: string | null;
  anio: number | null;
  km: number | null;
  /** Para los deportes sin kilómetros (judo: «SM -90 kg»). Ver sql/deportistas-categoria.sql (12/12). */
  categoria: string | null;
  foto: string | null;
  foto_foco: string | null;
  orden: number;
};

export type ProductoDeportista = {
  id: string;
  id_producto: string;
  grupo: "CARRERA" | "DIA";
  cuando: string | null;
  orden: number;
  /** El nombre corto si se cargó («Creatina Star»), si no el del catálogo. */
  nombre: string;
  /** El del catálogo, siempre. */
  nombre_catalogo: string;
  imagen: string | null;
};

export type Deportista = {
  id_deportista: string;
  nombre: string;
  apellido: string | null;
  deporte: string;
  frase: string | null;
  linea: string | null;
  chip_1: string | null;
  chip_2: string | null;
  chip_3: string | null;
  instagram: string | null;
  team: string | null;
  fecha_nacimiento: string | null;
  foto: string | null;
  foto_foco: string | null;
  id_profesional: string | null;
  proxima_nombre: string | null;
  proxima_lugar: string | null;
  proxima_fecha: string | null;
  publicado: boolean;
  orden: number;
  estado: "ACTIVO" | "INACTIVO";
};

export type DeportistaCompleto = Deportista & { carreras: CarreraDeportista[]; productos: ProductoDeportista[] };

// Lo que puede ver cualquiera en la pantalla: sin la fecha de nacimiento (va la
// edad ya calculada) ni nada interno.
export type DeportistaPublico = Omit<DeportistaCompleto, "fecha_nacimiento" | "publicado" | "estado" | "orden"> & { edad: number | null };

const COLUMNAS =
  "id_deportista, nombre, apellido, deporte, frase, linea, chip_1, chip_2, chip_3, instagram, team, fecha_nacimiento, foto, foto_foco, id_profesional, proxima_nombre, proxima_lugar, proxima_fecha, publicado, orden, estado";

/** Días que faltan para la próxima carrera (hora de Argentina). null si no hay o ya pasó. */
export function diasParaCarrera(fecha: string | null, ahora = new Date()): number | null {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  const carrera = new Date(`${fecha}T00:00:00-03:00`).getTime();
  const dias = Math.ceil((carrera - ahora.getTime()) / 86400000);
  return dias >= 0 ? dias : null;
}

export function nombreCompleto(d: { nombre: string; apellido: string | null }) {
  return [d.nombre, d.apellido].filter(Boolean).join(" ");
}

/** La edad de hoy, con la fecha de nacimiento: el día del cumpleaños suma sola. */
export function edadDe(fecha: string | null, hoy = new Date()): number | null {
  if (!fecha) return null;
  const [a, m, d] = fecha.split("-").map(Number);
  if (!a || !m || !d) return null;
  let edad = hoy.getFullYear() - a;
  if (hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) edad--;
  return edad >= 0 && edad < 120 ? edad : null;
}

/** «nicodies», «@nicodies» o el link entero → «nicodies». */
export function usuarioInstagram(texto: string | null): string | null {
  if (!texto) return null;
  const limpio = texto.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(limpio) ? limpio : null;
}

/** Más nueva arriba; las que no tienen año, al final; a igual año, la más larga primero. */
export function ordenarCarreras<T extends { anio: number | null; km: number | null; orden: number }>(lista: T[]): T[] {
  return [...lista].sort((a, b) => (b.anio ?? 0) - (a.anio ?? 0) || (b.km ?? 0) - (a.km ?? 0) || a.orden - b.orden);
}

/**
 * Corredor (sus carreras tienen km) o deportista de competencias por categoría
 * (judo, 12/12). Cambian los textos: «carreras» o «competencias», «En carrera»
 * o «En competencia», y el marcador.
 */
export function esPorKm(carreras: { km: number | null }[]): boolean {
  return carreras.length === 0 || carreras.some((c) => Number(c.km) > 0);
}

/** El marcador de la ficha: sale solo de las carreras cargadas. */
export function marcador(carreras: { km: number | null; lugar?: string | null; anio?: number | null }[]) {
  const kms = carreras.map((c) => Number(c.km) || 0);
  const anios = carreras.map((c) => Number(c.anio) || 0).filter(Boolean);
  return {
    carreras: carreras.length,
    ultras: kms.filter((k) => k > 42.2).length,
    masLarga: kms.length ? Math.max(...kms) : 0,
    /** Ciudades distintas donde compitió (para los que no corren por km). */
    sedes: new Set(carreras.map((c) => (c.lugar ?? "").split(",")[0].trim().toLowerCase()).filter(Boolean)).size,
    desde: anios.length ? Math.min(...anios) : null,
  };
}

/** Textos que cambian según el tipo de deportista. */
export function textosDeporte(porKm: boolean) {
  return porKm
    ? { una: "carrera", varias: "carreras", sus: "Sus carreras", proxima: "Próxima carrera", grupoCarrera: GRUPOS_PRODUCTO.CARRERA, grupoDia: GRUPOS_PRODUCTO.DIA }
    : { una: "competencia", varias: "competencias", sus: "Sus competencias", proxima: "Próxima competencia", grupoCarrera: "En competencia", grupoDia: "Día a día" };
}

export function km(valor: number | null): string {
  if (!valor) return "";
  return `${Number(valor).toLocaleString("es-AR", { maximumFractionDigits: 1 })}K`;
}

type FilaProducto = {
  id: string;
  id_producto: string;
  grupo: "CARRERA" | "DIA";
  titulo: string | null;
  cuando: string | null;
  orden: number;
  productos: { nombre: string; imagen: string | null } | { nombre: string; imagen: string | null }[] | null;
};

function aProducto(f: FilaProducto): ProductoDeportista {
  const p = Array.isArray(f.productos) ? f.productos[0] : f.productos;
  const catalogo = p?.nombre ?? "";
  return { id: f.id, id_producto: f.id_producto, grupo: f.grupo, cuando: f.cuando, orden: f.orden, nombre: f.titulo || catalogo, nombre_catalogo: catalogo, imagen: p?.imagen ?? null };
}

/**
 * Todos los deportistas con sus carreras y productos. `soloPublicados` para la
 * pantalla. Devuelve null si todavía no se corrió sql/deportistas.sql.
 */
export async function traerDeportistas(supabase: SupabaseClient, { soloPublicados }: { soloPublicados: boolean }): Promise<DeportistaCompleto[] | null> {
  let consulta = supabase.from("deportistas").select(COLUMNAS).eq("estado", "ACTIVO").order("orden").order("nombre");
  if (soloPublicados) consulta = consulta.eq("publicado", true);
  const { data, error } = await consulta;
  if (error) return null;
  const lista = (data ?? []) as Deportista[];
  if (lista.length === 0) return [];
  const ids = lista.map((d) => d.id_deportista);
  const columnasCarrera = "id_carrera, id_deportista, nombre, lugar, anio, km, foto, foto_foco, orden";
  const [carrerasConCategoria, productosRes] = await Promise.all([
    supabase.from("carreras_deportista").select(`${columnasCarrera}, categoria`).in("id_deportista", ids),
    supabase.from("productos_deportista").select("id, id_deportista, id_producto, grupo, titulo, cuando, orden, productos(nombre, imagen)").in("id_deportista", ids).order("orden"),
  ]);
  // Si todavía no se corrió sql/deportistas-categoria.sql, sin la categoría: anda igual.
  const carrerasRes = carrerasConCategoria.error
    ? await supabase.from("carreras_deportista").select(columnasCarrera).in("id_deportista", ids)
    : carrerasConCategoria;
  const carreras = new Map<string, CarreraDeportista[]>();
  for (const c of (carrerasRes.data ?? []) as (CarreraDeportista & { id_deportista: string })[]) {
    (carreras.get(c.id_deportista) ?? carreras.set(c.id_deportista, []).get(c.id_deportista)!).push({ ...c, km: c.km == null ? null : Number(c.km), categoria: c.categoria ?? null });
  }
  const productos = new Map<string, ProductoDeportista[]>();
  for (const f of (productosRes.data ?? []) as (FilaProducto & { id_deportista: string })[]) {
    (productos.get(f.id_deportista) ?? productos.set(f.id_deportista, []).get(f.id_deportista)!).push(aProducto(f));
  }
  return lista.map((d) => ({ ...d, carreras: ordenarCarreras(carreras.get(d.id_deportista) ?? []), productos: productos.get(d.id_deportista) ?? [] }));
}

/** Para la pantalla asesora: solo publicados, sin la fecha de nacimiento. */
export async function deportistasParaAsesor(supabase: SupabaseClient, idsProductosVisibles: Set<string>): Promise<DeportistaPublico[]> {
  const lista = await traerDeportistas(supabase, { soloPublicados: true });
  if (!lista) return [];
  return lista.map((d) => ({
    id_deportista: d.id_deportista,
    nombre: d.nombre,
    apellido: d.apellido,
    deporte: d.deporte,
    frase: d.frase,
    linea: d.linea,
    chip_1: d.chip_1,
    chip_2: d.chip_2,
    chip_3: d.chip_3,
    instagram: d.instagram,
    team: d.team,
    foto: d.foto,
    foto_foco: d.foto_foco,
    id_profesional: d.id_profesional,
    proxima_nombre: d.proxima_nombre,
    proxima_lugar: d.proxima_lugar,
    proxima_fecha: d.proxima_fecha,
    carreras: d.carreras,
    edad: edadDe(d.fecha_nacimiento),
    // Un producto que ya no se vende (o no está en la pantalla) no se muestra.
    productos: d.productos.filter((p) => idsProductosVisibles.has(p.id_producto)),
  }));
}
