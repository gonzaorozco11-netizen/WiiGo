"use server";

import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { insertarRenglonesVenta } from "@/lib/costoAlVender";
import { calcularBeneficioReferido, resolverCodigoProfesional, resolverReferidoVenta } from "@/lib/referidosProfesionales";
import { buscarProfesionalPorDni, verificarPinProfesional, calcularDescuentoCanje, esProfesionalActivo } from "@/lib/canjesProfesionales";
import { calcularCanjePuntos, type LineaPuntos } from "@/lib/puntosWiigo";
import { crearOrdenQrMp } from "@/lib/mercadopago";
import { hayPagoEnCurso } from "@/lib/pagoTardio";
import { precioDe } from "@/lib/precios";
import { turnoAbiertoDeLocal } from "@/app/(app)/turnos/actions";
import { montoQuePideDni } from "@/lib/arca/config";
import QRCode from "qrcode";
import { obtenerClimaActual, type EstadoCielo } from "@/lib/clima";
import { aplicarCombos, partirEnCombos } from "@/lib/combos";
import { porcentajePromo, promoSeActiva, traerPromoMarca } from "@/lib/promoMarca";
import { traerCombos } from "@/lib/combosServidor";
import { saldoDe } from "@/lib/saldoFavor";
import { leerCliente } from "@/lib/tiendaCuenta";
import { confirmarCobro } from "@/app/(app)/cobros-efectivo/actions";

type ItemCarrito = { idVariante: string; idMarca: string | null; cantidad: number; precioUnitario: number };
type MedioPago = "EFECTIVO" | "MERCADO_PAGO";

/** `saldoUsado`: lo que pagó con su saldo a favor (28/11). Si cubrió todo, la venta ya quedó pagada. */
type ResultadoPedido = { idVenta: string; numero: number; total: number; descuento: number; qrImagen?: string; saldoUsado?: number };

/**
 * El cielo de ahora (clima y si es de noche), para el reposo del tótem.
 *
 * Antes se calculaba una sola vez al abrir la página, y el tótem se abre a la
 * mañana: a la noche seguía mostrando el cielo de día (Gonzalo, 2026-11-09).
 */
export async function obtenerCieloLocal(idLocal: string): Promise<EstadoCielo | null> {
  const supabase = getSupabaseServerClient();
  const { data: local } = await supabase.from("locales").select("latitud, longitud").eq("id_local", idLocal).maybeSingle();
  if (!local) return null;
  return obtenerClimaActual((local.latitud as number | null) ?? null, (local.longitud as number | null) ?? null);
}

/**
 * A qué variante corresponde un código que el tótem no reconoció.
 *
 * El tótem trae los códigos al abrirse y se recarga recién a las 4 de la
 * mañana: un envase escaneado hoy en Códigos de barras no lo encontraba hasta
 * el día siguiente (Gonzalo, 2026-11-09). Cuando no lo conoce, pregunta acá
 * antes de decirle al cliente «No encontramos ese producto».
 */
