import { getSupabaseServerClient, traerMarcasPublicas } from "@/lib/supabase";

/**
 * La lista de páginas de la tienda para Google (Gonzalo, 27/12): la portada y una por
 * producto a la venta (/?p=<id>, que arma app/api/tienda/compartir). Mismos productos que
 * la tienda: activos, con precio y de una marca visible.
 */
export const dynamic = "force-dynamic";

const BASE = "https://www.wiigo.com.ar";

export async function GET() {
  const supabase = getSupabaseServerClient();
  const [marcas, productos] = await Promise.all([
    traerMarcasPublicas(supabase as never, { soloVisiblesEnAsesor: true }),
    supabase.from("productos").select("id_producto, id_marca").eq("estado", "ACTIVO").gt("precio_venta", 0).order("id_producto").range(0, 4999),
  ]);
  // Con un error no se manda una lista vacía: Google pensaría que no hay productos.
  if (marcas.error || productos.error) return new Response("No disponible", { status: 503, headers: { "Cache-Control": "no-store" } });

  const visibles = new Set(marcas.marcas.map((m) => m.id_marca));
  const urls = [`${BASE}/`, ...(productos.data ?? []).filter((p) => visibles.has(p.id_marca)).map((p) => `${BASE}/?p=${p.id_producto}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${u}</loc></url>`).join("\n")}\n</urlset>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=3600" } });
}
