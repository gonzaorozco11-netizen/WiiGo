import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";
import { DIAS_SIN_SALIR, METAS, objetivosDe, cumplidos, TOTAL, type MetasMes, type DatosMes, type Festejo, type MarcaAvance, type Persona } from "@/lib/objetivosMes";

// De dónde salen los avances de «Mis objetivos» (ver las reglas en lib/objetivosMes.ts).
// De quién es cada venta: de quien abrió la caja de ese turno, también las del tótem.

/** Fecha desde la que los chicos lo ven (AAAA-MM-DD). Sin valor, solo lo ve Gonzalo. */
export const PARAM_OBJETIVOS_VISIBLE = "OBJETIVOS_VISIBLE_DESDE";
export const FALTA_SQL_OBJETIVOS = "Falta preparar la base: hay que correr sql/objetivos.sql en Supabase.";

const DIA = 86400000;
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const sumarMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
};
const inicioDe = (mes: string) => new Date(`${mes}-01T00:00:00-03:00`).toISOString();

/** El mes en curso si tiene metas; si no, el último que las tuvo, ya cerrado. */
export function mesDeObjetivos(hoy = fechaHoraArgentina().fecha): { mes: string; cerrado: boolean } | null {
  const actual = hoy.slice(0, 7);
  if (METAS[actual]) return { mes: actual, cerrado: false };
  const antes = Object.keys(METAS).filter((m) => m < actual).sort().pop();
  return antes ? { mes: antes, cerrado: true } : null;
}

async function todas<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const filas: T[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await armar(i, i + 999);
    if (error) throw new Error(error.message);
    filas.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) return filas;
  }
}

