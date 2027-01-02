import { redirect } from "next/navigation";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import CorregirFechaForm from "@/components/CorregirFechaForm";
import EtiquetasCorregidas from "@/components/EtiquetasCorregidas";
import { estadoVencimientos } from "@/lib/vencimientos";
import { correccionesAbiertas } from "@/lib/correccionesVencimiento";

// «La fecha está mal cargada» (Gonzalo, 2/1/2027).
//   ?p=<producto>&f=<fecha>  → el formulario: qué dice la bolsa grande y la foto.
//   ?id=<corrección>         → ya aprobada: imprimir las etiquetas nuevas.
export const dynamic = "force-dynamic";

export default async function CorregirFechaPage({ searchParams }: { searchParams: Promise<{ p?: string; f?: string; id?: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "vencimientos")) return <PantallaBloqueada />;
  const { p: idProducto, f: fecha, id } = await searchParams;
  const supabase = getSupabaseServerClient();
  const abiertas = await correccionesAbiertas(supabase);
  if (!abiertas)
    return (
      <p className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
        Falta preparar la base: correr <b>sql/correcciones-vencimiento.sql</b> en Supabase.
      </p>
    );

  if (id) {
    const c = abiertas.find((x) => x.id === id && x.estado === "APROBADA");
    if (!c) redirect("/vencimientos");
    return <EtiquetasCorregidas c={c} />;
  }

  const p = (await estadoVencimientos(supabase))?.find((x) => x.id === idProducto);
  const lotes = p?.fraccionado ? p.lotes.filter((l) => l.vence === fecha) : [];
  if (!p || !lotes.length || abiertas.some((x) => x.idProducto === p.id && x.decia === fecha && x.estado === "PENDIENTE")) redirect("/vencimientos");
  return (
    <CorregirFechaForm
      idProducto={p.id}
      nombre={p.nombre}
      decia={lotes[0].vence}
      lotes={[...new Set(lotes.map((l) => l.lote).filter(Boolean))].join(", ")}
      bolsitas={lotes.reduce((a, l) => a + l.cantidad, 0)}
    />
  );
}
