"use client";

import { useMemo, useState, useTransition } from "react";
import { guardarSellos } from "@/app/(app)/sellos/actions";
import { OCTOGONOS, esSinTacc, iconoSello, type ProductoSellos } from "@/lib/sellos";

// Sellos de los productos (Gonzalo, 16/12, maqueta aprobada): uno por uno, el que
// falta revisar; se tocan los sellos del paquete y «Guardar y siguiente».
type Sello = { id: string; nombre: string };

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const lindo = (t: string) => t.charAt(0) + t.slice(1).toLowerCase().replace(/\s+/g, " ");

export default function SellosApp({ productos, sellos, faltaSql }: { productos: ProductoSellos[]; sellos: Sello[]; faltaSql: boolean }) {
  const [lista, setLista] = useState(productos);
  const [salteados, setSalteados] = useState<string[]>([]);
  const [elegidoId, setElegidoId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [hoy, setHoy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  // «¿Estás seguro?» (Gonzalo, 16/12): antes de guardar sellos, con el tilde «Lo vi impreso».
  const [confirmar, setConfirmar] = useState(false);
  const [loVi, setLoVi] = useState(false);

  const faltan = lista.filter((p) => !p.revisado);
  // El que toca: el elegido en el buscador, o el primero que falta (los salteados al final).
  const actual = useMemo(() => {
    if (elegidoId) return lista.find((p) => p.id === elegidoId) ?? null;
    const pend = lista.filter((p) => !p.revisado);
    return pend.find((p) => !salteados.includes(p.id)) ?? pend.find((p) => p.id === salteados[0]) ?? null;
  }, [lista, elegidoId, salteados]);

  const [marcados, setMarcados] = useState<{ id: string | null; sellos: string[]; octo: string[] }>({ id: null, sellos: [], octo: [] });
  // Al cambiar de producto, arranca con lo que ya tenía cargado.
  const sel = marcados.id === actual?.id ? marcados : { id: actual?.id ?? null, sellos: actual?.sellos ?? [], octo: actual?.octogonos ?? [] };

  const encontrados = q.trim().length >= 2 ? lista.filter((p) => norm(p.nombre + " " + p.marca).includes(norm(q.trim()))).slice(0, 8) : [];

  function tocar(tipo: "sellos" | "octo", valor: string) {
    const l = sel[tipo];
    setMarcados({ ...sel, [tipo]: l.includes(valor) ? l.filter((x) => x !== valor) : [...l, valor] });
  }

  function guardar(sinSellos: boolean) {
    if (!actual) return;
    setError(null);
    const s = sinSellos ? [] : sel.sellos, o = sinSellos ? [] : sel.octo;
    empezar(async () => {
      const r = await guardarSellos(actual.id, s, o, sinSellos);
      setConfirmar(false);
      setLoVi(false);
      if (r.error) return setError(r.error);
      setLista((l) => l.map((p) => (p.id === actual.id ? { ...p, sellos: s, octogonos: o, revisado: true, revisadoPor: r.revisadoPor ?? null } : p)));
      if (!actual.revisado) setHoy((n) => n + 1);
      setSalteados((x) => x.filter((id) => id !== actual.id));
      setElegidoId(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function saltear() {
    if (!actual) return;
    setSalteados((x) => [...x.filter((id) => id !== actual.id), actual.id]);
    setElegidoId(null);
  }

  const boton = (activo: boolean, bloqueado = false) =>
    `min-h-[74px] rounded-2xl border-2 px-2 py-3 text-[15px] font-bold flex flex-col items-center justify-center gap-1 text-center transition ${
      bloqueado ? "opacity-40 cursor-not-allowed border-neutral-200 bg-white" : activo ? "border-[#4c6b3c] bg-[#eef0e8] text-[#2f4724]" : "border-neutral-200 bg-white"
    }`;

  return (
    <div className="max-w-xl mx-auto flex flex-col gap-4 pb-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-extrabold">Sellos de los productos</h1>
        <p className="text-sm text-neutral-600">
          Faltan <b>{faltan.length}</b> de {lista.length}
          {hoy > 0 && <> · hoy revisaste <b>{hoy}</b></>}
        </p>
        <div className="h-2 rounded-full bg-neutral-200 overflow-hidden">
          <div className="h-full bg-[#b6bca2]" style={{ width: `${lista.length ? ((lista.length - faltan.length) / lista.length) * 100 : 0}%` }} />
        </div>
      </header>

      {faltaSql && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          Todavía no se puede guardar: falta preparar la base (Gonzalo: correr <b>sql/sellos-productos.sql</b> en Supabase).
        </p>
      )}

      <div className="relative">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar un producto para revisarlo o corregirlo"
          className="w-full rounded-xl border border-neutral-300 bg-white px-4 py-3 text-base"
        />
        {encontrados.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full rounded-xl border border-neutral-200 bg-white shadow-lg overflow-hidden">
            {encontrados.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => { setElegidoId(p.id); setQ(""); }}
                  className="w-full text-left px-4 py-3 hover:bg-neutral-50 flex justify-between gap-3"
                >
                  <span>{p.nombre} <span className="text-neutral-500 text-sm">· {p.marca}</span></span>
                  <span className="text-xs text-neutral-500 shrink-0">{p.revisado ? "✓ revisado" : "falta"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!actual ? (
        <p className="rounded-2xl bg-[#eef0e8] p-6 text-center text-lg font-bold text-[#2f4724]">¡Listo! No queda ningún producto por revisar.</p>
      ) : (
        <>
          <div className="flex items-center gap-4 rounded-2xl bg-white p-3 border border-neutral-200">
            {actual.imagen ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={actual.imagen} alt="" className="h-24 w-24 shrink-0 rounded-xl object-contain bg-neutral-50" />
            ) : (
              <span className="h-24 w-24 shrink-0 rounded-xl bg-neutral-100 grid place-items-center text-xs text-neutral-500">sin foto</span>
            )}
            <div className="flex flex-col gap-0.5">
              <b className="text-lg leading-tight">{actual.nombre}</b>
              <span className="text-sm text-neutral-600">
                {actual.marca}
                {actual.fraccionado && " · fraccionado en el local"}
                {actual.hay <= 0 && " · sin stock"}
              </span>
              {actual.revisado && <span className="text-xs text-[#4c6b3c] font-semibold">Ya revisado{actual.revisadoPor ? ` por ${actual.revisadoPor}` : ""}: podés corregirlo</span>}
            </div>
          </div>

          {actual.fraccionado && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm leading-snug text-amber-900">
              <b>Lo embolsamos nosotros:</b> mirá la etiqueta de la <b>bolsa grande</b> en el depósito (ingredientes y «Contiene…»). Lo que ya estaba cargado viene tildado: confirmá o corregí. <b>Sin TACC no se puede</b>, porque se fracciona en un lugar compartido.
            </p>
          )}

          <p className="font-bold">
            {actual.fraccionado ? "¿Qué tiene este producto?" : "¿Qué sellos tiene el paquete?"} <span className="font-normal text-neutral-500">Tocá los que veas</span>
          </p>
          <div className="grid grid-cols-3 gap-2.5">
            {sellos.map((s) => {
              const bloqueado = actual.fraccionado && esSinTacc(s.nombre);
              const activo = !bloqueado && sel.sellos.includes(s.id);
              return (
                <button key={s.id} type="button" disabled={bloqueado} aria-pressed={activo} onClick={() => tocar("sellos", s.id)} className={boton(activo, bloqueado)}>
                  <span className="text-2xl leading-none">{iconoSello(s.nombre)}</span>
                  {lindo(s.nombre)}
                  {activo && <span className="text-xs text-[#4c6b3c]">✓ Lo tiene</span>}
                </button>
              );
            })}
          </div>

          {!actual.fraccionado && (
            <>
              <p className="font-bold">
                ¿Tiene octógonos negros? <span className="font-normal text-neutral-500">Tocá cuáles</span>
              </p>
              <div className="grid grid-cols-2 gap-2">
                {OCTOGONOS.map((o) => {
                  const activo = sel.octo.includes(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      aria-pressed={activo}
                      onClick={() => tocar("octo", o)}
                      className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left text-sm font-bold ${activo ? "border-neutral-900 bg-neutral-100" : "border-neutral-200 bg-white"}`}
                    >
                      <i
                        className="h-6 w-6 shrink-0 bg-neutral-900"
                        style={{ clipPath: "polygon(30% 0,70% 0,100% 30%,100% 70%,70% 100%,30% 100%,0 70%,0 30%)" }}
                      />
                      {o}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          <div className="grid gap-2 pt-1">
            <button
              type="button"
              disabled={guardando || faltaSql}
              // Con algún sello u octógono marcado, primero el «¿Estás seguro?». Sin nada, guarda directo.
              onClick={() => (sel.sellos.length || sel.octo.length ? setConfirmar(true) : guardar(true))}
              className="rounded-2xl bg-neutral-900 py-4 text-lg font-bold text-white disabled:opacity-50"
            >
              {guardando ? "Guardando…" : "Guardar y siguiente"}
            </button>
            <button type="button" disabled={guardando || faltaSql} onClick={() => guardar(true)} className="rounded-2xl border-2 border-neutral-900 bg-white py-3.5 text-base font-bold disabled:opacity-50">
              No tiene ningún sello
            </button>
            {!actual.revisado && (
              <button type="button" onClick={saltear} className="py-2 text-sm font-semibold text-neutral-500">
                No lo encuentro, saltear
              </button>
            )}
            {elegidoId && (
              <button type="button" onClick={() => setElegidoId(null)} className="py-2 text-sm font-semibold text-neutral-500">
                Volver a los que faltan
              </button>
            )}
          </div>
        </>
      )}

      {confirmar && actual && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="sellos-seguro">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 flex flex-col gap-3 shadow-2xl">
            <h2 id="sellos-seguro" className="text-2xl font-extrabold">¿Estás seguro?</h2>
            <p>Vas a marcar que <b>{actual.nombre}</b> tiene:</p>
            <ul className="rounded-xl bg-[#eef0e8] p-3 flex flex-col gap-1.5 text-base">
              {sellos.filter((s) => sel.sellos.includes(s.id)).map((s) => (
                <li key={s.id}>{iconoSello(s.nombre)} <b>{lindo(s.nombre)}</b></li>
              ))}
              {sel.octo.map((o) => <li key={o}>⬛ Octógono: {o}</li>)}
            </ul>
            <p className="rounded-xl bg-red-50 p-3 text-[15px] leading-snug text-red-900">
              <b>Mirá bien el paquete.</b> Un cliente celíaco o diabético va a confiar en esto. Si nos equivocamos, se puede enfermar y es un problema serio para WiiGo.
            </p>
            <label className="flex items-center gap-3 font-bold">
              <input type="checkbox" checked={loVi} onChange={(e) => setLoVi(e.target.checked)} className="h-6 w-6 accent-neutral-900" />
              Lo vi impreso en el paquete
            </label>
            <button type="button" disabled={!loVi || guardando} onClick={() => guardar(false)} className="rounded-2xl bg-neutral-900 py-4 text-lg font-bold text-white disabled:opacity-40">
              {guardando ? "Guardando…" : "Sí, guardar y seguir"}
            </button>
            <button type="button" onClick={() => { setConfirmar(false); setLoVi(false); }} className="rounded-2xl border-2 border-neutral-900 bg-white py-3 font-bold">
              Volver a mirar
            </button>
            <small className="text-center text-neutral-500">Queda guardado con tu nombre.</small>
          </div>
        </div>
      )}
    </div>
  );
}
