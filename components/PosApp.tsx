"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Local, Marca, Producto, VarianteProducto, Stock } from "@/lib/supabase";
import { precioDe } from "@/lib/precios";
import {
  venderPos,
  estadoVentaPos,
  buscarClientePorDni,
  buscarProfesionalPorDniAction,
  buscarCodigoProfesionalAction,
  previsualizarDescuentoReferidoAction,
  infoCanjePuntosAction,
  permisoComprasCajaAction,
  estadoCobroPosnet,
  reenviarCobroPosnet,
  cancelarCobroPosnet,
} from "@/app/(app)/pos/actions";
import { cancelarPedido } from "@/app/(app)/cobros-efectivo/actions";
import { dispararAvisosDeVenta } from "@/lib/dispararAvisos";
import { sugerirVuelto, TOPE_VUELTO_GUARDADO } from "@/lib/saldoFavor";
import { REDONDEO_MAXIMO } from "@/lib/redondeo";
import { marcarPedidoEntregado } from "@/app/(app)/pedidos/actions";
import { entregarOnlineDesdeCaja } from "@/app/(app)/pedidos-online/actions";
import SumarClienteClub from "@/components/SumarClienteClub";
import { aplicarCombos, partirEnCombos, type Combo, type ModoPrecio } from "@/lib/combos";
import { porcentajePromo, promoSeActiva, type PromoMarca } from "@/lib/promoMarca";

type Item = {
  variante: VarianteProducto;
  producto: Producto;
  marca: Marca | undefined;
  precio: number;
  cantidadDisponible: number;
};

type ItemCarrito = Item & { cantidad: number };

function formatearMonto(valor: number) {
  return valor.toLocaleString("es-AR", { maximumFractionDigits: 0 });
}

function formatearPedido(numero: number) {
  return `VTA-${String(numero).padStart(4, "0")}`;
}

// TRANSFERENCIA: al alias de Mercado Pago, la confirma la cajera cuando ve la plata.
type MedioPago = "EFECTIVO" | "MERCADO_PAGO" | "POSNET" | "TRANSFERENCIA";

const POLL_MS = 3000;

// Posnet conectado (24/11): cada cuánto pregunta la caja mientras espera, y hasta cuándo
// (el cobro vence en el posnet a los 3 minutos; pasado eso deja de preguntar sola).
const POLL_POSNET_MS = 4000;
const ESPERA_MAX_POSNET_MS = 4 * 60 * 1000;
// En qué posnet cobra esta tablet: se recuerda en el aparato.
const CLAVE_POSNET = "wiigo-posnet";

type CobroPosnet = {
  idVenta: string;
  numero: number;
  total: number;
  posnet: number;
  // «error»: algo raro (por ej. el posnet cobró y no se pudo registrar): no se ofrece mandar de nuevo.
  fase: "esperando" | "rechazado" | "terminado" | "error";
  motivo?: string;
  desde: number;
};

/**
 * Un pedido que armó una profesional para su paciente (módulo Pedidos). Entra
 * a la caja con los productos, el DNI y el código ya puestos. Si no pasaron
 * 24 h desde que lo armó, se respeta el precio de ese momento (el más bajo de
 * los dos, por si bajó).
 */
export type PedidoParaCobrar = {
  idPedido: string;
  numero: number;
  profesional: string;
  paciente: string;
  // Lo armó la profesional para ella: paga con su saldo y su PIN.
  paraProfesional: boolean;
  dni: string;
  codigo: string | null;
  idLocal: string | null;
  preciosVigentes: boolean;
  items: { idVariante: string; cantidad: number; precioLista: number; precioEfectivo: number }[];
  /** Un pedido de la tienda online que se paga al retirar (Pedidos online → Entregar). */
  online?: { codigo: string };
};

// Al terminar de cobrar un pedido: el de una profesional o el de la tienda online queda entregado.
function cerrarPedido(pedido: PedidoParaCobrar, idVenta: string) {
  if (pedido.online) entregarOnlineDesdeCaja(pedido.idPedido, idVenta).catch(() => {});
  else marcarPedidoEntregado(pedido.idPedido, idVenta).catch(() => {});
}

/**
 * "¿Acepta que su profesional vea lo que compra?" El cajero se lo pregunta al
 * cliente y marca la respuesta. Lo que se compra en una dietética dice mucho
 * de la salud: sin este sí, la profesional no ve nada (ver
 * sql/profesionales-permiso-compras.sql).
 */
function PermisoCompras({ dni, profesional, acepta, onCambio }: { dni: string; profesional: string; acepta: boolean; onCambio: (acepta: boolean) => void }) {
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function cambiar(nuevo: boolean) {
    setError(null);
    setGuardando(true);
    permisoComprasCajaAction(dni, nuevo)
      .then((r) => (r.error ? setError(r.error) : onCambio(nuevo)))
      .finally(() => setGuardando(false));
  }
  return (
    <div className="text-xs bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2 mt-1.5">
      {acepta ? (
        <p className="text-neutral-700">
          ✓ Aceptó que {profesional} vea lo que compra en WiiGo.{" "}
          <button type="button" disabled={guardando} onClick={() => cambiar(false)} className="font-semibold text-red-600 underline disabled:opacity-50">
            Ya no quiere
          </button>
        </p>
      ) : (
        <>
          <p className="text-neutral-700 mb-1.5">
            Preguntale: <b>«¿Aceptás que {profesional} vea lo que comprás en WiiGo mientras te acompaña?»</b> Es opcional.
          </p>
          <button
            type="button"
            disabled={guardando}
            onClick={() => cambiar(true)}
            className="font-bold text-white bg-accent rounded-md px-2.5 py-1 disabled:opacity-50"
          >
            Sí, acepta
          </button>
        </>
      )}
      {error && <p className="text-red-600 mt-1">{error}</p>}
    </div>
  );
}

/** La fotito del producto, como en el tótem: así se ve qué es antes de agregarlo (Gonzalo, 2026-11-12). */
function FotoProducto({ src, nombre }: { src: string | null | undefined; nombre: string }) {
  return (
    <span className="w-11 h-11 shrink-0 rounded-lg border border-neutral-200 bg-white grid place-items-center overflow-hidden">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" className="w-full h-full object-contain" />
      ) : (
        <span className="text-sm font-bold text-neutral-300" aria-hidden="true">
          {nombre.charAt(0)}
        </span>
      )}
    </span>
  );
}

