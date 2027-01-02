"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { guardarSellos } from "@/app/(app)/sellos/actions";
import { OCTOGONOS, esSinTacc, iconoSello, pendiente, type ProductoSellos } from "@/lib/sellos";

// Sellos de los productos (Gonzalo, 16/12, maqueta aprobada): uno por uno, el que
// falta revisar; se tocan los sellos del paquete y «Guardar y siguiente».
type Sello = { id: string; nombre: string };

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const lindo = (t: string) => t.charAt(0) + t.slice(1).toLowerCase().replace(/\s+/g, " ");

// Una fecha de la góndola: mes y año siempre, el día si figura en el paquete.
// idVariante (18/12): en lo que tiene sabores, de qué sabor es la fecha.
type FilaFecha = { mes: number; anio: number; dia: number | null; cantidad: number; idVariante: string | null };
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const finDeMes = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
const aFila = (l: { vence: string; soloMes: boolean; cantidad: number; idVariante?: string | null }): FilaFecha => {
  const [a, m, d] = l.vence.split("-").map(Number);
  return { anio: a, mes: m, dia: l.soloMes ? null : d, cantidad: l.cantidad, idVariante: l.idVariante ?? null };
};
const aLote = (f: FilaFecha) => ({
  ...(f.dia
    ? { vence: `${f.anio}-${String(f.mes).padStart(2, "0")}-${String(f.dia).padStart(2, "0")}`, soloMes: false }
    : { vence: finDeMes(f.anio, f.mes), soloMes: true }),
  cantidad: f.cantidad,
  idVariante: f.idVariante,
});

const CLAVE_BORRADOR = "wiigo-sellos-borrador";
type Borrador = { id: string; sellos: string[]; octo: string[]; filas: FilaFecha[]; sinFecha: boolean; otro: string; cuando: number };

