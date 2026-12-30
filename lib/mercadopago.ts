// Integración con la API de Mercado Pago (Orders API) para el QR dinámico
// del self-checkout. Todo pasa por acá — nada de credenciales ni llamadas a
// Mercado Pago sueltas en otros archivos.
//
// Documentación de referencia (Orders API + QR Code):
// https://www.mercadopago.com.ar/developers/es/docs/qr-code
//
// El Access Token vive SOLO en la variable de entorno MP_ACCESS_TOKEN
// (cargada en Vercel) — nunca se pisa ni se expone al cliente.

import { randomUUID } from "crypto";

const MP_API = "https://api.mercadopago.com";

function accessToken(): string {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) throw new Error("Falta configurar la variable MP_ACCESS_TOKEN en Vercel.");
  return token;
}

// permitir404: para búsquedas (stores/search, pos) — una cuenta que todavía
// no tiene ninguna sucursal/caja creada puede devolver 404 en vez de un
// listado vacío. En esos casos un 404 significa "no existe todavía", no un
// error real, así que se devuelve null en vez de cortar con una excepción.
async function mpFetch(path: string, init: RequestInit = {}, permitir404 = false) {
  const res = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken()}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  if (permitir404 && res.status === 404) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detalle =
      data?.message ||
      data?.error ||
      (Array.isArray(data?.cause) && data.cause[0]?.description) ||
      `Mercado Pago devolvió un error (${res.status})`;
    throw new Error(typeof detalle === "string" ? detalle : JSON.stringify(detalle));
  }
  return data;
}

/**
 * Reintegro al cliente, total o parcial.
 *
 * Sin `monto` devuelve todo el pago; con `monto`, solo esa parte — que es lo
 * que hace falta cuando el cliente devuelve un producto de tres.
 *
 * La clave de idempotencia va armada con el id del pago y el monto, así un
 * doble clic o un reintento no le devuelven la plata dos veces. Mercado Pago
 * reconoce la clave repetida y responde el mismo reintegro en vez de crear
 * otro.
 *
 * Ojo: Mercado Pago no acepta reintegros de pagos viejos (el límite lo pone
 * ellos, no nosotros). En ese caso tira error y hay que resolverlo por fuera.
 */
export async function reintegrarPagoMp(params: {
  idPagoMp: string;
  monto?: number;
  referencia: string;
}): Promise<{ id: string; monto: number }> {
  const cuerpo = params.monto !== undefined ? JSON.stringify({ amount: Number(params.monto.toFixed(2)) }) : "{}";

  const data = await mpFetch(`/v1/payments/${params.idPagoMp}/refunds`, {
    method: "POST",
    body: cuerpo,
    headers: { "X-Idempotency-Key": `wiigo-dev-${params.referencia}` },
  });

  return { id: String(data?.id ?? ""), monto: Number(data?.amount ?? params.monto ?? 0) };
}

// ---- Reporte de liberaciones (Cobros digitales, 2026-11-17) ----
// Cada movimiento de la cuenta con lo que Mercado Pago descontó de verdad:
// comisión (con IVA), impuestos y retenciones, neto. Documentación:
// https://www.mercadopago.com.ar/developers/es/docs/reports/released-money/api

/** Las columnas que lee lib/cobrosDigitales.ts. Las primeras son las indispensables. */
export const COLUMNAS_LIBERACIONES_BASE = [
  "DATE", "SOURCE_ID", "EXTERNAL_REFERENCE", "RECORD_TYPE", "DESCRIPTION",
  "NET_CREDIT_AMOUNT", "NET_DEBIT_AMOUNT", "GROSS_AMOUNT", "MP_FEE_AMOUNT",
  "FINANCING_FEE_AMOUNT", "SHIPPING_FEE_AMOUNT", "TAXES_AMOUNT", "COUPON_AMOUNT",
  "INSTALLMENTS", "PAYMENT_METHOD", "PAYMENT_METHOD_TYPE", "TRANSACTION_DATE", "TRANSACTION_APPROVAL_DATE",
];
export const COLUMNAS_LIBERACIONES_EXTRA = [
  "TAX_DETAIL", "TAXES_DISAGGREGATED", "ORDER_MP", "POS_NAME", "EXTERNAL_POS_ID",
  "POI_WALLET_NAME", "POI_BANK_NAME", "OPERATION_TAGS", "METADATA", "BALANCE_AMOUNT",
];

export async function leerConfigLiberacionesMp(): Promise<{ columns?: { key: string }[] } | null> {
  return mpFetch("/v1/account/release_report/config", {}, true);
}

