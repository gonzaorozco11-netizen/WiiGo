"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionMarca, sesionDelPortal, motivoSinSesionMarca } from "@/lib/marcaSesion";
import { calcularRendicion, detalleLiquidacion, rendicionAlCorte } from "@/app/(app)/liquidaciones/actions";
import { fechaHoraArgentina } from "@/lib/horarios";

/** El día (AAAA-MM-DD) de un momento guardado, en hora argentina. Cortar el texto guardado da el día en UTC: lo vendido después de las 21:00 caía al día siguiente. */
function diaArgentina(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}
import { costosVigentes, guardarCosto, borrarCosto, marcaNoInformaCosto, SIN_SUBCATEGORIA, type CostoDeMarca } from "@/lib/costosMarca";
import { noLlevaFichaNutricional } from "@/lib/fichaNutricional";
import { rechazadasSinCorregir } from "@/lib/rechazadasMarca";
import { PENDIENTE, PROPUESTA, type OrigenOrden } from "@/lib/estadosOrden";
import { diasHasta } from "@/lib/eventos";
import { sugerirReposicion, topeDeVariante } from "@/lib/reposicionSugerida";
import { BUCKET_COMPROBANTES } from "@/lib/remitoRecepcion";
import { etiquetaPago } from "@/lib/formasPago";
import { abonoDelPeriodo, cuentaDeMarca, diasDelMes, fechaLarga, marcasCanonVencido, venceAbono, type EstadoCargo } from "@/lib/abonoMarcas";
import {
  condicionesDeMarca,
  tasasGeneralesParaSimular,
  simularMargen,
  elPeorMedio,
  type MargenSimulado,
} from "@/lib/margenMarca";

// Consultas del portal de marcas.
//
// Ninguna función de acá recibe un idMarca por parámetro: la marca sale
// siempre de la sesión. Es a propósito — un archivo "use server" expone cada
// función como endpoint POST, así que un parámetro sería justamente el
// agujero por donde una marca pediría los datos de otra.
//
// Todas las fechas se resuelven en hora argentina: el servidor corre en UTC
// y, sin eso, lo vendido después de las 21 caería en el día siguiente.

function inicioDeMes(fechaISO: string) {
  return `${fechaISO.slice(0, 7)}-01`;
}

function rangoMesAnterior(fechaISO: string) {
  const [anio, mes] = fechaISO.slice(0, 7).split("-").map(Number);
  const previo = mes === 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
  const mm = String(previo.mes).padStart(2, "0");
  const ultimoDia = new Date(previo.anio, previo.mes, 0).getDate();
  return { desde: `${previo.anio}-${mm}-01`, hasta: `${previo.anio}-${mm}-${ultimoDia}` };
}

const MEDIO_LABEL: Record<string, string> = {
  EFECTIVO: "Efectivo",
  MERCADO_PAGO: "Mercado Pago",
  POSNET: "Posnet",
  TRANSFERENCIA: "Transferencia",
};

/** Renglones de venta de esta marca en un rango, ya cruzados con la venta. */
async function renglonesDeMarca(idMarca: string, desde: string, hasta: string) {
  const supabase = getSupabaseServerClient();

  // Dos pasos y no un join: primero las ventas del período (acota el
  // universo), después sus renglones filtrados por marca.
  const { data: ventas } = await supabase
    .from("ventas")
    .select("id_venta, fecha, medio_pago, estado, id_local")
    .in("estado", ["PAGADA", "ANULADA"])
    .gte("fecha", `${desde}T00:00:00`)
    .lte("fecha", `${hasta}T23:59:59`);

  const ids = (ventas ?? []).map((v) => v.id_venta as string);
  if (ids.length === 0) return [];

  const { data: detalle } = await supabase
    .from("detalle_ventas")
    .select("id_venta, id_variante, cantidad, precio_unitario, subtotal")
    .eq("id_marca", idMarca)
    .in("id_venta", ids);

  const porId = new Map(
    (ventas ?? []).map((v) => [
      v.id_venta as string,
      {
        fecha: v.fecha as string,
        medio: v.medio_pago as string,
        estado: v.estado as string,
        idLocal: v.id_local as string,
      },
    ])
  );

  return (detalle ?? [])
    .map((d) => {
      const v = porId.get(d.id_venta as string);
      if (!v) return null;
      return {
        idVenta: d.id_venta as string,
        idVariante: d.id_variante as string,
        cantidad: (d.cantidad as number) ?? 0,
        precioUnitario: (d.precio_unitario as number) ?? 0,
        monto: (d.subtotal as number) ?? (d.precio_unitario as number) * (d.cantidad as number),
        fecha: v.fecha,
        medio: v.medio,
        estado: v.estado,
        idLocal: v.idLocal,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
}

/** Nombre legible de cada variante, para no repetir el cruce en cada consulta. */
async function nombresDeVariante(ids: string[]) {
  const nombres = new Map<string, string>();
  if (ids.length === 0) return nombres;
  const supabase = getSupabaseServerClient();

  const { data: variantes } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre")
    .in("id_variante", ids);
  const idsProducto = [...new Set((variantes ?? []).map((v) => v.id_producto as string))];
  const { data: productos } = idsProducto.length
    ? await supabase.from("productos").select("id_producto, nombre").in("id_producto", idsProducto)
    : { data: [] };
  const productoPorId = new Map((productos ?? []).map((p) => [p.id_producto as string, p.nombre as string]));

  for (const v of variantes ?? []) {
    const base = productoPorId.get(v.id_producto as string) ?? "Producto";
    const nombre = (v.nombre as string) !== "Único" ? `${base} — ${v.nombre}` : base;
    nombres.set(v.id_variante as string, nombre);
  }
  return nombres;
}

export type ResumenPortal = {
  // "bruto" es el precio final que pagó el cliente, con IVA incluido — que es
  // la base sobre la que se calcula la comisión. Se aclara en pantalla.
  mes: { bruto: number; unidades: number; operaciones: number; royalty: number; neto: number };
  hoy: { bruto: number; unidades: number; operaciones: number };
  mesAnteriorBruto: number;
  ticketPromedio: number;
  porMedioPago: { medio: string; monto: number; porcentaje: number }[];
  // Serie diaria para el gráfico: un punto por día del mes, más la del mes
  // anterior de referencia.
  serieMes: number[];
  serieMesAnterior: number[];
  liquidacionesPendientes: number;
  saldoComercial: number;
  desdeISO: string;
  hastaISO: string;
  /**
   * Lo que todavía no se le liquidó (19/11: se liquida lo cobrado): lo que ya
   * entró y va en la próxima liquidación, y lo vendido con la plata en camino.
   * null si no se pudo calcular.
   */
  porLiquidar: {
    cobrado: number;
    enCamino: number;
    enCaminoDetalle: { dia: string; medio: string; entra: string | null; bruto: number }[];
  } | null;
};

export async function resumenPortal(): Promise<ResumenPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const hoyISO = fechaHoraArgentina().fecha;
  const desde = inicioDeMes(hoyISO);
  const previo = rangoMesAnterior(hoyISO);

  const [renglonesMes, renglonesPrevios] = await Promise.all([
    renglonesDeMarca(sesion.idMarca, desde, hoyISO),
    renglonesDeMarca(sesion.idMarca, previo.desde, previo.hasta),
  ]);

  // Las anuladas no suman en ningún total: si el portal las contara y la
  // liquidación no, la marca reclamaría plata que no existe.
  const pagadasMes = renglonesMes.filter((r) => r.estado === "PAGADA");

  let brutoMes = 0;
  let unidadesMes = 0;
  let brutoHoy = 0;
  let unidadesHoy = 0;
  const ventasMes = new Set<string>();
  const ventasHoy = new Set<string>();
  const porMedio = new Map<string, number>();
  const diasDelMes = Number(hoyISO.slice(8, 10));
  const serieMes = new Array(diasDelMes).fill(0) as number[];

  for (const r of pagadasMes) {
    brutoMes += r.monto;
    unidadesMes += r.cantidad;
    ventasMes.add(r.idVenta);
    porMedio.set(r.medio, (porMedio.get(r.medio) ?? 0) + r.monto);

    const diaAr = diaArgentina(r.fecha);
    const dia = Number(diaAr.slice(8, 10));
    if (dia >= 1 && dia <= diasDelMes) serieMes[dia - 1] += r.monto;

    if (diaAr === hoyISO) {
      brutoHoy += r.monto;
      unidadesHoy += r.cantidad;
      ventasHoy.add(r.idVenta);
    }
  }

  const diasPrevios = Number(previo.hasta.slice(8, 10));
  const serieMesAnterior = new Array(diasPrevios).fill(0) as number[];
  let mesAnteriorBruto = 0;
  for (const r of renglonesPrevios) {
    if (r.estado !== "PAGADA") continue;
    mesAnteriorBruto += r.monto;
    const dia = Number(r.fecha.slice(8, 10));
    if (dia >= 1 && dia <= diasPrevios) serieMesAnterior[dia - 1] += r.monto;
  }

  // Royalty y neto salen del MISMO motor que la liquidación. Es deliberado no
  // recalcularlos acá: si el portal dijera un número y la liquidación otro, la
  // marca deja de creerle a los dos.
  let royaltyMes = 0;
  let netoMes = 0;
  try {
    const rendicion = await calcularRendicion(sesion.idMarca, desde, hoyISO);
    royaltyMes = rendicion.resumen.comisionWiigo + rendicion.resumen.ivaComision;
    netoMes = rendicion.resumen.netoARendir;
  } catch {
    // Antes de mostrar un número inventado, se muestra el bruto y nada más.
  }

  let porLiquidar: ResumenPortal["porLiquidar"] = null;
  try {
    const r = await rendicionAlCorte(sesion.idMarca, hoyISO);
    // En camino, una fila por venta: cuándo se vendió, cómo pagó y cuándo entra.
    const porVenta = new Map<number, { dia: string; medio: string; entra: string | null; bruto: number }>();
    for (const l of r.enCamino.lineas) {
      const ya = porVenta.get(l.numeroVenta);
      if (ya) ya.bruto += l.ventaBruta;
      else porVenta.set(l.numeroVenta, { dia: diaArgentina(l.fecha), medio: etiquetaPago(l.medioPago, l.formaPagoMp), entra: l.cobro ?? null, bruto: l.ventaBruta });
    }
    porLiquidar = {
      cobrado: r.resumen.netoARendir,
      enCamino: r.enCamino.resumen.netoARendir,
      enCaminoDetalle: [...porVenta.values()].sort((a, b) => a.dia.localeCompare(b.dia)),
    };
  } catch {
    // Sin el número, el portal muestra lo de siempre.
  }

  const { data: liquidaciones } = await supabase
    .from("liquidaciones")
    .select("neto_a_transferir, estado")
    .eq("id_marca", sesion.idMarca)
    .neq("estado", "PAGADA");
  const liquidacionesPendientes = (liquidaciones ?? []).reduce(
    (acc, l) => acc + ((l.neto_a_transferir as number) ?? 0),
    0
  );

  const { data: movimientos } = await supabase
    .from("movimientos_cuenta_comercial_marca")
    .select("importe")
    .eq("id_marca", sesion.idMarca);
  const saldoComercial = (movimientos ?? []).reduce((acc, m) => acc + ((m.importe as number) ?? 0), 0);

  const totalMedios = [...porMedio.values()].reduce((a, b) => a + b, 0);

  return {
    mes: { bruto: brutoMes, unidades: unidadesMes, operaciones: ventasMes.size, royalty: royaltyMes, neto: netoMes },
    hoy: { bruto: brutoHoy, unidades: unidadesHoy, operaciones: ventasHoy.size },
    mesAnteriorBruto,
    ticketPromedio: ventasMes.size > 0 ? brutoMes / ventasMes.size : 0,
    porMedioPago: [...porMedio.entries()]
      .map(([medio, monto]) => ({
        medio: MEDIO_LABEL[medio] ?? medio,
        monto,
        porcentaje: totalMedios > 0 ? (monto / totalMedios) * 100 : 0,
      }))
      .sort((a, b) => b.monto - a.monto),
    serieMes,
    serieMesAnterior,
    liquidacionesPendientes,
    saldoComercial,
    desdeISO: desde,
    hastaISO: hoyISO,
    porLiquidar,
  };
}

export type VentaDelDia = {
  hora: string;
  producto: string;
  cantidad: number;
  precioUnitario: number;
  monto: number;
  medio: string;
  anulada: boolean;
};

/**
 * Las ventas de hoy, **solo los renglones de esta marca**.
 *
 * A propósito no se devuelve el número de venta: es correlativo, y viendo el
 * salto entre dos ventas propias una marca podría deducir cuántas ventas hace
 * el local en total. Con la hora alcanza para identificar una operación si
 * hay que reclamar algo.
 */
export async function ventasDeHoy(): Promise<VentaDelDia[]> {
  const sesion = await sesionDelPortal();
  if (!sesion) return [];

  const hoyISO = fechaHoraArgentina().fecha;
  const renglones = await renglonesDeMarca(sesion.idMarca, hoyISO, hoyISO);
  const nombres = await nombresDeVariante([...new Set(renglones.map((r) => r.idVariante))]);

  // Se ordena por la fecha real y recién después se formatea la hora: el
  // texto sale en formato 12 h ("05:05 p. m."), y ordenar por ese string
  // pone las 5 de la tarde antes que las 11 de la mañana.
  return renglones
    .slice()
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map((r) => ({
      hora: new Date(r.fecha).toLocaleTimeString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hour: "2-digit",
        minute: "2-digit",
      }),
      producto: nombres.get(r.idVariante) ?? "Producto",
      cantidad: r.cantidad,
      precioUnitario: r.precioUnitario,
      monto: r.monto,
      medio: MEDIO_LABEL[r.medio] ?? r.medio,
      anulada: r.estado !== "PAGADA",
    }));
}

