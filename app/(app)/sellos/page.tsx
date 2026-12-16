import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import SellosApp from "@/components/SellosApp";
import type { ProductoSellos } from "@/lib/sellos";

// Sellos de los productos (Gonzalo, 16/12): el equipo agarra el paquete, toca los
// sellos que trae y pasa al siguiente. Llena las preferencias de la pantalla asesora.
export const dynamic = "force-dynamic";

async function todas<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const filas: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await armar(desde, desde + 999);
    if (error) throw new Error(error.message);
    filas.push(...(data ?? []));
    if ((data ?? []).length < 1000) return filas;
  }
}

export default async function SellosPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "sellos")) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();

  type Prod = { id_producto: string; nombre: string; imagen: string | null; id_granel: string | null; marcas: { nombre: string } | null };
  type Var = { id_variante: string; id_producto: string };
  type St = { id_variante: string; cantidad: number };
  type Rel = { id_producto: string; id_filtro: string };
  type Rev = { id_producto: string; octogonos: string[] | null; revisado_por: string | null };

  const [productos, variantes, stock, relaciones, { data: filtros }, revisiones] = await Promise.all([
    todas<Prod>((a, b) => supabase.from("productos").select("id_producto, nombre, imagen, id_granel, marcas(nombre)").eq("estado", "ACTIVO").order("id_producto").range(a, b).returns<Prod[]>()),
    todas<Var>((a, b) => supabase.from("variantes_producto").select("id_variante, id_producto").eq("estado", "ACTIVO").order("id_variante").range(a, b)),
    todas<St>((a, b) => supabase.from("stock").select("id_variante, cantidad").order("id_stock").range(a, b)),
    todas<Rel>((a, b) => supabase.from("producto_filtros").select("id_producto, id_filtro").order("id_relacion").range(a, b)),
    supabase.from("filtros_producto").select("id_filtro, nombre").eq("estado", "ACTIVO").order("orden"),
    // Si todavía no se corrió sql/sellos-productos.sql, la tabla no existe: la pantalla avisa.
    todas<Rev>((a, b) => supabase.from("sellos_revision").select("id_producto, octogonos, revisado_por").order("id_producto").range(a, b)).catch(() => null),
  ]);

  const prodDeVar = new Map(variantes.map((v) => [v.id_variante, v.id_producto]));
  const hay = new Map<string, number>();
  for (const s of stock) {
    const p = prodDeVar.get(s.id_variante);
    if (p) hay.set(p, (hay.get(p) ?? 0) + Number(s.cantidad ?? 0));
  }
  const sellosDe = new Map<string, string[]>();
  for (const r of relaciones) (sellosDe.get(r.id_producto) ?? sellosDe.set(r.id_producto, []).get(r.id_producto)!).push(r.id_filtro);
  const rev = new Map((revisiones ?? []).map((r) => [r.id_producto, r]));

  // Solo lo cerrado de fábrica (Gonzalo, 16/12): lo que fraccionamos no trae sellos en el paquete.
  const lista: ProductoSellos[] = productos.filter((p) => !p.id_granel).map((p) => {
    const r = rev.get(p.id_producto);
    return {
      id: p.id_producto,
      nombre: p.nombre,
      marca: p.marcas?.nombre ?? "",
      imagen: p.imagen,
      fraccionado: !!p.id_granel,
      hay: hay.get(p.id_producto) ?? 0,
      sellos: sellosDe.get(p.id_producto) ?? [],
      octogonos: r?.octogonos ?? [],
      revisado: !!r,
      revisadoPor: r?.revisado_por ?? null,
    };
  });
  // Primero lo que está en la góndola (se puede agarrar el paquete), por marca y nombre.
  lista.sort((a, b) => Number(b.hay > 0) - Number(a.hay > 0) || a.marca.localeCompare(b.marca, "es") || a.nombre.localeCompare(b.nombre, "es"));

  return (
    <SellosApp
      productos={lista}
      sellos={(filtros ?? []).map((f) => ({ id: f.id_filtro as string, nombre: f.nombre as string }))}
      faltaSql={revisiones === null}
    />
  );
}