export default function SellosApp({
  productos,
  sellos,
  faltaSql,
  abrir,
  tope = null,
}: {
  productos: ProductoSellos[];
  sellos: Sello[];
  faltaSql: boolean;
  abrir: string | null;
  /** 15 por turno para el equipo (19/12); null = sin tope (el dueño). */
  tope?: { hechos: number; cupo: number } | null;
}) {
  const [lista, setLista] = useState(productos);
  const [salteados, setSalteados] = useState<string[]>([]);
  const [elegidoId, setElegidoId] = useState<string | null>(abrir);
  const [q, setQ] = useState("");
  const [hoy, setHoy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [guardando, empezar] = useTransition();
  // «¿Estás seguro?» (Gonzalo, 16/12): antes de guardar sellos, con el tilde «Lo vi impreso».
  const [confirmar, setConfirmar] = useState(false);
  const [loVi, setLoVi] = useState(false);
  const [otro, setOtro] = useState<{ id: string | null; abierto: boolean; texto: string }>({ id: null, abierto: false, texto: "" });

  const faltan = lista.filter(pendiente);
  // Lo que le queda de su turno: al llegar a 15 se corta (no le sigue dando más).
  const quedanTurno = tope ? Math.max(0, tope.cupo - tope.hechos - hoy) : Infinity;
  const turnoCumplido = quedanTurno <= 0;
  // El que toca: el elegido en el buscador, o el primero que falta (los salteados al final).
  const actual = useMemo(() => {
    if (turnoCumplido) return null;
    if (elegidoId) return lista.find((p) => p.id === elegidoId) ?? null;
    const pend = lista.filter(pendiente);
    return pend.find((p) => !salteados.includes(p.id)) ?? pend.find((p) => p.id === salteados[0]) ?? null;
  }, [lista, elegidoId, salteados, turnoCumplido]);

  const [marcados, setMarcados] = useState<{ id: string | null; sellos: string[]; octo: string[] }>({ id: null, sellos: [], octo: [] });
  // Al cambiar de producto, arranca con lo que ya tenía cargado.
  const sel = marcados.id === actual?.id ? marcados : { id: actual?.id ?? null, sellos: actual?.sellos ?? [], octo: actual?.octogonos ?? [] };

  // Las fechas del producto actual (arranca con las que ya tenía, o una fila vacía si hay stock).
  const sabores = actual?.sabores ?? null;
  // Mes y año arrancan vacíos (2/1): venía puesto el mes actual y, sin querer, 3 productos de Fruppi y
  // uno de Crislo quedaron como vencidos en diciembre.
  const hoyFila = (cantidad = Math.max(1, actual?.hay ?? 1), idVariante: string | null = null): FilaFecha => ({ mes: 0, anio: 0, dia: null, cantidad, idVariante });
  // Con sabores: una fila por cada sabor que hay en la góndola (las fechas viejas sin sabor no sirven).
  const filasIniciales = (): FilaFecha[] => {
    if (!actual) return [];
    if (sabores) {
      const cargadas = actual.lotes.filter((l) => l.idVariante).map(aFila);
      if (cargadas.length) return cargadas;
      return actual.sinFecha ? [] : sabores.filter((s) => s.hay > 0).map((s) => hoyFila(s.hay, s.id));
    }
    return actual.lotes.length ? actual.lotes.map(aFila) : actual.hay > 0 && !actual.sinFecha ? [hoyFila()] : [];
  };
  const [fechasDe, setFechasDe] = useState<{ id: string | null; filas: FilaFecha[]; sinFecha: boolean }>({ id: null, filas: [], sinFecha: false });
  const fe = fechasDe.id === actual?.id ? fechasDe : { id: actual?.id ?? null, filas: filasIniciales(), sinFecha: !!actual?.sinFecha };
  const cambiarFila = (i: number, cambio: Partial<FilaFecha>) => setFechasDe({ ...fe, filas: fe.filas.map((f, k) => (k === i ? { ...f, ...cambio } : f)) });
  const conFecha = fe.filas.reduce((a, f) => a + f.cantidad, 0);
  // Una fecha: día (si figura), mes, año y cuántas unidades.
  const filaUI = (f: FilaFecha, i: number) => (
    <div key={i} className="flex flex-wrap items-end gap-2 rounded-xl bg-[#faf7f0] p-2.5">
      <label className="flex flex-col text-xs font-bold text-neutral-600">
        Día <span className="font-normal">(si figura)</span>
        <select value={f.dia ?? ""} onChange={(e) => cambiarFila(i, { dia: e.target.value ? Number(e.target.value) : null })} className="mt-1 rounded-lg border border-neutral-300 bg-white px-2 py-2 text-base font-semibold text-neutral-900">
          <option value="">—</option>
          {Array.from({ length: 31 }, (_, k) => k + 1).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      <label className="flex flex-col text-xs font-bold text-neutral-600">
        Mes
        <select value={f.mes || ""} onChange={(e) => cambiarFila(i, { mes: Number(e.target.value) })} className="mt-1 rounded-lg border border-neutral-300 bg-white px-2 py-2 text-base font-semibold text-neutral-900">
          <option value="">Elegí</option>
          {MESES.map((m, k) => <option key={m} value={k + 1}>{m}</option>)}
        </select>
      </label>
      <label className="flex flex-col text-xs font-bold text-neutral-600">
        Año
        <select value={f.anio || ""} onChange={(e) => cambiarFila(i, { anio: Number(e.target.value) })} className="mt-1 rounded-lg border border-neutral-300 bg-white px-2 py-2 text-base font-semibold text-neutral-900">
          <option value="">Elegí</option>
          {Array.from({ length: 8 }, (_, k) => anioHoy - 1 + k).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </label>
      <span className="ml-auto flex items-center gap-2">
        <button type="button" aria-label="Uno menos" onClick={() => cambiarFila(i, { cantidad: Math.max(1, f.cantidad - 1) })} className="h-10 w-10 rounded-full border border-neutral-300 bg-white text-xl">−</button>
        <b className="w-8 text-center text-lg tabular-nums">{f.cantidad}</b>
        <button type="button" aria-label="Uno más" onClick={() => cambiarFila(i, { cantidad: f.cantidad + 1 })} className="h-10 w-10 rounded-full border border-neutral-300 bg-white text-xl">+</button>
        <button type="button" aria-label="Sacar esta fecha" onClick={() => setFechasDe({ ...fe, filas: fe.filas.filter((_, k) => k !== i) })} className="px-2 text-lg text-neutral-500">✕</button>
      </span>
    </div>
  );
  const pideFechas = !!actual && (actual.hay > 0 || fe.filas.length > 0);
  const anioHoy = new Date().getFullYear();

  // Lo que va haciendo queda guardado en la tablet (Gonzalo, 17/12): si está contando 50
  // alfajores, va por el 27 y entra un cliente, al volver sigue el MISMO producto con lo que
  // ya había cargado. Se borra al guardar o al saltearlo; dura 12 horas.
  const [retomado, setRetomado] = useState(false);
  const cargoBorrador = useRef(false);
  useEffect(() => {
    if (cargoBorrador.current) return;
    cargoBorrador.current = true;
    if (abrir) return;
    try {
      const b = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) ?? "null") as Borrador | null;
      if (!b || Date.now() - b.cuando > 12 * 3600000) return localStorage.removeItem(CLAVE_BORRADOR);
      if (!productos.some((p) => p.id === b.id)) return;
      setElegidoId(b.id);
      setMarcados({ id: b.id, sellos: b.sellos, octo: b.octo });
      setFechasDe({ id: b.id, filas: b.filas, sinFecha: b.sinFecha });
      if (b.otro) setOtro({ id: b.id, abierto: true, texto: b.otro });
      setRetomado(true);
    } catch {
      /* sin borrador */
    }
  }, [abrir, productos]);
  useEffect(() => {
    if (!cargoBorrador.current || !actual) return;
    // Solo cuando ya tocó algo de este producto (sellos o fechas).
    if (marcados.id !== actual.id && fechasDe.id !== actual.id) return;
    const b: Borrador = { id: actual.id, sellos: sel.sellos, octo: sel.octo, filas: fe.filas, sinFecha: fe.sinFecha, otro: otro.id === actual.id ? otro.texto : "", cuando: Date.now() };
    try {
      localStorage.setItem(CLAVE_BORRADOR, JSON.stringify(b));
    } catch {
      /* tablet sin lugar: sigue igual */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marcados, fechasDe, otro, actual?.id]);
  const borrarBorrador = () => {
    try {
      localStorage.removeItem(CLAVE_BORRADOR);
    } catch {
      /* nada */
    }
    setRetomado(false);
  };

  const encontrados = q.trim().length >= 2 ? lista.filter((p) => norm(p.nombre + " " + p.marca).includes(norm(q.trim()))).slice(0, 8) : [];

  function tocar(tipo: "sellos" | "octo", valor: string) {
    const l = sel[tipo];
    setMarcados({ ...sel, [tipo]: l.includes(valor) ? l.filter((x) => x !== valor) : [...l, valor] });
  }

  function guardar(sinSellos: boolean) {
    if (!actual) return;
    setError(null);
    const s = sinSellos ? [] : sel.sellos, o = sinSellos ? [] : sel.octo;
    if (pideFechas && !fe.sinFecha && fe.filas.length === 0) {
      setConfirmar(false);
      return setError("Cargá la fecha de vencimiento o tocá «No trae fecha».");
    }
    const sinCargar = sabores && !fe.sinFecha ? sabores.filter((x) => x.hay > 0 && !fe.filas.some((f) => f.idVariante === x.id)) : [];
    if (sinCargar.length) {
      setConfirmar(false);
      return setError(`Falta la fecha de: ${sinCargar.map((x) => x.nombre).join(", ")}.`);
    }
    if (pideFechas && !fe.sinFecha && fe.filas.some((f) => f.cantidad > 0 && (!f.mes || !f.anio))) {
      setConfirmar(false);
      return setError("Falta elegir el mes y el año de alguna fecha: mirá el paquete.");
    }
    if (pideFechas && !fe.sinFecha && fe.filas.some((f) => f.dia && f.dia > Number(finDeMes(f.anio, f.mes).slice(8)))) {
      setConfirmar(false);
      return setError("Hay una fecha que no existe: revisá el día y el mes.");
    }
    const lotes = fe.sinFecha ? [] : fe.filas.filter((f) => f.cantidad > 0).map(aLote);
    const eraPendiente = pendiente(actual);
    empezar(async () => {
      const otroTexto = otro.id === actual.id && otro.texto.trim() ? otro.texto.trim() : null;
      const r = await guardarSellos(actual.id, s, o, sinSellos, pideFechas ? { lotes, sinFecha: fe.sinFecha } : null, otroTexto);
      if (!r.error) setOtro({ id: null, abierto: false, texto: "" });
      setConfirmar(false);
      setLoVi(false);
      if (r.error) return setError(r.error);
      setLista((l) =>
        l.map((p) =>
          p.id === actual.id
            ? {
                ...p,
                sellos: s,
                octogonos: o,
                revisado: true,
                revisadoPor: r.revisadoPor ?? null,
                lotes: pideFechas ? lotes : p.lotes,
                necesitaFechas: false,
                sinFecha: pideFechas ? fe.sinFecha : p.sinFecha,
              }
            : p
        )
      );
      if (eraPendiente) setHoy((n) => n + 1);
      borrarBorrador();
      setSalteados((x) => x.filter((id) => id !== actual.id));
      setElegidoId(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function saltear() {
    if (!actual) return;
    borrarBorrador();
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
        <h1 className="text-2xl font-extrabold">Revisar productos</h1>
        <p className="text-sm text-neutral-600">Sellos y fechas de vencimiento de lo que viene cerrado de fábrica.</p>
        {retomado && actual && (
          <p className="text-sm font-semibold rounded-xl bg-[#eef0e8] text-[#2f4724] px-3 py-2" role="status">
            Seguís donde lo dejaste: {actual.nombre}, con lo que ya habías contado.
          </p>
        )}
        {tope ? (
          <>
            <p className="text-base text-neutral-700">
              Este turno: <b>{Math.min(tope.cupo, tope.hechos + hoy)}</b> de <b>{tope.cupo}</b>
              {!turnoCumplido && <> · te quedan <b>{quedanTurno}</b></>}
            </p>
            <div className="h-2 rounded-full bg-neutral-200 overflow-hidden">
              <div className="h-full bg-[#b6bca2]" style={{ width: `${Math.min(100, ((tope.hechos + hoy) / tope.cupo) * 100)}%` }} />
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-600">
              Faltan <b>{faltan.length}</b> de {lista.length}
              {hoy > 0 && <> · hoy revisaste <b>{hoy}</b></>}
            </p>
            <div className="h-2 rounded-full bg-neutral-200 overflow-hidden">
              <div className="h-full bg-[#b6bca2]" style={{ width: `${lista.length ? ((lista.length - faltan.length) / lista.length) * 100 : 0}%` }} />
            </div>
          </>
        )}
      </header>

      {faltaSql && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          Todavía no se puede guardar: falta preparar la base (Gonzalo: correr <b>sql/sellos-productos.sql</b> en Supabase).
        </p>
      )}

      <div className={`relative ${turnoCumplido ? "hidden" : ""}`}>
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

      {turnoCumplido ? (
        <div className="rounded-2xl bg-[#eef0e8] p-6 text-center text-[#2f4724]">
          <p className="text-lg font-bold">¡Listo! Ya revisaste los {tope?.cupo} de este turno.</p>
          <p className="mt-1 text-sm">Los que faltan quedan para el turno que viene.</p>
          <a href="/" className="mt-4 inline-block rounded-xl bg-[#2f4724] px-5 py-3 font-bold text-white">Volver al inicio</a>
        </div>
      ) : !actual ? (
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
              {actual.revisado && actual.necesitaFechas && <span className="text-xs text-amber-700 font-semibold">Entró mercadería nueva: cargá las fechas que hay ahora</span>}
              {actual.revisado && !actual.necesitaFechas && <span className="text-xs text-[#4c6b3c] font-semibold">Ya revisado{actual.revisadoPor ? ` por ${actual.revisadoPor}` : ""}: podés corregirlo</span>}
              {actual.hay > 0 && <span className="text-xs text-neutral-500">Hay {actual.hay} según el sistema</span>}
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

          {pideFechas && (
            <div className="flex flex-col gap-3 rounded-2xl border-2 border-neutral-900 bg-white p-4">
              <p className="font-bold">
                📅 ¿Cuándo vencen? <span className="font-normal text-neutral-500">Mirá todos los de la góndola</span>
              </p>
              {!fe.sinFecha && sabores ? (
                // Con sabores (18/12): cada sabor con sus fechas, porque cada uno puede vencer distinto.
                <>
                  <p className="text-sm text-neutral-600 -mt-1">Tiene sabores: mirá la fecha de <b>cada sabor</b>.</p>
                  {sabores.map((s) => {
                    const delSabor = fe.filas.map((f, i) => ({ f, i })).filter((x) => x.f.idVariante === s.id);
                    const puestas = delSabor.reduce((a, x) => a + x.f.cantidad, 0);
                    return (
                      <div key={s.id} className="flex flex-col gap-2 rounded-xl border border-neutral-200 p-2.5">
                        <p className="flex items-baseline justify-between gap-2">
                          <b className="text-base">{s.nombre}</b>
                          <span className={`text-xs font-bold ${s.hay === 0 ? "text-neutral-400" : puestas === s.hay ? "text-[#4c6b3c]" : "text-amber-700"}`}>
                            {s.hay === 0 ? "sin stock" : puestas === s.hay ? `✓ ${puestas} de ${s.hay}` : `${puestas} de ${s.hay} con fecha`}
                          </span>
                        </p>
                        {delSabor.map(({ f, i }) => filaUI(f, i))}
                        <button
                          type="button"
                          onClick={() => setFechasDe({ ...fe, filas: [...fe.filas, hoyFila(delSabor.length ? 1 : Math.max(1, s.hay), s.id)] })}
                          className="self-start rounded-lg border border-neutral-400 px-3 py-1.5 text-sm font-bold"
                        >
                          + {delSabor.length ? "Otra fecha" : "Fecha"} de {s.nombre}
                        </button>
                      </div>
                    );
                  })}
                </>
              ) : (
                !fe.sinFecha && fe.filas.map((f, i) => filaUI(f, i))
              )}
              {!fe.sinFecha && !sabores && (
                <button type="button" onClick={() => setFechasDe({ ...fe, filas: [...fe.filas, { ...hoyFila(), cantidad: 1 }] })} className="rounded-xl border-2 border-neutral-900 py-2.5 font-bold">
                  + Otra fecha
                </button>
              )}
              {!fe.sinFecha && !sabores && fe.filas.length > 0 && (
                <p className={`text-sm font-bold ${conFecha === actual.hay ? "text-[#4c6b3c]" : "text-amber-700"}`}>
                  {conFecha === actual.hay
                    ? `✓ ${conFecha} de ${actual.hay} unidades con fecha`
                    : `Pusiste ${conFecha} y el sistema dice que hay ${actual.hay}: fijate si hay otro escondido o si falta alguno.`}
                </p>
              )}
              <button
                type="button"
                aria-pressed={fe.sinFecha}
                onClick={() =>
                  setFechasDe({
                    ...fe,
                    sinFecha: !fe.sinFecha,
                    filas: !fe.sinFecha ? [] : sabores ? sabores.filter((s) => s.hay > 0).map((s) => hoyFila(s.hay, s.id)) : [hoyFila()],
                  })
                }
                className={`rounded-xl border-2 py-2.5 font-bold ${fe.sinFecha ? "border-[#4c6b3c] bg-[#eef0e8] text-[#2f4724]" : "border-neutral-200"}`}
              >
                {fe.sinFecha ? "✓ No trae fecha de vencimiento" : "No trae fecha de vencimiento"}
              </button>
            </div>
          )}

          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          {/* «Tiene otro sello» (Gonzalo, 16/12): lo que no está en la lista, escrito; le llega a Gonzalo. */}
          {otro.id === actual.id && otro.abierto ? (
            <label className="flex flex-col gap-1.5 rounded-2xl border-2 border-neutral-200 bg-white p-3 text-sm font-bold">
              ¿Qué otro sello tiene? <span className="font-normal text-neutral-500">Escribilo como está en el paquete. Le llega a Gonzalo.</span>
              <input
                value={otro.texto}
                maxLength={80}
                onChange={(e) => setOtro({ ...otro, texto: e.target.value })}
                placeholder="Ej: Sin conservantes, Apto keto…"
                className="rounded-xl border border-neutral-300 px-3 py-2.5 text-base font-normal"
              />
            </label>
          ) : (
            <button type="button" onClick={() => setOtro({ id: actual.id, abierto: true, texto: "" })} className="rounded-2xl border-2 border-dashed border-neutral-300 py-2.5 text-sm font-bold text-neutral-700">
              + Tiene otro sello que no está en la lista
            </button>
          )}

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
            {pendiente(actual) && (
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
