"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Local, Venta, DetalleVenta, Producto, VarianteProducto, Marca, Cliente } from "@/lib/supabase";
import {
  anularVenta,
  listarVentasFiltradas,
  obtenerDetalleVenta,
  qrComprobanteDeVenta,
  reintentarNotaCredito,
  type MedioDevolucion,
} from "@/app/(app)/ventas/actions";
import { emitirFacturaDeVenta } from "@/app/(app)/facturacion/actions";
import DevolucionPanel from "@/components/DevolucionPanel";
import PreguntaTransferencia from "@/components/PreguntaTransferencia";
import { etiquetaMedio } from "@/lib/formasPago";

type FiltroFecha = "HOY" | "SEMANA" | "MES" | "TODO" | "RANGO";
type FiltroCanal = "TODOS" | "SELF_CHECKOUT" | "POS" | "ONLINE";
type FiltroEstado = "TODOS" | "PENDIENTE_PAGO" | "PAGADA" | "CANCELADA" | "ANULADA";
type FiltroFactura = "TODAS" | "PENDIENTES" | "FACTURADAS";

const CANAL_LABEL: Record<string, string> = {
  SELF_CHECKOUT: "Self Checkout",
  POS: "Vender (POS)",
  // Los pedidos de la tienda online (app.wiigo.com.ar/tienda), aparte de lo del local.
  ONLINE: "Tienda online",
};

const ESTADO_ESTILO: Record<string, string> = {
  PENDIENTE_PAGO: "bg-amber-50 text-amber-700",
  PAGADA: "bg-emerald-50 text-emerald-700",
  CANCELADA: "bg-red-50 text-red-700",
  ANULADA: "bg-red-50 text-red-700",
};

const ESTADO_LABEL: Record<string, string> = {
  PENDIENTE_PAGO: "Pendiente",
  PAGADA: "Pagada",
  CANCELADA: "Cancelada",
  ANULADA: "Anulada",
};

function formatearMonto(valor: number) {
  return valor.toLocaleString("es-AR", { maximumFractionDigits: 0 });
}

function formatearPedido(numero: number) {
  return `VTA-${String(numero).padStart(4, "0")}`;
}

