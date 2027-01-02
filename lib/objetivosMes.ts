// Mis objetivos (Gonzalo, 30 y 31/12; maqueta «Mis objetivos de enero»): siete objetivos por
// persona, una meta del local entre los dos y los premios. Acá están las metas y las cuentas;
// los datos salen de lib/objetivosDatos.ts. Este archivo no toca la base: lo usa el navegador.
//
// Reglas:
// - El ticket es de cada uno, contra SU diciembre (+10 %). Una venta de más de `topeVenta`
//   cuenta como `topeVenta`, para que nadie llegue por un golpe de suerte.
// - «Lo que no sale»: productos de WiiGo Dietética que nadie había comprado (en 90 días o nunca).
// - Una marca sin stock no cuenta: nadie puede vender lo que no hay.
// - Stock: resta solo lo que Gonzalo cierra como «Contaron mal» (2/1). Corregirse al recontar no resta.
// - Ticket, stock y cajas pueden bajar hasta fin de mes: recién ahí se dan por cumplidos.
// - Los operativos nunca ven la facturación ni la ganancia de cada producto.

/** Sin una venta en este tiempo, un producto «no sale». El local abrió el 11/11/2026: hasta febrero es «nunca se vendió». */
export const DIAS_SIN_SALIR = 90;

export type MetaPersona = {
  idUsuario: string;
  /** [diciembre, meta] */
  ticket: [number, number];
  dietetica: [number, number];
  combos: number;
  combosAntes: number;
  /** Cuántas cajas con diferencia se le perdonan en el mes. */
  fallasCaja: number;
  stockAntes: number;
};
export type MetasMes = {
  personas: MetaPersona[];
  local: [number, number];
  topeVenta: number;
  marcas: Record<string, number>;
  noSale: number;
  whatsapp: number;
  stock: number;
  /** Nombres de clientes que dejaron reseña. Lo pidió Gonzalo (31/12) sabiendo la regla de Google. Va aparte: no suma a los 7 ni a los premios. */
  resenas: number;
};

/** Para sumar un mes, agregar otra entrada acá. Sin metas para el mes, se ve cómo cerró el último. */
export const METAS: Record<string, MetasMes> = {
  "2027-01": {
    personas: [
      { idUsuario: "28392b1a-6239-42e4-8eba-7dd5443264bd", ticket: [13640, 15000], dietetica: [7570, 8300], combos: 6, combosAntes: 5, fallasCaja: 1, stockAntes: 100 },
      { idUsuario: "65436128-8935-42c0-956f-7d68ac266038", ticket: [12520, 13800], dietetica: [7130, 7800], combos: 5, combosAntes: 0, fallasCaja: 2, stockAntes: 99 },
    ],
    local: [13140, 14400],
    topeVenta: 60000,
    marcas: { Alta: 4, Crislo: 2, Fruppi: 2, "Doña Juana": 2, Animalfit: 20 },
    // Lo fijó Gonzalo el 31/12.
    noSale: 10,
    whatsapp: 20,
    // Subida de 95 a 99 el 2/1: con la regla nueva, diciembre habría dado 100 y 99.
    stock: 99,
    resenas: 15,
  },
};

export const PREMIOS = [
  { con: 5, titulo: "10 % en WiiGo Dietética", extra: "+ mix de 250 g", dibujo: "mix", detalle: [["descuento", "10 % de descuento", "en WiiGo Dietética, comprando hasta $30.000"], ["mix", "1 mix de 250 g", "el que elijas"]] },
  {
    con: 7,
    titulo: "15 % en WiiGo Dietética",
    extra: "+ mix, hamburguesa y trago",
    dibujo: "burger",
    detalle: [["descuento", "15 % de descuento", "en WiiGo Dietética, comprando hasta $50.000"], ["mix", "1 mix de 250 g", "el que elijas"], ["burger", "1 hamburguesa gratis", "en Franks"], ["trago", "1 trago gratis", "en Flores en Fuego, con o sin alcohol"]],
  },
] as const;
export const TOTAL = 7;

