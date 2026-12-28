import type { SupabaseClient } from "@supabase/supabase-js";
import { cuentaDeMarca, marcasCanonVencido } from "@/lib/abonoMarcas";

/**
 * Pagos y cobros con fecha (Gonzalo, 17/12): «emití 5 echeq, que el sistema me
 * avise para no olvidarme», y ver el mes en un calendario.
 *
 * Junta tres fuentes, sin duplicar nada:
 *   - agenda_pagos: lo que carga él (echeq, impuestos, cobros sueltos);
 *   - gastos_recurrentes: los gastos fijos con su día del mes (contador, community…);
 *   - el canon de cada marca, con lo que ya pagó (cuentaDeMarca).
 */

export type OrigenAgenda = "AGENDA" | "FIJO" | "CANON";

export type ItemAgenda = {
  id: string;
  origen: OrigenAgenda;
  tipo: "PAGO" | "COBRO";
  titulo: string;
  aQuien: string | null;
  monto: number | null;
  /** YYYY-MM-DD */
  fecha: string;
  hecho: boolean;
  medio: string | null;
  numero: string | null;
  cuota: number | null;
  cuotas: number | null;
  /** Al marcarlo pagado se anota solo como gasto. */
  esGasto: boolean;
  comprobantePath: string | null;
  nota: string | null;
  /** Dónde se resuelve, si no es de la agenda. */
  href: string | null;
  /** El día que se cargó (YYYY-MM-DD, hora argentina). Solo lo cargado a mano. */
  cargado?: string | null;
};

function itemDeAgenda(r: Record<string, unknown>): ItemAgenda {
  return {
    id: r.id_item as string,
    origen: "AGENDA",
    tipo: r.tipo as "PAGO" | "COBRO",
    titulo: r.titulo as string,
    aQuien: (r.a_quien as string | null) ?? null,
    monto: r.monto == null ? null : Number(r.monto),
    fecha: String(r.fecha).slice(0, 10),
    hecho: r.estado === "HECHO",
    medio: (r.medio as string | null) ?? null,
    numero: (r.numero as string | null) ?? null,
    cuota: (r.cuota as number | null) ?? null,
    cuotas: (r.cuotas as number | null) ?? null,
    esGasto: Boolean(r.id_categoria),
    comprobantePath: (r.comprobante_path as string | null) ?? null,
    nota: (r.nota as string | null) ?? null,
    href: null,
    // La base guarda en UTC: tres horas menos es la fecha de acá.
    cargado: r.creado_el ? new Date(new Date(String(r.creado_el)).getTime() - 3 * 3600000).toISOString().slice(0, 10) : null,
  };
}

/**
 * Los pagos cargados a mano, pendientes, que vencen después de `despuesDe` (Gonzalo, 28/12):
 * los echeq de enero a marzo no se veían en diciembre porque la pantalla traía solo su mes.
 */
export async function pagosMasAdelante(supabase: SupabaseClient, despuesDe: string): Promise<ItemAgenda[]> {
  const { data, error } = await supabase.from("agenda_pagos").select("*").eq("tipo", "PAGO").eq("estado", "PENDIENTE").gt("fecha", despuesDe).order("fecha").limit(200);
  return error ? [] : (data ?? []).map(itemDeAgenda);
}

export const FALTA_SQL_AGENDA = "Falta correr sql/agenda-pagos.sql en Supabase (SQL Editor → New query → pegar → Run).";

