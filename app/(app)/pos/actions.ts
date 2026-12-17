"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { insertarRenglonesVenta } from "@/lib/costoAlVender";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import { turnoAbiertoDeLocal } from "@/app/(app)/turnos/actions";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { facturarAlAcreditarse, montoQuePideDni } from "@/lib/arca/config";
import {
  calcularBeneficioReferido,
  resolverCodigoProfesional,
  resolverReferidoVenta,
  cerrarReferidoVenta,
  registrarReferido,
  puntosExtraPorMonto,
  enlazarDetalleVenta,
  clienteYaCompro,
} from "@/lib/referidosProfesionales";
import { vinculoActivo, permisoCompras, cambiarPermisoCompras } from "@/lib/pacientesProfesional";
import { buscarProfesionalPorDni, verificarPinProfesional, calcularDescuentoCanje, registrarCanje, esProfesionalActivo } from "@/lib/canjesProfesionales";
import { calcularCanjePuntos, aplicarCanjePuntos, calcularPuntosGanados, type LineaPuntos } from "@/lib/puntosWiigo";
import { aplicarUsoSaldo, moverSaldo, saldoDe, validarVueltoAGuardar } from "@/lib/saldoFavor";
import { REDONDEO_MAXIMO } from "@/lib/redondeo";
import { quienCobra, validarVueltoEmpleado, faltaSqlVueltoEmpleado, AVISO_FALTA_SQL_VUELTO_EMPLEADO } from "@/lib/vueltoEmpleado";
import { crearOrdenQrMp } from "@/lib/mercadopago";
import { confirmarCobro, cancelarPedido } from "@/app/(app)/cobros-efectivo/actions";
import { descontarStockDeVenta } from "@/lib/stockVenta";
import { formaPagoPosnet, type MedioPagoVenta, type TarjetaPosnet } from "@/lib/formasPago";
import { tasaComisionCobro } from "@/lib/comisionCobro";
import { aplicarCombos, partirEnCombos } from "@/lib/combos";
import { traerCombos, productoDeVariantes } from "@/lib/combosServidor";
import QRCode from "qrcode";
import { mandarAlPosnet, revisarCobroPosnet, cancelarCobroPosnetDeVenta, type EstadoCobroPosnet } from "@/lib/navePosnet";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Los renglones a guardar: el `id_combo` va solo en los que entraron en un combo. */
function filasDeVenta(idVenta: string, itemsVenta: { idVariante: string; idMarca: string | null; cantidad: number; precioUnitario: number; subtotal: number; idCombo: string | null }[]) {
  return itemsVenta.map((i) => ({
    id_venta: idVenta,
    id_variante: i.idVariante,
    id_marca: i.idMarca,
    cantidad: i.cantidad,
    precio_unitario: i.precioUnitario,
    subtotal: i.subtotal,
    ...(i.idCombo ? { id_combo: i.idCombo } : {}),
  }));
}

async function usuarioActual() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return session?.nombre ?? null;
}

type ItemCarrito = { idVariante: string; idMarca: string | null; cantidad: number; precioUnitario: number };

// Autocompletar nombre al escribir el DNI, para que el empleado vea a
// quién le está cargando la venta antes de cobrar.
// Si es paciente de una profesional, también de quién y hasta cuándo: la
// caja le pone el código solo, así suma para ella aunque no lo diga.
export async function buscarClientePorDni(dni: string): Promise<{
  nombre: string;
  apellido: string | null;
  puntos: number;
  /** El vuelto guardado de otras compras (lib/saldoFavor.ts): se descuenta solo. */
  saldoFavor: number;
  profesional: {
    nombre: string;
    codigo: string | null;
    hasta: string;
    conBienvenida: boolean;
    /** Si dejó que ella vea sus compras; null si falta sql/profesionales-permiso-compras.sql. */
    comparteCompras: boolean | null;
  } | null;
} | null> {
  const dniLimpio = dni.trim();
  if (!dniLimpio) return null;

  const supabase = getSupabaseServerClient();
  const { data } = await supabase
    .from("clientes")
    .select("*")
    .eq("dni", dniLimpio)
    .maybeSingle();
  if (!data) return null;

  let profesional = null;
  const vinculo = await vinculoActivo(supabase, data.id_cliente as string);
  if (vinculo && vinculo !== "sin-tabla") {
    const [{ data: p }, { data: c }, comparte, yaCompro] = await Promise.all([
      supabase.from("profesionales").select("nombre, apellido, estado").eq("id_profesional", vinculo.idProfesional).maybeSingle(),
      supabase.from("codigos_profesionales").select("codigo").eq("id_profesional", vinculo.idProfesional).eq("estado", "ACTIVO").limit(1),
      permisoCompras(supabase, vinculo.idVinculo),
      clienteYaCompro(supabase, data.id_cliente as string),
    ]);
    if (p && p.estado === "ACTIVO") {
      profesional = {
        nombre: [p.nombre, p.apellido].filter(Boolean).join(" "),
        codigo: (c?.[0]?.codigo as string | undefined) ?? null,
        hasta: vinculo.hasta,
        // Una sola bienvenida por persona: solo en su primera compra en WiiGo.
        conBienvenida: !vinculo.bienvenidaUsada && !yaCompro,
        comparteCompras: comparte,
      };
    }
  }
  return {
    nombre: data.nombre as string,
    apellido: (data.apellido as string | null) ?? null,
    puntos: Number(data.puntos ?? 0),
    saldoFavor: Math.max(0, Number(data.saldo_favor ?? 0)),
    profesional,
  };
}

/**
 * El paciente le dice al cajero si acepta (o ya no) que su profesional vea lo
 * que compra en WiiGo. Se lo pregunta el cajero a él: es el lugar donde el
 * permiso lo da el paciente en persona.
 */