export async function buscarVariantePorCodigo(codigo: string): Promise<string | null> {
  const sinCeros = String(codigo ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (sinCeros.length < 6) return null;
  const supabase = getSupabaseServerClient();
  const { data } = await supabase
    .from("variantes_producto")
    .select("id_variante, codigo_barras")
    .eq("estado", "ACTIVO")
    .like("codigo_barras", `%${sinCeros}`)
    .limit(10);
  // El mismo criterio que el tótem: iguales sin contar los ceros de adelante (UPC vs EAN-13).
  const igual = (data ?? []).find((v) => String(v.codigo_barras ?? "").replace(/\D/g, "").replace(/^0+/, "") === sinCeros);
  return igual ? (igual.id_variante as string) : null;
}

// El totem queda prendido todo el día sin recargarse — sin esto, el stock
// que trajo el servidor al abrirse la pestaña se iría desactualizando con
// cada entrega, ajuste o venta que pase mientras tanto en cualquier otro
// lado (POS, otro totem, Stock). Se consulta cada pocos segundos para que
// el stock disponible esté siempre al día, sin depender de un refresh.
export async function obtenerStockLocal(idLocal: string): Promise<{ idVariante: string; cantidad: number }[]> {
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("stock").select("id_variante, cantidad").eq("id_local", idLocal);
  return (data ?? []).map((s) => ({ idVariante: s.id_variante as string, cantidad: s.cantidad as number }));
}

/**
 * Los precios de venta, para que un cambio impacte en el acto.
 *
 * Antes el precio solo cambiaba cuando el totem recargaba la página entera, y
 * eso pasa cada 10 minutos y únicamente estando en reposo — así que un precio
 * modificado podía tardar, o quedarse viejo toda una tarde ocupada.
 *
 * Va aparte del catálogo completo a propósito: son dos columnas y un id. La
 * placa del totem no aguanta rearmar todo el catálogo cada pocos segundos,
 * pero esto sí.
 */
export async function obtenerPreciosLocal(): Promise<{
  variantes: { idVariante: string; precio: number | null; precioEfectivo: number | null }[];
  productos: { idProducto: string; precio: number | null; precioEfectivo: number | null }[];
  /** Los combos activos: un precio nuevo aprobado se muestra sin recargar el tótem (17/11). */
  combos: Awaited<ReturnType<typeof traerCombos>> | null;
  /** La promo de marca vigente (lib/promoMarca.ts); null si no hay. */
  promoMarca?: Awaited<ReturnType<typeof traerPromoMarca>>;
  /** Los productos tocados en la última media hora, con su nombre (sin la marca de fábrica): si alguno cambió de nombre, el tótem recarga (28/12, las bananitas de 100 a 200 g). */
  nombres?: { idProducto: string; nombre: string }[];
}> {
  const supabase = getSupabaseServerClient();
  const desde = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const [v, p, combos, promoMarca, tocados] = await Promise.all([
    supabase.from("variantes_producto").select("id_variante, precio_venta, precio_efectivo").eq("estado", "ACTIVO"),
    supabase.from("productos").select("id_producto, precio_venta, precio_efectivo").eq("estado", "ACTIVO"),
    traerCombos(supabase).catch(() => null),
    traerPromoMarca(supabase),
    // Solo lo recién tocado: casi siempre vuelve vacío y no gasta tráfico.
    supabase.from("productos").select("id_producto, nombre").eq("estado", "ACTIVO").gte("fecha_actualizacion", desde),
  ]);
  return {
    nombres: (tocados.data ?? []).map((r) => ({ idProducto: r.id_producto as string, nombre: r.nombre as string })),
    combos,
    promoMarca,
    variantes: (v.data ?? []).map((r) => ({
      idVariante: r.id_variante as string,
      precio: (r.precio_venta as number | null) ?? null,
      precioEfectivo: (r.precio_efectivo as number | null) ?? null,
    })),
    productos: (p.data ?? []).map((r) => ({
      idProducto: r.id_producto as string,
      precio: (r.precio_venta as number | null) ?? null,
      precioEfectivo: (r.precio_efectivo as number | null) ?? null,
    })),
  };
}

// Next.js redacta en producción el mensaje de un Error tirado desde una
// Server Action (queda solo un digest genérico en el navegador) — por eso
// esta función no throwea para errores esperables: devuelve { error }.
export async function buscarProfesionalPorDniAction(dni: string) {
  const supabase = getSupabaseServerClient();
  return buscarProfesionalPorDni(supabase, dni);
}

// Confirmación en vivo mientras se escribe el DNI del cliente (no del
// profesional) — sin esto el campo quedaba mudo, sin ningún aviso de que
// se está reconociendo (o va a crear) al cliente.
export async function buscarClientePorDniAction(
  dni: string
): Promise<{ existe: boolean; puntos: number; nombre: string | null; saldo?: number; conMail?: boolean } | null> {
  const dniLimpio = dni.trim();
  if (dniLimpio.length < 6) return null;
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("clientes").select("*").eq("dni", dniLimpio).maybeSingle();
  // El saldo a favor (28/11): solo cuánto hay y si tiene mail para el código; el mail no viaja.
  return data
    ? {
        existe: true,
        puntos: data.puntos ?? 0,
        nombre: data.nombre ?? null,
        saldo: Math.max(0, Number(data.saldo_favor ?? 0)),
        conMail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email ?? "").trim()),
      }
    : { existe: false, puntos: 0, nombre: null };
}

