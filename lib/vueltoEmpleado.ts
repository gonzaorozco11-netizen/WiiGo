// Vuelto de su plata (Gonzalo, 2026-12-04): no había cambio en la caja y el
// operativo le dio el vuelto al cliente de su bolsillo.
//
//   · Se anota en la venta, a nombre de QUIEN COBRA (nunca de otro): la
//     plata del cliente se queda entera en el cajón, así que el cierre la
//     espera («Vuelto que pusieron de su plata», resumenTurno en
//     app/(app)/turnos/actions.ts). Sin anotarlo, la caja da sobrante.
//   · Nunca más que el vuelto de esa venta: no es un adelanto ni un préstamo.
//   · Al Dueño le queda la tarea «Devolverle $X a …» (lib/tablero.ts) hasta
//     que toca «Ya se lo transferí» en Turnos.
//   · Se puede marcar después desde Turnos (marcarVueltoEmpleado): si el
//     vuelto había quedado en la cuenta del cliente, se le saca el saldo.
//
// Columnas: sql/vuelto-empleado.sql.
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";

export const AVISO_FALTA_SQL_VUELTO_EMPLEADO = "Falta correr sql/vuelto-empleado.sql en Supabase.";
export const faltaSqlVueltoEmpleado = (mensaje: string) => /vuelto_empleado/.test(mensaje);

/** Quién está cobrando: el vuelto de su plata queda a su nombre. */
export async function quienCobra(): Promise<{ idUsuario: string | null; nombre: string | null }> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const sesion = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return { idUsuario: (sesion?.sub as string | undefined) ?? null, nombre: (sesion?.nombre as string | undefined) ?? null };
}

/** Entre $1 y lo que queda del vuelto (después de lo que va a la cuenta o deja el cliente). */
export function validarVueltoEmpleado(monto: number, vuelto: number, yaRepartido: number): { monto: number } | { error: string } {
  const m = Math.round(Number(monto) || 0);
  if (m <= 0) return { monto: 0 };
  if (m + yaRepartido > Math.round(vuelto)) return { error: "Lo que das de tu plata es más que el vuelto: revisá los montos." };
  return { monto: m };
}

export type VueltoAlEquipo = {
  /** id_usuario, o el nombre si la venta no lo tiene. */
  clave: string;
  nombre: string;
  monto: number;
  ventas: { idVenta: string; numero: number; monto: number; fecha: string }[];
};

/** Lo que el Dueño todavía tiene que devolver, junto por persona. Vacío si falta el SQL. */
export async function vueltosSinDevolver(supabase: SupabaseClient): Promise<VueltoAlEquipo[]> {
  const { data, error } = await supabase
    .from("ventas")
    .select("id_venta, numero, fecha, vuelto_empleado, vuelto_empleado_id_usuario, vuelto_empleado_nombre")
    .gt("vuelto_empleado", 0)
    .is("vuelto_empleado_devuelto_el", null)
    .order("fecha", { ascending: true });
  if (error) return [];
  const porPersona = new Map<string, VueltoAlEquipo>();
  for (const v of data ?? []) {
    const clave = (v.vuelto_empleado_id_usuario as string | null) ?? `nombre:${v.vuelto_empleado_nombre ?? "—"}`;
    const p = porPersona.get(clave) ?? { clave, nombre: (v.vuelto_empleado_nombre as string | null) ?? "Alguien del equipo", monto: 0, ventas: [] };
    const monto = Number(v.vuelto_empleado) || 0;
    p.monto += monto;
    p.ventas.push({ idVenta: v.id_venta as string, numero: (v.numero as number) ?? 0, monto, fecha: v.fecha as string });
    porPersona.set(clave, p);
  }
  return [...porPersona.values()].sort((a, b) => b.monto - a.monto);
}
