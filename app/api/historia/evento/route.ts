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
  if (!/^[0-9a-f-]{36}$/i.test(idVenta) || !FORMATOS_HISTORIA.some((f) => f.clave === formato)) return new Response(null, { status: 400 });
  const supabase = getSupabaseServerClient();
  const { data: venta } = await supabase.from("ventas").select("estado").eq("id_venta", idVenta).maybeSingle();
  if (venta?.estado !== "PAGADA") return new Response(null, { status: 404 });
  await supabase.from("historias_eventos").insert({ id_venta: idVenta, formato, accion });
  return new Response(null, { status: 204 });
}
