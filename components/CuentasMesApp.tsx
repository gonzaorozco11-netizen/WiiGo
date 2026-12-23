"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CuentasMes, LineaCuenta, OpcionGasto } from "@/lib/cuentasMes";
import { Modal, Saldar } from "@/components/AgendaApp";
import { anotarGasto, anotarIngreso, guardarMontoFijo, pagarFijoDelMes } from "@/app/(app)/agenda/cuentas-actions";

// Cuentas del mes (Gonzalo, 23/12; maqueta https://claude.ai/artifact/8soCFUciws33kUbx7NbyZg):
// cómo cierra el mes y cómo va hoy, todo en el mes al que corresponde; anotar un gasto
// o un ingreso sin repetir categorías; cambiar el monto de la luz; y cuántas marcas faltan.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const pesos = (v: number) => `${v < 0 ? "−" : ""}$${Math.round(Math.abs(v)).toLocaleString("es-AR")}`;
const ddmm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
const quitarTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const numero = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

function mesVecino(mes: string, d: number) {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
const nombreMes = (p: string) => MESES[Number(p.slice(5, 7)) - 1];
const Mayus = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const PRECIO_ISLA = 85000;
const PRECIO_FRIO = 80000;
const LUZ_HELADERA = 20000;

type Abierto =
  | null
  | { tipo: "gasto" }
  | { tipo: "ingreso" }
  | { tipo: "saldar"; linea: LineaCuenta }
  | { tipo: "pagarFijo"; linea: LineaCuenta };

export default function CuentasMesApp({ cuentas, echeq, abrirGasto = false }: { cuentas: CuentasMes; echeq: React.ReactNode; abrirGasto?: boolean }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState<Abierto>(abrirGasto ? { tipo: "gasto" } : null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [isla, setIsla] = useState(0);
  const [frio, setFrio] = useState(0);
  const { lineas, periodo } = cuentas;
  const [anio, mesN] = periodo.split("-").map(Number);

  const t = useMemo(() => {
    const sum = (f: (l: LineaCuenta) => boolean, k: "fin" | "hoy" = "fin") => lineas.filter(f).reduce((a, l) => a + l[k], 0);
    const inF = sum((l) => l.entra);
    const outF = sum((l) => !l.entra);
    return {
      inF,
      outF,
      fin: inF - outF,
      hoy: sum((l) => l.entra, "hoy") - sum((l) => !l.entra, "hoy"),
      aCobrar: sum((l) => l.entra && l.estado === "PENDIENTE"),
      aPagar: sum((l) => !l.entra && l.estado === "PENDIENTE"),
    };
  }, [lineas]);

  function listo(texto: string) {
    setAbierto(null);
    setAviso(texto);
    router.refresh();
  }

  const conMarcas = t.fin + isla * PRECIO_ISLA + frio * PRECIO_FRIO - Math.ceil(frio / 5) * LUZ_HELADERA;
  const cubre = t.outF > 0 ? Math.round((t.inF / t.outF) * 100) : 100;
  const faltanMarcas = (r: number) => Math.ceil(-r / PRECIO_ISLA);

  const grupoGastos: { clave: LineaCuenta["grupo"]; titulo: string }[] = [
    { clave: "SUELDO", titulo: "Sueldos" },
    { clave: "FIJO", titulo: "Gastos fijos" },
    { clave: "VARIABLE", titulo: "Gastos variables del mes" },
  ];

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex items-center gap-1.5">
          <Link href={`/agenda?mes=${mesVecino(periodo, -1)}`} aria-label="Mes anterior" className="h-10 w-10 grid place-items-center rounded-lg border border-neutral-200 bg-white text-lg text-neutral-600">
            ‹
          </Link>
          <h1 className="text-[22px] font-bold text-neutral-900 mx-1.5">
            {Mayus(MESES[mesN - 1])} {anio}
          </h1>
          <Link href={`/agenda?mes=${mesVecino(periodo, 1)}`} aria-label="Mes siguiente" className="h-10 w-10 grid place-items-center rounded-lg border border-neutral-200 bg-white text-lg text-neutral-600">
            ›
          </Link>
        </div>
        <span className="text-[13px] text-neutral-500">
          {cuentas.esActual ? `Hoy ${cuentas.diaHoy} · faltan ${cuentas.diasMes - cuentas.diaHoy} días · ` : ""}sin IVA
        </span>
        <div className="flex flex-wrap gap-2 ml-auto w-full sm:w-auto">
          <button type="button" className="flex-1 sm:flex-none rounded-lg bg-emerald-700 text-white px-4 py-2.5 text-sm font-semibold" onClick={() => setAbierto({ tipo: "gasto" })}>
            + Anotar gasto
          </button>
          <button type="button" className="flex-1 sm:flex-none rounded-lg border-2 border-blue-700 text-blue-800 bg-white px-4 py-2 text-sm font-semibold" onClick={() => setAbierto({ tipo: "ingreso" })}>
            + Anotar ingreso
          </button>
          <a href="#echeq" className="flex-1 sm:flex-none text-center rounded-lg border-2 border-neutral-900 bg-white px-4 py-2 text-sm font-semibold">
            Echeq
          </a>
        </div>
      </div>

      {aviso && (
        <p className="text-sm bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-3 mb-3" role="status">
          {aviso}
        </p>
      )}
      {cuentas.avisos.map((a) => (
        <p key={a} className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 mb-3">
          {a}
        </p>
      ))}

      <div className="flex flex-wrap gap-4 items-start">
        <div className="flex-[999_1_560px] min-w-0 space-y-4">
          <section className="bg-white border border-neutral-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div>
              <span className="text-[13px] font-medium text-neutral-500">{cuentas.esActual ? "A fin de mes cerrás en" : "El mes cerró en"}</span>
              <p className={`tipo-titulo text-[40px] sm:text-[52px] leading-none font-extrabold tabular-nums mt-1 ${t.fin < 0 ? "text-red-700" : "text-emerald-800"}`}>{pesos(t.fin)}</p>
              <span className={`inline-block mt-2.5 rounded-full px-3 py-1 text-[13px] font-semibold ${t.fin < 0 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
                {t.fin < 0 ? `Te faltan ${faltanMarcas(t.fin)} marcas de isla para no perder` : "Estás arriba del equilibrio"}
              </span>
            </div>
            <div>
              <div className="flex justify-between text-[13px] text-neutral-500 mb-1.5">
                <span>
                  Los ingresos cubren <b className="text-neutral-900 tabular-nums">{cubre} %</b> de los gastos
                </span>
                <span>Equilibrio</span>
              </div>
              <div className="relative h-3 rounded-full bg-neutral-100">
                <div className="h-full rounded-full bg-gradient-to-r from-blue-400 to-blue-600" style={{ width: `${Math.min(cubre, 100)}%` }} />
                <div className="absolute right-0 -top-1 -bottom-1 w-0.5 rounded bg-neutral-900" />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {cuentas.esActual && (
                <div className="col-span-2 sm:col-span-1 rounded-xl bg-neutral-100 p-3">
                  <span className="block text-xs font-semibold text-neutral-600">Hoy llevás</span>
                  <b className={`tipo-titulo block text-[19px] tabular-nums mt-0.5 ${t.hoy < 0 ? "text-red-700" : "text-emerald-800"}`}>{pesos(t.hoy)}</b>
                </div>
              )}
              <div className="rounded-xl bg-blue-50 p-3">
                <span className="block text-xs font-semibold text-blue-800">Te falta cobrar</span>
                <b className="tipo-titulo block text-[19px] tabular-nums mt-0.5">{pesos(t.aCobrar)}</b>
              </div>
              <div className="rounded-xl bg-orange-50 p-3">
                <span className="block text-xs font-semibold text-orange-900">Te falta pagar</span>
                <b className="tipo-titulo block text-[19px] tabular-nums mt-0.5">{pesos(t.aPagar)}</b>
              </div>
            </div>
          </section>

          <section className="bg-white border border-neutral-200 rounded-2xl px-5 pt-4 pb-2 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-blue-800 flex items-center gap-2">
                <i className="h-2.5 w-2.5 rounded-sm bg-blue-600 inline-block" /> Ingresos
              </h2>
              <b className="tipo-titulo text-lg tabular-nums">{pesos(t.inF)}</b>
            </div>
            <ul className="divide-y divide-neutral-100">
              {lineas.filter((l) => l.entra).map((l) => (
                <Fila key={l.id} l={l} periodo={periodo} hoy={cuentas.hoy} onAccion={setAbierto} onListo={listo} />
              ))}
            </ul>
            {!lineas.some((l) => l.entra) && <p className="text-sm text-neutral-500 py-3">Nada este mes.</p>}
          </section>

          <section className="bg-white border border-neutral-200 rounded-2xl px-5 pt-4 pb-2 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-orange-900 flex items-center gap-2">
                <i className="h-2.5 w-2.5 rounded-sm bg-orange-500 inline-block" /> Gastos
              </h2>
              <b className="tipo-titulo text-lg tabular-nums">{pesos(t.outF)}</b>
            </div>
            {grupoGastos.map((g) => {
              const deG = lineas.filter((l) => !l.entra && l.grupo === g.clave);
              return (
                <div key={g.clave}>
                  <p className="flex justify-between pt-3.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-orange-700">
                    <span>{g.titulo}</span>
                    <span className="tabular-nums">{pesos(deG.reduce((a, l) => a + l.fin, 0))}</span>
                  </p>
                  {deG.length === 0 ? (
                    <p className="text-[13px] text-neutral-500 pb-2">{g.clave === "VARIABLE" ? "Todavía nada. Anotalo con «+ Anotar gasto»." : "Nada este mes."}</p>
                  ) : (
                    <ul className="divide-y divide-neutral-100">
                      {deG.map((l) => (
                        <Fila key={l.id} l={l} periodo={periodo} hoy={cuentas.hoy} onAccion={setAbierto} onListo={listo} />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </section>

          <section id="echeq" className="bg-white border border-neutral-200 rounded-2xl p-5 shadow-sm">
            <h2 className="text-lg font-bold text-neutral-900">Echeq y pagos con fecha</h2>
            <p className="text-xs text-neutral-500 mb-3">Los echeq que emitiste, con su fecha de cobro. Si son de mercadería no se suman a los gastos (ya cuentan por Compras).</p>
            {echeq}
          </section>
        </div>

        <aside className="flex-[1_1_320px] min-w-0 space-y-4">
          <Resultado lineas={lineas} fin={t.fin} inF={t.inF} />

          <section className="bg-white border border-neutral-200 rounded-2xl p-5 shadow-sm">
            <h2 className="text-lg font-bold text-neutral-900">¿Y si sumo marcas?</h2>
            <label className="flex justify-between text-sm font-semibold mt-3" htmlFor="sim-isla">
              Marcas en las islas <span className="font-medium text-neutral-500">{pesos(PRECIO_ISLA)} c/u</span>
            </label>
            <div className="flex items-center gap-3">
              <input id="sim-isla" type="range" min={0} max={32} value={isla} onChange={(e) => setIsla(Number(e.target.value))} className="flex-1 h-9 accent-blue-600" />
              <output className="tipo-titulo text-[22px] font-extrabold w-8 text-right">{isla}</output>
            </div>
            <label className="flex justify-between text-sm font-semibold mt-2" htmlFor="sim-frio">
              Posiciones de frío <span className="font-medium text-neutral-500">{pesos(PRECIO_FRIO)} c/u</span>
            </label>
            <div className="flex items-center gap-3">
              <input id="sim-frio" type="range" min={0} max={10} value={frio} onChange={(e) => setFrio(Number(e.target.value))} className="flex-1 h-9 accent-blue-600" />
              <output className="tipo-titulo text-[22px] font-extrabold w-8 text-right">{frio}</output>
            </div>
            <div className="mt-3 rounded-xl bg-neutral-100 p-3.5 text-sm">
              Cerrarías en
              <b className={`tipo-titulo block text-2xl font-extrabold tabular-nums ${conMarcas < 0 ? "text-red-700" : "text-emerald-800"}`}>{pesos(conMarcas)}</b>
              {conMarcas >= 0 ? "Ganás." : `Te faltan ${faltanMarcas(conMarcas)} marcas de isla para no perder.`}
            </div>
            <p className="text-[11px] text-neutral-500 mt-2">Las heladeras suman ~{pesos(LUZ_HELADERA)} de luz cada una (estimado).</p>
          </section>
        </aside>
      </div>

      {abierto?.tipo === "gasto" && <AnotarGastoModal cuentas={cuentas} onCerrar={() => setAbierto(null)} onListo={listo} />}
      {abierto?.tipo === "ingreso" && <AnotarIngresoModal cuentas={cuentas} onCerrar={() => setAbierto(null)} onListo={listo} />}
      {abierto?.tipo === "saldar" && abierto.linea.accion?.tipo === "SALDAR" && (
        <Modal titulo={abierto.linea.titulo} onCerrar={() => setAbierto(null)}>
          <p className="text-sm text-neutral-600">
            {abierto.linea.entra ? "A cobrar" : "A pagar"}: <b className="tabular-nums">{pesos(abierto.linea.accion.item.monto ?? abierto.linea.fin)}</b>
            {abierto.linea.grupo === "CANON" ? " (con IVA)" : ""}
          </p>
          <Saldar item={abierto.linea.accion.item} hoy={cuentas.hoy} onListo={listo} />
        </Modal>
      )}
      {abierto?.tipo === "pagarFijo" && <PagarFijoModal linea={abierto.linea} periodo={periodo} hoy={cuentas.hoy} onCerrar={() => setAbierto(null)} onListo={listo} />}
    </div>
  );
}

// ---------- Una línea ----------

function iniciales(s: string) {
  return s
    .replace(/^(Canon|Sueldo) /, "")
    .split(/[\s·()]+/)
    .filter((w) => w && /\p{L}/u.test(w[0]))
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function Fila({ l, periodo, hoy, onAccion, onListo }: { l: LineaCuenta; periodo: string; hoy: string; onAccion: (a: Abierto) => void; onListo: (t: string) => void }) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(String(Math.round(l.fin)));
  const [guardando, setGuardando] = useState(false);
  const entra = l.entra;

  async function guardarMonto() {
    const m = numero(valor);
    setEditando(false);
    if (!(m > 0) || Math.round(m) === Math.round(l.fin) || !l.idRecurrente) return;
    setGuardando(true);
    const r = await guardarMontoFijo(l.idRecurrente, periodo, m).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    onListo(r.error ?? `${l.titulo}: ${pesos(m)} este mes.`);
  }

  let tag: React.ReactNode;
  if (l.estado === "COBRADO" || l.estado === "PAGADO") {
    tag = (
      <span className="rounded-full bg-emerald-50 px-2 text-xs font-semibold text-emerald-700">
        {l.estado === "COBRADO" ? "Cobrado" : "Pagado"}
        {l.fecha ? ` el ${ddmm(l.fecha)}` : ""}
      </span>
    );
  } else if (l.estado === "AUTO") tag = <span className="rounded-full bg-neutral-100 px-2 text-xs font-semibold text-neutral-600">Sale solo</span>;
  else {
    const vencido = l.fecha && l.fecha < hoy;
    tag = (
      <span className={`rounded-full px-2 text-xs font-semibold ${vencido ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>
        {l.cuando ?? (l.fecha ? `${vencido ? (entra ? "Se cobraba" : "Vencía") : entra ? "Se cobra" : "Se paga"} el ${ddmm(l.fecha)}` : entra ? "A cobrar" : "A pagar")}
      </span>
    );
  }

  let accion: React.ReactNode = null;
  if (l.estado === "COBRADO" || l.estado === "PAGADO") {
    accion = (
      <span className="h-7 w-7 rounded-full bg-emerald-50 text-emerald-700 grid place-items-center font-extrabold" aria-hidden>
        ✓
      </span>
    );
  } else if (l.accion?.tipo === "SALDAR") {
    accion = (
      <button type="button" className={`rounded-full px-3 py-1.5 text-[13px] font-bold text-white ${entra ? "bg-blue-700" : "bg-neutral-900"}`} onClick={() => onAccion({ tipo: "saldar", linea: l })}>
        {entra ? "Cobrado" : "Pagado"}
      </button>
    );
  } else if (l.accion?.tipo === "PAGAR_FIJO") {
    accion = (
      <button type="button" className="rounded-full bg-neutral-900 px-3 py-1.5 text-[13px] font-bold text-white" onClick={() => onAccion({ tipo: "pagarFijo", linea: l })}>
        Pagado
      </button>
    );
  } else if (l.accion?.tipo === "LINK") {
    accion = (
      <Link href={l.accion.href} className="rounded-full border border-neutral-300 px-3 py-1.5 text-[13px] font-semibold text-neutral-800">
        {l.accion.texto}
      </Link>
    );
  }

  return (
    <li className="flex items-center gap-3 py-3">
      <span className={`hidden sm:grid h-[38px] w-[38px] shrink-0 place-items-center rounded-xl text-sm font-bold tipo-titulo ${entra ? "bg-blue-50 text-blue-700" : "bg-orange-50 text-orange-700"}`} aria-hidden>
        {iniciales(l.titulo)}
      </span>
      <div className="flex-1 min-w-0">
        <b className="block text-[15px] font-semibold text-neutral-900">{l.titulo}</b>
        <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-neutral-500 mt-0.5">
          {l.detalle && <span>{l.detalle}</span>}
          {tag}
        </span>
      </div>
      <div className="text-right shrink-0">
        {editando ? (
          <input
            autoFocus
            inputMode="numeric"
            aria-label={`Monto de ${l.titulo} este mes`}
            className="w-28 rounded-lg border-2 border-blue-600 px-2 py-1 text-right text-base font-bold tabular-nums"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            onBlur={guardarMonto}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        ) : l.idRecurrente ? (
          <button
            type="button"
            disabled={guardando}
            className="rounded-lg border border-dashed border-orange-300 bg-orange-50 px-2.5 py-1 tipo-titulo text-base font-bold tabular-nums"
            aria-label={`Cambiar el monto de ${l.titulo} este mes`}
            onClick={() => setEditando(true)}
          >
            {pesos(l.fin)} ✎
          </button>
        ) : (
          <b className="tipo-titulo block text-base font-bold tabular-nums">{pesos(l.fin)}</b>
        )}
        {l.idRecurrente ? (
          <small className={`block text-xs ${l.estimado ? "font-semibold text-amber-700" : "text-neutral-500"}`}>{l.estimado ? "estimado" : "este mes"}</small>
        ) : l.hoy !== l.fin ? (
          <small className="block text-xs text-neutral-500 tabular-nums">hoy {pesos(l.hoy)}</small>
        ) : l.estimado ? (
          <small className="block text-xs font-semibold text-amber-700">estimado</small>
        ) : null}
      </div>
      <div className="shrink-0 sm:w-[92px] flex justify-end">{accion}</div>
    </li>
  );
}

// ---------- El resultado del mes, con el detalle de cada línea ----------

function Resultado({ lineas, fin, inF }: { lineas: LineaCuenta[]; fin: number; inF: number }) {
  const grupos: { titulo: string; entra: boolean; filas: LineaCuenta[] }[] = [
    { titulo: "Canon de las marcas", entra: true, filas: lineas.filter((l) => l.grupo === "CANON") },
    { titulo: "Comisiones", entra: true, filas: lineas.filter((l) => l.grupo === "COMISION") },
    { titulo: "Dietética", entra: true, filas: lineas.filter((l) => l.grupo === "DIETETICA") },
    { titulo: "Otros ingresos", entra: true, filas: lineas.filter((l) => l.grupo === "OTRO_INGRESO") },
    { titulo: "Sueldos", entra: false, filas: lineas.filter((l) => l.grupo === "SUELDO") },
    { titulo: "Gastos fijos", entra: false, filas: lineas.filter((l) => l.grupo === "FIJO") },
    { titulo: "Gastos variables", entra: false, filas: lineas.filter((l) => l.grupo === "VARIABLE") },
  ];
  const grupo = (g: (typeof grupos)[number]) => {
    if (!g.filas.length) return null;
    const total = g.filas.reduce((a, l) => a + l.fin, 0) * (g.entra ? 1 : -1);
    // Una sola línea con su propio detalle (comisiones, dietética): se abre ese detalle.
    const sub = g.filas.length === 1 && g.filas[0].sub.length ? g.filas[0].sub : g.filas.map((l) => ({ nombre: l.titulo.replace(/^(Canon|Sueldo) /, ""), monto: l.fin }));
    return (
      <details key={g.titulo} className="group border-b border-neutral-100">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm">
          <span>
            <span className="inline-block w-4 font-bold text-neutral-400 transition-transform group-open:rotate-90">›</span>
            {g.titulo}
          </span>
          <span className="font-semibold tabular-nums">{pesos(total)}</span>
        </summary>
        <div className="mb-2.5 rounded-lg bg-neutral-100 px-3 py-1.5">
          {sub.map((s, i) => (
            <div key={`${s.nombre}-${i}`} className="flex justify-between gap-3 py-0.5 text-[13px] text-neutral-600">
              <span>{s.nombre}</span>
              <span className="font-semibold tabular-nums">{pesos(g.entra || s.monto < 0 ? s.monto : -s.monto)}</span>
            </div>
          ))}
        </div>
      </details>
    );
  };
  return (
    <section className="bg-white border border-neutral-200 rounded-2xl p-5 shadow-sm">
      <h2 className="text-lg font-bold text-neutral-900">Resultado del mes</h2>
      <p className="text-xs text-neutral-500">Sin IVA · a fin de mes · tocá cada línea para ver el detalle</p>
      <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700 pt-3 pb-1">Ingresos</p>
      {grupos.filter((g) => g.entra).map(grupo)}
      <div className="flex justify-between pt-2 text-sm font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{pesos(inF)}</span>
      </div>
      <p className="text-[11px] font-bold uppercase tracking-wider text-orange-700 pt-3 pb-1">Lo que cuesta</p>
      {grupos.filter((g) => !g.entra).map(grupo)}
      <div className="mt-2 flex justify-between border-t-2 border-neutral-900 pt-2.5 tipo-titulo text-[17px] font-bold">
        <span>Resultado</span>
        <span className={`tabular-nums ${fin < 0 ? "text-red-700" : "text-emerald-800"}`}>{pesos(fin)}</span>
      </div>
      <Link href="/resultado-mes" className="block text-sm font-semibold text-accent pt-3">
        Ver el Estado de Resultados →
      </Link>
    </section>
  );
}

// ---------- Formularios ----------

const etiqueta = "block text-sm font-semibold text-neutral-800 mb-1";
const campo = "w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base bg-white";

function SiNo({ valor, onCambio, si, no }: { valor: boolean; onCambio: (v: boolean) => void; si: string; no: string }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-neutral-100 p-1">
      {[
        { v: true, t: si },
        { v: false, t: no },
      ].map((o) => (
        <button
          key={o.t}
          type="button"
          aria-pressed={valor === o.v}
          className={`rounded-lg py-2 text-sm font-semibold ${valor === o.v ? "bg-white text-neutral-900 shadow" : "text-neutral-600"}`}
          onClick={() => onCambio(o.v)}
        >
          {o.t}
        </button>
      ))}
    </div>
  );
}

function mesesParaImputar(hoy: string, periodo: string) {
  const actual = hoy.slice(0, 7);
  const lista = [mesVecino(actual, -1), actual, mesVecino(actual, 1)];
  if (!lista.includes(periodo)) lista.push(periodo);
  return lista.sort();
}

function proximoCinco(hoy: string) {
  const sig = mesVecino(hoy.slice(0, 7), 1);
  return `${sig}-05`;
}

function AnotarGastoModal({ cuentas, onCerrar, onListo }: { cuentas: CuentasMes; onCerrar: () => void; onListo: (t: string) => void }) {
  const [que, setQue] = useState("");
  const [elegida, setElegida] = useState<OpcionGasto | null>(null);
  const [esNueva, setEsNueva] = useState(false);
  const [idCategoria, setIdCategoria] = useState("");
  const [monto, setMonto] = useState("");
  const [periodo, setPeriodo] = useState(cuentas.periodo);
  const [pagado, setPagado] = useState(true);
  const [fecha, setFecha] = useState(cuentas.hoy);
  const [fijo, setFijo] = useState(false);
  const [medio, setMedio] = useState<"EFECTIVO_ADMIN" | "TRANSFERENCIA">("TRANSFERENCIA");
  const [facturaA, setFacturaA] = useState(false);
  const [foto, setFoto] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sugerencias = useMemo(() => {
    const q = quitarTildes(que.trim());
    if (!q || elegida) return [];
    return cuentas.opciones.filter((o) => quitarTildes(o.nombre).includes(q) || quitarTildes(o.categoria).includes(q)).slice(0, 6);
  }, [que, elegida, cuentas.opciones]);
  const exacta = cuentas.opciones.some((o) => quitarTildes(o.nombre) === quitarTildes(que.trim()));

  function elegir(o: OpcionGasto) {
    setElegida(o);
    setEsNueva(false);
    setQue(o.nombre);
    setIdCategoria(o.idCategoria);
    setFijo(o.fijo);
  }

  function cambiarPagado(v: boolean) {
    setPagado(v);
    setFecha(v ? cuentas.hoy : proximoCinco(cuentas.hoy));
  }

  async function guardar() {
    setError(null);
    const m = numero(monto);
    if (!que.trim()) return setError("Poné qué es.");
    if (!elegida && !idCategoria) return setError("Elegí la categoría.");
    if (!(m > 0)) return setError("Poné el monto.");
    if (!fecha) return setError("Poné la fecha.");
    setGuardando(true);
    let r: { error: string | null };
    try {
      if (elegida?.idRecurrente && fijo) {
        // Un gasto fijo que ya está: se paga ese, o se pone el monto de este mes. No se repite.
        if (pagado) {
          const fd = new FormData();
          fd.set("id_recurrente", elegida.idRecurrente);
          fd.set("periodo", periodo);
          fd.set("monto", String(m));
          fd.set("fecha", fecha);
          fd.set("medio", medio === "EFECTIVO_ADMIN" ? "Efectivo" : "Transferencia");
          if (foto) fd.set("foto", foto);
          r = await pagarFijoDelMes(fd);
        } else r = await guardarMontoFijo(elegida.idRecurrente, periodo, m);
      } else {
        const archivos = new FormData();
        if (foto) archivos.set("factura", foto);
        r = await anotarGasto(
          {
            titulo: que.trim(),
            idCategoria: elegida?.idCategoria ?? idCategoria,
            idSubcategoria: elegida?.idSubcategoria ?? null,
            nuevaSub: elegida ? null : que.trim(),
            monto: m,
            periodo,
            pagado,
            fecha,
            fijo,
            medio,
            facturaA,
          },
          archivos
        );
      }
    } catch {
      r = { error: "No se pudo guardar. Revisá la conexión." };
    }
    setGuardando(false);
    if (r.error) return setError(r.error);
    onListo(`${que.trim()}: ${pesos(m)} ${pagado ? "anotado" : `a pagar el ${ddmm(fecha)}`}, en ${nombreMes(periodo)}.`);
  }

  return (
    <Modal titulo="Anotar gasto" onCerrar={onCerrar}>
      <div className="relative">
        <label className="block">
          <span className={etiqueta}>¿Qué es?</span>
          <input
            className={campo}
            autoFocus
            autoComplete="off"
            placeholder="Empezá a escribir: edem, limpieza…"
            value={que}
            onChange={(e) => {
              setQue(e.target.value);
              setElegida(null);
              setEsNueva(false);
            }}
          />
        </label>
        {(sugerencias.length > 0 || (que.trim() && !elegida && !esNueva && !exacta)) && (
          <div className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-lg">
            {sugerencias.map((o) => (
              <button key={o.idSubcategoria} type="button" className="flex min-h-12 w-full items-center justify-between gap-3 border-t border-neutral-100 px-3.5 py-2 text-left first:border-t-0 hover:bg-blue-50" onClick={() => elegir(o)}>
                <span className="font-semibold">{o.nombre}</span>
                <small className="text-neutral-500">
                  {o.categoria} · {o.fijo ? "Fijo" : "Variable"}
                </small>
              </button>
            ))}
            {!exacta && que.trim() && (
              <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 border-t border-neutral-100 px-3.5 py-2 text-left font-semibold text-blue-700 hover:bg-blue-50" onClick={() => setEsNueva(true)}>
                <span>+ Crear «{que.trim()}»</span>
                <small className="text-neutral-500">nuevo</small>
              </button>
            )}
          </div>
        )}
        {elegida && (
          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900">
            Ya existe: {elegida.categoria} · {elegida.fijo ? "gasto fijo" : "gasto variable"}. Se carga ahí, sin repetir.
          </p>
        )}
        {esNueva && <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-[13px] text-blue-900">Es nuevo: elegí la categoría y si es fijo o variable. La próxima vez te lo sugiere.</p>}
      </div>

      {!elegida && (
        <label className="block">
          <span className={etiqueta}>Categoría</span>
          <select className={campo} value={idCategoria} onChange={(e) => setIdCategoria(e.target.value)}>
            <option value="">Elegí una</option>
            {cuentas.categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={etiqueta}>Monto (total)</span>
          <input className={`${campo} font-bold`} inputMode="decimal" placeholder="$ 0" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </label>
        <label className="block">
          <span className={etiqueta}>¿A qué mes se imputa?</span>
          <select className={campo} value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
            {mesesParaImputar(cuentas.hoy, cuentas.periodo).map((p) => (
              <option key={p} value={p}>
                {Mayus(nombreMes(p))}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div>
        <span className={etiqueta}>¿Ya está pagado?</span>
        <SiNo valor={pagado} onCambio={cambiarPagado} si="Sí" no="Todavía no" />
      </div>
      <label className="block">
        <span className={etiqueta}>{pagado ? "¿Cuándo se pagó?" : "¿Cuándo se paga?"}</span>
        <input type="date" className={campo} value={fecha} max={pagado ? cuentas.hoy : undefined} onChange={(e) => setFecha(e.target.value)} />
      </label>

      {!(elegida?.idRecurrente && fijo) && (
        <div>
          <span className={etiqueta}>¿Qué tipo de gasto es?</span>
          <SiNo valor={!fijo} onCambio={(v) => setFijo(!v)} si="Variable, solo esta vez" no="Fijo, todos los meses" />
          <p className="text-xs text-neutral-500 mt-1">{fijo ? "Queda cargado para los meses que vienen, con este monto de estimado." : "Ej.: una escoba, perfume, un arreglo."}</p>
        </div>
      )}

      {(pagado || !(elegida?.idRecurrente && fijo)) && (
        <div>
          <span className={etiqueta}>{pagado ? "¿Cómo lo pagaste?" : "¿Cómo lo vas a pagar?"}</span>
          <SiNo valor={medio === "TRANSFERENCIA"} onCambio={(v) => setMedio(v ? "TRANSFERENCIA" : "EFECTIVO_ADMIN")} si="Transferencia o tarjeta" no="Efectivo de la caja" />
        </div>
      )}

      {!(elegida?.idRecurrente && fijo) && (
        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-blue-600" checked={facturaA} onChange={(e) => setFacturaA(e.target.checked)} />
          Factura A a nombre de la sociedad (descontás el IVA)
        </label>
      )}

      {pagado && (
        <label className="block">
          <span className={etiqueta}>Foto de la factura o comprobante (opcional)</span>
          <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
        </label>
      )}

      {!pagado && <p className="text-xs text-neutral-500">Ese día te llega un mail: «¿Ya lo pagaste?».</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" className="w-full rounded-xl bg-emerald-700 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar"}
      </button>
    </Modal>
  );
}

function AnotarIngresoModal({ cuentas, onCerrar, onListo }: { cuentas: CuentasMes; onCerrar: () => void; onListo: (t: string) => void }) {
  const [que, setQue] = useState("");
  const [monto, setMonto] = useState("");
  const [periodo, setPeriodo] = useState(cuentas.periodo);
  const [cobrado, setCobrado] = useState(true);
  const [fecha, setFecha] = useState(cuentas.hoy);
  const [efectivo, setEfectivo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar() {
    setError(null);
    const m = numero(monto);
    if (!que.trim()) return setError("Poné qué es.");
    if (!(m > 0)) return setError("Poné el monto.");
    setGuardando(true);
    const r = await anotarIngreso({ titulo: que.trim(), monto: m, periodo, cobrado, fecha, efectivo }).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    onListo(`${que.trim()}: ${pesos(m)} ${cobrado ? "anotado" : `a cobrar el ${ddmm(fecha)}`}, en ${nombreMes(periodo)}.`);
  }

  return (
    <Modal titulo="Anotar ingreso" onCerrar={onCerrar}>
      <p className="text-xs text-neutral-500">El canon de las marcas, las comisiones y la dietética salen solos: esto es para lo demás.</p>
      <label className="block">
        <span className={etiqueta}>¿Qué es?</span>
        <input className={campo} autoFocus placeholder="Ej.: alquiler de un espacio para un evento" value={que} onChange={(e) => setQue(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={etiqueta}>Monto (sin IVA)</span>
          <input className={`${campo} font-bold`} inputMode="decimal" placeholder="$ 0" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </label>
        <label className="block">
          <span className={etiqueta}>¿A qué mes se imputa?</span>
          <select className={campo} value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
            {mesesParaImputar(cuentas.hoy, cuentas.periodo).map((p) => (
              <option key={p} value={p}>
                {Mayus(nombreMes(p))}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <span className={etiqueta}>¿Ya lo cobraste?</span>
        <SiNo
          valor={cobrado}
          onCambio={(v) => {
            setCobrado(v);
            setFecha(v ? cuentas.hoy : proximoCinco(cuentas.hoy));
          }}
          si="Sí"
          no="Todavía no"
        />
      </div>
      <label className="block">
        <span className={etiqueta}>{cobrado ? "¿Cuándo se cobró?" : "¿Cuándo se cobra?"}</span>
        <input type="date" className={campo} value={fecha} max={cobrado ? cuentas.hoy : undefined} onChange={(e) => setFecha(e.target.value)} />
      </label>
      <div>
        <span className={etiqueta}>¿Cómo?</span>
        <SiNo valor={!efectivo} onCambio={(v) => setEfectivo(!v)} si="Transferencia" no="Efectivo (a la caja)" />
      </div>
      {!cobrado && <p className="text-xs text-neutral-500">Ese día te llega un mail: «¿Ya lo cobraste?».</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" className="w-full rounded-xl bg-blue-700 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar"}
      </button>
    </Modal>
  );
}

function PagarFijoModal({ linea, periodo, hoy, onCerrar, onListo }: { linea: LineaCuenta; periodo: string; hoy: string; onCerrar: () => void; onListo: (t: string) => void }) {
  const accion = linea.accion?.tipo === "PAGAR_FIJO" ? linea.accion : null;
  const [monto, setMonto] = useState(accion ? String(Math.round(accion.monto)) : "");
  const [fecha, setFecha] = useState(hoy);
  const [medio, setMedio] = useState("Transferencia");
  const [foto, setFoto] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!accion) return null;

  async function guardar() {
    setError(null);
    const m = numero(monto);
    if (!(m > 0)) return setError("Poné el monto.");
    const fd = new FormData();
    fd.set("id_recurrente", accion!.idRecurrente);
    fd.set("periodo", periodo);
    fd.set("monto", String(m));
    fd.set("fecha", fecha);
    fd.set("medio", medio);
    if (foto) fd.set("foto", foto);
    setGuardando(true);
    const r = await pagarFijoDelMes(fd).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    onListo(`${linea.titulo}: pagado.`);
  }

  return (
    <Modal titulo={`Pagar ${linea.titulo}`} onCerrar={onCerrar}>
      <p className="text-sm text-neutral-600">Cuenta en {nombreMes(periodo)}.</p>
      <div>
        <span className={etiqueta}>¿Cómo lo pagaste?</span>
        <div className="grid grid-cols-3 gap-2">
          {["Transferencia", "Efectivo", "Mercado Pago"].map((m) => (
            <button key={m} type="button" onClick={() => setMedio(m)} className={`rounded-lg border py-2.5 text-sm font-semibold ${medio === m ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={etiqueta}>¿Cuándo se pagó?</span>
          <input type="date" className={campo} value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="block">
          <span className={etiqueta}>Monto</span>
          <input className={campo} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </label>
      </div>
      <label className="block">
        <span className={etiqueta}>Comprobante (opcional)</span>
        <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" className="w-full rounded-xl bg-neutral-900 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Confirmar pago"}
      </button>
    </Modal>
  );
}
