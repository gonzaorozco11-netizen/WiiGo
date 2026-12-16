"use client";

import { useMemo, useState } from "react";
import type { Cliente } from "@/lib/supabase";

// Mejores clientes (Gonzalo, 16/12, maqueta aprobada): ranking por lo que gastaron,
// con cada cuánto vuelven y «cómo viene». Tocar uno abre su historial.
export type VentaCorta = { c: string; f: string; t: number };
export type EstadoCliente = "FIEL" | "NUEVO" | "RIESGO";

const DIA = 86400000;
export const RIESGO_DIAS = 30;

export const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-AR");
export function haceDias(iso: string) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / DIA);
  return d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;
}

export const ESTADOS: Record<EstadoCliente, { txt: (n: string) => string; cls: string }> = {
  FIEL: { txt: () => "⭐ Fiel", cls: "bg-[#eef0e8] text-[#2f4724]" },
  NUEVO: { txt: () => "🆕 Nuevo", cls: "bg-sky-50 text-sky-800" },
  RIESGO: { txt: () => "⚠️ Hace rato que no viene", cls: "bg-amber-50 text-amber-800" },
};

export type Fila = { cliente: Cliente; gasto: number; compras: number; ultima: string; primera: string; cada: number | null; estado: EstadoCliente };

/** Datos de cada cliente sobre TODAS sus compras (el estado no depende del período). */
/** Día en Mendoza (AAAA-MM-DD). */
export const diaAR = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600000).toISOString().slice(0, 10);

/**
 * Lo del mismo cliente el mismo día es UNA compra (Gonzalo, 16/12: Cristian Escudero
 * pagó una parte con posnet y otra en el tótem y figuraba como 2 compras).
 */
export function unirPorDia(ventas: VentaCorta[]): VentaCorta[] {
  const por = new Map<string, VentaCorta>();
  for (const v of ventas) {
    const k = `${v.c}|${diaAR(v.f)}`;
    const ya = por.get(k);
    por.set(k, ya ? { c: v.c, f: ya.f > v.f ? ya.f : v.f, t: ya.t + v.t } : { ...v });
  }
  return [...por.values()];
}

export function armarFilas(clientes: Cliente[], ventasSueltas: VentaCorta[], desdeMs: number | null, hastaMs: number | null = null): Fila[] {
  const ventas = unirPorDia(ventasSueltas);
  const por = new Map<string, VentaCorta[]>();
  for (const v of ventas) por.set(v.c, [...(por.get(v.c) ?? []), v]);
  const filas: Fila[] = [];
  for (const cliente of clientes) {
    const todas = (por.get(cliente.id_cliente) ?? []).slice().sort((a, b) => a.f.localeCompare(b.f));
    if (!todas.length) continue;
    const enPeriodo = todas.filter((v) => {
      const t = new Date(v.f).getTime();
      return (desdeMs === null || t >= desdeMs) && (hastaMs === null || t < hastaMs);
    });
    if (!enPeriodo.length) continue;
    const primera = todas[0].f, ultima = todas[todas.length - 1].f;
    const cada = todas.length > 1 ? Math.max(1, Math.round((new Date(ultima).getTime() - new Date(primera).getTime()) / DIA / (todas.length - 1))) : null;
    const sinVenir = (Date.now() - new Date(ultima).getTime()) / DIA;
    const estado: EstadoCliente = sinVenir > RIESGO_DIAS ? "RIESGO" : todas.length === 1 ? "NUEVO" : "FIEL";
    filas.push({ cliente, gasto: enPeriodo.reduce((a, v) => a + v.t, 0), compras: enPeriodo.length, ultima, primera, cada, estado });
  }
  return filas.sort((a, b) => b.gasto - a.gasto);
}

// Períodos (Gonzalo, 16/12): arranca en el mes en curso.
const PERIODOS = [
  { k: "mes", t: "Este mes" },
  { k: "anterior", t: "Mes anterior" },
  { k: "3m", t: "3 meses" },
  { k: "6m", t: "6 meses" },
  { k: "anio", t: "Este año" },
  { k: "todo", t: "Todo" },
] as const;
type Periodo = (typeof PERIODOS)[number]["k"];

