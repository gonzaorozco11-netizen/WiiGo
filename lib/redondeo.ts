/**
 * Redondeo en efectivo (Gonzalo, 17/12): si el cliente entrega un poco menos que el
 * total (por ejemplo $2.000 por $2.040), el cajero lo cierra como «Redondeo» y la
 * diferencia la pone WiiGo. La venta y la factura quedan por el total; en
 * ventas.redondeo_efectivo se anota lo que faltó, y el arqueo lo descuenta.
 */
export const REDONDEO_MAXIMO = 50;
