import type { SupabaseClient } from "@supabase/supabase-js";
import { COLUMNAS_PRODUCTO_PUBLICO, COLUMNAS_VARIANTE_PUBLICA, COLUMNAS_PROFESIONAL_PUBLICO, traerMarcasPublicas, type ProfesionalPublico } from "@/lib/supabase";
import { traerDeportistas, esPorKm, marcador, usuarioInstagram, diasParaCarrera, edadDe } from "@/lib/deportistas";
import { traerCombos } from "@/lib/combosServidor";
import { hastaCorto, traerPromoMarca } from "@/lib/promoMarca";
import { fetchContenidoAsesor } from "@/lib/contenidoAsesor";
import { cargarMarcasFabrica } from "@/lib/marcaFabrica";
import { calificaciones } from "@/lib/opinionesProducto";
import { naveConfigurado, naveParaClientes } from "@/lib/nave";

// El catálogo de la tienda online (public/tienda), con los nombres cortos que usa
// su app.js (viene del prototipo aprobado el 2026-11-12, que leía este mismo
// formato de un archivo). Es público: solo va lo que el cliente ve en el local.
// Nada de costos, códigos de barras, royalties ni códigos de las profesionales.
//
// Reglas de Gonzalo para la tienda:
// - Se venden todos los productos activos con precio, también los de las marcas
//   en consignación, y se muestran aunque no tengan foto (2026-11-11).
// - El stock es el del local; un producto en 0 dice «Sin stock».
// - La marca propia se ve como «WiiGo», nunca «Dietética».

// Las 8 categorías «macro» de la tienda agrupan las subcategorías (que en la base son por marca).
const CATEGORIA: Record<string, string[]> = {
  "Frutos secos y semillas": ["Frutos Secos Nacionales e importados", "Mix de Frutos Secos", "Semillas", "Frutas Deshidratadas"],
  "Desayuno y cereales": ["Cereales", "Granolas", "Avenas y derivados", "Leches vegetales", "Yerbas", "Tostadas", "Jugos"],
  "Snacks y dulces": ["Barritas", "Galletas", "Snacks saludables", "Cacaos y chocolates", "Dulces y mermeladas", "Pastas de mani"],
  "Almacén consciente": [
    "Aceite de coco", "Aceites de oliva", "Aceitunas", "Arroz y granos", "Azucares", "Escabeches, conservas y salsas", "Fideos de arroz",
    "Harinas y feculas", "Legumbres", "Mantecas ghee", "Polvos y esencias", "Premezclas", "Sales", "Stevia y edulcorantes", "Vinagres y acetos",
  ],
  "Bienestar natural": ["Adaptogenos", "Mieles y propoleos"],
};
function categoriaDe(marca: string, sub: string) {
  if (marca === "Animalfit") return "Suplementación y rendimiento";
  if (marca === "Alta") return "Viandas saludables";
  if (marca === "Crislo") return "Cuidado personal";
  for (const [c, subs] of Object.entries(CATEGORIA)) if (subs.includes(sub)) return c;
  return "Almacén consciente";
}
const nombreMarca = (n: string) => (n === "WiiGo Dietética" ? "WiiGo" : n);
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

type FilaProducto = {
  id_producto: string; id_marca: string; nombre: string; imagen: string | null;
  precio_venta: number; precio_efectivo: number | null; descuento_porcentaje: number | null;
  descripcion: string | null; fecha_alta: string | null; alergenos: string | null;
  subcategorias: { nombre: string } | null;
};

/**
 * «Lo más elegido» de la tienda (Gonzalo, 16/11: «¿qué productos salen ahí?»): los más vendidos de verdad en
 * los últimos 30 días, sumando las unidades de cada producto. Devuelve solo el PUESTO (1 = el más vendido) de
 * los primeros `cuantos`: las cantidades vendidas no salen al público. Si algo falla, vacío.
 */