export type OrdenPortal = {
  idOrden: string;
  fecha: string;
  local: string;
  estado: string;
  /** De dónde salió: la pidió WiiGo, la propuso ella, o llegó sin pedido. */
  origen: OrigenOrden;
  /**
   * Por qué WiiGo no la quiso. Es la mitad que faltaba: sin el motivo, la
   * marca vuelve a mandar lo mismo la semana que viene.
   */
  motivoRechazo: string | null;
  totalUnidades: number;
  recibidaEl: string | null;
  recibidaPor: string | null;
  // Solo se completa cuando hubo recepción; si algo no coincide, la marca lo
  // ve producto por producto.
  lineas: {
    producto: string;
    solicitada: number;
    recibida: number;
    diferencia: number;
    /**
     * Por qué entró menos: lo eligió quien abrió la caja. Sin esto la marca
     * lee «faltan 6» como «no lo mandaste», cuando en realidad llegó dañado y
     * volvió con su propio repartidor el mismo día.
     */
    motivoFaltante: string | null;
    /** Qué se hizo con lo que sobró: PENDIENTE / SE_QUEDA / A_DEVOLVER. */
    resolucion: string | null;
    /** Si lo que había que devolver ya se le entregó. */
    devueltoEl: string | null;
    /**
     * El renglón de la recepción, para pedir la foto.
     *
     * Va el id y no el path a propósito: con el path, cualquiera que lo
     * adivine pide una URL firmada de la foto de otra marca. Con el id, el
     * servidor mira de quién es esa recepción antes de firmar.
     */
    idDetalleRecepcion: string | null;
    /** Si hay foto de lo que no cerró. El link se pide aparte, al abrirla. */
    tieneFoto: boolean;
  }[];
  hayDiferencias: boolean;
  /**
   * Lo que la marca mandó, mientras el local todavía no lo recibió (12/12).
   * Animalfit armó un envío y al entrar no podía ver qué había mandado: solo
   * decía «Todavía no se recibió». Con esto repasa lo que trae.
   */
  mandado: { producto: string; cantidad: number }[];
};

/**
 * La foto de un renglón que no cerró, para la marca.
 *
 * Recibe el id del renglón y NO el path: con el path, cualquiera que lo
 * adivine o lo vea en el HTML pide una URL firmada de la foto de otra marca.
 * Acá el servidor sale del renglón, sube a la recepción, mira de qué marca es
 * y recién ahí firma.
 *
 * Link con vencimiento y pedido al abrirlo, igual que el remito: el bucket es
 * privado y una URL guardada de antemano llegaría muerta.
 */
export async function urlFotoDiferenciaMarca(
  idDetalleRecepcion: string
): Promise<{ url: string | null; error: string | null }> {
  const sesion = await sesionDelPortal();
  if (!sesion) return { url: null, error: "Sesión no válida" };
  try {
    const supabase = getSupabaseServerClient();

    const { data: linea } = await supabase
      .from("detalle_recepciones")
      .select("foto_path, id_recepcion")
      .eq("id_detalle_recepcion", idDetalleRecepcion)
      .maybeSingle();
    if (!linea?.foto_path) return { url: null, error: "Esa entrega no tiene foto." };

    const { data: recepcion } = await supabase
      .from("recepciones")
      .select("id_marca")
      .eq("id_recepcion", linea.id_recepcion as string)
      .maybeSingle();
    if (!recepcion || recepcion.id_marca !== sesion.idMarca) {
      return { url: null, error: "Esa entrega no es tuya." };
    }

    const { data, error } = await supabase.storage
      .from(BUCKET_COMPROBANTES)
      .createSignedUrl(linea.foto_path as string, 60 * 10);
    if (error) return { url: null, error: error.message };
    return { url: data.signedUrl, error: null };
  } catch (err) {
    return { url: null, error: err instanceof Error ? err.message : "No se pudo abrir la foto" };
  }
}

export type FirmaEntrega = {
  fecha: string;
  entregoNombre: string | null;
  entregoFirma: string | null;
  recibioNombre: string | null;
  recibioFirma: string | null;
};

/**
 * Las firmas de las entregas de un envío (15/12): quien trajo la mercadería y
 * el operativo que la recibió. Se piden al abrir el envío y no con la lista,
 * porque cada firma es una imagen y 200 envíos con firmas pesarían de más.
 */
export async function firmasDeEntrega(idOrden: string): Promise<FirmaEntrega[]> {
  const sesion = await sesionDelPortal();
  if (!sesion) return [];
  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("recepciones")
      .select("fecha, usuario, id_marca, entrego_nombre, entrego_firma, recibio_firma")
      .eq("id_orden", idOrden)
      .order("fecha", { ascending: true });
    // Sin sql/recepcion-firmas.sql corrido no hay firmas que mostrar.
    if (error) return [];
    return (data ?? [])
      .filter((r) => r.id_marca === sesion.idMarca)
      .map((r) => ({
        fecha: r.fecha as string,
        entregoNombre: (r.entrego_nombre as string | null) ?? null,
        entregoFirma: (r.entrego_firma as string | null) ?? null,
        recibioNombre: (r.usuario as string | null) ?? null,
        recibioFirma: (r.recibio_firma as string | null) ?? null,
      }));
  } catch {
    return [];
  }
}

/**
 * Cuántas órdenes se traen como mucho.
 *
 * Con dos recepciones por semana son más de un año de historia. El filtrado
 * por fecha se hace en pantalla sobre esta lista en vez de volver al servidor
 * por cada clic: a este volumen, ir y venir por cada filtro se siente más
 * lento y no ahorra nada.
 */
const TOPE_ORDENES = 200;

/** Órdenes de reposición de esta marca y cómo se recibieron en el local. */
export async function reposicionPortal(): Promise<OrdenPortal[]> {
  const sesion = await sesionDelPortal();
  if (!sesion) return [];

  const supabase = getSupabaseServerClient();

  // Con `origen` y `motivo_rechazo` si existen; si todavía no se corrió
  // sql/reposicion-propuesta.sql, sin ellas: la pantalla anda igual, nada más
  // que sin distinguir las propuestas.
  const columnas = "id_orden, fecha, estado, total_unidades, id_local";
  let ordenes: Record<string, unknown>[] | null = null;
  const conExtras = await supabase
    .from("ordenes_reposicion")
    .select(`${columnas}, origen, motivo_rechazo`)
    .eq("id_marca", sesion.idMarca)
    .order("fecha", { ascending: false })
    .limit(TOPE_ORDENES);
  if (conExtras.error) {
    const sin = await supabase
      .from("ordenes_reposicion")
      .select(columnas)
      .eq("id_marca", sesion.idMarca)
      .order("fecha", { ascending: false })
      .limit(TOPE_ORDENES);
    ordenes = (sin.data as Record<string, unknown>[]) ?? null;
  } else {
    ordenes = conExtras.data as Record<string, unknown>[];
  }

  if (!ordenes || ordenes.length === 0) return [];

  const idsOrden = ordenes.map((o) => o.id_orden as string);
  const idsLocal = [...new Set(ordenes.map((o) => o.id_local as string).filter(Boolean))];

  const [{ data: recepciones }, { data: locales }] = await Promise.all([
    supabase.from("recepciones").select("id_recepcion, id_orden, fecha, usuario").in("id_orden", idsOrden),
    idsLocal.length
      ? supabase.from("locales").select("id_local, nombre").in("id_local", idsLocal)
      : Promise.resolve({ data: [] }),
  ]);

  const idsRecepcion = (recepciones ?? []).map((r) => r.id_recepcion as string);
  // Las columnas del motivo y de la resolución salen de
  // sql/recepcion-diferencias.sql. Si todavía no se corrió, la consulta cae a
  // las de siempre: la marca ve «faltan 6» como antes en vez de una pantalla
  // en blanco.
  const basicas =
    "id_detalle_recepcion, id_recepcion, id_variante, cantidad_solicitada, cantidad_recibida, diferencia";
  let detalles: Record<string, unknown>[] | null = [];
  if (idsRecepcion.length) {
    const conExtras = await supabase
      .from("detalle_recepciones")
      .select(`${basicas}, motivo_faltante, resolucion_excedente, devuelto_el, foto_path`)
      .in("id_recepcion", idsRecepcion);
    if (conExtras.error) {
      const sin = await supabase
        .from("detalle_recepciones")
        .select(basicas)
        .in("id_recepcion", idsRecepcion);
      detalles = (sin.data as Record<string, unknown>[]) ?? [];
    } else {
      detalles = conExtras.data as Record<string, unknown>[];
    }
  }

  // Lo pedido de las órdenes que todavía no se recibieron (para mostrar «lo que mandaste»).
  const conRecepcion = new Set((recepciones ?? []).map((r) => r.id_orden as string));
  const idsSinRecibir = idsOrden.filter((id) => !conRecepcion.has(id));
  const { data: pedidos } = idsSinRecibir.length
    ? await supabase
        .from("detalle_reposicion")
        .select("id_orden, id_variante, cantidad_solicitada")
        .in("id_orden", idsSinRecibir)
    : { data: [] as Record<string, unknown>[] };

  const nombres = await nombresDeVariante([
    ...new Set([
      ...(detalles ?? []).map((d) => d.id_variante as string),
      ...(pedidos ?? []).map((d) => d.id_variante as string),
    ]),
  ]);
  const localPorId = new Map((locales ?? []).map((l) => [l.id_local as string, l.nombre as string]));
  const recepcionPorOrden = new Map((recepciones ?? []).map((r) => [r.id_orden as string, r]));

  return ordenes.map((o) => {
    const recepcion = recepcionPorOrden.get(o.id_orden as string);
    const lineas = (detalles ?? [])
      .filter((d) => recepcion && d.id_recepcion === recepcion.id_recepcion)
      .map((d) => ({
        producto: nombres.get(d.id_variante as string) ?? "Producto",
        solicitada: (d.cantidad_solicitada as number) ?? 0,
        recibida: (d.cantidad_recibida as number) ?? 0,
        diferencia: (d.diferencia as number) ?? 0,
        motivoFaltante: (d.motivo_faltante as string) ?? null,
        resolucion: (d.resolucion_excedente as string) ?? null,
        devueltoEl: (d.devuelto_el as string) ?? null,
        idDetalleRecepcion: (d.id_detalle_recepcion as string) ?? null,
        tieneFoto: Boolean(d.foto_path),
      }));

    return {
      idOrden: o.id_orden as string,
      fecha: o.fecha as string,
      local: localPorId.get(o.id_local as string) ?? "—",
      estado: (o.estado as string) ?? "PENDIENTE",
      origen: ((o.origen as OrigenOrden) ?? "WIIGO") as OrigenOrden,
      motivoRechazo: (o.motivo_rechazo as string) ?? null,
      totalUnidades: (o.total_unidades as number) ?? 0,
      recibidaEl: (recepcion?.fecha as string) ?? null,
      recibidaPor: (recepcion?.usuario as string) ?? null,
      lineas,
      hayDiferencias: lineas.some((l) => l.diferencia !== 0),
      mandado: recepcion
        ? []
        : (pedidos ?? [])
            .filter((d) => d.id_orden === o.id_orden && Number(d.cantidad_solicitada ?? 0) > 0)
            .map((d) => ({
              producto: nombres.get(d.id_variante as string) ?? "Producto",
              cantidad: Number(d.cantidad_solicitada ?? 0),
            }))
            .sort((a, b) => a.producto.localeCompare(b.producto, "es")),
    };
  });
}

/* ===================== MI SITUACIÓN: lo que tiene que pagar (21/11) =====================
   Gonzalo: «que lo vayan viendo de antemano». El canon del mes se calcula desde el
   primer día con la configuración (cargos_recurrentes_marca), sin esperar al 25 en que
   se carga: «va corriendo». Cuando ya se cargó, sale el cargo de verdad con su estado. */

