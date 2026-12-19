import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import SellosApp from "@/components/SellosApp";
import { SELLOS_POR_TURNO, type ProductoSellos } from "@/lib/sellos";
import { hechosEnElTurno } from "@/lib/sellosTurno";
import { estadoVencimientos } from "@/lib/vencimientos";

// Revisar productos (Gonzalo, 16/12): el equipo agarra el paquete, toca los sellos que
// trae y carga las fechas de vencimiento. Llena las preferencias de la pantalla asesora.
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

export default async function SellosPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "sellos")) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const { p: abrir } = await searchParams;

  type Prod = { id_producto: string; imagen: string | null };
  type Rel = { id_producto: string; id_filtro: string };
  type Rev = { id_producto: string; octogonos: string[] | null; revisado_por: string | null };

  // 15 por turno (Gonzalo, 19/12: «les sigue poniendo más y más»): el operativo ve solo lo
  // que le queda de su turno. El dueño no tiene tope.
  const conTope = sesion?.rol !== "admin";
  const [venc, imagenes, relaciones, { data: filtros }, revisiones, hechos] = await Promise.all([
    estadoVencimientos(supabase),
    todas<Prod>((a, b) => supabase.from("productos").select("id_producto, imagen").eq("estado", "ACTIVO").is("id_granel", null).order("id_producto").range(a, b)),
    todas<Rel>((a, b) => supabase.from("producto_filtros").select("id_producto, id_filtro").order("id_relacion").range(a, b)),
    supabase.from("filtros_producto").select("id_filtro, nombre").eq("estado", "ACTIVO").order("orden"),
    // Si todavía no se corrió sql/sellos-productos.sql, la tabla no existe: la pantalla avisa.
    todas<Rev>((a, b) => supabase.from("sellos_revision").select("id_producto, octogonos, revisado_por").order("id_producto").range(a, b)).catch(() => null),
    conTope && sesion ? hechosEnElTurno(supabase, sesion).catch(() => 0) : Promise.resolve(0),
  ]);

  const imagen = new Map(imagenes.map((p) => [p.id_producto, p.imagen]));
  const sellosDe = new Map<string, string[]>();
  for (const r of relaciones) (sellosDe.get(r.id_producto) ?? sellosDe.set(r.id_producto, []).get(r.id_producto)!).push(r.id_filtro);
  const rev = new Map((revisiones ?? []).map((r) => [r.id_producto, r]));

  // Solo lo cerrado de fábrica (Gonzalo, 16/12): lo que fraccionamos no trae sellos y su vencimiento sale de Fraccionar.
  const lista: ProductoSellos[] = (venc ?? [])
    .filter((p) => !p.fraccionado)
    .map((p) => {
      const r = rev.get(p.id);
      return {
        id: p.id,
        nombre: p.nombre,
        marca: p.marca,
        imagen: imagen.get(p.id) ?? null,
        fraccionado: false,
        hay: p.hay,
        sellos: sellosDe.get(p.id) ?? [],
        octogonos: r?.octogonos ?? [],
        revisado: !!r,
        revisadoPor: r?.revisado_por ?? null,
        lotes: p.cargados,
        necesitaFechas: p.necesitaFechas,
        sinFecha: p.sinFecha,
        sabores: p.sabores,
      };
    });
  // Primero lo que está en la góndola (se puede agarrar el paquete), por marca y nombre.
  lista.sort((a, b) => Number(b.hay > 0) - Number(a.hay > 0) || a.marca.localeCompare(b.marca, "es") || a.nombre.localeCompare(b.nombre, "es"));

  return (
    <SellosApp
      productos={lista}
      sellos={(filtros ?? []).map((f) => ({ id: f.id_filtro as string, nombre: f.nombre as string }))}
      faltaSql={revisiones === null || venc === null}
      abrir={abrir && lista.some((p) => p.id === abrir) ? abrir : null}
      tope={conTope ? { hechos, cupo: SELLOS_POR_TURNO } : null}
    />
  );
}