export async function visibleDesde(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAM_OBJETIVOS_VISIBLE).maybeSingle();
  const v = String(data?.valor ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

type Venta = { id_venta: string; fecha: string; total: number; id_turno: string | null };
type Linea = { id_venta: string; id_marca: string | null; id_variante: string; cantidad: number; subtotal: number; id_combo: string | null };

/**
 * Los meses que se pueden mirar: los que tienen metas y ya empezaron (o el primero que viene),
 * y el anterior al primero, que sirve para comparar (diciembre).
 */
export function mesesVisibles(hoy = fechaHoraArgentina().fecha): { lista: string[]; hoy: string } | null {
  const actual = hoy.slice(0, 7);
  const con = Object.keys(METAS).sort();
  if (!con.length) return null;
  const [a, m] = con[0].split("-").map(Number);
  const previo = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
  const lista = [previo, ...con.filter((x, i) => x <= actual || i === 0)];
  return { lista, hoy: lista.includes(actual) ? actual : lista[lista.length - 1] };
}

/** Un mes entero de los dos. Sin `pedido`, el mes en el que estamos. */
export async function datosDelMes(supabase: SupabaseClient, visible?: string | null, pedido?: string): Promise<DatosMes | null> {
  const hoy = fechaHoraArgentina().fecha;
  const m = mesesVisibles(hoy);
  if (!m) return null;
  const mes = pedido && m.lista.includes(pedido) ? pedido : m.hoy;
  const actual = hoy.slice(0, 7);
  const previa = mes > actual;
  const datos = await leerMes(supabase, mes, mes < actual, previa ? `${mes}-01` : hoy, METAS[mes] ?? METAS[m.lista[1]], visible ?? null);
  return { ...datos, previa };
}

async function leerMes(supabase: SupabaseClient, mes: string, cerrado: boolean, hoy: string, metas: MetasMes, visible: string | null): Promise<DatosMes> {
  const desde = inicioDe(mes);
  const hasta = inicioDe(sumarMes(mes));
  // Para atrás, lo necesario para saber si un producto «no salía».
  const antes = new Date(new Date(desde).getTime() - DIAS_SIN_SALIR * DIA).toISOString();
  const ids = metas.personas.map((p) => p.idUsuario);

  const [ventas, turnos, usuarios, marcas, vars, stock, conteos, ws, lotes, malContados, resenas] = await Promise.all([
    todas<Venta>((a, b) => supabase.from("ventas").select("id_venta, fecha, total, id_turno").eq("estado", "PAGADA").gte("fecha", antes).lt("fecha", hasta).order("fecha").order("id_venta").range(a, b)),
    todas<{ id_turno: string; id_usuario_apertura: string | null; estado: string; diferencia_efectivo: number | null; fecha_apertura: string; fecha_cierre: string | null }>((a, b) =>
      supabase.from("turnos").select("id_turno, id_usuario_apertura, estado, diferencia_efectivo, fecha_apertura, fecha_cierre").gte("fecha_apertura", new Date(new Date(desde).getTime() - 3 * DIA).toISOString()).lt("fecha_apertura", hasta).order("fecha_apertura").range(a, b)
    ),
    supabase.from("usuarios").select("id_usuario, nombre").in("id_usuario", ids).then((r) => (r.data ?? []) as { id_usuario: string; nombre: string }[]),
    supabase.from("marcas").select("id_marca, nombre").then((r) => (r.data ?? []) as { id_marca: string; nombre: string }[]),
    todas<{ id_variante: string; id_producto: string; productos: { id_marca: string; estado: string } | null }>((a, b) =>
      supabase.from("variantes_producto").select("id_variante, id_producto, productos(id_marca, estado)").order("id_variante").range(a, b)
    ),
    todas<{ id_variante: string; cantidad: number }>((a, b) => supabase.from("stock").select("id_variante, cantidad").gt("cantidad", 0).order("id_stock").range(a, b)),
    todas<{ id_usuario: string | null; conteos_stock_items: { id_item: string; contado_en: string | null }[] }>((a, b) =>
      supabase.from("conteos_stock").select("id_usuario, conteos_stock_items(id_item, contado_en)").in("id_usuario", ids).gte("fecha", `${mes}-01`).lt("fecha", `${sumarMes(mes)}-01`).order("id_conteo").range(a, b)
    ),
    supabase.from("contactos_whatsapp").select("id_usuario, acepto_en").in("id_usuario", ids).gte("acepto_en", desde).lt("acepto_en", hasta).then((r) => (r.data ?? []) as { id_usuario: string; acepto_en: string }[]),
    todas<{ id_producto: string; vence: string }>((a, b) => supabase.from("vencimientos_lotes").select("id_producto, vence").order("id_lote").range(a, b)).catch(() => []),
    idsMalContados(supabase, desde, hasta),
    // Sin sql/resenas-google.sql da vacío.
    supabase.from("resenas_google").select("id_usuario, dejada_en").in("id_usuario", ids).gte("pedida_en", desde).lt("pedida_en", hasta).limit(1000).then((r) => (r.data ?? []) as { id_usuario: string; dejada_en: string | null }[]),
  ]);

  const lineas: Linea[] = [];
  const idsVenta = ventas.map((v) => v.id_venta);
  const tandas: string[][] = [];
  for (let i = 0; i < idsVenta.length; i += 150) tandas.push(idsVenta.slice(i, i + 150));
  for (const parte of await Promise.all(tandas.map((t) => todas<Linea>((a, b) => supabase.from("detalle_ventas").select("id_venta, id_marca, id_variante, cantidad, subtotal, id_combo").in("id_venta", t).order("id_detalle").range(a, b))))) lineas.push(...parte);

  return calcularMes({ hoy, mes, cerrado, metas, ventas, lineas, turnos, usuarios, marcas, vars, stock, conteos, ws, lotes, resenas, malContados, visible });
}

/**
 * Los productos mal contados de verdad: dejó un número equivocado y Gonzalo cerró la diferencia con
 * «Contaron mal» (Gonzalo, 2/1). Equivocarse en el primer intento y corregirlo al recontar no resta,
 * y un faltante o una recepción mal cargada tampoco: ahí contó bien.
 */
export async function idsMalContados(supabase: SupabaseClient, desde: string, hasta: string): Promise<Set<string>> {
  const filas = await todas<{ id_item: string }>((a, b) =>
    supabase.from("diferencias_stock").select("id_item").eq("causa", "CONTARON_MAL").not("id_item", "is", null).gte("contado_en", desde).lt("contado_en", hasta).order("id_diferencia").range(a, b)
  );
  return new Set(filas.map((f) => f.id_item));
}

/** La cuenta, separada de la base para poder probarla. */
export function calcularMes(d: {
  hoy: string;
  mes: string;
  cerrado: boolean;
  metas?: MetasMes;
  ventas: Venta[];
  lineas: Linea[];
  turnos: { id_turno: string; id_usuario_apertura: string | null; estado: string; diferencia_efectivo: number | null; fecha_cierre: string | null }[];
  usuarios: { id_usuario: string; nombre: string }[];
  marcas: { id_marca: string; nombre: string }[];
  vars: { id_variante: string; id_producto: string; productos: { id_marca: string; estado: string } | null }[];
  stock: { id_variante: string; cantidad: number }[];
  conteos: { id_usuario: string | null; conteos_stock_items: { id_item: string; contado_en: string | null }[] }[];
  malContados: Set<string>;
  ws: { id_usuario: string; acepto_en: string }[];
  lotes: { id_producto: string; vence: string }[];
  resenas?: { id_usuario: string; dejada_en: string | null }[];
  visible: string | null;
}): DatosMes {
  const metas = d.metas ?? METAS[d.mes];
  const sinPremios = !METAS[d.mes];
  const desde = inicioDe(d.mes);
  const [a, m] = d.mes.split("-").map(Number);
  const diasMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const prodDe = new Map(d.vars.map((v) => [v.id_variante, v]));
  const nombreMarca = new Map(d.marcas.map((x) => [x.id_marca, x.nombre]));
  const esDietetica = (id: string | null) => /wiigo diet/i.test(nombreMarca.get(id ?? "") ?? "");
  // Lo vencido no se puede vender: si todo lo de una marca venció, es como no tener stock.
  const ultimaFecha = new Map<string, string>();
  for (const l of d.lotes) if (l.vence > (ultimaFecha.get(l.id_producto) ?? "")) ultimaFecha.set(l.id_producto, l.vence);
  const conStock = new Set<string>();
  for (const s of d.stock) {
    const v = prodDe.get(s.id_variante);
    if (v?.productos?.estado === "ACTIVO" && (ultimaFecha.get(v.id_producto) ?? "9999") >= d.hoy) conStock.add(v.productos.id_marca);
  }
  const de = new Map<string, Linea[]>();
  for (const l of d.lineas) (de.get(l.id_venta) ?? de.set(l.id_venta, []).get(l.id_venta)!).push(l);
  const duenio = new Map(d.turnos.map((t) => [t.id_turno, t.id_usuario_apertura]));

  // «Lo que no salía»: se recorre todo en orden y se mira cuándo había sido la venta anterior.
  const ultima = new Map<string, number>();
  const despertados = new Map<string, Map<string, string>>();
  const orden = [...d.ventas].sort((x, y) => x.fecha.localeCompare(y.fecha));
  for (const v of orden) {
    const t = new Date(v.fecha).getTime();
    for (const id of new Set((de.get(v.id_venta) ?? []).filter((l) => esDietetica(l.id_marca)).map((l) => prodDe.get(l.id_variante)?.id_producto).filter((x): x is string => !!x))) {
      const previa = ultima.get(id);
      const quien = v.id_turno ? duenio.get(v.id_turno) : null;
      if (quien && v.fecha >= desde.slice(0, 19) && t >= new Date(desde).getTime() && (previa == null || t - previa >= DIAS_SIN_SALIR * DIA)) {
        const suyos = despertados.get(quien) ?? despertados.set(quien, new Map()).get(quien)!;
        if (!suyos.has(id)) suyos.set(id, v.fecha);
      }
      ultima.set(id, t);
    }
  }

  const delMes = orden.filter((v) => new Date(v.fecha).getTime() >= new Date(desde).getTime());
  const tope = (n: number) => Math.min(Number(n), metas.topeVenta);
  const prom = (l: number[]) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : null);
  const cuando = (iso: string) => {
    const f = fechaHoraArgentina(iso).fecha;
    const dias = Math.round((new Date(`${d.hoy}T12:00:00Z`).getTime() - new Date(`${f}T12:00:00Z`).getTime()) / DIA);
    return dias <= 0 ? "hoy" : dias === 1 ? "ayer" : `el ${Number(f.slice(8))}/${Number(f.slice(5, 7))}`;
  };

  const personas: Persona[] = metas.personas.map((meta) => {
    const mias = delMes.filter((v) => v.id_turno && duenio.get(v.id_turno) === meta.idUsuario);
    const dieta = mias.map((v) => (de.get(v.id_venta) ?? []).filter((l) => esDietetica(l.id_marca)).reduce((s, l) => s + Number(l.subtotal), 0)).filter((n) => n > 0);
    const marcasDe = (v: Venta) => new Set((de.get(v.id_venta) ?? []).map((l) => nombreMarca.get(l.id_marca ?? "") ?? ""));
    const combosDe = (v: Venta) => new Set((de.get(v.id_venta) ?? []).map((l) => l.id_combo).filter(Boolean)).size;
    const marcas: MarcaAvance[] = Object.entries(metas.marcas).map(([nombre, m]) => {
      const id = d.marcas.find((x) => x.nombre === nombre)?.id_marca;
      return { nombre, m, x: mias.filter((v) => marcasDe(v).has(nombre)).length, sinStock: !sinPremios && (!id || !conStock.has(id)) };
    });
    const items = d.conteos.filter((c) => c.id_usuario === meta.idUsuario).flatMap((c) => c.conteos_stock_items).filter((i) => i.contado_en);
    const cerradas = d.turnos.filter((t) => t.id_usuario_apertura === meta.idUsuario && t.estado === "CERRADO" && t.fecha_cierre && new Date(t.fecha_cierre).getTime() >= new Date(desde).getTime());
    const susWs = d.ws.filter((w) => w.id_usuario === meta.idUsuario);

    const pasos: { t: string; texto: string }[] = [];
    for (const v of mias) {
      for (const n of marcasDe(v)) if (metas.marcas[n] && n !== "Animalfit") pasos.push({ t: v.fecha, texto: `Vendió algo de ${n}` });
      if (combosDe(v)) pasos.push({ t: v.fecha, texto: "Vendió un combo" });
    }
    for (const w of susWs) pasos.push({ t: w.acepto_en, texto: "Consiguió un WhatsApp" });
    for (const t of cerradas) if (!Number(t.diferencia_efectivo ?? 0)) pasos.push({ t: t.fecha_cierre!, texto: "Cerró la caja justa" });
    const vistos = new Set<string>();
    const ultimas = pasos.sort((x, y) => y.t.localeCompare(x.t)).filter((x) => !vistos.has(x.texto) && vistos.add(x.texto)).slice(0, 3).map((x) => ({ texto: x.texto, cuando: cuando(x.t) }));

    const ticket = prom(mias.map((v) => tope(v.total)));
    const dietetica = prom(dieta);
    return {
      idUsuario: meta.idUsuario,
      nombre: (d.usuarios.find((u) => u.id_usuario === meta.idUsuario)?.nombre ?? "").split(" ")[0] || "Operativo",
      meta,
      ventas: mias.length,
      ticket: ticket == null ? null : Math.round(ticket),
      dietetica: dietetica == null ? null : Math.round(dietetica),
      ventasDietetica: dieta.length,
      marcas,
      noSale: despertados.get(meta.idUsuario)?.size ?? 0,
      noSaleProductos: [...(despertados.get(meta.idUsuario) ?? [])].map(([id, fecha]) => ({ id, fecha })).reverse(),
      combos: mias.reduce((s, v) => s + combosDe(v), 0),
      whatsapp: susWs.length,
      stock: items.length ? Math.round((100 * items.filter((i) => !d.malContados.has(i.id_item)).length) / items.length) : null,
      contados: items.length,
      cajas: { cerradas: cerradas.length, mal: cerradas.filter((t) => Number(t.diferencia_efectivo ?? 0) !== 0).length },
      resenas: { anotadas: (d.resenas ?? []).filter((r) => r.id_usuario === meta.idUsuario).length, vistas: (d.resenas ?? []).filter((r) => r.id_usuario === meta.idUsuario && r.dejada_en).length },
      ultimas,
    };
  });

  // El WhatsApp no se podía cargar antes de publicar la pantalla: la meta baja en proporción.
  const arranque = d.visible && d.visible.slice(0, 7) === d.mes ? Number(d.visible.slice(8)) : 1;
  const local = prom(delMes.map((v) => tope(v.total)));
  return {
    mes: d.mes,
    nombreMes: MESES[m - 1],
    cerrado: d.cerrado,
    sinPremios,
    meses: (mesesVisibles(d.hoy)?.lista ?? [d.mes]).map((x) => ({ mes: x, nombre: MESES[Number(x.slice(5)) - 1] })),
    dia: d.cerrado ? diasMes : Number(d.hoy.slice(8)),
    diasMes,
    local: local == null ? null : Math.round(local),
    metas,
    whatsappMeta: Math.max(1, Math.round((metas.whatsapp * (diasMes - arranque + 1)) / diasMes)),
    personas,
  };
}

