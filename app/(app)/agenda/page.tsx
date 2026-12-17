import { Suspense } from "react";
import Link from "next/link";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import AgendaApp from "@/components/AgendaApp";
import { cargarAgenda } from "@/lib/agenda";
import { fechaHoraArgentina } from "@/lib/horarios";
import { listarCategorias, listarSubcategorias } from "@/app/(app)/gastos/actions";
import { calcularTablero } from "@/app/(app)/resultado-mes/actions";

export const dynamic = "force-dynamic";

// Pagos y cobros (Gonzalo, 17/12): el mes en un calendario —echeq, gastos fijos,
// canon de las marcas, cobros— con el resultado del mes al costado y la carga
// rápida de gastos. El resultado es el mismo cálculo del Estado de Resultados.

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ mes?: string; nuevo?: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "agenda")) return <PantallaBloqueada />;
  const sp = await searchParams;
  const hoy = fechaHoraArgentina().fecha;
  const mes = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : hoy.slice(0, 7);
  const [a, m] = mes.split("-").map(Number);
  const desde = `${mes}-01`;
  const hasta = `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;

  const supabase = getSupabaseServerClient();
  const [agenda, categorias, subcategorias] = await Promise.all([
    cargarAgenda(supabase, desde, hasta, hoy),
    listarCategorias().catch(() => []),
    listarSubcategorias().catch(() => []),
  ]);

  return (
    <AgendaApp
      mes={mes}
      hoy={hoy}
      items={agenda.items}
      atrasados={agenda.atrasados}
      sinSql={agenda.sinSql}
      abrirGasto={sp.nuevo === "gasto"}
      categorias={(categorias as { id_categoria: string; nombre: string }[]).map((c) => ({ id: c.id_categoria, nombre: c.nombre }))}
      subcategorias={(subcategorias as { id_subcategoria: string; id_categoria: string; nombre: string }[]).map((s) => ({ id: s.id_subcategoria, idCategoria: s.id_categoria, nombre: s.nombre }))}
      resultado={
        <Suspense fallback={<div className="bg-white border border-neutral-200 rounded-xl animate-pulse h-80" aria-label="Calculando el resultado del mes" />}>
          <ResultadoDelMes periodo={mes} />
        </Suspense>
      }
    />
  );
}

const pesos = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(Math.round(v)).toLocaleString("es-AR")}`;

async function ResultadoDelMes({ periodo }: { periodo: string }) {
  let t: Awaited<ReturnType<typeof calcularTablero>> | null = null;
  try {
    t = await calcularTablero(periodo);
  } catch {
    t = null;
  }
  if (!t) {
    return <p className="text-sm text-red-600 bg-white border border-red-200 rounded-xl p-4">No se pudo calcular el resultado del mes. Probá de nuevo en un rato.</p>;
  }
  const costo = t.cmv + t.merma;
  const impuestosYBancos = t.totalRetenciones + t.totalGastosBancarios;
  const fila = (texto: string, v: number, chico = false) => (
    <div key={texto} className={`flex justify-between gap-3 ${chico ? "text-xs text-neutral-500 pl-3" : "text-sm"}`}>
      <span>{texto}</span>
      <span className="tabular-nums font-semibold">{pesos(v)}</span>
    </div>
  );
  return (
    <section className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2" aria-labelledby="resultado-mes-titulo">
      <h2 id="resultado-mes-titulo" className="text-base font-bold text-neutral-900">
        Resultado del mes {t.estado === "CERRADO" ? "(cerrado)" : "hasta hoy"}
      </h2>
      <p className="text-xs text-neutral-500">Sin IVA. Se arma solo con las ventas y lo que cargás.</p>
      <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700 pt-1">Ingresos</p>
      {t.ventasBrutas.filter((v) => v.monto).map((v) => fila(v.nombre, v.monto, true))}
      {fila("Total sin IVA", t.ventasNetas)}
      <p className="text-[11px] font-bold uppercase tracking-wider text-orange-700 pt-1">Lo que cuesta</p>
      {fila("Mercadería vendida y merma", -costo)}
      {fila("Gastos fijos", -t.totalGastosFijos)}
      {fila("Gastos variables", -t.totalGastosVariables)}
      {fila("Impuestos al cheque y comisiones", -impuestosYBancos)}
      <div className="flex justify-between gap-3 border-t-2 border-neutral-900 pt-2 mt-1">
        <b className="text-sm">Resultado</b>
        <b className={`tabular-nums ${t.resultadoOperativo < 0 ? "text-red-700" : "text-emerald-800"}`}>{pesos(t.resultadoOperativo)}</b>
      </div>
      {fila("Después de IIBB y Ganancias (estimado)", t.gananciaNetaReal ?? t.gananciaNetaSupuesto, true)}
      <Link href="/resultado-mes" className="block text-sm font-semibold text-accent pt-1">
        Ver el Estado de Resultados completo →
      </Link>
    </section>
  );
}