function formatearFechaHora(fechaISO: string) {
  return new Date(fechaISO).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function hoyISO() {
  return new Date().toISOString().slice(0, 10);
}

// Traduce el filtro elegido en pantalla a un rango de fechas concreto para
// pedírselo al servidor — antes esto filtraba en el navegador sobre TODA la
// tabla ya cargada; ahora el servidor solo manda lo que corresponde a este
// rango (ver listarVentasFiltradas en actions.ts).
function rangoParaFiltro(
  filtro: FiltroFecha,
  rangoDesde: string,
  rangoHasta: string
): { desde: string | null; hasta: string | null } {
  const hoy = new Date();
  if (filtro === "TODO") return { desde: null, hasta: null };
  if (filtro === "HOY") return { desde: hoyISO(), hasta: hoyISO() };
  if (filtro === "SEMANA") {
    const hace7 = new Date(hoy);
    hace7.setDate(hoy.getDate() - 6);
    return { desde: hace7.toISOString().slice(0, 10), hasta: hoyISO() };
  }
  if (filtro === "MES") {
    const primerDia = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    return { desde: primerDia.toISOString().slice(0, 10), hasta: hoyISO() };
  }
  return { desde: rangoDesde || null, hasta: rangoHasta || null };
}

// Estado de facturación de una venta: el número de comprobante si ya se
// emitió, o el botón para emitirla. Solo se muestra a quien tiene el permiso
// de facturar (ver PERMISOS.EMITIR_FACTURAS).
//
// A propósito NO existe un "facturar todas": emitir es irreversible, y una
// factura equivocada se corrige con una nota de crédito. Va de a una y con
// confirmación.
function CeldaFactura({ venta, onFacturada }: { venta: Venta; onFacturada: () => void }) {
  const [emitiendo, setEmitiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (venta.cae) {
    return (
      <a
        href={`/facturacion/${venta.id_venta}`}
        target="_blank"
        rel="noopener"
        className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 underline decoration-dotted underline-offset-2 tabular-nums"
        title={`Ver la factura · CAE ${venta.cae}`}
      >
        {String(venta.factura_punto_venta ?? 0).padStart(5, "0")}-{String(venta.factura_numero ?? 0).padStart(8, "0")}
      </a>
    );
  }

  if (venta.estado !== "PAGADA") return <span className="text-xs text-neutral-300">—</span>;

  function facturar() {
    const monto = (venta.total ?? 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
    if (!confirm(`¿Emitir factura de $${monto} por la venta ${formatearPedido(venta.numero)}?\n\nUna vez emitida no se puede borrar: si está mal, hay que hacer una nota de crédito.`)) {
      return;
    }
    setError(null);
    setEmitiendo(true);
    emitirFacturaDeVenta(venta.id_venta, { tipo: "CONSUMIDOR_FINAL", numero: "0" })
      .then((res) => {
        if (res.error) setError(res.error);
        else onFacturada();
      })
      .finally(() => setEmitiendo(false));
  }

  return (
    <span>
      <button
        onClick={facturar}
        disabled={emitiendo}
        className="text-xs font-bold text-white bg-accent hover:bg-accent-dark disabled:opacity-50 px-2.5 py-1 rounded-lg"
      >
        {emitiendo ? "Emitiendo..." : "Facturar"}
      </button>
      {error && <span className="block text-[10.5px] text-red-600 max-w-[220px] whitespace-normal mt-1">{error}</span>}
    </span>
  );
}

export default function VentasApp({
  locales,
  ventasIniciales,
  productos,
  variantes,
  marcas,
  clientes,
  puedeFacturar,
  diasDevolucion,
  ventaInicial = null,
}: {
  locales: Local[];
  ventasIniciales: Venta[];
  /** La venta que se abre al entrar (link desde Rentabilidad). */
  ventaInicial?: string | null;
  // Tipos angostos a propósito: esta pantalla solo muestra nombres, y la
  // consulta trae solo eso. Si mañana alguien necesita otro campo, TypeScript
  // lo va a frenar acá y va a tener que agregarlo también a la consulta — en
  // vez de recibir undefined en producción.
  productos: Pick<Producto, "id_producto" | "nombre">[];
  variantes: Pick<VarianteProducto, "id_variante" | "id_producto" | "nombre">[];
  marcas: Pick<Marca, "id_marca" | "nombre">[];
  clientes: Pick<Cliente, "id_cliente" | "nombre">[];
  puedeFacturar: boolean;
  /** Días desde la venta a partir de los cuales se avisa (no se bloquea). */
  diasDevolucion: number;
}) {
  const [ventas, setVentas] = useState<Venta[]>(ventasIniciales);
  const [cargandoVentas, setCargandoVentas] = useState(false);
  const [posibleTruncado, setPosibleTruncado] = useState(false);
  const [idLocal, setIdLocal] = useState<string>("TODOS");
  const [filtroCanal, setFiltroCanal] = useState<FiltroCanal>("TODOS");
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>("TODOS");
  const [filtroFactura, setFiltroFactura] = useState<FiltroFactura>("TODAS");
  const [filtroFecha, setFiltroFecha] = useState<FiltroFecha>("SEMANA");
  const [rangoDesde, setRangoDesde] = useState(hoyISO());
  const [rangoHasta, setRangoHasta] = useState(hoyISO());
  const [idVentaSeleccionada, setIdVentaSeleccionada] = useState<string | null>(ventaInicial);
  const [detalleSeleccionado, setDetalleSeleccionado] = useState<DetalleVenta[]>([]);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [anulando, setAnulando] = useState(false);
  const [motivoAnular, setMotivoAnular] = useState("");
  // Arranca en el medio del cobro y solo cambia si un admin lo autoriza.
  const [medioDevolucion, setMedioDevolucion] = useState<MedioDevolucion>("EFECTIVO_TURNO");
  const [mezclarMedio, setMezclarMedio] = useState(false);
  const [devolviendo, setDevolviendo] = useState(false);
  const [claveAdmin, setClaveAdmin] = useState("");
  const [procesandoAnular, setProcesandoAnular] = useState(false);
  const [procesandoNota, setProcesandoNota] = useState(false);
  const [mensajeAnular, setMensajeAnular] = useState<{ tipo: "error" | "aviso"; texto: string } | null>(null);
  // Devolución de una venta cobrada por transferencia: «¿ya le enviaste la plata?».
  const [preguntaTransf, setPreguntaTransf] = useState<{ idDevolucion: string; monto: number } | null>(null);

  // La carga inicial (ventasIniciales) ya viene filtrada por "esta semana"
  // desde el servidor — solo hay que volver a pedir cuando el filtro de
  // fecha cambia a otra cosa.
  // Se usa también después de emitir una factura, para que la fila muestre el
  // número de comprobante sin recargar la página entera.
  const recargarVentas = useCallback(() => {
    const { desde, hasta } = rangoParaFiltro(filtroFecha, rangoDesde, rangoHasta);
    setCargandoVentas(true);
    listarVentasFiltradas({ desde, hasta })
      .then((res) => {
        if (!res.error) {
          setVentas(res.ventas);
          setPosibleTruncado(res.posibleTruncado);
        }
      })
      .finally(() => setCargandoVentas(false));
  }, [filtroFecha, rangoDesde, rangoHasta]);

  const primerRender = useRef(true);
  useEffect(() => {
    if (primerRender.current) {
      primerRender.current = false;
      return;
    }
    recargarVentas();
  }, [recargarVentas]);

  useEffect(() => {
    if (!idVentaSeleccionada) {
      setDetalleSeleccionado([]);
      return;
    }
    setCargandoDetalle(true);
    obtenerDetalleVenta(idVentaSeleccionada)
      .then(setDetalleSeleccionado)
      .catch(() => setDetalleSeleccionado([]))
      .finally(() => setCargandoDetalle(false));
  }, [idVentaSeleccionada]);

  // Comprobante para el cliente: el mismo QR que muestra el totem al final.
  const [comprobante, setComprobante] = useState<{ numero: number; url: string; qr: string; facturada: boolean } | null>(
    null
  );
  const [cargandoComprobante, setCargandoComprobante] = useState(false);
  const [errorComprobante, setErrorComprobante] = useState<string | null>(null);

  function mostrarComprobante(venta: Venta) {
    setCargandoComprobante(true);
    setErrorComprobante(null);
    qrComprobanteDeVenta(venta.id_venta)
      .then((r) => {
        if (r.error !== null) setErrorComprobante(r.error);
        else setComprobante({ numero: venta.numero, url: r.url, qr: r.qr, facturada: r.facturada });
      })
      .catch(() => setErrorComprobante("No se pudo armar el comprobante. Probá de nuevo."))
      .finally(() => setCargandoComprobante(false));
  }

  function seleccionarVenta(id: string) {
    setIdVentaSeleccionada(id);
    setAnulando(false);
    setMotivoAnular("");
    setMensajeAnular(null);
    setErrorComprobante(null);
  }

  function handleAnularVenta() {
    if (!ventaSeleccionada) return;
    setProcesandoAnular(true);
    setMensajeAnular(null);
    anularVenta(ventaSeleccionada.id_venta, motivoAnular, {
      medio: medioDevolucion,
      claveAdmin: claveAdmin || undefined,
    })
      .then((res) => {
        if (res.error) {
          setMensajeAnular({ tipo: "error", texto: res.error });
          return;
        }
        setAnulando(false);
        setMotivoAnular("");
        if (res.aviso) setMensajeAnular({ tipo: "aviso", texto: res.aviso });
        if (res.pendienteTransferencia) setPreguntaTransf(res.pendienteTransferencia);
      })
      .catch((e) => setMensajeAnular({ tipo: "error", texto: e instanceof Error ? e.message : "No se pudo anular la venta" }))
      .finally(() => setProcesandoAnular(false));
  }

  const localPorId = useMemo(() => new Map(locales.map((l) => [l.id_local, l])), [locales]);
  const clientePorId = useMemo(() => new Map(clientes.map((c) => [c.id_cliente, c])), [clientes]);
  const variantePorId = useMemo(() => new Map(variantes.map((v) => [v.id_variante, v])), [variantes]);
  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id_producto, p])), [productos]);
  const marcaPorId = useMemo(() => new Map(marcas.map((m) => [m.id_marca, m])), [marcas]);

  const nombreVariante = (idVariante: string) => {
    const variante = variantePorId.get(idVariante);
    if (!variante) return "Producto";
    const producto = productoPorId.get(variante.id_producto);
    const base = producto?.nombre ?? "Producto";
    return variante.nombre !== "Único" ? `${base} — ${variante.nombre}` : base;
  };

  // El filtro de fecha ya vino aplicado desde el servidor (ver el useEffect
  // de arriba) — acá solo quedan los filtros que no ameritan un viaje al
  // servidor porque ya operan sobre un conjunto acotado.
  const ventasFiltradas = useMemo(() => {
    return ventas.filter((v) => {
      if (idLocal !== "TODOS" && v.id_local !== idLocal) return false;
      if (filtroCanal !== "TODOS" && v.canal !== filtroCanal) return false;
      if (filtroEstado !== "TODOS" && v.estado !== filtroEstado) return false;
      // "Pendientes de facturar" son las cobradas que todavía no tienen CAE.
      if (filtroFactura === "PENDIENTES" && (v.cae || v.estado !== "PAGADA")) return false;
      if (filtroFactura === "FACTURADAS" && !v.cae) return false;
      return true;
    });
  }, [ventas, idLocal, filtroCanal, filtroEstado, filtroFactura]);

  const resumen = useMemo(() => {
    const pagadas = ventasFiltradas.filter((v) => v.estado === "PAGADA");
    return {
      cantidad: pagadas.length,
      totalBruto: pagadas.reduce((acc, v) => acc + (v.total ?? 0), 0),
    };
  }, [ventasFiltradas]);

  const ventaSeleccionada = useMemo(
    () => ventasFiltradas.find((v) => v.id_venta === idVentaSeleccionada) ?? null,
    [ventasFiltradas, idVentaSeleccionada]
  );

  // La plata vuelve por donde entró. Lo decide la venta, no quien anula — el
  // servidor lo vuelve a verificar igual (ver medioDevolucionDe).
  const medioQueCorresponde: MedioDevolucion =
    ventaSeleccionada?.medio_pago === "MERCADO_PAGO"
      ? "MERCADO_PAGO"
      : ventaSeleccionada?.medio_pago === "POSNET"
        ? "POSNET"
        : "EFECTIVO_TURNO";

  // Cuántos días pasaron desde la venta. Avisa, no bloquea: la política es
  // tuya y siempre hay un caso especial, pero nadie debería anular una venta
  // de hace tres meses sin darse cuenta de que es de hace tres meses.
  const diasDesdeLaVenta = ventaSeleccionada
    ? Math.floor((Date.now() - new Date(ventaSeleccionada.fecha).getTime()) / 86400000)
    : 0;
  const ventaVieja = diasDesdeLaVenta > diasDevolucion;

  return (
    <div>
      {preguntaTransf && (
        <PreguntaTransferencia
          idDevolucion={preguntaTransf.idDevolucion}
          monto={preguntaTransf.monto}
          onListo={(enviada) => {
            setPreguntaTransf(null);
            setMensajeAnular(
              enviada
                ? { tipo: "aviso", texto: "Listo: la transferencia quedó marcada como enviada." }
                : { tipo: "aviso", texto: "Queda pendiente: hasta que la mandes y la marques como enviada (al cerrar la caja), la caja no se puede cerrar." }
            );
          }}
        />
      )}
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-lg font-semibold text-neutral-900">Transacciones</h1>
      </div>
      <p className="text-sm text-neutral-500 mb-4">
        {resumen.cantidad} venta{resumen.cantidad === 1 ? "" : "s"} pagada{resumen.cantidad === 1 ? "" : "s"} · $
        {formatearMonto(resumen.totalBruto)}
        {cargandoVentas && <span className="text-neutral-400"> · Actualizando…</span>}
      </p>
      {posibleTruncado && (
        <p className="text-xs font-semibold text-amber-700 mb-3">
          ⚠ Hay muchas ventas en este rango — se están mostrando las 5000 más recientes. Achicá el filtro de fecha para ver el
          resto.
        </p>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        <select
          value={idLocal}
          onChange={(e) => setIdLocal(e.target.value)}
          className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="TODOS">Todos los locales</option>
          {locales.map((l) => (
            <option key={l.id_local} value={l.id_local}>
              {l.nombre}
            </option>
          ))}
        </select>

        <select
          value={filtroCanal}
          onChange={(e) => setFiltroCanal(e.target.value as FiltroCanal)}
          className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="TODOS">Todos los canales</option>
          <option value="SELF_CHECKOUT">Self Checkout</option>
          <option value="POS">Vender (POS)</option>
          <option value="ONLINE">Tienda online</option>
        </select>

        <select
          value={filtroEstado}
          onChange={(e) => setFiltroEstado(e.target.value as FiltroEstado)}
          className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="TODOS">Todos los estados</option>
          <option value="PAGADA">Pagada</option>
          <option value="CANCELADA">Cancelada</option>
          <option value="ANULADA">Anulada</option>
        </select>

        {puedeFacturar && (
          <select
            value={filtroFactura}
            onChange={(e) => setFiltroFactura(e.target.value as FiltroFactura)}
            className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="TODAS">Facturadas y sin facturar</option>
            <option value="PENDIENTES">Pendientes de facturar</option>
            <option value="FACTURADAS">Ya facturadas</option>
          </select>
        )}

        {(["HOY", "SEMANA", "MES", "TODO", "RANGO"] as FiltroFecha[]).map((f) => (
          <button
            key={f}
            onClick={() => setFiltroFecha(f)}
            className={`text-sm font-semibold px-3 py-2 rounded-lg border ${
              filtroFecha === f ? "bg-accent border-accent text-white" : "bg-white border-neutral-300 text-neutral-600"
            }`}
          >
            {f === "HOY" ? "Hoy" : f === "SEMANA" ? "Esta semana" : f === "MES" ? "Este mes" : f === "TODO" ? "Todo" : "Rango"}
          </button>
        ))}
        {filtroFecha === "RANGO" && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={rangoDesde}
              onChange={(e) => setRangoDesde(e.target.value)}
              className="border border-neutral-300 rounded-lg px-2 py-2 text-sm"
            />
            <span className="text-neutral-400 text-sm">–</span>
            <input
              type="date"
              value={rangoHasta}
              onChange={(e) => setRangoHasta(e.target.value)}
              className="border border-neutral-300 rounded-lg px-2 py-2 text-sm"
            />
          </div>
        )}
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_360px] min-h-[400px]">
          <div className="overflow-x-auto">
            {ventasFiltradas.length === 0 ? (
              <p className="text-sm text-neutral-400 text-center py-16">No hay ventas para estos filtros.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                    <th className="p-3">Venta</th>
                    <th className="p-3">Fecha</th>
                    <th className="p-3">Canal</th>
                    <th className="p-3">Cliente</th>
                    <th className="p-3">Pago</th>
                    <th className="p-3 text-right">Subtotal</th>
                    <th className="p-3 text-right">Desc.</th>
                    <th className="p-3 text-right">Total</th>
                    <th className="p-3">Estado</th>
                    {puedeFacturar && <th className="p-3">Factura</th>}
                  </tr>
                </thead>
                <tbody>
                  {ventasFiltradas.map((v) => (
                    <tr
                      key={v.id_venta}
                      onClick={() => seleccionarVenta(v.id_venta)}
                      className={`border-b border-neutral-100 last:border-0 cursor-pointer ${
                        ventaSeleccionada?.id_venta === v.id_venta ? "bg-accent-tint" : "hover:bg-neutral-50"
                      }`}
                    >
                      <td className="p-3 font-medium text-neutral-900">{formatearPedido(v.numero)}</td>
                      <td className="p-3 text-neutral-500 whitespace-nowrap">{formatearFechaHora(v.fecha)}</td>
                      <td className="p-3 text-neutral-500">{CANAL_LABEL[v.canal ?? ""] ?? v.canal ?? "—"}</td>
                      <td className="p-3 text-neutral-500">
                        {v.id_cliente ? clientePorId.get(v.id_cliente)?.nombre ?? "Cliente" : "Sin cliente"}
                      </td>
                      <td className="p-3 text-neutral-500">{v.medio_pago ? etiquetaMedio(v.medio_pago) : "—"}</td>
                      <td className="p-3 text-right tabular-nums">${formatearMonto(v.subtotal ?? 0)}</td>
                      <td className="p-3 text-right tabular-nums text-neutral-400">
                        {v.descuento ? `-$${formatearMonto(v.descuento)}` : "—"}
                      </td>
                      <td className="p-3 text-right font-semibold tabular-nums">${formatearMonto(v.total ?? 0)}</td>
                      <td className="p-3 whitespace-nowrap">
                        <span className={`text-xs rounded-full px-2 py-0.5 ${ESTADO_ESTILO[v.estado] ?? "bg-neutral-100 text-neutral-600"}`}>
                          {ESTADO_LABEL[v.estado] ?? v.estado}
                        </span>
                        {/* Se vendió algo que el sistema tenía en cero: la
                            venta está bien, el stock no. Ver lib/stockVenta.ts. */}
                        {v.a_revisar && (
                          <span className="ml-1 text-xs rounded-full px-2 py-0.5 bg-amber-50 text-amber-700">A revisar</span>
                        )}
                      </td>
                      {puedeFacturar && (
                        <td className="p-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <CeldaFactura venta={v} onFacturada={recargarVentas} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="border-t md:border-t-0 md:border-l border-neutral-200 p-5">
            {!ventaSeleccionada ? (
              <p className="text-sm text-neutral-400 text-center py-10">Elegí una venta de la lista.</p>
            ) : (
              <div>
                <div className="flex items-baseline justify-between mb-3.5">
                  <h3 className="font-bold text-neutral-900">{formatearPedido(ventaSeleccionada.numero)}</h3>
                  <span className={`text-xs rounded-full px-2.5 py-1 font-semibold ${ESTADO_ESTILO[ventaSeleccionada.estado] ?? ""}`}>
                    {ESTADO_LABEL[ventaSeleccionada.estado] ?? ventaSeleccionada.estado}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 mb-4 text-sm">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-neutral-400">Local</p>
                    <p className="font-medium text-neutral-900">
                      {ventaSeleccionada.id_local ? localPorId.get(ventaSeleccionada.id_local)?.nombre ?? "—" : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-neutral-400">Canal</p>
                    <p className="font-medium text-neutral-900">{CANAL_LABEL[ventaSeleccionada.canal ?? ""] ?? ventaSeleccionada.canal}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-neutral-400">Cliente</p>
                    <p className="font-medium text-neutral-900">
                      {ventaSeleccionada.id_cliente ? clientePorId.get(ventaSeleccionada.id_cliente)?.nombre ?? "Cliente" : "Sin cliente"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-neutral-400">Pago</p>
                    <p className="font-medium text-neutral-900">
                      {ventaSeleccionada.medio_pago ? etiquetaMedio(ventaSeleccionada.medio_pago) : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-neutral-400">WiiGo Points</p>
                    <p className="font-medium text-neutral-900">
                      {ventaSeleccionada.puntos_generados > 0 ? `+${ventaSeleccionada.puntos_generados}` : "—"}
                    </p>
                  </div>
                </div>

                {cargandoDetalle ? (
                  <p className="text-sm text-neutral-400 text-center py-4">Cargando detalle...</p>
                ) : (
                <table className="w-full text-sm mb-4">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-neutral-400 border-b border-neutral-200">
                      <th className="text-left font-bold pb-2">Producto</th>
                      <th className="text-left font-bold pb-2">Marca</th>
                      <th className="text-left font-bold pb-2">Cant.</th>
                      <th className="text-right font-bold pb-2">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detalleSeleccionado.map((d) => (
                      <tr key={d.id_detalle} className="border-b border-neutral-100">
                        <td className="py-2">{nombreVariante(d.id_variante)}</td>
                        <td className="py-2 text-neutral-500">{d.id_marca ? marcaPorId.get(d.id_marca)?.nombre ?? "—" : "—"}</td>
                        <td className="py-2">{d.cantidad}</td>
                        <td className="py-2 text-right tabular-nums">${formatearMonto(d.subtotal ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                )}

                <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 text-sm">
                  <div className="flex justify-between mb-1.5">
                    <span className="text-neutral-500">Subtotal</span>
                    <span>${formatearMonto(ventaSeleccionada.subtotal ?? 0)}</span>
                  </div>
                  {!!ventaSeleccionada.descuento && (
                    <div className="flex justify-between mb-1.5">
                      <span className="text-neutral-500">Descuento</span>
                      <span className="text-red-600">-${formatearMonto(ventaSeleccionada.descuento)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-extrabold text-base border-t border-neutral-200 pt-1.5">
                    <span>Total</span>
                    <span>${formatearMonto(ventaSeleccionada.total ?? 0)}</span>
                  </div>
                </div>

                {ventaSeleccionada.a_revisar && (
                  <div className="mt-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <b>A revisar.</b> {ventaSeleccionada.a_revisar}
                    {ventaSeleccionada.a_revisar.includes("sin stock registrado") && " El ajuste ya quedó anotado en el libro de movimientos de Stock."}
                  </div>
                )}

                {/* Para el cliente que no llegó a escanear el QR del totem
                    (la pantalla vuelve sola al inicio) o que compró en el
                    mostrador y quiere el comprobante igual. */}
                {ventaSeleccionada.estado === "PAGADA" && (
                  <div className="mt-4">
                    <button
                      onClick={() => mostrarComprobante(ventaSeleccionada)}
                      disabled={cargandoComprobante}
                      className="w-full text-sm font-semibold text-white bg-accent rounded-lg py-2.5 hover:bg-accent-dark disabled:opacity-60"
                    >
                      {cargandoComprobante ? "Armando el comprobante…" : "Mostrar comprobante al cliente"}
                    </button>
                    {errorComprobante && <p className="mt-2 text-xs text-red-600">{errorComprobante}</p>}
                  </div>
                )}

                {ventaSeleccionada.estado === "PAGADA" && devolviendo && (
                  <div className="mt-4">
                    <DevolucionPanel
                      idVenta={ventaSeleccionada.id_venta}
                      medioPago={ventaSeleccionada.medio_pago}
                      tieneFactura={Boolean(ventaSeleccionada.cae)}
                      yaLiquidada={Boolean(ventaSeleccionada.id_liquidacion)}
                      onCerrar={() => setDevolviendo(false)}
                      onListo={(aviso, pendiente) => {
                        setDevolviendo(false);
                        setMensajeAnular(aviso ? { tipo: "aviso", texto: aviso } : null);
                        if (pendiente) setPreguntaTransf(pendiente);
                      }}
                    />
                  </div>
                )}

                {ventaSeleccionada.estado === "PAGADA" && !devolviendo && (
                  <div className="mt-4">
                    {!anulando ? (
                      <div className="flex gap-2">
                        {/* Devolver una parte es lo que más va a pasar en el
                            mostrador, así que va primero y no escondido
                            adentro de la anulación. */}
                        <button
                          onClick={() => {
                            setDevolviendo(true);
                            setMensajeAnular(null);
                          }}
                          className="flex-1 text-sm font-semibold text-neutral-700 border border-neutral-300 rounded-lg py-2 hover:bg-neutral-50"
                        >
                          Devolver productos
                        </button>
                        <button
                          onClick={() => {
                            setAnulando(true);
                            setMensajeAnular(null);
                            setMedioDevolucion(medioQueCorresponde);
                            setMezclarMedio(false);
                            setClaveAdmin("");
                          }}
                          className="flex-1 text-sm font-semibold text-red-600 border border-red-200 rounded-lg py-2 hover:bg-red-50"
                        >
                          Anular toda la venta
                        </button>
                      </div>
                    ) : (
                      <div className="border border-red-200 bg-red-50 rounded-xl p-3.5">
                        <p className="text-sm font-semibold text-red-700 mb-1">¿Anular esta venta?</p>
                        <p className="text-xs text-red-600 mb-2.5">
                          Se repone el stock vendido y se revierten los puntos, referidos o canjes que haya generado.
                          {ventaSeleccionada.cae &&
                            " Como está facturada, se emite la nota de crédito que la anula ante ARCA."}
                        </p>

                        {ventaVieja && (
                          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 mb-2.5">
                            Esta venta es de hace {diasDesdeLaVenta} días, y el plazo de devolución del local es de{" "}
                            {diasDevolucion}. Se puede anular igual, pero fijate que corresponda.
                          </p>
                        )}

                        {ventaSeleccionada.id_liquidacion && (
                          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 mb-2.5">
                            Esta venta ya se le liquidó a la marca. Se le va a descontar de la próxima liquidación,
                            automáticamente.
                          </p>
                        )}

                        {/* Cómo vuelve la plata. No es una elección: la plata
                            vuelve por donde entró. Se muestra como un hecho y
                            no como un menú, porque presentarlo como opción ya
                            invita a mezclar. */}
                        <div className="bg-white border border-red-200 rounded-lg px-3 py-2.5 mb-2.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 mb-0.5">
                            La plata vuelve
                          </p>
                          <p className="text-sm font-semibold text-neutral-900">
                            {medioQueCorresponde === "MERCADO_PAGO"
                              ? "Por Mercado Pago"
                              : medioQueCorresponde === "POSNET"
                                ? "Por el posnet"
                                : "En efectivo, de la caja"}
                          </p>
                          <p className="text-[11px] text-neutral-500 mt-0.5">
                            {medioQueCorresponde === "MERCADO_PAGO"
                              ? "Se cobró por Mercado Pago, así que el reintegro va por ahí. Hacelo desde Mercado Pago: el sistema no lo hace solo."
                              : medioQueCorresponde === "POSNET"
                                ? "Se cobró con tarjeta en el posnet de Nave. Anulala o devolvela desde el posnet con la tarjeta del cliente: el sistema no lo hace solo."
                                : "Se cobró en efectivo. Sale del turno abierto ahora y el arqueo lo descuenta solo."}
                          </p>

                          {!mezclarMedio ? (
                            <button
                              onClick={() => setMezclarMedio(true)}
                              className="text-[11px] text-neutral-400 underline mt-1.5 hover:text-neutral-600"
                            >
                              Devolver de otra forma
                            </button>
                          ) : (
                            <div className="mt-2 pt-2 border-t border-neutral-100">
                              <p className="text-[11px] text-amber-700 mb-1.5">
                                Devolver por un medio distinto al del cobro necesita la contraseña de un
                                administrador, y queda registrado quién lo autorizó.
                              </p>
                              <select
                                value={medioDevolucion}
                                onChange={(e) => setMedioDevolucion(e.target.value as MedioDevolucion)}
                                className="w-full border border-neutral-300 rounded-lg px-2.5 py-1.5 text-sm mb-1.5 bg-white"
                              >
                                <option value="EFECTIVO_TURNO">En efectivo, de la caja</option>
                                <option value="MERCADO_PAGO">Reintegro por Mercado Pago</option>
                                <option value="POSNET">Anulación en el posnet</option>
                                <option value="PENDIENTE">Todavía no se le devolvió</option>
                                <option value="NO_CORRESPONDE">No hay plata que devolver</option>
                              </select>
                              {medioDevolucion !== medioQueCorresponde &&
                                medioDevolucion !== "PENDIENTE" &&
                                medioDevolucion !== "NO_CORRESPONDE" && (
                                  <input
                                    type="password"
                                    value={claveAdmin}
                                    onChange={(e) => setClaveAdmin(e.target.value)}
                                    placeholder="Contraseña de administrador"
                                    className="w-full border border-neutral-300 rounded-lg px-2.5 py-1.5 text-sm"
                                  />
                                )}
                            </div>
                          )}
                        </div>

                        <textarea
                          value={motivoAnular}
                          onChange={(e) => setMotivoAnular(e.target.value)}
                          placeholder="Motivo de la anulación (obligatorio)"
                          rows={2}
                          className="w-full border border-neutral-300 rounded-lg px-2.5 py-2 text-sm mb-2.5"
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={handleAnularVenta}
                            disabled={procesandoAnular || !motivoAnular.trim()}
                            className="flex-1 text-sm font-semibold text-white bg-red-600 rounded-lg py-2 disabled:opacity-50"
                          >
                            {procesandoAnular ? "Anulando…" : "Confirmar anulación"}
                          </button>
                          <button
                            onClick={() => {
                              setAnulando(false);
                              setMotivoAnular("");
                            }}
                            disabled={procesandoAnular}
                            className="text-sm font-semibold text-neutral-500 px-3"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Una venta anulada que estaba facturada y no llegó a emitir
                    la nota de crédito es un problema abierto con ARCA: la
                    factura sigue viva. Se muestra fuerte y con el botón para
                    cerrarlo, no como una nota al pie. */}
                {ventaSeleccionada.estado === "ANULADA" && ventaSeleccionada.cae && (
                  <div className="mt-4">
                    {ventaSeleccionada.nc_cae ? (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        Nota de crédito {String(ventaSeleccionada.nc_punto_venta ?? 0).padStart(5, "0")}-
                        {String(ventaSeleccionada.nc_numero ?? 0).padStart(8, "0")} emitida · CAE{" "}
                        {ventaSeleccionada.nc_cae}
                      </p>
                    ) : (
                      <div className="border border-red-300 bg-red-50 rounded-xl p-3.5">
                        <p className="text-sm font-semibold text-red-700 mb-1">Falta la nota de crédito</p>
                        <p className="text-xs text-red-600 mb-2.5">
                          Esta venta está anulada acá, pero la factura sigue viva en ARCA hasta que se emita la nota
                          de crédito.
                          {ventaSeleccionada.nc_error && ` Último intento: ${ventaSeleccionada.nc_error}`}
                        </p>
                        <button
                          onClick={() => {
                            setProcesandoNota(true);
                            setMensajeAnular(null);
                            reintentarNotaCredito(ventaSeleccionada.id_venta)
                              .then((res) =>
                                setMensajeAnular({
                                  tipo: res.error ? "error" : "aviso",
                                  texto: res.error ?? res.aviso ?? "Nota de crédito emitida.",
                                })
                              )
                              .finally(() => setProcesandoNota(false));
                          }}
                          disabled={procesandoNota}
                          className="w-full text-sm font-semibold text-white bg-red-600 rounded-lg py-2 disabled:opacity-50"
                        >
                          {procesandoNota ? "Emitiendo…" : "Emitir la nota de crédito ahora"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {mensajeAnular && (
                  <p
                    className={`text-xs mt-2.5 ${mensajeAnular.tipo === "error" ? "text-red-600" : "text-amber-700"}`}
                  >
                    {mensajeAnular.texto}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {comprobante && (
        <ComprobanteParaCliente comprobante={comprobante} onCerrar={() => setComprobante(null)} />
      )}
    </div>
  );
}

// Pantalla completa a propósito: la operativa da vuelta la compu o la
// tablet hacia el cliente, y el QR tiene que leerse desde un metro.
function ComprobanteParaCliente({
  comprobante,
  onCerrar,
}: {
  comprobante: { numero: number; url: string; qr: string; facturada: boolean };
  onCerrar: () => void;
}) {
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    function alTeclear(e: KeyboardEvent) {
      if (e.key === "Escape") onCerrar();
    }
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [onCerrar]);

  function copiarLink() {
    navigator.clipboard
      ?.writeText(comprobante.url)
      .then(() => {
        setCopiado(true);
        setTimeout(() => setCopiado(false), 2500);
      })
      .catch(() => {});
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={onCerrar}
      role="dialog"
      aria-modal="true"
      aria-label="Comprobante para el cliente"
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Pedido {formatearPedido(comprobante.numero)}
        </p>
        <h2 className="mt-1 text-xl font-extrabold text-neutral-900">
          {comprobante.facturada ? "Escaneá y llevate tu factura" : "Escaneá y llevate tu comprobante"}
        </h2>
        <p className="mt-1 text-sm text-neutral-500">Apuntá con la cámara de tu celular</p>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={comprobante.qr}
          alt={comprobante.facturada ? "Código QR de la factura" : "Código QR del comprobante"}
          className="mx-auto mt-4 w-full max-w-[320px] aspect-square"
        />
        <p className="mt-2 text-xs text-neutral-500">No hace falta instalar nada</p>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <a
            href={comprobante.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-semibold text-neutral-700 border border-neutral-300 rounded-lg py-2 hover:bg-neutral-50"
          >
            Abrir comprobante
          </a>
          <button
            onClick={copiarLink}
            className="text-sm font-semibold text-neutral-700 border border-neutral-300 rounded-lg py-2 hover:bg-neutral-50"
          >
            {copiado ? "Link copiado" : "Copiar link"}
          </button>
        </div>
        <button
          onClick={onCerrar}
          className="mt-2 w-full text-sm font-semibold text-white bg-accent rounded-lg py-2.5 hover:bg-accent-dark"
        >
          Listo
        </button>
      </div>
    </div>
  );
}
