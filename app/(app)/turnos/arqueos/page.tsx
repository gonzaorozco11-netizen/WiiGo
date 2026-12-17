import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPermisos, tienePermiso, PERMISOS } from "@/lib/permisos";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import ArqueosApp, { type ArqueoFila } from "@/components/ArqueosApp";

export const dynamic = "force-dynamic";

// Arqueos (Gonzalo, 17/12): todas las cajas cerradas de un vistazo, cuáles
// cuadraron, y controlarlas una por una. Solo administración.
export default async function ArqueosPage() {
  const permisos = await obtenerSesionConPermisos();
  if (!tienePermiso(permisos, PERMISOS.VER_CAJA_ADMIN)) return <PantallaBloqueada />;

  const supabase = getSupabaseServerClient();
  const desde = new Date(Date.now() - 400 * 86400000).toISOString();
  const { data, error } = await supabase
    .from("turnos")
    .select(
      "id_turno, usuario_apertura, usuario_cierre, fecha_apertura, fecha_cierre, monto_inicial_efectivo, efectivo_esperado, efectivo_contado, total_mercado_pago, cantidad_ventas, observaciones, conteo_billetes, cambio_dejado, recaudacion, foto_arqueo, recuento, recuento_por, recuento_en"
    )
    .eq("estado", "CERRADO")
    .gte("fecha_apertura", desde)
    .order("fecha_apertura", { ascending: false });

  if (error) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-red-600 font-medium mb-2">No se pudieron cargar los arqueos</p>
        <p className="text-sm text-neutral-500">{error.message}</p>
      </div>
    );
  }

  const filas: ArqueoFila[] = (data ?? []).map((t) => ({
    id: t.id_turno as string,
    quien: ((t.usuario_apertura ?? t.usuario_cierre) as string | null) ?? "—",
    abrio: t.fecha_apertura as string,
    cerro: (t.fecha_cierre as string | null) ?? null,
    inicial: Number(t.monto_inicial_efectivo ?? 0),
    esperado: Number(t.efectivo_esperado ?? 0),
    contado: Number(t.efectivo_contado ?? 0),
    mp: Number(t.total_mercado_pago ?? 0),
    ventas: Number(t.cantidad_ventas ?? 0),
    obs: (t.observaciones as string | null) ?? null,
    billetes: (t.conteo_billetes as Record<string, number> | null) ?? null,
    cambio: t.cambio_dejado == null ? null : Number(t.cambio_dejado),
    recaudacion: t.recaudacion == null ? null : Number(t.recaudacion),
    foto: (t.foto_arqueo as string | null) ?? null,
    recuento: t.recuento == null ? null : Number(t.recuento),
    recuentoPor: (t.recuento_por as string | null) ?? null,
    recuentoEn: (t.recuento_en as string | null) ?? null,
  }));

  return <ArqueosApp filas={filas} />;
}
