import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { leerOficina } from "@/lib/oficina";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import OficinaApp from "@/components/OficinaApp";
import "@/components/oficina.css";

// La oficina de agentes, para caminar (Gonzalo, 31/12). Solo del Dueño. Ver lib/oficina.ts.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function OficinaPage() {
  const sesion = await obtenerSesionConPantallas();
  if (sesion?.rol !== "admin") return <PantallaBloqueada />;
  return <OficinaApp inicial={await leerOficina(getSupabaseServerClient())} />;
}