export type RenglonCanon = {
  concepto: string;
  neto: number;
  iva: number;
  total: number;
  /** CORRIENDO: el mes en curso, todavía sin cargar. PROXIMO: el mes que viene. */
  estado: "CORRIENDO" | "A_PAGAR" | "VENCIDO" | "PROXIMO";
  /** «Se paga del 1 al 5 de diciembre». */
  cuando: string;
};

export type CanonPortal = {
  renglones: RenglonCanon[];
  /** Lo que hay que pagar ahora o el que va corriendo: el número grande. */
  principal: RenglonCanon | null;
  /** Los días del mes que ya corrieron del canon en curso. */
  corriendo: { dias: number; de: number } | null;
};

export async function canonPortal(): Promise<CanonPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;
  const supabase = getSupabaseServerClient();
  const hoy = fechaHoraArgentina().fecha;
  const periodo = hoy.slice(0, 7);
  const [a, m] = periodo.split("-").map(Number);
  const siguiente = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;

  const [{ data: recs }, { data: cfgIva }, cuenta] = await Promise.all([
    supabase.from("cargos_recurrentes_marca").select("monto_estimado, lleva_iva, desde").eq("id_marca", sesion.idMarca).eq("activo", true).eq("recurrencia", "MENSUAL"),
    supabase.from("configuracion").select("valor").eq("parametro", "IVA_GENERAL_PORCENTAJE").maybeSingle(),
    cuentaDeMarca(supabase, sesion.idMarca, hoy),
  ]);
  const ivaPct = Number(cfgIva?.valor ?? 21) / 100;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  // Mes adelantado (las marcas nuevas, 17/12) o vencido (Animalfit y Alta).
  const adelantado = !(await marcasCanonVencido(supabase)).has(sesion.idMarca);

  const renglones: RenglonCanon[] = [];
  // 1. Lo ya cargado y sin pagar (meses anteriores o el de este mes, después del 25).
  for (const c of cuenta.cargos.filter((x) => x.esAbono && x.estado !== "PAGADO")) {
    renglones.push({
      concepto: c.concepto,
      neto: c.neto ?? c.importe,
      iva: c.iva ?? 0,
      total: r2(c.importe - c.pagado),
      estado: c.estado === "VENCIDO" ? "VENCIDO" : "A_PAGAR",
      cuando: c.estado === "VENCIDO" ? `Venció el ${fechaLarga(c.vence)}` : `Se paga del 1 al ${fechaLarga(c.vence)}`,
    });
  }
  // 2 y 3. El de este mes (si todavía no se cargó) y el del mes que viene, calculados.
  const yaCargado = (p: string) => cuenta.cargos.some((c) => c.esAbono && c.periodo === p);
  const calcular = (p: string, estado: "CORRIENDO" | "PROXIMO") => {
    let neto = 0;
    let iva = 0;
    let concepto = "";
    for (const r of (recs ?? []) as { monto_estimado: number; lleva_iva: boolean; desde: string | null }[]) {
      const ab = abonoDelPeriodo(Number(r.monto_estimado), p, r.desde ?? null);
      if (!ab) continue;
      neto += ab.neto;
      iva += r.lleva_iva ? ab.neto * ivaPct : 0;
      concepto = ab.concepto;
    }
    if (neto <= 0) return;
    renglones.push({ concepto, neto: r2(neto), iva: r2(iva), total: r2(neto + iva), estado, cuando: `Se paga del 1 al ${fechaLarga(venceAbono(p, adelantado))}` });
  };
  if (!yaCargado(periodo)) calcular(periodo, "CORRIENDO");
  calcular(siguiente, "PROXIMO");

  // Los días que van corriendo del canon de este mes (desde el día que arrancó, si fue este mes).
  let corriendo: CanonPortal["corriendo"] = null;
  if (renglones.some((r) => r.estado === "CORRIENDO")) {
    const desdes = ((recs ?? []) as { desde: string | null }[]).map((r) => r.desde).filter((d): d is string => Boolean(d && d.slice(0, 7) === periodo));
    const inicio = desdes.length ? Math.min(...desdes.map((d) => Number(d.slice(8, 10)))) : 1;
    const total = diasDelMes(periodo) - inicio + 1;
    corriendo = { dias: Math.min(total, Math.max(0, Number(hoy.slice(8, 10)) - inicio + 1)), de: total };
  }

  const principal = renglones.find((r) => r.estado === "VENCIDO" || r.estado === "A_PAGAR") ?? renglones.find((r) => r.estado === "CORRIENDO") ?? null;
  return { renglones, principal, corriendo };
}

export type PagoPortal = {
  /** El último día para pagarlo (el canon: el 5 del mes siguiente). */
  fecha: string | null;
  concepto: string;
  importe: number;
  vencido: boolean;
  estado: EstadoCargo;
  /** «$400.000 + IVA $84.000». */
  detalle: string | null;
};

/** El canon que tiene que pagar ahora, para el aviso de arriba del Tablero (20/11). */
export type CanonPendiente = { concepto: string; debe: number; desde: string; vence: string; vencido: boolean; texto: string };

/**
 * Lo que la marca le debe a WiiGo: fee de ingreso, canon mensual y cargos.
 * Sale de la cuenta comercial, que es la misma fuente que usa Situación de
 * marca — un solo lugar donde vive la verdad. Los pagos que registra Gonzalo
 * cubren los cargos más viejos primero (lib/abonoMarcas.ts).
 */
export async function pagosPortal(): Promise<{ pagos: PagoPortal[]; total: number; canon: CanonPendiente | null }> {
  const sesion = await sesionDelPortal();
  if (!sesion) return { pagos: [], total: 0, canon: null };

  const supabase = getSupabaseServerClient();
  const hoyISO = fechaHoraArgentina().fecha;
  const { cargos, pendiente } = await cuentaDeMarca(supabase, sesion.idMarca, hoyISO);
  const pesosAr = (v: number) => `$${Math.round(v).toLocaleString("es-AR")}`;

  // Lo que debe primero; lo pagado, los últimos tres, para que vea que se registró.
  const debe = cargos.filter((c) => c.estado !== "PAGADO");
  const pagados = cargos.filter((c) => c.estado === "PAGADO").slice(-3).reverse();
  const pagos: PagoPortal[] = [...debe, ...pagados].map((c) => ({
    fecha: c.vence,
    concepto: c.concepto,
    importe: c.estado === "PAGADO" ? c.importe : c.importe - c.pagado,
    vencido: c.estado === "VENCIDO",
    estado: c.estado,
    detalle: c.neto != null && c.iva ? `${pesosAr(c.neto)} + IVA ${pesosAr(c.iva)}` : null,
  }));

  const c = debe.find((x) => x.esAbono) ?? null;
  const canon: CanonPendiente | null = c
    ? {
        concepto: c.concepto,
        debe: c.importe - c.pagado,
        desde: `${c.vence.slice(0, 8)}01`,
        vence: c.vence,
        vencido: c.estado === "VENCIDO",
        texto:
          c.estado === "VENCIDO"
            ? `Venció el ${fechaLarga(c.vence)}.`
            : `Se paga del 1 al ${fechaLarga(c.vence)}.`,
      }
    : null;

  return { pagos, total: pendiente, canon };
}

// ===================== MIS COSTOS Y MI MARGEN =====================
//
// Lo único del portal que la marca ESCRIBE sobre sí misma. El resto es lectura
// de lo que pasó; esto es un dato que solo ella tiene — WiiGo nunca supo cuánto
// le cuesta producir, y sin eso el portal puede decir "te transferimos X" pero
// no "ganás Y".

export type ProductoConMargen = {
  idProducto: string;
  nombre: string;
  precio: number;
  /** El precio en efectivo, si tiene. */
  precioEfectivo: number | null;
  costo: number | null;
  vigenteDesde: string | null;
  cargadoPor: "MARCA" | "WIIGO" | null;
  nombreQuienCargo: string | null;
  /** Para agrupar la lista. Los que no tienen caen todos juntos al final. */
  subcategoria: string;
  /** Unidades en góndola, sumando todas las variantes del producto. */
  stock: number;
  /** Con varios sabores, cuánto hay de cada uno (Gelatina: Durazno 5 · Frutilla 5). */
  porSabor: { nombre: string; stock: number }[];
  /** Debajo de esto, WiiGo repone. Es el que avisa que queda poco. */
  stockMinimo: number;
  /** La cuenta de una venta, medio por medio. Vacío si el producto no tiene precio. */
  porMedio: MargenSimulado[];
};

export type MisCostosPortal = {
  productos: ProductoConMargen[];
  sinCosto: number;
  /** Los que están por debajo del mínimo, agotados incluidos. */
  sinStock: number;
  /**
   * Gonzalo mirando el portal: el costo que escribe se usa para ver cómo le
   * queda a la marca, pero no se guarda.
   */
  soloLectura: boolean;
  /** false si la marca eligió no informar su costo (MARCAS_SIN_COSTO): no se le reclama. */
  pideCosto: boolean;
};

export async function misCostosPortal(): Promise<MisCostosPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const [{ data: productos }, { data: subcats }, costos, marca, tasas] = await Promise.all([
    supabase
      .from("productos")
      .select("id_producto, nombre, precio_venta, precio_efectivo, id_subcategoria")
      .eq("id_marca", sesion.idMarca)
      .eq("estado", "ACTIVO")
      .order("nombre", { ascending: true }),
    supabase.from("subcategorias").select("id_subcategoria, nombre").eq("id_marca", sesion.idMarca),
    costosVigentes(supabase, sesion.idMarca),
    condicionesDeMarca(supabase, sesion.idMarca),
    tasasGeneralesParaSimular(supabase),
  ]);
  if (!marca) return null;

  const nombreSub = new Map(
    (subcats ?? []).map((s) => [s.id_subcategoria as string, (s.nombre as string) ?? SIN_SUBCATEGORIA])
  );

  // El stock vive por variante, no por producto: un producto con tres sabores
  // son tres renglones de `stock` que hay que sumar. El mínimo es el más alto
  // de sus variantes — si una está por debajo, el producto está por debajo.
  const idsProducto = (productos ?? []).map((p) => p.id_producto as string);
  const { data: variantes } = idsProducto.length
    ? await supabase
        .from("variantes_producto")
        .select("id_variante, id_producto, stock_minimo, nombre, estado")
        .in("id_producto", idsProducto)
    : { data: [] };

  const productoDeVariante = new Map<string, string>();
  const minimoPorProducto = new Map<string, number>();
  const saboresDe = new Map<string, { id: string; nombre: string }[]>();
  for (const v of variantes ?? []) {
    const idP = v.id_producto as string;
    productoDeVariante.set(v.id_variante as string, idP);
    minimoPorProducto.set(idP, Math.max(minimoPorProducto.get(idP) ?? 0, (v.stock_minimo as number) ?? 0));
    if (v.estado === "ACTIVO") saboresDe.set(idP, [...(saboresDe.get(idP) ?? []), { id: v.id_variante as string, nombre: (v.nombre as string) ?? "" }]);
  }

  const idsVariante = [...productoDeVariante.keys()];
  const { data: stock } = idsVariante.length
    ? await supabase.from("stock").select("id_variante, cantidad").in("id_variante", idsVariante)
    : { data: [] };

  const stockPorProducto = new Map<string, number>();
  const stockPorVariante = new Map<string, number>();
  for (const s of stock ?? []) {
    const idP = productoDeVariante.get(s.id_variante as string);
    if (idP) stockPorProducto.set(idP, (stockPorProducto.get(idP) ?? 0) + ((s.cantidad as number) ?? 0));
    stockPorVariante.set(s.id_variante as string, (stockPorVariante.get(s.id_variante as string) ?? 0) + ((s.cantidad as number) ?? 0));
  }
  const pideCosto = !(await marcaNoInformaCosto(supabase, sesion.idMarca).catch(() => false));

  const lista: ProductoConMargen[] = (productos ?? []).map((p) => {
    const id = p.id_producto as string;
    const c = costos.get(id) ?? null;
    const precio = (p.precio_venta as number) ?? 0;
    return {
      idProducto: id,
      nombre: (p.nombre as string) ?? "Producto",
      precio,
      precioEfectivo: (p.precio_efectivo as number | null) ?? null,
      costo: c?.costo ?? null,
      vigenteDesde: c?.vigenteDesde ?? null,
      cargadoPor: c?.cargadoPor ?? null,
      nombreQuienCargo: c?.nombreQuienCargo ?? null,
      subcategoria: nombreSub.get(p.id_subcategoria as string) ?? SIN_SUBCATEGORIA,
      stock: stockPorProducto.get(id) ?? 0,
      // «Único» no es un sabor: solo se detalla cuando hay más de uno.
      porSabor:
        (saboresDe.get(id) ?? []).length > 1
          ? (saboresDe.get(id) ?? []).map((v) => ({ nombre: v.nombre, stock: stockPorVariante.get(v.id) ?? 0 }))
          : [],
      stockMinimo: minimoPorProducto.get(id) ?? 0,
      porMedio: precio > 0 ? simularMargen({ precio, costo: c?.costo ?? null, marca, tasas }) : [],
    };
  });

  return {
    productos: lista,
    sinCosto: pideCosto ? lista.filter((p) => p.costo == null).length : 0,
    sinStock: lista.filter((p) => p.stock < p.stockMinimo || p.stock === 0).length,
    soloLectura: sesion.soloLectura,
    pideCosto,
  };
}

