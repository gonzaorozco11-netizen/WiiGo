import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import DeportistasApp from "@/components/DeportistasApp";
import { traerDeportistas } from "@/lib/deportistas";

export const dynamic = "force-dynamic";

// Base de Datos → Deportistas (Gonzalo, 2026-12-04): los deportistas amateurs de
// Mendoza que salen en la pantalla asesora, con sus carreras y lo que usan.
export default async function DeportistasPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "deportistas")) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();
  const [deportistas, { data: profesionales }, { data: productos }] = await Promise.all([
    traerDeportistas(supabase, { soloPublicados: false }),
    supabase.from("profesionales").select("id_profesional, nombre, apellido").eq("estado", "ACTIVO").order("nombre"),
    supabase.from("productos").select("id_producto, nombre, imagen").eq("estado", "ACTIVO").eq("visible_asesor", true).gt("precio_venta", 0).order("nombre").range(0, 4999),
  ]);

  return (
    <DeportistasApp
      faltaSql={deportistas === null}
      deportistas={deportistas ?? []}
      profesionales={(profesionales ?? []).map((p) => ({ id: p.id_profesional as string, nombre: [p.nombre, p.apellido].filter(Boolean).join(" ") }))}
      productos={(productos ?? []).map((p) => ({ id: p.id_producto as string, nombre: p.nombre as string, imagen: (p.imagen as string | null) ?? null }))}
    />
  );
}
