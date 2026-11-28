// Sugerencias en el tótem (Gonzalo, 2026-11-28, maqueta aprobada): al tocar
// «Ir a pagar», UNA sola sugerencia por compra, en este orden:
//   1. COMBO: le falta un producto para un combo (lo que más ahorra).
//   2. COMPLEMENTO: «si lleva esto, ofrecé esto», con una frase según el uso
//      (antes de entrenar, para el desayuno, para el mate…).
//   3. JUNTOS: lo que más se compró junto con lo que lleva (ventas reales).
//   4. IMPULSO: algo chico y barato de WiiGo Dietética (membrillo, aritos…).
// Si dice que sí, se suma al carrito y el operativo se lo alcanza al tótem
// (el local es chico: «el operativo se lo traería»). Mientras escanea, solo
// el aviso chico del combo que le falta uno, sin interrumpir.
// Sin imports de servidor: lo usa el tótem (navegador viejo, WebView 83).

import type { Combo } from "@/lib/combos";

export type TipoSugerencia = "COMBO" | "COMPLEMENTO" | "JUNTOS" | "IMPULSO";

/** Lo que llega del servidor (lib/sugerenciasServidor.ts), ya con ids. */
export type ConfigSugerencias = {
  /** Productos de impulso, en orden de preferencia. */
  impulso: string[];
  /** Reglas de complemento, en orden de prioridad. */
  complementos: { si: string[]; ofrece: string[]; titulo: string; frase: string }[];
  /** idProducto → los que más se compraron junto con él (de más a menos). */
  juntos: Record<string, string[]>;
};

export type LineaSugerencia = { idProducto: string; idSubcategoria: string | null; idMarca: string | null; nombre: string; cantidad: number; precio: number };

export type Sugerencia = {
  tipo: TipoSugerencia;
  titulo: string;
  frase: string;
  /** Las opciones a elegir (en un combo: los sabores del producto que falta). La primera va elegida. */
  opciones: string[];
  /** Solo combo: cuánto paga suelto, cuánto en combo y lo que ahorra (precio de lista). */
  combo?: { nombre: string; suelto: number; enCombo: number; ahorro: number };
};

/** Lo mínimo que necesita saber del catálogo del tótem. */
export type CatalogoSugerencia = {
  precioDe: (idProducto: string) => number;
  /** ¿Hay al menos una unidad en el local? */
  hayStock: (idProducto: string) => boolean;
};

// Topes para no molestar: lo que se sugiere no puede ser caro al lado de lo que lleva.
const TOPE_COMBO = 0.7;
const TOPE_COMPLEMENTO = 0.5;
const TOPE_JUNTOS = 0.4;
const TOPE_IMPULSO = 0.3;
const MINIMO_TOPE = 2500;

const tope = (total: number, pct: number) => Math.max(MINIMO_TOPE, total * pct);

/** «sub:<id>», «marca:<id>» o un idProducto: ¿lo cumple esta línea? */
function coincide(clave: string, l: LineaSugerencia) {
  if (clave.indexOf("sub:") === 0) return l.idSubcategoria === clave.slice(4);
  if (clave.indexOf("marca:") === 0) return l.idMarca === clave.slice(6);
  if (clave.indexOf("nombre:") === 0) return l.nombre.toLowerCase().indexOf(clave.slice(7).toLowerCase()) >= 0;
  return l.idProducto === clave;
}