// ---------------------------------------------------------------- festejos

/** Lo cumplido que todavía no se le festejó. Si completó los siete, va solo ese. */
export function festejosDe(p: Persona, d: DatosMes, yaVistos: Set<string>): Festejo[] {
  const objs = objetivosDe(p, d);
  const nuevos: Festejo[] = objs
    .filter((o) => o.ok && (o.firme || (o.k === "tk" && p.ventas >= 10)))
    .map((o) => ({ clave: `${d.mes}:${o.k}${o.firme ? "" : ":meta"}`, k: o.k }));
  if (cumplidos(objs) === TOTAL && (d.cerrado || objs.every((o) => o.firme || o.k === "tk" || o.k === "st" || o.k === "ca"))) nuevos.push({ clave: `${d.mes}:todo${d.cerrado ? ":fin" : ""}`, k: "TODO" });
  const faltan = nuevos.filter((n) => !yaVistos.has(n.clave));
  return faltan.some((f) => f.k === "TODO") ? [...faltan.filter((f) => f.k === "TODO"), ...faltan.filter((f) => f.k !== "TODO")] : faltan;
}

export async function eventosDe(supabase: SupabaseClient, idUsuario: string, mes: string) {
  const [mios, paraMi] = await Promise.all([
    supabase.from("objetivos_eventos").select("tipo, clave").eq("id_usuario", idUsuario).in("tipo", ["LOGRO", "FELICITO"]).like("clave", `${mes}%`),
    supabase.from("objetivos_eventos").select("id_usuario, creado").eq("tipo", "FELICITO").eq("para", idUsuario).gte("creado", new Date(Date.now() - 2 * DIA).toISOString()),
  ]);
  return {
    faltaSql: !!mios.error,
    logros: new Set((mios.data ?? []).filter((e) => e.tipo === "LOGRO").map((e) => e.clave as string)),
    felicitoHoy: (mios.data ?? []).some((e) => e.tipo === "FELICITO" && e.clave === fechaHoraArgentina().fecha),
    meFelicito: ((paraMi.data ?? [])[0]?.id_usuario as string | undefined) ?? null,
  };
}

