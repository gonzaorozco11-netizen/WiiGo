import { getSupabaseServerClient, type Cliente } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import ClientesApp from "@/components/ClientesApp";

export const dynamic = "force-dynamic";

export default async function ClientesPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "clientes")) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();

  const { data, error } = await supabase.from("clientes").select("*").order("nombre", { ascending: true });

  if (error) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-red-600 font-medium mb-2">No se pudieron cargar los clientes</p>
        <p className="text-sm text-neutral-500">{error.message}</p>
      </div>
    );
  }

  // Mejores clientes (16/12): todas las ventas pagadas, para el ranking y el «cómo viene».
  const ventas: { c: string; f: string; t: number }[] = [];
  let ventasConCliente = 0;
  let ventasTotal = 0;
  for (let desde = 0; ; desde += 1000) {
    const { data: v } = await supabase.from("ventas").select("id_cliente, fecha, total").eq("estado", "PAGADA").range(desde, desde + 999);
    for (const x of v ?? []) {
      ventasTotal++;
      if (x.id_cliente) {
        ventasConCliente++;
        ventas.push({ c: x.id_cliente as string, f: x.fecha as string, t: Number(x.total) || 0 });
      }
    }
    if (!v || v.length < 1000) break;
  }

  return (
    <ClientesApp
      initialClientes={(data ?? []) as Cliente[]}
      ventas={ventas}
      conCliente={ventasTotal ? Math.round((ventasConCliente / ventasTotal) * 100) : 0}    />
  );
}
