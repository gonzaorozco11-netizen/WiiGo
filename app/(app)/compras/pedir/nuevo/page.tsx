import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import PedidoNuevoApp from "@/components/PedidoNuevoApp";
import { localDeSesion } from "@/lib/fraccionado";
import { proveedorDelPedido } from "@/lib/pedidoProveedor";

export const dynamic = "force-dynamic";

// Pedido nuevo en blanco al proveedor (Gonzalo, 2/12): sin lo sugerido, elegido a mano.
// Mismos permisos que el pedido sugerido (/compras/pedir).
export default async function PedidoNuevoPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "compras-pedir") || puedeVerPantalla(sesion, "compras"))) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();
  const idLocal = await localDeSesion(supabase, sesion.idUsuario);
  if (!idLocal) {
    return <p className="max-w-md mx-auto text-center py-12 text-neutral-700">Tu usuario no tiene un local asignado. Pedile a Gonzalo que lo vincule en Organización.</p>;
  }
  const proveedor = await proveedorDelPedido(supabase);
  if (!proveedor) {
    return <p className="max-w-md mx-auto text-center py-12 text-neutral-700">No hay ningún proveedor que liquide por lo vendido (como Alifrut).</p>;
  }

  return <PedidoNuevoApp proveedor={{ id: proveedor.id, nombre: proveedor.nombre }} idLocal={idLocal} puedeCargar={puedeVerPantalla(sesion, "compras")} />;
}
