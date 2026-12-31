/**
 * Un celular argentino como lo pide WhatsApp: 549 + código de área + número.
 * Acepta «261 555-1234», «0261 15 555 1234», «+54 9 261 5551234» o solo los 7
 * números de Mendoza. Devuelve null si no se entiende.
 */
export function telefonoWhatsapp(texto: string): string | null {
  let d = texto.replace(/\D/g, "").replace(/^00/, "");
  if (d.startsWith("54") && d.length >= 12) d = d.slice(2);
  if (d.startsWith("9") && d.length >= 11) d = d.slice(1);
  d = d.replace(/^0/, "");
  // El 15 va entre el código de área (2 a 4 números) y el resto.
  if (d.length === 12) for (const n of [3, 4, 2]) if (d.slice(n, n + 2) === "15") { d = d.slice(0, n) + d.slice(n + 2); break; }
  if (d.length === 9 && d.startsWith("15")) d = d.slice(2);
  if (d.length === 7) d = `261${d}`;
  return d.length === 10 && !/(\d)\1{6}$/.test(d) ? `549${d}` : null;
}
