"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { guardarControlFechas } from "@/app/(app)/sellos/actions";

// Controlar fechas (Gonzalo, 16/12; maqueta pantalla 8): había fechas distintas y se
// vendió; el operativo pone cuántas quedaron de cada fecha.
// 18/12: en lo que tiene sabores, cada fecha dice de qué sabor es y se cuenta sabor por sabor.
type Lote = { vence: string; soloMes: boolean; cantidad: number; idVariante?: string | null; sabor?: string };
type Prod = { id: string; nombre: string; marca: string; imagen: string | null; hay: number; cargados: Lote[]; sabores: { id: string; hay: number }[] | null };

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const texto = (l: Lote) => {
  const [a, m, d] = l.vence.split("-");
  return l.soloMes ? `${MESES[Number(m) - 1]} ${a}` : `${d}/${m}/${a}`;
};

export default function ControlFechasApp({ productos }: { productos: Prod[] }) {
  const [i, setI] = useState(0);
  const [quedan, setQuedan] = useState<Record<string, number[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  const p = productos[i];

  if (!p)
    return (
      <div className="max-w-xl mx-auto flex flex-col gap-4 py-6">
        <h1 className="text-2xl font-extrabold">Controlar fechas</h1>
        <p className="rounded-2xl bg-[#eef0e8] p-6 text-center text-lg font-bold text-[#2f4724]">¡Listo! No hay fechas para controlar.</p>
        <Link href="/" className="text-center font-semibold text-neutral-600">Volver al Inicio</Link>
      </div>
    );

  // Arranca con lo que el sistema supone (lo más viejo sigue ahí) y el operativo corrige.
  // Con sabores, la cuenta es sabor por sabor (los cargados ya vienen del más viejo al más nuevo).
  const inicial = (() => {
    const falta = new Map<string, number>(p.sabores ? p.sabores.map((s) => [s.id, s.hay]) : [["", p.hay]]);
    return p.cargados.map((l) => {
      const k = p.sabores ? l.idVariante ?? "" : "";
      const n = Math.min(l.cantidad, Math.max(0, falta.get(k) ?? 0));
      falta.set(k, (falta.get(k) ?? 0) - n);
      return n;
    });
  })();
  const valores = quedan[p.id] ?? inicial;
  const suma = valores.reduce((a, n) => a + n, 0);
  const cambiar = (k: number, d: number) =>
    setQuedan({ ...quedan, [p.id]: valores.map((n, j) => (j === k ? Math.min(p.cargados[k].cantidad, Math.max(0, n + d)) : n)) });

  function listo() {
    setError(null);
    empezar(async () => {
      const r = await guardarControlFechas(p.id, p.cargados.map((l, k) => ({ ...l, cantidad: valores[k] })).filter((l) => l.cantidad > 0));
      if (r.error) return setError(r.error);
      setI((n) => n + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  return (
    <div className="max-w-xl mx-auto flex flex-col gap-4 pb-10">
      <header>
        <h1 className="text-2xl font-extrabold">Controlar fechas</h1>
        <p className="text-sm text-neutral-600">{i + 1} de {productos.length}</p>
      </header>
      <div className="flex items-center gap-4 rounded-2xl border border-neutral-200 bg-white p-3">
        {p.imagen ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imagen} alt="" className="h-24 w-24 shrink-0 rounded-xl bg-neutral-50 object-contain" />
        ) : (
          <span className="grid h-24 w-24 shrink-0 place-items-center rounded-xl bg-neutral-100 text-xs text-neutral-500">sin foto</span>
        )}
        <div className="flex flex-col gap-0.5">
          <b className="text-lg leading-tight">{p.nombre}</b>
          <span className="text-sm text-neutral-600">{p.marca}</span>
        </div>
      </div>
      <p className="font-bold">
        Se vendieron y había fechas distintas. Andá a la góndola: <span className="font-normal text-neutral-500">¿cuántos quedaron de cada fecha?</span>
      </p>
      <div className="flex flex-col gap-2">
        {p.cargados.map((l, k) => (
          <div key={l.vence + k} className={`flex items-center gap-3 rounded-2xl border-2 bg-white px-4 py-3 ${valores[k] > 0 ? "border-[#4c6b3c]" : "border-neutral-200"}`}>
            <span className="text-xl">📅</span>
            <span className="flex-1">
              {l.sabor && <span className="block text-sm font-bold text-neutral-700">{l.sabor}</span>}
              <b className="text-lg tabular-nums">{texto(l)}</b>
              <span className="block text-xs text-neutral-500">había {l.cantidad}</span>
            </span>
            <button type="button" aria-label="Uno menos" onClick={() => cambiar(k, -1)} className="h-11 w-11 rounded-full border border-neutral-300 text-xl">−</button>
            <b className="w-8 text-center text-xl tabular-nums">{valores[k]}</b>
            <button type="button" aria-label="Uno más" onClick={() => cambiar(k, 1)} className="h-11 w-11 rounded-full border border-neutral-300 text-xl">+</button>
          </div>
        ))}
      </div>
      <p className={`text-sm font-bold ${suma === p.hay ? "text-[#4c6b3c]" : "text-amber-700"}`}>
        {suma === p.hay ? `✓ Quedan ${suma}: coincide con lo que dice el sistema` : `Pusiste ${suma} y el sistema dice que quedan ${p.hay}: fijate si hay otro escondido o si falta alguno.`}
      </p>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" disabled={guardando} onClick={listo} className="rounded-2xl bg-neutral-900 py-4 text-lg font-bold text-white disabled:opacity-50">
        {guardando ? "Guardando…" : "Listo, siguiente"}
      </button>
      <Link href={`/sellos?p=${p.id}`} className="rounded-2xl border-2 border-neutral-900 bg-white py-3.5 text-center text-base font-bold">
        Una fecha está mal o falta: corregirla
      </Link>
    </div>
  );
}
