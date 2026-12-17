import { getSupabaseServerClient } from "@/lib/supabase";
import { fechaHoraArgentina } from "@/lib/horarios";
import { proximosPagos, pesosAgenda, type ItemAgenda } from "@/lib/agenda";
import { estadoVencimientos, grupoDe } from "@/lib/vencimientos";
import { leerAtajos, parametroAtajos } from "@/lib/atajos";

export type DatoAtajo = { badge: number | null; detalle: string | null; urgente: boolean };

export type DatosAtajos = {
  claves: string[];
  datos: Record<string, DatoAtajo>;
  /** Pagos y cobros de acá a 7 días, con lo atrasado primero. */
  proximos: ItemAgenda[];
  sinSqlAgenda: boolean;
};

/**
 * Lo que necesitan los atajos del Inicio: cuáles eligió y el dato del momento de
 * los que no salen del tablero (pagos, vencimientos, pedidos online). Todo en
 * paralelo y sin tirar: si algo falla, el atajo queda con su texto de siempre.
 */
export async function armarDatosAtajos(idUsuario: string): Promise<DatosAtajos> {
  const supabase = getSupabaseServerClient();
  const hoy = fechaHoraArgentina().fecha;
  const [cfg, prox, venc, online] = await Promise.all([
    supabase.from("configuracion").select("valor").eq("parametro", parametroAtajos(idUsuario)).maybeSingle(),
    proximosPagos(supabase, hoy, 7).catch(() => ({ pendientes: [] as ItemAgenda[], sinSql: true })),
    estadoVencimientos(supabase).catch(() => null),
    supabase.from("pedidos_online").select("estado").in("estado", ["NUEVO", "ARMANDO", "LISTO"]),
  ]);

  const datos: Record<string, DatoAtajo> = {};
  const pend = prox.pendientes;
  if (pend.length) {
    const atras = pend.filter((p) => p.fecha < hoy).length;
    const pagar = pend.filter((p) => p.tipo === "PAGO").reduce((a, p) => a + (p.monto ?? 0), 0);
    datos.agenda = {
      badge: pend.length,
      detalle: atras ? `${atras} ${atras === 1 ? "atrasado" : "atrasados"}${pend.length > atras ? ` · ${pend.length - atras} esta semana` : ""}` :pagar ? `${pesosAgenda(pagar)} a pagar esta semana` : `${pend.length} esta semana`,
      urgente: atras > 0 || pend.some((p) => p.fecha === hoy),
    };
  }
  if (venc) {
    const vencidos = venc.filter((p) => grupoDe(p) === "VENCIDO").length;
    const mes = venc.filter((p) => grupoDe(p) === "MES").length;
    if (vencidos + mes) datos.vencimientos = { badge: vencidos + mes, detalle: vencidos ? `${vencidos} ya vencidos en la góndola` : `${mes} vencen este mes`, urgente: vencidos > 0 };
  }
  const ped = (online.data ?? []) as { estado: string }[];
  if (ped.length) {
    const nuevos = ped.filter((p) => p.estado === "NUEVO").length;
    datos["pedidos-online"] = { badge: ped.length, detalle: nuevos ? `${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"} sin preparar` : `${ped.length} para preparar o entregar`, urgente: nuevos > 0 };
  }

  return { claves: leerAtajos(cfg.data?.valor as string | undefined), datos, proximos: pend, sinSqlAgenda: prox.sinSql };
}
