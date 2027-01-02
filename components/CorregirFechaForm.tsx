"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { pedirCorreccion } from "@/app/(app)/vencimientos/corregir/actions";
import { fechaLarga } from "@/lib/correccionesVencimiento";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Achica la foto a 1600 px: la fecha impresa se tiene que poder leer al agrandarla. */
async function achicar(archivo: File): Promise<string> {
  const bitmap = await createImageBitmap(archivo);
  const escala = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

// Paso 2 de la maqueta (Gonzalo, 2/1/2027): la fecha de la bolsa grande y su foto. Nada viene
// elegido de antemano, para que nadie mande una fecha sin haberla mirado.
export default function CorregirFechaForm({ idProducto, nombre, decia, lotes, bolsitas }: { idProducto: string; nombre: string; decia: string; lotes: string; bolsitas: number }) {
  const [dia, setDia] = useState("");
  const [mes, setMes] = useState("");
  const [anio, setAnio] = useState("");
  const [foto, setFoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mandado, setMandado] = useState(false);
  const [guardando, empezar] = useTransition();
  const anioHoy = new Date().getFullYear();
  const dice = dia && mes && anio ? `${anio}-${mes.padStart(2, "0")}-${dia.padStart(2, "0")}` : "";
  const campo = "mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-3 text-lg font-semibold text-neutral-900";

  if (mandado)
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4 py-6 text-center">
        <p className="rounded-2xl bg-[#eef0e8] p-6 text-lg font-bold text-[#2f4724]">✓ Le llegó a Gonzalo</p>
        <p className="text-neutral-700">
          Dejá las {bolsitas} bolsitas <b>fuera de la góndola</b> hasta que conteste. Si lo aprueba, te aparece en el Inicio para imprimir las etiquetas nuevas.
        </p>
        <Link href="/vencimientos" className="rounded-2xl bg-neutral-900 py-4 text-lg font-bold text-white">
          Volver a Por vencer
        </Link>
      </div>
    );

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 pb-10">
      <header>
        <h1 className="text-2xl font-extrabold">Corregir la fecha</h1>
        <p className="text-neutral-600">
          {nombre} · {bolsitas} {bolsitas === 1 ? "bolsita" : "bolsitas"}
          {lotes && ` · lote ${lotes}`}
          <br />
          Hoy dice <b className="text-neutral-900">{fechaLarga(decia)}</b>
        </p>
      </header>

      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold">¿Qué fecha dice la bolsa grande?</legend>
        <div className="mt-2 grid grid-cols-3 gap-2 text-sm text-neutral-600">
          <label>
            Día
            <select value={dia} onChange={(e) => setDia(e.target.value)} className={campo}>
              <option value="">—</option>
              {Array.from({ length: 31 }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}
            </select>
          </label>
          <label>
            Mes
            <select value={mes} onChange={(e) => setMes(e.target.value)} className={campo}>
              <option value="">—</option>
              {MESES.map((x, k) => <option key={x} value={k + 1}>{x}</option>)}
            </select>
          </label>
          <label>
            Año
            <select value={anio} onChange={(e) => setAnio(e.target.value)} className={campo}>
              <option value="">—</option>
              {Array.from({ length: 5 }, (_, k) => anioHoy - 1 + k).map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        </div>
        <small className="text-neutral-500">Si dice solo mes y año, poné el último día de ese mes.</small>
      </fieldset>

      <div className="flex flex-col gap-2">
        <b>Foto de la fecha impresa</b>
        <label className="grid cursor-pointer place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-neutral-400 bg-white text-center font-bold focus-within:ring-2 focus-within:ring-neutral-900">
          {foto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={foto} alt="La foto que sacaste de la bolsa grande" className="max-h-80 w-full object-contain" />
          ) : (
            <span className="px-4 py-12">📷 Sacarle la foto a la bolsa grande<br /><small className="font-normal text-neutral-500">Que se lea la fecha</small></span>
          )}
          {foto && <span className="w-full bg-neutral-100 py-3">Sacar otra</span>}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={async (e) => {
              const archivo = e.target.files?.[0];
              e.target.value = "";
              if (!archivo) return;
              setError(null);
              try {
                setFoto(await achicar(archivo));
              } catch {
                setError("No se pudo leer la foto. Sacala de nuevo.");
              }
            }}
          />
        </label>
      </div>

      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[15px] text-amber-900">
        <b>Solo si la cargamos mal.</b> Si la bolsa grande dice la misma fecha, no se cambia: cuando vence, se saca. Si ya no está la bolsa grande, avisale a Gonzalo.
      </p>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        disabled={!dice || !foto || guardando}
        onClick={() => {
          setError(null);
          empezar(async () => {
            const r = await pedirCorreccion(idProducto, decia, dice, foto!);
            if (r.error) setError(r.error);
            else setMandado(true);
          });
        }}
        className="rounded-2xl bg-neutral-900 py-4 text-lg font-bold text-white disabled:opacity-40"
      >
        {guardando ? "Mandando…" : "Mandar a Gonzalo"}
      </button>
      <p className="text-center text-sm text-neutral-600">Mientras tanto no se vende: va fuera de la góndola.</p>
      <Link href="/vencimientos" className="text-center font-semibold text-neutral-600">Volver</Link>
    </div>
  );
}
