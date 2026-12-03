"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marca, Liquidacion } from "@/lib/supabase";
import { etiquetaPago } from "@/lib/formasPago";
import {
  rendicionAlCorte,
  marcarComoLiquidada,
  historialLiquidaciones,
  subirComprobante,
  obtenerUrlComprobante,
  saldosRetencionMarcaAction,
  historialRetencionMarcaAction,
  type LineaRendicion,
} from "@/app/(app)/liquidaciones/actions";

type Resumen = {
  ventaBruta: number;
  comisionWiigo: number;
  ivaComision: number;
  impCreditos: number;
  feeMp: number;
  sircreb: number;
  impDebitos: number;
  programaProfesionales: number;
  netoARendir: number;
  netoEfectivo: number;
  netoTransferencia: number;
};

function formatearMonto(valor: number) {
  return valor.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatearFecha(fechaISO: string) {
  // Un string tipo "2026-08-01" (sin hora) lo interpreta como UTC y lo
  // muestra un día antes en horarios negativos como Argentina — forzamos
  // que se lea como hora local agregando la hora si falta.
  const fecha = fechaISO.includes("T") ? new Date(fechaISO) : new Date(`${fechaISO}T00:00:00`);
  return fecha.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// "Efectivo", "QR · Débito", "Posnet · Crédito" (lib/formasPago.ts).
const formatearMedioPago = (medioPago: string | null, formaPagoMp: string | null) => etiquetaPago(medioPago, formaPagoMp);

// El corte: se liquida una vez por mes, a fin de mes o los primeros días del
// siguiente (Gonzalo, 19/11). Hasta el 10, el último día del mes pasado; después, hoy.
function corteSugerido() {
  const ahora = new Date(Date.now() - 3 * 3600 * 1000); // Argentina
  if (ahora.getUTCDate() <= 10) return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 0)).toISOString().slice(0, 10);
  return ahora.toISOString().slice(0, 10);
}

// Por mes (Gonzalo, 3/12: «que sea por mes» en vez de «corte cobrado hasta el»).
// Cada mes cerrado corta su último día; el que corre, hoy.
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function nombreDelMes(corte: string) {
  const m = MESES[Number(corte.slice(5, 7)) - 1] ?? "";
  return `${m.charAt(0).toUpperCase()}${m.slice(1)} ${corte.slice(0, 4)}`;
}
function opcionesDeMes() {
  const ahora = new Date(Date.now() - 3 * 3600 * 1000); // Argentina
  const hoy = ahora.toISOString().slice(0, 10);
  return Array.from({ length: 12 }, (_, i) => {
    const corte = i === 0 ? hoy : new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() - i + 1, 0)).toISOString().slice(0, 10);
    return { corte, texto: i === 0 ? `${nombreDelMes(corte)} (hasta hoy)` : nombreDelMes(corte) };
  });
}

const fechaCorta = (dia: string | null | undefined) => (dia ? dia.slice(8, 10) + "/" + dia.slice(5, 7) : "—");

type Resultado = {
  marca: string;
  lineas: LineaRendicion[];
  resumen: Resumen;
  corte: string;
  enCamino: { lineas: LineaRendicion[]; resumen: Resumen };
};