export default function PosApp({
  locales,
  productos,
  variantes,
  marcas,
  stock,
  ivaGeneralPorcentaje,
  pedido = null,
  aliasTransferencia = null,
  combos = [],
  promoMarca = null,
  posnets = [],
}: {
  /** Promo de una marca llevando otra cosa (lib/promoMarca.ts). */
  promoMarca?: PromoMarca | null;
  locales: Local[];
  productos: Producto[];
  variantes: VarianteProducto[];
  marcas: Marca[];
  stock: Stock[];
  ivaGeneralPorcentaje: number;
  pedido?: PedidoParaCobrar | null;
  /** El alias de Mercado Pago para que el cliente transfiera (Configuración). */
  aliasTransferencia?: string | null;
  /** Combos activos: si están sus productos en el carrito, el precio baja solo (lib/combos.ts). */
  combos?: Combo[];
  /** Los posnets de Nave conectados a la caja (Configuración). Sin ninguno, se marca a mano. */
  posnets?: { numero: number; prueba: boolean }[];
}) {
  const router = useRouter();
  const [pedidoActivo, setPedidoActivo] = useState<PedidoParaCobrar | null>(pedido);
  const [idLocal, setIdLocal] = useState(
    pedido?.idLocal && locales.some((l) => l.id_local === pedido.idLocal) ? pedido.idLocal : locales[0]?.id_local ?? ""
  );
  const [carrito, setCarrito] = useState<Record<string, number>>(() =>
    pedido ? Object.fromEntries(pedido.items.map((i) => [i.idVariante, i.cantidad])) : {}
  );
  const [busqueda, setBusqueda] = useState("");
  const [dni, setDni] = useState(pedido?.dni ?? "");
  const [codigoProfesional, setCodigoProfesional] = useState(pedido?.codigo ?? "");
  const [montoRecibido, setMontoRecibido] = useState("");
  const [redondear, setRedondear] = useState(false);
  // A nombre de quién va la factura. Arranca siempre en consumidor final, que
  // es lo que corresponde a la gran mayoría de las ventas: si el cliente no
  // pide nada, es un toque y sigue.
  const [tipoReceptor, setTipoReceptor] = useState<"CONSUMIDOR_FINAL" | "DNI" | "CUIT">("CONSUMIDOR_FINAL");
  const [docReceptor, setDocReceptor] = useState("");
  const [medioPago, setMedioPago] = useState<MedioPago>("EFECTIVO");
  // Con el posnet: débito o crédito (cada uno tiene su comisión) y el cupón, optativo.
  const [tarjetaPosnet, setTarjetaPosnet] = useState<"DEBITO" | "CREDITO" | null>(null);
  const [cuponPosnet, setCuponPosnet] = useState("");
  // Con el posnet conectado: a cuál se manda, si hoy se marca a mano (no anda) y el cobro en curso.
  const [posnetElegido, setPosnetElegido] = useState<number | null>(posnets[0]?.numero ?? null);
  const [posnetAMano, setPosnetAMano] = useState(false);
  const [cobroPosnet, setCobroPosnet] = useState<CobroPosnet | null>(null);
  const [ocupadoPosnet, setOcupadoPosnet] = useState(false);
  // Con transferencia: la cajera tilda que ya vio la plata en Mercado Pago.
  const [vioLaPlata, setVioLaPlata] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{
    numero: number;
    total: number;
    vuelto: number;
    /** El vuelto que quedó en la cuenta del cliente (28/11). */
    vueltoGuardado?: number;
    /** El vuelto que el cliente dejó, sin cuenta (28/11). */
    vueltoDejado?: number;
    /** El vuelto que el cajero dio de su plata (4/12). */
    vueltoEmpleado?: number;
    /** El saldo a favor que se usó para pagar. */
    saldoUsado?: number;
    puntosGenerados: number;
    aviso?: string;
    /** Lo que informó el posnet: «Visa débito ···0011 · cupón 11 · lote 168». */
    detallePago?: string | null;
  } | null>(null);
  // Saldo a favor (28/11): usar el vuelto guardado de otras compras, y qué hacer con el vuelto de esta.
  const [usarSaldo, setUsarSaldo] = useState(true);
  const [modoVuelto, setModoVuelto] = useState<"EFECTIVO" | "SUGERIDO" | "OTRO">("EFECTIVO");
  const [otroEfectivo, setOtroEfectivo] = useState("");
  // Lo que no se le da en mano: a su cuenta, o «lo deja» (turistas, sin DNI, 28/11).
  // «YO» (4/12): no hay cambio en la caja y el cajero se lo da de su plata (lib/vueltoEmpleado.ts).
  const [destinoResto, setDestinoResto] = useState<"CUENTA" | "DEJA" | "YO" | null>(null);
  const [pedidoMp, setPedidoMp] = useState<{ idVenta: string; numero: number; total: number; qrImagen?: string } | null>(null);
  const [cancelandoMp, setCancelandoMp] = useState(false);
  const [clienteEncontrado, setClienteEncontrado] = useState<Awaited<ReturnType<typeof buscarClientePorDni>>>(null);
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [sumandoCliente, setSumandoCliente] = useState(false);
  const [profesional, setProfesional] = useState<{
    idProfesional: string;
    nombre: string;
    tienePin: boolean;
    saldosPorMarca: { idMarca: string; nombreMarca: string; saldo: number; tipoRecompensa: string }[];
  } | null>(null);
  const [marcasCanje, setMarcasCanje] = useState<Set<string>>(new Set());
  const [pinCanje, setPinCanje] = useState("");
  const [codigoInfo, setCodigoInfo] = useState<{ nombre: string | null; error: string | null } | null>(null);
  const [buscandoCodigo, setBuscandoCodigo] = useState(false);
  const [descuentoReferidoPreview, setDescuentoReferidoPreview] = useState(0);
  const [infoPuntos, setInfoPuntos] = useState<{
    puntosDisponibles: number;
    valorPorPunto: number;
    topePorcentaje: number;
    maxDescuento: number;
    puntosNecesarios: number;
    soloPropios: boolean;
  } | null>(null);
  const [usarPuntosWiigo, setUsarPuntosWiigo] = useState(false);

  // Autocompletar nombre al escribir el DNI, con una pequeña pausa para
  // no consultar en cada tecla. El mismo DNI también identifica si es un
  // profesional que puede pagar con el saldo que acumuló.
  useEffect(() => {
    const dniLimpio = dni.trim();
    if (dniLimpio.length < 6) {
      setClienteEncontrado(null);
      setSumandoCliente(false);
      setProfesional(null);
      setMarcasCanje(new Set());
      return;
    }
    setBuscandoCliente(true);
    const timeout = setTimeout(() => {
      Promise.all([buscarClientePorDni(dniLimpio), buscarProfesionalPorDniAction(dniLimpio)])
        .then(([c, p]) => {
          setClienteEncontrado(c);
          setProfesional(p);
          // Su propio pedido, para pagar con su saldo: ya se marcan sus
          // marcas con saldo y solo falta que ponga el PIN.
          if (pedidoActivo?.paraProfesional && p) setMarcasCanje(new Set(p.saldosPorMarca.map((s) => s.idMarca)));
          // Es paciente de una profesional: se le pone su código solo, así
          // suma para ella aunque no lo diga (y tiene su beneficio si es la
          // primera vez). Si el cajero ya escribió otro código, se respeta.
          if (c?.profesional?.codigo && !pedidoActivo?.paraProfesional) {
            const suyo = c.profesional.codigo;
            setCodigoProfesional((actual) => (actual.trim() ? actual : suyo));
          }
        })
        .finally(() => setBuscandoCliente(false));
    }, 400);
    return () => clearTimeout(timeout);
  }, [dni, pedidoActivo]);

  // Misma idea que el DNI: confirmar en vivo si el código de profesional
  // existe, para no depender de apretar Cobrar para enterarse.
  useEffect(() => {
    const codigoLimpio = codigoProfesional.trim();
    if (!codigoLimpio) {
      setCodigoInfo(null);
      return;
    }
    setBuscandoCodigo(true);
    const timeout = setTimeout(() => {
      buscarCodigoProfesionalAction(codigoLimpio)
        .then(setCodigoInfo)
        .finally(() => setBuscandoCodigo(false));
    }, 400);
    return () => clearTimeout(timeout);
  }, [codigoProfesional]);

  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id_producto, p])), [productos]);
  const marcaPorId = useMemo(() => new Map(marcas.map((m) => [m.id_marca, m])), [marcas]);
  const stockPorClave = useMemo(() => {
    const map = new Map<string, number>();
    stock.forEach((s) => map.set(`${s.id_variante}_${s.id_local}`, s.cantidad));
    return map;
  }, [stock]);

  // El precio del pedido, si todavía vale (24 h): se cobra el más bajo entre
  // ese y el de hoy. Pasadas las 24 h, el del día.
  const preciosPedido = useMemo(
    () => new Map((pedidoActivo?.preciosVigentes ? pedidoActivo.items : []).map((i) => [i.idVariante, i])),
    [pedidoActivo]
  );
  // Promo de marca llevando otra cosa (lib/promoMarca.ts, 16/12): se mira el carrito con precios de lista.
  // Con un pedido no: sus precios ya vienen del pedido.
  const promoActiva = useMemo(() => {
    if (!promoMarca || pedidoActivo) return false;
    const varPorId = new Map(variantes.map((v) => [v.id_variante, v]));
    return promoSeActiva(
      promoMarca,
      Object.entries(carrito).map(([id, cant]) => {
        const v = varPorId.get(id);
        const p = v ? productoPorId.get(v.id_producto) : undefined;
        return { idMarca: p?.id_marca ?? null, importe: p && v ? precioDe(p, v, "OTRO") * cant : 0 };
      })
    );
  }, [promoMarca, pedidoActivo, carrito, variantes, productoPorId]);
  const precioCon = useCallback(
    (producto: Producto, variante: VarianteProducto, medio: "EFECTIVO" | "OTRO") => {
      const hoy = precioDe(producto, variante, medio, porcentajePromo(promoMarca, promoActiva, producto.id_marca));
      const delPedido = preciosPedido.get(variante.id_variante);
      if (!delPedido) return hoy;
      return Math.min(hoy, medio === "EFECTIVO" ? delPedido.precioEfectivo : delPedido.precioLista);
    },
    [preciosPedido, promoMarca, promoActiva]
  );

  const items = useMemo<Item[]>(() => {
    return variantes
      .map((variante) => {
        const producto = productoPorId.get(variante.id_producto);
        if (!producto) return null;
        // Sin stock también entra a la lista. Antes se escondía, y entonces
        // un producto que estaba en la góndola pero con el número en cero no
        // se podía vender de ninguna forma — el sistema le ganaba a la
        // realidad. Ahora se muestra marcado, se vende igual y la venta
        // queda a revisar (ver lib/stockVenta.ts).
        const cantidadDisponible = stockPorClave.get(`${variante.id_variante}_${idLocal}`) ?? 0;
        return {
          variante,
          producto,
          marca: marcaPorId.get(producto.id_marca),
          // Depende del medio de pago: en efectivo puede haber otro precio.
          // Por eso `medioPago` está en las dependencias — al cambiarlo se
          // recalcula el carrito entero, que es justo lo que tiene que pasar.
          precio: precioCon(producto, variante, medioPago === "EFECTIVO" ? "EFECTIVO" : "OTRO"),
          cantidadDisponible,
        };
      })
      .filter((i): i is Item => i !== null)
      .sort((a, b) => a.producto.nombre.localeCompare(b.producto.nombre));
  }, [variantes, productoPorId, marcaPorId, stockPorClave, idLocal, medioPago, precioCon]);

  const itemPorVariante = useMemo(() => new Map(items.map((i) => [i.variante.id_variante, i])), [items]);

  const resultadosBusqueda = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return [];
    return items.filter((i) => i.producto.nombre.toLowerCase().includes(q)).slice(0, 15);
  }, [items, busqueda]);

  const itemsCarrito = useMemo<ItemCarrito[]>(() => {
    return Object.entries(carrito)
      .map(([idVariante, cantidad]) => {
        const item = itemPorVariante.get(idVariante);
        return item ? { ...item, cantidad } : null;
      })
      .filter((i): i is ItemCarrito => i !== null);
  }, [carrito, itemPorVariante]);

  // Combos (lib/combos.ts): la misma cuenta que hace venderPos al cobrar. Con un
  // pedido (online o de profesional) no: sus precios ya vienen del pedido.
  const combosVigentes = useMemo(() => (pedidoActivo ? [] : combos), [pedidoActivo, combos]);
  const combosCon = useCallback(
    (modo: ModoPrecio) =>
      aplicarCombos(
        itemsCarrito.map((i) => ({
          clave: i.variante.id_variante,
          idProducto: i.producto.id_producto,
          cantidad: i.cantidad,
          precio: precioCon(i.producto, i.variante, modo === "EFECTIVO" ? "EFECTIVO" : "OTRO"),
        })),
        combosVigentes,
        modo
      ),
    [itemsCarrito, combosVigentes, precioCon]
  );
  const combosAhora = useMemo(() => combosCon(medioPago === "EFECTIVO" ? "EFECTIVO" : "LISTA"), [combosCon, medioPago]);
  // Cada renglón partido en lo suelto y lo que entró en un combo, con lo que se cobra de cada parte.
  const lineasCobro = useMemo(
    () => partirEnCombos(itemsCarrito.map((i) => ({ ...i, precioUnitario: i.precio })), (i) => i.variante.id_variante, combosAhora.porciones),
    [itemsCarrito, combosAhora]
  );

  const subtotalBruto = itemsCarrito.reduce((acc, i) => acc + i.precio * i.cantidad, 0);
  const subtotal = subtotalBruto - combosAhora.descuento;

  // Renglones que piden más de lo que el sistema dice que hay. No frenan la
  // venta: avisan, y la venta sale marcada para que alguien revise el stock.
  const lineasSinStock = itemsCarrito.filter((i) => i.cantidad > i.cantidadDisponible);

  // Los dos totales, para poder mostrarlos en los botones de medio de pago.
  // Se recalculan desde el producto y no desde `i.precio`, que ya viene con
  // el medio elegido aplicado.
  const totalEfectivo =
    itemsCarrito.reduce((acc, i) => acc + precioCon(i.producto, i.variante, "EFECTIVO") * i.cantidad, 0) - combosCon("EFECTIVO").descuento;
  const totalLista = itemsCarrito.reduce((acc, i) => acc + precioCon(i.producto, i.variante, "OTRO") * i.cantidad, 0) - combosCon("LISTA").descuento;
  const hayDiferenciaDePrecio = totalEfectivo !== totalLista;

  // Marcas presentes en el carrito con el saldo del profesional para cada
  // una — si el saldo no cubre todo el importe de esa marca, se aplica como
  // descuento parcial (lo que haya disponible) y el resto se paga normal.
  const marcasEnCarrito = useMemo(() => {
    const subtotalPorMarca = new Map<string, number>();
    for (const i of lineasCobro) {
      if (!i.producto.id_marca) continue;
      subtotalPorMarca.set(i.producto.id_marca, (subtotalPorMarca.get(i.producto.id_marca) ?? 0) + i.subtotal);
    }
    if (!profesional) return [];
    return profesional.saldosPorMarca
      .filter((s) => subtotalPorMarca.has(s.idMarca))
      .map((s) => ({ ...s, subtotalCarrito: subtotalPorMarca.get(s.idMarca) ?? 0 }));
  }, [lineasCobro, profesional]);

  const descuentoCanje = marcasEnCarrito
    .filter((m) => marcasCanje.has(m.idMarca))
    .reduce((acc, m) => acc + Math.min(m.subtotalCarrito, m.saldo), 0);

  // El precio de cada producto ya incluye el IVA — esto solo lo desglosa
  // para que se vea, no cambia nada de lo que paga el cliente.
  const subtotalSinIva = ivaGeneralPorcentaje > 0 ? subtotalBruto / (1 + ivaGeneralPorcentaje / 100) : subtotalBruto;
  const montoIva = subtotalBruto - subtotalSinIva;

  // Vista previa en vivo del descuento que el código de profesional le da al
  // CLIENTE (si la marca eligió "Descuento en el momento") — antes no se
  // consultaba nunca acá, así que el total en pantalla no bajaba aunque
  // venderPos ya lo calculara bien al cobrar.
  useEffect(() => {
    const codigoLimpio = codigoProfesional.trim();
    // Lo que está en un combo no suma para la profesional (lib/combos.ts).
    const sueltas = lineasCobro.filter((i) => !i.idCombo);
    if (!codigoLimpio || sueltas.length === 0) {
      setDescuentoReferidoPreview(0);
      return;
    }
    const timeout = setTimeout(() => {
      previsualizarDescuentoReferidoAction(
        codigoLimpio,
        sueltas.map((i) => ({ idMarca: i.producto.id_marca, cantidad: i.cantidad, precioUnitario: i.precioUnitario })),
        dni
      ).then(setDescuentoReferidoPreview);
    }, 400);
    return () => clearTimeout(timeout);
  }, [codigoProfesional, lineasCobro, dni]);

  // Mismo orden que venderPos: primero el descuento de referido, después el
  // canje con saldo propio del profesional, y recién sobre lo que queda se
  // calculan los puntos WiiGo del cliente.
  const totalConCanje = Math.max(subtotal - descuentoReferidoPreview - descuentoCanje, 0);
  const descuentoPuntosPreview = usarPuntosWiigo && infoPuntos ? infoPuntos.maxDescuento : 0;
  const totalAntesDeSaldo = Math.max(totalConCanje - descuentoPuntosPreview, 0);
  // Su saldo a favor (el vuelto guardado de otras compras) cubre lo que queda, sin tope.
  const saldoDisponible = clienteEncontrado?.saldoFavor ?? 0;
  const saldoPreview = usarSaldo ? Math.min(saldoDisponible, totalAntesDeSaldo) : 0;
  const totalFinal = Math.max(totalAntesDeSaldo - saldoPreview, 0);
  const montoNum = Number(montoRecibido.replace(/[^\d.-]/g, "")) || 0;
  const vueltoPrevio = montoNum - totalFinal;
  // Redondeo (Gonzalo, 17/12): le entregaron un poco menos (hasta $50) → lo pone WiiGo.
  const faltaParaTotal = Math.round(totalFinal - montoNum);
  const puedeRedondear = medioPago === "EFECTIVO" && montoNum > 0 && faltaParaTotal > 0 && faltaParaTotal <= REDONDEO_MAXIMO;
  const redondeo = puedeRedondear && redondear ? faltaParaTotal : 0;
  // Sin cambio: cuánto del vuelto va a su cuenta. Nunca solo: lo elige el cajero con el «sí» del cliente.
  const sugerenciaVuelto = sugerirVuelto(vueltoPrevio);
  const otroEfectivoNum = Math.round(Number(otroEfectivo.replace(/[^\d]/g, "")) || 0);
  // Lo que no se le da en mano: a su cuenta (con DNI) o «lo deja» (sin DNI, 28/11).
  const restoVuelto =
    medioPago !== "EFECTIVO" || vueltoPrevio <= 0
      ? 0
      : modoVuelto === "SUGERIDO"
        ? sugerenciaVuelto.guardar
        : modoVuelto === "OTRO"
          ? Math.max(0, Math.round(vueltoPrevio) - otroEfectivoNum)
          : 0;
  const destinoVuelto = destinoResto === "CUENTA" && !clienteEncontrado ? null : (destinoResto ?? (clienteEncontrado ? "CUENTA" : null));
  const vueltoAGuardar = destinoVuelto === "CUENTA" ? restoVuelto : 0;
  const vueltoDejado = destinoVuelto === "DEJA" ? restoVuelto : 0;
  const vueltoDeMiPlata = destinoVuelto === "YO" ? restoVuelto : 0;
  const vueltoGuardadoInvalido =
    modoVuelto === "OTRO" && otroEfectivoNum > Math.round(vueltoPrevio)
      ? "Le estás dando más que el vuelto."
      : restoVuelto > 0 && !destinoVuelto
        ? clienteEncontrado
          ? `Elegí qué pasa con los $${formatearMonto(restoVuelto)}: a su cuenta, los deja o se los das vos.`
          : `Sin DNI no puede ir a su cuenta: cargá su DNI arriba, o tocá «Los deja» o «Se los doy yo».`
        : vueltoAGuardar > TOPE_VUELTO_GUARDADO
          ? `A su cuenta van hasta $${formatearMonto(TOPE_VUELTO_GUARDADO)}: dale más en efectivo.`
          : null;

  // Cuánto puede cubrir el cliente con sus puntos WiiGo sobre lo que queda
  // por pagar después del descuento de referido/canje de profesional — solo
  // vista previa, el server vuelve a calcular todo antes de cobrar.
  useEffect(() => {
    const dniLimpio = dni.trim();
    if (dniLimpio.length < 6 || totalConCanje <= 0) {
      setInfoPuntos(null);
      return;
    }
    const timeout = setTimeout(() => {
      infoCanjePuntosAction(
        dniLimpio,
        totalConCanje,
        lineasCobro.map((i) => ({ idMarca: i.producto.id_marca, importe: i.subtotal }))
      ).then(setInfoPuntos);
    }, 400);
    return () => clearTimeout(timeout);
  }, [dni, totalConCanje, lineasCobro]);

  // Sin tope por stock, a propósito: si el producto está en la mano del
  // cliente, existe. El tope lo pone la realidad; el sistema avisa y marca.
  function agregar(idVariante: string) {
    const item = itemPorVariante.get(idVariante);
    if (!item) return;
    setCarrito((prev) => ({ ...prev, [idVariante]: (prev[idVariante] ?? 0) + 1 }));
  }

  function cambiarCantidad(idVariante: string, delta: number) {
    setCarrito((prev) => {
      const actual = prev[idVariante] ?? 0;
      const nueva = actual + delta;
      if (nueva <= 0) {
        const { [idVariante]: _omit, ...resto } = prev;
        return resto;
      }
      return { ...prev, [idVariante]: nueva };
    });
  }

  function nuevaVenta() {
    // Si venía de un pedido, la próxima venta ya no es de ese pedido.
    if (pedidoActivo) {
      setPedidoActivo(null);
      router.replace("/pos");
    }
    setCarrito({});
    setBusqueda("");
    setDni("");
    setCodigoProfesional("");
    setMontoRecibido("");
    setRedondear(false);
    setMedioPago("EFECTIVO");
    setTarjetaPosnet(null);
    setCuponPosnet("");
    setPosnetAMano(false);
    setCobroPosnet(null);
    setVioLaPlata(false);
    setTipoReceptor("CONSUMIDOR_FINAL");
    setDocReceptor("");
    setResultado(null);
    setPedidoMp(null);
    setError(null);
    setClienteEncontrado(null);
    setProfesional(null);
    setMarcasCanje(new Set());
    setPinCanje("");
    setInfoPuntos(null);
    setUsarPuntosWiigo(false);
    setUsarSaldo(true);
    setModoVuelto("EFECTIVO");
    setOtroEfectivo("");
    setDestinoResto(null);
  }

  const esMercadoPago = medioPago === "MERCADO_PAGO";
  const esPosnet = medioPago === "POSNET";
  const esTransferencia = medioPago === "TRANSFERENCIA";
  // El monto va solo al posnet (Nave lo dice todo). «Lo marco a mano» vuelve a la forma de antes.
  const posnetConectado = esPosnet && posnets.length > 0 && !posnetAMano;

  // La tablet recuerda en qué posnet cobra: se lee al tocar «Tarjeta (posnet)».
  function usarPosnet() {
    setMedioPago("POSNET");
    try {
      const guardado = Number(localStorage.getItem(CLAVE_POSNET));
      if (posnets.some((p) => p.numero === guardado)) setPosnetElegido(guardado);
    } catch {
      /* sin memoria del aparato: queda el primero */
    }
  }
  function elegirPosnet(numero: number) {
    setPosnetElegido(numero);
    try {
      localStorage.setItem(CLAVE_POSNET, String(numero));
    } catch {
      /* no pasa nada */
    }
  }

  function toggleMarcaCanje(idMarca: string) {
    setMarcasCanje((prev) => {
      const next = new Set(prev);
      if (next.has(idMarca)) next.delete(idMarca);
      else next.add(idMarca);
      return next;
    });
  }

  function handleCobrar() {
    setError(null);
    setEnviando(true);
    venderPos(
      idLocal,
      itemsCarrito.map((i) => ({
        idVariante: i.variante.id_variante,
        idMarca: i.producto.id_marca,
        cantidad: i.cantidad,
        precioUnitario: i.precio,
      })),
      dni,
      codigoProfesional,
      montoNum,
      medioPago,
      profesional && marcasCanje.size > 0
        ? { idProfesional: profesional.idProfesional, pin: pinCanje, marcas: [...marcasCanje] }
        : undefined,
      usarPuntosWiigo,
      { tipo: tipoReceptor, numero: docReceptor },
      posnetConectado && posnetElegido
        ? { conectado: posnetElegido }
        : esPosnet && tarjetaPosnet
          ? { tarjeta: tarjetaPosnet, cupon: cuponPosnet }
          : undefined,
      // Con un pedido no se vuelven a aplicar los combos: sus precios ya vienen del pedido.
      Boolean(pedidoActivo),
      { usar: usarSaldo && saldoDisponible > 0, guardarVuelto: vueltoAGuardar, dejaVuelto: vueltoDejado, vueltoEmpleado: vueltoDeMiPlata, redondeo },
      // Pedido de la tienda online: el Dueño lo puede cobrar sin la caja del local abierta (17/12).
      Boolean(pedidoActivo?.online)
    )
      .then((r) => {
        if (r.error) setError(r.error);
        else if (r.venta) {
          setResultado(r.venta);
          // Los avisos a las marcas van en su propio pedido y no se esperan:
          // el cajero ve el vuelto ya mismo. Ver lib/dispararAvisos.ts.
          dispararAvisosDeVenta(r.venta.idVenta);
          // Si era un pedido (de una profesional o de la tienda online), queda entregado.
          if (pedidoActivo) cerrarPedido(pedidoActivo, r.venta.idVenta);
        } else if (r.pedido?.posnet) {
          const { idVenta, numero, total, posnet } = r.pedido;
          setCobroPosnet({ idVenta, numero, total, posnet, fase: "esperando", desde: Date.now() });
        } else if (r.pedido) setPedidoMp(r.pedido);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo registrar la venta"))
      .finally(() => setEnviando(false));
  }

  // Mientras espera que el cliente escanee y pague el QR, se fija solo cada
  // pocos segundos si ya cambió de estado — igual que el totem — para pasar
  // sola a la pantalla de éxito sin que el empleado tenga que preguntar.
  useEffect(() => {
    if (!pedidoMp) return;
    const intervalo = setInterval(() => {
      estadoVentaPos(pedidoMp.idVenta)
        .then((r) => {
          if (r.estado === "PAGADA") {
            setResultado({
              numero: r.numero,
              total: r.total,
              vuelto: 0,
              puntosGenerados: 0,
              aviso: r.aRevisar ? `Ojo: ${r.aRevisar}` : undefined,
            });
            // Acá NO se disparan los avisos: esta venta la acreditó el webhook
            // de Mercado Pago, y los manda él. Si los mandaran los dos, con
            // mala suerte de tiempos la marca recibiría el mail dos veces.
            if (pedidoActivo) cerrarPedido(pedidoActivo, pedidoMp.idVenta);
            setPedidoMp(null);
          } else if (r.estado === "CANCELADA") {
            setError("Este pedido se canceló.");
            setPedidoMp(null);
          }
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(intervalo);
  }, [pedidoMp, pedidoActivo]);

  function handleCancelarMp() {
    if (!pedidoMp) return;
    setCancelandoMp(true);
    cancelarPedido(pedidoMp.idVenta, "Cancelado por el personal desde Vender (POS)")
      .then((r) => {
        if (r.error) setError(r.error);
        // Ya pagó y se está aprobando: se registra sola, así que la caja queda libre para
        // el que sigue. Si es un pedido de la web o de una nutri se espera, para cerrarlo.
        if (!r.error || (r.pagoEnCurso && !pedidoActivo)) setPedidoMp(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cancelar el pedido"))
      .finally(() => setCancelandoMp(false));
  }

  // ===== Posnet conectado: esperando que el cliente pague en el aparato =====
  const posnetPagado = useCallback(
    (c: CobroPosnet, detalle: string | null, confirmadoAhora: boolean) => {
      setResultado({ numero: c.numero, total: c.total, vuelto: 0, puntosGenerados: 0, detallePago: detalle });
      // Si la cerró el aviso de Nave, los avisos a las marcas ya salieron de ahí.
      if (confirmadoAhora) dispararAvisosDeVenta(c.idVenta);
      if (pedidoActivo) cerrarPedido(pedidoActivo, c.idVenta);
      setCobroPosnet(null);
    },
    [pedidoActivo]
  );

  const esperandoPosnet = cobroPosnet?.fase === "esperando" ? cobroPosnet : null;
  useEffect(() => {
    if (!esperandoPosnet) return;
    const c = esperandoPosnet;
    let vivo = true;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const otraVez = () => {
      if (vivo) reloj = setTimeout(preguntar, POLL_POSNET_MS);
    };
    function preguntar() {
      estadoCobroPosnet(c.idVenta)
        .then((r) => {
          if (!vivo) return;
          if (r.estado === "PAGADO") return posnetPagado(c, r.detalle, r.confirmadoAhora);
          if (r.estado === "RECHAZADO") return setCobroPosnet({ ...c, fase: "rechazado", motivo: r.motivo });
          if (r.estado === "TERMINADO") return setCobroPosnet({ ...c, fase: "terminado", motivo: r.motivo });
          if (r.estado === "ERROR") return setCobroPosnet({ ...c, fase: "error", motivo: r.motivo });
          if (r.estado === "CANCELADO") {
            setCobroPosnet(null);
            setError("Este cobro se canceló.");
            return;
          }
          if (Date.now() - c.desde > ESPERA_MAX_POSNET_MS) return setCobroPosnet({ ...c, fase: "terminado", motivo: "Pasó el tiempo y el posnet no cobró." });
          otraVez();
        })
        .catch(otraVez);
    }
    otraVez();
    return () => {
      vivo = false;
      clearTimeout(reloj);
    };
  }, [esperandoPosnet, posnetPagado]);

  function mandarDeNuevoPosnet() {
    if (!cobroPosnet) return;
    const c = cobroPosnet;
    setOcupadoPosnet(true);
    setError(null);
    reenviarCobroPosnet(c.idVenta, c.posnet)
      .then((r) => {
        if (r.pagado) posnetPagado(c, r.pagado.detalle, r.pagado.confirmadoAhora);
        else if (r.error) setCobroPosnet({ ...c, fase: "terminado", motivo: r.error });
        else setCobroPosnet({ ...c, fase: "esperando", motivo: undefined, desde: Date.now() });
      })
      .catch(() => setCobroPosnet({ ...c, fase: "terminado", motivo: "No se pudo mandar el cobro al posnet. Probá de nuevo." }))
      .finally(() => setOcupadoPosnet(false));
  }

  // Cancelar el cobro o cambiar de medio: sale del posnet y vuelve al carrito, que sigue armado.
  function salirDelPosnet() {
    if (!cobroPosnet) return;
    const c = cobroPosnet;
    setOcupadoPosnet(true);
    setError(null);
    cancelarCobroPosnet(c.idVenta)
      .then((r) => {
        if (r.estado === "PAGADO") posnetPagado(c, r.detalle, r.confirmadoAhora);
        else if (r.estado === "ERROR") setCobroPosnet({ ...c, fase: "error", motivo: r.motivo });
        else setCobroPosnet(null);
      })
      .catch(() => setError("No se pudo cancelar el cobro. Probá de nuevo."))
      .finally(() => setOcupadoPosnet(false));
  }

  if (cobroPosnet) {
    const c = cobroPosnet;
    const botonSec = "border-2 border-neutral-200 bg-white text-neutral-800 font-bold rounded-xl py-3 px-3 disabled:opacity-50";
    return (
      <div className="max-w-md mx-auto text-center py-14 px-6">
        {c.fase === "esperando" ? (
          <>
            <div className="relative w-20 h-20 mx-auto mb-4 rounded-full bg-orange-50 border-[3px] border-orange-200 grid place-items-center text-3xl">
              <span aria-hidden="true">💳</span>
              <span className="absolute -inset-1.5 rounded-full border-[3px] border-transparent border-t-orange-500 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-extrabold text-neutral-900 mb-1">Esperando el pago</h1>
            <p className="text-3xl font-extrabold text-neutral-900 tabular-nums mb-2">${formatearMonto(c.total)}</p>
            <p className="text-sm text-neutral-600">
              Ya aparece en el <b>posnet {c.posnet}</b>.
            </p>
            <p className="text-sm text-neutral-500 mb-6">El cliente apoya, inserta la tarjeta o escanea el QR del posnet.</p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={salirDelPosnet} disabled={ocupadoPosnet} className={botonSec}>
                Cancelar cobro
              </button>
              <button onClick={mandarDeNuevoPosnet} disabled={ocupadoPosnet} className={botonSec}>
                Mandar de nuevo
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-red-50 text-red-600 grid place-items-center text-4xl" aria-hidden="true">
              {c.fase === "error" ? "!" : "✕"}
            </div>
            <h1 className="text-xl font-extrabold text-neutral-900 mb-1">
              {c.fase === "rechazado" ? "El pago fue rechazado" : c.fase === "error" ? "Hay que revisar este cobro" : "El posnet no cobró"}
            </h1>
            <p className="text-sm font-bold text-neutral-800 mb-1">{c.motivo}</p>
            {c.fase === "error" ? (
              <p className="text-sm text-neutral-500 mb-6">No vuelvas a cobrar: fijate en el posnet si salió aprobado y avisale al encargado. Venta #{formatearPedido(c.numero)}.</p>
            ) : (
              <p className="text-sm text-neutral-500 mb-6">No se cobró nada.</p>
            )}
            {c.fase === "error" ? (
              <button onClick={() => setCobroPosnet({ ...c, fase: "esperando", desde: Date.now() })} className={`${botonSec} w-full`}>
                Volver a fijarme
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button onClick={mandarDeNuevoPosnet} disabled={ocupadoPosnet} className={botonSec}>
                  {c.fase === "rechazado" ? "Probar otra tarjeta" : "Mandar de nuevo"}
                </button>
                <button onClick={salirDelPosnet} disabled={ocupadoPosnet} className={botonSec}>
                  Cambiar medio de pago
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="text-sm text-red-600 mt-3" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (pedidoMp) {
    return (
      <div className="max-w-md mx-auto text-center py-16 px-6">
        <div className="inline-flex items-center gap-1.5 bg-[#eef9f1] text-[#00a650] font-bold text-xs px-3.5 py-1.5 rounded-full mb-4">
          📱 Mercado Pago
        </div>
        <p className="text-sm text-neutral-500 mb-3.5">Pedile al cliente que escanee este código con la app de Mercado Pago</p>
        <div className="w-48 h-48 bg-white rounded-2xl border border-neutral-200 shadow-sm flex items-center justify-center mb-3.5 overflow-hidden mx-auto">
          {pedidoMp.qrImagen ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pedidoMp.qrImagen} alt="Código QR de Mercado Pago" className="w-full h-full object-contain" />
          ) : (
            <span className="text-neutral-300 text-xs px-2 text-center">No se pudo generar el QR</span>
          )}
        </div>
        <p className="text-2xl font-extrabold text-neutral-900 mb-1">${formatearMonto(pedidoMp.total)}</p>
        <p className="text-xs text-neutral-400 mb-4">Pedido #{formatearPedido(pedidoMp.numero)}</p>
        <div className="flex items-center justify-center gap-2 text-xs text-neutral-400 mb-6">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse motion-reduce:animate-none" />
          Esperando el pago...
        </div>
        {error && (
          <p className="text-sm text-red-600 mb-3" role="alert">
            {error}
          </p>
        )}
        <button
          onClick={handleCancelarMp}
          disabled={cancelandoMp}
          className="text-sm font-semibold text-neutral-500 border border-neutral-300 rounded-xl px-5 py-2.5 disabled:opacity-50"
        >
          {cancelandoMp ? "Cancelando..." : "Cancelar pedido"}
        </button>
      </div>
    );
  }

  if (resultado) {
    return (
      <div className="max-w-md mx-auto text-center py-16">
        <div className="text-4xl mb-3">✅</div>
        <h1 className="text-xl font-bold text-neutral-900 mb-1">Venta registrada</h1>
        <p className="text-sm text-neutral-500 mb-1">Pedido #{formatearPedido(resultado.numero)}</p>
        <p className="text-2xl font-extrabold text-neutral-900 mb-1">${formatearMonto(resultado.total)}</p>
        <div className="mb-6">
          {resultado.detallePago && (
            <p className="text-sm text-neutral-700 bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2 my-2">💳 {resultado.detallePago}</p>
          )}
          {(resultado.vueltoGuardado ?? 0) > 0 ? (
            <>
              <p className="text-2xl text-emerald-700 font-black mt-2">
                {resultado.vuelto > 0 ? `Dale $${formatearMonto(resultado.vuelto)}` : "No le des vuelto"}
              </p>
              <p className="text-sm font-bold text-[#3f4d33] bg-[#eef0e8] border border-[#b6bca2] rounded-lg px-3 py-2 mt-2">
                💰 {resultado.vuelto > 0 ? "Y " : ""}${formatearMonto(resultado.vueltoGuardado ?? 0)} quedan a favor de{" "}
                {clienteEncontrado?.nombre ?? "su cuenta"}
                <span className="block text-xs font-semibold text-neutral-600">Ya están en su cuenta: se le descuentan en la próxima compra.</span>
              </p>
            </>
          ) : (resultado.vueltoDejado ?? 0) > 0 ? (
            <>
              <p className="text-2xl text-emerald-700 font-black mt-2">
                {resultado.vuelto > 0 ? `Dale $${formatearMonto(resultado.vuelto)}` : "No le des vuelto"}
              </p>
              <p className="text-sm font-semibold text-neutral-600 mt-1">Los ${formatearMonto(resultado.vueltoDejado ?? 0)} los dejó: quedan en la caja.</p>
            </>
          ) : (resultado.vueltoEmpleado ?? 0) > 0 ? (
            <>
              <p className="text-2xl text-emerald-700 font-black mt-2">
                {resultado.vuelto > 0 ? `Dale $${formatearMonto(resultado.vuelto)} de la caja` : "No le des vuelto de la caja"}
              </p>
              <p className="text-sm font-bold text-[#3f4d33] bg-[#eef0e8] border border-[#b6bca2] rounded-lg px-3 py-2 mt-2">
                🙋 {resultado.vuelto > 0 ? "Y " : ""}${formatearMonto(resultado.vueltoEmpleado ?? 0)} se los das vos, de tu plata.
                <span className="block text-xs font-semibold text-neutral-600">Quedaron anotados a tu nombre y te los devuelven. El cierre de caja ya lo sabe.</span>
              </p>
            </>
          ) : (
            resultado.vuelto > 0 && <p className="text-sm text-emerald-600 font-semibold">Vuelto: ${formatearMonto(resultado.vuelto)}</p>
          )}
          {(resultado.saldoUsado ?? 0) > 0 && (
            <p className="text-sm text-emerald-700 font-semibold mt-1">Usó ${formatearMonto(resultado.saldoUsado ?? 0)} de su saldo a favor</p>
          )}
          {resultado.puntosGenerados > 0 && (
            <p className="text-sm text-accent font-semibold">⭐ +{resultado.puntosGenerados} WiiGo Points</p>
          )}
          {resultado.aviso && (
            <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3 text-left">
              {resultado.aviso}
            </p>
          )}
        </div>
        <button
          onClick={nuevaVenta}
          className="bg-accent hover:bg-accent-dark text-white font-bold px-6 py-3 rounded-xl"
        >
          Nueva venta
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto">
      {pedidoActivo && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {pedidoActivo.online ? (
            <>
              <p className="font-bold">
                Pedido online {pedidoActivo.online.codigo} de {pedidoActivo.paciente}
              </p>
              <p className="text-emerald-800">
                Ya están los productos que se encontraron y su DNI. Se respeta el precio del pedido: en efectivo el de efectivo, con QR o tarjeta el de góndola.
              </p>
            </>
          ) : pedidoActivo.paraProfesional ? (
            <>
              <p className="font-bold">
                Pedido N.º {pedidoActivo.numero} de {pedidoActivo.profesional} para ella: paga con su saldo
              </p>
              <p className="text-emerald-800">
                Ya están los productos y su DNI, y su saldo queda marcado abajo: que ponga su PIN y pague lo que falte.{" "}
                {pedidoActivo.preciosVigentes ? "Se respeta el precio del pedido (no pasaron 24 h)." : "Pasaron más de 24 h: va el precio del día."}
              </p>
            </>
          ) : (
            <>
              <p className="font-bold">
                Pedido N.º {pedidoActivo.numero} de {pedidoActivo.profesional} para {pedidoActivo.paciente}
              </p>
              <p className="text-emerald-800">
                Ya están los productos, el DNI y el código.{" "}
                {pedidoActivo.preciosVigentes ? "Se respeta el precio del pedido (no pasaron 24 h)." : "Pasaron más de 24 h: va el precio del día."}
              </p>
            </>
          )}
          <button type="button" onClick={nuevaVenta} className="mt-1 text-xs font-semibold underline">
            No es este pedido: empezar una venta común
          </button>
        </div>
      )}
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-semibold text-neutral-900">Vender</h1>
        <select
          value={idLocal}
          onChange={(e) => {
            setIdLocal(e.target.value);
            setCarrito({});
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

      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar producto por nombre..."
        className="w-full rounded-xl border border-neutral-300 px-4 py-3 text-sm mb-2"
      />

      {resultadosBusqueda.length > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl mb-4 divide-y divide-neutral-100 overflow-hidden">
          {resultadosBusqueda.map((i) => (
            <button
              key={i.variante.id_variante}
              onClick={() => {
                agregar(i.variante.id_variante);
                setBusqueda("");
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50"
            >
              <FotoProducto src={i.producto.imagen} nombre={i.producto.nombre} />
              <div className="min-w-0 flex-1">
                {/* El nombre entero, en dos renglones si hace falta: cortado no se veía la marca ni el tamaño (Gonzalo, 2026-11-12). */}
                <p className="text-sm font-semibold text-neutral-900 break-words">{i.producto.nombre}</p>
                {i.variante.nombre !== "Único" && <p className="text-xs text-neutral-400">{i.variante.nombre}</p>}
              </div>
              {i.cantidadDisponible <= 0 && (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 rounded-full px-2 py-0.5 shrink-0">
                  Sin stock
                </span>
              )}
              <span className="font-bold text-sm text-neutral-900 shrink-0">${formatearMonto(i.precio)}</span>
            </button>
          ))}
        </div>
      )}

      {itemsCarrito.length === 0 ? (
        <p className="text-sm text-neutral-400 text-center py-10">Buscá productos arriba para armar la venta.</p>
      ) : (
        <div className="space-y-2 mb-5">
          {itemsCarrito.map((i) => (
            <div
              key={i.variante.id_variante}
              className="flex items-center gap-2.5 bg-white border border-neutral-200 rounded-xl px-3 py-2.5"
            >
              <FotoProducto src={i.producto.imagen} nombre={i.producto.nombre} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-neutral-900 break-words">{i.producto.nombre}</p>
                <p className="text-xs text-neutral-400">
                  {i.variante.nombre !== "Único" && `${i.variante.nombre} · `}${formatearMonto(i.precio)} c/u
                </p>
                {i.cantidad > i.cantidadDisponible && (
                  <p className="text-xs font-semibold text-amber-700">
                    {i.cantidadDisponible <= 0 ? "Sin stock registrado" : `El sistema tiene ${i.cantidadDisponible}`} — se
                    vende igual y queda a revisar
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => cambiarCantidad(i.variante.id_variante, -1)}
                  className="w-7 h-7 rounded-md border border-neutral-300 text-neutral-500 font-bold"
                >
                  −
                </button>
                <span className="w-5 text-center font-bold text-sm">{i.cantidad}</span>
                <button
                  onClick={() => cambiarCantidad(i.variante.id_variante, 1)}
                  className="w-7 h-7 rounded-md border border-neutral-300 text-neutral-500 font-bold"
                >
                  +
                </button>
              </div>
              <p className="w-16 text-right text-sm font-bold text-neutral-900 shrink-0">
                ${formatearMonto(i.precio * i.cantidad)}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="bg-white border border-neutral-200 rounded-xl p-4 mb-3">
        <p className="text-sm font-bold text-neutral-900">
          ¿Cliente WiiGo? <span className="font-normal text-neutral-400">Opcional</span>
        </p>
        <input
          value={dni}
          onChange={(e) => setDni(e.target.value)}
          placeholder="DNI"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm mt-2"
        />
        {buscandoCliente && <p className="text-xs text-neutral-400 mt-1.5">Buscando...</p>}
        {!buscandoCliente && clienteEncontrado && (
          <p className="text-xs text-emerald-600 font-semibold mt-1.5">
            ✓ {clienteEncontrado.nombre} {clienteEncontrado.apellido ?? ""} · {clienteEncontrado.puntos} puntos
          </p>
        )}
        {!buscandoCliente && clienteEncontrado?.profesional && (
          <p className="text-xs text-accent bg-accent-tint rounded-lg px-3 py-2 mt-1.5">
            Paciente de {clienteEncontrado.profesional.nombre} hasta el{" "}
            {new Date(clienteEncontrado.profesional.hasta).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" })}: la compra
            suma para {clienteEncontrado.profesional.nombre} aunque no diga el código.{" "}
            {clienteEncontrado.profesional.conBienvenida ? "Es su primera compra: tiene el descuento del código." : "El descuento del código ya lo usó."}
          </p>
        )}
        {/* El permiso para que su profesional vea lo que compra: se lo pregunta
            el cajero al cliente, en persona. Sin el SQL no aparece. */}
        {!buscandoCliente && clienteEncontrado?.profesional && clienteEncontrado.profesional.comparteCompras !== null && (
          <PermisoCompras
            dni={dni}
            profesional={clienteEncontrado.profesional.nombre}
            acepta={clienteEncontrado.profesional.comparteCompras}
            onCambio={(acepta) =>
              setClienteEncontrado((c) => (c?.profesional ? { ...c, profesional: { ...c.profesional, comparteCompras: acepta } } : c))
            }
          />
        )}
        {/* No está en el Club: se lo suma acá mismo y esta compra ya suma
            puntos (Gonzalo, 2026-11-12). Antes había que ir a Clientes y volver. */}
        {!buscandoCliente && !clienteEncontrado && dni.trim().length >= 6 &&
          (sumandoCliente ? (
            <SumarClienteClub
              dniInicial={dni}
              compacto
              onCancelar={() => setSumandoCliente(false)}
              onListo={(c) => {
                setSumandoCliente(false);
                // La caja busca por el DNI tal cual: queda escrito sin puntos, como se guardó.
                if (c.dni !== dni.trim()) setDni(c.dni);
                else buscarClientePorDni(c.dni).then(setClienteEncontrado);
              }}
            />
          ) : (
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <p className="text-xs text-neutral-500 font-semibold">No está en WiiGo Club: esta compra no suma puntos.</p>
              <button
                type="button"
                onClick={() => setSumandoCliente(true)}
                className="shrink-0 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 rounded-lg"
              >
                + Sumarlo ahora
              </button>
            </div>
          ))}
      </div>

      {profesional && marcasEnCarrito.length > 0 && (
        <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 mb-3">
          <p className="text-sm font-bold text-purple-800 mb-2">🤝 {profesional.nombre} puede pagar con su saldo</p>
          <div className="space-y-1.5 mb-2">
            {marcasEnCarrito.map((m) => {
              const alcanza = m.saldo >= m.subtotalCarrito;
              const montoAplicado = Math.min(m.saldo, m.subtotalCarrito);
              return (
                <label key={m.idMarca} className="flex items-center justify-between gap-2 text-sm bg-white border border-purple-200 rounded-lg px-3 py-2 cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input type="checkbox" checked={marcasCanje.has(m.idMarca)} onChange={() => toggleMarcaCanje(m.idMarca)} />
                    {m.nombreMarca} — <span className="tabular-nums">${formatearMonto(m.subtotalCarrito)}</span>
                  </span>
                  <span className="text-xs text-purple-600 tabular-nums">
                    Saldo: ${formatearMonto(m.saldo)}
                    {!alcanza && ` (descuenta $${formatearMonto(montoAplicado)}, resto se paga normal)`}
                  </span>
                </label>
              );
            })}
          </div>
          {marcasCanje.size > 0 && (
            <input
              value={pinCanje}
              onChange={(e) => setPinCanje(e.target.value)}
              placeholder="PIN del profesional"
              type="password"
              inputMode="numeric"
              maxLength={6}
              className="w-full rounded-lg border border-purple-300 px-3 py-2 text-sm"
            />
          )}
        </div>
      )}

      <div className="bg-white border border-neutral-200 rounded-xl p-4 mb-4">
        <p className="text-sm font-bold text-neutral-900">
          ¿Referido? <span className="font-normal text-neutral-400">Opcional</span>
        </p>
        <input
          value={codigoProfesional}
          onChange={(e) => setCodigoProfesional(e.target.value)}
          placeholder="Código del profesional"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm mt-2"
        />
        {buscandoCodigo && <p className="text-xs text-neutral-400 mt-1.5">Buscando...</p>}
        {!buscandoCodigo && codigoInfo?.nombre && (
          <p className="text-xs text-emerald-600 font-semibold mt-1.5">✓ {codigoInfo.nombre}</p>
        )}
        {!buscandoCodigo && codigoInfo?.error && (
          <p className="text-xs text-red-600 font-semibold mt-1.5">✗ {codigoInfo.error}</p>
        )}
      </div>

      {infoPuntos && infoPuntos.maxDescuento > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-sm font-bold text-amber-900">
              ⭐ Usar puntos WiiGo — cubre hasta ${formatearMonto(infoPuntos.maxDescuento)} ({infoPuntos.puntosNecesarios} de {infoPuntos.puntosDisponibles} puntos)
            </span>
            <input type="checkbox" checked={usarPuntosWiigo} onChange={(e) => setUsarPuntosWiigo(e.target.checked)} className="w-5 h-5" />
          </label>
          {infoPuntos.soloPropios && (
            <p className="text-xs text-amber-800 mt-1.5">Los puntos se usan solo en productos WiiGo (granel y marca propia).</p>
          )}
        </div>
      )}
      {/* Tiene puntos pero no lleva nada de WiiGo: que el cajero se lo
          ofrezca, es la idea del canje solo en lo propio. */}
      {infoPuntos && infoPuntos.maxDescuento <= 0 && infoPuntos.soloPropios && infoPuntos.valorPorPunto > 0 && infoPuntos.puntosDisponibles > 0 && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
          ⭐ Tiene {infoPuntos.puntosDisponibles} puntos (${formatearMonto(infoPuntos.puntosDisponibles * infoPuntos.valorPorPunto)}). Se usan en productos WiiGo: ofrecele algo del granel.
        </p>
      )}
      {/* Su saldo a favor (28/11): el vuelto que le guardamos otra vez. Es su plata: se usa solo. */}
      {saldoDisponible > 0 && totalAntesDeSaldo > 0 && (
        <div className="bg-[#eef0e8] border border-[#b6bca2] rounded-xl p-4 mb-4">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-sm font-bold text-[#2d2d2d]">
              💰 Tiene ${formatearMonto(saldoDisponible)} a favor (vuelto guardado) — usar ${formatearMonto(Math.min(saldoDisponible, totalAntesDeSaldo))}
            </span>
            <input type="checkbox" checked={usarSaldo} onChange={(e) => setUsarSaldo(e.target.checked)} className="w-5 h-5" />
          </label>
          <p className="text-xs text-neutral-600 mt-1.5">Es su plata: va en cualquier producto. Si no lo quiere usar hoy, destildalo.</p>
        </div>
      )}

      {/* Con dos precios, elegir el medio de pago cambia el total. El monto
          va en el botón para que se vea ANTES de tocarlo — si el cliente duda
          entre efectivo y tarjeta, el número lo decide en el mostrador. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        <button
          onClick={() => setMedioPago("EFECTIVO")}
          className={`flex flex-col items-center gap-0.5 py-3 rounded-xl border-2 ${
            medioPago === "EFECTIVO" ? "border-accent bg-accent-tint" : "border-neutral-200 bg-white"
          }`}
        >
          <span>💵</span>
          <span className="font-bold text-sm">Efectivo</span>
          {hayDiferenciaDePrecio && (
            <span className="text-xs font-bold text-emerald-700 tabular-nums">
              ${formatearMonto(totalEfectivo)}
            </span>
          )}
        </button>
        <button
          onClick={() => setMedioPago("MERCADO_PAGO")}
          className={`flex flex-col items-center gap-0.5 py-3 rounded-xl border-2 ${
            medioPago === "MERCADO_PAGO" ? "border-accent bg-accent-tint" : "border-neutral-200 bg-white"
          }`}
        >
          <span>📱</span>
          <span className="font-bold text-sm">QR Mercado Pago</span>
          {hayDiferenciaDePrecio && (
            <span className="text-xs font-bold text-neutral-600 tabular-nums">
              ${formatearMonto(totalLista)}
            </span>
          )}
        </button>
        {/* El posnet de Nave: si está conectado (Configuración, 24/11), el monto
            va solo al aparato; si no, la cajera lo marca a mano y acá dice con
            qué tarjeta pagó. Cobra el precio de lista, como el QR. */}
        <button
          onClick={usarPosnet}
          className={`flex flex-col items-center gap-0.5 py-3 rounded-xl border-2 ${
            esPosnet ? "border-accent bg-accent-tint" : "border-neutral-200 bg-white"
          }`}
        >
          <span>💳</span>
          <span className="font-bold text-sm">Tarjeta (posnet)</span>
          {hayDiferenciaDePrecio && (
            <span className="text-xs font-bold text-neutral-600 tabular-nums">
              ${formatearMonto(totalLista)}
            </span>
          )}
        </button>
        {/* Transferencia al alias de Mercado Pago (Gonzalo, 2026-11-12): para
            el que paga desde su banco o a distancia. Sin comisión, como MODO.
            Precio de lista, como el QR: la plata entra a la cuenta. */}
        <button
          onClick={() => setMedioPago("TRANSFERENCIA")}
          className={`flex flex-col items-center gap-0.5 py-3 rounded-xl border-2 ${
            esTransferencia ? "border-accent bg-accent-tint" : "border-neutral-200 bg-white"
          }`}
        >
          <span>🏦</span>
          <span className="font-bold text-sm">Transferencia</span>
          {hayDiferenciaDePrecio && (
            <span className="text-xs font-bold text-neutral-600 tabular-nums">
              ${formatearMonto(totalLista)}
            </span>
          )}
        </button>
      </div>

      {esTransferencia && (
        <div className="border border-sky-200 bg-sky-50 rounded-xl p-4 mb-4">
          {aliasTransferencia ? (
            <p className="text-sm text-neutral-700 mb-2">
              Pasale el alias: <b className="text-lg text-neutral-900 select-all break-all">{aliasTransferencia}</b>
            </p>
          ) : (
            <p className="text-sm text-amber-800 mb-2">Todavía no está cargado el alias: se carga en Configuración → Comisión de Mercado Pago.</p>
          )}
          <ol className="text-sm text-sky-950 space-y-1 mb-3 list-decimal list-inside">
            <li>
              El cliente transfiere <b className="tabular-nums">${formatearMonto(totalFinal)}</b> a ese alias.
            </li>
            <li>
              Fijate en la app de Mercado Pago que <b>la plata haya entrado</b>. El comprobante que te muestra el cliente no alcanza.
            </li>
            <li>Tildá abajo y tocá el botón.</li>
          </ol>
          <label className="flex items-center gap-2.5 rounded-lg bg-white border border-sky-200 px-3 py-2.5 cursor-pointer">
            <input type="checkbox" checked={vioLaPlata} onChange={(e) => setVioLaPlata(e.target.checked)} className="w-5 h-5 accent-accent" />
            <span className="text-sm font-semibold text-neutral-800">Ya vi la plata en Mercado Pago</span>
          </label>
        </div>
      )}

      {posnetConectado && (
        <div className="border border-orange-200 bg-orange-50 rounded-xl p-4 mb-4">
          <p className="text-sm font-semibold text-neutral-800 mb-2">¿En qué posnet cobrás?</p>
          <div className="grid grid-cols-2 gap-2 mb-2" role="group" aria-label="Posnet">
            {posnets.map((p) => (
              <button
                key={p.numero}
                onClick={() => elegirPosnet(p.numero)}
                aria-pressed={posnetElegido === p.numero}
                className={`py-2.5 px-3 rounded-lg border-2 font-bold text-sm bg-white text-left ${
                  posnetElegido === p.numero ? "border-orange-600 text-orange-800" : "border-orange-100 text-neutral-700"
                }`}
              >
                Posnet {p.numero}
                {p.prueba && <span className="block text-xs font-semibold text-amber-700">De prueba</span>}
              </button>
            ))}
          </div>
          <p className="text-xs text-orange-950">
            El monto aparece solo en el posnet. Débito, crédito, cuotas y cupón los informa Nave.
          </p>
          <button type="button" onClick={() => setPosnetAMano(true)} className="block mt-2 text-xs font-semibold text-neutral-500 underline">
            El posnet no anda: lo marco a mano
          </button>
        </div>
      )}

      {esPosnet && !posnetConectado && (
        <div className="border border-orange-200 bg-orange-50 rounded-xl p-4 mb-4">
          {posnets.length > 0 && (
            <button type="button" onClick={() => setPosnetAMano(false)} className="block mb-2 text-xs font-semibold text-neutral-500 underline">
              ← Volver a cobrar con el posnet conectado
            </button>
          )}
          <p className="text-sm font-semibold text-neutral-800 mb-2">¿Con qué tarjeta paga?</p>
          <div className="grid grid-cols-2 gap-2 mb-3" role="group" aria-label="Tipo de tarjeta">
            {(
              [
                ["DEBITO", "Débito"],
                ["CREDITO", "Crédito"],
              ] as const
            ).map(([valor, texto]) => (
              <button
                key={valor}
                onClick={() => setTarjetaPosnet(valor)}
                aria-pressed={tarjetaPosnet === valor}
                className={`py-2.5 rounded-lg border-2 font-bold text-sm bg-white ${
                  tarjetaPosnet === valor ? "border-orange-600 text-orange-800" : "border-orange-100 text-neutral-700"
                }`}
              >
                {texto}
              </button>
            ))}
          </div>
          <ol className="text-sm text-orange-950 space-y-1 mb-3 list-decimal list-inside">
            <li>
              Marcá <b className="tabular-nums">${formatearMonto(totalFinal)}</b> en el posnet de Nave.
            </li>
            <li>El cliente apoya o inserta la tarjeta.</li>
            <li>
              Cuando salga <b>aprobado</b>, tocá el botón de abajo.
            </li>
          </ol>
          <label className="block text-xs text-neutral-600">
            N.º de cupón del posnet (opcional, ayuda a controlar el cierre)
            <input
              value={cuponPosnet}
              onChange={(e) => setCuponPosnet(e.target.value)}
              inputMode="numeric"
              placeholder="Ej. 000123"
              className="w-full mt-1 border border-neutral-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </label>
        </div>
      )}

      <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 mb-4">
        <div className="flex justify-between items-center text-xs text-neutral-400 mb-1">
          <span>Subtotal (sin IVA)</span>
          <span>${formatearMonto(subtotalSinIva)}</span>
        </div>
        <div className="flex justify-between items-center text-xs text-neutral-400 mb-2 pb-2 border-b border-dashed border-neutral-200">
          <span>IVA ({ivaGeneralPorcentaje}%)</span>
          <span>${formatearMonto(montoIva)}</span>
        </div>
        <div className="flex justify-between items-center text-sm mb-1">
          <span>Subtotal</span>
          <span>${formatearMonto(subtotalBruto)}</span>
        </div>
        {promoMarca && promoActiva && (
          <div className="text-sm font-semibold text-pink-700 bg-pink-50 border border-dashed border-pink-200 rounded-md px-2 py-1 mb-1">
            🏷️ Promo {promoMarca.nombreMarca} −{promoMarca.porcentaje}% (ya está en el precio)
          </div>
        )}
        {promoMarca && !promoActiva && !pedidoActivo && itemsCarrito.some((i) => i.producto.id_marca === promoMarca.idMarca) && (
          <div className="text-xs text-pink-700 bg-pink-50 rounded-md px-2 py-1 mb-1">
            Llevando cualquier otro producto, {promoMarca.nombreMarca} tiene −{promoMarca.porcentaje}%. ¡Ofrecéselo!
          </div>
        )}
        {combosAhora.aplicados.map((a) => (
          <div key={a.combo.id} className="flex justify-between items-center text-sm font-semibold text-orange-700 bg-orange-50 border border-dashed border-orange-200 rounded-md px-2 py-1 mb-1">
            <span>
              🎁 Combo {a.combo.nombre}
              {a.veces > 1 ? ` ×${a.veces}` : ""}
            </span>
            <span>-${formatearMonto(a.descuento)}</span>
          </div>
        ))}
        {descuentoReferidoPreview > 0 && (
          <div className="flex justify-between items-center text-sm text-emerald-600 mb-1">
            <span>Descuento por código de profesional</span>
            <span>-${formatearMonto(descuentoReferidoPreview)}</span>
          </div>
        )}
        {descuentoCanje > 0 && (
          <div className="flex justify-between items-center text-sm text-purple-600 mb-1">
            <span>Pagado con saldo de profesional</span>
            <span>-${formatearMonto(descuentoCanje)}</span>
          </div>
        )}
        {descuentoPuntosPreview > 0 && (
          <div className="flex justify-between items-center text-sm text-amber-700 mb-1">
            <span>Pagado con puntos WiiGo</span>
            <span>-${formatearMonto(descuentoPuntosPreview)}</span>
          </div>
        )}
        {saldoPreview > 0 && (
          <div className="flex justify-between items-center text-sm text-emerald-700 mb-1">
            <span>Saldo a favor (vuelto guardado)</span>
            <span>-${formatearMonto(saldoPreview)}</span>
          </div>
        )}
        <div className="flex justify-between items-center font-extrabold text-lg pb-2 border-b border-neutral-200 mb-2">
          <span>Total</span>
          <span>${formatearMonto(totalFinal)}</span>
        </div>
        {esMercadoPago ? (
          <p className="text-xs text-neutral-400">
            Se va a generar un código QR para que el cliente pague desde su celular — la venta se confirma sola apenas paga.
          </p>
        ) : esPosnet ? (
          <p className="text-xs text-neutral-400">Se cobra el total justo en el posnet: no hay vuelto.</p>
        ) : esTransferencia ? (
          <p className="text-xs text-neutral-400">Se transfiere el total justo: no hay vuelto, y no entra plata a la caja.</p>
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
              <span className={`font-bold ${vueltoPrevio < 0 && !redondeo ? "text-red-600" : "text-emerald-600"}`}>
                ${formatearMonto(Math.max(vueltoPrevio, 0))}
              </span>
            </div>
            {/* Redondeo (17/12): faltan $50 o menos → se cierra igual y lo pone WiiGo. */}
            {puedeRedondear && (
              <button
                type="button"
                onClick={() => setRedondear((r) => !r)}
                className={`mt-3 w-full rounded-xl border-2 px-3 py-2.5 text-left text-sm ${redondeo ? "border-emerald-600 bg-emerald-50" : "border-dashed border-emerald-600 bg-white"}`}
              >
                <b className="block text-emerald-800">{redondeo ? `✓ Redondeo: $${formatearMonto(faltaParaTotal)}` : `Faltan $${formatearMonto(faltaParaTotal)} · Redondeo`}</b>
                <span className="text-xs text-neutral-600">{redondeo ? "Los pone WiiGo. Tocá de nuevo para sacarlo." : "Tocá para cerrar la venta así: la diferencia la pone WiiGo."}</span>
              </button>
            )}
            {/* Sin cambio (28/11): lo suelto del vuelto queda en su cuenta. Solo con su «sí» y su DNI. */}
            {vueltoPrevio > 0 && (
              <div className="mt-3 border-t border-dashed border-neutral-200 pt-3">
                <p className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">¿Cómo le das los ${formatearMonto(vueltoPrevio)}?</p>
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setModoVuelto("EFECTIVO")}
                    className={`w-full text-left rounded-lg border-2 px-3 py-2 text-sm ${modoVuelto === "EFECTIVO" ? "border-neutral-900 bg-white" : "border-neutral-200 bg-white"}`}
                  >
                    <b>Todo en efectivo · ${formatearMonto(vueltoPrevio)}</b>
                    <span className="block text-xs text-neutral-500">Como siempre</span>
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
                      <span className={`block text-xs ${modoVuelto === "SUGERIDO" ? "text-[#b6bca2]" : "text-neutral-500"}`}>Lo suelto va a su cuenta o lo deja</span>
                    </button>
                  )}
                  <div
                    onClick={() => setModoVuelto("OTRO")}
                    className={`flex items-center justify-between gap-2 rounded-lg border-2 px-3 py-2 text-sm cursor-pointer ${modoVuelto === "OTRO" ? "border-neutral-900 bg-white" : "border-neutral-200 bg-white"}`}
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
                {/* ¿Y lo que no se le da? A su cuenta (con DNI), o lo deja (turistas: sin DNI, 28/11). */}
                {restoVuelto > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1.5">¿Y los ${formatearMonto(restoVuelto)}?</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDestinoResto("CUENTA")}
                        className={`rounded-lg border-2 px-3 py-2 text-left text-sm ${destinoVuelto === "CUENTA" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                      >
                        <b className="block">💰 A su cuenta</b>
                        <span className={`text-xs ${destinoVuelto === "CUENTA" ? "text-neutral-300" : "text-neutral-500"}`}>
                          {clienteEncontrado ? "Se descuentan en su próxima compra" : "Primero cargá su DNI arriba"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDestinoResto("DEJA")}
                        className={`rounded-lg border-2 px-3 py-2 text-left text-sm ${destinoVuelto === "DEJA" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                      >
                        <b className="block">🤝 Los deja</b>
                        <span className={`text-xs ${destinoVuelto === "DEJA" ? "text-neutral-300" : "text-neutral-500"}`}>No los quiere: quedan en la caja, sin DNI</span>
                      </button>
                      {/* Sin cambio en la caja (4/12): se los da el cajero de su plata y WiiGo se los devuelve. */}
                      <button
                        type="button"
                        onClick={() => setDestinoResto("YO")}
                        className={`col-span-2 rounded-lg border-2 px-3 py-2 text-left text-sm ${destinoVuelto === "YO" ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white"}`}
                      >
                        <b className="block">🙋 Se los doy yo, de mi plata</b>
                        <span className={`text-xs ${destinoVuelto === "YO" ? "text-neutral-300" : "text-neutral-500"}`}>No hay cambio en la caja: quedan anotados a tu nombre y WiiGo te los devuelve</span>
                      </button>
                    </div>
                  </div>
                )}
                {vueltoAGuardar > 0 && !vueltoGuardadoInvalido && clienteEncontrado && (
                  <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                    Dale ${formatearMonto(Math.round(vueltoPrevio) - vueltoAGuardar)} y quedan ${formatearMonto(vueltoAGuardar)} a favor de {clienteEncontrado.nombre}. Preguntale antes: «No tengo cambio, ¿te lo dejo en tu cuenta?».
                  </p>
                )}
                {vueltoDejado > 0 && !vueltoGuardadoInvalido && (
                  <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                    Dale ${formatearMonto(Math.round(vueltoPrevio) - vueltoDejado)}. Los ${formatearMonto(vueltoDejado)} quedan en la caja: solo si el cliente dice que los deja.
                  </p>
                )}
                {vueltoDeMiPlata > 0 && !vueltoGuardadoInvalido && (
                  <p className="text-xs font-semibold text-[#3f4d33] mt-2">
                    {Math.round(vueltoPrevio) - vueltoDeMiPlata > 0 ? `Dale $${formatearMonto(Math.round(vueltoPrevio) - vueltoDeMiPlata)} de la caja y ` : "No saques nada de la caja: dale "}
                    ${formatearMonto(vueltoDeMiPlata)} de tu plata. Quedan anotados a tu nombre y te los devuelven.
                  </p>
                )}
                {vueltoGuardadoInvalido && <p className="text-xs font-semibold text-red-600 mt-2">{vueltoGuardadoInvalido}</p>}
              </div>
            )}
          </>
        )}
      </div>

      {/* A nombre de quién va la factura. Está acá y no en el totem porque
          hace falta alguien que le pregunte al cliente: Factura A solo
          corresponde si es Responsable Inscripto, y eso no lo puede decidir
          una pantalla sola. */}
      <div className="border border-neutral-200 rounded-xl p-3.5 mb-4">
        <p className="text-sm font-semibold text-neutral-800 mb-0.5">¿A nombre de quién va la factura?</p>
        <p className="text-xs text-neutral-500 mb-3">
          Preguntale al cliente si necesita factura a nombre de una empresa.
        </p>

        <div className="space-y-2">
          {(
            [
              ["CONSUMIDOR_FINAL", "Consumidor final", "Lo habitual — Factura B, sin datos"],
              ["DNI", "Con DNI", "Factura B a nombre de la persona"],
              ["CUIT", "Factura A — empresa", "Requiere CUIT y Responsable Inscripto"],
            ] as const
          ).map(([valor, titulo, detalle]) => (
            <label
              key={valor}
              className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 cursor-pointer ${
                tipoReceptor === valor ? "border-accent bg-accent-tint" : "border-neutral-200"
              }`}
            >
              <input
                type="radio"
                name="tipo_receptor"
                checked={tipoReceptor === valor}
                onChange={() => setTipoReceptor(valor)}
                className="accent-accent"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-neutral-800">{titulo}</span>
                <span className="block text-xs text-neutral-500">{detalle}</span>
              </span>
            </label>
          ))}
        </div>

        {tipoReceptor !== "CONSUMIDOR_FINAL" && (
          <input
            value={docReceptor}
            onChange={(e) => setDocReceptor(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            placeholder={tipoReceptor === "CUIT" ? "CUIT (11 números)" : "Número de documento"}
            className="w-full mt-2.5 border border-neutral-300 rounded-lg px-3 py-2.5 text-sm"
          />
        )}

        {tipoReceptor === "CONSUMIDOR_FINAL" && clienteEncontrado && (
          <p className="text-xs text-accent bg-accent-tint rounded-lg px-3 py-2 mt-2.5">
            El cliente se identificó con sus puntos WiiGo — su DNI se completa solo.
          </p>
        )}
      </div>

      {lineasSinStock.length > 0 && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
          {lineasSinStock.length === 1
            ? "Un producto del carrito no tiene stock registrado."
            : `${lineasSinStock.length} productos del carrito no tienen stock registrado.`}{" "}
          Se cobra igual y la venta queda marcada <b>a revisar</b> para que alguien corrija el stock después.
        </p>
      )}

      {error && (
        <p className="text-sm text-red-600 mb-3" role="alert">
          {error}
        </p>
      )}

      <button
        onClick={handleCobrar}
        disabled={
          enviando ||
          itemsCarrito.length === 0 ||
          (marcasCanje.size > 0 && pinCanje.length < 4) ||
          (!esMercadoPago && !esPosnet && !esTransferencia && montoNum + redondeo < totalFinal) ||
          (esPosnet && !posnetConectado && !tarjetaPosnet) ||
          (posnetConectado && !posnetElegido) ||
          (esTransferencia && !vioLaPlata) ||
          Boolean(vueltoGuardadoInvalido) ||
          // Documento incompleto: mejor frenar acá que emitir mal la factura.
          (tipoReceptor === "CUIT" && docReceptor.length !== 11) ||
          (tipoReceptor === "DNI" && docReceptor.length < 7)
        }
        className="w-full bg-accent hover:bg-accent-dark disabled:opacity-40 text-white font-bold py-4 rounded-xl mb-8"
      >
        {enviando
          ? "Generando..."
          : esMercadoPago
            ? `Generar QR · $${formatearMonto(totalFinal)}`
            : posnetConectado
              ? `Cobrar $${formatearMonto(totalFinal)} en el posnet ${posnetElegido ?? ""}`
            : esPosnet
              ? tarjetaPosnet
                ? `Ya salió aprobado · Cobrar $${formatearMonto(totalFinal)}`
                : "Elegí débito o crédito"
              : esTransferencia
                ? vioLaPlata
                  ? `La plata entró · Cobrar $${formatearMonto(totalFinal)}`
                  : "Primero fijate que entró la plata"
                : `Cobrar · $${formatearMonto(totalFinal)}`}
      </button>
    </div>
  );
}
