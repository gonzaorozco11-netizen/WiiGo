import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import { rendicionAlCorte } from "@/app/(app)/liquidaciones/actions";
import ComprobanteLiquidacion from "@/components/ComprobanteLiquidacion";
import type { Liquidacion } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// La liquidación del mes, sin cerrar, para mandársela a la marca en PDF antes de
// pagarle (Gonzalo, 3/12). Misma cuenta que la pantalla Liquidaciones (rendicionAlCorte).
export default async function LiquidacionPreviaPage({ searchParams }: { searchParams: Promise<{ marca?: string; corte?: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "liquidaciones")) return <PantallaBloqueada />;

  const { marca: idMarca, corte } = await searchParams;
  if (!idMarca || !corte || !/^\d{4}-\d{2}-\d{2}$/.test(corte)) {
    return <p className="max-w-md mx-auto text-center py-12 text-neutral-700">Falta elegir la marca y el mes en Liquidaciones.</p>;
  }

  const { lineas, resumen, marca } = await rendicionAlCorte(idMarca, corte);
  if (lineas.length === 0) {
    return <p className="max-w-md mx-auto text-center py-12 text-neutral-700">No hay nada cobrado para liquidarle a {marca} en ese mes.</p>;
  }

  const supabase = getSupabaseServerClient();
  const { data: marcaCompleta } = await supabase.from("marcas").select("nombre, cuit, contacto, email, telefono").eq("id_marca", idMarca).maybeSingle();

  // El día de Argentina de la primera venta (una de las 21 h ya es el día siguiente en UTC).
  const primera = lineas.reduce((min, l) => (l.fecha < min ? l.fecha : min), lineas[0].fecha);
  const desde = new Date(new Date(primera).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const ahora = new Date().toISOString();
  // Solo lo que el comprobante muestra: período y fecha en que se armó.
  const liquidacion = {
    id_liquidacion: "previa",
    id_marca: idMarca,
    fecha_desde: desde,
    fecha_hasta: corte,
    fecha_generacion: ahora,
    observaciones: null,
  } as unknown as Liquidacion;

  return (
    <ComprobanteLiquidacion
      previa
      liquidacion={liquidacion}
      marca={marcaCompleta ?? { nombre: marca, cuit: null, contacto: null, email: null, telefono: null }}
      lineas={lineas}
      resumen={resumen}
    />
  );
}
