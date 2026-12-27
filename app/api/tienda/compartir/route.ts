import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { precioDe } from "@/lib/precios";

/**
 * Link de un producto para compartir (Gonzalo, 16/11: «que lo pueda reenviar por WhatsApp a un amigo»).
 *
 * wiigo.com.ar/?p=<id_producto> es la misma tienda (public/tienda), que abre la ficha de ese
 * producto. El proxy manda acá solo ese caso: se devuelve el mismo index.html con la vista previa
 * del producto para WhatsApp y las redes (título, precio y foto en las etiquetas og:). El navegador
 * del amigo ve la tienda igual que siempre.
 *
 * 27/12: también es la página del producto para Google y las IA (app/sitemap.xml las lista): la
 * descripción, la dirección propia (canonical), los datos del producto (precio y stock) y su texto
 * en el HTML, que app.js reemplaza apenas carga. Un producto que no se vende va con noindex.
 *
 * Solo datos públicos (nombre, precio, foto, descripción, si hay stock) de un producto activo con precio.
 */
export const dynamic = "force-dynamic";

const BASE = "https://www.wiigo.com.ar";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-AR");

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("p") ?? "";
  const base = await fetch(new URL("/tienda/index.html", req.nextUrl.origin), { cache: "no-store" });
  let html = await base.text();
  if (!base.ok) return NextResponse.redirect(new URL("/", req.url));

  // Los reemplazos van con función: un «$1» en un nombre o precio no se interpreta.
  const cambiar = (que: RegExp, por: string) => {
    html = html.replace(que, () => por);
  };
  const ocultar = () => cambiar(/<meta name="robots"[^>]*>/, `<meta name="robots" content="noindex">`);

  if (/^[0-9a-f-]{36}$/i.test(id)) {
    try {
      const supabase = getSupabaseServerClient();
      const { data: p, error } = await supabase
        .from("productos")
        .select("nombre, imagen, precio_venta, descuento_porcentaje, descripcion, estado, marcas(nombre, estado, visible_asesor)")
        .eq("id_producto", id)
        .maybeSingle();
      const marca = p?.marcas as unknown as { nombre: string; estado: string; visible_asesor: boolean | null } | null;
      if (p && p.estado === "ACTIVO" && Number(p.precio_venta) > 0 && marca?.estado === "ACTIVA" && marca.visible_asesor) {
        const [{ data: ficha }, variantes] = await Promise.all([
          supabase.from("ficha_producto").select("descripcion_publica").eq("id_producto", id).maybeSingle(),
          supabase.from("variantes_producto").select("stock(cantidad)").eq("id_producto", id).eq("estado", "ACTIVO"),
        ]);
        // Sin el dato de stock no se dice nada: mejor que decir que hay o que no hay.
        const hay = variantes.error
          ? null
          : ((variantes.data ?? []) as unknown as { stock: { cantidad: number }[] | null }[]).some((v) => (v.stock ?? []).some((s) => Number(s.cantidad) > 0));

        // El mismo cálculo que cobra la tienda (con la oferta, si tiene).
        const precio = precioDe({ precio_venta: Number(p.precio_venta), descuento_porcentaje: Number(p.descuento_porcentaje || 0) }, null, "OTRO");
        // Lo propio sale como «WiiGo»: «dietética» nunca hacia los clientes.
        const nombreMarca = /wiigo/i.test(marca.nombre) ? "WiiGo" : marca.nombre;
        const titulo = `${p.nombre} · WiiGo`;
        const desc = `${pesos(precio)} · Pedilo online en WiiGo y retiralo listo en 15 minutos en Arístides Villanueva 256, Mendoza.`;
        const detalle = String(ficha?.descripcion_publica || p.descripcion || "").trim();
        const url = `${BASE}/?p=${id}`;
        const imagen = p.imagen ? String(p.imagen) : null;
        const datos = {
          "@context": "https://schema.org",
          "@type": "Product",
          name: p.nombre,
          ...(imagen ? { image: [imagen] } : {}),
          description: detalle || desc,
          brand: { "@type": "Brand", name: nombreMarca },
          offers: {
            "@type": "Offer",
            url,
            priceCurrency: "ARS",
            price: precio,
            ...(hay === null ? {} : { availability: `https://schema.org/${hay ? "InStock" : "OutOfStock"}` }),
          },
        };
        const meta =
          `<meta property="og:type" content="product">` +
          `<meta property="og:site_name" content="WiiGo · Estaciones de Bienestar">` +
          `<meta property="og:title" content="${esc(titulo)}">` +
          `<meta property="og:description" content="${esc(desc)}">` +
          `<meta property="og:url" content="${esc(url)}">` +
          (imagen ? `<meta property="og:image" content="${esc(imagen)}"><meta name="twitter:card" content="summary_large_image">` : "");

        cambiar(/<title>[^<]*<\/title>/, `<title>${esc(titulo)}</title>${meta}`);
        cambiar(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`);
        cambiar(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${esc(url)}">`);
        // `<` escapado: un texto de la ficha nunca puede cerrar el script.
        cambiar(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${JSON.stringify(datos).replace(/</g, "\\u003c")}</script>`);
        cambiar(
          /<p style="[^"]*">Cargando los productos…<\/p>/,
          `<div style="padding:40px 16px;text-align:center;color:#626a5e"><h1 style="font-size:20px">${esc(p.nombre)}</h1>` +
            `<p>${esc(nombreMarca)} · ${pesos(precio)}${hay === false ? " · Sin stock por ahora" : ""}</p>` +
            (detalle ? `<p>${esc(detalle)}</p>` : "") +
            `<p>Cargando la tienda…</p></div>`
        );
      } else if (!error) {
        ocultar();
      }
    } catch {
      // Sin vista previa: igual se ve la tienda.
    }
  }
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=600" } });
}
