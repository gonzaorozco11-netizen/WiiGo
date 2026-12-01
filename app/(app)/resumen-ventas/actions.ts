"use server";

import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { devueltoPorDetalle, netearRenglon } from "@/lib/devueltoPorDetalle";
import { costoDelRenglon } from "@/lib/costoAlVender";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { ventasDelPeriodo } from "@/lib/ventasDelDia";
import type { VentasDelDia } from "@/lib/desgloseVenta";

/**
 * Resumen de ventas (1/12): todas las ventas del período con el mismo desglose
 * que «Ventas de hoy» del Inicio (lib/ventasDelDia.ts), y cada producto con lo suyo.
 */
export async function desgloseDelPeriodo(desde: string, hasta: string): Promise<{ datos?: VentasDelDia; error?: string }> {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "resumen-ventas")) return { error: "No tenés acceso a esta pantalla." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) {
    return { error: "Revisá las fechas: «Desde» tiene que ser antes que «Hasta»." };
  }
  try {
    return { datos: await ventasDelPeriodo(getSupabaseServerClient(), desde, hasta) };
  } catch (e) {
    return { error: friendlyDbError(e as { message: string }) };
  }
}

// 2 decimales, no pesos enteros — si se redondea a entero en cada línea, la
// suma de muchas líneas puede terminar desviada del total real.
function redondear2(valor: number) {
  return Math.round(valor * 100) / 100;
}

export type DetalleLineaVenta = {
  nombreProducto: string;
  marca: string;
  cantidad: number;
  subtotal: number;
};

export type LineaResumenVentas = {
  idVenta: string;
  numeroVenta: number;
  fecha: string;
  medioPago: string | null;
  canal: string | null;
  local: string;
  cantidadItems: number;
  /** La suma de los renglones a precio de lista, ya sin lo devuelto. */
  bruto: number;
  /** Lo que el cliente no pagó: código de profesional, puntos, canje. */
  descuento: number;
  /** Lo que de verdad entró: bruto − descuento. */
  totalFacturado: number;
  costo: number;
  margen: number;
  margenPorcentaje: number;
  detalle: DetalleLineaVenta[];
};

// Resumen de TODO lo vendido en un rango de fechas, una fila por venta —
// mezcla marca propia, proveedores y marcas en consignación, sin importar
// canal (POS/Self Checkout) ni local.
//
// El margen se calcula distinto según el tipo de marca de cada línea dentro
// de la venta, porque son negocios distintos: en marca propia (y
// proveedores como Alifrut, que usan el mismo tipo "PROPIA") WiiGo compró
// esa mercadería, así que el margen real es venta − costo. En consignación
// WiiGo nunca compró el producto — la mercadería es de la marca — así que
// no hay "costo" que restarle; lo que WiiGo gana ahí es el royalty, y eso
// es lo que se suma como margen. Un mismo carrito puede mezclar líneas de
// los dos tipos — el margen de la venta es la suma de cada línea calculada
// con su propia regla.
const LIMITE_VENTAS = 3000;

