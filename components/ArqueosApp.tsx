"use client";

import { useEffect, useMemo, useState } from "react";
import { confirmarRecuento, detalleArqueo, urlFotoArqueo, type VentaEfectivoArqueo } from "@/app/(app)/turnos/actions";

// Arqueos (Gonzalo, 17/12): todas las cajas cerradas de un vistazo y
// controlarlas una por una. «Controlar» es contar el sobre de recaudación
// (confirmarRecuento): lo mismo que ya se hacía desde Turnos.

export type ArqueoFila = {
  id: string;
  quien: string;
  abrio: string;
  cerro: string | null;
  inicial: number;
  esperado: number;
  contado: number;
  mp: number;
  ventas: number;
  obs: string | null;
  billetes: Record<string, number> | null;
  cambio: number | null;
  recaudacion: number | null;
  foto: string | null;
  recuento: number | null;
  recuentoPor: string | null;
  recuentoEn: string | null;
};

const pesos = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString("es-AR")}`;
const TZ = "America/Argentina/Buenos_Aires";
const dia = (iso: string) => new Date(iso).toLocaleDateString("es-AR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" }).replace(",", "");
const hora = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "—");
const turnoDe = (iso: string) => (Number(new Date(iso).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hour12: false })) < 15 ? "Mañana" : "Tarde");
const iniciales = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

const diferencia = (f: ArqueoFila) => Math.round(f.contado - f.esperado);
const controlable = (f: ArqueoFila) => f.recaudacion != null;
const controlada = (f: ArqueoFila) => f.recuento != null;

type Periodo = "semana" | "mes" | "anterior" | "todo";
const PERIODOS: { id: Periodo; label: string }[] = [
  { id: "semana", label: "Esta semana" },
  { id: "mes", label: "Este mes" },
  { id: "anterior", label: "Mes anterior" },
  { id: "todo", label: "Todo" },
];
type Filtro = "controlar" | "controladas" | "nocuadraron" | "todas";

/** Fecha de hoy en Argentina como AAAA-MM-DD. */
function hoyAR() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ });
}
const diaAR = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

function enPeriodo(iso: string, p: Periodo) {
  if (p === "todo") return true;
  const d = diaAR(iso);
  const hoy = hoyAR();
  if (p === "mes") return d.slice(0, 7) === hoy.slice(0, 7);
  if (p === "anterior") {
    const [a, m] = hoy.split("-").map(Number);
    const ant = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    return d.slice(0, 7) === ant;
  }
  // Semana: desde el lunes.
  const h = new Date(`${hoy}T12:00:00`);
  const lunes = new Date(h.getTime() - ((h.getDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
  return d >= lunes;
}

function Estado({ f, grande = false }: { f: ArqueoFila; grande?: boolean }) {
  const d = diferencia(f);
  const base = `rounded-full font-bold whitespace-nowrap tabular-nums ${grande ? "px-4 py-1.5 text-base" : "px-3 py-1 text-sm"}`;
  if (d === 0) return <span className={`${base} bg-emerald-50 text-emerald-700`}>✓ Justo</span>;
  if (d > 0) return <span className={`${base} bg-sky-50 text-sky-700`}>Sobró {pesos(d)}</span>;
  return <span className={`${base} bg-red-50 text-red-700`}>Faltó {pesos(d)}</span>;
}

function colorCuadro(f: ArqueoFila) {
  const d = diferencia(f);
  return d === 0 ? "bg-emerald-600" : d > 0 ? "bg-sky-600" : "bg-red-600";
}

export default function ArqueosApp({ filas: inicial }: { filas: ArqueoFila[] }) {
  const [filas, setFilas] = useState(inicial);
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [filtro, setFiltro] = useState<Filtro>("controlar");
  const [abierta, setAbierta] = useState<string | null>(null);

  const delPeriodo = useMemo(() => filas.filter((f) => enPeriodo(f.abrio, periodo)), [filas, periodo]);
  const cuenta = {
    controlar: delPeriodo.filter((f) => controlable(f) && !controlada(f)).length,
    controladas: delPeriodo.filter(controlada).length,
    nocuadraron: delPeriodo.filter((f) => diferencia(f) !== 0).length,
    todas: delPeriodo.length,
  };
  const pendientesFuera = filas.filter((f) => controlable(f) && !controlada(f)).length - cuenta.controlar;

  const lista = delPeriodo.filter((f) =>
    filtro === "controlar" ? controlable(f) && !controlada(f) : filtro === "controladas" ? controlada(f) : filtro === "nocuadraron" ? diferencia(f) !== 0 : true
  );

  const sobro = delPeriodo.filter((f) => diferencia(f) > 0);
  const falto = delPeriodo.filter((f) => diferencia(f) < 0);

  const personas = useMemo(() => {
    const m = new Map<string, ArqueoFila[]>();
    for (const f of [...delPeriodo].reverse()) m.set(f.quien, [...(m.get(f.quien) ?? []), f]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [delPeriodo]);

  const fila = abierta ? filas.find((f) => f.id === abierta) ?? null : null;

  function alControlar(id: string, monto: number, quien: string) {
    const nuevas = filas.map((f) => (f.id === id ? { ...f, recuento: monto, recuentoPor: quien, recuentoEn: new Date().toISOString() } : f));
    setFilas(nuevas);
    // Pasa a la siguiente sin controlar de la lista que está mirando.
    const sig = nuevas.find((f) => f.id !== id && enPeriodo(f.abrio, periodo) && controlable(f) && !controlada(f));
    setAbierta(filtro === "controlar" ? sig?.id ?? null : id);
  }

  const chip = (on: boolean) =>
    `rounded-full border px-3.5 py-1.5 text-sm font-semibold ${on ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50"}`;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Arqueos</h1>
        <div className="flex flex-wrap gap-2">
          {PERIODOS.map((p) => (
            <button key={p.id} className={chip(periodo === p.id)} onClick={() => setPeriodo(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile valor={String(delPeriodo.length)} texto="cajas cerradas" />
        <Tile valor={String(delPeriodo.length - sobro.length - falto.length)} texto="cuadraron justo ✓" />
        <Tile
          valor={`+${pesos(sobro.reduce((a, f) => a + diferencia(f), 0))}`}
          texto={`sobró en ${sobro.length} ${sobro.length === 1 ? "caja" : "cajas"}`}
          color="text-sky-700"
        />
        <Tile
          valor={`−${pesos(falto.reduce((a, f) => a + diferencia(f), 0))}`}
          texto={`faltó en ${falto.length} ${falto.length === 1 ? "caja" : "cajas"}`}
          color="text-red-700"
        />
      </div>

      {personas.length > 0 && (
        <div className="grid sm:grid-cols-2 gap-3">
          {personas.map(([nombre, cajas]) => {
            const justas = cajas.filter((f) => diferencia(f) === 0).length;
            const s = cajas.filter((f) => diferencia(f) > 0).length;
            const fa = cajas.filter((f) => diferencia(f) < 0).length;
            return (
              <div key={nombre} className="bg-white border border-neutral-200 rounded-2xl p-3.5 flex gap-3 items-center">
                <span className="w-11 h-11 rounded-full bg-neutral-100 grid place-items-center font-bold text-sm shrink-0">{iniciales(nombre)}</span>
                <div className="min-w-0">
                  <b>{nombre}</b>
                  <div className="text-sm text-neutral-500">
                    {cajas.length} {cajas.length === 1 ? "caja" : "cajas"} · {justas} {justas === 1 ? "justa" : "justas"}
                    {s ? ` · ${s} sobró` : ""}
                    {fa ? ` · ${fa} faltó` : ""}
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {cajas.slice(-40).map((f) => (
                      <button
                        key={f.id}
                        title={`${dia(f.abrio)} · ${diferencia(f) === 0 ? "justo" : diferencia(f) > 0 ? `sobró ${pesos(diferencia(f))}` : `faltó ${pesos(diferencia(f))}`}`}
                        onClick={() => setAbierta(f.id)}
                        className={`w-3 h-3 rounded-[3px] ${colorCuadro(f)}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button className={chip(filtro === "controlar")} onClick={() => setFiltro("controlar")}>
          🧾 A controlar ({cuenta.controlar})
        </button>
        <button className={chip(filtro === "controladas")} onClick={() => setFiltro("controladas")}>
          ✓ Controladas ({cuenta.controladas})
        </button>
        <button className={chip(filtro === "nocuadraron")} onClick={() => setFiltro("nocuadraron")}>
          No cuadraron ({cuenta.nocuadraron})
        </button>
        <button className={chip(filtro === "todas")} onClick={() => setFiltro("todas")}>
          Todas ({cuenta.todas})
        </button>
      </div>

      {filtro === "controlar" && pendientesFuera > 0 && (
        <p className="text-sm text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
          Hay {pendientesFuera} más para controlar de otras fechas.{" "}
          <button className="font-semibold underline" onClick={() => setPeriodo("todo")}>
            Ver todas
          </button>
        </p>
      )}

      <div className="space-y-2">
        {lista.length === 0 && <p className="text-center text-neutral-400 py-8">{filtro === "controlar" ? "No queda nada para controlar 🎉" : "No hay cajas acá."}</p>}
        {lista.map((f) => {
          const d = diferencia(f);
          const pct = f.esperado > 0 ? Math.max(4, Math.min(100, (f.contado / f.esperado) * 100)) : 100;
          return (
            <button
              key={f.id}
              onClick={() => setAbierta(f.id)}
              className="w-full text-left bg-white border border-neutral-200 rounded-2xl px-4 py-3 grid grid-cols-[1fr_auto] md:grid-cols-[110px_minmax(0,1fr)_210px_auto] gap-x-4 gap-y-2 items-center hover:bg-neutral-50"
            >
              <span>
                <b className="block capitalize">{dia(f.abrio)}</b>
                <span className="text-sm text-neutral-500">
                  {turnoDe(f.abrio)} · {hora(f.abrio)} a {hora(f.cerro)}
                </span>
              </span>
              <span className="min-w-0 order-3 md:order-none col-span-2 md:col-span-1">
                <b>{f.quien}</b>
                {f.obs && <span className="block text-sm text-neutral-500 truncate">💬 «{f.obs}»</span>}
                {controlada(f) && (
                  <span className={`block text-xs font-semibold ${f.recuento !== f.recaudacion ? "text-red-700" : "text-emerald-700"}`}>
                    {f.recuento !== f.recaudacion && f.recaudacion != null
                      ? `Contaste el sobre: ${f.recuento! < f.recaudacion ? "faltan" : "sobran"} ${pesos(f.recuento! - f.recaudacion)}`
                      : `✓ Controlada por ${f.recuentoPor ?? "administración"}${f.recuentoEn ? ` · ${new Date(f.recuentoEn).toLocaleDateString("es-AR", { timeZone: TZ, day: "2-digit", month: "2-digit" })}` : ""}`}
                  </span>
                )}
              </span>
              <span className="hidden md:flex flex-col gap-1 text-xs text-neutral-500 tabular-nums">
                Debería haber {pesos(f.esperado)} · Contó {pesos(f.contado)}
                <span className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                  <span className={`block h-full rounded-full ${d === 0 ? "bg-emerald-600" : d > 0 ? "bg-sky-600" : "bg-red-600"}`} style={{ width: `${pct}%` }} />
                </span>
              </span>
              <span className="justify-self-end">
                <Estado f={f} />
              </span>
            </button>
          );
        })}
      </div>

      {fila && <Detalle key={fila.id} f={fila} onCerrar={() => setAbierta(null)} onControlada={alControlar} />}
    </div>
  );
}

function Tile({ valor, texto, color = "" }: { valor: string; texto: string; color?: string }) {
  return (
    <div className="bg-white border border-neutral-200 rounded-2xl px-4 py-3">
      <b className={`block text-2xl tabular-nums ${color}`}>{valor}</b>
      <span className="text-sm text-neutral-500">{texto}</span>
    </div>
  );
}

type DetalleOk = Extract<Awaited<ReturnType<typeof detalleArqueo>>, { error: null }>;

function Detalle({ f, onCerrar, onControlada }: { f: ArqueoFila; onCerrar: () => void; onControlada: (id: string, monto: number, quien: string) => void }) {
  const [det, setDet] = useState<DetalleOk | null>(null);
  const [errorDet, setErrorDet] = useState<string | null>(null);
  const [otra, setOtra] = useState(false);
  const [monto, setMonto] = useState(f.recuento != null ? String(f.recuento) : "");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [foto, setFoto] = useState<string | null>(null);

  useEffect(() => {
    detalleArqueo(f.id).then((r) => (r.error === null ? setDet(r) : setErrorDet(r.error)));
  }, [f.id]);

  const d = diferencia(f);

  function controlar(valor: number) {
    setGuardando(true);
    setError(null);
    confirmarRecuento(f.id, valor)
      .then((r) => (r.error ? setError(r.error) : onControlada(f.id, valor, "vos")))
      .finally(() => setGuardando(false));
  }

  const r = det?.resumen;
  const renglones: { texto: string; monto: number; signo: "+" | "−" }[] = r
    ? [
        { texto: `Ventas en efectivo (${det!.ventas.filter((v) => !v.anulada).length})`, monto: r.totalEfectivo, signo: "+" as const },
        { texto: "Vuelto que quedó en cuentas de clientes", monto: r.totalVueltoGuardado, signo: "+" as const },
        { texto: "Vuelto que dejó el cliente", monto: r.totalVueltoDejado, signo: "+" as const },
        { texto: "Vuelto que alguien del equipo puso de su plata", monto: r.totalVueltoEmpleado, signo: "+" as const },
        { texto: "Gastos pagados con la caja", monto: r.totalGastosEfectivo, signo: "−" as const },
        { texto: "Pagos a proveedores con la caja", monto: r.totalPagosProveedorEfectivo, signo: "−" as const },
        { texto: "Devoluciones en efectivo", monto: r.totalDevolucionesEfectivo, signo: "−" as const },
      ].filter((x, i) => i === 0 || x.monto !== 0)
    : [];
  const calculado = det ? det.montoInicial + renglones.reduce((a, x) => a + (x.signo === "+" ? x.monto : -x.monto), 0) : 0;

  const billetes = Object.entries(f.billetes ?? {})
    .filter(([, n]) => Number(n) > 0)
    .sort((a, b) => (b[0] === "otros" ? -1 : a[0] === "otros" ? 1 : Number(b[0]) - Number(a[0])));

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onCerrar} role="dialog" aria-label="Detalle del arqueo">
      <div className="bg-neutral-50 w-full max-w-xl h-full overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold capitalize">
              {dia(f.abrio)} · {turnoDe(f.abrio)} · {f.quien}
            </h2>
            <p className="text-sm text-neutral-500">
              Abrió {hora(f.abrio)} · cerró {hora(f.cerro)} · {f.ventas} {f.ventas === 1 ? "venta" : "ventas"}
            </p>
          </div>
          <button onClick={onCerrar} className="text-neutral-500 text-2xl leading-none px-2" aria-label="Cerrar">
            ×
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-white border border-neutral-200 rounded-2xl py-3">
            <b className="block text-xl tabular-nums">{pesos(f.esperado)}</b>
            <span className="text-xs text-neutral-500">Debería haber</span>
          </div>
          <div className="bg-white border border-neutral-200 rounded-2xl py-3">
            <b className="block text-xl tabular-nums">{pesos(f.contado)}</b>
            <span className="text-xs text-neutral-500">Contó</span>
          </div>
          <div className={`rounded-2xl py-3 ${d === 0 ? "bg-emerald-50 text-emerald-700" : d > 0 ? "bg-sky-50 text-sky-700" : "bg-red-50 text-red-700"}`}>
            <b className="block text-xl tabular-nums">{d === 0 ? "✓ $0" : `${d > 0 ? "+" : "−"}${pesos(d)}`}</b>
            <span className="text-xs">{d === 0 ? "Justo" : d > 0 ? "Sobró" : "Faltó"}</span>
          </div>
        </div>

        {f.obs && (
          <p className="bg-amber-50 rounded-xl px-3 py-2 text-sm">
            💬 <b>Lo que escribió:</b> «{f.obs}»
          </p>
        )}

        {f.recaudacion != null && (
          <div className="bg-white border-2 border-neutral-900 rounded-2xl p-4 space-y-3">
            {f.recuento != null && !otra ? (
              <>
                <p className={`font-bold ${f.recuento !== f.recaudacion ? "text-red-700" : "text-emerald-700"}`}>
                  {f.recuento === f.recaudacion
                    ? `✓ Controlada: en el sobre había ${pesos(f.recuento)}`
                    : `Contaste ${pesos(f.recuento)} en el sobre: ${f.recuento < f.recaudacion ? "faltan" : "sobran"} ${pesos(f.recuento - f.recaudacion)}`}
                </p>
                <button className="text-sm font-semibold underline text-neutral-600" onClick={() => setOtra(true)}>
                  Corregir
                </button>
              </>
            ) : (
              <>
                <b className="block">Controlar: ¿en el sobre de recaudación había {pesos(f.recaudacion)}?</b>
                <div className="flex flex-wrap gap-2 items-center">
                  {!otra && (
                    <button
                      disabled={guardando}
                      onClick={() => controlar(f.recaudacion!)}
                      className="rounded-full bg-emerald-700 text-white font-semibold px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {guardando ? "Guardando..." : `✓ Sí, había ${pesos(f.recaudacion)}`}
                    </button>
                  )}
                  {!otra ? (
                    <button onClick={() => setOtra(true)} className="rounded-full border border-neutral-300 bg-white font-semibold px-4 py-2 text-sm">
                      Había otra cantidad…
                    </button>
                  ) : (
                    <>
                      <input
                        autoFocus
                        value={monto}
                        onChange={(e) => setMonto(e.target.value.replace(/[^\d]/g, ""))}
                        inputMode="numeric"
                        placeholder="¿Cuánto había?"
                        className="w-36 border border-neutral-300 rounded-lg px-3 py-2 text-sm"
                      />
                      <button
                        disabled={guardando || monto === ""}
                        onClick={() => controlar(Number(monto))}
                        className="rounded-full bg-neutral-900 text-white font-semibold px-4 py-2 text-sm disabled:opacity-40"
                      >
                        {guardando ? "Guardando..." : "Guardar"}
                      </button>
                      <button onClick={() => setOtra(false)} className="text-sm text-neutral-500 underline">
                        Cancelar
                      </button>
                    </>
                  )}
                </div>
                <p className="text-xs text-neutral-500">Al controlarla sale de «A controlar» y pasa a la siguiente.</p>
              </>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
        )}

        <div className="bg-white border border-neutral-200 rounded-2xl p-4 space-y-1 tabular-nums">
          <h3 className="font-bold mb-1">Por qué debería haber {pesos(f.esperado)}</h3>
          {errorDet && <p className="text-sm text-red-600">{errorDet}</p>}
          {!det && !errorDet && <p className="text-sm text-neutral-400">Calculando...</p>}
          {det && (
            <>
              <Renglon texto="Cambio con el que abrió" monto={pesos(det.montoInicial)} />
              {renglones.map((x) => (
                <Renglon key={x.texto} texto={x.texto} monto={`${x.signo}${pesos(x.monto)}`} />
              ))}
              <div className="flex justify-between border-t-2 border-neutral-900 pt-2 mt-1 font-bold text-base">
                <span>Debería haber</span>
                <span>{pesos(f.esperado)}</span>
              </div>
              {Math.round(calculado) !== Math.round(f.esperado) && (
                <p className="text-xs text-amber-700 pt-1">
                  Hoy la cuenta da {pesos(calculado)}: algo de este turno cambió después del cierre (por ejemplo, una devolución).
                </p>
              )}
              {r!.totalRedondeo > 0 && <p className="text-xs text-neutral-500 pt-1">Redondeos a favor de clientes: {pesos(r!.totalRedondeo)} (ya descontados).</p>}
              <p className="text-xs text-neutral-500 pt-1">
                No entran a la caja: Mercado Pago {pesos(r!.totalMercadoPago)}
                {r!.totalPosnetDebito + r!.totalPosnetCredito > 0 ? ` · Posnet ${pesos(r!.totalPosnetDebito + r!.totalPosnetCredito)}` : ""}.
              </p>
            </>
          )}
          {(f.cambio != null || f.recaudacion != null) && (
            <div className="pt-3 space-y-1">
              {f.cambio != null && <Renglon texto="Dejó de cambio para el siguiente" monto={pesos(f.cambio)} />}
              {f.recaudacion != null && <Renglon texto="Sobre de recaudación (a la Caja Administración)" monto={pesos(f.recaudacion)} />}
            </div>
          )}
        </div>

        <div className="bg-white border border-neutral-200 rounded-2xl p-4 space-y-3">
          <h3 className="font-bold">Lo que contó</h3>
          {billetes.length > 0 ? (
            <div className="grid grid-cols-4 gap-1.5 text-center text-xs tabular-nums">
              {billetes.map(([b, n]) => (
                <div key={b} className="border border-neutral-200 rounded-lg py-1.5">
                  <b className="block text-sm">{b === "otros" ? pesos(Number(n)) : n}</b>
                  {b === "otros" ? "chicos y monedas" : pesos(Number(b))}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-neutral-400">No cargó el conteo por billete.</p>
          )}
          <div className="flex gap-3 items-center">
            {f.foto && (
              <button
                onClick={() => urlFotoArqueo(f.foto!).then((u) => u && setFoto(u))}
                className="text-sm font-semibold border border-neutral-200 rounded-lg px-3 py-2"
              >
                📷 Ver foto de la plata
              </button>
            )}
            {det?.firma && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={det.firma} alt="Firma del arqueo" className="h-12 w-32 object-contain bg-white border border-neutral-200 rounded" />
            )}
          </div>
        </div>

        {det && (
          <div className="bg-white border border-neutral-200 rounded-2xl p-4">
            <h3 className="font-bold mb-2">Ventas en efectivo del turno</h3>
            {det.ventas.length === 0 ? (
              <p className="text-sm text-neutral-400">No hubo ventas en efectivo.</p>
            ) : (
              <div className="text-sm tabular-nums divide-y divide-neutral-100">
                {det.ventas.map((v) => (
                  <VentaRenglon key={`${v.numero}-${v.fecha}`} v={v} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {foto && (
        <div className="fixed inset-0 z-[60] bg-black/70 grid place-items-center p-4" onClick={(e) => (e.stopPropagation(), setFoto(null))}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={foto} alt="Foto del arqueo" className="max-h-[90vh] max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}

function Renglon({ texto, monto }: { texto: string; monto: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 border-b border-dashed border-neutral-200 text-sm">
      <span>{texto}</span>
      <span>{monto}</span>
    </div>
  );
}

function VentaRenglon({ v }: { v: VentaEfectivoArqueo }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 ${v.anulada ? "text-neutral-400 line-through" : ""}`}>
      <span>
        #{String(v.numero).padStart(4, "0")} · {hora(v.fecha)}
        {v.cobrado != null && v.cobrado > v.total && <span className="text-neutral-500"> · pagó {pesos(v.cobrado)}</span>}
        {v.redondeo > 0 && <span className="text-neutral-500"> · redondeo {pesos(v.redondeo)}</span>}
        {v.anulada && <span> · anulada</span>}
      </span>
      <span>{pesos(v.total)}</span>
    </div>
  );
}