export default function LiquidacionesApp({ marcas }: { marcas: Marca[] }) {
  const [idMarca, setIdMarca] = useState(marcas[0]?.id_marca ?? "");
  const [corte, setCorte] = useState(corteSugerido());
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCierre, setErrorCierre] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [cerrando, setCerrando] = useState(false);
  const [historial, setHistorial] = useState<Liquidacion[]>([]);
  const [verHistorial, setVerHistorial] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [filtroPago, setFiltroPago] = useState<"TODOS" | "EFECTIVO" | "MERCADO_PAGO" | "POSNET">("TODOS");
  // «Lo pagué» (1/12): cómo se le pagó. Arranca con lo que sugiere la rendición.
  const [pagoEfectivo, setPagoEfectivo] = useState("");
  const [pagoTransferencia, setPagoTransferencia] = useState("");
  const [fechaPago, setFechaPago] = useState(() => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10));

  const lineasFiltradas = useMemo(() => {
    if (!resultado) return [];
    const q = busqueda.trim().toLowerCase();
    return resultado.lineas.filter((l) => {
      if (filtroPago !== "TODOS" && l.medioPago !== filtroPago) return false;
      if (q && !l.producto.toLowerCase().includes(q) && !String(l.numeroVenta).includes(q)) return false;
      return true;
    });
  }, [resultado, busqueda, filtroPago]);

  useEffect(() => {
    setResultado(null);
    setError(null);
    setErrorCierre(null);
    setBusqueda("");
    setFiltroPago("TODOS");
  }, [idMarca]);

  function handleCalcular() {
    setError(null);
    setCargando(true);
    rendicionAlCorte(idMarca, corte)
      .then((r) => {
        setResultado(r);
        setPagoEfectivo(String(r.resumen.netoEfectivo));
        setPagoTransferencia(String(r.resumen.netoTransferencia));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo calcular la rendición"))
      .finally(() => setCargando(false));
  }

  const montoPago = (s: string) => Number(s.replace(/\s|\$/g, "").replace(",", ".")) || 0;
  const sumaPago = Math.round((montoPago(pagoEfectivo) + montoPago(pagoTransferencia)) * 100) / 100;
  const faltaPago = resultado ? Math.round((resultado.resumen.netoARendir - sumaPago) * 100) / 100 : 0;

  function handleMarcarLiquidada() {
    if (!resultado || resultado.lineas.length === 0) return;
    if (Math.abs(faltaPago) > 1) {
      setErrorCierre(`Efectivo + transferencia tiene que dar $${formatearMonto(resultado.resumen.netoARendir)}.`);
      return;
    }
    const ef = montoPago(pagoEfectivo);
    const tr = montoPago(pagoTransferencia);
    if (
      !confirm(
        `¿Le pagaste a la marca?\n\nEfectivo: $${formatearMonto(ef)}${ef > 0 ? " (sale de la Caja Administración)" : ""}\nTransferencia: $${formatearMonto(tr)}\n\nSe cierran ${resultado.lineas.length} líneas y ya no vuelven a aparecer.`
      )
    )
      return;
    setErrorCierre(null);
    setCerrando(true);
    marcarComoLiquidada(idMarca, resultado.corte, resultado.resumen.netoARendir, { efectivo: ef, transferencia: tr, fecha: fechaPago })
      .then((res) => {
        if (res.error) setErrorCierre(res.error);
        else setResultado(null);
      })
      .catch((e) => setErrorCierre(e instanceof Error ? e.message : "No se pudo cerrar la liquidación"))
      .finally(() => setCerrando(false));
  }

  function handleVerHistorial() {
    setVerHistorial((v) => !v);
    if (!verHistorial) {
      historialLiquidaciones(idMarca).then(setHistorial);
    }
  }

  return (
    <div>
      <h1 className="text-lg font-semibold text-neutral-900 mb-1">Liquidaciones</h1>
      <p className="text-sm text-neutral-500 mb-4">
        Se liquida por mes lo vendido cuya plata ya entró. Lo que está en camino (crédito, QR sin liberar) pasa solo al mes siguiente.
      </p>

      <div className="flex flex-wrap gap-2 items-end mb-5">
        <div>
          <label className="block text-xs font-medium text-neutral-500 mb-1">Marca</label>
          <select
            value={idMarca}
            onChange={(e) => setIdMarca(e.target.value)}
            className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            {marcas.map((m) => (
              <option key={m.id_marca} value={m.id_marca}>
                {m.nombre}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="liq-mes" className="block text-xs font-medium text-neutral-500 mb-1">
            Mes
          </label>
          <select
            id="liq-mes"
            value={corte}
            onChange={(e) => {
              setCorte(e.target.value);
              setResultado(null);
            }}
            className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            {opcionesDeMes().map((o) => (
              <option key={o.corte} value={o.corte}>
                {o.texto}
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={handleCalcular}
          disabled={cargando}
          className="bg-accent hover:bg-accent-dark disabled:opacity-50 text-white font-medium px-4 py-2 rounded-lg text-sm"
        >
          {cargando ? "Calculando..." : "Calcular rendición"}
        </button>
        <button onClick={handleVerHistorial} className="text-sm text-accent font-medium px-2 py-2">
          {verHistorial ? "Ocultar historial" : "Ver historial ▾"}
        </button>
      </div>

      {error && (
        <p className="text-sm text-red-600 mb-4" role="alert">
          {error}
        </p>
      )}

      {idMarca && <RetencionesMarca key={idMarca} idMarca={idMarca} />}

      {verHistorial && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden mb-5">
          {historial.length === 0 ? (
            <p className="text-sm text-neutral-400 text-center py-8">Todavía no hay liquidaciones cerradas para esta marca.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                  <th className="p-3">Período</th>
                  <th className="p-3">Fecha de cierre</th>
                  <th className="p-3 text-right">Venta bruta</th>
                  <th className="p-3 text-right">Deducciones</th>
                  <th className="p-3 text-right">Neto rendido</th>
                  <th className="p-3">Cómo se pagó</th>
                  <th className="p-3">Comprobante</th>
                </tr>
              </thead>
              <tbody>
                {historial.map((l) => (
                  <tr key={l.id_liquidacion} className="border-b border-neutral-100 last:border-0">
                    <td className="p-3">
                      {formatearFecha(l.fecha_desde)} – {formatearFecha(l.fecha_hasta)}
                    </td>
                    <td className="p-3 text-neutral-500">{formatearFecha(l.fecha_generacion)}</td>
                    <td className="p-3 text-right tabular-nums">${formatearMonto(l.venta_bruta ?? 0)}</td>
                    <td className="p-3 text-right tabular-nums text-red-600">-${formatearMonto(l.total_retenciones ?? 0)}</td>
                    <td className="p-3 text-right tabular-nums font-semibold">${formatearMonto(l.neto_a_transferir ?? 0)}</td>
                    <td className="p-3 text-xs text-neutral-600 whitespace-nowrap">
                      {l.pagado_efectivo == null && l.pagado_transferencia == null ? (
                        "—"
                      ) : (
                        <>
                          {(l.pagado_efectivo ?? 0) > 0 && <span className="block">💵 ${formatearMonto(l.pagado_efectivo ?? 0)}</span>}
                          {(l.pagado_transferencia ?? 0) > 0 && <span className="block">🏦 ${formatearMonto(l.pagado_transferencia ?? 0)}</span>}
                          {l.fecha_pago && <span className="block text-neutral-400">el {formatearFecha(l.fecha_pago)}</span>}
                        </>
                      )}
                    </td>
                    <td className="p-3">
                      <FilaComprobante liquidacion={l} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {resultado && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <div className="bg-white border border-neutral-200 border-l-4 border-l-emerald-600 rounded-xl p-4">
            <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Ya cobrado · se liquida</p>
            <p className="text-2xl font-extrabold text-neutral-900 tabular-nums">${formatearMonto(resultado.resumen.ventaBruta)}</p>
            <p className="text-xs text-neutral-500 mt-0.5">
              Neto a la marca <b className="text-neutral-800">${formatearMonto(resultado.resumen.netoARendir)}</b> · {nombreDelMes(resultado.corte)}
            </p>
          </div>
          <div className="bg-white border border-neutral-200 border-l-4 border-l-amber-500 rounded-xl p-4">
            <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Vendido, en camino</p>
            <p className="text-2xl font-extrabold text-neutral-900 tabular-nums">${formatearMonto(resultado.enCamino.resumen.ventaBruta)}</p>
            <p className="text-xs text-neutral-500 mt-0.5">La plata todavía no entró: pasa sola a la próxima liquidación.</p>
          </div>
        </div>
      )}

      {resultado && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          {resultado.lineas.length === 0 ? (
            <p className="text-sm text-neutral-400 text-center py-12">
              No hay nada cobrado para liquidarle a {resultado.marca} en {nombreDelMes(resultado.corte)}.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 p-3 border-b border-neutral-200">
                <input
                  type="search"
                  placeholder="Buscar por producto o N° de venta..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  className="flex-1 min-w-[200px] border border-neutral-300 rounded-lg px-3 py-1.5 text-sm"
                />
                <select
                  value={filtroPago}
                  onChange={(e) => setFiltroPago(e.target.value as "TODOS" | "EFECTIVO" | "MERCADO_PAGO" | "POSNET")}
                  className="border border-neutral-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                >
                  <option value="TODOS">Todos los pagos</option>
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="MERCADO_PAGO">QR Mercado Pago</option>
                  <option value="POSNET">Posnet</option>
                </select>
              </div>
              {lineasFiltradas.length === 0 ? (
                <p className="text-sm text-neutral-400 text-center py-8">No hay líneas que coincidan con la búsqueda.</p>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                      <th className="p-3">Fecha / Venta</th>
                      <th className="p-3">Producto</th>
                      <th className="p-3">Cant.</th>
                      <th className="p-3">Pago</th>
                      <th className="p-3">Te entró</th>
                      <th className="p-3 text-right">Venta bruta</th>
                      <th className="p-3 text-right">Comisión WiiGo</th>
                      <th className="p-3 text-right">IVA s/comisión</th>
                      <th className="p-3 text-right">Imp. créd.</th>
                      <th className="p-3 text-right">Fee MP</th>
                      <th className="p-3 text-right">Retenciones</th>
                      <th className="p-3 text-right">Imp. déb.</th>
                      {resultado.resumen.programaProfesionales > 0 && (
                        <th className="p-3 text-right" title="Descuento del paciente + lo que sumó la profesional">Prog. profesionales</th>
                      )}
                      <th className="p-3 text-right">Neto a rendir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineasFiltradas.map((l) => (
                      <tr key={l.idDetalle} className="border-b border-neutral-100 last:border-0">
                        <td className="p-3 whitespace-nowrap text-neutral-500">
                          {formatearFecha(l.fecha)} · #{String(l.numeroVenta).padStart(4, "0")}
                        </td>
                        <td className="p-3">{l.producto}</td>
                        <td className="p-3">{l.cantidad}</td>
                        <td className="p-3 text-neutral-500 whitespace-nowrap">
                          {formatearMedioPago(l.medioPago, l.formaPagoMp)}
                          {/* De dónde salen los descuentos de cobro (17/11): lo real de Mercado Pago o la estimación. */}
                          {l.dato === "REAL" && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-green-50 text-green-700" title="Lo que descontó Mercado Pago en ese cobro">
                              real
                            </span>
                          )}
                          {l.dato === "ESTIMADO" && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700" title="Con las tasas de Configuración: Mercado Pago todavía no lo liberó, o es del posnet">
                              estimado
                            </span>
                          )}
                        </td>
                        <td className="p-3 whitespace-nowrap text-neutral-500">
                          <CuandoEntro l={l} />
                        </td>
                        <td className="p-3 text-right tabular-nums">${formatearMonto(l.ventaBruta)}</td>
                        <td className="p-3 text-right tabular-nums text-red-600">-${formatearMonto(l.comisionWiigo)}</td>
                        <td className="p-3 text-right tabular-nums text-red-600">
                          {l.ivaComision > 0 ? `-$${formatearMonto(l.ivaComision)}` : "—"}
                        </td>
                        <td className="p-3 text-right tabular-nums text-red-600">
                          {l.impCreditos > 0 ? `-$${formatearMonto(l.impCreditos)}` : "—"}
                        </td>
                        <td className="p-3 text-right tabular-nums text-red-600">
                          {l.feeMp > 0 ? `-$${formatearMonto(l.feeMp)}` : "—"}
                        </td>
                        <td className="p-3 text-right tabular-nums text-purple-600">
                          {l.sircreb > 0 ? `-$${formatearMonto(l.sircreb)}` : "—"}
                        </td>
                        <td className="p-3 text-right tabular-nums text-red-600">
                          {l.impDebitos > 0 ? `-$${formatearMonto(l.impDebitos)}` : "—"}
                        </td>
                        {resultado.resumen.programaProfesionales > 0 && (
                          <td className="p-3 text-right tabular-nums text-red-600">
                            {l.programaProfesionales > 0 ? `-$${formatearMonto(l.programaProfesionales)}` : "—"}
                          </td>
                        )}
                        <td className="p-3 text-right tabular-nums font-semibold">${formatearMonto(l.netoARendir)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}

              <div className="border-t border-neutral-200 bg-neutral-50 p-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm mb-4">
                  <ResumenCampo etiqueta="Venta bruta total" valor={resultado.resumen.ventaBruta} />
                  <ResumenCampo etiqueta="Comisión WiiGo" valor={-resultado.resumen.comisionWiigo} />
                  <ResumenCampo etiqueta="IVA s/comisión" valor={-resultado.resumen.ivaComision} />
                  <ResumenCampo etiqueta="Imp. a los créditos" valor={-resultado.resumen.impCreditos} />
                  <ResumenCampo etiqueta="Fee Mercado Pago" valor={-resultado.resumen.feeMp} />
                  <ResumenCampo etiqueta="Retenciones impositivas" valor={-resultado.resumen.sircreb} />
                  <ResumenCampo etiqueta="Imp. a los débitos" valor={-resultado.resumen.impDebitos} />
                  {resultado.resumen.programaProfesionales > 0 && (
                    <ResumenCampo etiqueta="Programa profesionales" valor={-resultado.resumen.programaProfesionales} />
                  )}
                  <ResumenCampo
                    etiqueta="Total deducciones"
                    valor={-(
                      resultado.resumen.comisionWiigo +
                      resultado.resumen.ivaComision +
                      resultado.resumen.impCreditos +
                      resultado.resumen.feeMp +
                      resultado.resumen.sircreb +
                      resultado.resumen.impDebitos +
                      resultado.resumen.programaProfesionales
                    )}
                  />
                </div>


                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                  <div className="bg-white border-2 border-emerald-200 rounded-xl p-4">
                    <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-1">💵 Efectivo a entregar</p>
                    <p className="text-xl font-extrabold text-neutral-900">${formatearMonto(resultado.resumen.netoEfectivo)}</p>
                    <p className="text-xs text-neutral-400 mt-1">Se le paga la comisión + IVA — sin Impuesto a los Créditos, no pasa por el banco.</p>
                  </div>
                  <div className="bg-white border-2 border-accent-tint rounded-xl p-4" style={{ borderColor: "var(--color-accent)" }}>
                    <p className="text-xs font-semibold text-accent uppercase tracking-wide mb-1">🏦 A transferir por banco</p>
                    <p className="text-xl font-extrabold text-neutral-900">${formatearMonto(resultado.resumen.netoTransferencia)}</p>
                    <p className="text-xs text-neutral-400 mt-1">Ventas por Mercado Pago u otro medio bancario — con todas las deducciones.</p>
                  </div>
                </div>

                {/* El PDF para la marca antes de pagarle (3/12): la misma cuenta, sin cerrar nada. */}
                <a
                  href={`/liquidaciones/previa?marca=${idMarca}&corte=${resultado.corte}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm hover:bg-neutral-50"
                >
                  <span>
                    <b className="text-neutral-900">📄 PDF para mandarle a {resultado.marca}</b>
                    <span className="block text-xs text-neutral-500">La liquidación de {nombreDelMes(resultado.corte)} con el detalle de cada producto, para que la revise. No cierra nada.</span>
                  </span>
                  <span className="font-semibold text-accent shrink-0">Abrir →</span>
                </a>

                {/* «Lo pagué» (1/12): cuánto se le dio en efectivo y cuánto por transferencia. */}
                <div className="bg-white border border-neutral-200 rounded-xl p-4 mb-3">
                  <p className="text-sm font-semibold text-neutral-900 mb-0.5">¿Cómo le pagaste?</p>
                  <p className="text-xs text-neutral-500 mb-3">
                    Ya viene completo con lo que corresponde. Si le pagaste distinto (por ejemplo, todo por transferencia), cambialo: tiene que sumar ${formatearMonto(resultado.resumen.netoARendir)}.
                  </p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label htmlFor="liq-efectivo" className="block text-xs font-medium text-neutral-500 mb-1">
                        💵 En efectivo
                      </label>
                      <input
                        id="liq-efectivo"
                        inputMode="decimal"
                        value={pagoEfectivo}
                        onChange={(e) => setPagoEfectivo(e.target.value)}
                        className="w-40 border border-neutral-300 rounded-lg px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="liq-transferencia" className="block text-xs font-medium text-neutral-500 mb-1">
                        🏦 Por transferencia
                      </label>
                      <input
                        id="liq-transferencia"
                        inputMode="decimal"
                        value={pagoTransferencia}
                        onChange={(e) => setPagoTransferencia(e.target.value)}
                        className="w-40 border border-neutral-300 rounded-lg px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="liq-fecha-pago" className="block text-xs font-medium text-neutral-500 mb-1">
                        Día del pago
                      </label>
                      <input
                        id="liq-fecha-pago"
                        type="date"
                        value={fechaPago}
                        onChange={(e) => setFechaPago(e.target.value)}
                        className="border border-neutral-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                    <p className={`text-sm font-semibold pb-2 ${Math.abs(faltaPago) <= 1 ? "text-emerald-700" : "text-red-600"}`}>
                      {Math.abs(faltaPago) <= 1 ? "✓ Suma justo" : faltaPago > 0 ? `Faltan $${formatearMonto(faltaPago)}` : `Sobran $${formatearMonto(-faltaPago)}`}
                    </p>
                  </div>
                  {montoPago(pagoEfectivo) > 0 && <p className="text-xs text-neutral-400 mt-2">El efectivo sale de la Caja Administración.</p>}
                </div>

                {errorCierre && (
                  <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3" role="alert">
                    {errorCierre}
                  </p>
                )}
                <button
                  onClick={handleMarcarLiquidada}
                  disabled={cerrando || Math.abs(faltaPago) > 1}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold px-5 py-2.5 rounded-lg text-sm"
                >
                  {cerrando ? "Guardando..." : "Lo pagué · cerrar liquidación"}
                </button>
                <p className="text-xs text-neutral-400 mt-2">
                  Tocalo cuando ya le pagaste. Se marca como liquidado cada producto de esta marca, uno por uno: lo de otra marca en la misma venta queda
                  para la suya, y lo que está en camino, para la próxima.
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {resultado && resultado.enCamino.lineas.length > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden mt-4">
          <p className="px-4 pt-3 text-sm font-semibold text-neutral-900">En camino: pasa a la próxima liquidación</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                  <th className="p-3">Fecha / Venta</th>
                  <th className="p-3">Producto</th>
                  <th className="p-3">Pago</th>
                  <th className="p-3">Te entra</th>
                  <th className="p-3 text-right">Venta bruta</th>
                  <th className="p-3 text-right">Neto</th>
                </tr>
              </thead>
              <tbody>
                {resultado.enCamino.lineas.map((l) => (
                  <tr key={l.idDetalle} className="border-b border-neutral-100 last:border-0">
                    <td className="p-3 whitespace-nowrap text-neutral-500">
                      {formatearFecha(l.fecha)} · #{String(l.numeroVenta).padStart(4, "0")}
                    </td>
                    <td className="p-3">{l.producto}</td>
                    <td className="p-3 text-neutral-500 whitespace-nowrap">{formatearMedioPago(l.medioPago, l.formaPagoMp)}</td>
                    <td className="p-3 whitespace-nowrap text-neutral-500">
                      <CuandoEntro l={l} />
                    </td>
                    <td className="p-3 text-right tabular-nums">${formatearMonto(l.ventaBruta)}</td>
                    <td className="p-3 text-right tabular-nums">${formatearMonto(l.netoARendir)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// Cuándo entró la plata de esa venta: real (Mercado Pago, efectivo), calculado (posnet) o esperando.
function CuandoEntro({ l }: { l: LineaRendicion }) {
  if (l.datoCobro === "ESPERANDO" || !l.cobro) {
    return <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700">esperando</span>;
  }
  return (
    <>
      {fechaCorta(l.cobro)}
      {l.datoCobro === "CALCULADO" && (
        <span className="ml-1.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700" title="Con los plazos de acreditación: todavía no hay dato real">
          calculado
        </span>
      )}
    </>
  );
}

function FilaComprobante({ liquidacion }: { liquidacion: Liquidacion }) {
  const [path, setPath] = useState(liquidacion.comprobante_path);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    setError(null);
    setSubiendo(true);
    const formData = new FormData();
    formData.set("archivo", archivo);
    subirComprobante(liquidacion.id_liquidacion, formData)
      .then((res) => {
        if (res.error) setError(res.error);
        else setPath(`${liquidacion.id_liquidacion}.${archivo.name.split(".").pop() ?? "pdf"}`);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "No se pudo subir"))
      .finally(() => setSubiendo(false));
    e.target.value = "";
  }

  function handleVerFirmado() {
    if (!path) return;
    obtenerUrlComprobante(path).then((url) => window.open(url, "_blank"));
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <a
        href={`/liquidaciones/${liquidacion.id_liquidacion}/comprobante`}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent text-xs font-medium"
      >
        Ver comprobante
      </a>
      {path ? (
        <button onClick={handleVerFirmado} className="text-emerald-600 text-xs font-medium">
          ✓ Ver firmado
        </button>
      ) : (
        <label className="text-xs text-neutral-500 cursor-pointer">
          {subiendo ? "Subiendo..." : "+ Subir firmado"}
          <input type="file" accept="image/*,.pdf" onChange={handleArchivo} disabled={subiendo} className="hidden" />
        </label>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

function ResumenCampo({ etiqueta, valor, destacado }: { etiqueta: string; valor: number; destacado?: boolean }) {
  const negativo = valor < 0;
  return (
    <div>
      <p className="text-xs text-neutral-500">{etiqueta}</p>
      <p className={`font-semibold ${destacado ? "text-lg text-neutral-900" : negativo ? "text-red-600" : "text-neutral-900"}`}>
        {negativo ? "-" : ""}${formatearMonto(Math.abs(valor))}
      </p>
    </div>
  );
}

const ETIQUETA_TIPO_RETENCION: Record<string, string> = {
  SIRCREB: "Retenciones impositivas",
  IMP_DEBITO_CREDITO: "Impuesto a los créditos/débitos",
  OTRO: "Otros",
};

const ETIQUETA_TIPO_MOVIMIENTO: Record<string, string> = {
  RETENCION: "Retención",
  COMPENSACION: "Compensación",
  DEVOLUCION: "Devolución",
  AJUSTE_POSITIVO: "Ajuste (+)",
  AJUSTE_NEGATIVO: "Ajuste (−)",
  ANULACION: "Anulación",
};

// Cuenta corriente de retenciones — vive en Finanzas (acá), no en la ficha
// de la marca (Catálogo es solo productos/subcategorías). Nunca es plata
// de WiiGo: es lo retenido preventivamente (hoy solo SIRCREB) pendiente de
// compensar o devolver. Saldo siempre derivado de movimientos, nunca un
// número suelto — mismo patrón que el saldo por marca de Profesionales.
export function RetencionesMarca({ idMarca }: { idMarca: string }) {
  const [saldos, setSaldos] = useState<{ tipoRetencion: string; saldo: number }[]>([]);
  const [historial, setHistorial] = useState<
    { idMovimiento: string; tipoRetencion: string; tipoMovimiento: string; importe: number; saldoNuevo: number; usuario: string | null; observaciones: string | null; fecha: string }[]
  >([]);
  const [cargando, setCargando] = useState(true);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);

  useEffect(() => {
    setCargando(true);
    Promise.all([saldosRetencionMarcaAction(idMarca), historialRetencionMarcaAction(idMarca)])
      .then(([s, h]) => {
        setSaldos(s);
        setHistorial(h);
      })
      .finally(() => setCargando(false));
  }, [idMarca]);

  const totalPendiente = saldos.reduce((acc, s) => acc + s.saldo, 0);

  if (cargando) return null;
  if (saldos.length === 0 && historial.length === 0) return null;

  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4 mb-5">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-base font-semibold text-neutral-900">🧾 Cuenta corriente de retenciones</h2>
        <span className="text-lg font-extrabold text-purple-700 tabular-nums">${formatearMonto(totalPendiente)}</span>
      </div>
      <p className="text-xs text-neutral-400 mb-3">
        Lo que se le descontó a la marca en sus liquidaciones como retenciones impositivas.
      </p>
      {saldos.length > 0 && (
        <div className="space-y-1.5 mb-3">
          {saldos.map((s) => (
            <div key={s.tipoRetencion} className="flex items-center justify-between bg-purple-50 border border-purple-200 rounded-lg px-3 py-2">
              <span className="text-sm font-medium text-purple-900">{ETIQUETA_TIPO_RETENCION[s.tipoRetencion] ?? s.tipoRetencion}</span>
              <span className="text-sm font-bold text-purple-700 tabular-nums">${formatearMonto(s.saldo)}</span>
            </div>
          ))}
        </div>
      )}
      <button onClick={() => setMostrarHistorial((v) => !v)} className="text-xs font-semibold text-accent">
        {mostrarHistorial ? "▾" : "▸"} Historial de movimientos ({historial.length})
      </button>
      {mostrarHistorial && (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-neutral-400 border-b border-neutral-200">
                <th className="p-2">Fecha</th>
                <th className="p-2">Tipo</th>
                <th className="p-2">Movimiento</th>
                <th className="p-2 text-right">Importe</th>
                <th className="p-2 text-right">Saldo</th>
                <th className="p-2">Observaciones</th>
              </tr>
            </thead>
            <tbody>
              {historial.map((m) => (
                <tr key={m.idMovimiento} className="border-b border-neutral-100 last:border-0">
                  <td className="p-2 whitespace-nowrap text-neutral-500">
                    {new Date(m.fecha).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit" })}
                  </td>
                  <td className="p-2">{ETIQUETA_TIPO_RETENCION[m.tipoRetencion] ?? m.tipoRetencion}</td>
                  <td className="p-2">{ETIQUETA_TIPO_MOVIMIENTO[m.tipoMovimiento] ?? m.tipoMovimiento}</td>
                  <td className={`p-2 text-right tabular-nums font-semibold ${m.importe >= 0 ? "text-purple-700" : "text-emerald-600"}`}>
                    {m.importe >= 0 ? "+" : ""}${formatearMonto(m.importe)}
                  </td>
                  <td className="p-2 text-right tabular-nums">${formatearMonto(m.saldoNuevo)}</td>
                  <td className="p-2 text-neutral-400">{m.observaciones ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