function sumarDias(iso: string, dias: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export { sumarDias as sumarDiasAgenda };

function ultimoDiaDelMes(periodo: string) {
  const [a, m] = periodo.split("-").map(Number);
  return new Date(a, m, 0).getDate();
}

/** Los meses (YYYY-MM) que toca un rango. */
function mesesDe(desde: string, hasta: string) {
  const out: string[] = [];
  let p = desde.slice(0, 7);
  while (p <= hasta.slice(0, 7)) {
    out.push(p);
    const [a, m] = p.split("-").map(Number);
    p = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
  }
  return out;
}

/**
 * Todo lo que hay entre `desde` y `hasta` (inclusive), más lo atrasado: pendiente
 * de antes de `desde` cuando el rango llega a hoy. `sinSql` = falta la tabla.
 */
export async function cargarAgenda(
  supabase: SupabaseClient,
  desde: string,
  hasta: string,
  hoy: string
): Promise<{ items: ItemAgenda[]; atrasados: ItemAgenda[]; sinSql: boolean }> {
  const incluyeHoy = hoy >= desde && hoy <= hasta;
  const [agendaRes, atrasadosRes, fijosRes, recMarcaRes] = await Promise.all([
    supabase.from("agenda_pagos").select("*").gte("fecha", desde).lte("fecha", hasta).neq("estado", "ANULADO").order("fecha"),
    incluyeHoy
      ? supabase.from("agenda_pagos").select("*").lt("fecha", desde).eq("estado", "PENDIENTE").order("fecha")
      : Promise.resolve({ data: [], error: null }),
    supabase.from("gastos_recurrentes").select("id_recurrente, descripcion, monto_estimado, dia_mes, ultimo_mes_cargado, lleva_iva").eq("activo", true),
    supabase.from("cargos_recurrentes_marca").select("id_marca, recurrencia").eq("activo", true),
  ]);
  const sinSql = Boolean(agendaRes.error);

  const items: ItemAgenda[] = sinSql ? [] : (agendaRes.data ?? []).map(itemDeAgenda);
  const atrasados: ItemAgenda[] = sinSql ? [] : (atrasadosRes.data ?? []).map(itemDeAgenda);

  // Gastos fijos: uno por mes, en su día. Hecho = ya se cargó ese mes. Se pagan a mes vencido
  // (el del 10 de diciembre es lo de noviembre, Gonzalo 17/12). Un mes marcado sin gasto anotado
  // es uno que no se cobró (el contador no cobró noviembre): no se muestra.
  const { data: gastosRango } = await supabase
    .from("gastos")
    .select("descripcion, fecha")
    .gte("fecha", `${desde}T00:00:00`)
    .lte("fecha", `${hasta}T23:59:59`)
    .limit(2000);
  const MESES_NOMBRE = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  for (const periodo of mesesDe(desde, hasta)) {
    for (const g of fijosRes.data ?? []) {
      const dia = Math.min(Number(g.dia_mes) || 1, ultimoDiaDelMes(periodo));
      const fecha = `${periodo}-${String(dia).padStart(2, "0")}`;
      if (fecha < desde || fecha > hasta) continue;
      const neto = Number(g.monto_estimado) || 0;
      const hecho = String(g.ultimo_mes_cargado ?? "").slice(0, 7) >= periodo;
      const anotado = (gastosRango ?? []).some((x) => String(x.descripcion ?? "").startsWith(g.descripcion as string) && String(x.fecha).slice(0, 7) === periodo);
      if (hecho && !anotado) continue;
      const mesAnterior = MESES_NOMBRE[(Number(periodo.slice(5, 7)) + 10) % 12];
      items.push({
        id: `fijo-${g.id_recurrente}-${periodo}`,
        origen: "FIJO",
        tipo: "PAGO",
        titulo: g.descripcion as string,
        aQuien: null,
        monto: neto ? Math.round(neto * (g.lleva_iva ? 1.21 : 1)) : null,
        fecha,
        hecho,
        medio: null,
        numero: null,
        cuota: null,
        cuotas: null,
        esGasto: true,
        comprobantePath: null,
        nota: `Lo de ${mesAnterior}`,
        href: "/gastos-ingresos",
      });
    }
  }

  // El canon de las marcas: vence el 5 del mes siguiente; hecho = ya lo pagaron.
  const idsMarca = [...new Set((recMarcaRes.data ?? []).filter((r) => r.recurrencia === "MENSUAL").map((r) => r.id_marca as string))];
  if (idsMarca.length) {
    const { data: marcas } = await supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca);
    const nombre = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
    const vencidas = await marcasCanonVencido(supabase);
    const cuentas = await Promise.all(idsMarca.map((id) => cuentaDeMarca(supabase, id, hoy, vencidas).then((c) => ({ id, c }))));
    for (const { id, c } of cuentas) {
      for (const cargo of c.cargos) {
        if (!cargo.esAbono) continue;
        const debe = Math.round((cargo.importe - cargo.pagado) * 100) / 100;
        const item: ItemAgenda = {
          id: `canon-${id}-${cargo.periodo}`,
          origen: "CANON",
          tipo: "COBRO",
          titulo: `Canon ${nombre.get(id) ?? "marca"}`,
          aQuien: nombre.get(id) ?? null,
          monto: cargo.estado === "PAGADO" ? cargo.importe : debe,
          fecha: cargo.vence,
          hecho: cargo.estado === "PAGADO",
          medio: null,
          numero: null,
          cuota: null,
          cuotas: null,
          esGasto: false,
          comprobantePath: null,
          nota: cargo.concepto,
          href: "/marcas",
        };
        if (cargo.vence >= desde && cargo.vence <= hasta) items.push(item);
        else if (incluyeHoy && cargo.vence < desde && !item.hecho) atrasados.push(item);
      }
    }
  }

  items.sort((a, b) => a.fecha.localeCompare(b.fecha) || Number(a.hecho) - Number(b.hecho));
  atrasados.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return { items, atrasados, sinSql };
}

/** Lo pendiente de hoy a `dias` días (para el Inicio y el mail), con lo atrasado primero. */
export async function proximosPagos(supabase: SupabaseClient, hoy: string, dias = 7) {
  // Desde el 1.º del mes: así un gasto fijo de este mes que se pasó también cuenta como atrasado.
  const { items, atrasados, sinSql } = await cargarAgenda(supabase, `${hoy.slice(0, 7)}-01`, sumarDias(hoy, dias), hoy);
  const pend = items.filter((i) => !i.hecho);
  return { pendientes: [...atrasados, ...pend.filter((i) => i.fecha < hoy), ...pend.filter((i) => i.fecha >= hoy)], sinSql };
}

export function pesosAgenda(v: number | null) {
  return v == null ? "sin monto" :`$${Math.round(v).toLocaleString("es-AR")}`;
}
