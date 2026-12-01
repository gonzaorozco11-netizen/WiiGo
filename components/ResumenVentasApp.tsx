"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { desgloseDelPeriodo } from "@/app/(app)/resumen-ventas/actions";
import { sumarDesgloses, type Desglose, type FilaVentaDia, type ProductoVenta, type VentasDelDia } from "@/lib/desgloseVenta";

// Resumen de ventas (Gonzalo, 1/12: «poder ver los meses anteriores, todo
// noviembre, el total de la venta y qué se le sacó a cada producto»).
// Mismo desglose que «Ventas de hoy» del Inicio (lib/ventasDelDia.ts), para
// cualquier período: por venta (se abre en sus productos) o por producto.

const plata = (n: number) => `$${n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const redondo = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const pct = (d: Desglose) => (d.vendido > 0 ? `${((d.queda / d.vendido) * 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })} %` : "—");

// Días de Argentina.
function hoyAR() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}
function mesDe(iso: string, corrimiento: number) {
  const [a, m] = iso.split("-").map(Number);
  const inicio = new Date(Date.UTC(a, m - 1 + corrimiento, 1));
  const fin = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + 1, 0));
  return { desde: inicio.toISOString().slice(0, 10), hasta: fin.toISOString().slice(0, 10) };
}
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreMes = (iso: string) => MESES[Number(iso.slice(5, 7)) - 1];

// Hasta el 10, lo normal es mirar el mes que se cerró; después, el que corre.
function periodoInicial() {
  const hoy = hoyAR();
  if (Number(hoy.slice(8, 10)) <= 10) return mesDe(hoy, -1);
  return { desde: mesDe(hoy, 0).desde, hasta: hoy };
}

type Ver = "TODO" | "PROPIA" | "MARCAS";
type Pago = "TODOS" | "EFECTIVO" | "MERCADO_PAGO" | "POSNET";

const DATO: Record<FilaVentaDia["dato"], { t: string; c: string; titulo: string }> = {
  REAL: { t: "Real", c: "bg-emerald-50 text-emerald-700", titulo: "Lo que descontó Mercado Pago, al centavo" },
  ESTIMADO: { t: "Estimado", c: "bg-amber-50 text-amber-800", titulo: "Mercado Pago todavía no lo informó: a la mañana siguiente pasa a Real solo" },
  SIN_COSTO: { t: "Sin costo", c: "bg-neutral-100 text-neutral-500", titulo: "Efectivo: sin costo de cobro ni impuestos" },
};

function Menos({ v }: { v: number }) {
  return v > 0.004 ? <td className="px-2.5 py-2 text-right tabular-nums text-red-700">−{plata(v)}</td> : <td className="px-2.5 py-2 text-right text-neutral-300">—</td>;
}

/** Las columnas de plata, iguales en las dos vistas. */
function Plata({ d, conRet, fuerte }: { d: Desglose; conRet: boolean; fuerte?: boolean }) {
  return (
    <>
      <td className={`px-2.5 py-2 text-right tabular-nums ${fuerte ? "text-neutral-900" : "text-neutral-700"}`}>{plata(d.vendido)}</td>
      <Menos v={d.mercaderia} />
      <Menos v={d.paraMarcas} />
      <Menos v={d.iva} />
      <Menos v={d.iibb} />
      <Menos v={d.cobro} />
      <Menos v={d.creditos} />
      {conRet && <Menos v={d.retenciones} />}
      <td className={`px-2.5 py-2 text-right tabular-nums text-emerald-700 ${fuerte ? "font-bold" : "font-semibold"}`}>{plata(d.queda)}</td>
      <td className="px-2.5 py-2 text-right tabular-nums text-neutral-500">{pct(d)}</td>
    </>
  );
}

function EncabezadoPlata({ conRet }: { conRet: boolean }) {
  return (
    <>
      <th className="px-2.5 py-2.5 text-right">Vendido</th>
      <th className="px-2.5 py-2.5 text-right" title="Lo que te costó la mercadería tuya">Mercadería</th>
      <th className="px-2.5 py-2.5 text-right" title="Lo que se les rinde a las marcas en su liquidación">Para la marca</th>
      <th className="px-2.5 py-2.5 text-right">IVA</th>
      <th className="px-2.5 py-2.5 text-right">IIBB</th>
      <th className="px-2.5 py-2.5 text-right" title="Comisión de Mercado Pago o del posnet">Cobro</th>
      <th className="px-2.5 py-2.5 text-right" title="Impuesto a los créditos y débitos">Créditos</th>
      {conRet && <th className="px-2.5 py-2.5 text-right">Retenciones</th>}
      <th className="px-2.5 py-2.5 text-right">Te queda</th>
      <th className="px-2.5 py-2.5 text-right">%</th>
    </>
  );
}

const PIEZAS: { k: keyof Desglose; t: string; d: string }[] = [
  { k: "mercaderia", t: "Mercadería", d: "Lo que te costó lo tuyo" },
  { k: "paraMarcas", t: "Para las marcas", d: "Lo que se les rinde" },
  { k: "iva", t: "IVA", d: "Va a ARCA" },
  { k: "iibb", t: "IIBB", d: "Ingresos brutos de lo tuyo" },
  { k: "cobro", t: "Cobro", d: "Mercado Pago y posnet" },
  { k: "creditos", t: "Créditos y débitos", d: "Impuesto del banco" },
  { k: "retenciones", t: "Retenciones", d: "Impositivas" },
];

export default function ResumenVentasApp() {
  const [inicial] = useState(periodoInicial);
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);
  const [datos, setDatos] = useState<VentasDelDia | null>(null);
  // Arranca calculando: el período de entrada se pide solo al abrir la pantalla.
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<"VENTA" | "PRODUCTO">("VENTA");
  const [ver, setVer] = useState<Ver>("TODO");
  const [pago, setPago] = useState<Pago>("TODOS");
  const [busqueda, setBusqueda] = useState("");
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());

  function calcular(d = desde, h = hasta) {
    setCargando(true);
    setError(null);
    setAbiertas(new Set());
    desgloseDelPeriodo(d, h)
      .then((r) => {
        if (r.error) setError(r.error);
        else if (r.datos) setDatos(r.datos);
      })
      .catch(() => setError("No se pudo calcular. Probá de nuevo en un rato."))
      .finally(() => setCargando(false));
  }

  // Una sola vez al entrar; después, con el botón (un mes entero no se recalcula a cada tecla).
  useEffect(() => {
    desgloseDelPeriodo(inicial.desde, inicial.hasta)
      .then((r) => {
        if (r.error) setError(r.error);
        else if (r.datos) setDatos(r.datos);
      })
      .catch(() => setError("No se pudo calcular. Probá de nuevo en un rato."))
      .finally(() => setCargando(false));
  }, [inicial]);

  function elegirMes(corrimiento: number) {
    const m = mesDe(hoyAR(), corrimiento);
    const h = corrimiento === 0 ? hoyAR() : m.hasta;
    setDesde(m.desde);
    setHasta(h);
    calcular(m.desde, h);
  }

  // Las ventas con los productos que entran en el filtro; la venta suma solo esos.
  const ventas = useMemo(() => {
    if (!datos) return [];
    const q = busqueda.trim().toLowerCase();
    // La más nueva arriba (Gonzalo, 1/12).
    return [...datos.filas]
      .reverse()
      .filter((f) => pago === "TODOS" || f.medio === pago)
      .map((f) => {
        const productos = f.productos.filter((p) => ver === "TODO" || (ver === "PROPIA" ? p.propia : !p.propia));
        return { f, productos, d: ver === "TODO" ? (f as Desglose) : sumarDesgloses(productos) };
      })
      .filter(({ f, productos }) => {
        if (productos.length === 0) return false;
        if (!q) return true;
        return String(f.numero).includes(q.replace(/\D/g, "") || "~") || productos.some((p) => p.nombre.toLowerCase().includes(q) || p.marca.toLowerCase().includes(q));
      });
  }, [datos, ver, pago, busqueda]);

  const porProducto = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const mapa = new Map<string, { nombre: string; marca: string; propia: boolean; cantidad: number; ventas: number; lista: ProductoVenta[] }>();
    for (const { productos } of ventas) {
      for (const p of productos) {
        if (q && !p.nombre.toLowerCase().includes(q) && !p.marca.toLowerCase().includes(q)) continue;
        const k = `${p.idVariante}|${p.marca}`;
        const g = mapa.get(k) ?? { nombre: p.nombre, marca: p.marca, propia: p.propia, cantidad: 0, ventas: 0, lista: [] };
        g.cantidad += p.cantidad;
        g.ventas += 1;
        g.lista.push(p);
        mapa.set(k, g);
      }
    }
    return [...mapa.values()].map((g) => ({ ...g, d: sumarDesgloses(g.lista) })).sort((a, b) => b.d.vendido - a.d.vendido);
  }, [ventas, busqueda]);

  const total = useMemo(
    () => (vista === "VENTA" ? sumarDesgloses(ventas.map((v) => v.d)) : sumarDesgloses(porProducto.map((p) => p.d))),
    [vista, ventas, porProducto]
  );
  const conRet = total.retenciones > 0.004;
  const columnasPlata = conRet ? 10 : 9;
  const hayFiltro = ver !== "TODO" || pago !== "TODOS" || busqueda.trim() !== "";
  const estimadas = ventas.filter((v) => v.f.dato === "ESTIMADO").length;

  const alternar = (id: string) =>
    setAbiertas((a) => {
      const n = new Set(a);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const hoy = hoyAR();
  const pasado = mesDe(hoy, -1);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-neutral-900 mb-1">Resumen de ventas</h1>
        <p className="text-sm text-neutral-500 max-w-3xl">
          Todas las ventas del período con todo lo que se le saca a cada una, igual que «Ventas de hoy» del Inicio: la mercadería tuya, lo que es de las
          marcas, el IVA, ingresos brutos, Mercado Pago y el posnet, y lo que te queda. Tocá una venta para ver cada producto.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="rv-desde" className="block text-xs font-semibold text-neutral-500 uppercase mb-1">
            Desde
          </label>
          <input id="rv-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white" />
        </div>
        <div>
          <label htmlFor="rv-hasta" className="block text-xs font-semibold text-neutral-500 uppercase mb-1">
            Hasta
          </label>
          <input id="rv-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white" />
        </div>
        <button
          onClick={() => calcular()}
          disabled={cargando}
          className="bg-accent hover:bg-accent-dark disabled:opacity-50 text-white font-medium px-4 py-2 rounded-lg text-sm"
        >
          {cargando ? "Calculando..." : "Calcular"}
        </button>
        <div className="flex gap-1.5">
          <button onClick={() => elegirMes(-1)} disabled={cargando} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50 capitalize">
            {nombreMes(pasado.desde)} entero
          </button>
          <button onClick={() => elegirMes(0)} disabled={cargando} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50 capitalize">
            {nombreMes(hoy)} hasta hoy
          </button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}

      {datos && (
        <>
          <section className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400">Vendido{hayFiltro ? " (filtrado)" : ""}</p>
                <p className="text-2xl font-extrabold tabular-nums text-neutral-900">{plata(total.vendido)}</p>
                <p className="text-xs text-neutral-500">
                  {ventas.length} {ventas.length === 1 ? "venta" : "ventas"} · del {datos.fecha.slice(8, 10)}/{datos.fecha.slice(5, 7)} al {datos.hasta.slice(8, 10)}/{datos.hasta.slice(5, 7)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">Te queda</p>
                <p className="text-2xl font-extrabold tabular-nums text-emerald-700">{plata(total.queda)}</p>
                <p className="text-xs text-neutral-500">{pct(total)} de lo vendido</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {PIEZAS.filter((p) => p.k !== "retenciones" || conRet).map((p) => (
                <div key={p.k} className="rounded-lg bg-neutral-50 px-3 py-2 min-w-0">
                  <p className="text-[11px] font-semibold text-neutral-500">{p.t}</p>
                  <p className="text-sm font-bold tabular-nums text-red-700">{total[p.k] > 0.004 ? `−${redondo(total[p.k])}` : "—"}</p>
                  <p className="text-[10.5px] text-neutral-400">{p.d}</p>
                </div>
              ))}
            </div>
            {estimadas > 0 && (
              <p className="text-xs text-amber-800">
                {estimadas} {estimadas === 1 ? "venta tiene" : "ventas tienen"} el descuento de Mercado Pago estimado: todavía no lo informó (pasa a Real solo a la mañana siguiente).
              </p>
            )}
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-neutral-100 p-1 text-sm" role="tablist" aria-label="Cómo ver las ventas">
              {(
                [
                  ["VENTA", `Por venta (${ventas.length})`],
                  ["PRODUCTO", `Por producto (${porProducto.length})`],
                ] as const
              ).map(([clave, texto]) => (
                <button
                  key={clave}
                  type="button"
                  role="tab"
                  aria-selected={vista === clave}
                  onClick={() => setVista(clave)}
                  className={`rounded-md px-3 py-1.5 font-medium ${vista === clave ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"}`}
                >
                  {texto}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-lg bg-neutral-100 p-1 text-sm" role="group" aria-label="Qué productos ver">
              {(
                [
                  ["TODO", "Todo"],
                  ["PROPIA", "Solo lo mío"],
                  ["MARCAS", "Solo marcas"],
                ] as const
              ).map(([clave, texto]) => (
                <button
                  key={clave}
                  type="button"
                  aria-pressed={ver === clave}
                  onClick={() => setVer(clave)}
                  className={`rounded-md px-3 py-1.5 font-medium ${ver === clave ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"}`}
                >
                  {texto}
                </button>
              ))}
            </div>
            <select value={pago} onChange={(e) => setPago(e.target.value as Pago)} aria-label="Forma de pago" className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="TODOS">Todos los pagos</option>
              <option value="EFECTIVO">Efectivo</option>
              <option value="MERCADO_PAGO">Mercado Pago</option>
              <option value="POSNET">Posnet</option>
            </select>
            <input
              type="search"
              placeholder="Buscar N° de venta, producto o marca..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              className="flex-1 min-w-[200px] border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </div>

          {cargando ? (
            <p className="rounded-xl border border-neutral-200 bg-white p-10 text-center text-sm text-neutral-400">Calculando...</p>
          ) : datos.filas.length === 0 ? (
            <p className="rounded-xl border border-neutral-200 bg-white p-10 text-center text-sm text-neutral-400">No hay ventas pagadas en ese período.</p>
          ) : ventas.length === 0 ? (
            <p className="rounded-xl border border-neutral-200 bg-white p-10 text-center text-sm text-neutral-400">No hay ventas que coincidan con el filtro.</p>
          ) : vista === "VENTA" ? (
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full min-w-[1100px] border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-bold uppercase tracking-wide text-neutral-400">
                    <th className="px-2.5 py-2.5 text-left">Venta</th>
                    <th className="px-2.5 py-2.5 text-left">Dónde</th>
                    <th className="px-2.5 py-2.5 text-left">Cómo pagó</th>
                    <th className="px-2.5 py-2.5 text-left">Dato</th>
                    <EncabezadoPlata conRet={conRet} />
                  </tr>
                </thead>
                <tbody>
                  {ventas.map(({ f, productos, d }) => {
                    const abierta = abiertas.has(f.id);
                    const dato = DATO[f.dato];
                    return (
                      <Fragment key={f.id}>
                        <tr
                          tabIndex={0}
                          aria-expanded={abierta}
                          onClick={() => alternar(f.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              alternar(f.id);
                            }
                          }}
                          className={`cursor-pointer border-b border-neutral-100 hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-neutral-900 ${abierta ? "bg-neutral-50" : ""}`}
                        >
                          <td className="whitespace-nowrap px-2.5 py-2 font-semibold text-neutral-900">
                            <span className={`mr-1.5 inline-block text-neutral-400 transition-transform ${abierta ? "rotate-90" : ""}`}>▸</span>#{f.numero}
                            <span className="ml-1.5 font-normal text-neutral-500">
                              {f.dia} · {f.hora}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-neutral-700">{f.donde}</td>
                          <td className="whitespace-nowrap px-2.5 py-2">
                            <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${f.dato === "SIN_COSTO" ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"}`}>{f.pago}</span>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2">
                            <span title={dato.titulo} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${dato.c}`}>
                              {dato.t}
                            </span>
                          </td>
                          <Plata d={d} conRet={conRet} fuerte />
                        </tr>
                        {abierta &&
                          productos.map((p, i) => (
                            <tr key={i} className="border-b border-neutral-100 bg-neutral-50/70 text-neutral-600">
                              <td colSpan={4} className="px-2.5 py-2 pl-8">
                                <span className="text-neutral-800">
                                  {p.cantidad} × {p.nombre}
                                </span>
                                {p.marca && (
                                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${p.propia ? "bg-emerald-50 text-emerald-700" : "bg-violet-50 text-violet-700"}`}>
                                    {p.marca}
                                  </span>
                                )}
                                {Math.abs(p.vendido - p.subtotal) > 0.5 && (
                                  <span className="ml-2 text-[11px] text-amber-700" title="La venta tuvo un descuento (puntos, código de profesional) que se reparte entre sus productos">
                                    lista {redondo(p.subtotal)}
                                  </span>
                                )}
                              </td>
                              <Plata d={p} conRet={conRet} />
                            </tr>
                          ))}
                        {abierta && f.pagoCon != null && (
                          <tr className="border-b border-neutral-100 bg-neutral-50/70">
                            <td colSpan={4 + columnasPlata} className="px-2.5 py-1.5 pl-8 text-[12px] text-neutral-500">
                              Pagó con {redondo(f.pagoCon)}, vuelto {redondo(f.pagoCon - f.vendido)}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  <tr className="bg-neutral-100 font-bold">
                    <td colSpan={4} className="px-2.5 py-2.5 text-neutral-900">
                      Total ({ventas.length} {ventas.length === 1 ? "venta" : "ventas"})
                    </td>
                    <Plata d={total} conRet={conRet} fuerte />
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full min-w-[1100px] border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-bold uppercase tracking-wide text-neutral-400">
                    <th className="px-2.5 py-2.5 text-left">Producto</th>
                    <th className="px-2.5 py-2.5 text-left">Marca</th>
                    <th className="px-2.5 py-2.5 text-right">Cant.</th>
                    <EncabezadoPlata conRet={conRet} />
                  </tr>
                </thead>
                <tbody>
                  {porProducto.map((g, i) => (
                    <tr key={i} className="border-b border-neutral-100 hover:bg-neutral-50">
                      <td className="px-2.5 py-2 text-neutral-900">{g.nombre}</td>
                      <td className="whitespace-nowrap px-2.5 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${g.propia ? "bg-emerald-50 text-emerald-700" : "bg-violet-50 text-violet-700"}`}>{g.marca || "—"}</span>
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums text-neutral-700">{g.cantidad.toLocaleString("es-AR")}</td>
                      <Plata d={g.d} conRet={conRet} />
                    </tr>
                  ))}
                  <tr className="bg-neutral-100 font-bold">
                    <td colSpan={2} className="px-2.5 py-2.5 text-neutral-900">
                      Total ({porProducto.length} productos)
                    </td>
                    <td className="px-2.5 py-2.5 text-right tabular-nums">{porProducto.reduce((a, g) => a + g.cantidad, 0).toLocaleString("es-AR")}</td>
                    <Plata d={total} conRet={conRet} fuerte />
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11.5px] text-neutral-400 max-w-4xl">
            <b>Lo de las marcas:</b> te queda tu comisión; el cobro, los créditos y las retenciones se le descuentan a la marca en su liquidación. <b>Lo tuyo:</b> te queda lo
            vendido menos la mercadería, el IVA, ingresos brutos y lo que cobró Mercado Pago o el posnet. Si una venta tuvo descuento (puntos, código de profesional), se
            reparte entre sus productos según lo que vale cada uno.
          </p>
        </>
      )}
    </div>
  );
}
