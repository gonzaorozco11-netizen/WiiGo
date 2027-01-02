import type { SupabaseClient } from "@supabase/supabase-js";

// «La fecha está mal cargada» (Gonzalo, 2/1/2027; maqueta aprobada). Solo para lo que
// fraccionamos: el vencimiento sale de la tanda. Es para corregir un error de carga contra
// la bolsa grande, con foto y con el OK del Dueño; no para estirar algo vencido.
// Tabla: sql/correcciones-vencimiento.sql. Sin correrla, el botón no aparece.

export const BUCKET_CORRECCIONES = "correcciones-vencimiento";

export type Correccion = {
  id: string;
  idProducto: string;
  idVariante: string;
  nombre: string;
  lotes: string | null;
  decia: string;
  dice: string;
  bolsitas: number;
  estado: "PENDIENTE" | "APROBADA" | "RECHAZADA" | "LISTA";
  pedidoPor: string | null;
  creado: string;
  fotoPath: string;
};

/** «01/01/2027». */
export const fechaLarga = (iso: string) => iso.split("-").reverse().join("/");

/** Las que esperan algo: el OK del Dueño (PENDIENTE) o las etiquetas (APROBADA). null = falta correr el SQL. */
export async function correccionesAbiertas(supabase: SupabaseClient, estado?: "PENDIENTE" | "APROBADA"): Promise<Correccion[] | null> {
  const { data, error } = await supabase
    .from("correcciones_vencimiento")
    .select("*")
    .in("estado", estado ? [estado] : ["PENDIENTE", "APROBADA"])
    .order("creado")
    .limit(100);
  if (error) return null;
  return (data ?? []).map((c) => ({
    id: c.id_correccion as string,
    idProducto: c.id_producto as string,
    idVariante: c.id_variante as string,
    nombre: c.nombre as string,
    lotes: (c.lotes as string | null) ?? null,
    decia: c.decia as string,
    dice: c.dice as string,
    bolsitas: Number(c.bolsitas),
    estado: c.estado as Correccion["estado"],
    pedidoPor: (c.pedido_por as string | null) ?? null,
    creado: c.creado as string,
    fotoPath: c.foto_path as string,
  }));
}
