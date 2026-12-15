// El mail a las marcas el día antes de la entrega (15/12).
//
// Corre todas las tardes a las 18 de Argentina (21:00 UTC, ver vercel.json).
// Solo manda si mañana es día de recepción y la marca tiene algo para traer
// (o un envío mandado). No repite: ver lib/avisoEntrega.ts.
import { avisarEntregaDeManana } from "@/lib/avisoEntrega";

export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(JSON.stringify({ error: "No autorizado" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const resultado = await avisarEntregaDeManana();
  console.log("Cron aviso de entrega:", resultado);
  return new Response(JSON.stringify({ ok: true, ...resultado }), { headers: { "content-type": "application/json" } });
}
