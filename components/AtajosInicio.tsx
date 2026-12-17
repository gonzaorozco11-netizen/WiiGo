"use client";

import { useState } from "react";
import Link from "next/link";
import { ATAJOS } from "@/lib/atajos";
import type { DatoAtajo } from "@/lib/atajosDatos";
import type { ItemAgenda } from "@/lib/agenda";
import { guardarAtajos } from "@/app/(app)/agenda/actions";

// Mis atajos, arriba del Inicio del Dueño (17/12). Cada uno con su dato del
// momento; abajo, lo que vence en la semana. «Elegir mis atajos» los suma, saca u ordena.

const pesos = (v: number | null) => (v == null ? "" : `$${Math.round(v).toLocaleString("es-AR")}`);

function cuando(fecha: string, hoy: string) {
  if (fecha < hoy) return "atrasado";
  if (fecha === hoy) return "hoy";
  const d = new Date(`${fecha}T12:00:00Z`);
  const h = new Date(`${hoy}T12:00:00Z`);
  const dias = Math.round((d.getTime() - h.getTime()) / 86400000);
  if (dias === 1) return "mañana";
  return d.toLocaleDateString("es-AR", { weekday: "short", day: "numeric", timeZone: "UTC" });
}

export default function AtajosInicio(props: { claves: string[]; datos: Record<string, DatoAtajo>; proximos: ItemAgenda[]; hoy: string }) {
  const [claves, setClaves] = useState(props.claves);
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState<string[]>(props.claves);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibles = claves.map((c) => ATAJOS.find((a) => a.clave === c)).filter((a): a is (typeof ATAJOS)[number] => Boolean(a));

  async function guardar() {
    setGuardando(true);
    setError(null);
    const r = await guardarAtajos(borrador).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    setClaves(borrador);
    setEditando(false);
  }

  function mover(i: number, d: -1 | 1) {
    setBorrador((b) => {
      const n = [...b];
      const j = i + d;
      if (j < 0 || j >= n.length) return b;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  }

  const proximos = props.proximos.slice(0, 4);

  return (
    <section className="mb-5" aria-labelledby="mis-atajos">
      <div className="flex items-center justify-between mb-2">
        <h2 id="mis-atajos" className="text-xs font-bold uppercase tracking-wider text-neutral-400">
          Mis atajos
        </h2>
        {!editando && (
          <button
            type="button"
            className="text-xs font-semibold text-accent px-2 py-1"
            onClick={() => {
              setBorrador(claves);
              setEditando(true);
            }}
          >
            Elegir mis atajos
          </button>
        )}
      </div>

      {editando ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-sm text-neutral-600 mb-3">Tildá los que querés ver y ordenalos con las flechas.</p>
          <ul className="space-y-1.5">
            {[...borrador, ...ATAJOS.map((a) => a.clave).filter((c) => !borrador.includes(c))].map((c) => {
              const a = ATAJOS.find((x) => x.clave === c)!;
              const i = borrador.indexOf(c);
              const activo = i >= 0;
              return (
                <li key={c} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${activo ? "bg-neutral-50" : ""}`}>
                  <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      checked={activo}
                      onChange={(e) => setBorrador((b) => (e.target.checked ? [...b, c] : b.filter((x) => x !== c)))}
                    />
                    <span aria-hidden="true">{a.icono}</span>
                    <span className="text-sm font-medium text-neutral-900 truncate">{a.titulo}</span>
                  </label>
                  {activo && (
                    <>
                      <button type="button" aria-label={`Subir ${a.titulo}`} className="h-9 w-9 rounded-lg border border-neutral-200 text-neutral-600 disabled:opacity-30" disabled={i === 0} onClick={() => mover(i, -1)}>
                        ↑
                      </button>
                      <button type="button" aria-label={`Bajar ${a.titulo}`} className="h-9 w-9 rounded-lg border border-neutral-200 text-neutral-600 disabled:opacity-30" disabled={i === borrador.length - 1} onClick={() => mover(i, 1)}>
                        ↓
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
          <div className="flex gap-2 justify-end mt-4">
            <button type="button" className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold" onClick={() => setEditando(false)}>
              Cancelar
            </button>
            <button type="button" className="rounded-lg bg-accent text-white px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={guardando || borrador.length === 0} onClick={guardar}>
              {guardando ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {visibles.map((a) => {
            const d = props.datos[a.clave];
            const principal = a.clave === "gasto";
            return (
              <Link
                key={a.clave}
                href={a.href}
                className={`relative rounded-xl p-3.5 min-h-[96px] block hover:shadow-sm ${
                  principal ? "bg-emerald-50 border-2 border-emerald-600" : d?.urgente ? "bg-white border-2 border-amber-500" : "bg-white border border-neutral-200 hover:border-accent"
                }`}
              >
                {d?.badge ? (
                  <span className={`absolute top-2.5 right-2.5 font-extrabold rounded-full text-[11px] px-2 py-0.5 ${d.urgente ? "bg-amber-600 text-white" : "bg-neutral-900 text-white"}`}>{d.badge}</span>
                ) : null}
                <span className="text-2xl" aria-hidden="true">
                  {a.icono}
                </span>
                <span className={`block text-[15px] font-semibold mt-1 pr-6 ${principal ? "text-emerald-900" : "text-neutral-900"}`}>{a.titulo}</span>
                <span className="block text-xs text-neutral-500 leading-snug">{d?.detalle ?? a.detalle}</span>
              </Link>
            );
          })}
        </div>
      )}

      {!editando && proximos.length > 0 && (
        <Link href="/agenda" className="mt-3 block rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 hover:border-amber-400">
          <span className="block text-xs font-bold uppercase tracking-wider text-amber-800 mb-1">Esta semana</span>
          {proximos.map((p) => (
            <span key={p.id} className="flex items-center gap-2 text-sm py-0.5">
              <span className={`text-xs font-bold rounded px-1.5 py-0.5 shrink-0 ${p.tipo === "COBRO" ? "bg-blue-100 text-blue-800" : "bg-orange-100 text-orange-800"}`}>{p.tipo === "COBRO" ? "Cobrar" : "Pagar"}</span>
              <span className="flex-1 min-w-0 truncate text-neutral-900">
                <b className="font-semibold">{cuando(p.fecha, props.hoy)}</b> · {p.titulo}
              </span>
              <span className="tabular-nums font-semibold text-neutral-900 shrink-0">{pesos(p.monto)}</span>
            </span>
          ))}
          {props.proximos.length > proximos.length && <span className="block text-xs text-amber-800 mt-1">Y {props.proximos.length - proximos.length} más · ver calendario →</span>}
        </Link>
      )}
    </section>
  );
}