/** [desde, hasta) en milisegundos; hasta null = hasta hoy. */
function rango(p: Periodo): [number | null, number | null] {
  const h = new Date();
  const y = h.getFullYear(), m = h.getMonth();
  if (p === "mes") return [new Date(y, m, 1).getTime(), null];
  if (p === "anterior") return [new Date(y, m - 1, 1).getTime(), new Date(y, m, 1).getTime()];
  if (p === "3m") return [new Date(y, m - 2, 1).getTime(), null];
  if (p === "6m") return [new Date(y, m - 5, 1).getTime(), null];
  if (p === "anio") return [new Date(y, 0, 1).getTime(), null];
  return [null, null];
}
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export default function MejoresClientes({ clientes, ventas, conCliente, abrir }: { clientes: Cliente[]; ventas: VentaCorta[]; conCliente: number; abrir: (c: Cliente) => void }) {
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [filtro, setFiltro] = useState<EstadoCliente | null>(null);

  const filas = useMemo(() => {
    const [desde, hasta] = rango(periodo);
    return armarFilas(clientes, ventas, desde, hasta);
  }, [clientes, ventas, periodo]);
  const hoy = new Date();
  const titulo =
    periodo === "mes" ? `${MESES[hoy.getMonth()]} ${hoy.getFullYear()}` : periodo === "anterior" ? `${MESES[(hoy.getMonth() + 11) % 12]} ${hoy.getMonth() === 0 ? hoy.getFullYear() - 1 : hoy.getFullYear()}` : null;

  const volvieron = filas.filter((f) => f.cada !== null).length;
  const riesgo = filas.filter((f) => f.estado === "RIESGO").length;
  const visibles = filtro ? filas.filter((f) => f.estado === filtro) : filas;
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm font-semibold ${on ? "bg-neutral-900 border-neutral-900 text-white" : "bg-white border-neutral-300"}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {PERIODOS.map((p) => (
          <button key={p.k} type="button" onClick={() => setPeriodo(p.k)} className={chip(periodo === p.k)}>{p.t}</button>
        ))}
      </div>
      {titulo && <p className="-mt-1 text-sm font-semibold text-neutral-600 first-letter:uppercase">{titulo}</p>}
      {filas[0] && (
        <button
          type="button"
          onClick={() => abrir(filas[0].cliente)}
          className="flex items-center gap-4 rounded-2xl border-2 border-[#4c6b3c] bg-[#eef0e8] p-4 text-left"
        >
          <span className="text-4xl">🏆</span>
          <span className="flex-1">
            <span className="block text-xs font-bold uppercase tracking-wide text-[#2f4724]">
              El mejor cliente {titulo ? `de ${titulo.split(" ")[0]}` : { "3m": "de los últimos 3 meses", "6m": "de los últimos 6 meses", anio: "de este año", todo: "de siempre" }[periodo as "3m"] ?? ""}
            </span>
            <b className="block text-xl text-neutral-900">{filas[0].cliente.nombre} {filas[0].cliente.apellido ?? ""}</b>
            <span className="text-sm text-neutral-700">
              Gastó <b>{pesos(filas[0].gasto)}</b> en {filas[0].compras} {filas[0].compras === 1 ? "compra" : "compras"}
              {filas[1] ? ` · le sigue ${filas[1].cliente.nombre} ${filas[1].cliente.apellido ?? ""} con ${pesos(filas[1].gasto)}` : ""}
            </span>
          </span>
          <span className="text-sm font-semibold text-[#2f4724]">Ver historial ›</span>
        </button>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [String(filas.length), "clientes compraron"],
          [`${volvieron}`, `volvieron a comprar${filas.length ? ` (${Math.round((volvieron / filas.length) * 100)} %)` : ""}`],
          [String(riesgo), `hace más de ${RIESGO_DIAS} días que no vienen`],
          [`${conCliente} %`, "de las ventas con el cliente cargado"],
        ].map(([n, t]) => (
          <div key={t} className="rounded-xl bg-white border border-neutral-200 p-3">
            <b className="block text-2xl tabular-nums">{n}</b>
            <span className="text-xs text-neutral-500">{t}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setFiltro(null)} className={chip(filtro === null)}>Todos</button>
        <button type="button" onClick={() => setFiltro("FIEL")} className={chip(filtro === "FIEL")}>⭐ Fieles</button>
        <button type="button" onClick={() => setFiltro("NUEVO")} className={chip(filtro === "NUEVO")}>🆕 Nuevos</button>
        <button type="button" onClick={() => setFiltro("RIESGO")} className={chip(filtro === "RIESGO")}>⚠️ Hace rato que no vienen</button>
      </div>
      {visibles.length === 0 ? (
        <p className="py-10 text-center text-sm text-neutral-500">No hay clientes con compras en este período.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                <th className="p-3"></th>
                <th className="p-3">Cliente</th>
                <th className="p-3 text-right">Gastó</th>
                <th className="p-3 text-right">Compras</th>
                <th className="p-3 text-right">Por compra</th>
                <th className="p-3">Última compra</th>
                <th className="p-3">Cómo viene</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f, i) => (
                <tr key={f.cliente.id_cliente} onClick={() => abrir(f.cliente)} className="cursor-pointer border-b border-neutral-100 last:border-0 hover:bg-neutral-50">
                  <td className="p-3 font-bold text-neutral-400">{i + 1}</td>
                  <td className="p-3">
                    <b className="block text-neutral-900">{f.cliente.nombre} {f.cliente.apellido ?? ""}</b>
                    <small className="text-neutral-500">{f.cada ? `vuelve cada ${f.cada} días` : "una sola compra"}</small>
                  </td>
                  <td className="p-3 text-right font-bold">{pesos(f.gasto)}</td>
                  <td className="p-3 text-right">{f.compras}</td>
                  <td className="p-3 text-right">{pesos(f.gasto / f.compras)}</td>
                  <td className="p-3 whitespace-nowrap">{haceDias(f.ultima)}</td>
                  <td className="p-3">
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${ESTADOS[f.estado].cls}`}>{ESTADOS[f.estado].txt("")}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-neutral-500">Solo cuentan las ventas donde se cargó el DNI o el cliente. Tocá un cliente para ver su historial.</p>
    </div>
  );
}