// Confirmación en vivo mientras se escribe el código, igual que el DNI —
// sin esto el campo quedaba mudo hasta terminar de armar el pedido.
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

// Vista previa en vivo de cuánto descuento le da al cliente el código de
// profesional (si la marca de esos productos eligió "Descuento en el
// momento" en vez de "Puntos extra") — separado de buscarCodigoProfesionalAction,
// que solo confirma el nombre. Sin esto el total no cambiaba en pantalla
// aunque confirmarPedido ya calculaba el descuento bien.
// `dni` es el del comprador: una profesional no puede aplicarse a sí misma
// el código de descuento (ni el suyo ni el de otra) — ver confirmarPedido.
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

// Para mostrarle al cliente, en vivo, cuánto puede cubrir con sus puntos
// WiiGo antes de confirmar el pedido.
export async function infoCanjePuntosAction(dni: string, montoAPagar: number, lineas: LineaPuntos[]) {
  const supabase = getSupabaseServerClient();
  const dniLimpio = dni.trim();
  if (!dniLimpio) return null;
  const { data: cliente } = await supabase.from("clientes").select("id_cliente").eq("dni", dniLimpio).maybeSingle();
  if (!cliente) return null;
  return calcularCanjePuntos(supabase, cliente.id_cliente, montoAPagar, lineas);
}