/** El combo al que le falta exactamente un producto, con lo que ahorra. */
function comboCasiCompleto(lineas: LineaSugerencia[], combos: Combo[], cat: CatalogoSugerencia, yaEnCombo: Set<string>): Sugerencia | null {
  const libres = lineas.filter((l) => !yaEnCombo.has(l.idProducto));
  const totalCarrito = lineas.reduce((t, l) => t + l.precio * l.cantidad, 0);
  let mejor: Sugerencia | null = null;
  for (const c of combos) {
    if (!c.grupos.length || c.grupos.length < 2) continue;
    const usados = new Set<string>();
    let suelto = 0;
    let faltante: string[] | null = null;
    let faltan = 0;
    for (const g of c.grupos) {
      let tiene = 0;
      for (const l of libres) {
        if (g.productos.indexOf(l.idProducto) < 0 || usados.has(l.idProducto)) continue;
        const toma = Math.min(l.cantidad, g.cantidad - tiene);
        if (toma <= 0) continue;
        tiene += toma;
        suelto += toma * l.precio;
        usados.add(l.idProducto);
      }
      if (tiene < g.cantidad) {
        faltan += g.cantidad - tiene;
        faltante = g.productos.filter((p) => cat.hayStock(p));
      }
    }
    // Le falta UNA unidad de UN grupo, y ese grupo tiene algo en góndola
    // que no sea caro al lado de lo que lleva (al que lleva creatina no se le
    // ofrece una proteína de $97.500 para completar el combo).
    if (faltan !== 1 || !faltante || !faltante.length) continue;
    const opciones = faltante.filter((p) => cat.precioDe(p) <= tope(totalCarrito, TOPE_COMBO)).sort((a, b) => cat.precioDe(a) - cat.precioDe(b));
    if (!opciones.length) continue;
    const total = suelto + cat.precioDe(opciones[0]);
    const ahorro = Math.round(total - c.precio);
    if (ahorro <= 0) continue;
    if (!mejor || ahorro > (mejor.combo?.ahorro ?? 0)) {
      mejor = {
        tipo: "COMBO",
        titulo: `Te falta 1 para el ${c.nombre}`,
        frase: ahorro >= 1000 ? `Sumalo y ahorrás $${ahorro.toLocaleString("es-AR")}` : "Sumalo y te llevás el combo",
        opciones,
        combo: { nombre: c.nombre, suelto: Math.round(total), enCombo: c.precio, ahorro },
      };
    }
  }
  return mejor;
}

/**
 * La sugerencia para este carrito (o null). `yaEnCombo`: productos que ya
 * entraron en un combo armado (no se les busca otro). `semilla`: para rotar
 * el impulso entre compras.
 */
export function elegirSugerencia(
  lineas: LineaSugerencia[],
  combos: Combo[],
  cfg: ConfigSugerencias | null,
  cat: CatalogoSugerencia,
  yaEnCombo: Set<string>,
  semilla = 0
): Sugerencia | null {
  if (!lineas.length) return null;
  const enCarrito = new Set(lineas.map((l) => l.idProducto));
  const total = lineas.reduce((t, l) => t + l.precio * l.cantidad, 0);
  const sirve = (id: string, pct: number) => !enCarrito.has(id) && cat.hayStock(id) && cat.precioDe(id) > 0 && cat.precioDe(id) <= tope(total, pct);

  // 1. Combo casi completo.
  const combo = comboCasiCompleto(lineas, combos, cat, yaEnCombo);
  if (combo) return combo;
  if (!cfg) return null;

  // 2. Complementos (la primera regla que tenga algo para ofrecer).
  for (const r of cfg.complementos) {
    if (!lineas.some((l) => r.si.some((s) => coincide(s, l)))) continue;
    const opciones = r.ofrece.filter((id) => sirve(id, TOPE_COMPLEMENTO));
    if (opciones.length) return { tipo: "COMPLEMENTO", titulo: r.titulo, frase: r.frase, opciones: [opciones[0]] };
  }

  // 3. Lo que se compra junto (de lo más caro que lleva para abajo).
  const porPrecio = lineas.slice().sort((a, b) => b.precio - a.precio);
  for (const l of porPrecio) {
    const otro = (cfg.juntos[l.idProducto] ?? []).find((id) => sirve(id, TOPE_JUNTOS));
    if (otro) {
      const corto = l.nombre.replace(/\s+x?\d+\s*(g|gr|kg|ml|l|lt|lbs?)\.?\b.*$/i, "").trim();
      return { tipo: "JUNTOS", titulo: `Los que llevan ${corto} también se llevan`, frase: "", opciones: [otro] };
    }
  }

  // 4. Impulso: rota entre los que entran en esta compra.
  const impulso = cfg.impulso.filter((id) => sirve(id, TOPE_IMPULSO));
  if (impulso.length) {
    const id = impulso[Math.abs(semilla) % impulso.length];
    return { tipo: "IMPULSO", titulo: "¿Sumás algo para el camino?", frase: "Para picar en cualquier momento", opciones: [id] };
  }
  return null;
}
