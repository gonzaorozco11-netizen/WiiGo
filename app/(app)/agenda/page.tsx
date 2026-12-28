import { Suspense } from "react";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import AgendaApp from "@/components/AgendaApp";
import CuentasMesApp from "@/components/CuentasMesApp";
import { cargarAgenda, pagosMasAdelante } from "@/lib/agenda";
import { calcularCuentasMes } from "@/lib/cuentasMes";
import { fechaHoraArgentina } from "@/lib/horarios";
import { listarCategorias, listarSubcategorias } from "@/app/(app)/gastos/actions";

export const dynamic = "force-dynamic";

// Cuentas del mes (Gonzalo, 23/12), en el lugar de «Pagos y cobros» (17/12): cómo cierra
// el mes y cómo va hoy, con todo en el mes al que corresponde, y anotar gastos e ingresos.
// Los echeq y pagos de mercadería con fecha siguen abajo, como antes (AgendaApp incrustado).

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ mes?: string; nuevo?: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "agenda")) return <PantallaBloqueada />;
  const sp = await searchParams;
  const hoy = fechaHoraArgentina().fecha;
  const mes = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : hoy.slice(0, 7);

  // Las ventas del mes se recorren enteras (dietética y comisiones): mientras, se ve el esqueleto.
  return (
    <Suspense key={mes} fallback={<Esqueleto />}>
      <Cuentas mes={mes} hoy={hoy} abrirGasto={sp.nuevo === "gasto"} />
    </Suspense>
  );
}

function Esqueleto() {
  return (
    <div className="max-w-6xl mx-auto space-y-4" aria-label="Calculando las cuentas del mes">
      <div className="h-10 w-64 rounded-lg bg-neutral-200 animate-pulse" />
      <div className="h-64 rounded-2xl bg-white border border-neutral-200 animate-pulse" />
      <div className="h-80 rounded-2xl bg-white border border-neutral-200 animate-pulse" />
    </div>
  );
}

async function Cuentas({ mes, hoy, abrirGasto }: { mes: string; hoy: string; abrirGasto: boolean }) {
  const [a, m] = mes.split("-").map(Number);
  const desde = `${mes}-01`;
  const hasta = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
  const supabase = getSupabaseServerClient();
  const [cuentas, agenda, categorias, subcategorias, masAdelante] = await Promise.all([
    calcularCuentasMes(supabase, mes, hoy).catch((e) => {
      console.error("[cuentas-mes]", e);
      return null;
    }),
    cargarAgenda(supabase, desde, hasta, hoy),
    listarCategorias().catch(() => []),
    listarSubcategorias().catch(() => []),
    pagosMasAdelante(supabase, hasta).catch(() => []),
  ]);
  const cats = (categorias as { id_categoria: string; nombre: string }[]).map((c) => ({ id: c.id_categoria, nombre: c.nombre }));
  const subs = (subcategorias as { id_subcategoria: string; id_categoria: string; nombre: string }[]).map((s) => ({ id: s.id_subcategoria, idCategoria: s.id_categoria, nombre: s.nombre }));

  // Si las cuentas no se pudieron calcular, la pantalla de antes, entera: nada se rompe.
  if (!cuentas) {
    return (
      <>
        <p className="max-w-6xl mx-auto text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 mb-3">No se pudieron calcular las cuentas del mes. Mientras, está la lista de pagos y cobros de siempre.</p>
        <AgendaApp mes={mes} hoy={hoy} items={agenda.items} atrasados={agenda.atrasados} sinSql={agenda.sinSql} abrirGasto={abrirGasto} categorias={cats} subcategorias={subs} />
      </>
    );
  }
  // Abajo, el calendario de los echeq y pagos con fecha (todos los cargados a mano,
  // también los de un gasto del local, que además cuentan arriba en Gastos).
  const soloEcheq = (i: (typeof agenda.items)[number]) => i.origen === "AGENDA" && i.tipo === "PAGO";

  return (
    <CuentasMesApp
      cuentas={cuentas}
      abrirGasto={abrirGasto}
      echeq={
        <AgendaApp
          incrustado
          mes={mes}
          hoy={hoy}
          items={agenda.items.filter(soloEcheq)}
          atrasados={agenda.atrasados.filter(soloEcheq)}
          masAdelante={masAdelante}
          sinSql={agenda.sinSql}
          abrirGasto={false}
          categorias={cats}
          subcategorias={subs}
        />
      }
    />
  );
}