export async function confirmarPedido(
  idLocal: string,
  itemsPedido: ItemCarrito[],
  dni: string,
  codigoProfesional: string,
  medioPago: MedioPago,
  canje?: { idProfesional: string; pin: string; marcas: string[] },
  usarPuntosWiigo?: boolean,
  // DNI que el cliente carga solo cuando la compra supera el monto a partir
  // del cual ARCA exige identificar al comprador. No tiene nada que ver con
  // el `dni` de arriba, que es el de los puntos WiiGo — puede venir uno, el
  // otro, o ninguno.
  dniFacturacion?: string,
  // Saldo a favor (28/11): el permiso que dio /api/self-checkout/saldo al
  // verificar el código del mail. Sin él no se toca el saldo (el DNI no es secreto).
  permisoSaldo?: string
): Promise<{ error: string | null; pedido?: ResultadoPedido }> {
  if (itemsPedido.length === 0) return { error: "El carrito está vacío" };

  try {
    const supabase = getSupabaseServerClient();

    // El totem es una pantalla pública sin login — nunca hay que confiar en
    // el precio, la marca ni el stock disponible que manda el navegador,
    // porque se puede armar ese pedido a mano contra esta Server Action con
    // cualquier valor. Acá se vuelve a mirar todo contra la base real antes
    // de crear la venta.
    const idsVariante = [...new Set(itemsPedido.map((i) => i.idVariante))];
    const { data: variantesDb, error: errorVariantes } = await supabase
      .from("variantes_producto")
      .select("id_variante, id_producto, precio_venta, precio_efectivo, estado")
      .in("id_variante", idsVariante);
    if (errorVariantes) return { error: friendlyDbError(errorVariantes) };

    const idsProducto = [...new Set((variantesDb ?? []).map((v) => v.id_producto as string))];
    const { data: productosDb, error: errorProductos } = await supabase
      .from("productos")
      .select("id_producto, id_marca, precio_venta, precio_efectivo, descuento_porcentaje, estado")
      .in("id_producto", idsProducto);
    if (errorProductos) return { error: friendlyDbError(errorProductos) };

    // El stock NO frena el pedido, a propósito. Al totem se llega escaneando
    // el producto que el cliente tiene en la mano: si el sistema dice cero,
    // lo que está mal es el número (una entrega sin cargar, un conteo viejo),
    // no el producto. Misma regla que el mostrador: se vende, y al cobrarse
    // confirmarCobro descuenta lo que haya, anota el ajuste y marca la venta
    // "a revisar" (ver lib/stockVenta.ts). Antes esto rechazaba el pedido y
    // el cliente se iba sin poder pagar algo que estaba en la góndola.
    const varianteMap = new Map((variantesDb ?? []).map((v) => [v.id_variante as string, v]));
    const productoMap = new Map((productosDb ?? []).map((p) => [p.id_producto as string, p]));

    // Promo de marca llevando otra cosa (lib/promoMarca.ts, 16/12): la misma cuenta que la pantalla.
    const promo = await traerPromoMarca(supabase);
    const promoActiva = promoSeActiva(
      promo,
      itemsPedido.map((i) => {
        const v = varianteMap.get(i.idVariante);
        const p = v ? productoMap.get(v.id_producto as string) : undefined;
        if (!v || !p) return { idMarca: null, importe: 0 };
        const lista = precioDe(
          { precio_venta: p.precio_venta as number | null, precio_efectivo: p.precio_efectivo as number | null, descuento_porcentaje: p.descuento_porcentaje as number | null },
          { precio_venta: v.precio_venta as number | null, precio_efectivo: v.precio_efectivo as number | null },
          "OTRO"
        );
        return { idMarca: p.id_marca as string, importe: lista * Math.max(0, i.cantidad) };
      })
    );

    const items: ItemCarrito[] = [];
    for (const itemPedido of itemsPedido) {
      if (itemPedido.cantidad <= 0) return { error: "Cantidad inválida en el carrito." };

      const variante = varianteMap.get(itemPedido.idVariante);
      const producto = variante ? productoMap.get(variante.id_producto as string) : undefined;
      if (!variante || variante.estado !== "ACTIVO" || !producto || producto.estado !== "ACTIVO") {
        return { error: "Uno de los productos del carrito ya no está disponible — volvé a armar el pedido." };
      }

      // El precio depende de cómo paga: en efectivo se cobra `precio_efectivo`
      // y con Mercado Pago el de lista. Se recalcula acá contra la base y no se
      // confía en lo que mandó el navegador —el totem es una pantalla pública—,
      // así que cambiar el medio de pago en el cliente no puede cambiar lo que
      // se cobra. La cuenta es la misma que usan el POS y el asesor.
      const precioReal = precioDe(
        {
          precio_venta: producto.precio_venta as number | null,
          precio_efectivo: producto.precio_efectivo as number | null,
          descuento_porcentaje: producto.descuento_porcentaje as number | null,
        },
        {
          precio_venta: variante.precio_venta as number | null,
          precio_efectivo: variante.precio_efectivo as number | null,
        },
        medioPago === "EFECTIVO" ? "EFECTIVO" : "OTRO",
        porcentajePromo(promo, promoActiva, producto.id_marca as string)
      );
      // Un producto recién cargado puede no tener precio todavía (lo pone la
      // marca y lo aprueba WiiGo): no se cobra a $0.
      if (!(precioReal > 0)) {
        return { error: "Uno de los productos todavía no tiene precio. Pedí ayuda en la caja." };
      }

      items.push({
        idVariante: itemPedido.idVariante,
        idMarca: producto.id_marca as string,
        cantidad: itemPedido.cantidad,
        precioUnitario: precioReal,
      });
    }

    // Identificar al cliente por DNI, si lo cargó — pero solo si ya está
    // registrado. El totem no crea clientes nuevos solo: no hay nadie del
    // local ahí para cargarlo con sus datos reales, así que un DNI que no
    // está en el sistema simplemente no suma puntos en esta compra (recién
    // va a sumar cuando alguien del local lo registre en Clientes).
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

  // Combos (lib/combos.ts): misma cuenta que la pantalla del tótem. Los renglones
  // quedan partidos en lo suelto y lo del combo (con el descuento repartido).
  let itemsVenta = items.map((i) => ({ ...i, subtotal: i.precioUnitario * i.cantidad, idCombo: null as string | null }));
  const combos = await traerCombos(supabase);
  if (combos.length > 0) {
    const r = aplicarCombos(
      items.map((i) => ({ clave: i.idVariante, idProducto: (varianteMap.get(i.idVariante)?.id_producto as string | undefined) ?? "", cantidad: i.cantidad, precio: i.precioUnitario })),
      combos,
      medioPago === "EFECTIVO" ? "EFECTIVO" : "LISTA"
    );
    if (r.porciones.length > 0) itemsVenta = partirEnCombos(items, (i) => i.idVariante, r.porciones);
  }
  // Con combo no se suma el descuento de profesional (Gonzalo, 16/11).
  const itemsSinCombo = itemsVenta.filter((i) => !i.idCombo);

  const subtotal = itemsVenta.reduce((acc, i) => acc + i.subtotal, 0);

  // Una profesional no puede usar el código de descuento de otra (ni el
  // suyo propio) para su propia compra — el beneficio de referido es para
  // sus pacientes/clientes, no tiene sentido que se lo aplique ella misma.
  const compradorEsProfesional = await esProfesionalActivo(supabase, dniLimpio || null);

  // El código solo se valida y se calcula el descuento acá (hace falta para
  // el total que ve el cliente) — el referido en sí (con su detalle y la
  // comisión del profesional) recién se registra cuando el personal
  // confirma el cobro, ver confirmarCobro en cobros-efectivo/actions.ts. Así
  // no queda un referido de un carrito que el cliente termina abandonando.
  //
  // A quién le suma: a la del código, o a la profesional de la que es
  // paciente. El paciente tiene su beneficio solo la primera vez
  // (lib/pacientesProfesional.ts).
  const referido = await resolverReferidoVenta(supabase, { codigo: codigoProfesional, idCliente, compradorEsProfesional, dni: dniLimpio, donde: "totem" });
  if (referido.error) return { error: referido.error };

  let descuentoBeneficio = 0;
  if (referido.idCodigo && itemsSinCombo.length > 0) {
    const resultado = await calcularBeneficioReferido(
      supabase,
      itemsSinCombo.map((i) => ({ idProducto: null, idMarca: i.idMarca, cantidad: i.cantidad, precioUnitario: i.precioUnitario, importe: i.subtotal })),
      { conBeneficioCliente: referido.conBeneficioCliente }
    );
    descuentoBeneficio = resultado.descuentoTotal;
  }

  // El profesional puede pagar su propia compra con el saldo que acumuló
  // vendiendo cada marca — el DNI solo no alcanza, hace falta su PIN. El
  // canje en sí (descontarle el saldo de verdad) recién se confirma cuando
  // el personal cobra, ver confirmarCobro en cobros-efectivo/actions.ts —
  // por eso acá solo se guarda la intención (qué marcas eligió).
  let descuentoCanje = 0;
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
  }

  // El cliente puede cubrir parte de lo que le queda por pagar con sus
  // propios puntos WiiGo — solo se calcula acá (para el total que ve en la
  // pantalla), el descuento real de clientes.puntos recién se aplica cuando
  // el personal confirma el cobro (mismo criterio que el resto de esta
  // función: nada se descuenta hasta que la venta esté efectivamente paga).
  let descuentoPuntos = 0;
  let puntosACanjear = 0;
  if (usarPuntosWiigo && idCliente) {
    const montoAntesDePuntos = Math.max(subtotal - descuentoBeneficio - descuentoCanje, 0);
    const infoPuntos = await calcularCanjePuntos(
      supabase,
      idCliente,
      montoAntesDePuntos,
      itemsVenta.map((i) => ({ idMarca: i.idMarca, importe: i.subtotal }))
    );
    descuentoPuntos = infoPuntos.maxDescuento;
    puntosACanjear = infoPuntos.puntosNecesarios;
  }

  // Su saldo a favor (el vuelto guardado), solo con el código del mail verificado
  // y de ESTE cliente. Se le descuenta recién al quedar pagada (confirmarCobro).
  let saldoUsado = 0;
  if (permisoSaldo && idCliente && (await leerCliente(permisoSaldo)) === idCliente) {
    const disponible = await saldoDe(supabase, idCliente);
    saldoUsado = Math.min(disponible, Math.max(subtotal - descuentoBeneficio - descuentoCanje - descuentoPuntos, 0));
  }

  const total = Math.max(subtotal - descuentoBeneficio - descuentoCanje - descuentoPuntos - saldoUsado, 0);
  // Cubierto entero con el saldo: no hay nada que cobrar, se confirma solo (necesita la caja abierta).
  const cubiertoConSaldo = total <= 0 && saldoUsado > 0;
  if (cubiertoConSaldo && !(await turnoAbiertoDeLocal(supabase, idLocal))) {
    return { error: "Este local todavía no abrió caja — pedile a alguien del local que te ayude." };
  }

  // El documento que va a la factura. No se confía en que la pantalla haya
  // mandado algo: se valida acá, igual que el resto de los datos del totem,
  // que es una pantalla pública. Sirve el DNI que el cliente cargó para
  // facturar o, si no, el que ya usó para sus puntos WiiGo.
  const documentoFacturacion =
    (dniFacturacion ?? "").replace(/\D/g, "") || (dni ?? "").replace(/\D/g, "") || null;

  // El monto lo vuelve a chequear el servidor: si la compra lo supera y no
  // llegó ningún documento, la factura la va a rechazar ARCA. Mejor frenar
  // acá, antes de cobrar, que quedar con una venta cobrada sin poder
  // facturarla.
  const montoLimite = await montoQuePideDni();
  if (montoLimite > 0 && total >= montoLimite && !documentoFacturacion) {
    return { error: "Por el monto de la compra necesitamos tu DNI. Volvé atrás y cargalo, por favor." };
  }

  // Con Mercado Pago la plata del cliente se mueve apenas escanea el QR —
  // si en ese momento no hay turno abierto, la confirmación automática del
  // webhook se rechaza (confirmarCobro la exige) y el pedido queda
  // PENDIENTE_PAGO para siempre con el cliente ya habiendo pagado, sin que
  // nadie se entere solo. Mejor no generar el QR directamente si no hay
  // turno — con Efectivo no hace falta este chequeo acá porque no se mueve
  // nada hasta que el personal confirma el cobro a mano.
  if (medioPago === "MERCADO_PAGO" && total > 0) {
    const idTurno = await turnoAbiertoDeLocal(supabase, idLocal);
    if (!idTurno) {
      return { error: "Este local todavía no abrió caja — pedile a alguien del local que te ayude." };
    }
  }

  const { data: venta, error: errorVenta } = await supabase
    .from("ventas")
    .insert({
      canal: "SELF_CHECKOUT",
      id_cliente: idCliente,
      id_local: idLocal,
      subtotal,
      descuento: descuentoBeneficio + descuentoCanje + descuentoPuntos,
      descuento_puntos: descuentoPuntos,
      puntos_canjeados: puntosACanjear,
      total,
      estado: "PENDIENTE_PAGO",
      // Sin nada que cobrar no hay QR: se confirma como efectivo de $0.
      medio_pago: cubiertoConSaldo ? "EFECTIVO" : medioPago,
      ...(saldoUsado > 0 ? { saldo_favor_usado: saldoUsado } : {}),
      usuario: "CLIENTE",
      terminal: `SELF-${idLocal.slice(0, 6).toUpperCase()}`,
      // Solo si alguien dijo el código. Si suma por ser su paciente, lo
      // vuelve a encontrar confirmarCobro por el cliente.
      id_codigo_profesional: referido.contarUso ? referido.idCodigo : null,
      id_profesional_canje: canje && canje.marcas.length > 0 ? canje.idProfesional : null,
      marcas_canje: canje && canje.marcas.length > 0 ? canje.marcas : null,
      // Queda estampado en la venta para que la facturación lo encuentre
      // después: el cobro lo puede confirmar el webhook de Mercado Pago, que
      // no sabe nada de lo que se cargó en la pantalla. 96 = DNI.
      // El totem factura siempre a consumidor final, nunca Factura A.
      factura_doc_tipo: documentoFacturacion ? 96 : null,
      factura_doc_nro: documentoFacturacion,
    })
    .select("id_venta, numero")
    .single();
  if (errorVenta) return { error: friendlyDbError(errorVenta) };

  const filasDetalle = itemsVenta.map((i) => ({
    id_venta: venta.id_venta,
    id_variante: i.idVariante,
    id_marca: i.idMarca,
    cantidad: i.cantidad,
    precio_unitario: i.precioUnitario,
    subtotal: i.subtotal,
    // Solo en lo que entró en un combo: así confirmarCobro lo deja fuera del referido.
    ...(i.idCombo ? { id_combo: i.idCombo } : {}),
  }));
  // Con el costo del momento: las ventas hechas no cambian si después sube (lib/costoAlVender.ts).
  const { error: errorDetalle } = await insertarRenglonesVenta(supabase, filasDetalle);
  if (errorDetalle) return { error: friendlyDbError(errorDetalle) };

    if (cubiertoConSaldo) {
      const cobro = await confirmarCobro(venta.id_venta as string, 0, undefined, "CLIENTE (saldo a favor)");
      if (cobro.error) return { error: cobro.error };
    }

    let qrImagen: string | undefined;
    if (medioPago === "MERCADO_PAGO" && total > 0) {
      const { data: cfg } = await supabase
        .from("configuracion")
        .select("valor")
        .eq("parametro", "MP_EXTERNAL_POS_ID")
        .maybeSingle();
      const externalPosId = cfg?.valor;
      if (!externalPosId) {
        return { error: "Mercado Pago todavía no está conectado — pedile a un administrador que lo conecte en Configuración." };
      }
      try {
        const orden = await crearOrdenQrMp({
          idVenta: venta.id_venta,
          total,
          externalPosId,
          descripcion: `Pedido WiiGo #${venta.numero}`,
        });
        qrImagen = await QRCode.toDataURL(orden.qrData, { margin: 1, width: 400 });
        await supabase.from("ventas").update({ id_orden_mp: orden.idOrden }).eq("id_venta", venta.id_venta);
      } catch (err) {
        return { error: err instanceof Error ? err.message : "No se pudo generar el QR de Mercado Pago" };
      }
    }

    return {
      error: null,
      pedido: {
        idVenta: venta.id_venta,
        numero: venta.numero as number,
        total,
        descuento: descuentoBeneficio + descuentoPuntos,
        qrImagen,
        saldoUsado,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo confirmar el pedido" };
  }
}

// El totem consulta esto cada pocos segundos mientras espera que el
// personal confirme el cobro en efectivo (o, a futuro, que Mercado Pago
// avise el pago vía webhook) — así la pantalla pasa sola al ticket final
// sin que el cliente tenga que tocar nada.
export async function estadoPedido(idVenta: string) {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("ventas")
    .select("estado, numero, total")
    .eq("id_venta", idVenta)
    .maybeSingle();
  if (error) throw new Error(friendlyDbError(error));
  if (!data) throw new Error("No se encontró el pedido");
  return { estado: data.estado as string, numero: data.numero as number, total: data.total as number };
}

// El cliente puede arrepentirse mientras espera el pago (Efectivo o
// Mercado Pago) y cancelar desde la propia pantalla del totem.
//
// Si ya pagó y Mercado Pago lo está aprobando, no se cancela: `pagoEnCurso`.
// La venta queda pendiente y se registra sola (ver lib/pagoTardio.ts).
export async function cancelarPedidoCliente(idVenta: string): Promise<{ error: string | null; pagoEnCurso?: boolean }> {
  const supabase = getSupabaseServerClient();
  if (await hayPagoEnCurso(supabase, idVenta)) return { error: null, pagoEnCurso: true };
  const { error } = await supabase
    .from("ventas")
    .update({ estado: "CANCELADA", motivo_cancelacion: "Cancelado por el cliente", fecha_cancelacion: new Date().toISOString() })
    .eq("id_venta", idVenta)
    .eq("estado", "PENDIENTE_PAGO");
  if (error) return { error: friendlyDbError(error) };
  return { error: null };
}