export async function permisoComprasCajaAction(dni: string, acepta: boolean): Promise<{ error: string | null }> {
  const dniLimpio = dni.trim();
  if (!dniLimpio) return { error: "Falta el DNI." };
  const supabase = getSupabaseServerClient();
  const { data: cliente } = await supabase.from("clientes").select("id_cliente").eq("dni", dniLimpio).maybeSingle();
  if (!cliente) return { error: "No encontré a ese cliente." };
  const vinculo = await vinculoActivo(supabase, cliente.id_cliente as string);
  if (!vinculo || vinculo === "sin-tabla") return { error: "No es paciente de ninguna profesional." };
  const r = await cambiarPermisoCompras(supabase, vinculo.idVinculo, acepta, "CAJA");
  if (r.error) return { error: "Todavía no se puede guardar el permiso: falta preparar el sistema." };
  return { error: null };
}

// Para que un profesional pueda pagar su propia compra con el saldo que
// acumuló vendiendo cada marca — se dispara con el mismo DNI de arriba.
export async function buscarProfesionalPorDniAction(dni: string) {
  const supabase = getSupabaseServerClient();
  return buscarProfesionalPorDni(supabase, dni);
}

// Confirmación en vivo mientras se escribe el código, igual que el DNI de
// arriba — sin esto el campo quedaba mudo y no se notaba si el código era
// válido hasta apretar Cobrar.
export async function buscarCodigoProfesionalAction(codigo: string): Promise<{ nombre: string | null; error: string | null }> {
  if (!codigo.trim()) return { nombre: null, error: null };
  const supabase = getSupabaseServerClient();
  const resuelto = await resolverCodigoProfesional(supabase, codigo);
  if (resuelto.error) return { nombre: null, error: resuelto.error };
  if (!resuelto.idProfesional) return { nombre: null, error: null };
  const { data } = await supabase
    .from("profesionales")
    .select("nombre, apellido")
    .eq("id_profesional", resuelto.idProfesional)
    .maybeSingle();
  return { nombre: data ? `${data.nombre}${data.apellido ? ` ${data.apellido}` : ""}` : null, error: null };
}

// Vista previa en vivo de cuánto descuento le da al CLIENTE el código de
// profesional (si la marca de esos productos eligió "Descuento en el
// momento" en vez de "Puntos extra") — separado de buscarCodigoProfesionalAction,
// que solo confirma el nombre. Sin esto el empleado no veía cambiar el total
// hasta después de cobrar, aunque venderPos ya calculaba el descuento bien.
// `dni` es el del comprador: una profesional no puede aplicarse a sí misma
// el código de descuento (ni el suyo ni el de otra) — ver venderPos.
export async function previsualizarDescuentoReferidoAction(
  codigo: string,
  items: { idMarca: string | null; cantidad: number; precioUnitario: number }[],
  dni?: string
): Promise<number> {
  if (!codigo.trim() || items.length === 0) return 0;
  const supabase = getSupabaseServerClient();
  const dniLimpio = dni?.trim() || null;
  const compradorEsProfesional = await esProfesionalActivo(supabase, dniLimpio);
  if (compradorEsProfesional) return 0;
  const { data: cliente } = dniLimpio ? await supabase.from("clientes").select("id_cliente").eq("dni", dniLimpio).maybeSingle() : { data: null };
  // Misma regla que al cobrar: el paciente tiene su beneficio solo la primera vez.
  const referido = await resolverReferidoVenta(supabase, { codigo, idCliente: (cliente?.id_cliente as string | undefined) ?? null, compradorEsProfesional: false });
  if (referido.error || !referido.idCodigo || !referido.conBeneficioCliente) return 0;
  const resultado = await calcularBeneficioReferido(
    supabase,
    items.map((i) => ({
      idProducto: null,
      idMarca: i.idMarca,
      cantidad: i.cantidad,
      precioUnitario: i.precioUnitario,
      importe: i.precioUnitario * i.cantidad,
    }))
  );
  return resultado.descuentoTotal;
}

// Para mostrarle al empleado, en vivo, cuánto puede cubrir el cliente con
// sus puntos WiiGo antes de cobrar (mismo criterio que el resto de las
// validaciones en vivo de esta pantalla).
export async function infoCanjePuntosAction(dni: string, montoAPagar: number, lineas: LineaPuntos[]) {
  const supabase = getSupabaseServerClient();
  const dniLimpio = dni.trim();
  if (!dniLimpio) return null;
  const { data: cliente } = await supabase.from("clientes").select("id_cliente").eq("dni", dniLimpio).maybeSingle();
  if (!cliente) return null;
  return calcularCanjePuntos(supabase, cliente.id_cliente, montoAPagar, lineas);
}

// Venta mostrador: en Efectivo el mismo empleado arma el pedido y cobra en
// el momento, no queda pendiente esperando a nadie. En Mercado Pago genera
// un QR (igual que el totem) y la venta queda PENDIENTE_PAGO hasta que el
// cliente paga desde su celular — la confirma sola el webhook, reusando
// confirmarCobro. Sirve tanto como venta asistida normal como respaldo si
// se cae la conexión de algún totem.
// `idVenta` viaja a la pantalla para que dispare los avisos a las marcas en
// un pedido aparte: ver lib/dispararAvisos.ts.
type ResultadoVenta = {
  idVenta: string;
  numero: number;
  total: number;
  /** Lo que se le da en mano (sin lo que quedó guardado en su cuenta). */
  vuelto: number;
  /** El vuelto que quedó en la cuenta del cliente (lib/saldoFavor.ts). */
  vueltoGuardado?: number;
  /** El vuelto que el cliente dejó, sin cuenta (28/11). */
  vueltoDejado?: number;
  /** El vuelto que el cajero le dio de su plata (lib/vueltoEmpleado.ts, 4/12). */
  vueltoEmpleado?: number;
  /** El saldo a favor que se usó para pagar esta venta. */
  saldoUsado?: number;
  puntosGenerados: number;
  /** Algo que el cajero tiene que saber aunque la venta haya salido bien. */
  aviso?: string;
};
// `posnet`: el cobro se mandó al posnet conectado con ese número (lib/navePosnet.ts).
type ResultadoPedidoMp = { idVenta: string; numero: number; total: number; qrImagen?: string; posnet?: number };