/**
 * Deja configurado el reporte con nuestras columnas. Si la cuenta ya tenía una
 * configuración (por ejemplo, la que usa el contador), se le SUMAN las nuestras
 * y se respeta el resto. No activa la generación automática: el sistema lo pide
 * solo cada noche (app/api/cron/cobros-digitales).
 */
export async function configurarLiberacionesMp(columnas: string[]) {
  const actual = await leerConfigLiberacionesMp();
  if (!actual) {
    return mpFetch("/v1/account/release_report/config", {
      method: "POST",
      body: JSON.stringify({
        columns: columnas.map((key) => ({ key })),
        file_name_prefix: "wiigo-cobros",
        // Igual que el ejemplo de la documentación: con «daily» respondía
        // «Invalid frequency». No se activa la generación automática, así que
        // da igual cuál sea: el sistema pide el reporte cada mañana (17/11).
        frequency: { hour: 0, type: "monthly", value: 1 },
        display_timezone: "GMT-03",
        report_translation: "en",
        // Mercado Pago los exige aunque no se usen: sin ellos responde
        // «Invalid execute_after_withdrawal» (17/11).
        include_withdrawal_at_end: false,
        execute_after_withdrawal: false,
        check_available_balance: false,
        compensate_detail: false,
      }),
    });
  }
  const tiene = new Set((actual.columns ?? []).map((c) => c.key));
  const faltan = columnas.filter((c) => !tiene.has(c));
  if (faltan.length === 0) return actual;
  // Se reenvía solo lo que Mercado Pago acepta y con valor válido: devolver la
  // configuración tal cual la leyó (con campos vacíos o de solo lectura) la
  // rechaza con «Invalid execute_after_withdrawal» (17/11).
  const a = actual as Record<string, unknown>;
  const cuerpo: Record<string, unknown> = { columns: [...(actual.columns ?? []), ...faltan.map((key) => ({ key }))] };
  for (const k of ["file_name_prefix", "display_timezone", "report_translation", "separator"]) if (typeof a[k] === "string" && a[k]) cuerpo[k] = a[k];
  for (const k of ["include_withdrawal_at_end", "execute_after_withdrawal", "check_available_balance", "compensate_detail"]) cuerpo[k] = typeof a[k] === "boolean" ? a[k] : false;
  if (a.frequency && typeof a.frequency === "object") cuerpo.frequency = a.frequency;
  if (Array.isArray(a.notification_email_list) && a.notification_email_list.length) cuerpo.notification_email_list = a.notification_email_list;
  if (a.sftp_info && typeof a.sftp_info === "object" && Object.keys(a.sftp_info).length) cuerpo.sftp_info = a.sftp_info;
  if (!cuerpo.file_name_prefix) cuerpo.file_name_prefix = "wiigo-cobros";
  if (!cuerpo.frequency) cuerpo.frequency = { hour: 0, type: "monthly", value: 1 };
  return mpFetch("/v1/account/release_report/config", { method: "PUT", body: JSON.stringify(cuerpo) });
}

/** Pide el reporte de un rango de fechas. Mercado Pago lo arma en unos minutos. */
export async function pedirReporteLiberacionesMp(desde: Date, hasta: Date) {
  const iso = (d: Date) => d.toISOString().slice(0, 19) + "Z";
  return mpFetch("/v1/account/release_report", {
    method: "POST",
    body: JSON.stringify({ begin_date: iso(desde), end_date: iso(hasta) }),
  });
}

export type ReporteMp = { id?: number; file_name?: string | null; status?: string; begin_date?: string; end_date?: string; date_created?: string };

/**
 * Los reportes de la cuenta. Se usa la búsqueda (`/search`, trae `file_name`);
 * la lista (`/list`) vuelve vacía o sin nombre de archivo (17/11).
 */
export async function listarReportesLiberacionesMp(): Promise<ReporteMp[]> {
  const data = await mpFetch("/v1/account/release_report/search?limit=50", {}, true);
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data)) return data;
  const lista = await mpFetch("/v1/account/release_report/list", {}, true);
  return Array.isArray(lista) ? lista : [];
}

/** Un pedido de reporte por su número (el `id` que devolvió el pedido): dice su estado y, al terminar, el archivo. */
export async function tareaLiberacionesMp(id: number | string): Promise<ReporteMp | null> {
  return mpFetch(`/v1/account/release_report/task/${encodeURIComponent(String(id))}`, {}, true);
}

