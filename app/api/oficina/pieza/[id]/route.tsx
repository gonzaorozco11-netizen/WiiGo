// La placa terminada de una tarea de la oficina (Gonzalo, 31/12: «solo me hicieron una foto básica»).
// /api/oficina/pieza/<id>?d=<opción>&w=<ancho chico para mirar>. Solo del Dueño: sin aprobar no sale.
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { fotoSinFondo } from "@/lib/historiaOfertaRecursos";
import { altoDe, disenosDe } from "@/lib/oficinaFotos";
import { fondoDe, placa, recursosPlaca } from "@/lib/oficinaDiseno";
import type { Pieza } from "@/lib/oficinaAgentes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (sesion?.rol !== "admin") return new Response("No autorizado", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("No encontrado", { status: 404 });
  const q = new URL(req.url).searchParams;
  const { data } = await getSupabaseServerClient().from("oficina_tareas").select("pieza").eq("id_tarea", id).maybeSingle();
  const pieza = data?.pieza as Pieza | null;
  if (!pieza) return new Response("No encontrado", { status: 404 });
  const opciones = disenosDe(pieza), d = opciones[Math.max(0, Math.min(opciones.length - 1, Math.trunc(Number(q.get("d")) || 0)))];
  const [r, fondo, foto] = await Promise.all([recursosPlaca(), fondoDe(d.clase === "foto" ? d.foto.id : "pared"), d.clase === "producto" ? fotoSinFondo(pieza.foto) : null]);
  const png = Buffer.from(await new ImageResponse(placa(pieza, d, { ...r, fondo, foto }), { width: 1080, height: altoDe(pieza.formato), fonts: r.fuentes }).arrayBuffer());
  const w = Math.trunc(Number(q.get("w")) || 0), chica = w >= 100 && w < 1080;
  const salida = await (chica ? sharp(png).resize(w).webp({ quality: 78 }) : sharp(png).jpeg({ quality: 92 })).toBuffer();
  // La dirección cambia con cada cambio de la pieza (?v=), así que se puede guardar un día.
  return new Response(new Uint8Array(salida), { headers: { "content-type": chica ? "image/webp" : "image/jpeg", "cache-control": "private, max-age=86400" } });
}
