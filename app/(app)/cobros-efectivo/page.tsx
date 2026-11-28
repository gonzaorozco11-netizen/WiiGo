import {
  getSupabaseServerClient,
  type Local,
  type Venta,
  type DetalleVenta,
  type Producto,
  type VarianteProducto,
  type Cliente,
} from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import CobrosEfectivoApp from "@/components/CobrosEfectivoApp";

export const dynamic = "force-dynamic";

/** La fecha de hace N días (ISO), para traer solo lo reciente. */
function haceDias(n: number) {
  return new Date(Date.now() - n * 86400000).toISOString();
}

export default async function CobrosEfectivoPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "cobros-efectivo")) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();

  // Rapidez (Gonzalo, 28/11: «el sistema anda muy lento»): antes traía TODOS los
  // renglones de todas las ventas de la historia, todos los productos y todos los
  // clientes, y la pantalla se recarga sola cada 10 s mientras hay un cobro
  // pendiente (~800 KB cada vez en la tablet). Ahora: los pendientes y lo de los
  // últimos 62 días (los filtros llegan hasta «Este mes» o un rango), y de cada
  // tabla solo lo de esas ventas.
  const desde = haceDias(62);
  const [localesRes, ventasRes] = await Promise.all([
    supabase.from("locales").select("*").eq("estado", "ACTIVO").order("nombre", { ascending: true }),
    supabase
      .from("ventas")
      .select("*")
      .eq("canal", "SELF_CHECKOUT")
      .eq("medio_pago", "EFECTIVO")
      .or(`estado.eq.PENDIENTE_PAGO,fecha.gte.${desde}`)
      .order("fecha", { ascending: false }),
  ]);
  const ventasLista = (ventasRes.data ?? []) as Venta[];
  const idsVenta = ventasLista.map((v) => v.id_venta);
  const idsCliente = [...new Set(ventasLista.map((v) => v.id_cliente).filter(Boolean))] as string[];
  const enTandas = async <T,>(ids: string[], pedir: (tanda: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
    const tandas: string[][] = [];
    for (let i = 0; i < ids.length; i += 300) tandas.push(ids.slice(i, i + 300));
    const r = await Promise.all(tandas.map((t) => pedir(t)));
    return { data: r.flatMap((x) => x.data ?? []), error: r.find((x) => x.error)?.error ?? null };
  };
  const [detalleRes, clientesRes] = await Promise.all([
    enTandas<DetalleVenta>(idsVenta, (t) => supabase.from("detalle_ventas").select("*").in("id_venta", t)),
    enTandas<Cliente>(idsCliente, (t) => supabase.from("clientes").select("*").in("id_cliente", t)),
  ]);
  const idsVariante = [...new Set(detalleRes.data.map((d) => d.id_variante).filter(Boolean))] as string[];
  const variantesRes = await enTandas<VarianteProducto>(idsVariante, (t) => supabase.from("variantes_producto").select("*").in("id_variante", t));
  const idsProducto = [...new Set(variantesRes.data.map((v) => v.id_producto).filter(Boolean))] as string[];
  const productosRes = await enTandas<Producto>(idsProducto, (t) => supabase.from("productos").select("*").in("id_producto", t));

  const error =
    localesRes.error || ventasRes.error || detalleRes.error || productosRes.error || variantesRes.error || clientesRes.error;

  if (error) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-red-600 font-medium mb-2">No se pudieron cargar los cobros</p>
        <p className="text-sm text-neutral-500">{error.message}</p>
      </div>
    );
  }

  if ((localesRes.data ?? []).length === 0) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-neutral-700 font-medium mb-2">Falta cargar locales</p>
        <p className="text-sm text-neutral-500">Necesitás al menos un local activo para ver los cobros del Self Checkout.</p>
      </div>
    );
  }

  return (
    <CobrosEfectivoApp
      locales={(localesRes.data ?? []) as Local[]}
      ventas={(ventasRes.data ?? []) as Venta[]}
      detalle={(detalleRes.data ?? []) as DetalleVenta[]}
      productos={(productosRes.data ?? []) as Producto[]}
      variantes={(variantesRes.data ?? []) as VarianteProducto[]}
      clientes={(clientesRes.data ?? []) as Cliente[]}
    />
  );
}