/* Acá vivía `proponerEnvio`: la marca armaba un envío desde Mis productos y
   lo proponía. Lo hace Reponer → A mano, y mejor: con buscador, por variante,
   y avisando de lo que ya va en camino y del tope.

   Este proponía por PRODUCTO, y cuando el producto tenía varios sabores el
   sistema tomaba el primero y WiiGo corregía al aprobar — una orden con una
   adivinanza adentro.

   Se borra en vez de dejarse muerta: un archivo "use server" expone cada
   función como endpoint, y uno que crea órdenes y ya no usa nadie es
   superficie de más. Con ella se fue su `entraSinAprobacion`, que era una
   copia de la que vive en app/portal/reponer/actions.ts — esa sigue, es la
   que usa el envío de verdad. */

/**
 * La marca carga su costo.
 *
 * Sin idMarca por parámetro, como el resto del portal: sale de la sesión. El
 * producto se valida contra ella del lado del servidor (ver guardarCosto), así
 * que mandar el id de un producto ajeno no escribe nada.
 */
export async function guardarMiCosto(params: {
  idProducto: string;
  costo: number;
  vigenteDesde: string;
}): Promise<{ error: string | null }> {
  // Guarda: solo la marca de verdad, nunca Gonzalo mirando su portal.
  const sesion = await obtenerSesionMarca();
  if (!sesion) return { error: await motivoSinSesionMarca() };

  const supabase = getSupabaseServerClient();
  const r = await guardarCosto(supabase, {
    idMarca: sesion.idMarca,
    idProducto: params.idProducto,
    costo: params.costo,
    vigenteDesde: params.vigenteDesde,
    idUsuario: sesion.idUsuario,
  });
  if (r.error) return r;

  revalidatePath("/portal");
  return { error: null };
}

/** La marca vacía el casillero de su costo: se borra de verdad (antes volvía al recargar). */
export async function borrarMiCosto(idProducto: string): Promise<{ error: string | null }> {
  const sesion = await obtenerSesionMarca();
  if (!sesion) return { error: await motivoSinSesionMarca() };
  const r = await borrarCosto(getSupabaseServerClient(), { idMarca: sesion.idMarca, idProducto });
  if (r.error) return r;
  revalidatePath("/portal");
  return { error: null };
}

export type GananciaRealPortal = {
  bruto: number;
  // Cada deducción por separado — no lumped. Son exactamente las mismas
  // seis columnas que calcula la liquidación (ver construirLineas en
  // liquidaciones/actions.ts): comisión de WiiGo, el IVA sobre esa comisión,
  // la comisión de Mercado Pago (varía según cómo pagó el cliente: débito,
  // crédito o cuotas cobran distinto), SIRCREB, el Impuesto a los Créditos y
  // Débitos bancario, y el Impuesto a los Débitos si estuviera trasladado.
  comisionWiigo: number;
  ivaComision: number;
  comisionMp: number;
  sircreb: number;
  impCreditos: number;
  impDebitos: number;
  /** Descuento a pacientes + lo que sumaron las profesionales con productos de la marca. */
  programaProfesionales: number;
  netoTrasComision: number;
  cargosDelMes: number;
  detalleCargos: { concepto: string; importe: number }[];
  quedaEnBolsillo: number;
};

/**
 * "Lo que te queda este mes": el detalle completo de todo lo que se
 * descuenta entre lo que pagó el cliente y lo que la marca termina cobrando,
 * más los cargos que WiiGo le hace aparte (fees, abono del plan).
 *
 * A propósito no se llama "rentabilidad": eso exigiría conocer el costo de
 * fabricación o compra de la marca, que WiiGo no tiene — es dato de ella.
 * Esto es exacto y verificable con lo que el sistema sabe, porque cada
 * número sale directo de `resumen` en calcularRendicion — el mismo objeto
 * que arma el comprobante de la liquidación. No se recalcula nada acá.
 */
export async function gananciaRealPortal(): Promise<GananciaRealPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const hoyISO = fechaHoraArgentina().fecha;
  const desde = inicioDeMes(hoyISO);

  let bruto = 0;
  let comisionWiigo = 0;
  let ivaComision = 0;
  let comisionMp = 0;
  let sircreb = 0;
  let impCreditos = 0;
  let impDebitos = 0;
  let programaProfesionales = 0;
  let netoTrasComision = 0;
  try {
    const r = (await calcularRendicion(sesion.idMarca, desde, hoyISO)).resumen;
    bruto = r.ventaBruta;
    comisionWiigo = r.comisionWiigo;
    ivaComision = r.ivaComision;
    comisionMp = r.feeMp;
    sircreb = r.sircreb;
    impCreditos = r.impCreditos;
    impDebitos = r.impDebitos;
    programaProfesionales = r.programaProfesionales;
    netoTrasComision = r.netoARendir;
  } catch {
    return null; // antes de mostrar un número armado a medias, no se muestra nada
  }

  const { data: movimientos } = await supabase
    .from("movimientos_cuenta_comercial_marca")
    .select("tipo_cargo, importe, observaciones")
    .eq("id_marca", sesion.idMarca)
    .gt("importe", 0)
    .gte("fecha", `${desde}T00:00:00`)
    .lte("fecha", `${hoyISO}T23:59:59`);

  const ETIQUETA: Record<string, string> = {
    FEE_INGRESO: "Fee de ingreso",
    GASTO_FIJO_MENSUAL: "Gasto fijo mensual",
    CARGO_RECURRENTE: "Abono / cargo mensual",
    OTRO_CARGO: "Otro cargo",
  };
  const porConcepto = new Map<string, number>();
  for (const m of movimientos ?? []) {
    const et = (m.observaciones as string) || ETIQUETA[m.tipo_cargo as string] || "Cargo";
    porConcepto.set(et, (porConcepto.get(et) ?? 0) + ((m.importe as number) ?? 0));
  }
  const detalleCargos = [...porConcepto.entries()].map(([concepto, importe]) => ({ concepto, importe }));
  const cargosDelMes = detalleCargos.reduce((a, c) => a + c.importe, 0);

  return {
    bruto,
    comisionWiigo,
    ivaComision,
    comisionMp,
    sircreb,
    impCreditos,
    impDebitos,
    programaProfesionales,
    netoTrasComision,
    cargosDelMes,
    detalleCargos,
    quedaEnBolsillo: netoTrasComision - cargosDelMes,
  };
}

export type GananciaPorProducto = {
  producto: string;
  bruto: number;
  comisionWiigo: number;
  ivaComision: number;
  comisionMp: number;
  sircreb: number;
  impCreditos: number;
  impDebitos: number;
  programaProfesionales: number;
  neto: number;
  porcentaje: number;
};

/** Una línea real: un producto tuyo, dentro de una venta real. Sin el
 * número de venta — mismo criterio que "Ventas de hoy": es correlativo y
 * revelaría cuántas ventas hace el local en total. */
export type LineaVentaMarca = {
  fecha: string;
  hora: string;
  producto: string;
  cantidad: number;
  medioPago: string;
  bruto: number;
  comisionWiigo: number;
  ivaComision: number;
  comisionMp: number;
  sircreb: number;
  impCreditos: number;
  impDebitos: number;
  programaProfesionales: number;
  neto: number;
  /** REAL: descuentos que informó Mercado Pago; ESTIMADO: con tasas; SIN_COSTO: efectivo (17/11). */
  dato: "REAL" | "ESTIMADO" | "SIN_COSTO";
};

export type DetalleMesPortal = {
  porProducto: GananciaPorProducto[];
  porVenta: LineaVentaMarca[];
  /** Cuántas líneas hay en total antes de recortar la lista a mostrar. */
  totalLineas: number;
};

const TOPE_LINEAS_MOSTRADAS = 150;
/** Un rango no puede pedir más de un año: evita traer un histórico entero por accidente. */
const RANGO_MAXIMO_DIAS = 366;

function esFechaValida(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** LineaRendicion (interna, con número de venta) → lo que puede ver la marca. */
function mapearLineasParaPortal(lineas: Awaited<ReturnType<typeof calcularRendicion>>["lineas"]): LineaVentaMarca[] {
  // Se ordena por la fecha completa original —que incluye la hora en formato
  // ordenable— y recién después se formatea. La hora formateada sale en 12 h
  // ("05:05 p. m."), y ordenar por ese texto pone la tarde antes que la mañana.
  return lineas
    .slice()
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map((l) => ({
      // El día en hora argentina, igual que la hora: cortar el texto guardado
      // (UTC) pasaba al día siguiente toda venta después de las 21:00.
      fecha: diaArgentina(l.fecha),
      hora: new Date(l.fecha).toLocaleTimeString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hour: "2-digit",
        minute: "2-digit",
      }),
      producto: l.producto,
      cantidad: l.cantidad,
      // "QR · Débito", "Posnet · Crédito": dónde y con qué, porque cada uno tiene su costo.
      medioPago: etiquetaPago(l.medioPago, l.formaPagoMp),
      bruto: l.ventaBruta,
      comisionWiigo: l.comisionWiigo,
      ivaComision: l.ivaComision,
      comisionMp: l.feeMp,
      sircreb: l.sircreb,
      impCreditos: l.impCreditos,
      impDebitos: l.impDebitos,
      programaProfesionales: l.programaProfesionales,
      neto: l.netoARendir,
      dato: l.dato,
    }));
}

/**
 * Las líneas de venta de esta marca en cualquier rango de fechas — para el
 * explorador con filtros (Hoy / Semana / Mes / Desde-Hasta) del tablero.
 *
 * Mismo motor que `detalleMesPortal` (calcularRendicion), solo que acá el
 * rango lo elige quien mira el tablero en vez de estar fijo al mes en curso.
 */
export async function lineasVentaPortal(desde: string, hasta: string): Promise<{ lineas: LineaVentaMarca[]; total: number }> {
  const sesion = await sesionDelPortal();
  if (!sesion) return { lineas: [], total: 0 };

  if (!esFechaValida(desde) || !esFechaValida(hasta)) throw new Error("Fechas inválidas");
  const [d, h] = desde <= hasta ? [desde, hasta] : [hasta, desde];

  const dias = Math.round((new Date(`${h}T12:00:00Z`).getTime() - new Date(`${d}T12:00:00Z`).getTime()) / DIA_MS) + 1;
  if (dias > RANGO_MAXIMO_DIAS) throw new Error("El rango no puede superar un año");

  let lineas;
  try {
    lineas = (await calcularRendicion(sesion.idMarca, d, h)).lineas;
  } catch {
    return { lineas: [], total: 0 };
  }

  const mapeadas = mapearLineasParaPortal(lineas);
  return { lineas: mapeadas.slice(0, TOPE_LINEAS_MOSTRADAS), total: mapeadas.length };
}

/**
 * El desglose completo del mes: agrupado por producto, y línea por línea tal
 * como se vendió — cada producto tuyo, dentro de cada venta real, con sus
 * seis deducciones abiertas (no lumped).
 *
 * Las dos vistas salen de la MISMA consulta a calcularRendicion, para que
 * sumar a mano todas las líneas de abajo dé exactamente el total de arriba
 * — es la garantía de que el detalle no puede contradecir al resumen.
 */
export async function detalleMesPortal(): Promise<DetalleMesPortal> {
  const sesion = await sesionDelPortal();
  if (!sesion) return { porProducto: [], porVenta: [], totalLineas: 0 };

  const hoyISO = fechaHoraArgentina().fecha;
  const desde = inicioDeMes(hoyISO);

  let lineas;
  try {
    lineas = (await calcularRendicion(sesion.idMarca, desde, hoyISO)).lineas;
  } catch {
    return { porProducto: [], porVenta: [], totalLineas: 0 };
  }

  type Acumulado = {
    bruto: number;
    comisionWiigo: number;
    ivaComision: number;
    comisionMp: number;
    sircreb: number;
    impCreditos: number;
    impDebitos: number;
    programaProfesionales: number;
    neto: number;
  };
  const vacio = (): Acumulado => ({
    bruto: 0,
    comisionWiigo: 0,
    ivaComision: 0,
    comisionMp: 0,
    sircreb: 0,
    impCreditos: 0,
    impDebitos: 0,
    programaProfesionales: 0,
    neto: 0,
  });

  const porProductoMapa = new Map<string, Acumulado>();
  for (const l of lineas) {
    const actual = porProductoMapa.get(l.producto) ?? vacio();
    actual.bruto += l.ventaBruta;
    actual.comisionWiigo += l.comisionWiigo;
    actual.ivaComision += l.ivaComision;
    actual.comisionMp += l.feeMp;
    actual.sircreb += l.sircreb;
    actual.impCreditos += l.impCreditos;
    actual.impDebitos += l.impDebitos;
    actual.programaProfesionales += l.programaProfesionales;
    actual.neto += l.netoARendir;
    porProductoMapa.set(l.producto, actual);
  }
  const porProducto = [...porProductoMapa.entries()]
    .map(([producto, v]) => ({ producto, ...v, porcentaje: v.bruto > 0 ? (v.neto / v.bruto) * 100 : 0 }))
    .sort((a, b) => b.bruto - a.bruto);

  const porVenta = mapearLineasParaPortal(lineas);

  return { porProducto, porVenta: porVenta.slice(0, TOPE_LINEAS_MOSTRADAS), totalLineas: porVenta.length };
}