/** Diagnóstico (17/11): la respuesta cruda de la lista de reportes, para ver su forma. */
export async function listaCrudaLiberacionesMp(): Promise<string> {
  const res = await fetch(`${MP_API}/v1/account/release_report/search?limit=5`, {
    headers: { Authorization: `Bearer ${accessToken()}` },
    cache: "no-store",
  });
  const texto = await res.text();
  return `${res.status} ${texto.slice(0, 600)}`;
}

/** Baja el archivo (CSV) de un reporte ya generado. */
export async function bajarReporteLiberacionesMp(nombre: string): Promise<string> {
  const res = await fetch(`${MP_API}/v1/account/release_report/${encodeURIComponent(nombre)}`, {
    headers: { Authorization: `Bearer ${accessToken()}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Mercado Pago no entregó el reporte ${nombre} (${res.status})`);
  return res.text();
}

export async function obtenerUsuarioMp(): Promise<{ id: number; nickname?: string }> {
  return mpFetch("/users/me");
}

// Si ya se había creado antes (mismo external_id), Mercado Pago no deja
// crearla de nuevo — hay que buscarla y reusarla. Ver crearSucursalMp/
// crearCajaMp abajo, que siguen existiendo por si hace falta crear una
// sucursal o caja nueva desde cero.
export async function buscarSucursalMp(userId: number, externalId: string): Promise<{ id: string } | null> {
  const data = await mpFetch(`/users/${userId}/stores/search?external_id=${encodeURIComponent(externalId)}`, {}, true);
  const encontrada = data?.results?.[0];
  return encontrada ? { id: encontrada.id } : null;
}

export async function buscarCajaMp(externalPosId: string, externalStoreId: string): Promise<{ id: number; external_id: string } | null> {
  const data = await mpFetch(
    `/pos?external_id=${encodeURIComponent(externalPosId)}&external_store_id=${encodeURIComponent(externalStoreId)}`,
    {},
    true
  );
  const encontrada = data?.results?.[0];
  return encontrada ? { id: encontrada.id, external_id: encontrada.external_id } : null;
}

export async function crearSucursalMp(
  userId: number,
  nombre: string,
  externalId: string,
  ubicacion: { calle: string; altura: string; ciudad: string; provincia: string; latitud: number; longitud: number }
): Promise<{ id: string }> {
  return mpFetch(`/users/${userId}/stores`, {
    method: "POST",
    body: JSON.stringify({
      name: nombre,
      external_id: externalId,
      location: {
        street_name: ubicacion.calle,
        street_number: ubicacion.altura,
        city_name: ubicacion.ciudad,
        state_name: ubicacion.provincia,
        latitude: ubicacion.latitud,
        longitude: ubicacion.longitud,
      },
    }),
  });
}

export async function crearCajaMp(params: {
  storeId: string;
  externalStoreId: string;
  externalPosId: string;
  nombre: string;
}): Promise<{ id: number; external_id: string }> {
  return mpFetch("/pos", {
    method: "POST",
    body: JSON.stringify({
      name: params.nombre,
      fixed_amount: false,
      store_id: params.storeId,
      external_store_id: params.externalStoreId,
      external_id: params.externalPosId,
      category: 621102,
    }),
  });
}

export type OrdenQrMp = {
  idOrden: string;
  qrData: string;
};

// Crea una orden de tipo QR por el monto exacto del pedido — cada venta
// genera un QR nuevo, no reutiliza uno fijo. external_reference queda con
// el id de la venta de WiiGo, así el webhook puede volver a encontrarla.
export async function crearOrdenQrMp(params: {
  idVenta: string;
  total: number;
  externalPosId: string;
  descripcion: string;
}): Promise<OrdenQrMp> {
  const data = await mpFetch("/v1/orders", {
    method: "POST",
    headers: { "X-Idempotency-Key": randomUUID() },
    body: JSON.stringify({
      type: "qr",
      total_amount: params.total.toFixed(2),
      external_reference: params.idVenta,
      description: params.descripcion.slice(0, 150),
      config: {
        qr: {
          external_pos_id: params.externalPosId,
          mode: "dynamic",
        },
      },
      transactions: {
        payments: [{ amount: params.total.toFixed(2) }],
      },
    }),
  });
  const qrData = data?.type_response?.qr_data;
  if (!data?.id || !qrData) throw new Error("Mercado Pago no devolvió el QR de la orden.");
  return { idOrden: data.id, qrData };
}

export async function obtenerOrdenMp(idOrden: string) {
  return mpFetch(`/v1/orders/${idOrden}`);
}

/**
 * Anula el QR en Mercado Pago, para que no se pueda pagar un pedido cancelado.
 *
 * Mercado Pago no deja anularlo si hay un pago en curso (error
 * instore_order_locked_error) o si ya se pagó: es la forma de saber que el
 * cliente YA pagó aunque todavía no esté aprobado. El 24/12 la venta #272 se
 * pagó por transferencia a las 12:10:14, se canceló a las 12:11:15 y Mercado
 * Pago la aprobó a las 12:20: entró la plata y la venta quedó cancelada.
 *
 *   ANULADA   → el QR ya no sirve, se puede cancelar tranquilo
 *   PAGADA    → la plata ya entró
 *   EN_CURSO  → pagó y falta que lo aprueben
 *   NO_SE_SUPO → Mercado Pago no contestó o contestó otra cosa. Se cancela
 *                igual: si después entra el pago, lo registra el aviso
 *                (app/api/mercadopago-webhook).
 */
export async function anularOrdenMp(idOrden: string): Promise<"ANULADA" | "PAGADA" | "EN_CURSO" | "NO_SE_SUPO"> {
  try {
    const res = await fetch(`${MP_API}/v1/orders/${idOrden}/cancel`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken()}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": randomUUID(),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) return "ANULADA";
    const texto = await res.text().catch(() => "");
    if (texto.includes("instore_order_locked_error")) return "EN_CURSO";
    if (texto.includes("order_already_canceled")) return "ANULADA";

    const orden = await mpFetch(`/v1/orders/${idOrden}`, { signal: AbortSignal.timeout(6000) });
    if (orden?.status === "processed") return "PAGADA";
    if (["canceled", "expired", "refunded"].includes(orden?.status)) return "ANULADA";
    console.error("MP: no se pudo anular la orden", idOrden, res.status, texto.slice(0, 300));
    return "NO_SE_SUPO";
  } catch (err) {
    console.error("MP: no se pudo anular la orden", idOrden, err);
    return "NO_SE_SUPO";
  }
}

// Traduce la forma de pago real que usó el cliente (que informa Mercado
// Pago dentro de la propia orden, en transactions.payments[0].payment_method)
// a las mismas categorías que ya se cargan en Configuración → Comisión de
// Mercado Pago (ver FORMAS_PAGO_MP en app/(app)/cobros-efectivo/actions.ts)
// — así la comisión se calcula con la tasa correcta según cómo pagó, no una
// tasa única.
//
// Los ids de pago de la Orders API (con prefijo "PAY...") no son
// compatibles con el endpoint clásico GET /v1/payments/{id} (que espera un
// id numérico y devuelve 404 con estos) — por eso la forma de pago se lee
// directo del objeto payment_method que ya viene incluido en la orden, sin
// necesidad de una llamada aparte.
//
// CUOTAS_SIN_INTERES es, en la cuenta de Mercado Pago, «Cuotas sin tarjeta»
// (Mercado Crédito: el cliente paga en cuotas con un préstamo de Mercado
// Pago, sin tarjeta). Cuesta 1,38% al instante (Gonzalo, 2026-11-04). La
// clave se dejó con el nombre viejo para no migrar las ventas guardadas.
//
// La tarjeta de crédito va siempre como CREDITO, en 1 o en varias cuotas:
// desde 2026-11-04 Gonzalo la tiene desactivada en el QR (el crédito se
// cobra con el posnet), y si se reactiva, cuesta lo del crédito y no lo de
// Mercado Crédito.
//
// Antes, cualquier cosa que no fuera de las de arriba caía en CREDITO. Así
// quedó la venta #15 (2026-11-12), que la clienta pagó con MODO desde su
// cuenta: Mercado Pago no cobró comisión y el sistema le restaba la del
// crédito (6,15 % + IVA). Ahora crédito es solo la tarjeta de crédito, y lo
// demás que no es tarjeta (transferencia desde MODO o un banco) va como
// TRANSFERENCIA. Si no viene el tipo, se sigue suponiendo lo más caro.
export function mapearFormaPagoMp(paymentMethod: {
  id?: string;
  type?: string;
  installments?: number;
}): "DINERO_CUENTA" | "DEBITO" | "CUOTAS_SIN_INTERES" | "PREPAGA" | "CREDITO" | "TRANSFERENCIA" {
  const tipo = paymentMethod.type;
  if (tipo === "account_money") return "DINERO_CUENTA";
  if (tipo === "debit_card") return "DEBITO";
  if (tipo === "prepaid_card") return "PREPAGA";
  if (paymentMethod.id === "consumer_credits" || tipo === "digital_currency" || tipo === "consumer_credits") return "CUOTAS_SIN_INTERES";
  if (tipo === "credit_card" || !tipo) return "CREDITO";
  return "TRANSFERENCIA";
}
