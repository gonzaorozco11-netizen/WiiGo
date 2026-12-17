import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import ControlFechasApp from "@/components/ControlFechasApp";
import { estadoVencimientos } from "@/lib/vencimientos";

// Controlar fechas (Gonzalo, 16/12): se vendió algo que tenía fechas distintas en la
// góndola; el operativo mira cuáles quedaron.
export const dynamic = "force-dynamic";

export default async function ControlFechasPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "sellos")) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const venc = (await estadoVencimientos(supabase)) ?? [];
  const lista = venc.filter((p) => p.control).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const { data: fotos } = lista.length
    ? await supabase.from("productos").select("id_producto, imagen").in("id_producto", lista.map((p) => p.id))
    : { data: [] };
  const foto = new Map((fotos ?? []).map((f) => [f.id_producto as string, (f.imagen as string | null) ?? null]));
  return (
    <ControlFechasApp
      productos={lista.map((p) => ({ id: p.id, nombre: p.nombre, marca: p.marca, imagen: foto.get(p.id) ?? null, hay: p.hay, cargados: p.cargados, sabores: p.sabores }))}
    />
  );
}
