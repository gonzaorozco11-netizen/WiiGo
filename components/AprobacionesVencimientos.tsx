"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { resolverCorreccion } from "@/app/(app)/vencimientos/corregir/actions";
import { fechaLarga, type Correccion } from "@/lib/correccionesVencimiento";

export type CorreccionConFoto = Correccion & { foto: string | null; vencida: boolean };

// Paso 3 de la maqueta (Gonzalo, 2/1/2027): la foto de la bolsa grande al lado de las dos fechas.
export default function AprobacionesVencimientos({ correcciones, esAdmin }: { correcciones: CorreccionConFoto[]; esAdmin: boolean }) {
  if (!correcciones.length) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-neutral-900">
        Fechas mal cargadas <span className="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-sm font-bold tabular-nums text-white">{correcciones.length}</span>
      </h2>
      {!esAdmin && <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Los vencimientos los aprueba el Dueño.</p>}
      <div className="flex flex-col gap-3">
        {correcciones.map((c) => <Tarjeta key={c.id} c={c} esAdmin={esAdmin} />)}
      </div>
    </section>
  );
}

function Tarjeta({ c, esAdmin }: { c: CorreccionConFoto; esAdmin: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);
  const [trabajando, empezar] = useTransition();
  const correr = (esError: boolean) => {
    setError(null);
    empezar(async () => {
      const r = await resolverCorreccion(c.id, esError);
      if (r.error) return setError(r.error);
      setHecho(r.aviso ?? "Listo.");
      setTimeout(() => router.refresh(), 4000);
    });
  };
  const fila = (a: string, b: string) => (
    <div className="flex justify-between gap-3 border-b border-neutral-100 py-1.5">
      <dt className="text-neutral-600">{a}</dt>
      <dd className="text-right font-bold tabular-nums">{b}</dd>
    </div>
  );
  return (
    <article className="overflow-hidden rounded-2xl border border-neutral-200 bg-white sm:grid sm:grid-cols-[260px_1fr]">
      {c.foto ? (
        <a href={c.foto} target="_blank" rel="noopener" className="block bg-neutral-100">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={c.foto} alt={`Bolsa grande de ${c.nombre}`} className="max-h-72 w-full object-contain" />
          <span className="block py-2 text-center text-sm font-semibold underline">Tocar para agrandar</span>
        </a>
      ) : (
        <p className="grid place-items-center bg-neutral-100 p-6 text-sm text-neutral-600">No se pudo abrir la foto. Recargá la página.</p>
      )}
      <div className="flex flex-col gap-3 p-4">
        <b className="text-lg">{c.nombre}</b>
        <dl className="text-[15px]">
          {fila("Decía", fechaLarga(c.decia))}
          {fila("Dice la bolsa", fechaLarga(c.dice))}
          {fila("Bolsitas", String(c.bolsitas))}
          {c.lotes && fila("Lote", c.lotes)}
          {fila("Lo pidió", `${c.pedidoPor ?? "—"}, ${new Date(c.creado).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`)}
        </dl>
        {hecho ? (
          <p role="status" className="rounded-xl bg-[#eef0e8] p-3 font-semibold text-[#2f4724]">{hecho}</p>
        ) : (
          <div className="grid gap-2">
            <button type="button" disabled={!esAdmin || trabajando || !c.foto} onClick={() => correr(true)} className="rounded-xl bg-[#2f4724] py-3 font-bold text-white disabled:opacity-40">
              {trabajando ? "Guardando…" : "Sí, es un error: corregir"}
            </button>
            <button type="button" disabled={!esAdmin || trabajando} onClick={() => correr(false)} className="rounded-xl border-2 border-neutral-900 bg-white py-3 font-bold disabled:opacity-40">
              {c.vencida ? "No, está vencido: a merma" : "No, dejar la fecha como estaba"}
            </button>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </article>
  );
}