// ===================== PLAN METAL: análisis de productos =====================

export type ProductoRanking = {
  producto: string;
  monto: number;
  unidades: number;
};

export type AlertaStock = {
  producto: string;
  stock: number;
  /** Unidades que se venden por semana, promedio de las últimas 4. */
  porSemana: number;
  /** Para cuántos días alcanza el stock. null si no se vende nada. */
  diasCobertura: number | null;
  /** Días desde la última venta. null si nunca se vendió en el período mirado. */
  diasSinVender: number | null;
  /** Plata parada en góndola, al precio de venta. */
  inmovilizado: number;
  nivel: "CRITICO" | "AVISO" | "FRENADO";
};

export type AccionSugerida = {
  titulo: string;
  detalle: string;
  nivel: "URGENTE" | "MEDIA" | "BUENA";
  icono: string;
};

export type AnalisisPortal = {
  ranking: ProductoRanking[];
  alertas: AlertaStock[];
  acciones: AccionSugerida[];
};

const DIA_MS = 86400000;

/**
 * Ranking, alertas de stock y qué conviene hacer.
 *
 * Todo sale de dos datos que el sistema ya tiene: el stock actual y las
 * ventas de los últimos 90 días. Las alertas no son un umbral fijo de
 * unidades —"menos de 5"— sino días de cobertura: quedarse con 4 unidades es
 * urgente si se venden 9 por semana y no significa nada si se vende una por
 * mes.
 */
export async function analisisPortal(): Promise<AnalisisPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const hoyISO = fechaHoraArgentina().fecha;
  const hoy = new Date(`${hoyISO}T12:00:00Z`);
  const hace90 = new Date(hoy.getTime() - 90 * DIA_MS).toISOString().slice(0, 10);
  const hace28 = new Date(hoy.getTime() - 28 * DIA_MS).toISOString().slice(0, 10);
  const desdeMes = inicioDeMes(hoyISO);

  // ===== Variantes de la marca y su stock =====
  const { data: productos } = await supabase
    .from("productos")
    .select("id_producto, nombre, precio_venta")
    .eq("id_marca", sesion.idMarca)
    .eq("estado", "ACTIVO");
  const idsProducto = (productos ?? []).map((p) => p.id_producto as string);
  if (idsProducto.length === 0) return { ranking: [], alertas: [], acciones: [] };

  const { data: variantes } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre")
    .in("id_producto", idsProducto)
    .eq("estado", "ACTIVO");

  const productoPorId = new Map(
    (productos ?? []).map((p) => [p.id_producto as string, { nombre: p.nombre as string, precio: (p.precio_venta as number) ?? 0 }])
  );
  const infoVariante = new Map(
    (variantes ?? []).map((v) => {
      const p = productoPorId.get(v.id_producto as string);
      const base = p?.nombre ?? "Producto";
      return [
        v.id_variante as string,
        {
          nombre: (v.nombre as string) !== "Único" ? `${base} — ${v.nombre}` : base,
          precio: p?.precio ?? 0,
        },
      ];
    })
  );

  const idsVariante = [...infoVariante.keys()];
  const { data: stock } = idsVariante.length
    ? await supabase.from("stock").select("id_variante, cantidad").in("id_variante", idsVariante)
    : { data: [] };
  const stockPorVariante = new Map<string, number>();
  for (const s of stock ?? []) {
    const id = s.id_variante as string;
    stockPorVariante.set(id, (stockPorVariante.get(id) ?? 0) + ((s.cantidad as number) ?? 0));
  }

  // ===== Ventas de los últimos 90 días =====
  const renglones = (await renglonesDeMarca(sesion.idMarca, hace90, hoyISO)).filter((r) => r.estado === "PAGADA");

  const unidades28 = new Map<string, number>();
  const ultimaVenta = new Map<string, string>();
  const montoMes = new Map<string, number>();
  const unidadesMes = new Map<string, number>();

  for (const r of renglones) {
    const dia = diaArgentina(r.fecha);
    if (dia >= hace28) unidades28.set(r.idVariante, (unidades28.get(r.idVariante) ?? 0) + r.cantidad);
    const previa = ultimaVenta.get(r.idVariante);
    if (!previa || dia > previa) ultimaVenta.set(r.idVariante, dia);
    if (dia >= desdeMes) {
      montoMes.set(r.idVariante, (montoMes.get(r.idVariante) ?? 0) + r.monto);
      unidadesMes.set(r.idVariante, (unidadesMes.get(r.idVariante) ?? 0) + r.cantidad);
    }
  }

  // ===== Ranking del mes =====
  const ranking: ProductoRanking[] = [...montoMes.entries()]
    .map(([id, monto]) => ({
      producto: infoVariante.get(id)?.nombre ?? "Producto",
      monto,
      unidades: unidadesMes.get(id) ?? 0,
    }))
    .sort((a, b) => b.monto - a.monto)
    .slice(0, 6);

  // ===== Desde cuándo pudo venderse cada uno =====
  // «Sin vender» se cuenta desde que abrió el local (la primera venta) o desde
  // que entró ese producto, lo que sea más tarde. Antes, sin ninguna venta, se
  // decía «más de 90 días» al día siguiente de abrir (Animalfit, 2026-11-11).
  const { data: primeraVenta } = await supabase.from("ventas").select("fecha").eq("estado", "PAGADA").order("fecha", { ascending: true }).limit(1);
  const apertura = ((primeraVenta?.[0]?.fecha as string | undefined) ?? `${hoyISO}T12:00:00Z`).slice(0, 10);
  const { data: entradas } = idsVariante.length
    ? await supabase.from("movimientos_stock").select("id_variante, fecha").in("id_variante", idsVariante).gt("cantidad", 0).order("fecha", { ascending: true }).range(0, 4999)
    : { data: [] };
  const entroEl = new Map<string, string>();
  for (const m of entradas ?? []) if (!entroEl.has(m.id_variante as string)) entroEl.set(m.id_variante as string, (m.fecha as string).slice(0, 10));
  const diasDesde = (dia: string) => Math.max(0, Math.round((hoy.getTime() - new Date(`${dia}T12:00:00Z`).getTime()) / DIA_MS));

  // ===== Alertas =====
  const alertas: AlertaStock[] = [];
  for (const [id, info] of infoVariante) {
    const enStock = stockPorVariante.get(id) ?? 0;
    const porSemana = (unidades28.get(id) ?? 0) / 4;
    const ultima = ultimaVenta.get(id) ?? null;
    const entro = entroEl.get(id);
    const disponibleDesde = entro && entro > apertura ? entro : apertura;
    // Sin ventas: los días que lleva en góndola con el local abierto.
    const diasSinVender = diasDesde(ultima ?? disponibleDesde);

    if (enStock <= 0) continue; // sin stock no hay nada que avisar acá

    if (porSemana > 0) {
      const diasCobertura = Math.floor((enStock / porSemana) * 7);
      if (diasCobertura <= 14) {
        alertas.push({
          producto: info.nombre,
          stock: enStock,
          porSemana: Math.round(porSemana * 10) / 10,
          diasCobertura,
          diasSinVender,
          inmovilizado: 0,
          nivel: diasCobertura <= 7 ? "CRITICO" : "AVISO",
        });
      }
      continue;
    }

    // Sin ventas en 4 semanas, con el local abierto, y con mercadería en góndola: está frenado.
    if (diasSinVender >= 30) {
      alertas.push({
        producto: info.nombre,
        stock: enStock,
        porSemana: 0,
        diasCobertura: null,
        diasSinVender,
        inmovilizado: enStock * info.precio,
        nivel: "FRENADO",
      });
    }
  }

  const orden = { CRITICO: 0, AVISO: 1, FRENADO: 2 };
  alertas.sort((a, b) => {
    if (orden[a.nivel] !== orden[b.nivel]) return orden[a.nivel] - orden[b.nivel];
    if (a.nivel === "FRENADO") return b.inmovilizado - a.inmovilizado;
    return (a.diasCobertura ?? 99) - (b.diasCobertura ?? 99);
  });

  // ===== Qué conviene hacer =====
  // Cada acción dice cuánto cuesta no hacerla: es lo que la vuelve una tarea
  // y no un dato más.
  const acciones: AccionSugerida[] = [];

  const critico = alertas.find((a) => a.nivel === "CRITICO");
  if (critico) {
    const precio = [...infoVariante.values()].find((v) => v.nombre === critico.producto)?.precio ?? 0;
    const perdida = Math.round(critico.porSemana * 2 * precio);
    acciones.push({
      titulo: `Reponé ${critico.producto}`,
      detalle:
        `Quedan ${critico.stock} unidades y se venden ${critico.porSemana} por semana: alcanza para ` +
        `${critico.diasCobertura} días.` + (perdida > 0 ? ` Quedarte sin stock dos semanas son unos $${perdida.toLocaleString("es-AR")} que dejás de vender.` : ""),
      nivel: "URGENTE",
      icono: "🔥",
    });
  }

  const frenado = alertas.find((a) => a.nivel === "FRENADO");
  if (frenado) {
    acciones.push({
      titulo: `Decidí qué hacer con ${frenado.producto}`,
      detalle:
        `${frenado.diasSinVender} días sin vender, con ` +
        `${frenado.stock} unidades ocupando góndola` +
        (frenado.inmovilizado > 0 ? `: son $${Math.round(frenado.inmovilizado).toLocaleString("es-AR")} inmovilizados.` : "."),
      nivel: "MEDIA",
      icono: "🐢",
    });
  }

  if (ranking.length >= 2) {
    const porUnidades = [...ranking].sort((a, b) => b.unidades - a.unidades)[0];
    if (porUnidades && porUnidades.producto !== ranking[0].producto && porUnidades.unidades > ranking[0].unidades * 2) {
      acciones.push({
        titulo: `${porUnidades.producto} es tu producto de mayor rotación`,
        detalle:
          `Vende ${porUnidades.unidades} unidades contra ${ranking[0].unidades} de ${ranking[0].producto}, ` +
          `pero factura menos. Es el que más gente lleva: sirve para hacer conocer la marca.`,
        nivel: "BUENA",
        icono: "📈",
      });
    }
  }

  return { ranking, alertas: alertas.slice(0, 6), acciones };
}

// ===================== PLAN GOLD: inteligencia =====================

export type GoldPortal = {
  /** Al ritmo del mes, cuánto cerraría. null si es muy temprano para decirlo. */
  proyeccion: number | null;
  /** Unidades por hora del día, de las últimas 8 semanas. */
  porHora: { hora: number; unidades: number }[];
  horaPico: number | null;
  /** Unidades por día de la semana, de las últimas 8 semanas. */
  porDia: { dia: string; unidades: number }[];
  /** El día que más vende. Null si todavía no vendió nada. */
  diaPico: string | null;
  porSucursal: { local: string; monto: number; unidades: number; porcentaje: number }[];
  /**
   * Comparación contra el resto de las marcas. Siempre agregada y anónima, y
   * solo si hay suficientes marcas como para que el promedio no delate a
   * ninguna en particular.
   */
  benchmark: { rotacion: number; promedio: number; posicion: number; marcas: number } | null;
  /** Ideas para vender más, cada una con el dato que la respalda. */
  ideas: { rotulo: string; titulo: string; detalle: string }[];
};

/** Mínimo de marcas en la comparación: con menos, el promedio delata al vecino. */
const MINIMO_PARA_COMPARAR = 4;

/** La semana arranca el lunes. `clave` es como la abrevia es-AR. */
const ORDEN_DIAS = [
  { clave: "lun", etiqueta: "Lun" },
  { clave: "mar", etiqueta: "Mar" },
  { clave: "mié", etiqueta: "Mié" },
  { clave: "jue", etiqueta: "Jue" },
  { clave: "vie", etiqueta: "Vie" },
  { clave: "sáb", etiqueta: "Sáb" },
  { clave: "dom", etiqueta: "Dom" },
];

