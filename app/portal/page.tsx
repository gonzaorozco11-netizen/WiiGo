import { sesionDelPortal, sesionIncluye } from "@/lib/marcaSesion";
import {
  resumenPortal,
  ventasDeHoy,
  reposicionPortal,
  pagosPortal,
  liquidacionesPortal,
  analisisPortal,
  goldPortal,
  gananciaRealPortal,
  detalleMesPortal,
} from "@/app/portal/actions";
import PortalTablero from "@/components/PortalTablero";
import PortalOfertasMuestras from "@/components/PortalOfertasMuestras";
import PortalRetiros from "@/components/PortalRetiros";
import { leerRetiros } from "@/lib/retiros";
import { getSupabaseServerClient } from "@/lib/supabase";
import { porVencerDeMarca, productosDeMarca, ofertasVigentes } from "@/lib/ofertasMuestras";

export const dynamic = "force-dynamic";

export default async function PortalPage() {
  const sesion = await sesionDelPortal();
  // El análisis de productos es del plan Metal para arriba. No se calcula si
  // no corresponde: además de no mostrarlo, no se gasta la consulta.
  const conAnalisis = sesionIncluye(sesion, "METAL");
  const conGold = sesionIncluye(sesion, "GOLD");

  // Consultas independientes: van juntas para que la pantalla no se arme de
  // a una.
  const [resumen, ventasHoy, ordenes, pagos, liquidaciones, ganancia, detalle, analisis, gold] = await Promise.all([
    resumenPortal(),
    ventasDeHoy(),
    reposicionPortal(),
    pagosPortal(),
    liquidacionesPortal(),
    gananciaRealPortal(),
    conAnalisis ? detalleMesPortal() : Promise.resolve({ porProducto: [], porVenta: [], totalLineas: 0 }),
    conAnalisis ? analisisPortal() : Promise.resolve(null),
    // Se calcula desde Metal: la proyección del mes es de Silver. Lo que
    // queda adentro del mismo objeto —benchmark, por hora, por sucursal,
    // ideas— lo tapa el componente según el plan.
    conAnalisis ? goldPortal() : Promise.resolve(null),
  ]);

  if (!sesion || !resumen) {
    return <p className="vacio">No se pudo cargar tu tablero. Probá recargar la página.</p>;
  }

  // Ofertas y muestras con lo que está por vencer (19/12). Si algo falla, el tablero sale igual.
  const supabase = getSupabaseServerClient();
  const [porVencer, productos, ofertas, retiros] = await Promise.all([
    porVencerDeMarca(supabase, sesion.idMarca).catch(() => []),
    productosDeMarca(supabase, sesion.idMarca).catch(() => []),
    ofertasVigentes(supabase, sesion.idMarca).catch(() => []),
    // Retiros sin cobrar (31/12). Sin sql/retiros-sin-cobrar.sql da null y no se muestra.
    leerRetiros(supabase, { idMarca: sesion.idMarca, tope: 40 }).catch(() => null),
  ]);

  // Los costos y los productos viven en /portal/productos, no acá.
  //
  // Estuvieron arriba del tablero un tiempo, con la idea de que el muro de
  // "falta" empujara a cargarlos. Con una marca de 72 productos el efecto es
  // el contrario: entra a ver cómo vendió y lo primero que encuentra son 72
  // renglones vacíos. El tablero cuenta lo que pasó; la lista de productos es
  // otra tarea y ahora tiene su propia pantalla.
  return (
    <>
      <PortalTablero
        resumen={resumen}
        ventasHoy={ventasHoy}
        ordenes={ordenes}
        pagos={pagos}
        liquidaciones={liquidaciones}
        ganancia={ganancia}
        detalle={detalle}
        analisis={analisis}
        gold={gold}
        conGold={conGold}
        puedeVerMas={conAnalisis}
        plan={sesion.plan}
        ofertasMuestras={
          <>
            <PortalOfertasMuestras porVencer={porVencer} productos={productos} ofertas={ofertas} />
            {retiros && <PortalRetiros retiros={retiros} productos={productos} />}
          </>
        }
      />
    </>
  );
}