async function masVendidos(supabase: SupabaseClient, idLocal: string | null, cuantos = 12): Promise<Map<string, number>> {
  const puesto = new Map<string, number>();
  try {
    const desde = new Date(Date.now() - 30 * 86400000).toISOString();
    let q = supabase.from("ventas").select("id_venta").eq("estado", "PAGADA").gte("fecha", desde).range(0, 4999);
    if (idLocal) q = q.eq("id_local", idLocal);
    const { data: ventas } = await q;
    const ids = (ventas ?? []).map((v) => v.id_venta as string);
    const porVariante = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase.from("detalle_ventas").select("id_variante, cantidad").in("id_venta", ids.slice(i, i + 200));
      for (const d of data ?? []) porVariante.set(d.id_variante as string, (porVariante.get(d.id_variante as string) ?? 0) + Number(d.cantidad ?? 0));
    }
    if (!porVariante.size) return puesto;
    const { data: vars } = await supabase.from("variantes_producto").select("id_variante, id_producto").in("id_variante", [...porVariante.keys()]);
    const porProducto = new Map<string, number>();
    for (const v of vars ?? []) porProducto.set(v.id_producto as string, (porProducto.get(v.id_producto as string) ?? 0) + (porVariante.get(v.id_variante as string) ?? 0));
    [...porProducto.entries()].sort((a, b) => b[1] - a[1]).slice(0, cuantos).forEach(([id], i) => puesto.set(id, i + 1));
  } catch {
    // Sin ranking: la tienda arma «Lo más elegido» como antes.
  }
  return puesto;
}

/**
 * Lo que se compra junto (20/11, cartel «personas con gustos parecidos también llevaron»):
 * por producto, los que más veces aparecieron en la misma venta en los últimos 120 días.
 */
async function compradosJuntos(supabase: SupabaseClient, productoDeVariante: Map<string, string>): Promise<Map<string, string[]>> {
  const desde = new Date(Date.now() - 120 * 86400_000).toISOString();
  const { data, error } = await supabase
    .from("detalle_ventas")
    .select("id_venta, id_variante, ventas!inner(fecha, estado)")
    .eq("ventas.estado", "PAGADA")
    .gte("ventas.fecha", desde)
    .range(0, 19999);
  const salida = new Map<string, string[]>();
  if (error) return salida;
  const porVenta = new Map<string, Set<string>>();
  for (const d of (data ?? []) as { id_venta: string; id_variante: string }[]) {
    const prod = productoDeVariante.get(d.id_variante);
    if (!prod) continue;
    const s = porVenta.get(d.id_venta) ?? new Set<string>();
    s.add(prod);
    porVenta.set(d.id_venta, s);
  }
  const pares = new Map<string, Map<string, number>>();
  for (const s of porVenta.values()) {
    if (s.size < 2) continue;
    const lista = [...s];
    for (const a of lista) for (const b of lista) {
      if (a === b) continue;
      const m = pares.get(a) ?? new Map<string, number>();
      m.set(b, (m.get(b) ?? 0) + 1);
      pares.set(a, m);
    }
  }
  for (const [a, m] of pares) salida.set(a, [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([b]) => b));
  return salida;
}

/** Días que dura el «¡Volvió!» en la tienda (Gonzalo, 17/12). */
const DIAS_VOLVIO = 7;
const TIPOS_ENTRADA = ["RECEPCION", "COMPRA_PROVEEDOR", "FRACCIONADO"];

/**
 * Las variantes que estaban en 0 y les entró mercadería en los últimos 7 días, con la
 * fecha (AAAA-MM-DD) de esa entrada. El stock de antes se saca para atrás: el de hoy
 * menos todo lo que se movió desde esa entrada (incluida).
 */