export async function goldPortal(): Promise<GoldPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const hoyISO = fechaHoraArgentina().fecha;
  const hoy = new Date(`${hoyISO}T12:00:00Z`);
  const desdeMes = inicioDeMes(hoyISO);
  const hace56 = new Date(hoy.getTime() - 56 * DIA_MS).toISOString().slice(0, 10);
  const hace30 = new Date(hoy.getTime() - 30 * DIA_MS).toISOString().slice(0, 10);

  const [renglonesMes, renglonesLargos] = await Promise.all([
    renglonesDeMarca(sesion.idMarca, desdeMes, hoyISO),
    renglonesDeMarca(sesion.idMarca, hace56, hoyISO),
  ]);
  const pagadasMes = renglonesMes.filter((r) => r.estado === "PAGADA");
  const pagadasLargas = renglonesLargos.filter((r) => r.estado === "PAGADA");

  // ===== Proyección =====
  const brutoMes = pagadasMes.reduce((a, r) => a + r.monto, 0);
  const diaDeHoy = Number(hoyISO.slice(8, 10));
  const diasDelMes = new Date(Number(hoyISO.slice(0, 4)), Number(hoyISO.slice(5, 7)), 0).getDate();
  // Antes del día 5 la proyección es puro ruido: un solo día bueno la
  // dispara y queda en ridículo.
  const proyeccion = diaDeHoy >= 5 && brutoMes > 0 ? (brutoMes / diaDeHoy) * diasDelMes : null;

  // ===== Por hora =====
  const horas = new Map<number, number>();
  for (const r of pagadasLargas) {
    const hora = Number(
      new Date(r.fecha).toLocaleString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hour: "2-digit",
        hour12: false,
      })
    );
    if (!Number.isFinite(hora)) continue;
    horas.set(hora, (horas.get(hora) ?? 0) + r.cantidad);
  }
  const porHora = [...horas.entries()]
    .map(([hora, unidades]) => ({ hora, unidades }))
    .sort((a, b) => a.hora - b.hora);
  const horaPico = porHora.length ? porHora.reduce((a, b) => (b.unidades > a.unidades ? b : a)).hora : null;

  // ===== Por día de la semana =====
  // Al lado de las horas porque son la misma pregunta partida en dos: la hora
  // dice a qué rato del día conviene estar, el día dice cuál. Una promo se
  // decide con las dos juntas, no con una.
  //
  // La semana arranca el lunes, que es como se lee acá. Se cuenta en la misma
  // ventana de 8 semanas que las horas.
  const dias = new Map<number, number>();
  for (const r of pagadasLargas) {
    const dia = new Date(r.fecha).toLocaleDateString("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires",
      weekday: "short",
    });
    const i = ORDEN_DIAS.findIndex((d) => dia.toLowerCase().startsWith(d.clave));
    if (i < 0) continue;
    dias.set(i, (dias.get(i) ?? 0) + r.cantidad);
  }
  const porDia = ORDEN_DIAS.map((d, i) => ({ dia: d.etiqueta, unidades: dias.get(i) ?? 0 }));
  const diaPico = porDia.reduce((a, b) => (b.unidades > a.unidades ? b : a), porDia[0]);

  // ===== Por sucursal =====
  const locales = new Map<string, { monto: number; unidades: number }>();
  for (const r of pagadasMes) {
    const actual = locales.get(r.idLocal) ?? { monto: 0, unidades: 0 };
    actual.monto += r.monto;
    actual.unidades += r.cantidad;
    locales.set(r.idLocal, actual);
  }
  const { data: nombresLocal } = locales.size
    ? await supabase.from("locales").select("id_local, nombre").in("id_local", [...locales.keys()])
    : { data: [] };
  const nombrePorLocal = new Map((nombresLocal ?? []).map((l) => [l.id_local as string, l.nombre as string]));
  const totalLocales = [...locales.values()].reduce((a, l) => a + l.monto, 0);
  const porSucursal = [...locales.entries()]
    .map(([id, v]) => ({
      local: nombrePorLocal.get(id) ?? "Sucursal",
      monto: v.monto,
      unidades: v.unidades,
      porcentaje: totalLocales > 0 ? (v.monto / totalLocales) * 100 : 0,
    }))
    .sort((a, b) => b.monto - a.monto);

  // ===== Benchmark: rotación propia contra el resto =====
  // Rotación = unidades vendidas en 30 días sobre unidades en stock. Se
  // calcula igual para todas y solo se devuelve el agregado: nunca sale de
  // acá el dato de una marca identificable.
  let benchmark: GoldPortal["benchmark"] = null;
  {
    const { data: marcas } = await supabase
      .from("marcas")
      .select("id_marca")
      .eq("estado", "ACTIVA")
      .eq("tipo_comercializacion", "CONSIGNACION");

    if ((marcas ?? []).length >= MINIMO_PARA_COMPARAR) {
      const { data: prods } = await supabase.from("productos").select("id_producto, id_marca").eq("estado", "ACTIVO");
      const marcaPorProducto = new Map((prods ?? []).map((p) => [p.id_producto as string, p.id_marca as string]));
      const { data: vars } = await supabase.from("variantes_producto").select("id_variante, id_producto").eq("estado", "ACTIVO");
      const marcaPorVariante = new Map(
        (vars ?? [])
          .map((v) => [v.id_variante as string, marcaPorProducto.get(v.id_producto as string)])
          .filter((p): p is [string, string] => Boolean(p[1]))
      );

      const { data: stockTodo } = await supabase.from("stock").select("id_variante, cantidad");
      const stockPorMarca = new Map<string, number>();
      for (const s of stockTodo ?? []) {
        const m = marcaPorVariante.get(s.id_variante as string);
        if (m) stockPorMarca.set(m, (stockPorMarca.get(m) ?? 0) + ((s.cantidad as number) ?? 0));
      }

      const { data: ventas30 } = await supabase
        .from("ventas")
        .select("id_venta")
        .eq("estado", "PAGADA")
        .gte("fecha", `${hace30}T00:00:00`);
      const ids30 = (ventas30 ?? []).map((v) => v.id_venta as string);
      const { data: det30 } = ids30.length
        ? await supabase.from("detalle_ventas").select("id_marca, cantidad").in("id_venta", ids30)
        : { data: [] };
      const vendidoPorMarca = new Map<string, number>();
      for (const d of det30 ?? []) {
        const m = d.id_marca as string | null;
        if (m) vendidoPorMarca.set(m, (vendidoPorMarca.get(m) ?? 0) + ((d.cantidad as number) ?? 0));
      }

      // Solo entran marcas con stock: sin mercadería la rotación no existe.
      const rotaciones = (marcas ?? [])
        .map((m) => {
          const id = m.id_marca as string;
          const enStock = stockPorMarca.get(id) ?? 0;
          if (enStock <= 0) return null;
          return { id, rotacion: (vendidoPorMarca.get(id) ?? 0) / enStock };
        })
        .filter((r): r is { id: string; rotacion: number } => r !== null);

      const propia = rotaciones.find((r) => r.id === sesion.idMarca);
      if (propia && rotaciones.length >= MINIMO_PARA_COMPARAR) {
        const ordenadas = [...rotaciones].sort((a, b) => b.rotacion - a.rotacion);
        const promedio = rotaciones.reduce((a, r) => a + r.rotacion, 0) / rotaciones.length;
        benchmark = {
          rotacion: propia.rotacion,
          promedio,
          posicion: ordenadas.findIndex((r) => r.id === sesion.idMarca) + 1,
          marcas: rotaciones.length,
        };
      }
    }
  }

  // ===== Ideas para vender más =====
  // Cada una se apoya en un dato verificable de la propia marca. Nada de
  // impactos estimados: si el número no se cumple, se pierde la confianza
  // que el resto del tablero construye.
  const ideas: GoldPortal["ideas"] = [];

  // Qué se lleva la gente junto con el producto más vendido.
  const nombres = await nombresDeVariante([...new Set(pagadasLargas.map((r) => r.idVariante))]);
  const unidadesPorVariante = new Map<string, number>();
  for (const r of pagadasLargas) unidadesPorVariante.set(r.idVariante, (unidadesPorVariante.get(r.idVariante) ?? 0) + r.cantidad);
  const estrella = [...unidadesPorVariante.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  if (estrella) {
    const ventasConEstrella = new Set(pagadasLargas.filter((r) => r.idVariante === estrella).map((r) => r.idVenta));
    const acompanantes = new Map<string, number>();
    for (const r of pagadasLargas) {
      if (r.idVariante === estrella || !ventasConEstrella.has(r.idVenta)) continue;
      const ventasDelAcompanante = acompanantes.get(r.idVariante) ?? 0;
      acompanantes.set(r.idVariante, ventasDelAcompanante + 1);
    }
    const mejor = [...acompanantes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (mejor && ventasConEstrella.size >= 5) {
      const pct = Math.round((mejor[1] / ventasConEstrella.size) * 100);
      if (pct >= 15) {
        ideas.push({
          rotulo: "Combo natural",
          titulo: `Armá un pack de ${nombres.get(estrella) ?? "tu producto estrella"} con ${nombres.get(mejor[0]) ?? "el acompañante"}`,
          detalle: `El ${pct}% de quienes compran el primero se llevan también el segundo en la misma venta. Juntos en un pack, se deciden más rápido.`,
        });
      }
    }
  }

  if (horaPico !== null && porHora.length >= 4) {
    const total = porHora.reduce((a, h) => a + h.unidades, 0);
    const enPico = porHora.find((h) => h.hora === horaPico)?.unidades ?? 0;
    const pct = total > 0 ? Math.round((enPico / total) * 100) : 0;
    ideas.push({
      rotulo: "Horario",
      titulo: `Concentrá tus promos alrededor de las ${horaPico} h`,
      detalle: `Es tu hora de mayor venta: ahí se mueve el ${pct}% de tus unidades. Es cuando más gente está frente a tu góndola.`,
    });
  }

  if (porSucursal.length >= 2) {
    const [primera, segunda] = porSucursal;
    if (primera.porcentaje - segunda.porcentaje > 25) {
      ideas.push({
        rotulo: "Sucursales",
        titulo: `Tu marca rinde mucho más en ${primera.local}`,
        detalle: `Concentra el ${primera.porcentaje.toFixed(0)}% de tus ventas contra el ${segunda.porcentaje.toFixed(0)}% de ${segunda.local}. Vale revisar cómo está exhibida allá.`,
      });
    }
  }

  return {
    proyeccion,
    porHora,
    horaPico,
    porDia,
    diaPico: diaPico && diaPico.unidades > 0 ? diaPico.dia : null,
    porSucursal,
    benchmark,
    ideas,
  };
}

export type LiquidacionPortal = {
  idLiquidacion: string;
  periodo: string;
  neto: number;
  estado: string;
  fechaPago: string | null;
};

export async function liquidacionesPortal(): Promise<LiquidacionPortal[]> {
  const sesion = await sesionDelPortal();
  if (!sesion) return [];

  const supabase = getSupabaseServerClient();
  const { data } = await supabase
    .from("liquidaciones")
    .select("id_liquidacion, fecha_desde, fecha_hasta, neto_a_transferir, estado, fecha_pago")
    .eq("id_marca", sesion.idMarca)
    .order("fecha_hasta", { ascending: false })
    .limit(6);

  return (data ?? []).map((l) => ({
    idLiquidacion: l.id_liquidacion as string,
    periodo: `${(l.fecha_desde as string) ?? ""} al ${(l.fecha_hasta as string) ?? ""}`,
    neto: (l.neto_a_transferir as number) ?? 0,
    estado: (l.estado as string) ?? "PENDIENTE",
    fechaPago: (l.fecha_pago as string) ?? null,
  }));
}

export type DetalleLiquidacionPortal = {
  periodo: string;
  /** EN_CURSO: el mes que todavía no se cerró. */
  estado: "PAGADA" | "PENDIENTE" | "EN_CURSO";
  fechaPago: string | null;
  /** Lo que se le transfirió de verdad (puede incluir ajustes de la liquidación). Null si no se cerró. */
  transferido: number | null;
  lineas: LineaVentaMarca[];
  resumen: {
    bruto: number;
    comisionWiigo: number;
    ivaComision: number;
    costoCobro: number;
    impCreditos: number;
    retenciones: number;
    impDebitos: number;
    programaProfesionales: number;
    neto: number;
  };
  /** Cuánto le quedó con cada forma de pago ("Efectivo", "QR · Débito", "Posnet · Crédito"…). */
  porMedio: { medio: string; bruto: number; neto: number; ventas: number }[];
};

/**
 * El detalle de una liquidación, venta por venta, con todo lo que se le restó
 * (Gonzalo, 2026-11-04: «que figure todo el detalle de su venta con lo que le
 * resto»). Sin id: el mes en curso, provisorio. Solo de la marca de la sesión.
 */
export async function detalleLiquidacionPortal(idLiquidacion: string | null): Promise<DetalleLiquidacionPortal | { error: string }> {
  const sesion = await sesionDelPortal();
  if (!sesion) return { error: "Volvé a entrar al portal." };
  const supabase = getSupabaseServerClient();

  let lineas: Awaited<ReturnType<typeof calcularRendicion>>["lineas"];
  let periodo: string;
  let estado: DetalleLiquidacionPortal["estado"];
  let fechaPago: string | null = null;
  let transferido: number | null = null;
  try {
    if (idLiquidacion) {
      const { data: liq } = await supabase
        .from("liquidaciones")
        .select("id_liquidacion, id_marca, fecha_desde, fecha_hasta, neto_a_transferir, estado, fecha_pago")
        .eq("id_liquidacion", idLiquidacion)
        .eq("id_marca", sesion.idMarca)
        .maybeSingle();
      if (!liq) return { error: "No encontramos esa liquidación." };
      lineas = (await detalleLiquidacion(liq.id_liquidacion as string)).lineas;
      periodo = `${(liq.fecha_desde as string) ?? ""} al ${(liq.fecha_hasta as string) ?? ""}`;
      estado = liq.estado === "PAGADA" ? "PAGADA" : "PENDIENTE";
      fechaPago = (liq.fecha_pago as string | null) ?? null;
      transferido = Number(liq.neto_a_transferir ?? 0);
    } else {
      const hoy = fechaHoraArgentina().fecha;
      lineas = (await calcularRendicion(sesion.idMarca, inicioDeMes(hoy), hoy)).lineas;
      periodo = `${inicioDeMes(hoy)} al ${hoy}`;
      estado = "EN_CURSO";
    }
  } catch {
    return { error: "No se pudo cargar el detalle. Probá de nuevo en un rato." };
  }

  const r2 = (v: number) => Math.round(v * 100) / 100;
  const suma = (k: keyof (typeof lineas)[number]) => r2(lineas.reduce((t, l) => t + (Number(l[k]) || 0), 0));
  const grupos = new Map<string, { medio: string; bruto: number; neto: number; ventas: Set<number> }>();
  for (const l of lineas) {
    const medio = etiquetaPago(l.medioPago, l.formaPagoMp);
    const g = grupos.get(medio) ?? { medio, bruto: 0, neto: 0, ventas: new Set<number>() };
    g.bruto += l.ventaBruta;
    g.neto += l.netoARendir;
    g.ventas.add(l.numeroVenta);
    grupos.set(medio, g);
  }

  return {
    periodo,
    estado,
    fechaPago,
    transferido,
    lineas: mapearLineasParaPortal(lineas),
    resumen: {
      bruto: suma("ventaBruta"),
      comisionWiigo: suma("comisionWiigo"),
      ivaComision: suma("ivaComision"),
      costoCobro: suma("feeMp"),
      impCreditos: suma("impCreditos"),
      retenciones: suma("sircreb"),
      impDebitos: suma("impDebitos"),
      programaProfesionales: suma("programaProfesionales"),
      neto: suma("netoARendir"),
    },
    porMedio: [...grupos.values()]
      .map((g) => ({ medio: g.medio, bruto: r2(g.bruto), neto: r2(g.neto), ventas: g.ventas.size }))
      .sort((a, b) => (b.bruto > 0 ? b.neto / b.bruto : 0) - (a.bruto > 0 ? a.neto / a.bruto : 0)),
  };
}

// ===================== Mis tareas =====================

/**
 * El evento más cercano sobre el que la marca todavía puede decidir algo.
 *
 * Solo dos casos cuentan: una invitación sin contestar, o un evento abierto
 * donde todavía no está. Un feriado no es una tarea, y un evento al que ya se
 * anotó tampoco: si apareciera, la lista nunca se vaciaría.
 */
async function proximoEventoPendiente(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  idMarca: string
): Promise<{ nombre: string; dias: number; invitada: boolean } | null> {
  const hoy = fechaHoraArgentina().fecha;

  const { data: eventos } = await supabase
    .from("eventos")
    .select("id_evento, nombre, fecha_desde, alcance, estado")
    .eq("estado", "PUBLICADO")
    .gte("fecha_hasta", hoy)
    .neq("alcance", "AVISO")
    .order("fecha_desde", { ascending: true })
    .limit(12);

  const ids = (eventos ?? []).map((e) => e.id_evento as string);
  if (ids.length === 0) return null;

  const { data: mias } = await supabase
    .from("eventos_marcas")
    .select("id_evento, estado")
    .eq("id_marca", idMarca)
    .in("id_evento", ids);
  const estadoPorEvento = new Map((mias ?? []).map((p) => [p.id_evento as string, p.estado as string]));

  for (const e of eventos ?? []) {
    const mio = estadoPorEvento.get(e.id_evento as string);
    const invitada = mio === "INVITADA";
    const abiertoSinAnotarse = !mio && e.alcance === "ABIERTO";
    if (!invitada && !abiertoSinAnotarse) continue;

    return {
      nombre: (e.nombre as string) ?? "el próximo evento",
      dias: Math.max(0, diasHasta(e.fecha_desde as string, hoy)),
      invitada,
    };
  }
  return null;
}

export type Tarea = {
  id: string;
  /** FRENA: sin esto algo no pasa. VENDER: con esto vende más. */
  grupo: "FRENA" | "VENDER";
  cuantas: number;
  titulo: string;
  /** Por qué le importa a la marca, en una línea. */
  porque: string;
  accion: string;
  href: string;
};

export type PrimerPaso = {
  id: string;
  texto: string;
  hecho: boolean;
  href: string;
  /** «Faltan 17 de 86»: lo que le queda, para que no parezca que no hizo nada. */
  falta?: string;
};

export type TareasPortal = {
  tareas: Tarea[];
  /** Lo que ya está bien. Cerrar con esto es lo que hace querer vaciar el resto. */
  alDia: string[];
  pasos: PrimerPaso[];
  pasosHechos: number;
  /** El número del menú: cuántas cosas esperan algo de la marca. */
  pendientes: number;
};

/**
 * Todo lo que depende de la marca, en un solo lugar.
 *
 * Ordenado por consecuencia y no por tipo. Una lista plana de "pendientes" se
 * lee como deberes y se ignora; agrupada en "esto frena algo" y "esto te hace
 * vender más", cada línea dice qué le pasa si no lo hace.
 *
 * El bloque de al día no es relleno: cerrar con "en esto estás bien" es lo que
 * hace que quieran vaciar los otros dos.
 *
 * Lo que todavía no está acá es la sugerencia de reposición, que necesita
 * semanas de ventas para decir algo que no sea ruido. Entra cuando las haya.
 */
export async function misTareas(): Promise<TareasPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const { data: productos } = await supabase
    .from("productos")
    .select("id_producto, nombre, descripcion, imagen, precio_venta, subcategorias(nombre)")
    .eq("id_marca", sesion.idMarca)
    .eq("estado", "ACTIVO");

  const ids = (productos ?? []).map((p) => p.id_producto as string);

  const [costos, { data: fichas }, { data: rechazadas }, { data: liquidaciones }, { data: preciosPedidos }, sinCostoPedido] = await Promise.all([
    costosVigentes(supabase, sesion.idMarca),
    ids.length
      ? supabase
          .from("ficha_producto")
          .select("id_producto, kcal_100g, proteinas, carbohidratos, grasas, porcion, ingredientes")
          .in("id_producto", ids)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    // Solo las que todavía no volvió a mandar: una corregida ya no es tarea.
    rechazadasSinCorregir(supabase, sesion.idMarca).then((data) => ({ data })),
    supabase
      .from("liquidaciones")
      .select("fecha_hasta, estado")
      .eq("id_marca", sesion.idMarca)
      .eq("estado", "PAGADA")
      .order("fecha_hasta", { ascending: false })
      .limit(1),
    // Los precios que ya mandó y esperan aprobación: ese producto ya no le falta a ella.
    supabase.from("solicitudes_marca").select("id_producto").eq("id_marca", sesion.idMarca).eq("estado", "PENDIENTE"),
    marcaNoInformaCosto(supabase, sesion.idMarca).catch(() => false),
  ]);

  // Una ficha existe pero vacía cuenta como que falta: la fila se crea sola al
  // tocar cualquier otro campo del producto, así que su sola presencia no dice
  // nada.
  const conFicha = new Set(
    (fichas ?? [])
      .filter((f) =>
        [f.kcal_100g, f.proteinas, f.carbohidratos, f.grasas, f.porcion, f.ingredientes].some(
          (v) => v !== null && v !== undefined && v !== ""
        )
      )
      .map((f) => f.id_producto as string)
  );

  // El stock vive por variante: un producto con tres sabores son tres
  // renglones que hay que sumar antes de decir que está agotado.
  const { data: variantes } = ids.length
    ? await supabase.from("variantes_producto").select("id_variante, id_producto").in("id_producto", ids)
    : { data: [] };
  const productoDeVariante = new Map(
    (variantes ?? []).map((v) => [v.id_variante as string, v.id_producto as string])
  );
  const idsVariante = [...productoDeVariante.keys()];
  const { data: stock } = idsVariante.length
    ? await supabase.from("stock").select("id_variante, cantidad").in("id_variante", idsVariante)
    : { data: [] };
  const stockPorProducto = new Map<string, number>();
  for (const s of stock ?? []) {
    const idP = productoDeVariante.get(s.id_variante as string);
    if (idP) stockPorProducto.set(idP, (stockPorProducto.get(idP) ?? 0) + ((s.cantidad as number) ?? 0));
  }

  const lista = productos ?? [];
  const total = lista.length;
  // Si la marca eligió no informar el costo, no se le pide.
  const sinCosto = sinCostoPedido ? 0 : lista.filter((p) => !costos.get(p.id_producto as string)).length;
  const sinFoto = lista.filter((p) => !p.imagen).length;
  const sinDescripcion = lista.filter((p) => !((p.descripcion as string | null) ?? "").trim()).length;
  const subDe = (p: (typeof lista)[number]) => {
    const s = p.subcategorias as unknown as { nombre: string | null } | { nombre: string | null }[] | null;
    return (Array.isArray(s) ? s[0] : s)?.nombre ?? null;
  };
  const faltaFicha = (p: (typeof lista)[number]) =>
    !conFicha.has(p.id_producto as string) && !noLlevaFichaNutricional(p.nombre as string, subDe(p));
  const conFichaPedida = lista.filter((p) => !noLlevaFichaNutricional(p.nombre as string, subDe(p))).length;
  const sinFicha = lista.filter(faltaFicha).length;
  // La descripción y la información nutricional las carga WiiGo (Gonzalo,
  // 17/11: «esto ya se los hice yo a las marcas»), así que no se le piden a la
  // marca. Además se miraba solo productos.descripcion, y la que se carga es la
  // de la ficha (descripcion_publica): figuraban 83 sin descripción que la
  // tenían. Las cuentas quedan por si se vuelven a pedir.
  void conFichaPedida;
  void sinFicha;
  void sinDescripcion;
  const incompletos = lista.filter((p) => !p.imagen).length;
  const agotados = lista.filter((p) => (stockPorProducto.get(p.id_producto as string) ?? 0) === 0).length;
  const noAprobadas = (rechazadas ?? []).length;
  // Sin precio no se venden: no salen en el local y la caja no los cobra.
  // Los que ya tienen un pedido esperando aprobación no cuentan.
  const yaPidio = new Set((preciosPedidos ?? []).map((s) => s.id_producto as string | null).filter(Boolean));
  const sinPrecio = lista.filter((p) => !(((p.precio_venta as number | null) ?? 0) > 0) && !yaPidio.has(p.id_producto as string)).length;

  const tareas: Tarea[] = [];
  if (sinPrecio > 0) {
    tareas.push({
      id: "precios",
      grupo: "FRENA",
      cuantas: sinPrecio,
      titulo: sinPrecio === 1 ? "Un producto sin precio" : "Productos sin precio",
      porque: "Sin precio no se venden: no aparecen en el local y la caja no los puede cobrar. Mandanos el precio y lo aprobamos.",
      accion: "Poner precios",
      href: "/portal/cambios?ver=sin-precio",
    });
  }
  if (sinCosto > 0) {
    tareas.push({
      id: "costos",
      // No frena nada: la liquidación no usa el costo de la marca. Antes
      // decía que sin costo quedaban afuera del pago, y no era cierto.
      grupo: "VENDER",
      cuantas: sinCosto,
      titulo: sinCosto === 1 ? "Un producto sin tu costo informado" : "Productos sin tu costo informado",
      porque: "Sin tu costo no ves cuánto ganás de verdad con cada venta. Lo ves solo vos y WiiGo, nunca un cliente.",
      accion: "Cargar costos",
      href: "/portal/productos",
    });
  }
  if (noAprobadas > 0) {
    tareas.push({
      id: "rechazadas",
      grupo: "FRENA",
      cuantas: noAprobadas,
      titulo: noAprobadas === 1 ? "Una solicitud que no se aprobó" : "Solicitudes que no se aprobaron",
      porque: "Tienen el motivo escrito. Corregilas y volvé a mandarlas sin cargar todo de nuevo.",
      accion: "Ver el motivo",
      // Directo a la lista de las no aprobadas, no a todos los productos.
      href: "/portal/cambios?ver=rechazadas",
    });
  }
  if (incompletos > 0) {
    tareas.push({
      id: "fichas",
      grupo: "VENDER",
      cuantas: incompletos,
      titulo: incompletos === 1 ? "Un producto sin foto" : "Productos sin foto",
      porque: "Se venden igual, pero sin foto se muestran últimos en el tótem y no aparecen en el Asesor.",
      accion: "Subir fotos",
      href: "/portal/cambios?ver=sin-foto",
    });
  }
  if (agotados > 0) {
    tareas.push({
      id: "agotados",
      grupo: "VENDER",
      cuantas: agotados,
      titulo: agotados === 1 ? "Un producto agotado en góndola" : "Productos agotados en góndola",
      porque: "Se vendieron todos. Cada día sin stock es una venta que no pasa.",
      accion: "Proponer un envío",
      href: "/portal/productos",
    });
  }

  // El evento más cercano sobre el que todavía puede hacer algo. Va acá y no
  // solo en el calendario porque enterarse tarde de un Black Friday es
  // exactamente el problema que el calendario viene a resolver: si no entra a
  // esa pantalla, no se entera igual.
  const evento = await proximoEventoPendiente(supabase, sesion.idMarca);
  if (evento) {
    tareas.push({
      id: "evento",
      grupo: "VENDER",
      cuantas: evento.dias,
      titulo:
        evento.dias === 1
          ? `Mañana: ${evento.nombre}`
          : `Días para ${evento.nombre}`,
      porque: evento.invitada
        ? "Te invitamos y todavía no contestaste. Si entrás, conviene llegar con stock."
        : "Todavía podés anotarte. Si entrás, conviene llegar con stock.",
      accion: evento.invitada ? "Ver la invitación" : "Quiero participar",
      href: "/portal/calendario",
    });
  }

  // El canon del mes (20/11): primera en la lista hasta que Gonzalo registra el pago.
  const { cargos: cargosCuenta } = await cuentaDeMarca(supabase, sesion.idMarca, fechaHoraArgentina().fecha).catch(() => ({ cargos: [] as Awaited<ReturnType<typeof cuentaDeMarca>>["cargos"] }));
  const canon = cargosCuenta.find((c) => c.esAbono && c.estado !== "PAGADO");
  if (canon) {
    const debe = canon.importe - canon.pagado;
    tareas.unshift({
      id: "canon",
      grupo: "FRENA",
      cuantas: 1,
      titulo: `Pagar el ${canon.concepto.replace(/ \(.*\)$/, "").replace(/^Canon/, "canon")}: $${Math.round(debe).toLocaleString("es-AR")}`,
      porque:
        canon.estado === "VENCIDO"
          ? `Venció el ${fechaLarga(canon.vence)}. Pedile a Gonzalo los datos para transferir.`
          : `Se paga del 1 al ${fechaLarga(canon.vence)}. Pedile a Gonzalo los datos para transferir. Cuando nos llega, se tilda sola.`,
      accion: "Ver el detalle",
      href: "/portal",
    });
  }

  const alDia: string[] = [];
  if (!canon && cargosCuenta.some((c) => c.esAbono)) alDia.push("Tu canon está pagado");
  if (total > 0 && sinPrecio === 0) alDia.push("Todos tus productos tienen precio");
  if (total > 0 && sinCosto === 0 && !sinCostoPedido) alDia.push("Todos tus productos tienen el costo cargado");
  if (total > 0 && incompletos === 0) alDia.push("Todos tus productos tienen foto");
  if (total > 0 && agotados === 0) alDia.push("No tenés ningún producto agotado");
  if (noAprobadas === 0) alDia.push("No tenés solicitudes rechazadas por corregir");
  const ultima = (liquidaciones ?? [])[0];
  if (ultima) alDia.push(`Última liquidación cobrada: ${(ultima.fecha_hasta as string) ?? ""}`);

  // Los cuatro pasos salen de datos reales, no de un "ya lo viste" guardado en
  // algún lado: lo que importa no es que hayan mirado la pantalla, es que el
  // producto esté cargado.
  // Lo que le falta de cada paso, contado: «Faltan 17 de 86».
  const falta = (n: number, de: number) => (n > 0 && n < de ? `Faltan ${n} de ${de}` : undefined);
  const pasos: PrimerPaso[] = [
    {
      id: "precio",
      texto: "Poné precio a todos tus productos",
      hecho: total > 0 && sinPrecio === 0,
      href: "/portal/cambios?ver=sin-precio",
      falta: falta(sinPrecio, total),
    },
    // El costo, solo a las marcas que lo informan.
    ...(sinCostoPedido
      ? []
      : [
          {
            id: "costo",
            texto: "Cargá el costo de tus productos",
            hecho: total > 0 && sinCosto === 0,
            href: "/portal/productos",
            falta: falta(sinCosto, total),
          },
        ]),
    {
      id: "foto",
      texto: "Subí una foto a cada producto",
      hecho: total > 0 && sinFoto === 0,
      href: "/portal/cambios?ver=sin-foto",
      falta: falta(sinFoto, total),
    },
    // «Escribí la descripción» y «Completá la información nutricional» ya no
    // son pasos de la marca: las carga WiiGo (17/11).
  ];

  return {
    tareas,
    alDia,
    pasos,
    pasosHechos: pasos.filter((p) => p.hecho).length,
    pendientes: tareas.length,
  };
}

