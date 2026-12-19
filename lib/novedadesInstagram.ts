// Productos para contar en Instagram (Gonzalo, 19/12: «cuando ingresan nuevos productos,
// o cuando vuelven a reingresar… así los clientes se enteran por Instagram»).
// - Nuevos: dados de alta en los últimos 7 días que ya están en la góndola.
// - Volvieron: entraron en los últimos 3 días (recepción o compra) y antes de esa entrada
//   no había ninguno. Se calcula hacia atrás: stock de hoy menos lo que se movió desde la entrada.
// La pantalla Historias los muestra con el botón de la historia (tipo nuevo / volvio).
import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";

export type ProductoNovedad = { idProducto: string; nombre: string; marca: string; precio: number; cuando: string };

// 19/12: una semana lo nuevo y 3 días lo que volvió (después ya no es noticia).
const DIAS_NUEVO = 7;
const DIAS_VOLVIO = 3;
const ENTRADAS = ["RECEPCION", "COMPRA_PROVEEDOR"];

function haceDias(n: number) {
  const hoy = fechaHoraArgentina().fecha;
  const d = new Date(`${hoy}T00:00:00-03:00`);
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

async function porTandas<T>(ids: string[], armar: (lote: string[]) => PromiseLike<{ data: T[] | null }>) {
  const filas: T[] = [];
  for (let i = 0; i < ids.length; i += 300) filas.push(...((await armar(ids.slice(i, i + 300))).data ?? []));
  return filas;
}

export async function novedadesParaInstagram(supabase: SupabaseClient): Promise<{ nuevos: ProductoNovedad[]; volvieron: ProductoNovedad[] }> {
  const desdeNuevo = haceDias(DIAS_NUEVO).slice(0, 10);
  const desdeVolvio = haceDias(DIAS_VOLVIO);

  const [{ data: altas }, { data: entradas }] = await Promise.all([
    supabase.from("productos").select("id_producto").eq("estado", "ACTIVO").gte("fecha_alta", desdeNuevo),
    supabase.from("movimientos_stock").select("id_variante, fecha").in("tipo", ENTRADAS).gt("cantidad", 0).gte("fecha", desdeVolvio).order("fecha", { ascending: true }),
  ]);
  const idsNuevos = new Set((altas ?? []).map((p) => p.id_producto as string));

  // La primera entrada de la semana de cada sabor.
  const primera = new Map<string, string>();
  for (const e of entradas ?? []) if (e.id_variante && !primera.has(e.id_variante as string)) primera.set(e.id_variante as string, e.fecha as string);

  const { data: varNuevos } = idsNuevos.size
    ? await supabase.from("variantes_producto").select("id_variante, id_producto").in("id_producto", [...idsNuevos])
    : { data: [] as { id_variante: string; id_producto: string }[] };
  const idsVar = [...new Set([...primera.keys(), ...(varNuevos ?? []).map((v) => v.id_variante as string)])];
  if (!idsVar.length) return { nuevos: [], volvieron: [] };

  const [variantes, stock, movs] = await Promise.all([
    porTandas<{ id_variante: string; id_producto: string }>(idsVar, (l) => supabase.from("variantes_producto").select("id_variante, id_producto").in("id_variante", l)),
    porTandas<{ id_variante: string; cantidad: number }>(idsVar, (l) => supabase.from("stock").select("id_variante, cantidad").in("id_variante", l)),
    primera.size
      ? porTandas<{ id_variante: string; cantidad: number; fecha: string }>([...primera.keys()], (l) =>
          supabase.from("movimientos_stock").select("id_variante, cantidad, fecha").in("id_variante", l).gte("fecha", desdeVolvio)
        )
      : Promise.resolve([]),
  ]);

  const hay = new Map<string, number>();
  for (const s of stock) hay.set(s.id_variante, (hay.get(s.id_variante) ?? 0) + Number(s.cantidad ?? 0));
  const productoDe = new Map(variantes.map((v) => [v.id_variante, v.id_producto]));

  // Volvió: antes de la primera entrada de la semana no quedaba ninguno de ese sabor.
  const movido = new Map<string, number>();
  for (const m of movs) {
    const desde = primera.get(m.id_variante);
    if (desde && m.fecha >= desde) movido.set(m.id_variante, (movido.get(m.id_variante) ?? 0) + Number(m.cantidad ?? 0));
  }
  const volvioCuando = new Map<string, string>();
  for (const [idVar, fecha] of primera) {
    const antes = (hay.get(idVar) ?? 0) - (movido.get(idVar) ?? 0);
    const idProd = productoDe.get(idVar);
    if (!idProd || idsNuevos.has(idProd) || antes > 0 || (hay.get(idVar) ?? 0) <= 0) continue;
    if (!volvioCuando.has(idProd) || fecha > volvioCuando.get(idProd)!) volvioCuando.set(idProd, fecha);
  }

  // Nuevos: solo los que ya están en la góndola.
  const nuevosConStock = new Set<string>();
  for (const v of varNuevos ?? []) if ((hay.get(v.id_variante as string) ?? 0) > 0) nuevosConStock.add(v.id_producto as string);

  const ids = [...nuevosConStock, ...volvioCuando.keys()];
  if (!ids.length) return { nuevos: [], volvieron: [] };
  const prods = await porTandas<{ id_producto: string; nombre: string; precio_venta: number; descuento_porcentaje: number | null; fecha_alta: string; estado: string; imagen: string | null; marcas: unknown }>(
    ids,
    (l) =>
      supabase.from("productos").select("id_producto, nombre, precio_venta, descuento_porcentaje, fecha_alta, estado, imagen, marcas(nombre)").in("id_producto", l) as unknown as PromiseLike<{
        data: { id_producto: string; nombre: string; precio_venta: number; descuento_porcentaje: number | null; fecha_alta: string; estado: string; imagen: string | null; marcas: unknown }[] | null;
      }>
  );
  const armar = (p: (typeof prods)[number], cuando: string): ProductoNovedad => ({
    idProducto: p.id_producto,
    nombre: p.nombre,
    marca: (p.marcas as { nombre?: string } | null)?.nombre ?? "",
    precio: Math.round(Number(p.precio_venta ?? 0) * (1 - Number(p.descuento_porcentaje ?? 0) / 100)),
    cuando,
  });
  // Sin foto no hay historia que mostrar.
  const validos = prods.filter((p) => p.estado === "ACTIVO" && p.imagen);
  return {
    nuevos: validos.filter((p) => nuevosConStock.has(p.id_producto)).map((p) => armar(p, p.fecha_alta)).sort((a, b) => b.cuando.localeCompare(a.cuando)),
    volvieron: validos.filter((p) => volvioCuando.has(p.id_producto)).map((p) => armar(p, volvioCuando.get(p.id_producto)!)).sort((a, b) => b.cuando.localeCompare(a.cuando)),
  };
}
