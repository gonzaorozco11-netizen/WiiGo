// Los lunes cada agente de la oficina estudia las noticias de su tema (lib/oficinaAprende.ts).
// Son ocho consultas a la IA: si en dos semanas no se pidió nada, no estudian, para no gastar.
import { getSupabaseServerClient } from "@/lib/supabase";
import { hayClaveIA } from "@/lib/ia";
import { estudiar } from "@/lib/oficinaAprende";
import { AGENTES } from "@/lib/oficinaAgentes";

export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "No autorizado" }, { status: 401 });
  const supabase = getSupabaseServerClient();
  const { count } = await supabase.from("oficina_tareas").select("id_tarea", { count: "exact", head: true }).gte("creado", new Date(Date.now() - 14 * 86400000).toISOString());
  if (!count || !hayClaveIA()) return Response.json({ ok: true, estudiaron: 0 });
  let anotaron = 0;
  for (const a of AGENTES) {
    try {
      anotaron += (await estudiar(supabase, a.id)).length;
    } catch (e) {
      console.error(`[oficina] ${a.nombre} no pudo estudiar: ${e instanceof Error ? e.message : e}`);
    }
  }
  return Response.json({ ok: true, estudiaron: AGENTES.length, anotaron });
}