async function volvieron(supabase: SupabaseClient, stockHoy: Map<string, number>) {
  const desde = new Date(Date.now() - DIAS_VOLVIO * 86400000).toISOString();
  const movs: { id_variante: string; tipo: string; cantidad: number; fecha: string }[] = [];
  for (let d = 0; d < 20000; d += 1000) {
    const { data, error } = await supabase.from("movimientos_stock").select("id_variante, tipo, cantidad, fecha").gte("fecha", desde).order("fecha").range(d, d + 999);
    if (error) throw error;
    movs.push(...((data ?? []) as typeof movs));
    if (!data || data.length < 1000) break;
  }
  const porVariante = new Map<string, typeof movs>();
  for (const m of movs) porVariante.set(m.id_variante, [...(porVariante.get(m.id_variante) ?? []), m]);
  const entradaDe = new Map<string, string>();
  for (const [id, lista] of porVariante) {
    const hoy = stockHoy.get(id) ?? 0;
    if (hoy <= 0) continue;
    // De la más nueva a la más vieja: «después» = lo movido desde esta entrada en adelante.
    let despues = 0;
    for (let i = lista.length - 1; i >= 0; i--) {
      const m = lista[i];
      despues += Number(m.cantidad) || 0;
      if (TIPOS_ENTRADA.includes(m.tipo) && Number(m.cantidad) > 0 && hoy - despues <= 0) {
        entradaDe.set(id, m.fecha);
        break;
      }
    }
  }
  // «Volvió» es solo lo que ya se había vendido antes (Gonzalo, 17/12: Doña Juana salía como
  // «volvieron a entrar» y eran productos nuevos). Sin ninguna venta antes de esa entrada,
  // es la primera vez que llega: no es «volvió».
  const ids = [...entradaDe.keys()];
  const vendidoAntes = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const parte = ids.slice(i, i + 200);
    const hasta = parte.map((id) => entradaDe.get(id)!).sort().pop()!;
    const { data, error } = await supabase.from("movimientos_stock").select("id_variante, fecha").in("id_variante", parte).eq("tipo", "VENTA").lt("fecha", hasta);
    if (error) throw error;
    for (const v of data ?? []) if (v.fecha < entradaDe.get(v.id_variante as string)!) vendidoAntes.add(v.id_variante as string);
  }
  const salida = new Map<string, string>();
  for (const [id, fecha] of entradaDe) {
    if (vendidoAntes.has(id)) salida.set(id, new Date(new Date(fecha).getTime() - 3 * 3600000).toISOString().slice(0, 10));
  }
  return salida;
}

