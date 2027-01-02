"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { estadoVencimientos, diasHasta } from "@/lib/vencimientos";
import { BUCKET_CORRECCIONES } from "@/lib/correccionesVencimiento";
import { darDeBajaVencido } from "@/app/(app)/vencimientos/actions";

// «La fecha está mal cargada» (Gonzalo, 2/1/2027). Ver lib/correccionesVencimiento.ts.

const FALTA_SQL = "Falta preparar la base: Gonzalo tiene que correr sql/correcciones-vencimiento.sql en Supabase.";
const refrescar = () => {
  for (const r of ["/vencimientos", "/aprobaciones", "/mis-tareas", "/"]) revalidatePath(r);
};

/** AAAA-MM-DD que existe de verdad (no 31/02), desde 2025 y hasta 3 años para adelante. */
function fechaValida(f: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f && f >= "2025-01-01" && diasHasta(f) <= 3 * 366;
}

/** El operativo: qué fecha dice la bolsa grande, con la foto. Le llega al Dueño; no cambia nada todavía. */
export async function pedirCorreccion(idProducto: string, decia: string, dice: string, foto: string): Promise<{ error: string | null }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "vencimientos")) return { error: "No tenés permiso para esto." };
  if (!fechaValida(dice)) return { error: "Esa fecha no es válida. Mirá de nuevo la bolsa grande." };
  if (dice === decia) return { error: "Es la misma fecha que ya está cargada: no hay nada para corregir." };
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(foto ?? "");
  if (!m) return { error: "Falta la foto de la bolsa grande." };
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length < 2000) return { error: "La foto no se pudo leer. Sacala de nuevo." };
  if (buffer.length > 6_000_000) return { error: "La foto es demasiado grande. Sacala de nuevo." };

  const supabase = getSupabaseServerClient();
  const p = (await estadoVencimientos(supabase))?.find((x) => x.id === idProducto);
  if (!p?.fraccionado) return { error: "Esto es solo para lo que fraccionamos nosotros." };
  const lotes = p.lotes.filter((l) => l.vence === decia && l.tanda);
  if (!lotes.length) return { error: "Esa fecha ya no está en la góndola. Volvé a entrar a Por vencer." };
  const { data: vars } = await supabase.from("variantes_producto").select("id_variante").eq("id_producto", idProducto).eq("estado", "ACTIVO");
  if (vars?.length !== 1) return { error: "No pude identificar la bolsita. Avisale a Gonzalo." };

  const { data: ya, error: eYa } = await supabase.from("correcciones_vencimiento").select("id_correccion").eq("id_producto", idProducto).eq("decia", decia).eq("estado", "PENDIENTE").limit(1);
  if (eYa) return { error: FALTA_SQL };
  if (ya?.length) return { error: "Ya se lo mandaron a Gonzalo: falta que conteste." };

  const path = `${idProducto}/${crypto.randomUUID()}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
  const subir = () => supabase.storage.from(BUCKET_CORRECCIONES).upload(path, buffer, { contentType: `image/${m[1]}` });
  let { error: eFoto } = await subir();
  if (eFoto && /not found|bucket/i.test(eFoto.message)) {
    await supabase.storage.createBucket(BUCKET_CORRECCIONES, { public: false });
    ({ error: eFoto } = await subir());
  }
  if (eFoto) return { error: "No se pudo guardar la foto. Probá de nuevo." };

  const { error } = await supabase.from("correcciones_vencimiento").insert({
    id_producto: idProducto,
    id_variante: vars[0].id_variante,
    nombre: p.nombre,
    tandas: lotes.map((l) => l.tanda),
    lotes: [...new Set(lotes.map((l) => l.lote).filter(Boolean))].join(", ") || null,
    decia,
    dice,
    bolsitas: lotes.reduce((a, l) => a + l.cantidad, 0),
    foto_path: path,
    pedido_por: sesion.nombre,
  });
  if (error) {
    await supabase.storage.from(BUCKET_CORRECCIONES).remove([path]);
    return { error: error.code === "23505" ? "Ya se lo mandaron a Gonzalo: falta que conteste." : friendlyDbError(error) };
  }
  refrescar();
  return { error: null };
}

/**
 * El Dueño, mirando la foto. Sí: la tanda pasa a la fecha de la bolsa grande y a la tablet le
 * aparece para cambiar las etiquetas. No: queda la fecha que estaba y, si ya venció, va a merma.
 */
export async function resolverCorreccion(id: string, esError: boolean): Promise<{ error: string | null; aviso?: string }> {
  const sesion = await obtenerSesionConPantallas();
  if (sesion?.rol !== "admin") return { error: "Esto lo aprueba solo el Dueño." };
  const supabase = getSupabaseServerClient();
  const { data: c, error: eC } = await supabase.from("correcciones_vencimiento").select("*").eq("id_correccion", id).maybeSingle();
  if (eC) return { error: FALTA_SQL };
  if (!c || c.estado !== "PENDIENTE") return { error: "Ese pedido ya estaba resuelto." };

  // Primero se cierra (si se toca dos veces, el segundo no hace nada); si algo falla, se vuelve a abrir.
  const yaVencida = diasHasta(c.dice as string) < 0;
  const estado = !esError ? "RECHAZADA" : yaVencida ? "LISTA" : "APROBADA";
  const { data: mia, error } = await supabase
    .from("correcciones_vencimiento")
    .update({ estado, resuelto_por: sesion.nombre, resuelto_en: new Date().toISOString() })
    .eq("id_correccion", id)
    .eq("estado", "PENDIENTE")
    .select("id_correccion");
  if (error) return { error: friendlyDbError(error) };
  if (!mia?.length) return { error: "Ese pedido ya estaba resuelto." };
  const reabrir = () => supabase.from("correcciones_vencimiento").update({ estado: "PENDIENTE", resuelto_por: null, resuelto_en: null }).eq("id_correccion", id);

  let aviso: string;
  if (esError) {
    const { error: eT } = await supabase.from("fraccionados").update({ vencimiento: c.dice }).in("id_fraccionado", c.tandas as string[]).eq("vencimiento", c.decia);
    if (eT) {
      await reabrir();
      return { error: friendlyDbError(eT) };
    }
    aviso = yaVencida ? "Fecha corregida, pero también está vencido: sacalo de la góndola y dalo de baja en Por vencer." : "Corregido. En la tablet ya les aparece para imprimir las etiquetas nuevas.";
  } else if (diasHasta(c.decia as string) < 0) {
    const r = await darDeBajaVencido(c.id_producto as string);
    // «Ya no tiene nada vencido»: lo dieron de baja mientras tanto. No es un error.
    if (r.error && !/ya no tiene nada vencido/.test(r.error)) {
      await reabrir();
      return { error: r.error };
    }
    aviso = r.unidades ? `Salieron ${r.unidades} bolsitas del stock (merma). Que las tiren.` : "Ya estaban dadas de baja.";
  } else aviso = "Queda la fecha que estaba.";
  refrescar();
  revalidatePath("/fraccionar");
  return { error: null, aviso };
}

/** El operativo ya cambió las etiquetas: las bolsitas vuelven a la góndola. */
export async function etiquetasCambiadas(id: string): Promise<{ error: string | null }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "vencimientos")) return { error: "No tenés permiso para esto." };
  const { error } = await getSupabaseServerClient()
    .from("correcciones_vencimiento")
    .update({ estado: "LISTA", listo_por: sesion.nombre, listo_en: new Date().toISOString() })
    .eq("id_correccion", id)
    .eq("estado", "APROBADA");
  if (error) return { error: friendlyDbError(error) };
  refrescar();
  return { error: null };
}
