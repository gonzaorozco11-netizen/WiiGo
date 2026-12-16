"use client";

import { useState, useTransition } from "react";
import { resolverOtroSello } from "@/app/(app)/sellos/actions";

// «Sellos que encontraron los chicos» (Gonzalo, 16/12): lo que escribieron en «Tiene otro
// sello». Si vale la pena, se crea abajo como preferencia; después «Ya lo vi» lo saca de acá.
type Item = { id: string; producto: string; marca: string; sello: string; quien: string | null };

export default function OtrosSellosLista({ items }: { items: Item[] }) {
  const [lista, setLista] = useState(items);
  const [error, setError] = useState<string | null>(null);
  const [, empezar] = useTransition();
  if (!lista.length) return null;

  // Agrupados por lo que escribieron, para ver qué se repite.
  const grupos = new Map<string, Item[]>();
  for (const it of lista) {
    const k = it.sello.trim().toLowerCase();
    grupos.set(k, [...(grupos.get(k) ?? []), it]);
  }
  const ordenados = [...grupos.values()].sort((a, b) => b.length - a.length);

  function listo(id: string) {
    setError(null);
    empezar(async () => {
      const r = await resolverOtroSello(id);
      if (r.error) return setError(r.error);
      setLista((l) => l.filter((x) => x.id !== id));
    });
  }

  return (
    <section className="mb-6 flex flex-col gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
      <div>
        <h2 className="text-lg font-extrabold">Sellos que encontraron los chicos</h2>
        <p className="text-sm text-neutral-700">
          No estaban en la lista. Si vale la pena, crealo abajo en <b>Preferencias</b> y marcáselo a estos productos; después tocá <b>Ya lo vi</b>.
        </p>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {ordenados.map((g) => (
        <div key={g[0].sello} className="flex flex-col gap-1.5 rounded-xl bg-white p-3">
          <b>
            «{g[0].sello}» <span className="font-normal text-neutral-500">· {g.length} {g.length === 1 ? "producto" : "productos"}</span>
          </b>
          {g.map((it) => (
            <div key={it.id} className="flex items-center gap-3 border-t border-neutral-100 pt-1.5 text-sm">
              <span className="flex-1">
                {it.producto} <span className="text-neutral-500">· {it.marca}{it.quien ? ` · lo vio ${it.quien}` : ""}</span>
              </span>
              <button type="button" onClick={() => listo(it.id)} className="rounded-lg border border-neutral-900 px-2.5 py-1 text-xs font-bold">
                Ya lo vi
              </button>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