// ===== Posnet conectado (24/11) =====
// La caja, mientras espera, pregunta cómo va el cobro. Si lo cerró ella (y no el aviso de
// Nave), la pantalla manda los avisos a las marcas.
export async function estadoCobroPosnet(idVenta: string): Promise<EstadoCobroPosnet> {
  return revisarCobroPosnet(getSupabaseServerClient(), idVenta);
}

/** «Mandar de nuevo» / «Probar otra tarjeta»: el mismo total, otra vez al posnet (puede ser el otro). */
export async function reenviarCobroPosnet(
  idVenta: string,
  numeroPosnet: number
): Promise<{ error: string | null; pagado?: { detalle: string | null; confirmadoAhora: boolean } }> {
  const supabase = getSupabaseServerClient();
  // Antes de mandar otro, por las dudas: si el cliente justo pagó, no se le cobra dos veces.
  const estado = await revisarCobroPosnet(supabase, idVenta);
  if (estado.estado === "PAGADO") return { error: null, pagado: { detalle: estado.detalle, confirmadoAhora: estado.confirmadoAhora } };
  if (estado.estado === "CANCELADO") return { error: "Esta venta ya se canceló." };
  if (estado.estado === "ERROR" && /cobró/.test(estado.motivo)) return { error: estado.motivo };
  return mandarAlPosnet(supabase, idVenta, numeroPosnet);
}

/** «Cancelar cobro» / «Cambiar medio de pago»: sale del posnet y la venta se cancela (salvo que ya haya pagado). */
export async function cancelarCobroPosnet(idVenta: string): Promise<EstadoCobroPosnet> {
  return cancelarCobroPosnetDeVenta(getSupabaseServerClient(), idVenta, "Cobro con posnet cancelado desde la caja");
}

// Para que el POS sepa cuándo el cliente ya pagó el QR y pasar solo a la
// pantalla de éxito, sin que el empleado tenga que estar preguntando.
export async function estadoVentaPos(
  idVenta: string
): Promise<{ estado: string; numero: number; total: number; aRevisar: string | null }> {
  const supabase = getSupabaseServerClient();
  // select("*") y no las columnas sueltas: `a_revisar` puede no existir
  // todavía (sql/ventas-a-revisar.sql sin correr) y pedirla por nombre
  // tiraría abajo el sondeo entero del QR por una columna optativa.
  const { data, error } = await supabase.from("ventas").select("*").eq("id_venta", idVenta).maybeSingle();
  if (error) throw new Error(friendlyDbError(error));
  if (!data) throw new Error("No se encontró la venta");
  return {
    estado: data.estado as string,
    numero: data.numero as number,
    total: data.total as number,
    aRevisar: (data.a_revisar as string | null | undefined) ?? null,
  };
}

