"use client";

import { useEffect, useState, useTransition } from "react";
import type { Local, OrdenCompraProveedor, DetalleOrdenCompra } from "@/lib/supabase";
import type { ProveedorConSaldo } from "@/app/(app)/proveedores/actions";
import { recepcionarOrdenCompra } from "@/app/(app)/proveedores/actions";
import { ESTADO_ESTILO_COMPRA } from "@/components/ProveedoresApp";
import { estaAbierta, etiquetaEstado, RECIBIDA_PARCIAL } from "@/lib/estadosOrden";
import { FotosRecepcion } from "@/components/RemitoRecepcion";
import AgregarAlPedido from "@/components/AgregarAlPedido";
import { unidadesPorCaja } from "@/app/(app)/compras/pedir/actions";
import { kgAGramos, textoGramos } from "@/lib/gramos";

// Recibir mercadería, una entrega por vez.
//
// Un pedido puede llegar en varias veces: 8 el lunes y 4 el jueves. Por eso
// lo que se carga acá es SIEMPRE lo que llegó ahora, nunca el acumulado —
// la columna "ya recibido" está para mirar, no para tocar.
//
// La operativa no decide si el pedido se cierra: eso sale de los números.
// Si después de esta entrega falta algo, el pedido vuelve solo a Recepción.

