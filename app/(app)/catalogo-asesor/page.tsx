import { getSupabaseServerClient, type Objetivo, type FiltroProducto } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import CatalogoAsesorApp from "@/components/CatalogoAsesorApp";
import OtrosSellosLista from "@/components/OtrosSellosLista";

export const dynamic = "force-dynamic";

export default async function CatalogoAsesorPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "catalogo-asesor")) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();

  const [objetivosRes, filtrosRes] = await Promise.all([
    supabase.from("objetivos").select("*").order("orden", { ascending: true }),
    supabase.from("filtros_producto").select("*").order("orden", { ascending: true }),
  ]);

  const error = objetivosRes.error || filtrosRes.error;
  if (error) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-red-600 font-medium mb-2">No se pudo cargar el catálogo asesor</p>
        <p className="text-sm text-neutral-500">{error.message}</p>
      </div>
    );
  }

  // «Tiene otro sello» de Revisar productos (16/12). Si falta el SQL, no se muestra nada.
  const { data: otros } = await supabase
    .from("sellos_revision")
    .select("id_producto, otro_sello, revisado_por, productos(nombre, marcas(nombre))")
    .not("otro_sello", "is", null)
    .eq("otro_sello_resuelto", false)
    .limit(300)
    .returns<{ id_producto: string; otro_sello: string; revisado_por: string | null; productos: { nombre: string; marcas: { nombre: string } | null } | null }[]>();

  return (
    <>
      <OtrosSellosLista
        items={(otros ?? []).map((o) => ({
          id: o.id_producto,
          producto: o.productos?.nombre ?? "—",
          marca: o.productos?.marcas?.nombre ?? "",
          sello: o.otro_sello,
          quien: o.revisado_por,
        }))}
      />
      <CatalogoAsesorApp
        initialObjetivos={(objetivosRes.data ?? []) as Objetivo[]}
        initialFiltros={(filtrosRes.data ?? []) as FiltroProducto[]}
      />
    </>
  );
}
