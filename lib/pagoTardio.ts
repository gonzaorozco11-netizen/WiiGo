import type { SupabaseClient } from "@supabase/supabase-js";
import { anularOrdenMp } from "@/lib/mercadopago";

// Un pago de Mercado Pago que entra cuando el pedido ya se canceló (30/12).
//
// Pasó con la #272: el cliente pagó por transferencia, tardó 10 minutos en
// aprobarse y en el medio se canceló en el tótem. Entraron $28.400, pero no
// quedó la venta para la marca ni bajó el stock; apareció recién en el conteo.
//
// Se cuida en dos momentos:
//   1. Al cancelar: primero se anula el QR en Mercado Pago. Si ya hay un pago
//      en curso, el pedido NO se cancela: se registra solo cuando se aprueba.
//   2. Si igual entra un pago de un pedido cancelado, el aviso de Mercado Pago
//      lo reabre y lo registra como cualquier venta, marcado «A revisar».

export const AVISO_PAGO_EN_CURSO =
  "El cliente ya pagó y Mercado Pago lo está aprobando: no se cancela. La venta se registra sola cuando se apruebe (puede tardar unos minutos).";

/** Anula el QR del pedido, si tiene. Devuelve true si hay un pago hecho o en camino: en ese caso no hay que cancelar. */
export async function hayPagoEnCurso(supabase: SupabaseClient, idVenta: string): Promise<boolean> {
  const { data } = await supabase.from("ventas").select("medio_pago, estado, id_orden_mp").eq("id_venta", idVenta).maybeSingle();
  if (!data || data.estado !== "PENDIENTE_PAGO" || data.medio_pago !== "MERCADO_PAGO" || !data.id_orden_mp) return false;
  const r = await anularOrdenMp(data.id_orden_mp as string);
  return r === "PAGADA" || r === "EN_CURSO";
}

export type PedidoReabierto = { motivo: string | null; cancelada: string | null };

/**
 * Reabre un pedido cancelado porque Mercado Pago confirmó su pago. Devuelve
 * null si no estaba cancelado (lo normal). El cambio de estado es condicional:
 * si el aviso llega repetido, lo reabre uno solo. Con `id_pago` ya se había
 * cobrado y es otra cosa (una anulación): no se toca.
 */
export async function reabrirCancelada(supabase: SupabaseClient, idVenta: string): Promise<PedidoReabierto | null> {
  const { data: antes } = await supabase
    .from("ventas")
    .select("estado, motivo_cancelacion, fecha_cancelacion")
    .eq("id_venta", idVenta)
    .maybeSingle();
  if (antes?.estado !== "CANCELADA") return null;
  const { data } = await supabase
    .from("ventas")
    .update({ estado: "PENDIENTE_PAGO", motivo_cancelacion: null, fecha_cancelacion: null })
    .eq("id_venta", idVenta)
    .eq("estado", "CANCELADA")
    .eq("medio_pago", "MERCADO_PAGO")
    .is("id_pago", null)
    .select("id_venta")
    .maybeSingle();
  if (!data) return null;
  return { motivo: (antes.motivo_cancelacion as string | null) ?? null, cancelada: (antes.fecha_cancelacion as string | null) ?? null };
}

/** Deja escrito qué pasó con el pago tardío, y si no se pudo registrar vuelve a cancelar el pedido. */
export async function anotarPagoTardio(supabase: SupabaseClient, idVenta: string, reabierto: PedidoReabierto, error: string | null) {
  const { data: v } = await supabase
    .from("ventas")
    .select("numero, fecha, total, terminal, id_local, a_revisar")
    .eq("id_venta", idVenta)
    .maybeSingle();
  if (!v) return;

  if (error) {
    await supabase
      .from("ventas")
      .update({
        estado: "CANCELADA",
        motivo_cancelacion: reabierto.motivo,
        fecha_cancelacion: reabierto.cancelada,
        a_revisar: `Mercado Pago cobró este pedido después de cancelado y NO se pudo registrar como venta (${error}). Falta registrarla o devolver la plata.`,
      })
      .eq("id_venta", idVenta)
      .eq("estado", "PENDIENTE_PAGO");
    return;
  }

  // ¿Lo volvió a pagar en otro pedido? (la #200 y la #201: la misma barrita, dos pagos)
  const desde = new Date(v.fecha as string);
  const { data: otras } = await supabase
    .from("ventas")
    .select("numero")
    .eq("id_local", v.id_local)
    .eq("estado", "PAGADA")
    .eq("total", v.total)
    .neq("id_venta", idVenta)
    .gte("fecha", desde.toISOString())
    .lte("fecha", new Date(desde.getTime() + 20 * 60 * 1000).toISOString())
    .limit(1);
  const texto =
    "El pago entró después de que se cancelara el pedido, y se registró solo." +
    (otras?.length
      ? ` Puede ser un pago doble: la venta #${otras[0].numero} es por el mismo monto. Si se llevó uno solo, devolvele este.`
      : " Fijate que el cliente se haya llevado el producto.");
  await supabase
    .from("ventas")
    .update({ a_revisar: v.a_revisar ? `${texto} ${v.a_revisar}` : texto })
    .eq("id_venta", idVenta);
}
