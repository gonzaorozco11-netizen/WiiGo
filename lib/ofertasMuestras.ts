import type { SupabaseClient } from "@supabase/supabase-js";
import { estadoVencimientos, grupoDe, diasHasta, type GrupoVence } from "@/lib/vencimientos";

// Ofertas y muestras de las marcas (Gonzalo, 19/12; maqueta «Ofertas y muestras de las marcas»).
// - Por vencer: la marca ve en su Tablero lo suyo que está por vencer en el local.
// - Oferta: usa el pedido de promo de siempre (portal/cambios → pedirPromo): pasa por
//   Aprobaciones con la misma política, y al aprobarse genera los carteles de inicio y fin.
// - Muestra: «Dar de muestra para que conozcan tu producto». Sale del stock como merma
//   MUESTRA (no se cobra ni se liquida: la regala la marca). La tablet avisa para abrirla.
// - Historia: cada oferta vigente tiene su historia de Instagram (components/HistoriaOferta.tsx).

/** Unidades de muestra por producto por mes, para que no vacíen la góndola. */
export const TOPE_MUESTRAS_MES = 3;
export const PARA_MUESTRA = { DEGUSTACION: "Degustación en el local", REGALO: "Regalo con la compra" } as const;

export type PorVencerMarca = { idProducto: string; nombre: string; vence: string; dias: number; unidades: number; grupo: GrupoVence };
export type ProductoMarca = { idProducto: string; nombre: string; precio: number; variantes: { id: string; nombre: string; stock: number }[] };
export type OfertaVigente = {
  idProducto: string;
  nombre: string;
  marca: string;
  foto: string | null;
  lista: number;
  oferta: number;
  porcentaje: number;
  hasta: string | null;
};

export async function porVencerDeMarca(supabase: SupabaseClient, idMarca: string): Promise<PorVencerMarca[]> {
  const venc = await estadoVencimientos(supabase).catch(() => null);
  if (!venc) return [];
  return venc
    .filter((p) => p.idMarca === idMarca)
    .map((p) => {
      const g = grupoDe(p);
      if (!g) return null;
      const l = p.lotes[0];
      const unidades = p.lotes.filter((x) => x.vence === l.vence).reduce((a, x) => a + x.cantidad, 0);
      return { idProducto: p.id, nombre: p.nombre, vence: l.vence, dias: diasHasta(l.vence), unidades, grupo: g };
    })
    .filter((x): x is PorVencerMarca => x !== null)
    .sort((a, b) => a.vence.localeCompare(b.vence));
}

export async function productosDeMarca(supabase: SupabaseClient, idMarca: string): Promise<ProductoMarca[]> {
  const { data: prods } = await supabase
    .from("productos")
    .select("id_producto, nombre, precio_venta")
    .eq("id_marca", idMarca)
    .eq("estado", "ACTIVO")
    .order("nombre");
  const ids = (prods ?? []).map((p) => p.id_producto as string);
  if (!ids.length) return [];
  const { data: vars } = await supabase.from("variantes_producto").select("id_variante, id_producto, nombre").in("id_producto", ids).eq("estado", "ACTIVO");
  const idsVar = (vars ?? []).map((v) => v.id_variante as string);
  const stock = new Map<string, number>();
  for (let i = 0; i < idsVar.length; i += 300) {
    const { data } = await supabase.from("stock").select("id_variante, cantidad").in("id_variante", idsVar.slice(i, i + 300));
    for (const s of data ?? []) stock.set(s.id_variante as string, (stock.get(s.id_variante as string) ?? 0) + Number(s.cantidad ?? 0));
  }
  return (prods ?? []).map((p) => ({
    idProducto: p.id_producto as string,
    nombre: p.nombre as string,
    precio: Number(p.precio_venta ?? 0),
    variantes: (vars ?? [])
      .filter((v) => v.id_producto === p.id_producto)
      .map((v) => ({ id: v.id_variante as string, nombre: (v.nombre as string) ?? "Único", stock: Math.max(0, stock.get(v.id_variante as string) ?? 0) })),
  }));
}

/** Las ofertas que hoy están en el precio (descuento_porcentaje > 0). Sin idMarca, todas. */
export async function ofertasVigentes(supabase: SupabaseClient, idMarca: string | null): Promise<OfertaVigente[]> {
  let q = supabase
    .from("productos")
    .select("id_producto, nombre, imagen, precio_venta, descuento_porcentaje, id_marca, marcas(nombre)")
    .eq("estado", "ACTIVO")
    .gt("descuento_porcentaje", 0);
  if (idMarca) q = q.eq("id_marca", idMarca);
  const { data } = await q;
  const filas = data ?? [];
  if (!filas.length) return [];
  // Hasta cuándo: la última promo aprobada de cada producto.
  const { data: sols } = await supabase
    .from("solicitudes_marca")
    .select("id_producto, datos, solicitada_el")
    .eq("tipo", "DESCUENTO")
    .in("estado", ["APROBADA", "APLICADA"])
    .in("id_producto", filas.map((f) => f.id_producto as string))
    .order("solicitada_el", { ascending: false });
  const hasta = new Map<string, string>();
  for (const s of sols ?? []) {
    const h = (s.datos as { hasta?: string } | null)?.hasta;
    if (h && !hasta.has(s.id_producto as string)) hasta.set(s.id_producto as string, h);
  }
  return filas.map((f) => {
    const lista = Number(f.precio_venta ?? 0);
    const porcentaje = Number(f.descuento_porcentaje ?? 0);
    return {
      idProducto: f.id_producto as string,
      nombre: f.nombre as string,
      marca: ((f.marcas as unknown as { nombre?: string } | null)?.nombre as string) ?? "",
      foto: (f.imagen as string | null) ?? null,
      lista,
      oferta: Math.round(lista * (1 - porcentaje / 100)),
      porcentaje,
      hasta: hasta.get(f.id_producto as string) ?? null,
    };
  });
}

/** Muestras mandadas en las últimas horas: la tablet avisa para abrirlas. */
export async function muestrasRecientes(supabase: SupabaseClient, horas = 24) {
  const desde = new Date(Date.now() - horas * 3600000).toISOString();
  const { data } = await supabase
    .from("mermas")
    .select("cantidad, detalle, fecha, variantes_producto(nombre, productos(nombre, marcas(nombre)))")
    .eq("motivo", "MUESTRA")
    .gte("fecha", desde)
    .order("fecha", { ascending: false })
    .limit(10);
  type V = { nombre: string | null; productos: { nombre: string; marcas: { nombre: string } | null } | null } | null;
  return (data ?? []).map((m) => {
    const v = m.variantes_producto as unknown as V;
    const sabor = v?.nombre && v.nombre !== "Único" ? ` ${v.nombre}` : "";
    return {
      texto: `${m.cantidad} × ${v?.productos?.nombre ?? "producto"}${sabor}`,
      marca: v?.productos?.marcas?.nombre ?? "",
      para: (m.detalle as string) ?? PARA_MUESTRA.DEGUSTACION,
    };
  });
}
