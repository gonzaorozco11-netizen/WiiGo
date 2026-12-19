// La historia de Instagram de una oferta, como imagen 1080×1920 (Gonzalo, 19/12).
// /api/historia-oferta/<id_producto>?d=<0..9> — d elige uno de los 10 diseños
// (lib/historiaOfertaDiseno.tsx). Solo sale si el producto está en oferta ahora: es lo
// mismo que ya se ve en la tienda, por eso no pide sesión (la usan las marcas y el equipo).
import { ImageResponse } from "next/og";
import { getSupabaseServerClient } from "@/lib/supabase";
import { CANTIDAD_DISENOS, disenoHistoriaOferta } from "@/lib/historiaOfertaDiseno";
import { fotoSinFondo, logoMarca, recursosHistoria } from "@/lib/historiaOfertaRecursos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("No encontrado", { status: 404 });
  const d = Number(new URL(req.url).searchParams.get("d") ?? "0");
  const diseno = Number.isFinite(d) ? Math.abs(Math.trunc(d)) % CANTIDAD_DISENOS : 0;

  const { data: p } = await getSupabaseServerClient()
    .from("productos")
    .select("nombre, imagen, precio_venta, descuento_porcentaje, estado, marcas(nombre, logo)")
    .eq("id_producto", id)
    .maybeSingle();
  const porcentaje = Number(p?.descuento_porcentaje ?? 0);
  if (!p || p.estado !== "ACTIVO" || porcentaje <= 0) return new Response("Ese producto no está en oferta", { status: 404 });

  const marca = p.marcas as unknown as { nombre?: string; logo?: string | null } | null;
  const lista = Number(p.precio_venta ?? 0);
  const [{ recursos, fuentes }, foto, logo] = await Promise.all([recursosHistoria(), fotoSinFondo((p.imagen as string | null) ?? null), logoMarca(marca?.logo ?? null)]);

  return new ImageResponse(
    disenoHistoriaOferta(
      diseno,
      { nombre: p.nombre as string, marca: marca?.nombre ?? "", lista, oferta: Math.round(lista * (1 - porcentaje / 100)), porcentaje, foto, logo },
      recursos
    ),
    { width: 1080, height: 1920, fonts: fuentes, headers: { "Cache-Control": "private, max-age=300" } }
  );
}
