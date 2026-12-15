// El pedido semanal a Alifrut (15/12): lo arma el sistema los lunes a las 9 de Argentina
// (12:00 UTC, ver vercel.json) y le avisa a Gonzalo por mail para que lo autorice.
// Ver lib/pedidoSemanal.ts.
import { armarPedidoSemanal } from "@/lib/pedidoSemanal";

export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(JSON.stringify({ error: "No autorizado" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const resultado = await armarPedidoSemanal();
  console.log("Cron pedido semanal:", resultado);
  return new Response(JSON.stringify({ ok: true, ...resultado }), { headers: { "content-type": "application/json" } });
}
