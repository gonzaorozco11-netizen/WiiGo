"use client";

import { useState, useTransition } from "react";
import { buscarClientesPorNombre, consultarClienteClub, type FichaClub, type ResultadoClub } from "@/app/(app)/club/actions";
import SumarClienteClub from "@/components/SumarClienteClub";

// WiiGo Club en una sola hoja (Gonzalo, 21/11): arriba se suma un cliente (el
// formulario de siempre, SumarClienteClub) y abajo se busca (nombre, desde
// cuándo está, puntos). Si el DNI buscado no está, pasa solo al formulario de arriba.
// Desde el 28/11 se busca también por nombre y apellido: con números busca el DNI,
// con letras el nombre; si hay varios, se elige de la lista.

const fecha = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

export default function ConsultarClienteClub() {
  const [texto, setTexto] = useState("");
  const [res, setRes] = useState<{ cliente: FichaClub | null; dni: string } | null>(null);
  const [lista, setLista] = useState<{ q: string; clientes: ResultadoClub[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, start] = useTransition();

  function abrirDni(dni: string) {
    start(async () => {
      const r = await consultarClienteClub(dni);
      if (r.error) {
        setError(r.error);
        setRes(null);
      } else setRes({ cliente: r.cliente, dni });
    });
  }

  function buscar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setRes(null);
    setLista(null);
    const q = texto.trim();
    // Solo números (con o sin puntos): es un DNI.
    if (/^[\d.\s]+$/.test(q)) {
      abrirDni(q.replace(/\D/g, ""));
      return;
    }
    start(async () => {
      const r = await buscarClientesPorNombre(q);
      if (r.error) return setError(r.error);
      if (r.clientes.length === 1) {
        const r1 = await consultarClienteClub(r.clientes[0].dni);
        if (r1.error) setError(r1.error);
        else setRes({ cliente: r1.cliente, dni: r.clientes[0].dni });
      } else setLista({ q, clientes: r.clientes });
    });
  }

  return (
    <div className="space-y-4">
      {/* Arriba sumar, abajo buscar (Gonzalo, 21/11). */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4">
        <p className="text-sm font-bold text-neutral-900 mb-2">⭐ Sumar un cliente</p>
        <SumarClienteClub key={res && !res.cliente ? res.dni : "vacio"} dniInicial={res && !res.cliente ? res.dni : ""} />
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-4">
        <p className="text-sm font-bold text-neutral-900 mb-2">🔎 Buscar un cliente</p>
        <form onSubmit={buscar} className="flex gap-2">
          <input
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="DNI, nombre o apellido"
            aria-label="DNI, nombre o apellido"
            autoComplete="off"
            className="flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button type="submit" disabled={pendiente || !texto.trim()} className="rounded-lg bg-neutral-900 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {pendiente ? "Buscando..." : "Buscar"}
          </button>
        </form>
        {error && <p className="text-xs text-red-600 font-semibold mt-2">{error}</p>}

        {/* Varios con ese nombre: se elige de la lista. */}
        {lista && !res && (
          <div className="mt-3">
            {lista.clientes.length === 0 ? (
              <p className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
                No encontramos a nadie con «{lista.q}». Probá con otra parte del nombre o con el DNI.
              </p>
            ) : (
              <>
                <p className="text-xs text-neutral-500 mb-1.5">
                  {lista.clientes.length === 15 ? "Los primeros 15: escribí algo más para achicar la lista." : `${lista.clientes.length} con «${lista.q}». Tocá el que es:`}
                </p>
                <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">
                  {lista.clientes.map((c) => (
                    <li key={c.dni}>
                      <button type="button" onClick={() => abrirDni(c.dni)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-neutral-50">
                        <span className="min-w-0">
                          <b className="block text-sm text-neutral-900">
                            {c.nombre} {c.apellido ?? ""}
                          </b>
                          <span className="text-xs text-neutral-500">DNI {c.dni}</span>
                        </span>
                        <span className="shrink-0 text-xs font-semibold text-emerald-700">⭐ {c.puntos.toLocaleString("es-AR")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {res?.cliente && (
          <div className="mt-3 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3">
            <p className="text-base font-bold text-emerald-900">
              ⭐ {res.cliente.nombre} {res.cliente.apellido ?? ""}
            </p>
            <p className="text-xs text-emerald-800">DNI {res.cliente.dni}</p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <div className="rounded-lg bg-white px-3 py-2">
                <p className="text-2xl font-extrabold text-emerald-800 tabular-nums">{res.cliente.puntos.toLocaleString("es-AR")}</p>
                <p className="text-[11px] text-neutral-500">puntos acumulados</p>
              </div>
              <div className="rounded-lg bg-white px-3 py-2">
                <p className="text-sm font-bold text-neutral-900">{res.cliente.desde ? fecha(res.cliente.desde) : "—"}</p>
                <p className="text-[11px] text-neutral-500">se unió a WiiGo Club</p>
              </div>
            </div>
            <p className="text-xs text-neutral-600 mt-2">
              {res.cliente.compras
                ? `${res.cliente.compras} ${res.cliente.compras === 1 ? "compra" : "compras"} · la última el ${fecha(res.cliente.ultimaCompra!)}`
                : "Todavía no compró con su DNI."}
            </p>
            {lista && lista.clientes.length > 1 && (
              <button type="button" onClick={() => setRes(null)} className="mt-2 text-xs font-semibold text-emerald-800 underline">
                ‹ Volver a la lista
              </button>
            )}
          </div>
        )}

        {res && !res.cliente && (
          <p className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
            El DNI {res.dni} <b>no está en WiiGo Club</b>. Sumalo arriba: el DNI ya quedó puesto.
          </p>
        )}
      </div>
    </div>
  );
}