export type MarcaAvance = { nombre: string; x: number; m: number; sinStock: boolean };
export type Persona = {
  idUsuario: string;
  nombre: string;
  meta: MetaPersona;
  /** Compras del mes en su caja. */
  ventas: number;
  /** null: todavía no vendió este mes. */
  ticket: number | null;
  dietetica: number | null;
  ventasDietetica: number;
  marcas: MarcaAvance[];
  noSale: number;
  noSaleProductos: { id: string; fecha: string }[];
  combos: number;
  whatsapp: number;
  stock: number | null;
  contados: number;
  cajas: { cerradas: number; mal: number };
  /** Nombres anotados en el mes, y cuántas confirmó Gonzalo. */
  resenas: { anotadas: number; vistas: number };
  ultimas: { texto: string; cuando: string }[];
};
export type DatosMes = {
  mes: string;
  nombreMes: string;
  /** El mes ya terminó: los números no cambian más. */
  cerrado: boolean;
  /** Todavía no empezó: se ve en cero. */
  previa?: boolean;
  /** El mes anterior a que existieran los objetivos (diciembre): se compara con las metas nuevas, sin premios ni rojos. */
  sinPremios?: boolean;
  /** Los meses que se pueden elegir. */
  meses: { mes: string; nombre: string }[];
  dia: number;
  diasMes: number;
  local: number | null;
  metas: MetasMes;
  whatsappMeta: number;
  personas: Persona[];
};

export type ClaveObj = "tk" | "ma" | "di" | "co" | "ws" | "st" | "ca";
export type Color = "v" | "a" | "r";
export type Objetivo = {
  k: ClaveObj;
  titulo: string;
  corto: string;
  /** Lo grande: «3», «$14.400», «93 %». */
  valor: string;
  de: string;
  /** Avance de 0 a 1. */
  p: number;
  ok: boolean;
  /** Cumplido y ya no se puede perder. */
  firme: boolean;
  estado: string;
  color: Color;
  tip: string;
  detalle: string;
};

export const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const limitar = (n: number) => Math.max(0, Math.min(1, n));
const faltan = (n: number) => (n === 1 ? "Falta 1" : `Faltan ${n}`);

/** Cuánto recorrió desde diciembre hasta la meta (para las barras de plata). */
export function avance(base: number, meta: number, hoy: number | null) {
  return hoy == null ? 0 : Math.max(0.03, limitar((hoy - base) / (meta - base)));
}
export function colorPlata(base: number, meta: number, hoy: number | null, ventas: number): Color {
  if (hoy == null) return "a";
  // Con menos de 10 ventas el promedio salta mucho: no se pinta de rojo todavía.
  return hoy >= meta ? "v" : hoy < base && ventas >= 10 ? "r" : "a";
}

