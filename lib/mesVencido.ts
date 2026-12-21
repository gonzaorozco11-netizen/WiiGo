/**
 * Los honorarios (contador, community) se pagan a mes vencido (Gonzalo, 21/12):
 * lo que se paga en un mes es el trabajo del mes anterior. "2026-12" → "2026-11".
 */
export function mesAnterior(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}
