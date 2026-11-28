import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { getSupabaseServerClient } from "@/lib/supabase";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import HistoriasApp from "@/components/HistoriasApp";
import { historiasRecientes } from "@/lib/historias";

export const dynamic = "force-dynamic";

// Historias de Instagram de los clientes (Gonzalo, 28/11): cuando llega la
// mención a @wiigo.arg, acá se acreditan los 200 puntos.
export default async function HistoriasPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "historias")) return <PantallaBloqueada />;
  const datos = await historiasRecientes(getSupabaseServerClient());
  return <HistoriasApp {...datos} />;
}