export default function RecepcionCompraModal({
  orden,
  detalle,
  proveedor,
  local,
  nombrePorVariante,
  enGramos = new Set<string>(),
  onClose,
}: {
  orden: OrdenCompraProveedor;
  detalle: DetalleOrdenCompra[];
  proveedor: ProveedorConSaldo | undefined;
  local: Local | undefined;
  nombrePorVariante: Map<string, string>;
  /** Las variantes de granel: se cuentan en kilos y se guardan en gramos (lib/granel.ts). */
  enGramos?: Set<string>;
  onClose: () => void;
}) {
  // Lo que se escribió en kilos, tal cual, para no pisarle la coma a quien escribe.
  const [textoKg, setTextoKg] = useState<Record<string, string>>({});
  // Lo que viene por caja (3/12): se cuenta en unidades, y al lado dice cuántas cajas son.
  const [cajas, setCajas] = useState<Record<string, number>>({});
  const idsDetalle = detalle.map((d) => d.id_variante).join(",");
  useEffect(() => {
    let vivo = true;
    unidadesPorCaja(idsDetalle ? idsDetalle.split(",") : [])
      .then((r) => {
        if (vivo) setCajas(r);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [idsDetalle]);
  const enCajas = (idVariante: string, n: number) => {
    const c = cajas[idVariante];
    if (!c || n <= 0) return null;
    const k = n / c;
    const texto = Number.isInteger(k) ? String(k) : k.toLocaleString("es-AR", { maximumFractionDigits: 1 });
    return `${texto} ${k === 1 ? "caja" : "cajas"} de ${c}`;
  };
  const cant = (idVariante: string, n: number) => (enGramos.has(idVariante) ? textoGramos(n) : String(n));
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [observaciones, setObservaciones] = useState("");
  const [remito, setRemito] = useState<File | null>(null);
  const [fotoMercaderia, setFotoMercaderia] = useState<File | null>(null);

  const abierta = estaAbierta(orden.estado);
  const esSegundaVuelta = orden.estado === RECIBIDA_PARCIAL;

  /** Lo que falta de cada renglón, para mostrarlo como referencia. */
  const faltaDe = (d: DetalleOrdenCompra) =>
    Math.max(0, (d.cantidad_solicitada ?? 0) - (d.cantidad_recibida ?? 0));

  /**
   * Lo que llegó, VACÍO al abrir. Lo escribe quien cuenta.
   *
   * Mismo criterio que la recepción de marcas: si el campo ya trae el número
   * del pedido, recibir se vuelve apretar confirmar y nadie cuenta la caja.
   * Acá importa todavía más, porque esto después se costea y se factura.
   *
   * Texto y no número para distinguir "" de "0": vacío es «no lo conté»,
   * cero es «conté y no llegó ninguna».
   */
  const [recibidos, setRecibidos] = useState<Record<string, string>>({});
  // Lo sumado con «Llegó algo que no estaba» (21/11): cuando el renglón aparece en la
  // lista (después del refresco), queda con la cantidad ya escrita.
  const [porPoner, setPorPoner] = useState<Record<string, { n: number; esGranel: boolean }>>({});
  useEffect(() => {
    const ids = Object.keys(porPoner);
    if (!ids.length) return;
    const nuevos: Record<string, string> = {};
    const nuevosKg: Record<string, string> = {};
    const quedan = { ...porPoner };
    for (const d of detalle) {
      const p = porPoner[d.id_variante];
      if (!p) continue;
      delete quedan[d.id_variante];
      const falta = Math.max(0, (d.cantidad_solicitada ?? 0) - (d.cantidad_recibida ?? 0));
      const n = Math.min(p.n, falta || p.n);
      nuevos[d.id_detalle] = String(n);
      if (p.esGranel) nuevosKg[d.id_detalle] = String(n / 1000).replace(".", ",");
    }
    if (Object.keys(nuevos).length === 0) return;
    setRecibidos((prev) => ({ ...prev, ...nuevos }));
    setTextoKg((prev) => ({ ...prev, ...nuevosKg }));
    setPorPoner(quedan);
  }, [detalle, porPoner]);
  const cantidadDe = (id: string) => {
    const n = Number(recibidos[id]);
    return recibidos[id] !== undefined && recibidos[id] !== "" && Number.isFinite(n) ? n : 0;
  };
  const sinContar = detalle.filter(
    (d) => faltaDe(d) > 0 && (recibidos[d.id_detalle] ?? "") === ""
  ).length;

  // Los totales cuentan unidades: el granel (en gramos) no se suma con ellas.
  const enUnidades = detalle.filter((d) => !enGramos.has(d.id_variante));
  const totalSolicitado = enUnidades.reduce((acc, d) => acc + (d.cantidad_solicitada ?? 0), 0);
  const totalYaRecibido = enUnidades.reduce((acc, d) => acc + (d.cantidad_recibida ?? 0), 0);
  const totalAhora = enUnidades.reduce((acc, d) => acc + cantidadDe(d.id_detalle), 0);
  const pendienteDe = (d: DetalleOrdenCompra) => Math.max(0, (d.cantidad_solicitada ?? 0) - (d.cantidad_recibida ?? 0) - cantidadDe(d.id_detalle));
  const totalPendiente = enUnidades.reduce((acc, d) => acc + pendienteDe(d), 0);
  const quedaAbierto = detalle.some((d) => pendienteDe(d) > 0);
  const algoAhora = detalle.some((d) => cantidadDe(d.id_detalle) > 0);
  const codigo = orden.id_orden.slice(0, 8).toUpperCase();

  function handleConfirmar() {
    setError(null);
    startTransition(async () => {
      try {
        const res = await recepcionarOrdenCompra(
          orden.id_orden,
          detalle.map((d) => ({
            idDetalle: d.id_detalle,
            idVariante: d.id_variante,
            cantidadSolicitada: d.cantidad_solicitada,
            // Lo que llegó AHORA. El servidor lo suma a lo que ya había.
            cantidadRecibida: cantidadDe(d.id_detalle),
          })),
          observaciones,
          remito,
          fotoMercaderia
        );
        if (res.error) setError(res.error);
        else {
          // El remito nunca frena la recepción: si no subió, la mercadería ya
          // quedó cargada y lo que corresponde es avisar, no deshacer.
          if (res.aviso) window.alert(res.aviso);
          onClose();
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Algo salió mal");
      }
    });
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
        <div className="px-6 pt-6 pb-4 border-b border-neutral-200 flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold tracking-wide text-accent uppercase">WiiGo</p>
            <h2 className="text-xl font-semibold text-neutral-900">
              {!abierta ? "Orden de Compra" : esSegundaVuelta ? "Recibir el resto" : "Recibir mercadería"}
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5">
              #{codigo} · pedido el{" "}
              {new Date(orden.fecha_alta).toLocaleDateString("es-AR", {
                day: "2-digit",
                month: "long",
                year: "numeric",
              })}
              {esSegundaVuelta && " · ya entró una parte"}
            </p>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700" aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="px-6 py-5 space-y-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium text-neutral-900">
                {proveedor?.nombre ?? "—"} <span className="text-neutral-400">→</span> {local?.nombre ?? "—"}
              </p>
              {proveedor?.contacto && <p className="text-xs text-neutral-500">Contacto: {proveedor.contacto}</p>}
            </div>
            <span
              className={`text-xs font-semibold rounded-full px-2.5 py-1 ${
                ESTADO_ESTILO_COMPRA[orden.estado] ?? "bg-neutral-100 text-neutral-600"
              }`}
            >
              {etiquetaEstado(orden.estado, true)}
            </span>
          </div>

          <div className="border border-neutral-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm min-w-[520px]">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500 bg-neutral-50">
                  <th className="p-3">Producto</th>
                  <th className="p-3 text-right">Pedido</th>
                  {esSegundaVuelta && <th className="p-3 text-right">Ya recibido</th>}
                  {abierta && <th className="p-3 text-right bg-accent-tint text-accent">Recibo ahora</th>}
                  <th className="p-3 text-right">{abierta ? "Queda pendiente" : "Recibido"}</th>
                </tr>
              </thead>
              <tbody>
                {detalle.map((d) => {
                  const pedido = d.cantidad_solicitada ?? 0;
                  const previo = d.cantidad_recibida ?? 0;
                  const ahora = cantidadDe(d.id_detalle);
                  const crudo = recibidos[d.id_detalle] ?? "";
                  const pendiente = Math.max(0, pedido - previo - ahora);
                  const yaCerrado = previo >= pedido;
                  return (
                    <tr
                      key={d.id_detalle}
                      className={`border-b border-neutral-100 last:border-0 ${yaCerrado && abierta ? "opacity-50" : ""}`}
                    >
                      <td className="p-3 text-neutral-900">
                        {nombrePorVariante.get(d.id_variante) ?? "—"}
                        {cajas[d.id_variante] && (
                          <span className="block text-xs text-amber-700 font-medium">
                            Viene en caja de {cajas[d.id_variante]}: contá las unidades sueltas
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right text-neutral-500 tabular-nums">
                        {cant(d.id_variante, pedido)}
                        {enCajas(d.id_variante, pedido) && <span className="block text-[11px] text-neutral-400">= {enCajas(d.id_variante, pedido)}</span>}
                      </td>
                      {esSegundaVuelta && (
                        <td className="p-3 text-right text-neutral-500 tabular-nums">{cant(d.id_variante, previo)}</td>
                      )}
                      {abierta && (
                        <td className="p-2 text-right bg-accent-tint">
                          {yaCerrado ? (
                            <span className="text-neutral-400 px-3">—</span>
                          ) : enGramos.has(d.id_variante) ? (
                            // El granel se cuenta en kilos (se pesa la bolsa) y se guarda en gramos.
                            <span className="inline-flex items-center gap-1">
                              <input
                                inputMode="decimal"
                                value={textoKg[d.id_detalle] ?? ""}
                                placeholder={((pedido - previo) / 1000).toLocaleString("es-AR")}
                                aria-label={`Cuántos kilos llegaron de ${nombrePorVariante.get(d.id_variante) ?? "este producto"}`}
                                onChange={(e) => {
                                  const v = e.target.value.replace(/[^\d,.]/g, "");
                                  setTextoKg((prev) => ({ ...prev, [d.id_detalle]: v }));
                                  const g = kgAGramos(v);
                                  setRecibidos((prev) => ({ ...prev, [d.id_detalle]: v === "" || g == null ? "" : String(g) }));
                                }}
                                className={`w-20 rounded-lg px-2 py-1.5 text-sm text-right font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-accent ${
                                  crudo === ""
                                    ? "border border-dashed border-accent/60 bg-white placeholder:text-neutral-300 placeholder:font-normal"
                                    : "border border-accent bg-white"
                                }`}
                              />
                              <span className="text-xs text-accent font-semibold">kg</span>
                            </span>
                          ) : (
                            // Vacío al abrir; el placeholder muestra cuántas
                            // esperaba el pedido, sin meterse en el campo.
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              value={crudo}
                              placeholder={String(pedido - previo)}
                              aria-label={`Cuántas llegaron de ${nombrePorVariante.get(d.id_variante) ?? "este producto"}`}
                              onChange={(e) => {
                                const v = e.target.value;
                                setRecibidos((prev) => ({
                                  ...prev,
                                  [d.id_detalle]: v === "" ? "" : String(Math.max(0, Number(v) || 0)),
                                }));
                              }}
                              className={`w-20 rounded-lg px-2 py-1.5 text-sm text-right font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-accent ${
                                crudo === ""
                                  ? "border border-dashed border-accent/60 bg-white placeholder:text-neutral-300 placeholder:font-normal"
                                  : "border border-accent bg-white"
                              }`}
                            />
                          )}
                          {!yaCerrado && !enGramos.has(d.id_variante) && enCajas(d.id_variante, ahora) && (
                            <span className="block text-[11px] text-accent mt-0.5">= {enCajas(d.id_variante, ahora)}</span>
                          )}
                        </td>
                      )}
                      <td className="p-3 text-right tabular-nums">
                        {!abierta ? (
                          <span className="text-neutral-900">{cant(d.id_variante, previo)}</span>
                        ) : yaCerrado ? (
                          <span className="text-neutral-400 text-xs">cerrado</span>
                        ) : pendiente === 0 ? (
                          <span className="text-emerald-600 font-semibold text-xs">✓ completo</span>
                        ) : (
                          <span className="text-amber-700 font-semibold">{cant(d.id_variante, pendiente)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-neutral-50 border-t border-neutral-200 font-semibold tabular-nums">
                  <td className="p-3 text-xs text-neutral-500 uppercase">Total</td>
                  <td className="p-3 text-right text-neutral-900">{totalSolicitado}</td>
                  {esSegundaVuelta && <td className="p-3 text-right text-neutral-900">{totalYaRecibido}</td>}
                  {abierta && <td className="p-3 text-right text-accent bg-accent-tint">{totalAhora}</td>}
                  <td className={`p-3 text-right ${totalPendiente > 0 ? "text-amber-700" : "text-neutral-900"}`}>
                    {abierta ? totalPendiente : totalYaRecibido}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {abierta ? (
            <>
              {/* Llegó algo que no estaba en el pedido (20/11): se suma al pedido y se cuenta arriba. */}
              <AgregarAlPedido
                idOrden={orden.id_orden}
                modo="llego"
                onAgregado={(idVariante, n, esGranel) => setPorPoner((prev) => ({ ...prev, [idVariante]: { n, esGranel } }))}
              />
              <div>
                <label className="block text-xs font-semibold text-neutral-500 uppercase mb-1">Observaciones</label>
                <textarea
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  rows={2}
                  placeholder="Ej: el repartidor dijo que el resto llega el jueves..."
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              <FotosRecepcion mercaderia={fotoMercaderia} onMercaderia={setFotoMercaderia} remito={remito} onRemito={setRemito} />

              {/* Un renglón sin tocar no es cero: es uno que nadie contó.
                  Y acá lo que se cierra mal después se costea y se factura. */}
              {sinContar > 0 ? (
                <div className="flex gap-2.5 bg-neutral-100 border border-neutral-300 rounded-lg px-3.5 py-3">
                  <span aria-hidden="true">✍️</span>
                  <p className="text-sm text-neutral-700">
                    <b>
                      {sinContar === 1
                        ? "Falta contar 1 producto."
                        : `Faltan contar ${sinContar} productos.`}
                    </b>{" "}
                    Poné cuántas unidades llegaron de cada uno. Si de alguno no llegó ninguna, escribí{" "}
                    <b>0</b> — dejarlo vacío no es lo mismo.
                  </p>
                </div>
              ) : quedaAbierto ? (
                <div className="flex gap-2.5 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-3">
                  <span aria-hidden="true">⏳</span>
                  <p className="text-sm text-amber-900">
                    <b>Falta parte del pedido.</b> Lo que recibís entra al stock ahora y se puede vender. El pedido queda
                    abierto esperando el resto.
                  </p>
                </div>
              ) : (
                <div className="flex gap-2.5 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3">
                  <span aria-hidden="true">✓</span>
                  <p className="text-sm text-emerald-800">
                    Con esto llegó todo lo pedido. El pedido se cierra y pasa a Costeo.
                  </p>
                </div>
              )}

              {error && (
                <p className="text-sm text-red-600" role="alert">
                  {error}
                </p>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm font-medium text-neutral-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmar}
                  disabled={isPending || sinContar > 0 || !algoAhora}
                  className="flex-1 rounded-lg bg-accent hover:bg-accent-dark text-white py-2 text-sm font-medium disabled:opacity-50"
                >
                  {isPending
                    ? "Confirmando..."
                    : sinContar > 0
                      ? `Faltan contar ${sinContar}`
                      : quedaAbierto
                        ? "Confirmar lo que llegó"
                        : "Confirmar recepción"}
                </button>
              </div>
            </>
          ) : (
            <button
              onClick={onClose}
              className="w-full rounded-lg border border-neutral-300 py-2 text-sm font-medium text-neutral-700"
            >
              Cerrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