export async function armarCatalogoTienda(supabase: SupabaseClient) {
  // La estación de la tienda. Hoy hay un solo local; cuando haya más, cada pedido
  // va a elegir el suyo y esto va a mandar el stock de cada uno.
  const { data: local } = await supabase
    .from("locales")
    .select("id_local")
    .eq("estado", "ACTIVO")
    .order("nombre")
    .limit(1)
    .maybeSingle();

  const [marcasRes, productosRes, variantesRes, stockRes, contenido, marcasFabrica, profesionalesRes, profObjRes, puestoVentas, califs] = await Promise.all([
    // Solo las marcas que se ven en la pantalla asesora (Gonzalo, 15/12: Doña Juana no sale hasta que entra
    // el 18). Al tildarla visible en Marcas, aparece en el asesor y en la web juntas.
    traerMarcasPublicas(supabase as never, { soloVisiblesEnAsesor: true }),
    supabase
      .from("productos")
      .select(`${COLUMNAS_PRODUCTO_PUBLICO},descripcion,fecha_alta,alergenos,subcategorias(nombre)`)
      .eq("estado", "ACTIVO")
      .gt("precio_venta", 0)
      .range(0, 4999),
    supabase.from("variantes_producto").select(COLUMNAS_VARIANTE_PUBLICA).eq("estado", "ACTIVO").range(0, 9999),
    local ? supabase.from("stock").select("id_variante, cantidad").eq("id_local", local.id_local).range(0, 9999) : Promise.resolve({ data: [], error: null }),
    fetchContenidoAsesor(supabase),
    cargarMarcasFabrica(supabase).catch(() => new Map<string, string>()),
    supabase.from("profesionales").select(COLUMNAS_PROFESIONAL_PUBLICO).eq("estado", "ACTIVO").eq("publicado", true).order("orden", { ascending: true }),
    supabase.from("profesional_objetivos").select("id_profesional, id_objetivo"),
    masVendidos(supabase, (local?.id_local as string | undefined) ?? null),
    // Las estrellas de los clientes y sus últimos comentarios publicados (18/11).
    calificaciones(supabase),
  ]);
  if (productosRes.error) throw new Error(`productos: ${productosRes.error.message}`);

  const marcaPorId = new Map(marcasRes.marcas.map((m) => [m.id_marca, m]));
  const objetivoNombre = new Map(contenido.objetivosGlobales.map((o) => [o.id_objetivo, o.nombre]));
  const filtroNombre = new Map(contenido.filtrosGlobales.map((f) => [f.id_filtro, f.nombre]));

  const stockVariante = new Map<string, number>();
  for (const s of (stockRes.data ?? []) as { id_variante: string; cantidad: number }[]) {
    stockVariante.set(s.id_variante, (stockVariante.get(s.id_variante) ?? 0) + Math.max(0, Number(s.cantidad) || 0));
  }
  const variantesDe = new Map<string, { nombre: string; id_variante: string; orden: number | null }[]>();
  for (const v of (variantesRes.data ?? []) as { id_variante: string; id_producto: string; nombre: string; orden: number | null }[]) {
    const lista = variantesDe.get(v.id_producto) ?? [];
    lista.push(v);
    variantesDe.set(v.id_producto, lista);
  }

  const productoDeVariante = new Map<string, string>();
  for (const [idProd, vs] of variantesDe) for (const v of vs) productoDeVariante.set(v.id_variante, idProd);
  const volvio = await volvieron(supabase, stockVariante).catch(() => new Map<string, string>());
  const juntos = await compradosJuntos(supabase, productoDeVariante).catch(() => new Map<string, string[]>());

  const productos: { m: string; [campo: string]: unknown }[] = [];
  for (const p of (productosRes.data ?? []) as unknown as FilaProducto[]) {
    const marca = marcaPorId.get(p.id_marca);
    if (!marca) continue; // marca dada de baja: no se vende
    const m = nombreMarca(marca.nombre);
    const sub = p.subcategorias?.nombre ?? "";
    const variantes = (variantesDe.get(p.id_producto) ?? []).sort(
      (a, b) => (a.orden ?? 9999) - (b.orden ?? 9999) || a.nombre.localeCompare(b.nombre, "es")
    );
    const f = contenido.fichaPorProducto[p.id_producto] as Record<string, unknown> | undefined;
    productos.push({
      id: p.id_producto,
      n: p.nombre,
      m,
      mf: marcasFabrica.get(p.id_producto) ?? null,
      c: categoriaDe(m, sub),
      sc: sub,
      p: Number(p.precio_venta),
      e: p.precio_efectivo ? Number(p.precio_efectivo) : null,
      dto: Number(p.descuento_porcentaje || 0) || 0,
      s: variantes.reduce((a, v) => a + (stockVariante.get(v.id_variante) ?? 0), 0),
      img: p.imagen || null,
      alta: p.fecha_alta,
      // «¡Volvió!» (17/12): estaba en 0 y entró mercadería en los últimos 7 días (la fecha más nueva).
      vol: variantes.map((v) => volvio.get(v.id_variante) ?? "").sort().pop() || null,
      // Puesto en los más vendidos del último mes (1 = el que más), solo los primeros; null si no está.
      top: puestoVentas.get(p.id_producto) ?? null,
      // Lo que más se compra junto con este (cartel de recomendados antes de pagar, 20/11).
      jt: juntos.get(p.id_producto) ?? [],
      v: variantes.filter((v) => v.nombre !== "Único").map((v) => ({ n: v.nombre, s: stockVariante.get(v.id_variante) ?? 0 })),
      o: texto(f?.origen),
      po: texto(f?.porcion),
      k: num(f?.kcal_100g),
      pr: num(f?.proteinas),
      ca: num(f?.carbohidratos),
      gr: num(f?.grasas),
      fi: num(f?.fibra),
      so: num(f?.sodio),
      mi: texto(f?.micronutrientes),
      in: texto(f?.ingredientes),
      de: texto(f?.descripcion_publica) ?? texto(p.descripcion),
      cl: texto(f?.clasificacion),
      ob: (contenido.objetivosPorProducto[p.id_producto] ?? []).map((id) => objetivoNombre.get(id)).filter(Boolean),
      fl: (contenido.filtrosPorProducto[p.id_producto] ?? []).map((id) => filtroNombre.get(id)).filter(Boolean),
      al: texto(p.alergenos),
      // Estrellas: promedio, cuántas opiniones y hasta 3 comentarios publicados. Sin opiniones, no van.
      ...(califs.get(p.id_producto) ? { r: califs.get(p.id_producto)!.prom, rc: califs.get(p.id_producto)!.cant, op: califs.get(p.id_producto)!.ultimas } : {}),
    });
  }

  const marcas = marcasRes.marcas.map((mk) => {
    const n = nombreMarca(mk.nombre);
    return { n, logo: mk.logo || null, cant: productos.filter((p) => p.m === n).length };
  }).filter((mk) => mk.cant > 0);

  const objetivosDe = new Map<string, string[]>();
  for (const r of (profObjRes.data ?? []) as { id_profesional: string; id_objetivo: string }[]) {
    const n = objetivoNombre.get(r.id_objetivo);
    if (n) objetivosDe.set(r.id_profesional, [...(objetivosDe.get(r.id_profesional) ?? []), n]);
  }
  // Nutricionistas y deportistas en la web (Gonzalo, 15/12: «que se puedan sacar los turnos y su info»,
  // cada uno en su sección aparte). Solo lo público, lo mismo que muestra la pantalla asesora.
  const filasPro = (profesionalesRes.data ?? []) as unknown as (ProfesionalPublico & { id_consultorio?: string | null })[];
  const idsPro = filasPro.map((p) => p.id_profesional);
  // Sin profesionales publicadas, un id que no existe: las consultas vuelven vacías.
  const idsConsulta = idsPro.length ? idsPro : ["00000000-0000-0000-0000-000000000000"];
  const [formRes, galRes, redesRes, consRes, deportistasLista] = await Promise.all([
    supabase.from("formacion_profesional").select("id_profesional, titulo, institucion, anio, orden").in("id_profesional", idsConsulta).eq("publico", true).order("orden"),
    supabase.from("galeria_profesional").select("id_profesional, url, titulo, orden").in("id_profesional", idsConsulta).eq("publico", true).order("orden"),
    supabase.from("profesionales").select("id_profesional, redes, id_consultorio").in("id_profesional", idsConsulta),
    supabase.from("consultorios").select("id_consultorio, link_reserva, link_reserva_online").eq("estado", "ACTIVO"),
    traerDeportistas(supabase, { soloPublicados: true }).catch(() => null),
  ]);
  const agrupar = <T extends { id_profesional: string }>(filas: T[] | null | undefined) => {
    const m = new Map<string, T[]>();
    for (const f of filas ?? []) m.set(f.id_profesional, [...(m.get(f.id_profesional) ?? []), f]);
    return m;
  };
  const formDe = agrupar((formRes?.data ?? []) as { id_profesional: string; titulo: string; institucion: string | null; anio: number | null }[]);
  const galDe = agrupar((galRes?.data ?? []) as { id_profesional: string; url: string; titulo: string | null }[]);
  const extraDe = new Map(((redesRes?.data ?? []) as { id_profesional: string; redes: Record<string, string> | null; id_consultorio: string | null }[]).map((r) => [r.id_profesional, r]));
  const consultorio = new Map(((consRes?.data ?? []) as { id_consultorio: string; link_reserva: string | null; link_reserva_online: string | null }[]).map((c) => [c.id_consultorio, c]));
  const deportistasPub = deportistasLista ?? [];
  const nombreDe = (x: { nombre: string; apellido: string | null }) => `${x.nombre}${x.apellido ? ` ${x.apellido}` : ""}`;
  const profesionales = filasPro.map((pr) => {
    const extra = extraDe.get(pr.id_profesional);
    // Si comparte agenda (consultorio), el link de turnos sale de ahí, igual que en el asesor.
    const cons = extra?.id_consultorio ? consultorio.get(extra.id_consultorio) : undefined;
    const linkP = texto(cons?.link_reserva) ?? texto(pr.link_reserva);
    const linkO = texto(cons?.link_reserva_online) ?? texto(pr.link_reserva_online);
    const tipo = pr.tipo_atencion ?? "";
    const redes = extra?.redes && typeof extra.redes === "object" ? extra.redes : {};
    return {
      id: pr.id_profesional,
      n: nombreDe(pr),
      cat: pr.categoria ?? "Nutricionista",
      t: pr.titulo ?? "",
      es: pr.especialidad ?? "",
      foto: pr.foto || null,
      mat: pr.matricula ?? null,
      ciu: pr.ciudad ?? null,
      bio: texto(pr.bio),
      bioc: texto(pr.biografia_completa),
      ob: objetivosDe.get(pr.id_profesional) ?? [],
      // Presencial / online: manda lo que dice su atención (Gonzalo, 15/12: Florencia «solo online»,
      // aunque tenga cargado el link presencial). Sin atención cargada, lo que tenga link o precio.
      pres: (tipo ? /presencial|ambas/i.test(tipo) : !!linkP || pr.precio_presencial != null) ? { link: linkP, precio: num(pr.precio_presencial) } : null,
      onl: (tipo ? /virtual|online|ambas/i.test(tipo) : !!linkO || pr.precio_online != null) ? { link: linkO, precio: num(pr.precio_online) } : null,
      form: (formDe.get(pr.id_profesional) ?? []).map((f) => ({ t: f.titulo, i: f.institucion, a: f.anio })),
      gal: (galDe.get(pr.id_profesional) ?? []).map((g) => g.url).slice(0, 8),
      redes: Object.fromEntries(Object.entries(redes).filter(([, v]) => typeof v === "string" && /^https?:\/\//.test(v))),
      dep: deportistasPub.filter((d) => d.id_profesional === pr.id_profesional).map((d) => d.id_deportista),
    };
  });
  const enCatalogo = new Set(productos.map((p) => p.id as string));
  const deportistas = deportistasPub.map((d) => {
    const porKm = esPorKm(d.carreras);
    const mk = marcador(d.carreras);
    return {
      id: d.id_deportista,
      n: nombreDe(d),
      dep: d.deporte,
      fr: d.frase,
      li: d.linea,
      ch: [d.chip_1, d.chip_2, d.chip_3].filter(Boolean),
      ig: usuarioInstagram(d.instagram),
      team: d.team,
      // La edad ya calculada (como en el asesor): la fecha de nacimiento no sale al público.
      ed: edadDe(d.fecha_nacimiento),
      foto: d.foto,
      foco: d.foto_foco,
      pro: filasPro.some((p) => p.id_profesional === d.id_profesional) ? d.id_profesional : null,
      km: porKm,
      mk: { c: mk.carreras, u: mk.ultras, l: mk.masLarga, s: mk.sedes, d: mk.desde },
      prox: d.proxima_nombre && diasParaCarrera(d.proxima_fecha) != null ? { n: d.proxima_nombre, l: d.proxima_lugar, f: d.proxima_fecha } : null,
      car: d.carreras.map((c) => ({ n: c.nombre, l: c.lugar, a: c.anio, k: c.km, cat: c.categoria, foto: c.foto, foco: c.foto_foco })),
      // Solo lo que se vende en la tienda.
      prod: d.productos.filter((p) => enCatalogo.has(p.id_producto)).map((p) => ({ id: p.id_producto, g: p.grupo, t: p.nombre, w: p.cuando })),
    };
  });

  // Combos (lib/combos.ts): solo los que tienen todos sus productos a la venta en la tienda.
  // 23/12 (Gonzalo): y con stock para armarlo. Si falta algo, el combo no se muestra
  // (antes salía con «Sin stock por ahora»): no se vende un combo incompleto.
  const enTienda = new Set(productos.map((p) => p.id as string));
  const stockDe = new Map(productos.map((p) => [p.id as string, Number(p.s) || 0]));
  const combos = (await traerCombos(supabase))
    .filter((c) => c.grupos.every((g) => g.productos.some((id) => enTienda.has(id))))
    .filter((c) => c.grupos.every((g) => g.productos.reduce((a, id) => a + (stockDe.get(id) ?? 0), 0) >= g.cantidad))
    .map((c) => ({
      id: c.id,
      n: c.nombre,
      m: c.marca,
      p: c.precio,
      e: c.precioEfectivo,
      img: c.imagen,
      g: c.grupos.map((g) => ({ q: g.cantidad, ids: g.productos.filter((id) => enTienda.has(id)) })),
    }));

  // Promo de marca llevando otra cosa (lib/promoMarca.ts, 16/12). `m` es el nombre como lo ve la tienda.
  const promoDb = await traerPromoMarca(supabase);
  const marcaPromo = promoDb ? marcaPorId.get(promoDb.idMarca) : undefined;
  const promo =
    promoDb && marcaPromo
      ? { m: nombreMarca(marcaPromo.nombre), pct: promoDb.porcentaje, min: promoDb.minimoOtro, hasta: hastaCorto(promoDb) }
      : null;

  return {
    generado: new Date().toISOString(),
    productos,
    marcas,
    combos,
    promo,
    profesionales,
    deportistas,
    objetivos: contenido.objetivosGlobales.map((o) => o.nombre),
    filtros: contenido.filtrosGlobales.map((f) => f.nombre),
    // «Tarjeta» en Finalizar compra: para todos solo con las credenciales de producción
    // (19/11). Con las de prueba, `prueba` deja que ?probar=tarjeta la muestre.
    // Con Nave en producción se apaga la transferencia (Gonzalo, 20/11): quedan Nave y Al retirar.
    pagos: { tarjeta: naveParaClientes(), prueba: naveConfigurado() && !naveParaClientes(), transferencia: !naveParaClientes() },
  };
}
