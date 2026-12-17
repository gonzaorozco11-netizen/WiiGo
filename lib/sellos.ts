// Sellos de los productos (Gonzalo, 16/12; maqueta «Sellos de los productos»).
// Los sellos son las preferencias de la pantalla asesora (filtros_producto): lo que
// el equipo toca acá llena solo esas preferencias. Los octógonos y quién revisó
// quedan en sellos_revision (sql/sellos-productos.sql).

export const OCTOGONOS = [
  "Exceso en azúcares",
  "Exceso en grasas totales",
  "Exceso en grasas saturadas",
  "Exceso en sodio",
  "Exceso en calorías",
  "Contiene edulcorantes",
  "Contiene cafeína",
] as const;

/** Lo que embolsamos nosotros no puede ir como Sin TACC: se fracciona en un lugar compartido. */
export function esSinTacc(nombreFiltro: string) {
  return /T\s*A\s*C\s*C|GLUTEN/i.test(nombreFiltro);
}

/** Un emoji para que el botón se reconozca de un vistazo. */
export function iconoSello(nombre: string) {
  const n = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/TACC|GLUTEN/.test(n)) return "🌾";
  if (/AZUCAR/.test(n)) return "🍬";
  if (/VEGAN/.test(n)) return "🌱";
  if (/LACTOSA/.test(n)) return "🥛";
  if (/ORGANIC/.test(n)) return "🍃";
  if (/KOSHER/.test(n)) return "✡";
  if (/SODIO/.test(n)) return "🧂";
  if (/OCTOGONO|SELLOS/.test(n)) return "⬡";
  return "✓";
}

/** Cuántos productos revisa cada operativo por turno (Gonzalo, 16/12). */
export const SELLOS_POR_TURNO = 15;

export type ProductoSellos = {
  id: string;
  nombre: string;
  marca: string;
  imagen: string | null;
  fraccionado: boolean;
  hay: number;
  sellos: string[]; // id_filtro que ya tiene
  octogonos: string[];
  revisado: boolean;
  revisadoPor: string | null;
  /** Vencimientos (16/12): las fechas cargadas, si hay que volver a mirarlas y si no trae fecha. */
  lotes: { vence: string; soloMes: boolean; cantidad: number; idVariante?: string | null }[];
  necesitaFechas: boolean;
  sinFecha: boolean;
  /** Con más de un sabor (18/12): las fechas se cargan sabor por sabor. */
  sabores: { id: string; nombre: string; hay: number }[] | null;
};

/** Pendiente de revisar: le faltan los sellos o las fechas (nunca se miraron, o entró mercadería nueva). */
export const pendiente = (p: Pick<ProductoSellos, "revisado" | "necesitaFechas">) => !p.revisado || p.necesitaFechas;
