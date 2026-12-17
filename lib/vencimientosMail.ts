import { getSupabaseServerClient } from "@/lib/supabase";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica } from "@/lib/urlPublica";
import { leerMailsResumen, PARAMETRO_MAILS_RESUMEN } from "@/lib/resumenTurno";
import { estadoVencimientos, grupoDe, textoLote } from "@/lib/vencimientos";

/**
 * Los lunes (con el pedido semanal, 16/12): mail con lo vencido y lo que vence este mes
 * y en 2 meses, para decidir ofertas. Si no hay nada, no manda.
 */
export async function mandarResumenVencimientos(): Promise<{ enviado: boolean; motivo: string }> {
  const supabase = getSupabaseServerClient();
  const venc = await estadoVencimientos(supabase);
  if (!venc) return { enviado: false, motivo: "falta sql" };
  const vencidos = venc.filter((p) => grupoDe(p) === "VENCIDO");
  const mes = venc.filter((p) => grupoDe(p) === "MES");
  const dos = venc.filter((p) => grupoDe(p) === "DOS");
  if (!vencidos.length && !mes.length && !dos.length) return { enviado: false, motivo: "nada por vencer" };
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_MAILS_RESUMEN).maybeSingle();
  const mails = leerMailsResumen(data?.valor as string | undefined);
  if (!mails.length) return { enviado: false, motivo: "sin mails" };

  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const lista = (titulo: string, ps: typeof venc) =>
    ps.length
      ? `<p style="margin:14px 0 4px"><b>${titulo}</b></p><ul style="margin:0;padding-left:18px">` +
        ps.map((p) => `<li>${esc(p.nombre)} · ${esc(p.marca)} — ${esc(textoLote(p.lotes[0]))}</li>`).join("") +
        "</ul>"
      : "";
  const base = baseUrlPublica();
  const url = `${base}/vencimientos`;
  const asunto = vencidos.length ? `${vencidos.length} vencidos en la góndola y ${mes.length} vencen este mes` : `${mes.length} productos vencen este mes`;
  await enviarMail({
    para: mails,
    asunto,
    html: plantilla({
      base,
      tono: "ambar",
      titulo: "Productos por vencer",
      bajada: "Para sacarlos de la góndola o hacer ofertas.",
      destacado: `${vencidos.length + mes.length} esta semana`,
      destacadoChico: true,
      cuerpo: lista("⛔ Ya vencidos", vencidos) + lista("🔴 Vencen este mes", mes) + lista("🟠 Vencen en 2 meses", dos),
      boton: { texto: "Ver «Por vencer»", url },
      pie: "Te llega porque tu mail está en Configuración → Ventas por mail. WiiGo, Mendoza",
    }),
    texto: `${asunto}. Mirá la lista acá: ${url}`,
  });
  return { enviado: true, motivo: "ok" };
}
