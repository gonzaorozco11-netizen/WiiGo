// El pedido semanal a Alifrut (15/12): lo arma el sistema los lunes a las 9 de Argentina
// (12:00 UTC, ver vercel.json) y le avisa a Gonzalo por mail para que lo autorice.
// Ver lib/pedidoSemanal.ts.
import { armarPedidoSemanal } from "@/lib/pedidoSemanal";
import { mandarResumenVencimientos } from "@/lib/vencimientosMail";

export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(JSON.stringify({ error: "No autorizado" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const resultado = await armarPedidoSemanal();
  console.log("Cron pedido semanal:", resultado);
  // Los lunes también va el mail de lo que está por vencer (16/12). Si falla, el pedido igual quedó.
  const vencimientos = await mandarResumenVencimientos().catch((e) => ({ enviado: false, motivo: String(e) }));
  console.log("Cron vencimientos:", vencimientos);
  return new Response(JSON.stringify({ ok: true, ...resultado, vencimientos }), { headers: { "content-type": "application/json" } });
}
