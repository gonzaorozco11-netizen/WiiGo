import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";
import { POR_PANTALLA, type Persona, type Reco, type Recos } from "@/lib/objetivosMes";

// Qué ofrecer hoy (Gonzalo, 31/12): cuatro grupos con varias opciones, distintos cada día y
// para cada uno. Solo lo que tiene stock (más de 2) y no vence en 15 días. Entre parecidos va
// primero lo que más deja, pero esa cuenta se queda en el servidor: el equipo no la ve.

const DIA = 86400000;
/** Suplementos y fitoterapia: se recomiendan según cada persona, no como «sumá esto». */
const NO_OFRECER = /adapt|laboratorio|quemador|pre entreno|vitamina|amino|polvos|shaker|colágeno/i;
/** Se compran por receta o necesidad: nadie las suma porque se las ofrezcan. */
const BASICOS = /^sales$|harina|legumbre|arroz|premezcla|azucar|stevia|fideo|avena|semilla/i;
const ACENTOS: Record<string, string> = { mani: "maní", datiles: "dátiles", arandanos: "arándanos", liquida: "líquida", clasico: "clásico", clasica: "clásica", clasicas: "clásicas", cesar: "César", bano: "baño", te: "té" };

/** «BARRITA PROTEICA x45gr - GENTECH» → «Barrita proteica». */
export function nombreLindo(n: string) {
  let t = n
    .replace(/\s+-\s+[^-]+$/, "")
    .replace(/\s*\((sobre|vidrio)\)/gi, "")
    .replace(/\s*x?\s*\d+(?:[.,]\d+)?\s*(?:grs?|gr|g|kg|ml|cc|lts?|l|caps?)\b\.?/gi, "")
    .replace(/\s+x\s+unidad/gi, "")
    .replace(/\s+x?\d+$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (t.replace(/[^A-ZÁÉÍÓÚÑ]/g, "").length > 2 * t.replace(/[^a-záéíóúñ]/g, "").length) t = t.toLowerCase();
  t = t.replace(/[a-z]+/gi, (w) => {
    const c = ACENTOS[w.toLowerCase()];
    return c ? (w[0] === w[0].toUpperCase() ? c[0].toUpperCase() + c.slice(1) : c) : w;
  });
  t = t.replace(/(\s)(De|Del|Con|Sin|Y|En|La|El|Al|Para)(?=\s)/g, (_, e: string, p: string) => e + p.toLowerCase());
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const FRASES: [RegExp, (n: string) => string][] = [
  [/barr/i, (n) => `¿Te llevás una barrita para después? Mirá: ${n}.`],
  [/frutas deshidratadas/i, (n) => `¿Te gusta la fruta para picar? Mirá: ${n}.`],
  [/mix|frutos secos/i, (n) => `¿Buscás algo para picar? Te muestro ${n}.`],
  [/galleta|tostada/i, (n) => `¿Tenés algo para el mate? Te muestro ${n}.`],
  [/dulce|mermelada/i, (n) => `Para las tostadas va muy bien esto: ${n}.`],
  [/miel/i, (n) => `¿Usás miel en casa? Te muestro ${n}.`],
  [/mani/i, (n) => `¿Probaste la pasta de maní? Te muestro ${n}.`],
  [/cereal|granola|avena/i, (n) => `¿Qué desayunás? Te muestro ${n}.`],
  [/yerba/i, (n) => `¿Tomás mate? Te muestro ${n}.`],
  [/aceite|vinagre|aceituna|salsa|escabeche|^sales$/i, (n) => `Para la comida de hoy, mirá: ${n}.`],
  [/fideo|arroz|legumbre|harina|premezcla/i, (n) => `¿Cocinás en casa? Te muestro ${n}.`],
  [/leche|jugo/i, (n) => `¿Querés algo para tomar en casa? Mirá: ${n}.`],
  [/semilla/i, (n) => `¿Le ponés semillas al yogur o a la ensalada? Mirá: ${n}.`],
  [/cacao|chocolate|snack/i, (n) => `¿Te tienta algo rico? Te muestro ${n}.`],
];
export function frasePara(nombre: string, subcategoria: string, marca: string) {
  if (marca === "Alta") return `¿Ya tenés la cena? Esta vianda es ${nombre}.`;
  if (marca === "Fruppi") return `¿Conocés Fruppi? Es fruta deshidratada. Mirá: ${nombre}.`;
  if (marca === "Crislo" || marca === "Doña Juana") return `¿Conocés ${marca}? Te muestro ${nombre}.`;
  return FRASES.find(([r]) => r.test(subcategoria))?.[1](nombre) ?? `¿Ya probaste ${nombre}? Te lo muestro.`;
}

export type ProdReco = { id: string; nombre: string; precio: number; foto: string | null; marca: string; propia: boolean; sub: string; stock: number; vendidas: number; ultima: number | null; deja: number; venceEn: number | null };

export async function productosParaOfrecer(supabase: SupabaseClient): Promise<ProdReco[]> {
  const desde = new Date(Date.now() - 45 * DIA).toISOString();
  type P = { id_producto: string; nombre: string; precio_venta: number | null; descuento_porcentaje: number | null; imagen: string | null; costo_informado: number | null; marcas: { nombre: string; tipo_comercializacion: string } | null; subcategorias: { nombre: string } | null };
  const pagina = async <T,>(armar: (a: number, b: number) => PromiseLike<{ data: unknown[] | null }>) => {
    const t: T[] = [];
    for (let i = 0; ; i += 1000) {
      const { data } = await armar(i, i + 999);
      t.push(...((data ?? []) as T[]));
      if ((data ?? []).length < 1000) return t;
    }
  };
  const [prods, vars, stock, ventas, lotes] = await Promise.all([
    pagina<P>((a, b) => supabase.from("productos").select("id_producto, nombre, precio_venta, descuento_porcentaje, imagen, costo_informado, marcas(nombre, tipo_comercializacion), subcategorias(nombre)").eq("estado", "ACTIVO").order("id_producto").range(a, b)),
    pagina<{ id_variante: string; id_producto: string }>((a, b) => supabase.from("variantes_producto").select("id_variante, id_producto").order("id_variante").range(a, b)),
    pagina<{ id_variante: string; cantidad: number }>((a, b) => supabase.from("stock").select("id_variante, cantidad").gt("cantidad", 0).order("id_stock").range(a, b)),
    pagina<{ cantidad: number; id_variante: string; ventas: { fecha: string } }>((a, b) => supabase.from("detalle_ventas").select("cantidad, id_variante, ventas!inner(fecha, estado)").eq("ventas.estado", "PAGADA").gte("ventas.fecha", desde).order("id_detalle").range(a, b)),
    pagina<{ id_producto: string; vence: string }>((a, b) => supabase.from("vencimientos_lotes").select("id_producto, vence").order("id_lote").range(a, b)),
  ]);
  const prodDe = new Map(vars.map((v) => [v.id_variante, v.id_producto]));
  const hay = new Map<string, number>();
  for (const s of stock) hay.set(prodDe.get(s.id_variante) ?? "", (hay.get(prodDe.get(s.id_variante) ?? "") ?? 0) + Number(s.cantidad));
  const v = new Map<string, { n: number; ultima: number }>();
  for (const l of ventas) {
    const id = prodDe.get(l.id_variante) ?? "";
    const x = v.get(id) ?? v.set(id, { n: 0, ultima: 0 }).get(id)!;
    x.n += Number(l.cantidad);
    x.ultima = Math.max(x.ultima, new Date(l.ventas.fecha).getTime());
  }
  const hoy = new Date(`${fechaHoraArgentina().fecha}T12:00:00Z`).getTime();
  const vence = new Map<string, number>();
  for (const l of lotes) {
    const dias = Math.round((new Date(`${l.vence}T12:00:00Z`).getTime() - hoy) / DIA);
    vence.set(l.id_producto, Math.min(vence.get(l.id_producto) ?? 9999, dias));
  }
  return prods
    .filter((p) => Number(p.precio_venta) > 0 && p.marcas)
    .map((p) => {
      const precio = Math.round(Number(p.precio_venta) * (1 - Number(p.descuento_porcentaje ?? 0) / 100));
      return {
        id: p.id_producto,
        nombre: p.nombre,
        precio,
        foto: p.imagen,
        marca: p.marcas!.nombre,
        propia: p.marcas!.tipo_comercializacion === "PROPIA",
        sub: p.subcategorias?.nombre ?? "",
        stock: hay.get(p.id_producto) ?? 0,
        vendidas: v.get(p.id_producto)?.n ?? 0,
        ultima: v.get(p.id_producto)?.ultima ?? null,
        deja: p.costo_informado ? precio - Number(p.costo_informado) : 0,
        venceEn: vence.get(p.id_producto) ?? null,
      };
    });
}

/** Elige los de hoy. Cambia con el día y con la persona, siempre igual dentro del mismo día. */
export function elegirRecos(todos: ProdReco[], persona: Persona, indice: number, fecha = fechaHoraArgentina().fecha): Recos {
  const dia = Math.floor(new Date(`${fecha}T12:00:00Z`).getTime() / DIA);
  const ahora = new Date(`${fecha}T12:00:00Z`).getTime();
  const sirve = todos.filter((p) => p.stock > 2 && (p.venceEn == null || p.venceEn > 15) && !NO_OFRECER.test(p.sub) && !/retinol/i.test(p.nombre));
  const reco = (p: ProdReco): Reco => {
    const nombre = nombreLindo(p.nombre);
    return { id: p.id, nombre, precio: p.precio, foto: p.foto, frase: frasePara(nombre, p.sub, p.marca) };
  };
  const usados = new Set<string>();
  // Del grupo ya ordenado (lo mejor primero) toma los `pozo` primeros y va rotando. Los primeros
  // cuatro son los de hoy; el resto sale con «Ver otros».
  const tomar = (lista: ProdReco[], n: number, pozo: number) => {
    const l = lista.filter((p) => !usados.has(p.id)).slice(0, pozo);
    const arranque = l.length ? ((dia + indice) * POR_PANTALLA) % l.length : 0;
    const quedan = [...l.slice(arranque), ...l.slice(0, arranque)];
    const elegidos: ProdReco[] = [];
    const parecido = (p: ProdReco) => nombreLindo(p.nombre).split(" ").slice(0, 2).join(" ");
    while (quedan.length && elegidos.length < n) {
      // Dos casi iguales (la misma barrita en otro gusto) no van en la misma pantalla.
      const pantalla = elegidos.slice(elegidos.length - (elegidos.length % POR_PANTALLA)).map(parecido);
      const i = quedan.findIndex((p) => !pantalla.includes(parecido(p)));
      elegidos.push(...quedan.splice(i < 0 ? 0 : i, 1));
    }
    elegidos.forEach((p) => usados.add(p.id));
    return elegidos;
  };
  const punto = (p: ProdReco) => p.vendidas * 1000 + p.deja;
  const propios = sirve.filter((p) => p.propia && !BASICOS.test(p.sub));
  const sinVender = (p: ProdReco) => p.ultima == null || ahora - p.ultima >= 30 * DIA;

  const nunca = tomar(propios.filter((p) => sinVender(p) && p.precio <= 9000 && p.foto).sort((a, b) => b.deja - a.deja), 24, 60);
  const vendido = tomar(sirve.filter((p) => p.vendidas > 0 && p.precio <= 20000 && !BASICOS.test(p.sub)).sort((a, b) => b.vendidas - a.vendidas || b.deja - a.deja), 12, 12);
  const facil = tomar(propios.filter((p) => p.precio <= 3500 && p.vendidas > 0).sort((a, b) => punto(b) - punto(a)), 16, 16);

  const marcas = persona.marcas.map((m) => {
    const suyos = sirve.filter((p) => p.marca === m.nombre && p.foto && !/creatina|proteínas y/i.test(p.sub)).sort((a, b) => punto(b) - punto(a) || a.id.localeCompare(b.id));
    const pozo = suyos.slice(0, 10);
    const desde = pozo.length ? (dia + indice) % pozo.length : 0;
    return { marca: m.nombre, recos: [...pozo.slice(desde), ...pozo.slice(0, desde)].map(reco) };
  });

  // «Hoy ofrecé»: un día la marca que menos lleva, otro día algo que no sale. Cruzado entre los dos.
  const atrasada = persona.marcas
    .filter((m) => m.x < m.m && marcas.find((x) => x.marca === m.nombre)?.recos.length)
    .sort((a, b) => a.x / a.m - b.x / b.m || a.m - b.m)[0];
  let hoy: Recos["hoy"] = null;
  if (atrasada && ((dia + indice) % 2 === 0 || !nunca.length)) hoy = { reco: marcas.find((x) => x.marca === atrasada.nombre)!.recos[0], grupo: 3, motivo: `De ${atrasada.nombre} llevás ${atrasada.x} de ${atrasada.m}. Hoy mostrala.` };
  else if (nunca.length) hoy = { reco: reco(nunca[0]), grupo: 2, motivo: nunca[0].ultima == null ? "Hace mucho que no sale. Que hoy alguien lo pruebe." : "Hace más de un mes que no sale. Que hoy alguien lo pruebe." };
  else if (facil.length) hoy = { reco: reco(facil[0]), grupo: 0, motivo: "Es fácil de sumar a cualquier compra." };

  return { facil: facil.map(reco), vendido: vendido.map(reco), nunca: nunca.map(reco), marcas, hoy };
}
