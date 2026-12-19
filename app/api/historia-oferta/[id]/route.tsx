// La historia de Instagram de un producto, como imagen 1080×1920 (Gonzalo, 19/12).
// /api/historia-oferta/<id_producto>?d=<0..9>&tipo=<oferta|nuevo|volvio>
// - d elige uno de los 10 diseños (lib/historiaOfertaDiseno.tsx).
// - tipo: oferta (con el %, solo si está en oferta ahora), nuevo (entró al local) o
//   volvio (volvió a la góndola). Así los clientes se enteran por Instagram.
// No pide sesión: es lo mismo que ya se ve en la tienda (la usan las marcas y el equipo).
import { ImageResponse } from "next/og";
import { getSupabaseServerClient } from "@/lib/supabase";
import { CANTIDAD_DISENOS, disenoHistoriaOferta, type TipoHistoria } from "@/lib/historiaOfertaDiseno";
import { fotoSinFondo, logoMarca, recursosHistoria } from "@/lib/historiaOfertaRecursos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("No encontrado", { status: 404 });
  const q = new URL(req.url).searchParams;
  const d = Number(q.get("d") ?? "0");
  const diseno = Number.isFinite(d) ? Math.abs(Math.trunc(d)) % CANTIDAD_DISENOS : 0;
  const pedido = q.get("tipo");
  const tipo: TipoHistoria = pedido === "nuevo" || pedido === "volvio" ? pedido : "oferta";

  const { data: p } = await getSupabaseServerClient()
    .from("productos")
    .select("nombre, imagen, precio_venta, precio_efectivo, descuento_porcentaje, estado, marcas(nombre, logo)")
    .eq("id_producto", id)
    .maybeSingle();
  if (!p || p.estado !== "ACTIVO") return new Response("No encontrado", { status: 404 });
  const porcentaje = Number(p.descuento_porcentaje ?? 0);
  if (tipo === "oferta" && porcentaje <= 0) return new Response("Ese producto no está en oferta", { status: 404 });

  const marcaBase = p.marcas as unknown as { nombre?: string; logo?: string | null } | null;
  // Lo propio sale como «WiiGo»: «dietética» nunca hacia los clientes (son Estaciones de Bienestar).
  const propia = /wiigo/i.test(marcaBase?.nombre ?? "");
  const marca = propia ? { nombre: "WiiGo", logo: null } : marcaBase;
  const lista = Number(p.precio_venta ?? 0);
  const efectivo = Number(p.precio_efectivo ?? 0);
  const conDescuento = Math.round(lista * (1 - porcentaje / 100));
  const [{ recursos, fuentes }, foto, logo] = await Promise.all([recursosHistoria(), fotoSinFondo((p.imagen as string | null) ?? null), logoMarca(marca?.logo ?? null)]);

  return new ImageResponse(
    disenoHistoriaOferta(
      diseno,
      {
        tipo,
        nombre: p.nombre as string,
        marca: marca?.nombre ?? "",
        // Nuevo o que volvió: un solo precio (el que se cobra hoy).
        lista: tipo === "oferta" ? lista : conDescuento,
        oferta: conDescuento,
        efectivo: efectivo > 0 ? Math.round(efectivo * (1 - porcentaje / 100)) : null,
        porcentaje,
        foto,
        logo,
      },
      recursos
    ),
    { width: 1080, height: 1920, fonts: fuentes, headers: { "Cache-Control": "private, max-age=300" } }
  );
}
