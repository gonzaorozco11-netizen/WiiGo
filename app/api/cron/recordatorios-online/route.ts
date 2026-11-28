// Recordatorios por mail de los pedidos online listos que no vinieron a buscar
// (Gonzalo, 28/11): «tu pedido te espera» a las 3 h y «último día» el día que
// vence. Corre cada hora; si no hay nada, no manda nada. Ver
// recordarPedidosOnline en lib/pedidosOnline.ts.
import { getSupabaseServerClient } from "@/lib/supabase";
import { recordarPedidosOnline } from "@/lib/pedidosOnline";

export const maxDuration = 60;

function responder(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return responder({ error: "No autorizado" }, 401);
  try {
    const r = await recordarPedidosOnline(getSupabaseServerClient());
    return responder({ ok: !r.error, ...r });
  } catch (e) {
    console.error("Cron recordatorios de pedidos online:", e);
    return responder({ ok: false, error: (e as Error).message });
  }
}