// Next.js redacta en producción el mensaje de un Error tirado desde una
// Server Action (queda solo un digest genérico en el navegador) — por eso
// esta función no throwea para errores esperables: devuelve { error }.
export async function venderPos(
  idLocal: string,
  items: ItemCarrito[],
  dni: string,
  codigoProfesional: string,
  montoRecibido: number,
  // TRANSFERENCIA no es un medio de la venta: se guarda como Mercado Pago con
  // forma de pago «Transferencia», igual que un pago con MODO.
  medioPago: MedioPagoVenta | "TRANSFERENCIA" = "EFECTIVO",
  canje?: { idProfesional: string; pin: string; marcas: string[] },
  usarPuntosWiigo?: boolean,
  // A nombre de quién va la factura. Lo elige la persona que cobra, que es la
  // única que puede preguntarle al cliente. Sin esto: consumidor final.
  receptorFactura?: { tipo: "CONSUMIDOR_FINAL" | "DNI" | "CUIT"; numero: string },
  // Con el posnet (Nave) marcado a mano: débito o crédito, lo elige la cajera; el
  // cupón es optativo, para controlar contra el cierre de lote. Con el posnet
  // conectado (24/11): a cuál se manda el cobro, y el resto lo dice Nave.
  posnet?: { tarjeta: TarjetaPosnet; cupon?: string } | { conectado: number },
  // Al cobrar un pedido (de la tienda online o de una profesional) los precios
  // ya vienen del pedido, con el combo adentro si lo tenía: no se vuelve a aplicar.
  sinCombos?: boolean,
  // Saldo a favor (28/11): `usar` descuenta el vuelto guardado de otras compras;
  // `guardarVuelto` deja esa parte del vuelto en su cuenta (solo en efectivo).
  // `vueltoEmpleado` (4/12): la parte que el cajero le da de su plata (lib/vueltoEmpleado.ts).
  saldo?: { usar?: boolean; guardarVuelto?: number; dejaVuelto?: number; vueltoEmpleado?: number; redondeo?: number },
  // Cobrando un pedido de la tienda online (17/12): si la caja del local está
  // cerrada, el Dueño lo cobra igual («la caja es de los operativos»). La venta
  // va por canal ONLINE, sin turno, y el efectivo entra a la Caja Administración.
  esPedidoOnline?: boolean
): Promise<{ error: string | null; venta?: ResultadoVenta; pedido?: ResultadoPedidoMp }> {
  if (items.length === 0) return { error: "El carrito está vacío" };
  const esPosnet = medioPago === "POSNET";
  const posnetConectado = esPosnet && posnet && "conectado" in posnet ? posnet.conectado : null;
  const posnetManual = esPosnet && posnet && "tarjeta" in posnet ? posnet : null;
  if (esPosnet && !posnetConectado && posnetManual?.tarjeta !== "DEBITO" && posnetManual?.tarjeta !== "CREDITO") {
    return { error: "Elegí si la tarjeta del posnet es de débito o de crédito." };
  }
  // Un producto recién cargado puede no tener precio todavía: no se vende a $0.
  if (items.some((i) => !(i.precioUnitario > 0))) return { error: "Hay un producto sin precio. Tiene que tener precio aprobado antes de venderlo." };

  try {
    const supabase = getSupabaseServerClient();
    const usuario = await usuarioActual();

    // El Dueño cobra un pedido online con la caja del local cerrada.
    let sinCajaDueno = false;
    if (esPedidoOnline && !(await turnoAbiertoDeLocal(supabase, idLocal))) {
      const s = await obtenerSesionConPantallas();
      sinCajaDueno = s?.rol === "admin";
    }
    const canalVenta = sinCajaDueno ? "ONLINE" : "POS";

    // Igual que en el totem: un DNI que no está registrado no se da de alta
    // solo acá — el personal lo tiene que cargar a mano en Clientes con sus
    // datos reales. Esta venta simplemente no suma puntos hasta que eso pase.
    let idCliente: string | null = null;
    const dniLimpio = dni.trim();
    if (dniLimpio) {
      const { data: existente } = await supabase
        .from("clientes")
        .select("id_cliente")
        .eq("dni", dniLimpio)
        .maybeSingle();
      idCliente = existente?.id_cliente ?? null;
    }

  // Combos (lib/combos.ts): si están los productos de un combo, el precio de esos
  // renglones baja solo. Los renglones quedan partidos en lo suelto y lo del combo.
  let itemsVenta = items.map((i) => ({ ...i, subtotal: i.precioUnitario * i.cantidad, idCombo: null as string | null }));
  if (!sinCombos) {
    const combos = await traerCombos(supabase);
    if (combos.length > 0) {
      const productoDe = await productoDeVariantes(supabase, items.map((i) => i.idVariante));
      const r = aplicarCombos(
        items.map((i) => ({ clave: i.idVariante, idProducto: productoDe.get(i.idVariante) ?? "", cantidad: i.cantidad, precio: i.precioUnitario })),
        combos,
        medioPago === "EFECTIVO" ? "EFECTIVO" : "LISTA"
      );
      if (r.porciones.length > 0) itemsVenta = partirEnCombos(items, (i) => i.idVariante, r.porciones);
    }
  }
  // Lo que entra al descuento o la comisión de profesional: lo suelto. Con combo, no (Gonzalo, 16/11).
  const itemsSinCombo = itemsVenta.filter((i) => !i.idCombo);

  const subtotal = itemsVenta.reduce((acc, i) => acc + i.subtotal, 0);
  const lineasPuntos: LineaPuntos[] = itemsVenta.map((i) => ({ idMarca: i.idMarca, importe: i.subtotal }));

  // Una profesional no puede usar el código de descuento de otra (ni el
  // suyo propio) para su propia compra — el beneficio de referido es para
  // sus pacientes/clientes, no tiene sentido que se lo aplique ella misma.
  // Se comprueba con el mismo DNI que identificó al comprador arriba.
  const compradorEsProfesional = await esProfesionalActivo(supabase, dniLimpio || null);

  // A quién le suma esta venta: a la del código, o a la profesional de la que
  // es paciente aunque no lo diga. El paciente tiene su beneficio solo la
  // primera vez (lib/pacientesProfesional.ts).
  const referido = await resolverReferidoVenta(supabase, { codigo: codigoProfesional, idCliente, compradorEsProfesional, dni: dniLimpio, donde: "caja" });
  if (referido.error) return { error: referido.error };

  let resultadoReferido = null as Awaited<ReturnType<typeof calcularBeneficioReferido>> | null;
  if (referido.idCodigo && itemsSinCombo.length > 0) {
    const idsVariante = itemsSinCombo.map((i) => i.idVariante);
    const { data: variantes } = await supabase
      .from("variantes_producto")
      .select("id_variante, id_producto")
      .in("id_variante", idsVariante);
    const productoPorVariante = new Map((variantes ?? []).map((v) => [v.id_variante, v.id_producto]));

    resultadoReferido = await calcularBeneficioReferido(
      supabase,
      itemsSinCombo.map((i) => ({
        idVariante: i.idVariante,
        idProducto: productoPorVariante.get(i.idVariante) ?? null,
        idMarca: i.idMarca,
        cantidad: i.cantidad,
        precioUnitario: i.precioUnitario,
        importe: i.subtotal,
      })),
      { conBeneficioCliente: referido.conBeneficioCliente }
    );
  }
  const descuentoBeneficio = resultadoReferido?.descuentoTotal ?? 0;

  // El profesional paga su propia compra con el saldo que acumuló vendiendo
  // cada marca — el DNI solo no alcanza, hace falta su PIN.
  let descuentoCanje = 0;
  let canjePorMarca: { idMarca: string; monto: number }[] = [];
  if (canje && canje.marcas.length > 0) {
    const pinOk = await verificarPinProfesional(supabase, canje.idProfesional, canje.pin);
    if (!pinOk) return { error: "PIN incorrecto." };
    const resultadoCanje = await calcularDescuentoCanje(
      supabase,
      canje.idProfesional,
      canje.marcas,
      itemsVenta.map((i) => ({ idMarca: i.idMarca, importe: i.subtotal }))
    );
    if (resultadoCanje.error) return { error: resultadoCanje.error };
    descuentoCanje = resultadoCanje.descuentoTotal;
    canjePorMarca = resultadoCanje.porMarca;
  }

  // El cliente puede cubrir parte de lo que le queda por pagar (después del
  // descuento de referido y del canje de la profesional) con sus propios
  // puntos WiiGo — nunca más del % tope configurado ni más de los que tiene.
  let descuentoPuntos = 0;
  let puntosACanjear = 0;
  if (usarPuntosWiigo && idCliente) {
    const montoAntesDePuntos = Math.max(subtotal - descuentoBeneficio - descuentoCanje, 0);
    const infoPuntos = await calcularCanjePuntos(supabase, idCliente, montoAntesDePuntos, lineasPuntos);
    descuentoPuntos = infoPuntos.maxDescuento;
    puntosACanjear = infoPuntos.puntosNecesarios;
  }

  // Su saldo a favor (el vuelto guardado de otras compras): cubre lo que queda,
  // en cualquier producto y sin tope. Se le descuenta recién cuando la venta
  // queda pagada (aplicarUsoSaldo), así un QR cancelado no le come el saldo.
  let saldoUsado = 0;
  if (saldo?.usar && idCliente) {
    const disponible = await saldoDe(supabase, idCliente);
    saldoUsado = Math.min(disponible, Math.max(subtotal - descuentoBeneficio - descuentoCanje - descuentoPuntos, 0));
  }
  const conSaldo = saldoUsado > 0 ? { saldo_favor_usado: saldoUsado } : {};

  const total = Math.max(subtotal - descuentoBeneficio - descuentoCanje - descuentoPuntos - saldoUsado, 0);

  // ===== A nombre de quién va la factura =====
  // Se estampa en la venta y no se pasa por parámetro a la facturación
  // porque el cobro con Mercado Pago lo confirma el webhook, que no sabe
  // nada de lo que se eligió en la pantalla (ver lib/arca/config.ts).
  // 80 = CUIT, 96 = DNI.
  const numeroReceptor = (receptorFactura?.numero ?? "").replace(/\D/g, "");
  const esCuit = receptorFactura?.tipo === "CUIT";

  if (esCuit && numeroReceptor.length !== 11) {
    return { error: "Para Factura A hace falta el CUIT completo, son 11 números." };
  }
  if (receptorFactura?.tipo === "DNI" && numeroReceptor.length < 7) {
    return { error: "El DNI está incompleto." };
  }

  // Si no se eligió nada, sirve el DNI que el cliente ya usó para sus puntos.
  const documentoFacturacion = numeroReceptor || dni.trim().replace(/\D/g, "") || null;
  const tipoDocFacturacion = documentoFacturacion ? (esCuit ? 80 : 96) : null;

  // El mismo control que en el totem: arriba del monto configurado ARCA no
  // acepta la factura sin documento, y quedaríamos con una venta cobrada que
  // no se puede facturar.
  const montoLimite = await montoQuePideDni();
  if (montoLimite > 0 && total >= montoLimite && !documentoFacturacion) {
    return { error: `Por el monto de la venta hay que cargar el DNI del cliente (desde $${montoLimite}).` };
  }

  const datosFactura = { factura_doc_tipo: tipoDocFacturacion, factura_doc_nro: documentoFacturacion };

  // El posnet conectado espera el pago igual que el QR: la venta queda pendiente hasta que Nave lo aprueba.
  if (posnetConectado && total <= 0) return { error: "No hay nada para cobrar con tarjeta: está todo cubierto." };
  if (medioPago === "MERCADO_PAGO" || medioPago === "TRANSFERENCIA" || posnetConectado) {
    // Con Mercado Pago la plata se mueve apenas el cliente escanea el QR —
    // si no hay turno abierto en ese momento, la confirmación automática
    // del webhook se rechaza (confirmarCobro la exige) y la venta queda
    // PENDIENTE_PAGO para siempre con la plata ya cobrada, sin que nadie se
    // entere solo. Mejor no generar el QR si no hay turno.
    // Canal ONLINE (Dueño sin caja): confirmarCobro no pide turno, el webhook tampoco.
    if (total > 0 && !sinCajaDueno) {
      const idTurno = await turnoAbiertoDeLocal(supabase, idLocal);
      if (!idTurno) {
        return { error: "No hay un turno de caja abierto en este local — abrilo en Turnos antes de generar el QR." };
      }
    }

    // La venta queda pendiente y se genera el QR — igual que el totem, la
    // confirmación real (stock, puntos, referidos, comisión de MP) llega
    // sola por el webhook cuando el cliente paga desde su celular (ver
    // app/api/mercadopago-webhook/route.ts), reusando confirmarCobro.
    const { data: venta, error: errorVenta } = await supabase
      .from("ventas")
      .insert({
        canal: canalVenta,
        id_cliente: idCliente,
        id_local: idLocal,
        subtotal,
        descuento: descuentoBeneficio + descuentoCanje + descuentoPuntos,
        descuento_puntos: descuentoPuntos,
        puntos_canjeados: puntosACanjear,
        total,
        estado: "PENDIENTE_PAGO",
        medio_pago: posnetConectado ? "POSNET" : "MERCADO_PAGO",
        usuario,
        terminal: "POS",
        // Solo si alguien dijo el código. Si suma por ser su paciente, lo
        // vuelve a encontrar confirmarCobro por el cliente.
        id_codigo_profesional: referido.contarUso ? referido.idCodigo : null,
        id_profesional_canje: canje && canje.marcas.length > 0 ? canje.idProfesional : null,
        marcas_canje: canje && canje.marcas.length > 0 ? canje.marcas : null,
        ...datosFactura,
        ...conSaldo,
      })
      .select("id_venta, numero")
      .single();
    if (errorVenta) return { error: friendlyDbError(errorVenta) };

    const filasDetalle = filasDeVenta(venta.id_venta as string, itemsVenta);
    // Con el costo del momento: las ventas hechas no cambian si después sube (lib/costoAlVender.ts).
    const { error: errorDetalle } = await insertarRenglonesVenta(supabase, filasDetalle);
    if (errorDetalle) return { error: friendlyDbError(errorDetalle) };

    // Cubierto entero con puntos/canje: no tiene sentido generar un QR de
    // $0 — se confirma directo, igual que si el empleado la cobrara ahí.
    if (total <= 0) {
      const resultadoCobro = await confirmarCobro(venta.id_venta, 0, undefined, usuario ?? undefined);
      if (resultadoCobro.error) return { error: resultadoCobro.error };
      return {
        error: null,
        venta: {
          idVenta: venta.id_venta as string,
          numero: venta.numero as number,
          total: 0,
          vuelto: 0,
          puntosGenerados: 0,
        },
      };
    }

    // Transferencia al alias de Mercado Pago (Gonzalo, 2026-11-12): la cajera
    // ya vio la plata en la cuenta, así que se confirma acá mismo, sin QR,
    // con el mismo confirmarCobro que usa el webhook: forma «Transferencia»,
    // sin comisión. La plata no está en el cajón, así que no toca el
    // efectivo del arqueo.
    if (medioPago === "TRANSFERENCIA") {
      const cobro = await confirmarCobro(venta.id_venta, total, "TRANSFERENCIA", usuario ?? undefined);
      if (cobro.error) {
        // Que no quede una venta pendiente fantasma: se cancela y se avisa.
        await cancelarPedido(venta.id_venta, "No se pudo confirmar la transferencia desde Vender (POS)").catch(() => null);
        return { error: cobro.error };
      }
      const { data: hecha } = await supabase.from("ventas").select("*").eq("id_venta", venta.id_venta).maybeSingle();
      revalidatePath("/pos");
      revalidatePath("/stock");
      revalidatePath("/ventas");
      return {
        error: null,
        venta: {
          idVenta: venta.id_venta as string,
          numero: venta.numero as number,
          total,
          vuelto: 0,
          puntosGenerados: Number(hecha?.puntos_generados ?? 0),
          aviso: hecha?.a_revisar ? `Ojo: ${hecha.a_revisar}` : undefined,
        },
      };
    }

    if (posnetConectado) {
      const enviado = await mandarAlPosnet(supabase, venta.id_venta as string, posnetConectado);
      if (enviado.error) {
        await cancelarPedido(venta.id_venta, "No se pudo mandar el cobro al posnet desde Vender (POS)").catch(() => null);
        return { error: enviado.error };
      }
      return { error: null, pedido: { idVenta: venta.id_venta as string, numero: venta.numero as number, total, posnet: posnetConectado } };
    }

    try {
      const { data: cfg } = await supabase
        .from("configuracion")
        .select("valor")
        .eq("parametro", "MP_EXTERNAL_POS_ID")
        .maybeSingle();
      const externalPosId = cfg?.valor;
      if (!externalPosId) {
        return { error: "Mercado Pago todavía no está conectado — pedile a un administrador que lo conecte en Configuración." };
      }
      const orden = await crearOrdenQrMp({
        idVenta: venta.id_venta,
        total,
        externalPosId,
        descripcion: `Venta WiiGo #${venta.numero}`,
      });
      const qrImagen = await QRCode.toDataURL(orden.qrData, { margin: 1, width: 400 });
      await supabase.from("ventas").update({ id_orden_mp: orden.idOrden }).eq("id_venta", venta.id_venta);
      return {
        error: null,
        pedido: { idVenta: venta.id_venta, numero: venta.numero as number, total, qrImagen },
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "No se pudo generar el QR de Mercado Pago" };
    }
  }

  // Con el posnet se cobra el total justo: no hay vuelto.
  const montoFinal = esPosnet ? total : montoRecibido;
  // Redondeo (17/12): en efectivo, si faltan $50 o menos, lo pone WiiGo. La venta queda por el total.
  const redondeo = !esPosnet ? Math.round(Number(saldo?.redondeo) || 0) : 0;
  if (redondeo < 0 || redondeo > REDONDEO_MAXIMO) return { error: `El redondeo es de hasta $${REDONDEO_MAXIMO}.` };
  if (redondeo > 0 && montoFinal + redondeo !== total) return { error: "El redondeo no coincide con lo que falta: revisá lo que te entregó." };
  if (montoFinal + redondeo < total) return { error: "El monto recibido es menor al total de la venta" };
  const vuelto = montoFinal + redondeo - total;

  // Sin cambio (28/11): parte del vuelto (o todo) queda en su cuenta, con su «sí».
  let vueltoGuardado = 0;
  if (!esPosnet && (saldo?.guardarVuelto ?? 0) > 0) {
    if (!idCliente) return { error: "Para guardar el vuelto en su cuenta hace falta el DNI de un cliente del Club." };
    const v = validarVueltoAGuardar(saldo!.guardarVuelto!, vuelto);
    if ("error" in v) return { error: v.error };
    vueltoGuardado = v.monto;
  }
  // El cliente no quiere el resto (un turista sin cambio, 28/11): queda en la caja, sin DNI.
  let vueltoDejado = 0;
  if (!esPosnet && (saldo?.dejaVuelto ?? 0) > 0) {
    vueltoDejado = Math.round(Number(saldo!.dejaVuelto) || 0);
    if (vueltoGuardado + vueltoDejado > Math.round(vuelto)) return { error: "Lo que deja es más que el vuelto: revisá los montos." };
  }
  // Sin cambio en la caja, el cajero se lo da de su plata (4/12): queda a su nombre.
  let vueltoEmpleado = 0;
  const cajero = await quienCobra();
  if (!esPosnet && (saldo?.vueltoEmpleado ?? 0) > 0) {
    const v = validarVueltoEmpleado(saldo!.vueltoEmpleado!, vuelto, vueltoGuardado + vueltoDejado);
    if ("error" in v) return { error: v.error };
    vueltoEmpleado = v.monto;
  }

  const idTurno = sinCajaDueno ? null : await turnoAbiertoDeLocal(supabase, idLocal);
  if (!idTurno && !sinCajaDueno) return { error: "No hay un turno de caja abierto en este local — abrilo en Turnos antes de vender." };

  // La venta se crea primero: pagos.id_venta no admite null, así que no
  // se puede insertar el pago hasta tener el id de la venta.
  const { data: venta, error: errorVenta } = await supabase
    .from("ventas")
    .insert({
      canal: canalVenta,
      id_cliente: idCliente,
      id_local: idLocal,
      subtotal,
      descuento: descuentoBeneficio + descuentoCanje + descuentoPuntos,
      descuento_puntos: descuentoPuntos,
      puntos_canjeados: puntosACanjear,
      total,
      estado: "PAGADA",
      medio_pago: esPosnet ? "POSNET" : "EFECTIVO",
      total_cobrado: montoFinal,
      usuario,
      terminal: "POS",
      id_turno: idTurno,
      ...datosFactura,
      ...conSaldo,
      ...(vueltoGuardado > 0 ? { vuelto_guardado: vueltoGuardado } : {}),
      ...(vueltoDejado > 0 ? { vuelto_dejado: vueltoDejado } : {}),
      ...(vueltoEmpleado > 0
        ? { vuelto_empleado: vueltoEmpleado, vuelto_empleado_id_usuario: cajero.idUsuario, vuelto_empleado_nombre: cajero.nombre ?? usuario }
        : {}),
      ...(redondeo > 0 ? { redondeo_efectivo: redondeo } : {}),
    })
    .select("id_venta, numero")
    .single();
  if (errorVenta && /redondeo_efectivo/.test(errorVenta.message)) return { error: "Falta preparar la base para el redondeo (sql/redondeo-efectivo.sql). Por ahora cobrá sin redondeo." };
  if (errorVenta) return { error: faltaSqlVueltoEmpleado(errorVenta.message) ? AVISO_FALTA_SQL_VUELTO_EMPLEADO : friendlyDbError(errorVenta) };

  // El efectivo no tiene comisión ni conciliación externa: neto = bruto, y
  // queda acreditado en el momento.
  let pagoInsert: Record<string, unknown> = {
    id_venta: venta.id_venta,
    medio: "EFECTIVO",
    forma_pago_cliente: "EFECTIVO",
    importe_bruto: total,
    neto_acreditado: total,
    fecha_pago: new Date().toISOString(),
    fecha_acreditacion: new Date().toISOString(),
    estado: "ACREDITADO",
    estado_conciliacion: "CONCILIADO",
    observaciones: `Venta mostrador · ${usuario ?? "personal"} · Pagó con $${montoFinal}${redondeo > 0 ? ` · Redondeo $${redondeo} (lo pone WiiGo)` : ""} · Vuelto $${vuelto - vueltoGuardado - vueltoDejado - vueltoEmpleado}${vueltoGuardado > 0 ? ` + $${vueltoGuardado} a su cuenta` : ""}${vueltoDejado > 0 ? ` + $${vueltoDejado} que dejó` : ""}${vueltoEmpleado > 0 ? ` + $${vueltoEmpleado} de la plata de ${cajero.nombre ?? usuario ?? "el cajero"}` : ""}`,
  };
  if (esPosnet && posnetManual) {
    const posnet = posnetManual;
    // El posnet cobra su comisión + IVA (la tasa cargada es sin IVA, como la
    // muestra Nave). Queda "a conciliar": se controla con el cierre de lote.
    const forma = formaPagoPosnet(posnet.tarjeta);
    const { base: tasa, ivaGeneral } = await tasaComisionCobro(supabase, forma);
    const comisionImporte = Math.round(total * (tasa / 100));
    const ivaComisionImporte = Math.round(comisionImporte * (ivaGeneral / 100));
    const cupon = (posnet.cupon ?? "").replace(/[^\dA-Za-z-]/g, "").slice(0, 30) || null;
    pagoInsert = {
      id_venta: venta.id_venta,
      medio: "POSNET",
      proveedor_pago: "NAVE",
      forma_pago_cliente: forma,
      importe_bruto: total,
      comision_porcentaje: tasa,
      comision_importe: comisionImporte,
      iva_comision: ivaComisionImporte,
      neto_acreditado: total - comisionImporte - ivaComisionImporte,
      id_operacion_externa: cupon,
      fecha_pago: new Date().toISOString(),
      estado: "ACREDITADO",
      estado_conciliacion: "PENDIENTE",
      observaciones: `Venta mostrador · ${usuario ?? "personal"} · Posnet ${posnet.tarjeta === "CREDITO" ? "crédito" : "débito"}${cupon ? ` · cupón ${cupon}` : ""} · comisión ${tasa}% + IVA`,
    };
  }

  const { data: pago, error: errorPago } = await supabase.from("pagos").insert(pagoInsert).select("id_pago").single();
  if (errorPago) return { error: friendlyDbError(errorPago) };

  await supabase.from("ventas").update({ id_pago: pago.id_pago }).eq("id_venta", venta.id_venta);

  // Dueño sin caja: el efectivo que se quedó lo tiene él, va a la Caja Administración.
  if (sinCajaDueno && !esPosnet) {
    const quedo = total - redondeo + vueltoGuardado + vueltoDejado + vueltoEmpleado;
    const { error: errorCaja } = await supabase.from("movimientos_caja_admin").insert({
      tipo: "DEPOSITO_MANUAL",
      monto: quedo,
      descripcion: `Pedido online cobrado en efectivo por el Dueño sin abrir la caja (venta #${String(venta.numero).padStart(4, "0")})`,
      usuario,
    });
    if (errorCaja) console.error("No se pudo anotar en la Caja Administración:", errorCaja.message);
  }

  // El saldo a favor: lo que usó se le descuenta y el vuelto guardado se le suma.
  let avisoSaldo: string | undefined;
  if (idCliente) {
    await aplicarUsoSaldo(supabase, venta.id_venta as string, usuario);
    if (vueltoGuardado > 0) {
      const g = await moverSaldo(supabase, { idCliente, monto: vueltoGuardado, tipo: "VUELTO", idVenta: venta.id_venta as string, usuario });
      if (g.error) {
        avisoSaldo = `Ojo: no se pudo guardar el vuelto en su cuenta (${g.error}). Dale los $${vueltoGuardado} en efectivo.`;
        await supabase.from("ventas").update({ vuelto_guardado: 0 }).eq("id_venta", venta.id_venta);
      }
    }
  }

  const filasDetalle = filasDeVenta(venta.id_venta as string, itemsVenta);
  // Con el costo del momento: las ventas hechas no cambian si después sube (lib/costoAlVender.ts).
  const { data: detalleInsertado, error: errorDetalle } = await insertarRenglonesVenta(supabase, filasDetalle);
  if (errorDetalle) return { error: friendlyDbError(errorDetalle) };

  let puntosExtra = 0;
  if (resultadoReferido && referido.idCodigo && referido.idProfesional) {
    // Solo los renglones sueltos: los del combo no entran al referido. Vuelven en el orden en que se guardaron.
    const mapaVarianteADetalle = new Map(
      (detalleInsertado ?? []).filter((_, k) => !filasDetalle[k]?.id_combo).map((d) => [d.id_variante, d.id_detalle])
    );
    const resultadoConDetalle = enlazarDetalleVenta(resultadoReferido, mapaVarianteADetalle);
    await registrarReferido(supabase, {
      idVenta: venta.id_venta,
      idCliente,
      idCodigo: referido.idCodigo,
      idProfesional: referido.idProfesional,
      idLocal,
      usosActuales: referido.usosActuales,
      totalVenta: total,
      resultado: resultadoConDetalle,
      contarUso: referido.contarUso,
    });
    await cerrarReferidoVenta(supabase, referido, idCliente, resultadoReferido.descuentoTotal + resultadoReferido.puntosExtraMonto);
    if (idCliente) puntosExtra = await puntosExtraPorMonto(supabase, resultadoReferido.puntosExtraMonto);
  }

  if (canje && canjePorMarca.length > 0) {
    await registrarCanje(supabase, { idProfesional: canje.idProfesional, idVenta: venta.id_venta, porMarca: canjePorMarca, usuario });
  }

  if (idCliente && puntosACanjear > 0) {
    await aplicarCanjePuntos(supabase, idCliente, puntosACanjear);
  }

  // Si el sistema tenía menos de lo que se vendió, la venta sale igual y
  // queda marcada a revisar — ver lib/stockVenta.ts para el porqué.
  const stock = await descontarStockDeVenta(supabase, {
    idVenta: venta.id_venta as string,
    numeroVenta: venta.numero as number,
    idLocal,
    lineas: items.map((i) => ({ idVariante: i.idVariante, cantidad: i.cantidad })),
    motivo: "Venta mostrador (POS)",
    usuario,
  });
  if (stock.error) return { error: stock.error };
  const avisoStock =
    stock.sinStock.length > 0
      ? `Ojo: ${stock.sinStock
          .map((s) => `${s.producto} no tenía stock registrado (había ${s.habia}, se vendieron ${s.vendidas})`)
          .join("; ")}. La venta quedó marcada a revisar para que alguien corrija el stock.`
      : undefined;

  // Sin cliente identificado no hay a quién sumarle los puntos, así que
  // la venta queda con 0 aunque la regla general esté activa. Un profesional
  // no suma puntos de club en sus propias compras (ver esProfesionalActivo).
  // Los puntos extra por código de profesional (financiados por la marca,
  // para el cliente que referenció) se suman aparte, arriba de los normales.
  // La primera compra con el descuento de una profesional no suma puntos del
  // club: ya tiene su beneficio (Gonzalo, 2026-11-02). Las siguientes, sí.
  const conBienvenida = descuentoBeneficio > 0;
  const puntosGenerados =
    (idCliente && !compradorEsProfesional && !conBienvenida ? await calcularPuntosGanados(supabase, lineasPuntos, total) : 0) + puntosExtra;
  await supabase.from("ventas").update({ puntos_generados: puntosGenerados }).eq("id_venta", venta.id_venta);

  if (idCliente && puntosGenerados > 0) {
    const { data: cliente } = await supabase.from("clientes").select("puntos").eq("id_cliente", idCliente).maybeSingle();
    await supabase
      .from("clientes")
      .update({ puntos: (cliente?.puntos ?? 0) + puntosGenerados })
      .eq("id_cliente", idCliente);
  }

  // La venta del POS se cobra en el acto, así que se factura acá mismo. Si
  // ARCA falla no pasa nada: la venta queda cobrada y aparece en Ventas como
  // pendiente de facturar (ver lib/arca/config.ts).
  await facturarAlAcreditarse(venta.id_venta as string, esPosnet ? "POSNET" : "EFECTIVO");

  revalidatePath("/pos");
  revalidatePath("/stock");
  revalidatePath("/ventas");

    // Los avisos NO se mandan acá: el id vuelve a la pantalla, que los dispara
    // en un pedido aparte. Esperarlos acá era lo que los hacía perderse —ver
    // el encabezado de lib/avisosEnviar.ts— y además hacía esperar al cajero.
    return {
      error: null,
      venta: {
        idVenta: venta.id_venta as string,
        numero: venta.numero as number,
        total,
        vuelto: vuelto - (avisoSaldo ? 0 : vueltoGuardado) - vueltoDejado - vueltoEmpleado,
        vueltoGuardado: avisoSaldo ? 0 : vueltoGuardado,
        vueltoDejado,
        vueltoEmpleado,
        saldoUsado,
        puntosGenerados,
        aviso: [avisoSaldo, avisoStock].filter(Boolean).join(" ") || undefined,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar la venta" };
  }
}