export function objetivosDe(p: Persona, d: DatosMes): Objetivo[] {
  const m = p.meta;
  const fin = d.cerrado;
  const ritmo = fin ? 1 : (d.dia - 1) / d.diasMes;
  // Rojo solo si viene claramente atrás: los primeros días nadie arranca en rojo.
  const cuenta = (x: number, meta: number, pp = limitar(x / meta)): Color => (x >= meta ? "v" : pp < ritmo - 0.1 ? "r" : "a");
  const suelto = !!d.sinPremios;
  const estado = (ok: boolean, falta: string, movil: boolean) => (ok ? (movil && !fin ? "Vas bien" : "¡Cumplido!") : fin ? "No se llegó" : falta);

  const tkOk = p.ticket != null && p.ticket >= m.ticket[1];
  const cuentan = p.marcas.filter((x) => !x.sinStock || x.x >= x.m);
  const hechas = cuentan.filter((x) => x.x >= x.m).length;
  const nMarcas = Math.max(1, cuentan.length);
  const pMarcas = cuentan.reduce((a, x) => a + limitar(x.x / x.m), 0) / nMarcas;
  const maOk = cuentan.length > 0 && hechas === cuentan.length;
  const stOk = p.stock != null && p.stock >= d.metas.stock;
  const caOk = p.cajas.cerradas > 0 && p.cajas.mal <= m.fallasCaja;
  const justas = p.cajas.cerradas - p.cajas.mal;

  const lista: Objetivo[] = [
    {
      k: "tk", titulo: "Mi ticket", corto: "Mi ticket",
      valor: p.ticket == null ? "—" : pesos(p.ticket), de: `de ${pesos(m.ticket[1])}`,
      p: avance(suelto ? 0 : m.ticket[0], m.ticket[1], p.ticket), ok: tkOk, firme: tkOk && fin,
      estado: estado(tkOk, p.ticket == null ? "Arranca con tu primera venta" : `Te faltan ${pesos(m.ticket[1] - p.ticket)}`, true),
      color: colorPlata(m.ticket[0], m.ticket[1], p.ticket, p.ventas),
      tip: "Es el promedio de lo que se lleva cada cliente en tu turno. Sube cuando sumás un producto.",
      detalle: `En diciembre fue ${pesos(m.ticket[0])}.`,
    },
    {
      k: "ma", titulo: "Todas las marcas", corto: "Marcas",
      valor: String(hechas), de: `de ${cuentan.length}`, p: maOk ? 1 : pMarcas, ok: maOk, firme: maOk,
      estado: estado(maOk, cuentan.length - hechas === 1 ? "Falta 1 marca" : `Faltan ${cuentan.length - hechas} marcas`, false),
      color: maOk ? "v" : pMarcas < ritmo - 0.1 ? "r" : "a",
      tip: "Se cumple cuando todas llegan a su número. Empezá por la que menos lleva: mostrala una vez por turno, aunque el cliente venga por otra cosa.",
      detalle: p.marcas.map((x) => (x.sinStock && x.x < x.m ? `${x.nombre}: sin stock, no cuenta` : `${x.nombre} ${x.x} de ${x.m}`)).join(" · "),
    },
    {
      k: "di", titulo: "Lo que no sale", corto: "Lo que no sale",
      valor: String(p.noSale), de: `de ${d.metas.noSale}`, p: limitar(p.noSale / d.metas.noSale), ok: p.noSale >= d.metas.noSale, firme: p.noSale >= d.metas.noSale,
      estado: estado(p.noSale >= d.metas.noSale, faltan(d.metas.noSale - p.noSale), false), color: cuenta(p.noSale, d.metas.noSale),
      tip: "Hay productos muy buenos que todavía nadie se llevó. Acá abajo están todos: elegí uno y mostralo.",
      detalle: "Cuentan los de WiiGo Dietética que nadie había comprado. Cada producto suma una vez.",
    },
    {
      k: "co", titulo: "Combos", corto: "Combos",
      valor: String(p.combos), de: `de ${m.combos}`, p: limitar(p.combos / m.combos), ok: p.combos >= m.combos, firme: p.combos >= m.combos,
      estado: estado(p.combos >= m.combos, faltan(m.combos - p.combos), false), color: cuenta(p.combos, m.combos),
      tip: "Si ya tiene en la mano un producto del combo, mostrale cuánto ahorra llevándolo completo. También cuentan los del tótem en tu turno.",
      detalle: m.combosAntes ? `En diciembre vendiste ${m.combosAntes}.` : "En diciembre no vendiste ninguno.",
    },
    {
      k: "ws", titulo: "WhatsApp de clientes", corto: "WhatsApp",
      valor: String(p.whatsapp), de: `de ${d.whatsappMeta}`, p: limitar(p.whatsapp / d.whatsappMeta), ok: p.whatsapp >= d.whatsappMeta, firme: p.whatsapp >= d.whatsappMeta,
      estado: estado(p.whatsapp >= d.whatsappMeta, faltan(d.whatsappMeta - p.whatsapp), false), color: cuenta(p.whatsapp, d.whatsappMeta),
      tip: "Al cobrar: «¿Querés que te avisemos por WhatsApp cuando hay ofertas?». Si dice que sí, cargalo acá o al sumarlo al Club. Si dice que no, todo bien.",
      detalle: "Con uno por turno, llegás.",
    },
    {
      k: "st", titulo: "Stock bien contado", corto: "Stock",
      valor: p.stock == null ? "—" : `${p.stock} %`, de: `de ${d.metas.stock} %`, p: p.stock == null ? 0 : stOk ? 1 : limitar((p.stock - 50) / (d.metas.stock - 50)), ok: stOk, firme: stOk && fin,
      estado: estado(stOk, p.stock == null ? "Arranca con tu primer conteo" : `Meta ${d.metas.stock} %`, true),
      color: stOk ? "v" : p.stock != null && p.contados >= 20 && p.stock < m.stockAntes ? "r" : "a",
      tip: "Si te equivocás y lo corregís al contar de nuevo, no resta. Resta si queda anotado un número que no era. Antes de ponerlo, mirá adelante, atrás, en el cajón y en el depósito.",
      detalle: `En diciembre contaste bien el ${m.stockAntes} %.`,
    },
    {
      k: "ca", titulo: "Cajas justas", corto: "Cajas justas",
      valor: String(justas), de: `de ${p.cajas.cerradas}`, p: p.cajas.cerradas ? (caOk ? 1 : limitar(justas / p.cajas.cerradas)) : 0, ok: caOk, firme: caOk && fin,
      estado: estado(caOk, p.cajas.cerradas ? "Te pasaste" : "Arranca con tu primera caja", true), color: caOk ? "v" : p.cajas.cerradas ? "r" : "a",
      tip: "Contá el vuelto dos veces y cargá con cuánto te pagan. Si algo no cierra, avisá en el momento.",
      detalle: `En el mes podés fallar ${m.fallasCaja === 1 ? "1 vez" : `${m.fallasCaja} veces`}.${p.cajas.mal ? ` Llevás ${p.cajas.mal}.` : ""}`,
    },
  ];
  // Diciembre no tenía objetivos: nada en rojo, nada «cumplido», y el WhatsApp no se medía.
  if (suelto)
    return lista.map((o) => ({
      ...o,
      firme: false,
      color: o.ok ? ("v" as const) : ("a" as const),
      estado: o.ok ? "Ya llegaba" : "Para comparar",
      ...(o.k === "ws" ? { valor: "No se medía", de: "", ok: false, color: "a" as const, p: 0 } : {}),
    }));
  return lista;
}

