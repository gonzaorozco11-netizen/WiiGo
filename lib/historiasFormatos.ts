// Los 8 formatos de la historia de Instagram y los datos que usan
// (Gonzalo, 2026-11-28). Aparte de lib/historias.ts porque esto lo usa también
// el celular del cliente (components/HistoriaCompraApp.tsx), y allá no tiene
// que viajar nada del servidor.

/** En el orden en que rotan. La clave queda guardada en historias_eventos. */
export const FORMATOS_HISTORIA = [
  { clave: "prontuario", nombre: "Me agarraron" },
  { clave: "llegando", nombre: "Llegando" },
  { clave: "receta", nombre: "La receta" },
  { clave: "multa", nombre: "La multa" },
  { clave: "ticket", nombre: "El ticket" },
  { clave: "credencial", nombre: "Credencial del Club" },
  { clave: "diploma", nombre: "El diploma" },
  { clave: "polaroid", nombre: "La polaroid" },
] as const;
export type ClaveFormato = (typeof FORMATOS_HISTORIA)[number]["clave"];

export const PUNTOS_POR_HISTORIA = 200;

export type ProductoHistoria = { foto: string; corto: string; frase: string };

export type DatosHistoria = {
  idVenta: string;
  numero: number;
  /** "28/11/2026" y "18:42", en hora de Argentina. */
  fecha: string;
  hora: string;
  /** Solo el nombre de pila, si compró con DNI. */
  nombre: string | null;
  /** Hasta 3, los que salen en la foto. */
  productos: ProductoHistoria[];
  /** Para el ticket: lo que se llevó, cantidad y nombre corto. */
  lineas: { cantidad: number; corto: string }[];
  combo: string | null;
};