export async function calcularResumenVentas(
  desde: string,
  hasta: string
): Promise<{
  lineas: LineaResumenVentas[];
  totalFacturado: number;
  totalBruto: number;
  totalDescuento: number;
  totalMargen: number;
  posibleTruncado: boolean;
}> {
  const supabase = getSupabaseServerClient();

  const { data: ventas, error: errorVentas } = await supabase
    .from("ventas")
    // `descuento` es lo que el cliente NO pagó: código de profesional, canje
    // de puntos, canje de profesional. Sin esta columna el resumen informaba
    // la suma de los renglones y la llamaba facturado, que es el precio de
    // lista — plata que nunca entró.
    .select("id_venta, numero, fecha, medio_pago, canal, id_local, descuento")
    .eq("estado", "PAGADA")
    .gte("fecha", `${desde}T00:00:00`)
    .lte("fecha", `${hasta}T23:59:59`)
    .order("fecha", { ascending: false })
    .limit(LIMITE_VENTAS);
  if (errorVentas) throw new Error(friendlyDbError(errorVentas));
  const posibleTruncado = (ventas ?? []).length === LIMITE_VENTAS;
  if (!ventas || ventas.length === 0)
    return { lineas: [], totalFacturado: 0, totalBruto: 0, totalDescuento: 0, totalMargen: 0, posibleTruncado: false };
  const ventaPorId = new Map(ventas.map((v) => [v.id_venta as string, v]));
  const idsVenta = ventas.map((v) => v.id_venta as string);

  const idsLocal = [...new Set(ventas.map((v) => v.id_local as string).filter(Boolean))];
  const { data: locales } = await supabase
    .from("locales")
    .select("id_local, nombre")
    .in("id_local", idsLocal.length > 0 ? idsLocal : ["00000000-0000-0000-0000-000000000000"]);
  const localPorId = new Map((locales ?? []).map((l) => [l.id_local as string, l.nombre as string]));

  const { data: detalle, error: errorDetalle } = await supabase
    .from("detalle_ventas")
    .select("id_detalle, id_venta, id_variante, cantidad, subtotal, costo_unitario")
    .in("id_venta", idsVenta);
  if (errorDetalle) throw new Error(friendlyDbError(errorDetalle));
  if (!detalle || detalle.length === 0)
    return { lineas: [], totalFacturado: 0, totalBruto: 0, totalDescuento: 0, totalMargen: 0, posibleTruncado };

  const idsVariante = [...new Set(detalle.map((d) => d.id_variante as string))];
  const { data: variantes } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre")
    .in("id_variante", idsVariante);
  const varianteInfoPorId = new Map((variantes ?? []).map((v) => [v.id_variante as string, v]));
  const productoPorVariante = new Map((variantes ?? []).map((v) => [v.id_variante as string, v.id_producto as string]));

  const idsProducto = [...new Set([...productoPorVariante.values()])];
  const { data: productos } = await supabase
    .from("productos")
    .select("id_producto, nombre, costo_informado, id_marca")
    .in("id_producto", idsProducto.length > 0 ? idsProducto : ["00000000-0000-0000-0000-000000000000"]);
  const productoPorId = new Map((productos ?? []).map((p) => [p.id_producto as string, p]));

  const nombreProductoLinea = (idVariante: string) => {
    const variante = varianteInfoPorId.get(idVariante);
    const producto = variante ? productoPorId.get(variante.id_producto as string) : undefined;
    const base = producto?.nombre ?? "Producto";
    return variante && variante.nombre !== "Único" ? `${base} — ${variante.nombre}` : base;
  };

  // Lo que volvió al local, renglón por renglón. Se descuenta acá, en la
  // línea, y no al final sobre el total: así el margen tampoco cuenta lo que
  // se devolvió. Ver lib/devueltoPorDetalle.ts.
  const devueltos = await devueltoPorDetalle(
    supabase,
    detalle.map((d) => d.id_detalle as string)
  );

  const idsMarca = [...new Set((productos ?? []).map((p) => p.id_marca as string).filter(Boolean))];
  const { data: marcas } = await supabase
    .from("marcas")
    .select("id_marca, nombre, tipo_comercializacion, royalty_porcentaje")
    .in("id_marca", idsMarca.length > 0 ? idsMarca : ["00000000-0000-0000-0000-000000000000"]);
  const marcaPorId = new Map((marcas ?? []).map((m) => [m.id_marca as string, m]));

  const acumPorVenta = new Map<
    string,
    { items: number; total: number; costo: number; margen: number; detalle: DetalleLineaVenta[] }
  >();
  for (const d of detalle) {
    const idVenta = d.id_venta as string;
    const idProducto = productoPorVariante.get(d.id_variante as string);
    const producto = idProducto ? productoPorId.get(idProducto) : undefined;
    const marca = producto?.id_marca ? marcaPorId.get(producto.id_marca as string) : undefined;
    const tipo = marca?.tipo_comercializacion ?? "PROPIA";
    const { cantidad: cantidadLinea, subtotal: subtotalLinea } = netearRenglon(
      d.cantidad as number,
      d.subtotal as number,
      devueltos.get(d.id_detalle as string)
    );
    // Devuelto entero: el renglón no deja rastro en el resumen.
    if (cantidadLinea <= 0 && subtotalLinea <= 0) continue;

    let costoLinea = 0;
    let margenLinea = 0;
    if (tipo === "CONSIGNACION") {
      margenLinea = redondear2(subtotalLinea * ((marca?.royalty_porcentaje ?? 0) / 100));
    } else {
      // El costo que tenía cuando se vendió; lo vendido antes de guardarlo, el de hoy (lib/costoAlVender.ts).
      costoLinea = redondear2(costoDelRenglon(d.costo_unitario, producto?.costo_informado) * cantidadLinea);
      margenLinea = redondear2(subtotalLinea - costoLinea);
    }

    const actual = acumPorVenta.get(idVenta) ?? { items: 0, total: 0, costo: 0, margen: 0, detalle: [] };
    actual.items += cantidadLinea;
    actual.total += subtotalLinea;
    actual.costo += costoLinea;
    actual.margen += margenLinea;
    actual.detalle.push({
      nombreProducto: nombreProductoLinea(d.id_variante as string),
      marca: marca?.nombre ?? "—",
      cantidad: cantidadLinea,
      subtotal: redondear2(subtotalLinea),
    });
    acumPorVenta.set(idVenta, actual);
  }

  const lineas: LineaResumenVentas[] = [];
  for (const [idVenta, acum] of acumPorVenta) {
    const venta = ventaPorId.get(idVenta);
    if (!venta) continue;
    // Tres números distintos y los tres se muestran, porque responden cosas
    // distintas: a cuánto estaban los productos, cuánto se resignó y cuánto
    // entró. Antes se informaba el primero con el nombre del tercero.
    const bruto = redondear2(acum.total);
    const descuento = redondear2((venta.descuento as number) ?? 0);
    const totalFacturado = redondear2(Math.max(bruto - descuento, 0));
    const margen = redondear2(acum.margen);
    lineas.push({
      idVenta,
      numeroVenta: venta.numero as number,
      fecha: venta.fecha as string,
      medioPago: venta.medio_pago as string | null,
      canal: (venta.canal as string | null) ?? null,
      local: venta.id_local ? localPorId.get(venta.id_local as string) ?? "—" : "—",
      cantidadItems: acum.items,
      bruto,
      descuento,
      totalFacturado,
      detalle: acum.detalle,
      costo: redondear2(acum.costo),
      margen,
      margenPorcentaje: totalFacturado > 0 ? (margen / totalFacturado) * 100 : 0,
    });
  }

  lineas.sort((a, b) => b.fecha.localeCompare(a.fecha));

  const totalFacturado = redondear2(lineas.reduce((acc, l) => acc + l.totalFacturado, 0));
  const totalBruto = redondear2(lineas.reduce((acc, l) => acc + l.bruto, 0));
  const totalDescuento = redondear2(lineas.reduce((acc, l) => acc + l.descuento, 0));
  const totalMargen = redondear2(lineas.reduce((acc, l) => acc + l.margen, 0));

  return { lineas, totalFacturado, totalBruto, totalDescuento, totalMargen, posibleTruncado };
}
