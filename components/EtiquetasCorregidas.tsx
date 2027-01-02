"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { etiquetasCambiadas } from "@/app/(app)/vencimientos/corregir/actions";
import { fechaLarga, type Correccion } from "@/lib/correccionesVencimiento";

// Paso 4 de la maqueta (Gonzalo, 2/1/2027): el Dueño aprobó, se imprimen las etiquetas nuevas.
export default function EtiquetasCorregidas({ c }: { c: Correccion }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  const volver = encodeURIComponent(`/vencimientos/corregir?id=${c.id}`);
  const etiquetas = `${c.bolsitas} ${c.bolsitas === 1 ? "etiqueta" : "etiquetas"}`;
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 pb-10">
      <h1 className="text-2xl font-extrabold">Fecha corregida</h1>
      <p className="rounded-2xl bg-[#eef0e8] p-4 text-[#2f4724]">
        ✓ Gonzalo lo aprobó. <b>{c.nombre}</b> vence el <b>{fechaLarga(c.dice)}</b> (antes decía {fechaLarga(c.decia)}).
      </p>
      <Link href={`/codigos?lote=${c.idVariante}:${c.bolsitas}:${c.dice}&volver=${volver}`} className="rounded-2xl bg-neutral-900 py-4 text-center text-lg font-bold text-white">
        🖨️ Imprimir {etiquetas}
      </Link>
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[15px] text-amber-900">
        <b>Despegá la vieja</b> antes de poner la nueva. No las pegues una arriba de la otra.
        {c.lotes && <> Es solo para el lote <b>{c.lotes}</b>.</>}
      </p>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        disabled={guardando}
        onClick={() => {
          setError(null);
          empezar(async () => {
            const r = await etiquetasCambiadas(c.id);
            if (r.error) setError(r.error);
            else router.push("/vencimientos");
          });
        }}
        className="rounded-2xl border-2 border-neutral-900 bg-white py-3.5 text-base font-bold disabled:opacity-50"
      >
        {guardando ? "Guardando…" : "Listo, las cambié: a la góndola"}
      </button>
    </div>
  );
}
