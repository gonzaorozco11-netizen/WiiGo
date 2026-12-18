"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { darDeBajaVencido } from "@/app/(app)/vencimientos/actions";

// Botón de «Por vencer» para lo ya vencido: pide confirmar y lo saca del stock.
export default function DarDeBajaVencido({ idProducto, unidades, deMarca }: { idProducto: string; unidades: number; deMarca: boolean }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [seguro, setSeguro] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!seguro)
    return (
      <button onClick={() => setSeguro(true)} className="rounded-lg border border-neutral-900 px-2.5 py-1.5 text-center text-xs font-bold">
        Dar de baja
      </button>
    );

  return (
    <span className="col-span-full flex flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-900">
      <span className="flex-1">
        Se sacan <b>{unidades} u.</b> del stock.{" "}
        {deMarca ? "Apartalas: quedan en «Para devolverle a la marca» hasta que las retire." : "Van a la basura (merma)."}
      </span>
      {error && <b className="w-full">{error}</b>}
      <button onClick={() => setSeguro(false)} disabled={pend} className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-bold">
        No
      </button>
      <button
        disabled={pend}
        onClick={() =>
          start(async () => {
            const r = await darDeBajaVencido(idProducto);
            if (r.error) setError(r.error);
            else router.refresh();
          })
        }
        className="rounded-lg bg-red-700 px-2.5 py-1.5 font-bold text-white disabled:opacity-50"
      >
        {pend ? "…" : "Sí, dar de baja"}
      </button>
    </span>
  );
}
