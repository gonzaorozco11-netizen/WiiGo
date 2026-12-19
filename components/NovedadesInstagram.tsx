"use client";

// «Nuevos y que volvieron, para subir a Instagram» en /historias (Gonzalo, 19/12).
// «Ya la subí» lo saca de la lista en este aparato (se guarda en el navegador, sin base).
// La clave lleva la fecha de entrada: si el producto se agota y vuelve otra vez, reaparece.
import { useEffect, useState } from "react";
import HistoriaOferta from "@/components/HistoriaOferta";
import type { ProductoNovedad } from "@/lib/novedadesInstagram";

const CLAVE = "wiigo.novedades-subidas";
type Item = ProductoNovedad & { tipo: "nuevo" | "volvio" };

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const fecha = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)}/${Number(m)}`;
};
const claveDe = (p: Item) => `${p.tipo}:${p.idProducto}:${p.cuando.slice(0, 10)}`;

export default function NovedadesInstagram({ items }: { items: Item[] }) {
  const [subidas, setSubidas] = useState<string[] | null>(null);

  useEffect(() => {
    try {
      setSubidas(JSON.parse(localStorage.getItem(CLAVE) ?? "[]"));
    } catch {
      setSubidas([]);
    }
  }, []);

  const marcar = (p: Item) => {
    // Solo se guardan las de la lista actual, así no crece para siempre.
    const vigentes = new Set(items.map(claveDe));
    const nuevas = [...(subidas ?? []).filter((k) => vigentes.has(k)), claveDe(p)];
    setSubidas(nuevas);
    try {
      localStorage.setItem(CLAVE, JSON.stringify(nuevas));
    } catch {}
  };

  const faltan = items.filter((p) => !(subidas ?? []).includes(claveDe(p)));
  if (subidas === null || !faltan.length) return null;

  return (
    <section className="mx-auto mb-6 flex max-w-3xl flex-col gap-2 rounded-2xl bg-white p-4">
      <h2 className="text-lg font-bold">📸 Nuevos y que volvieron, para subir a Instagram</h2>
      <p className="text-sm text-neutral-600">
        Lo nuevo (una semana) y lo que volvió a la góndola después de agotarse (3 días). Cada vez que tocás sale otro diseño. Cuando la subas, tocá «Ya la subí» y sale de la lista.
      </p>
      {faltan.map((p) => (
        <div key={claveDe(p)} className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2">
          <span className="min-w-0 flex-1">
            <b className="block">{p.nombre}</b>
            <span className="text-sm text-neutral-600">
              <span className={`mr-1 rounded-full px-2 py-0.5 text-xs font-bold ${p.tipo === "nuevo" ? "bg-[#2b2b29] text-white" : "bg-[#b9bea6] text-[#2b2b29]"}`}>
                {p.tipo === "nuevo" ? "NUEVO" : "VOLVIÓ"}
              </span>
              {p.marca} · {pesos(p.precio)} · {p.tipo === "nuevo" ? "alta" : "entró"} el {fecha(p.cuando)}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <HistoriaOferta oferta={p} tipo={p.tipo} />
            <button type="button" onClick={() => marcar(p)} className="rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-700">
              ✓ Ya la subí
            </button>
          </span>
        </div>
      ))}
    </section>
  );
}