// ===================== La bienvenida =====================

export type ParteBienvenida = {
  etiqueta: string;
  monto: number;
  porcentaje: number;
  color: string;
  /** El renglón que es la respuesta: va destacado y al final. */
  fuerte?: boolean;
};

export type BienvenidaPortal = {
  nombreMarca: string;
  local: string | null;
  productos: number;
  /** Un producto suyo, para que el reparto no sea un ejemplo inventado. */
  ejemplo: {
    nombre: string;
    precio: number;
    /** Lo que va al centro de la dona. */
    resultado: number;
    etiquetaResultado: string;
    /** Con el costo cargado, el resultado es ganancia; sin él, solo el giro. */
    hayCosto: boolean;
    partes: ParteBienvenida[];
  } | null;
  /** Sin precio no se venden: es lo primero que tiene que cargar. */
  sinPrecio: number;
  sinCosto: number;
  sinFoto: number;
  sinFicha: number;
};

/**
 * Los números que necesita la bienvenida, de esa marca y no de un folleto.
 *
 * "De tus $38.900 te quedan $33.859" convence; "de $100 te quedan $87" se lee
 * como publicidad y no lo cree nadie. Por eso el ejemplo es un producto suyo
 * de verdad — el más caro, que es el que mejor conocen.
 *
 * El reparto se muestra pagando con tarjeta, que es el caso más común y
 * también el peor para la marca: mostrar el mejor y que después les llegue
 * menos es la forma más rápida de perder la confianza que esta pantalla
 * justamente viene a construir.
 */
