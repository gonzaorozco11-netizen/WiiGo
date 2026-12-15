import { getSupabaseServerClient } from "@/lib/supabase";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica } from "@/lib/urlPublica";
import { fechaHoraArgentina } from "@/lib/horarios";
import { leerDias, DIAS_SEMANA } from "@/lib/recepcion";
import { vendidoParaReponer, totalParaTraer } from "@/lib/reponerVendido";
import { ESTADOS_ABIERTOS } from "@/lib/estadosOrden";

// El mail del día antes de la entrega (Gonzalo, 15/12).
//
// Corre todas las tardes (vercel.json). Si mañana es día de recepción, a cada
// marca con algo para traer le llega «mañana es la entrega, tenés N para
// traer», con el botón a «Qué traer». Si ya mandó el envío, el recordatorio es
// otro: «llevá tu remito».
//
// A quien no tiene nada para traer ni nada mandado no le llega nada: un mail
// que no pide nada enseña a no abrir los que sí.
//
// No se repite: queda anotado en avisos_enviados (tipo «entrega», referencia =
// la fecha de la entrega) y si el cron corre dos veces no sale otro.

const TIPO = "entrega";

export async function avisarEntregaDeManana(): Promise<{ manana: string | null; mandados: number; salteados: number; errores: number }> {
  const supabase = getSupabaseServerClient();
  const hoy = fechaHoraArgentina();
  const resultado = { manana: null as string | null, mandados: 0, salteados: 0, errores: 0 };

  const [{ data: config }, { data: locales }] = await Promise.all([
    supabase
      .from("configuracion")
      .select("parametro, valor")
      .in("parametro", ["RECEPCION_DIAS", "RECEPCION_HORA_DESDE", "RECEPCION_HORA_HASTA"]),
    supabase.from("locales").select("id_local, direccion").eq("estado", "ACTIVO").limit(1),
  ]);
  const cfg = new Map((config ?? []).map((c) => [c.parametro as string, c.valor as string]));
  const dias = leerDias(cfg.get("RECEPCION_DIAS"));
  const diaManana = (hoy.diaSemanaISO % 7) + 1;
  if (!dias.includes(diaManana)) return resultado;

  const local = (locales ?? [])[0];
  if (!local) return resultado;
  const idLocal = local.id_local as string;
  const direccion = (local.direccion as string | null) ?? null;

  const fechaManana = new Date(new Date(`${hoy.fecha}T12:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
  resultado.manana = fechaManana;
  const [, mes, dia] = fechaManana.split("-");
  const nombreDia = DIAS_SEMANA.find((d) => d.iso === diaManana)?.largo ?? "mañana";
  const horario = `${cfg.get("RECEPCION_HORA_DESDE") ?? "09:00"} a ${cfg.get("RECEPCION_HORA_HASTA") ?? "12:00"}`;
  const cuando = `${nombreDia} ${Number(dia)}/${Number(mes)}, de ${horario} h`;

  const { data: marcas, error } = await supabase
    .from("marcas")
    .select("id_marca, nombre, avisos_mails")
    .eq("estado", "ACTIVA");
  if (error) return resultado;

  // Lo ya avisado para esta entrega, para no mandar dos veces.
  const { data: yaAvisadas } = await supabase
    .from("avisos_enviados")
    .select("id_marca")
    .eq("tipo", TIPO)
    .eq("referencia", fechaManana)
    .eq("ok", true);
  const avisadas = new Set((yaAvisadas ?? []).map((a) => a.id_marca as string));

  const base = baseUrlPublica();
  const url = `${base}/portal/reponer`;

  for (const m of marcas ?? []) {
    const idMarca = m.id_marca as string;
    const mails = ((m.avisos_mails as string[] | null) ?? []).filter(Boolean);
    if (mails.length === 0 || avisadas.has(idMarca)) {
      resultado.salteados++;
      continue;
    }

    try {
      const [vendido, { data: abiertas }] = await Promise.all([
        vendidoParaReponer(supabase, idMarca, idLocal),
        supabase
          .from("ordenes_reposicion")
          .select("id_orden, total_unidades")
          .eq("id_marca", idMarca)
          .eq("id_local", idLocal)
          .in("estado", [...ESTADOS_ABIERTOS, "PROPUESTA"])
          .limit(1),
      ]);
      const traer = totalParaTraer(vendido);
      const mandado = (abiertas ?? [])[0];
      if (traer === 0 && !mandado) {
        resultado.salteados++;
        continue;
      }

      const nombre = (m.nombre as string) ?? "tu marca";
      let asunto: string;
      let html: string;
      let texto: string;
      if (mandado) {
        const u = (mandado.total_unidades as number) ?? 0;
        asunto = `Mañana es la entrega en WiiGo: llevá tu remito`;
        html = plantilla({
          titulo: "Mañana es la entrega",
          bajada: `${nombre} · ${cuando}`,
          destacado: `${u} ${u === 1 ? "unidad" : "unidades"}`,
          detalle: [
            "Ya mandaste el envío. Llevá el remito (lo ves en «Mis entregas»).",
            direccion ? `Dirección: <strong>${direccion}</strong>` : "",
          ].filter(Boolean),
          franja: {
            titulo: "Al entregar se firma",
            texto: "Quien lleva la mercadería firma en la tablet del local con su nombre y apellido. Lo que contamos y las firmas te quedan en «Mis entregas».",
          },
          boton: { texto: "Ver mi remito", url },
          base,
        });
        texto = `Mañana es la entrega en WiiGo (${cuando}). Ya mandaste ${u} unidades: llevá el remito. ${url}`;
      } else {
        asunto = `Mañana es la entrega en WiiGo: tenés ${traer} para traer`;
        html = plantilla({
          titulo: "Mañana es la entrega",
          tono: "ambar",
          bajada: `${nombre} · ${cuando}`,
          destacado: `${traer} para traer`,
          detalle: [
            "Es lo que se vendió de lo tuyo y todavía no repusiste.",
            direccion ? `Dirección: <strong>${direccion}</strong>` : "",
          ].filter(Boolean),
          franja: {
            titulo: "Un toque y listo",
            texto: "Entrá a «Qué traer», revisá las cantidades y tocá «Lo llevo así». Sale el remito para llevar.",
          },
          boton: { texto: "Ver qué traer", url },
          base,
        });
        texto = `Mañana es la entrega en WiiGo (${cuando}). Tenés ${traer} unidades para traer. Entrá a ${url}, revisá y tocá «Lo llevo así».`;
      }

      const r = await enviarMail({ para: mails, asunto, html, texto });
      await supabase.from("avisos_enviados").insert({
        id_marca: idMarca,
        tipo: TIPO,
        referencia: fechaManana,
        asunto,
        destinatarios: mails,
        ok: r.ok,
        error: r.error,
      });
      if (r.ok) resultado.mandados++;
      else resultado.errores++;
    } catch {
      resultado.errores++;
    }
  }

  return resultado;
}
