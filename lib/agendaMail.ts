import type { SupabaseClient } from "@supabase/supabase-js";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica } from "@/lib/urlPublica";
import { leerMailsResumen, PARAMETRO_MAILS_RESUMEN } from "@/lib/resumenTurno";
import { proximosPagos, pesosAgenda, sumarDiasAgenda } from "@/lib/agenda";

/**
 * Aviso de pagos y cobros (17/12, «que el sistema me alerte para no olvidarme»):
 * cada mañana, si algo vence HOY o en 3 DÍAS, o quedó atrasado, un mail al Dueño.
 * Lo corre el cron diario de cargos recurrentes. Si no hay nada, no manda. Nunca tira.
 */
export async function avisarAgenda(supabase: SupabaseClient, hoy: string): Promise<string> {
  try {
    const { pendientes, sinSql } = await proximosPagos(supabase, hoy, 3);
    if (sinSql && !pendientes.length) return "agenda: falta sql";
    const en3 = sumarDiasAgenda(hoy, 3);
    // Atrasados, solo lo que cargó él (echeq, pagos): el canon impago ya tiene sus avisos y no
    // queremos un mail todos los días por lo mismo.
    const atrasados = pendientes.filter((p) => p.fecha < hoy && p.origen === "AGENDA");
    const deHoy = pendientes.filter((p) => p.fecha === hoy);
    const de3 = pendientes.filter((p) => p.fecha === en3);
    if (!atrasados.length && !deHoy.length && !de3.length) return "agenda: nada para avisar";

    const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_MAILS_RESUMEN).maybeSingle();
    const mails = leerMailsResumen(data?.valor as string | undefined);
    if (!mails.length) return "agenda: sin mails";

    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const lista = (titulo: string, ps: typeof pendientes) =>
      ps.length
        ? `<p style="margin:14px 0 4px"><b>${titulo}</b></p><ul style="margin:0;padding-left:18px">` +
          ps.map((p) => `<li>${p.tipo === "COBRO" ? "Cobrar" : "Pagar"}: ${esc(p.titulo)} — <b>${pesosAgenda(p.monto)}</b></li>`).join("") +
          "</ul>"
        : "";
    const pagarHoy = deHoy.filter((p) => p.tipo === "PAGO").reduce((a, p) => a + (p.monto ?? 0), 0);
    const asunto = deHoy.length
      ? `Hoy: ${deHoy.map((p) => p.titulo).slice(0, 2).join(", ")}${deHoy.length > 2 ? "…" : ""}`
      : de3.length
        ? `En 3 días: ${de3.map((p) => p.titulo).slice(0, 2).join(", ")}${de3.length > 2 ? "…" : ""}`
        : `${atrasados.length} ${atrasados.length === 1 ? "pago atrasado" : "pagos atrasados"}`;
    const base = baseUrlPublica();
    const url = `${base}/agenda`;
    await enviarMail({
      para: mails,
      asunto,
      html: plantilla({
        base,
        tono: "ambar",
        titulo: "Pagos y cobros",
        bajada: pagarHoy ? `Hoy tiene que haber ${pesosAgenda(pagarHoy)} en el banco.` : "Para que no se te pase nada.",
        destacado: deHoy.length ? `${deHoy.length} hoy` : de3.length ? `${de3.length} en 3 días` : `${atrasados.length} atrasados`,
        destacadoChico: true,
        cuerpo: lista("🔴 Atrasados", atrasados) + lista("Hoy", deHoy) + lista("En 3 días", de3),
        boton: { texto: "Ver el calendario", url },
        pie: "Te llega porque tu mail está en Configuración → Ventas por mail. WiiGo, Mendoza",
      }),
      texto: `${asunto}. Miralo acá: ${url}`,
    });
    return `agenda: mail (${atrasados.length} atrasados, ${deHoy.length} hoy, ${de3.length} en 3 días)`;
  } catch (e) {
    return `agenda: error ${e instanceof Error ? e.message : String(e)}`;
  }
}