export async function bienvenidaPortal(): Promise<BienvenidaPortal | null> {
  const sesion = await sesionDelPortal();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const [{ data: productos }, { data: locales }, costos, marca, tasas] = await Promise.all([
    supabase
      .from("productos")
      .select("id_producto, nombre, descripcion, imagen, precio_venta")
      .eq("id_marca", sesion.idMarca)
      .eq("estado", "ACTIVO"),
    supabase.from("locales").select("nombre, direccion").eq("estado", "ACTIVO").limit(2),
    costosVigentes(supabase, sesion.idMarca),
    condicionesDeMarca(supabase, sesion.idMarca),
    tasasGeneralesParaSimular(supabase),
  ]);
  if (!marca) return null;

  const lista = productos ?? [];
  const ids = lista.map((p) => p.id_producto as string);
  const { data: fichas } = ids.length
    ? await supabase
        .from("ficha_producto")
        .select("id_producto, kcal_100g, proteinas, carbohidratos, grasas, porcion, ingredientes")
        .in("id_producto", ids)
    : { data: [] as Record<string, unknown>[] };
  const conFicha = new Set(
    (fichas ?? [])
      .filter((f) =>
        [f.kcal_100g, f.proteinas, f.carbohidratos, f.grasas, f.porcion, f.ingredientes].some(
          (v) => v !== null && v !== undefined && v !== ""
        )
      )
      .map((f) => f.id_producto as string)
  );

  // Con costo cargado antes que sin él: la cuenta completa —incluida la
  // mercadería— es la que de verdad contesta "cuánto gano".
  const conPrecio = lista.filter((p) => ((p.precio_venta as number | null) ?? 0) > 0);
  const porPrecio = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    ((b.precio_venta as number) ?? 0) - ((a.precio_venta as number) ?? 0);
  const caro =
    conPrecio
      .filter((p) => (costos.get(p.id_producto as string)?.costo ?? 0) > 0)
      .sort(porPrecio)[0] ?? conPrecio.sort(porPrecio)[0];

  let ejemplo: BienvenidaPortal["ejemplo"] = null;
  if (caro) {
    const precio = (caro.precio_venta as number) ?? 0;
    const porMedio = simularMargen({
      precio,
      costo: costos.get(caro.id_producto as string)?.costo ?? null,
      marca,
      tasas,
    });
    const m = elPeorMedio(porMedio) ?? porMedio[0];
    if (m) {
      const pct = (v: number) => (precio > 0 ? (v / precio) * 100 : 0);
      const impuestos = m.impCreditos + m.impDebitos + m.sircreb;

      // El costo de la mercadería es una tajada más del precio, no algo que
      // pasa después. Puesto primero y con la ganancia al final, el renglón
      // de abajo es la respuesta a "cuánto gano" en vez de ser lo que WiiGo
      // le gira, que todavía tiene adentro lo que le costó fabricarlo.
      const hayCosto = m.costo != null && m.costo > 0 && m.leQueda != null;
      const descuentos: ParteBienvenida[] = [
        { etiqueta: "Comisión de WiiGo", monto: m.comisionWiigo, porcentaje: pct(m.comisionWiigo), color: "#bd8f3e" },
        { etiqueta: "IVA de esa comisión", monto: m.ivaComision, porcentaje: pct(m.ivaComision), color: "#ddc08a" },
        { etiqueta: "Cobro con tarjeta", monto: m.comisionMp, porcentaje: pct(m.comisionMp), color: "#7f9ab5" },
        { etiqueta: "Impuestos del cobro", monto: impuestos, porcentaje: pct(impuestos), color: "#b58578" },
      ];

      const partes: ParteBienvenida[] = hayCosto
        ? [
            { etiqueta: "Tu costo de la mercadería", monto: m.costo!, porcentaje: pct(m.costo!), color: "#9b9a8f" },
            ...descuentos,
            { etiqueta: "Te queda a vos", monto: m.leQueda!, porcentaje: pct(m.leQueda!), color: "#6d8058", fuerte: true },
          ]
        : [
            ...descuentos,
            { etiqueta: "Te transferimos", monto: m.leTransferimos, porcentaje: pct(m.leTransferimos), color: "#6d8058", fuerte: true },
          ];

      ejemplo = {
        nombre: (caro.nombre as string) ?? "Tu producto",
        precio,
        resultado: hayCosto ? m.leQueda! : m.leTransferimos,
        etiquetaResultado: hayCosto ? "te queda" : "te transferimos",
        hayCosto,
        partes: partes.filter((p) => p.monto > 0),
      };
    }
  }

  // Solo tiene sentido nombrar la sucursal cuando hay una: con varias, decir
  // una sola seria mentir sobre donde esta la mercaderia.
  const local =
    (locales ?? []).length === 1
      ? [(locales ?? [])[0].nombre as string, (locales ?? [])[0].direccion as string | null]
          .filter(Boolean)
          .join(", ")
      : null;

  return {
    nombreMarca: sesion.nombreMarca,
    local,
    productos: lista.length,
    ejemplo,
    sinPrecio: lista.filter((p) => !(((p.precio_venta as number | null) ?? 0) > 0)).length,
    // A la marca que eligió no informar el costo no se le pide.
    sinCosto: (await marcaNoInformaCosto(supabase, sesion.idMarca).catch(() => false))
      ? 0
      : lista.filter((p) => !costos.get(p.id_producto as string)).length,
    sinFoto: lista.filter((p) => !p.imagen).length,
    sinFicha: lista.filter((p) => !conFicha.has(p.id_producto as string)).length,
  };
}
