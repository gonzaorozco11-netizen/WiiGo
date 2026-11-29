// Qué hace el cliente con su historia de Instagram: compartir o guardar
// (components/HistoriaCompraApp.tsx). Sirve para saber qué formato gusta más y
// para mostrar en «Historias» cuál subió. Público como el comprobante: solo
// anota, y solo para una venta pagada que existe.
import { getSupabaseServerClient } from "@/lib/supabase";
import { FORMATOS_HISTORIA } from "@/lib/historiasFormatos";

export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  const idVenta = String(b.idVenta ?? "");
  const formato = String(b.formato ?? "");
  const accion = b.accion === "GUARDAR" ? "GUARDAR" : "COMPARTIR";
  // El @ de Instagram que escribió (28/11): con eso los chicos lo encuentran en «Historias».
  const instagram =
    String(b.instagram ?? "")
      .trim()
      .replace(/^@+/, "")
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, "")
      .slice(0, 30) || null;
  if (!/^[0-9a-f-]{36}$/i.test(idVenta) || !FORMATOS_HISTORIA.some((f) => f.clave === formato)) return new Response(null, { status: 400 });
  const supabase = getSupabaseServerClient();
  const { data: venta } = await supabase.from("ventas").select("estado").eq("id_venta", idVenta).maybeSingle();
  if (venta?.estado !== "PAGADA") return new Response(null, { status: 404 });
  const { error } = await supabase.from("historias_eventos").insert({ id_venta: idVenta, formato, accion, instagram });
  // Sin la columna (sql/historias-instagram.sql sin correr la parte nueva), se anota igual sin el @.
  if (error && /instagram/.test(error.message)) await supabase.from("historias_eventos").insert({ id_venta: idVenta, formato, accion });
  return new Response(null, { status: 204 });
}
