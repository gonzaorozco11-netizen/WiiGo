"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Local, Venta, DetalleVenta, Producto, VarianteProducto, Cliente } from "@/lib/supabase";
import { confirmarCobro, cancelarPedido } from "@/app/(app)/cobros-efectivo/actions";
import { dispararAvisosDeVenta } from "@/lib/dispararAvisos";
import { sugerirVuelto, TOPE_VUELTO_GUARDADO } from "@/lib/saldoFavor";

type Tab = "PENDIENTE" | "COMPLETOS" | "CANCELADOS";
type FiltroFecha = "HOY" | "SEMANA" | "MES" | "RANGO";

function formatearMonto(valor: number) {
  return valor.toLocaleString("es-AR", { maximumFractionDigits: 0 });
}

function formatearPedido(numero: number) {
  return `VTA-${String(numero).padStart(4, "0")}`;
}

function formatearHora(fechaISO: string) {
  return new Date(fechaISO).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
}

const FORMAS_PAGO_MP: { valor: string; etiqueta: string }[] = [
  { valor: "DINERO_CUENTA", etiqueta: "Dinero en cuenta MP" },
  { valor: "DEBITO", etiqueta: "Tarjeta de débito" },
  { valor: "CUOTAS_SIN_INTERES", etiqueta: "Cuotas sin tarjeta (Mercado Crédito)" },
  { valor: "PREPAGA", etiqueta: "Tarjeta prepaga" },
  { valor: "CREDITO", etiqueta: "Tarjeta de crédito" },
  { valor: "TRANSFERENCIA", etiqueta: "Transferencia (MODO o banco)" },
];

