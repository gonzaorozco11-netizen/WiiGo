// El WhatsApp que deja un cliente en la tienda (Gonzalo, 28/11): se guarda con
// los 10 dígitos de siempre (característica + número, sin 0 ni 15), así el
// botón «Avisar por WhatsApp» arma bien el link (linkWhatsApp le suma el 549).
// Sin imports de servidor: lo puede usar cualquiera.

/** «0261 15 555-1234», «+54 9 261 5551234» o «2615551234» → «2615551234». null si no es un celular válido. */
export function telefonoArgentino(crudo: unknown): string | null {
  if (typeof crudo !== "string") return null;
  let d = crudo.replace(/\D/g, "");
  if (d.startsWith("54")) d = d.slice(2);
  if (d.startsWith("9") && d.length === 11) d = d.slice(1);
  if (d.startsWith("0")) d = d.slice(1);
  // El 15 de los celulares va después de la característica (de 2 a 4 dígitos).
  if (d.length === 12) {
    for (const largo of [3, 4, 2]) {
      if (d.slice(largo, largo + 2) === "15") {
        d = d.slice(0, largo) + d.slice(largo + 2);
        break;
      }
    }
  }
  return /^[1-9]\d{9}$/.test(d) ? d : null;
}
