import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { localDeSesion } from "@/lib/fraccionado";
import { productosDeMarca } from "@/lib/ofertasMuestras";
import { fechaHoraArgentina } from "@/lib/horarios";
import { FALTA_SQL_RETIROS, conFotos, leerRetiros, paraLaTablet } from "@/lib/retiros";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import RetirosApp from "@/components/RetirosApp";

// Retiros sin cobrar (Gonzalo, 31/12). El equipo ve lo que hay que apartar, entregar o
// devolver; Gonzalo, además, todo el registro y habilitar lo de WiiGo. Ver lib/retiros.ts.
export const dynamic = "force-dynamic";

function Aviso({ children }: { children: React.ReactNode }) {
  return <p className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">{children}</p>;
}

export default async function RetirosPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "retiros") || puedeVerPantalla(sesion, "pos") || puedeVerPantalla(sesion, "compras-recepcion"))) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const idLocal = await localDeSesion(supabase, sesion.idUsuario);
  if (!idLocal) return <Aviso>Tu usuario no tiene un local asignado: avisale a administración.</Aviso>;
  const abiertos = await leerRetiros(supabase, { idLocal, abiertos: true, tope: 100 });
  if (!abiertos) return <Aviso>{FALTA_SQL_RETIROS}</Aviso>;
  const pendientes = await conFotos(supabase, paraLaTablet(abiertos));

  if (sesion.rol !== "admin") return <RetirosApp pendientes={pendientes} duenio={null} />;

  const mes = fechaHoraArgentina().fecha.slice(0, 7);
  const [registro, { data: marcas }, { data: costos }] = await Promise.all([
    leerRetiros(supabase, { tope: 150 }),
    supabase.from("marcas").select("id_marca, nombre").eq("tipo_comercializacion", "PROPIA").eq("estado", "ACTIVA").order("nombre"),
    supabase.from("retiros_sin_cobrar").select("costo").eq("estado", "ENTREGADO").gte("cerrado_en", `${mes}-01T00:00:00-03:00`),
  ]);
  const propias = (
    await Promise.all((marcas ?? []).map(async (m) => ({ idMarca: m.id_marca as string, nombre: m.nombre as string, productos: await productosDeMarca(supabase, m.id_marca as string) })))
  ).filter((m) => m.productos.some((p) => p.variantes.some((v) => v.stock > 0)));
  return (
    <RetirosApp
      pendientes={pendientes}
      duenio={{ registro: registro ?? [], propias, costoMes: (costos ?? []).reduce((a, c) => a + Number(c.costo ?? 0), 0) }}
    />
  );
}
