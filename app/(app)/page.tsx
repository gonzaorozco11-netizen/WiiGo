import { Suspense } from "react";
import { redirect } from "next/navigation";
import { armarDueno, armarTablero, armarVentasHoyDueno } from "@/lib/tablero";
import type { KpiTablero } from "@/lib/tablero";
import TableroInicio from "@/components/TableroInicio";
import InicioDueno from "@/components/InicioDueno";
import VentasDeHoy from "@/components/VentasDeHoy";

export const dynamic = "force-dynamic";

// Pantalla de inicio: lo que cada uno tiene pendiente.
//
// Antes esto era un redirect — el Dueño caía en Marcas y un operativo con
// Ficha Asistencia caía ahí directo, para que nadie se olvidara de fichar.
// Ese motivo sigue valiendo, así que no se perdió: si todavía no marcó la
// entrada, "Fichá tu entrada" es la primera tarjeta y va en rojo. La
// diferencia es que ahora, además, ve el resto de su día.
//
// Rapidez (17/12, «necesito que sea ágil y rápido»): lo del Dueño se arma
// aparte y llega en streaming. Primero aparecen el saludo y los pendientes;
// después los números del mes; último, la tabla de ventas de hoy (la más lenta).
export default async function HomePage() {
  const tablero = await armarTablero({ sinDueno: true });
  // Sin sesión válida no hay tablero que armar: al login, como siempre.
  if (!tablero) redirect("/login");

  const turno = tablero.kpis.find((k) => k.etiqueta === "Turno de caja");
  return (
    <TableroInicio
      tablero={tablero}
      dueno={
        tablero.esAdmin ? (
          <Suspense fallback={<Cargando alto={520} />}>
            <DuenoInicio turno={turno} />
          </Suspense>
        ) : null
      }
    />
  );
}

async function DuenoInicio({ turno }: { turno: KpiTablero | undefined }) {
  const d = await armarDueno();
  if (!d.dueno) {
    return <p className="text-sm text-red-600 bg-white border border-red-200 rounded-xl p-4">No se pudieron calcular las ventas del inicio: {d.error}</p>;
  }
  return (
    <InicioDueno
      datos={d.dueno}
      turno={turno}
      equipo={d.equipo}
      ventasSlot={
        <Suspense fallback={<Cargando alto={220} />}>
          <VentasHoy />
        </Suspense>
      }
    />
  );
}

async function VentasHoy() {
  const v = await armarVentasHoyDueno();
  return v ? <VentasDeHoy datos={v} /> : null;
}

function Cargando({ alto }: { alto: number }) {
  return <div className="bg-white border border-neutral-200 rounded-xl animate-pulse" style={{ height: alto }} aria-label="Cargando" />;
}
