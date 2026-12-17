import { Suspense } from "react";
import { redirect } from "next/navigation";
import { armarDueno, armarTablero, armarVentasHoyDueno } from "@/lib/tablero";
import type { ItemTablero, KpiTablero } from "@/lib/tablero";
import { armarDatosAtajos, type DatoAtajo } from "@/lib/atajosDatos";
import { fechaHoraArgentina } from "@/lib/horarios";
import AtajosInicio from "@/components/AtajosInicio";
import { obtenerSesionConPantallas } from "@/lib/roles";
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
//
// 18/12 («se demora tanto en abrir»): las tres partes arrancan A LA VEZ. Antes iban
// en fila (pendientes → números del mes → ventas de hoy), porque cada Suspense
// recién empezaba cuando terminaba el anterior.
export default async function HomePage() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion) redirect("/login");
  const esAdmin = sesion.rol === "admin";
  // Promesas lanzadas ya; cada parte las espera cuando le toca mostrarse.
  const pDueno = esAdmin ? armarDueno() : null;
  const pVentas = esAdmin ? armarVentasHoyDueno() : null;
  // Mis atajos (17/12): también arrancan ya, en paralelo con lo demás.
  const pAtajos = esAdmin ? armarDatosAtajos(sesion.idUsuario) : null;

  const tablero = await armarTablero({ sinDueno: true });
  // Sin sesión válida no hay tablero que armar: al login, como siempre.
  if (!tablero) redirect("/login");

  const turno = tablero.kpis.find((k) => k.etiqueta === "Turno de caja");
  return (
    <TableroInicio
      tablero={tablero}
      atajos={
        pAtajos ? (
          <Suspense fallback={<Cargando alto={230} />}>
            <Atajos pAtajos={pAtajos} items={[...tablero.urgentes, ...tablero.seguimiento]} />
          </Suspense>
        ) : null
      }
      dueno={
        pDueno && pVentas ? (
          <Suspense fallback={<Cargando alto={520} />}>
            <DuenoInicio turno={turno} pDueno={pDueno} pVentas={pVentas} />
          </Suspense>
        ) : null
      }
    />
  );
}

async function DuenoInicio({
  turno,
  pDueno,
  pVentas,
}: {
  turno: KpiTablero | undefined;
  pDueno: ReturnType<typeof armarDueno>;
  pVentas: ReturnType<typeof armarVentasHoyDueno>;
}) {
  const d = await pDueno;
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
          <VentasHoy pVentas={pVentas} />
        </Suspense>
      }
    />
  );
}

// Los atajos toman el dato del momento de lo que ya calculó el tablero (arqueos,
// pedido a Alifrut, recepción…) y el resto de armarDatosAtajos.
const DEL_TABLERO: Record<string, string> = {
  arqueos: "/turnos/arqueos",
  pedir: "/compras/pedir",
  recepcion: "/compras/recepcion",
  ventas: "/ventas",
};

async function Atajos({ pAtajos, items }: { pAtajos: ReturnType<typeof armarDatosAtajos>; items: ItemTablero[] }) {
  const a = await pAtajos;
  const datos: Record<string, DatoAtajo> = { ...a.datos };
  for (const [clave, href] of Object.entries(DEL_TABLERO)) {
    const it = items.find((i) => i.href.split(/[?#]/)[0] === href);
    if (!it) continue;
    const n = parseInt(it.valor.replace(/\D/g, ""), 10);
    datos[clave] = { badge: Number.isFinite(n) && n > 0 ? n : null, detalle: it.detalle || it.titulo, urgente: it.color === "rojo" };
  }
  return <AtajosInicio claves={a.claves} datos={datos} proximos={a.proximos} hoy={fechaHoraArgentina().fecha} />;
}

async function VentasHoy({ pVentas }: { pVentas: ReturnType<typeof armarVentasHoyDueno> }) {
  const v = await pVentas;
  return v ? <VentasDeHoy datos={v} /> : null;
}

function Cargando({ alto }: { alto: number }) {
  return <div className="bg-white border border-neutral-200 rounded-xl animate-pulse" style={{ height: alto }} aria-label="Cargando" />;
}
