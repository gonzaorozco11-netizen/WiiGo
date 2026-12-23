// La historia de Instagram de un combo, como imagen 1080×1920 (Gonzalo, 23/12).
// /api/historia-combo/<id_combo>?d=<0..2> — d elige uno de los 3 diseños
// (lib/historiaComboDiseno.tsx). No pide sesión: es lo mismo que ya se ve en la tienda.
import { ImageResponse } from "next/og";
import { getSupabaseServerClient } from "@/lib/supabase";
import { traerCombos } from "@/lib/combosServidor";
import { CANTIDAD_DISENOS_COMBO, disenoHistoriaCombo, fraseCombo, lineaGrupo, nombreCortoCombo } from "@/lib/historiaComboDiseno";
import { fotoSinFondo, recursosHistoria } from "@/lib/historiaOfertaRecursos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("No encontrado", { status: 404 });
  const d = Number(new URL(req.url).searchParams.get("d") ?? "0");
  const diseno = Number.isFinite(d) ? Math.abs(Math.trunc(d)) % CANTIDAD_DISENOS_COMBO : 0;

  const supabase = getSupabaseServerClient();
  const combo = (await traerCombos(supabase)).find((c) => c.id === id);
  if (!combo) return new Response("No encontrado", { status: 404 });

  const ids = [...new Set(combo.grupos.flatMap((g) => g.productos))];
  const { data: prods } = await supabase.from("productos").select("id_producto, nombre").in("id_producto", ids);
  const nombre = new Map((prods ?? []).map((p) => [p.id_producto as string, p.nombre as string]));
  const lineas = combo.grupos.map((g) => lineaGrupo(g.cantidad, g.productos.map((x) => nombre.get(x) ?? "").filter(Boolean)));

  // Lo propio sale como «WiiGo»: «dietética» nunca hacia los clientes.
  const marca = !combo.marca || /wiigo/i.test(combo.marca) ? "WiiGo" : combo.marca;
  const corto = nombreCortoCombo(combo.nombre);
  const [{ recursos, fuentes }, foto] = await Promise.all([recursosHistoria(), fotoSinFondo(combo.imagen)]);

  return new ImageResponse(
    disenoHistoriaCombo(diseno, { kicker: `Combo ${marca}`, nombre: corto, precio: combo.precio, efectivo: combo.precioEfectivo && combo.precioEfectivo < combo.precio ? combo.precioEfectivo : null, lineas, frase: fraseCombo(corto), foto }, recursos),
    { width: 1080, height: 1920, fonts: fuentes, headers: { "Cache-Control": "private, max-age=300" } }
  );
}
