import type { Pieza } from "@/lib/oficinaAgentes";

// Las fotos reales del local que usa Nina (assets/oficina). Elegidas a mano el 31/12: ninguna
// muestra una cara (falta el permiso de las personas) ni un precio legible, que queda viejo.
// `texto`: dónde hay lugar para escribir sin tapar lo importante.

export type FotoLocal = { id: string; que: string; texto: "arriba" | "medio" | "abajo"; claro?: boolean };

export const FOTOS: FotoLocal[] = [
  { id: "fachada", que: "El frente del local de día, con el cartel WiiGo", texto: "abajo" },
  { id: "fachada-luz", que: "El frente con las luces prendidas, al atardecer", texto: "abajo" },
  { id: "cartel", que: "El cartel WiiGo Estaciones de Bienestar, de cerca y con sombra de árboles", texto: "abajo" },
  { id: "salon", que: "El salón completo, con la isla en el medio", texto: "medio" },
  { id: "pasillo", que: "La góndola larga de bolsitas, en perspectiva", texto: "medio" },
  { id: "granolas", que: "Góndola «Un plus a tus comidas»: granolas y semillas", texto: "medio" },
  { id: "cereales", que: "Góndola «A cualquier hora»: cereales", texto: "medio" },
  { id: "cocina", que: "Góndola «Para cocinar»: harinas y legumbres", texto: "abajo" },
  { id: "energia", que: "Góndola «Energía natural»: frutas deshidratadas y mix", texto: "abajo" },
  { id: "bolsitas", que: "Muchas bolsitas de cerca, colgadas", texto: "medio" },
  { id: "totems", que: "Los dos tótems de autocompra a la entrada", texto: "arriba" },
  { id: "totem", que: "Un tótem de cerca, con la pantalla prendida", texto: "abajo" },
  { id: "canasta", que: "Una canasta llena de snacks vista de arriba", texto: "abajo" },
  { id: "mate", que: "Un mate en la mano, con el local atrás", texto: "arriba" },
  { id: "suplementos", que: "Góndola de Animalfit: proteínas y creatinas. Solo para Animalfit", texto: "medio" },
  { id: "creatina", que: "Una mano agarrando la creatina Star. Solo para creatina", texto: "arriba" },
  { id: "viandas", que: "Una mano sacando una vianda Alta de la heladera. Solo para Alta", texto: "arriba" },
  { id: "viandas-heladera", que: "Viandas Alta en la heladera, tono azul frío. Solo para Alta", texto: "arriba" },
  { id: "crislo", que: "Cremas Crislo en la góndola. Solo para Crislo", texto: "arriba" },
  { id: "almendras", que: "Una mano con una bolsita de almendras contra la pared verde. Solo para almendras", texto: "arriba", claro: true },
];

export type Diseno = { clase: "foto"; foto: FotoLocal } | { clase: "producto" };

/** Las opciones de una pieza: las dos fotos que eligió Nina y el producto sobre la pared verde. */
export function disenosDe(p: Pieza): Diseno[] {
  const ids = [...new Set([...(p.fondos ?? []), "pasillo", "salon"])].filter((id) => FOTOS.some((f) => f.id === id)).slice(0, p.foto ? 2 : 3);
  const fotos: Diseno[] = ids.map((id) => ({ clase: "foto", foto: FOTOS.find((f) => f.id === id)! }));
  return p.foto ? [...fotos, { clase: "producto" }] : fotos;
}

/** Historias y reels van verticales; el resto, 4:5. */
export const altoDe = (formato: string) => (/historia|reel/i.test(formato) ? 1920 : 1350);
