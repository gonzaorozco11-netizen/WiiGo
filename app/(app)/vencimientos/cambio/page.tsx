import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { localDeSesion } from "@/lib/fraccionado";
import { FALTA_SQL_CAMBIOS, productosParaCambiar } from "@/lib/cambiosMarca";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import CambioMarcaApp from "@/components/CambioMarcaApp";

// «Vino una marca a cambiar productos» (Gonzalo, 30/12). Se entra desde el Inicio de
// la tablet o desde Por vencer. La ve quien recibe mercadería: es el mismo equipo.
export const dynamic = "force-dynamic";

function Aviso({ children }: { children: React.ReactNode }) {
  return <p className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">{children}</p>;
}

export default async function CambioMarcaPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "vencimientos") || puedeVerPantalla(sesion, "compras-recepcion"))) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const idLocal = await localDeSesion(supabase, sesion.idUsuario);
  if (!idLocal) return <Aviso>Tu usuario no tiene un local asignado: avisale a administración.</Aviso>;
  // Antes de empezar: que no carguen y firmen todo para enterarse al final de que falta la tabla.
  const { error } = await supabase.from("cambios_marca").select("id_cambio").limit(1);
  const marcas = error ? null : await productosParaCambiar(supabase, idLocal);
  if (!marcas) return <Aviso>{FALTA_SQL_CAMBIOS}</Aviso>;
  return <CambioMarcaApp marcas={marcas} />;
}
