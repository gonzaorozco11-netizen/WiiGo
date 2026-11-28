// Saldo a favor (Gonzalo, 2026-11-28): cuando no hay cambio, el vuelto (o la
// parte suelta del vuelto) queda en la cuenta del cliente y se descuenta solo
// en su próxima compra.
//
//   · Es plata del cliente, NO puntos: cualquier producto, sin el tope del 10 %,
//     no vence. Sin regalo: se guarda lo justo.
//   · Solo con el «sí» del cliente y su DNI. Hasta $5.000 por vez.
//   · La caja cierra: ese efectivo entra al cajón y se queda («vuelto guardado»,
//     ver resumenTurno en app/(app)/turnos/actions.ts).
//   · Al usarlo, baja lo que se cobra (como los puntos canjeados) y queda en
//     ventas.saldo_favor_usado. A las marcas se les liquida el renglón entero.
//
// Tablas: sql/saldo-favor.sql.
import type { SupabaseClient } from "@supabase/supabase-js";

export const TOPE_VUELTO_GUARDADO = 5000;

/** La sugerencia: los billetes de $1.000 en mano y lo suelto a la cuenta (5.400 → 5.000 + 400). */
export function sugerirVuelto(vuelto: number): { efectivo: number; guardar: number } {
  const v = Math.max(0, Math.round(vuelto));
  const efectivo = Math.floor(v / 1000) * 1000;
  return { efectivo, guardar: v - efectivo };
}

export async function saldoDe(supabase: SupabaseClient, idCliente: string): Promise<number> {
  const { data } = await supabase.from("clientes").select("saldo_favor").eq("id_cliente", idCliente).maybeSingle();
  return Math.max(0, Number(data?.saldo_favor ?? 0));
}

/** Suma (+) o resta (−) y lo anota. Nunca deja el saldo negativo. Devuelve el saldo nuevo. */
export async function moverSaldo(
  supabase: SupabaseClient,
  p: { idCliente: string; monto: number; tipo: "VUELTO" | "USO" | "REINTEGRO" | "AJUSTE"; idVenta?: string | null; usuario?: string | null }
): Promise<{ error?: string; saldo?: number; movido?: number }> {
  const actual = await saldoDe(supabase, p.idCliente);
  const nuevo = Math.max(0, Math.round(actual + p.monto));
  const movido = nuevo - actual;
  if (movido === 0) return { saldo: actual, movido: 0 };
  const { error } = await supabase.from("clientes").update({ saldo_favor: nuevo }).eq("id_cliente", p.idCliente);
  if (error) return { error: /saldo_favor/.test(error.message) ? "Falta correr sql/saldo-favor.sql en Supabase." : "No se pudo guardar el saldo." };
  await supabase
    .from("saldo_favor_movimientos")
    .insert({ id_cliente: p.idCliente, id_venta: p.idVenta ?? null, tipo: p.tipo, monto: movido, saldo_nuevo: nuevo, usuario: p.usuario ?? null })
    .then(
      () => undefined,
      () => undefined
    );
  return { saldo: nuevo, movido };
}

/**
 * Descuenta del cliente el saldo que usó esta venta, una sola vez. Se llama al
 * quedar PAGADA (caja en efectivo, o confirmarCobro para QR/posnet/tótem): si
 * la venta se cancela antes de pagarse, el saldo no se toca.
 */
export async function aplicarUsoSaldo(supabase: SupabaseClient, idVenta: string, usuario?: string | null) {
  const { data: v } = await supabase.from("ventas").select("id_cliente, saldo_favor_usado").eq("id_venta", idVenta).maybeSingle();
  const usado = Number(v?.saldo_favor_usado ?? 0);
  if (!v?.id_cliente || !(usado > 0)) return;
  const { count } = await supabase.from("saldo_favor_movimientos").select("id_movimiento", { count: "exact", head: true }).eq("id_venta", idVenta).eq("tipo", "USO");
  if ((count ?? 0) > 0) return;
  await moverSaldo(supabase, { idCliente: v.id_cliente as string, monto: -usado, tipo: "USO", idVenta, usuario });
}

/** Si se anula una venta que usó saldo, el cliente lo recupera (una sola vez). */
export async function reintegrarSaldoUsado(supabase: SupabaseClient, idVenta: string, usuario?: string | null) {
  const { data: v } = await supabase.from("ventas").select("id_cliente, saldo_favor_usado").eq("id_venta", idVenta).maybeSingle();
  const usado = Number(v?.saldo_favor_usado ?? 0);
  if (!v?.id_cliente || !(usado > 0)) return;
  const { data: movs } = await supabase.from("saldo_favor_movimientos").select("tipo").eq("id_venta", idVenta);
  const tipos = (movs ?? []).map((m) => m.tipo as string);
  if (!tipos.includes("USO") || tipos.includes("REINTEGRO")) return;
  await moverSaldo(supabase, { idCliente: v.id_cliente as string, monto: usado, tipo: "REINTEGRO", idVenta, usuario });
}

/**
 * Valida cuánto vuelto se guarda: entre $1 y el vuelto, y hasta el tope.
 * Devuelve el monto redondeado o un error para mostrar.
 */
export function validarVueltoAGuardar(guardar: number, vuelto: number): { monto: number } | { error: string } {
  const g = Math.round(Number(guardar) || 0);
  if (g <= 0) return { monto: 0 };
  if (g > Math.round(vuelto)) return { error: "No se puede guardar más que el vuelto." };
  if (g > TOPE_VUELTO_GUARDADO) return { error: `A la cuenta van hasta $${TOPE_VUELTO_GUARDADO.toLocaleString("es-AR")} por vez.` };
  return { monto: g };
}