function mismoDia(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function fechaEnRango(fechaISO: string, filtro: FiltroFecha, desde: string, hasta: string) {
  const fecha = new Date(fechaISO);
  const hoy = new Date();
  if (filtro === "HOY") return mismoDia(fecha, hoy);
  if (filtro === "SEMANA") {
    const hace7 = new Date(hoy);
    hace7.setDate(hoy.getDate() - 6);
    hace7.setHours(0, 0, 0, 0);
    return fecha >= hace7;
  }
  if (filtro === "MES") return fecha.getFullYear() === hoy.getFullYear() && fecha.getMonth() === hoy.getMonth();
  // RANGO
  const clave = fechaISO.slice(0, 10);
  return (!desde || clave >= desde) && (!hasta || clave <= hasta);
}

function hoyISO() {
  return new Date().toISOString().slice(0, 10);
}

export default function CobrosEfectivoApp({
  locales,
  ventas,
  detalle,
  productos,
  variantes,
  clientes,
}: {
  locales: Local[];
  ventas: Venta[];
  detalle: DetalleVenta[];
  productos: Producto[];
  variantes: VarianteProducto[];
  clientes: Cliente[];
}) {
  const [idLocal, setIdLocal] = useState(locales[0]?.id_local ?? "");
  const [tab, setTab] = useState<Tab>("PENDIENTE");
  const [filtroFecha, setFiltroFecha] = useState<FiltroFecha>("HOY");
  const [rangoDesde, setRangoDesde] = useState(hoyISO());
  const [rangoHasta, setRangoHasta] = useState(hoyISO());
  const [idVentaSeleccionada, setIdVentaSeleccionada] = useState<string | null>(null);
  const [montoRecibido, setMontoRecibido] = useState("");
  const [formaPagoMp, setFormaPagoMp] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState("");
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sin cambio (28/11): lo suelto del vuelto queda en la cuenta del cliente (lib/saldoFavor.ts).
  const [modoVuelto, setModoVuelto] = useState<"EFECTIVO" | "SUGERIDO" | "OTRO">("EFECTIVO");
  const [otroEfectivo, setOtroEfectivo] = useState("");
  const [dniVuelto, setDniVuelto] = useState("");
  // Lo que no se le da en mano (28/11): a su cuenta, o «lo deja» (turistas, sin DNI).
  // «YO» (4/12): no hay cambio en la caja y el operativo se lo da de su plata (lib/vueltoEmpleado.ts).
  const [destinoResto, setDestinoResto] = useState<"CUENTA" | "DEJA" | "YO" | null>(null);
  const [avisoVuelto, setAvisoVuelto] = useState<string | null>(null);

  // Los pedidos del totem entran en cualquier momento. Sin esto la pantalla
  // solo mostraba lo que había al abrirla y el empleado tenía que recargar a
  // mano para ver un pedido nuevo — con un cliente esperando al lado.
  // No refresca mientras hay un pedido abierto o un cobro en curso, para no
  // moverle la pantalla justo cuando está cargando la plata.
  const router = useRouter();
  useEffect(() => {
    if (tab !== "PENDIENTE") return;
    const id = setInterval(() => {
      if (idVentaSeleccionada || procesando || cancelando) return;
      router.refresh();
    }, 10000);
    return () => clearInterval(id);
  }, [tab, idVentaSeleccionada, procesando, cancelando, router]);

  const variantePorId = useMemo(() => new Map(variantes.map((v) => [v.id_variante, v])), [variantes]);
  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id_producto, p])), [productos]);
  const clientePorId = useMemo(() => new Map(clientes.map((c) => [c.id_cliente, c])), [clientes]);

  const nombreVariante = (idVariante: string) => {
    const variante = variantePorId.get(idVariante);
    if (!variante) return "Producto";
    const producto = productoPorId.get(variante.id_producto);
    const base = producto?.nombre ?? "Producto";
    return variante.nombre !== "Único" ? `${base} — ${variante.nombre}` : base;
  };

  const detallePorVenta = useMemo(() => {
    const map = new Map<string, DetalleVenta[]>();
    detalle.forEach((d) => {
      const grupo = map.get(d.id_venta) ?? [];
      grupo.push(d);
      map.set(d.id_venta, grupo);
    });
    return map;
  }, [detalle]);

  const ventasDelLocal = useMemo(() => ventas.filter((v) => v.id_local === idLocal), [ventas, idLocal]);

  const pendientes = useMemo(() => ventasDelLocal.filter((v) => v.estado === "PENDIENTE_PAGO"), [ventasDelLocal]);
  const completos = useMemo(
    () =>
      ventasDelLocal
        .filter((v) => v.estado === "PAGADA")
        .filter((v) => fechaEnRango(v.fecha, filtroFecha, rangoDesde, rangoHasta)),
    [ventasDelLocal, filtroFecha, rangoDesde, rangoHasta]
  );
  const cancelados = useMemo(
    () =>
      ventasDelLocal
        .filter((v) => v.estado === "CANCELADA")
        .filter((v) => fechaEnRango(v.fecha, filtroFecha, rangoDesde, rangoHasta)),
    [ventasDelLocal, filtroFecha, rangoDesde, rangoHasta]
  );

  const listaActual = tab === "PENDIENTE" ? pendientes : tab === "COMPLETOS" ? completos : cancelados;

  const ventaSeleccionada = useMemo(
    () => listaActual.find((v) => v.id_venta === idVentaSeleccionada) ?? listaActual[0] ?? null,
    [listaActual, idVentaSeleccionada]
  );

  const detalleSeleccionado = ventaSeleccionada ? detallePorVenta.get(ventaSeleccionada.id_venta) ?? [] : [];

  function seleccionar(idVenta: string) {
    setIdVentaSeleccionada(idVenta);
    setMontoRecibido("");
    setFormaPagoMp("");
    setCancelando(false);
    setMotivoCancelacion("");
    setError(null);
    setModoVuelto("EFECTIVO");
    setOtroEfectivo("");
    setDniVuelto("");
    setDestinoResto(null);
    setAvisoVuelto(null);
  }

  function cambiarTab(nuevo: Tab) {
    setTab(nuevo);
    setIdVentaSeleccionada(null);
    setCancelando(false);
    setError(null);
  }

  const esMercadoPago = ventaSeleccionada?.medio_pago === "MERCADO_PAGO";
  const montoNum = esMercadoPago ? ventaSeleccionada?.total ?? 0 : Number(montoRecibido.replace(/[^\d.-]/g, "")) || 0;
  const vuelto = ventaSeleccionada ? montoNum - (ventaSeleccionada.total ?? 0) : 0;

  // El vuelto que queda en su cuenta: nunca solo, lo elige el cajero con el «sí» del cliente.
  const clienteVenta = ventaSeleccionada?.id_cliente ? clientePorId.get(ventaSeleccionada.id_cliente) ?? null : null;
  const sugerenciaVuelto = sugerirVuelto(vuelto);
  const otroEfectivoNum = Math.round(Number(otroEfectivo.replace(/[^\d]/g, "")) || 0);
  // Lo que no se le da en mano. Con cliente del Club va a su cuenta salvo que elijan
  // «Lo deja»; sin cliente hay que elegir (un turista no se registra).
  const resto =
    esMercadoPago || vuelto <= 0
      ? 0
      : modoVuelto === "SUGERIDO"
        ? sugerenciaVuelto.guardar
        : modoVuelto === "OTRO"
          ? Math.max(0, Math.round(vuelto) - otroEfectivoNum)
          : 0;
  const destino = destinoResto ?? (clienteVenta ? "CUENTA" : null);
  const vueltoAGuardar = destino === "CUENTA" ? resto : 0;
  const vueltoDejado = destino === "DEJA" ? resto : 0;
  const vueltoDeMiPlata = destino === "YO" ? resto : 0;
  const vueltoInvalido =
    modoVuelto === "OTRO" && otroEfectivoNum > Math.round(vuelto)
      ? "Le estás dando más que el vuelto."
      : resto > 0 && !destino
        ? `Elegí qué pasa con los $${formatearMonto(resto)}: a su cuenta, los deja o se los das vos.`
        : vueltoAGuardar > TOPE_VUELTO_GUARDADO
          ? `A su cuenta van hasta $${formatearMonto(TOPE_VUELTO_GUARDADO)}: dale más en efectivo.`
          : vueltoAGuardar > 0 && !clienteVenta && dniVuelto.replace(/\D/g, "").length < 7
            ? "Escribí su DNI para guardarle el vuelto."
            : null;

  function handleConfirmarCobro() {
    if (!ventaSeleccionada) return;
    setError(null);
    setProcesando(true);
    const guardar = vueltoAGuardar;
    const dejado = vueltoDejado;
    const deMiPlata = vueltoDeMiPlata;
    const nombre = clienteVenta?.nombre ?? null;
    confirmarCobro(
      ventaSeleccionada.id_venta,
      montoNum,
      esMercadoPago ? formaPagoMp : undefined,
      undefined,
      undefined,
      guardar > 0 || dejado > 0 || deMiPlata > 0 ? { guardarVuelto: guardar, dni: dniVuelto, dejaVuelto: dejado, vueltoEmpleado: deMiPlata } : undefined
    )
      .then((res) => {
        if (res.error) setError(res.error);
        else {
          // En su propio pedido, sin esperarlo: ver lib/dispararAvisos.ts.
          dispararAvisosDeVenta(ventaSeleccionada.id_venta);
          setIdVentaSeleccionada(null);
          const g = res.vueltoGuardado ?? 0;
          const d = res.vueltoDejado ?? 0;
          const e = res.vueltoEmpleado ?? 0;
          if (g > 0 || d > 0 || e > 0) {
            const mano = Math.round(vuelto) - g - d - e;
            setAvisoVuelto(
              `${mano > 0 ? `Dale $${formatearMonto(mano)} de la caja. ` : "No le des vuelto de la caja. "}` +
                (g > 0
                  ? `$${formatearMonto(g)} quedaron a favor de ${nombre ?? "su cuenta"} para la próxima compra.`
                  : d > 0
                    ? `Los $${formatearMonto(d)} los dejó: quedan en la caja.`
                    : `Los $${formatearMonto(e)} se los das vos, de tu plata: quedaron anotados a tu nombre y Gonzalo te los devuelve.`)
            );
          }
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo confirmar el cobro"))
      .finally(() => setProcesando(false));
  }

  function handleCancelarPedido() {
    if (!ventaSeleccionada) return;
    setError(null);
    setProcesando(true);
    cancelarPedido(ventaSeleccionada.id_venta, motivoCancelacion)
      .then((res) => {
        if (res.error) {
          setError(res.error);
          return;
        }
        setIdVentaSeleccionada(null);
        setCancelando(false);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cancelar el pedido"))
      .finally(() => setProcesando(false));
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl font-bold text-neutral-900">Cobros en efectivo</h1>
          <p className="text-sm text-neutral-500">Confirmación rápida de pedidos del Self Checkout.</p>
        </div>
        <select
          value={idLocal}
          onChange={(e) => {
            setIdLocal(e.target.value);
            setIdVentaSeleccionada(null);
          }}
          className="border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
        >
          {locales.map((l) => (
            <option key={l.id_local} value={l.id_local}>
              {l.nombre}
            </option>
          ))}
        </select>
      </div>

      {avisoVuelto && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-[#b6bca2] bg-[#eef0e8] px-4 py-3">
          <p className="text-[15px] font-bold text-[#2d2d2d]">💰 {avisoVuelto}</p>
          <button type="button" onClick={() => setAvisoVuelto(null)} className="text-sm font-semibold text-neutral-500">
            Listo
          </button>
        </div>
      )}

      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="flex gap-1 px-5 pt-3 border-b border-neutral-200">
          <TabButton activo={tab === "PENDIENTE"} onClick={() => cambiarTab("PENDIENTE")}>
            Pendientes {pendientes.length > 0 && <span className="ml-1 text-xs bg-accent-tint text-accent font-bold px-1.5 py-0.5 rounded-full">{pendientes.length}</span>}
          </TabButton>
          <TabButton activo={tab === "COMPLETOS"} onClick={() => cambiarTab("COMPLETOS")}>
            Completos
          </TabButton>
          <TabButton activo={tab === "CANCELADOS"} onClick={() => cambiarTab("CANCELADOS")}>
            Cancelados
          </TabButton>
        </div>

        {tab !== "PENDIENTE" && (
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-neutral-200">
            {(["HOY", "SEMANA", "MES", "RANGO"] as FiltroFecha[]).map((f) => (
              <button
                key={f}
                onClick={() => setFiltroFecha(f)}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${
                  filtroFecha === f ? "bg-accent border-accent text-white" : "bg-neutral-50 border-neutral-200 text-neutral-600"
                }`}
              >
                {f === "HOY" ? "Hoy" : f === "SEMANA" ? "Esta semana" : f === "MES" ? "Este mes" : "Rango"}
              </button>
            ))}
            {filtroFecha === "RANGO" && (
              <div className="flex items-center gap-1.5 ml-1">
                <input
                  type="date"
                  value={rangoDesde}
                  onChange={(e) => setRangoDesde(e.target.value)}
                  className="border border-neutral-300 rounded-md px-2 py-1 text-xs"
                />
                <span className="text-neutral-400 text-xs">–</span>
                <input
                  type="date"
                  value={rangoHasta}
                  onChange={(e) => setRangoHasta(e.target.value)}
                  className="border border-neutral-300 rounded-md px-2 py-1 text-xs"
                />
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] min-h-[360px]">
          <div className="border-b md:border-b-0 md:border-r border-neutral-200 p-3.5 flex flex-col gap-2">
            {listaActual.length === 0 && <p className="text-sm text-neutral-400 text-center py-8">Sin pedidos acá.</p>}
            {listaActual.map((v) => (
              <button
                key={v.id_venta}
                onClick={() => seleccionar(v.id_venta)}
                className={`text-left rounded-xl border px-3.5 py-3 ${
                  ventaSeleccionada?.id_venta === v.id_venta ? "border-accent bg-accent-tint" : "border-neutral-200 bg-neutral-50"
                }`}
              >
                <div className="font-bold text-sm text-neutral-900">{formatearPedido(v.numero)}</div>
                <div className="text-xs text-neutral-400 mb-1.5">
                  {v.id_cliente ? clientePorId.get(v.id_cliente)?.nombre ?? "Cliente" : "Sin cliente"}
                </div>
                <div className="text-xs text-neutral-500">
                  {(detallePorVenta.get(v.id_venta) ?? []).length} producto
                  {(detallePorVenta.get(v.id_venta) ?? []).length === 1 ? "" : "s"}
                </div>
                <div className="font-bold text-sm text-neutral-900 mt-0.5">${formatearMonto(v.total ?? 0)}</div>
                {tab === "PENDIENTE" && (
                  <div className="text-xs text-neutral-400 mt-1.5">
                    {v.medio_pago === "MERCADO_PAGO" ? "📱 Mercado Pago" : "💵 Efectivo"}
                  </div>
                )}
                {tab === "COMPLETOS" && (
                  <div className="text-xs text-neutral-400 mt-1.5">
                    {v.medio_pago === "MERCADO_PAGO" ? "📱 Mercado Pago" : "💵 Efectivo"} · {formatearHora(v.fecha)}
                  </div>
                )}
                {tab === "CANCELADOS" && (
                  <div className="text-xs text-red-500 mt-1.5">✕ Cancelado {formatearHora(v.fecha_cancelacion ?? v.fecha)}</div>
                )}
              </button>
            ))}
          </div>

          <div className="p-5">
            {!ventaSeleccionada ? (
              <p className="text-sm text-neutral-400 text-center py-10">Elegí un pedido de la lista.</p>
            ) : (
              <div className="flex flex-col h-full">
                <div className="flex items-baseline justify-between mb-3.5">
                  <h3 className="font-bold text-neutral-900">{formatearPedido(ventaSeleccionada.numero)}</h3>
                  {tab === "PENDIENTE" && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-accent-tint text-accent">
                        {esMercadoPago ? "📱 Mercado Pago" : "💵 Efectivo"}
                      </span>
                      <button onClick={() => setIdVentaSeleccionada(null)} className="text-xs text-neutral-400">
                        Cerrar
                      </button>
                    </div>
                  )}
                  {tab === "COMPLETOS" && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700">
                      {ventaSeleccionada.medio_pago === "MERCADO_PAGO" ? "📱 Mercado Pago" : "💵 Efectivo"}
                    </span>
                  )}
                  {tab === "CANCELADOS" && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-red-50 text-red-700">Cancelado</span>
                  )}
                </div>

                <div className="flex flex-wrap gap-7 mb-4">
                  <Campo etiqueta="Cliente" valor={ventaSeleccionada.id_cliente ? clientePorId.get(ventaSeleccionada.id_cliente)?.nombre ?? "Cliente" : "Sin cliente"} />
                  {tab === "PENDIENTE" && <Campo etiqueta="Subtotal" valor={`$${formatearMonto(ventaSeleccionada.subtotal ?? 0)}`} />}
                  {tab === "COMPLETOS" && <Campo etiqueta="Cobrado" valor={formatearHora(ventaSeleccionada.fecha)} />}
                  {tab === "COMPLETOS" && (
                    <Campo
                      etiqueta="WiiGo Points"
                      valor={ventaSeleccionada.puntos_generados > 0 ? `+${ventaSeleccionada.puntos_generados}` : "—"}
                    />
                  )}
                  {tab === "CANCELADOS" && (
                    <Campo etiqueta="Motivo" valor={ventaSeleccionada.motivo_cancelacion ?? "—"} />
                  )}
                </div>

                <table className="w-full text-sm mb-4">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-neutral-400 border-b border-neutral-200">
                      <th className="text-left font-bold pb-2">Producto</th>
                      <th className="text-left font-bold pb-2">Cant.</th>
                      <th className="text-right font-bold pb-2">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detalleSeleccionado.map((d) => (
                      <tr key={d.id_detalle} className="border-b border-neutral-100">
                        <td className="py-2">{nombreVariante(d.id_variante)}</td>
                        <td className="py-2">{d.cantidad}</td>
                        <td className="py-2 text-right tabular-nums">${formatearMonto(d.subtotal ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {tab === "PENDIENTE" && !cancelando && (
                  <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 mt-auto">
                    <div className="flex justify-between items-center font-extrabold text-base pb-2 border-b border-neutral-200 mb-2">
                      <span>A cobrar</span>
                      <span>${formatearMonto(ventaSeleccionada.total ?? 0)}</span>
                    </div>
                    {esMercadoPago ? (
                      <div>
                        <label className="block text-sm text-neutral-500 mb-1">¿Cómo pagó el cliente?</label>
                        <select
                          value={formaPagoMp}
                          onChange={(e) => setFormaPagoMp(e.target.value)}
                          className="w-full border border-neutral-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                        >
                          <option value="">Elegí una opción...</option>
                          {FORMAS_PAGO_MP.map((f) => (
                            <option key={f.valor} value={f.valor}>
                              {f.etiqueta}
                            </option>
                          ))}
                        </select>
                        <p className="text-xs text-neutral-400 mt-1">
                          Se ve en el detalle del cobro de Mercado Pago — de esto depende la comisión real que se
                          descuenta en Liquidaciones y Rentabilidad.
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between items-center text-sm mb-2">
                          <label className="text-neutral-500">Pagó con</label>
                          <input
                            value={montoRecibido}
                            onChange={(e) => setMontoRecibido(e.target.value)}
                            placeholder="$0"
                            className="w-32 text-right border border-neutral-300 rounded-lg px-2.5 py-1.5"
                          />
                        </div>
                        <div className="flex justify-between items-center text-sm">
                          <label className="text-neutral-500">Vuelto</label>
                          <span className={`font-bold ${vuelto < 0 ? "text-red-600" : "text-emerald-600"}`}>
                            ${formatearMonto(Math.max(vuelto, 0))}
                          </span>
                        </div>
                        {/* Sin cambio (28/11): lo suelto del vuelto queda en su cuenta, con su «sí». */}
                        {vuelto > 0 && (
                          <div className="mt-3 border-t border-dashed border-neutral-200 pt-3">
                            <p className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">¿Cómo le das los ${formatearMonto(vuelto)}?</p>
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() => setModoVuelto("EFECTIVO")}
                                className={`w-full text-left rounded-lg border-2 px-3 py-2 text-sm bg-white ${modoVuelto === "EFECTIVO" ? "border-neutral-900" : "border-neutral-200"}`}
                              >
                                <b>Todo en efectivo · ${formatearMonto(vuelto)}</b>
                              </button>
                              {sugerenciaVuelto.guardar > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setModoVuelto("SUGERIDO")}
                                  className={`w-full text-left rounded-lg border-2 px-3 py-2 text-sm ${modoVuelto === "SUGERIDO" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                                >
                                  <b>
                                    {sugerenciaVuelto.efectivo > 0
                                      ? `$${formatearMonto(sugerenciaVuelto.efectivo)} en efectivo (y $${formatearMonto(sugerenciaVuelto.guardar)} sin cambio)`
                                      : `Sin vuelto en efectivo ($${formatearMonto(sugerenciaVuelto.guardar)} sin cambio)`}
                                  </b>
                                </button>
                              )}
                              <div
                                onClick={() => setModoVuelto("OTRO")}
                                className={`flex items-center justify-between gap-2 rounded-lg border-2 px-3 py-2 text-sm cursor-pointer bg-white ${modoVuelto === "OTRO" ? "border-neutral-900" : "border-neutral-200"}`}
                              >
                                <span>
                                  <b>Otro monto</b>
                                  <span className="block text-xs text-neutral-500">¿Cuánto le das de la caja? (puede ser $0)</span>
                                </span>
                                <input
                                  value={otroEfectivo}
                                  onChange={(e) => {
                                    setOtroEfectivo(e.target.value);
                                    setModoVuelto("OTRO");
                                  }}
                                  inputMode="numeric"
                                  placeholder="$"
                                  aria-label="Cuánto le das en efectivo"
                                  className="w-24 text-right border border-neutral-300 rounded-lg px-2 py-1.5"
                                />
                              </div>
                            </div>
                            {/* ¿Y lo que no se le da? A su cuenta, o lo deja (turistas: sin DNI, 28/11). */}
                            {resto > 0 && (
                              <div className="mt-3">
                                <p className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1.5">¿Y los ${formatearMonto(resto)}?</p>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setDestinoResto("CUENTA")}
                                    className={`rounded-lg border-2 px-3 py-2 text-left text-sm ${destino === "CUENTA" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                                  >
                                    <b className="block">💰 A su cuenta</b>
                                    <span className={`text-xs ${destino === "CUENTA" ? "text-neutral-300" : "text-neutral-500"}`}>Se descuentan en su próxima compra</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDestinoResto("DEJA")}
                                    className={`rounded-lg border-2 px-3 py-2 text-left text-sm ${destino === "DEJA" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                                  >
                                    <b className="block">🤝 Los deja</b>
                                    <span className={`text-xs ${destino === "DEJA" ? "text-neutral-300" : "text-neutral-500"}`}>No los quiere: quedan en la caja, sin DNI</span>
                                  </button>
                                  {/* Sin cambio en la caja (4/12): se los da el operativo de su plata y WiiGo se los devuelve. */}
                                  <button
                                    type="button"
                                    onClick={() => setDestinoResto("YO")}
                                    className={`col-span-2 rounded-lg border-2 px-3 py-2 text-left text-sm ${destino === "YO" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                                  >
                                    <b className="block">🙋 Se los doy yo, de mi plata</b>
                                    <span className={`text-xs ${destino === "YO" ? "text-neutral-300" : "text-neutral-500"}`}>No hay cambio en la caja: quedan anotados a tu nombre y WiiGo te los devuelve</span>
                                  </button>
                                </div>
                              </div>
                            )}
                            {vueltoAGuardar > 0 && !clienteVenta && (
                              <label className="block text-xs font-semibold text-neutral-700 mt-2">
                                Compró sin DNI: ¿cuál es su DNI?
                                <input
                                  value={dniVuelto}
                                  onChange={(e) => setDniVuelto(e.target.value)}
                                  inputMode="numeric"
                                  placeholder="Sin puntos"
                                  className="mt-1 w-full border border-neutral-300 rounded-lg px-2.5 py-1.5 text-sm"
                                />
                              </label>
                            )}
                            {vueltoAGuardar > 0 && !vueltoInvalido && (
                              <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                                Dale ${formatearMonto(Math.round(vuelto) - vueltoAGuardar)} y quedan ${formatearMonto(vueltoAGuardar)} a favor
                                {clienteVenta ? ` de ${clienteVenta.nombre}` : ""}. Preguntale antes: «No tengo cambio, ¿te lo dejo en tu cuenta?».
                              </p>
                            )}
                            {vueltoDejado > 0 && !vueltoInvalido && (
                              <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                                Dale ${formatearMonto(Math.round(vuelto) - vueltoDejado)}. Los ${formatearMonto(vueltoDejado)} quedan en la caja: solo si el cliente dice que los deja.
                              </p>
                            )}
                            {vueltoDeMiPlata > 0 && !vueltoInvalido && (
                              <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                                {Math.round(vuelto) - vueltoDeMiPlata > 0 ? `Dale $${formatearMonto(Math.round(vuelto) - vueltoDeMiPlata)} de la caja y ` : "No saques nada de la caja: dale "}
                                ${formatearMonto(vueltoDeMiPlata)} de tu plata. Quedan anotados a tu nombre y te los devuelven. No los pongas «a su cuenta»: el cliente ya se lleva su vuelto.
                              </p>
                            )}
                            {vueltoInvalido && <p className="text-xs font-semibold text-red-600 mt-2">{vueltoInvalido}</p>}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {error && (
                  <p className="text-sm text-red-600 mt-2" role="alert">
                    {error}
                  </p>
                )}

                {tab === "PENDIENTE" && !cancelando && (
                  <div className="flex gap-2.5 mt-3">
                    <button
                      onClick={() => setCancelando(true)}
                      className="flex-1 border border-neutral-300 text-neutral-700 font-semibold py-2.5 rounded-xl text-sm"
                    >
                      Cancelar pedido
                    </button>
                    <button
                      onClick={handleConfirmarCobro}
                      disabled={procesando || Boolean(vueltoInvalido) || (esMercadoPago ? !formaPagoMp : montoNum < (ventaSeleccionada.total ?? 0))}
                      className="flex-1 bg-accent hover:bg-accent-dark disabled:opacity-40 text-white font-bold py-2.5 rounded-xl text-sm"
                    >
                      {procesando ? "Confirmando..." : `Confirmar cobro · $${formatearMonto(ventaSeleccionada.total ?? 0)}`}
                    </button>
                  </div>
                )}

                {tab === "PENDIENTE" && cancelando && (
                  <div className="mt-3 bg-red-50 border border-red-200 rounded-xl p-4">
                    <p className="text-sm font-semibold text-red-800 mb-2">¿Cancelar este pedido?</p>
                    <input
                      value={motivoCancelacion}
                      onChange={(e) => setMotivoCancelacion(e.target.value)}
                      placeholder="Motivo (opcional) — ej: el cliente se fue sin pagar"
                      className="w-full border border-red-200 rounded-lg px-3 py-2 text-sm mb-3"
                    />
                    <div className="flex gap-2.5">
                      <button
                        onClick={() => setCancelando(false)}
                        className="flex-1 border border-neutral-300 text-neutral-700 font-semibold py-2.5 rounded-xl text-sm bg-white"
                      >
                        Volver
                      </button>
                      <button
                        onClick={handleCancelarPedido}
                        disabled={procesando}
                        className="flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-bold py-2.5 rounded-xl text-sm"
                      >
                        {procesando ? "Cancelando..." : "Confirmar cancelación"}
                      </button>
                    </div>
                  </div>
                )}

                {tab === "COMPLETOS" && (
                  <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 mt-auto text-sm">
                    <div className="flex justify-between mb-1.5">
                      <span className="text-neutral-500">Total</span>
                      <span className="font-semibold">${formatearMonto(ventaSeleccionada.total ?? 0)}</span>
                    </div>
                    {ventaSeleccionada.total_cobrado != null && (
                      <>
                        <div className="flex justify-between mb-1.5">
                          <span className="text-neutral-500">Pagó con</span>
                          <span className="font-semibold">${formatearMonto(ventaSeleccionada.total_cobrado)}</span>
                        </div>
                        <div className="flex justify-between font-extrabold border-t border-neutral-200 pt-1.5">
                          <span>Vuelto entregado</span>
                          <span className="text-emerald-600">
                            ${formatearMonto(
                              Math.max(
                                ventaSeleccionada.total_cobrado -
                                  (ventaSeleccionada.total ?? 0) -
                                  (Number((ventaSeleccionada as { vuelto_guardado?: number }).vuelto_guardado) || 0) -
                                  (Number((ventaSeleccionada as { vuelto_dejado?: number }).vuelto_dejado) || 0) -
                                  (Number((ventaSeleccionada as { vuelto_empleado?: number }).vuelto_empleado) || 0),
                                0
                              )
                            )}
                          </span>
                        </div>
                        {(Number((ventaSeleccionada as { vuelto_empleado?: number }).vuelto_empleado) || 0) > 0 && (
                          <div className="flex justify-between mt-1.5 text-[#3f4d33] font-semibold">
                            <span>De la plata de {(ventaSeleccionada as { vuelto_empleado_nombre?: string | null }).vuelto_empleado_nombre ?? "alguien del equipo"}</span>
                            <span>${formatearMonto(Number((ventaSeleccionada as { vuelto_empleado?: number }).vuelto_empleado) || 0)}</span>
                          </div>
                        )}
                        {(Number((ventaSeleccionada as { vuelto_guardado?: number }).vuelto_guardado) || 0) > 0 && (
                          <div className="flex justify-between mt-1.5 text-[#3f4d33] font-semibold">
                            <span>Guardado en su cuenta</span>
                            <span>${formatearMonto(Number((ventaSeleccionada as { vuelto_guardado?: number }).vuelto_guardado) || 0)}</span>
                          </div>
                        )}
                        {(Number((ventaSeleccionada as { vuelto_dejado?: number }).vuelto_dejado) || 0) > 0 && (
                          <div className="flex justify-between mt-1.5 text-neutral-600 font-semibold">
                            <span>Vuelto que dejó</span>
                            <span>${formatearMonto(Number((ventaSeleccionada as { vuelto_dejado?: number }).vuelto_dejado) || 0)}</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TabButton({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`text-sm font-bold px-3.5 py-2.5 border-b-2 ${
        activo ? "text-accent border-accent" : "text-neutral-400 border-transparent"
      }`}
    >
      {children}
    </button>
  );
}

function Campo({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-neutral-400">{etiqueta}</p>
      <p className="text-sm font-bold text-neutral-900 mt-0.5">{valor}</p>
    </div>
  );
}