export const cumplidos = (o: Objetivo[]) => o.filter((x) => x.ok).length;

/** En cuántas de cada 10 ventas hay que sumar algo de ese precio para llegar. */
export function cadaDiez(falta: number, precio: number) {
  return Math.max(1, Math.ceil((10 * (falta <= 0 ? 500 : falta)) / Math.max(1, precio)));
}
export const dichoCada = (n: number) => (n >= 10 ? "cada venta" : `${n} de cada 10 ventas`);
/** Lo mismo, dicho en clientes: es como lo entienden los chicos. */
export const dichoClientes = (n: number) => (n >= 10 ? "todos los clientes" : n === 1 ? "1 de cada 10 clientes" : `${n} de cada 10 clientes`);
/** Cuántos productos entran por pantalla en «Vender más». */
export const POR_PANTALLA = 4;

export type Reco = { id: string; nombre: string; precio: number; foto: string | null; frase: string };
export type Recos = {
  facil: Reco[];
  vendido: Reco[];
  nunca: Reco[];
  /** Varios por marca: el primero es el de hoy. */
  marcas: { marca: string; recos: Reco[] }[];
  hoy: { reco: Reco; grupo: number; motivo: string } | null;
};

export type Festejo = { clave: string; k: ClaveObj | "TODO" };
