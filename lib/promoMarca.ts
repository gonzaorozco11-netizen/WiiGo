// Promo de una marca «llevando otra cosa» (Gonzalo, 16/12: «con la compra de cualquier producto en la
// tienda tienen un 20 % de descuento en toda la marca Crislo… solo si lleva otra cosa de la tienda»).
//
// - Si en la compra hay al menos un producto de OTRA marca (por `minimoOtro` pesos o más), cada producto
//   de la marca de la promo baja `porcentaje` sobre el precio de lista.
// - No se suma con el precio de efectivo ni con otra oferta: gana el más barato (lib/precios.ts).
// - Vale entre `desde` y `hasta` (fechas de Argentina, inclusive).
// - Se guarda en configuracion (PROMO_MARCA_CON_OTRO) como JSON; sin el parámetro, no hay promo.
// - La liquidación sale sola: se calcula sobre lo que se vendió de verdad.

export const PARAMETRO_PROMO_MARCA = "PROMO_MARCA_CON_OTRO";

export type PromoMarca = {
  idMarca: string;
  nombreMarca: string;
  porcentaje: number;
  /** Lo mínimo que tiene que sumar lo de otras marcas (0 = cualquier cosa). */
  minimoOtro: number;
  /** AAAA-MM-DD, inclusive. */
  desde: string;
  hasta: string;
};

const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);

/** La promo si está vigente hoy; si no, null. */
export function leerPromoMarca(valor: string | null | undefined): PromoMarca | null {
  if (!valor) return null;
  try {
    const p = JSON.parse(valor) as Partial<PromoMarca>;
    if (!p.idMarca || !(Number(p.porcentaje) > 0) || !p.desde || !p.hasta) return null;
    const hoy = hoyAR();
    if (hoy < p.desde || hoy > p.hasta) return null;
    return {
      idMarca: p.idMarca,
      nombreMarca: p.nombreMarca ?? "la marca",
      porcentaje: Math.min(90, Number(p.porcentaje)),
      minimoOtro: Math.max(0, Number(p.minimoOtro ?? 0)),
      desde: p.desde,
      hasta: p.hasta,
    };
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function traerPromoMarca(supabase: any): Promise<PromoMarca | null> {
  try {
    const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_PROMO_MARCA).maybeSingle();
    return leerPromoMarca((data?.valor as string | undefined) ?? null);
  } catch {
    return null;
  }
}

/** ¿Se activa con esta compra? `importe` = precio de lista × cantidad de cada renglón. */
export function promoSeActiva(promo: PromoMarca | null, lineas: { idMarca: string | null | undefined; importe: number }[]): boolean {
  if (!promo) return false;
  const hayDeLaMarca = lineas.some((l) => l.idMarca === promo.idMarca);
  const otro = lineas.filter((l) => l.idMarca !== promo.idMarca).reduce((a, l) => a + l.importe, 0);
  const hayOtro = lineas.some((l) => l.idMarca !== promo.idMarca && l.importe > 0);
  return hayDeLaMarca && hayOtro && otro >= promo.minimoOtro;
}

/** El porcentaje que lleva un producto en esta compra (0 si no corresponde). */
export function porcentajePromo(promo: PromoMarca | null, activa: boolean, idMarca: string | null | undefined): number {
  return promo && activa && idMarca === promo.idMarca ? promo.porcentaje : 0;
}

/** Fecha corta para carteles: «5/1». */
export function hastaCorto(promo: PromoMarca): string {
  const [, m, d] = promo.hasta.split("-");
  return `${Number(d)}/${Number(m)}`;
}