/** Las cuatro tareas de hoy. */
export async function tareasDeHoy(supabase: SupabaseClient, idUsuario: string, nombreCompleto: string): Promise<{ texto: string; hecha: boolean; href: string }[]> {
  const hoy = fechaHoraArgentina().fecha;
  const desde = `${hoy}T00:00:00-03:00`;
  const { data: u } = await supabase.from("usuarios").select("id_persona").eq("id_usuario", idUsuario).maybeSingle();
  const [f, c, a, s] = await Promise.all([
    u?.id_persona ? supabase.from("fichajes").select("estado").eq("id_persona", u.id_persona).eq("tipo", "ENTRADA").gte("fecha_hora", desde).order("fecha_hora").limit(1) : Promise.resolve({ data: [] as { estado: string }[] }),
    supabase.from("conteos_stock").select("id_conteo", { count: "exact", head: true }).eq("id_usuario", idUsuario).eq("fecha", hoy).eq("estado", "FIRMADO"),
    supabase.from("aprender_rondas").select("id_ronda", { count: "exact", head: true }).eq("id_usuario", idUsuario).eq("tipo", "DIA").eq("periodo", hoy).not("terminada", "is", null),
    supabase.from("sellos_revision").select("id_producto", { count: "exact", head: true }).eq("revisado_por", nombreCompleto).gte("revisado_en", desde),
  ]);
  const entrada = (f.data ?? [])[0] as { estado: string } | undefined;
  return [
    { texto: "Fichar a horario", hecha: !!entrada && entrada.estado !== "TARDE", href: "/ficha-asistencia" },
    { texto: "Contar el stock", hecha: (c.count ?? 0) > 0, href: "/conteo" },
    { texto: "Las 5 de Aprender", hecha: (a.count ?? 0) > 0, href: "/aprender" },
    { texto: "Revisar productos", hecha: (s.count ?? 0) > 0, href: "/sellos" },
  ];
}
