import Link from "next/link";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import DarDeBajaVencido from "@/components/DarDeBajaVencido";
import { estadoVencimientos, grupoDe, textoFecha, diasHasta, type GrupoVence, type VencProducto } from "@/lib/vencimientos";

// Por vencer (Gonzalo, 16/12): lo vencido y lo que vence en 1, 2 y 3 meses, para
// sacarlo de la góndola o hacer ofertas. Envasado: fechas de «Revisar productos»;
// fraccionado: las tandas de Fraccionar.
export const dynamic = "force-dynamic";

const GRUPOS: { clave: GrupoVence; titulo: string; borde: string; chip: string }[] = [
  { clave: "VENCIDO", titulo: "⛔ Ya vencido: sacalo de la góndola", borde: "border-red-600", chip: "bg-red-50 text-red-800" },
  { clave: "MES", titulo: "🔴 Vence este mes", borde: "border-red-400", chip: "bg-red-50 text-red-800" },
  { clave: "DOS", titulo: "🟠 Vence en 2 meses", borde: "border-amber-400", chip: "bg-amber-50 text-amber-800" },
  { clave: "TRES", titulo: "🟢 Vence en 3 meses", borde: "border-[#4c6b3c]", chip: "bg-[#eef0e8] text-[#2f4724]" },
];

export default async function VencimientosPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "vencimientos")) return <PantallaBloqueada />;
  const venc = await estadoVencimientos(getSupabaseServerClient());
  if (!venc)
    return (
      <p className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
        Falta preparar la base: correr <b>sql/sellos-productos.sql</b> en Supabase.
      </p>
    );

  const por = new Map<GrupoVence, VencProducto[]>();
  for (const p of venc) {
    const g = grupoDe(p);
    if (g) (por.get(g) ?? por.set(g, []).get(g)!).push(p);
  }
  for (const l of por.values()) l.sort((a, b) => a.lotes[0].vence.localeCompare(b.lotes[0].vence));

  const envasados = venc.filter((p) => !p.fraccionado && p.hay > 0);
  const sinRevisar = envasados.filter((p) => p.necesitaFechas).length;
  const sinFechaFracc = venc.filter((p) => p.fraccionado && p.sinFechaUnidades > 0).length;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 pb-10">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold">Por vencer</h1>
          <Link href="/vencimientos/cambio" className="rounded-xl bg-neutral-900 px-4 py-3 font-bold text-white">
            🔄 Vino una marca a cambiar
          </Link>
        </div>
        <div className="flex flex-wrap gap-2">
          {GRUPOS.map((g) => (
            <span key={g.clave} className={`rounded-full px-3 py-1 text-sm font-bold ${g.chip}`}>
              {g.titulo.split(":")[0].replace(/^\S+\s/, "")} · {por.get(g.clave)?.length ?? 0}
            </span>
          ))}
        </div>
        <p className="text-sm text-neutral-600">
          Si hay varias fechas, se cuenta la que vence primero. Lo de las marcas conviene avisarles: la mercadería es de ellas.
          {sinRevisar > 0 && <> Todavía faltan fechas de <b>{sinRevisar}</b> envasados (los van cargando los chicos, 15 por turno).</>}
          {sinFechaFracc > 0 && <> {sinFechaFracc} fraccionados tienen bolsitas de antes del 18/11, sin fecha.</>}
        </p>
      </header>

      {GRUPOS.map((g) => {
        const lista = por.get(g.clave) ?? [];
        if (!lista.length) return null;
        return (
          <section key={g.clave} className={`flex flex-col gap-2 rounded-2xl border-l-[6px] bg-white p-4 ${g.borde}`}>
            <h2 className="font-bold">{g.titulo}</h2>
            {lista.map((p) => {
              const l = p.lotes[0];
              const deEsa = p.lotes.filter((x) => x.vence === l.vence).reduce((a, x) => a + x.cantidad, 0);
              // Con sabores (18/12): cuáles vencen en esa fecha.
              const saboresEsa = [...new Set(p.lotes.filter((x) => x.vence === l.vence && x.sabor).map((x) => x.sabor))].join(", ");
              const d = diasHasta(l.vence);
              const propio = /wiigo/i.test(p.marca);
              return (
                <div key={p.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-t border-neutral-100 pt-2 text-[15px] tabular-nums sm:grid-cols-[1fr_auto_auto_auto]">
                  <span>
                    {p.nombre}
                    {saboresEsa && <b className="block text-sm">{saboresEsa}</b>}
                    <small className="block text-xs text-neutral-500">
                      {p.marca}
                      {p.fraccionado ? " · fraccionado" : ""}
                      {p.lotes.length > 1 ? ` · ${p.lotes.length} fechas, hay ${p.hay}` : ""}
                    </small>
                  </span>
                  <span className="text-right">
                    {textoFecha(l)}
                    <small className="block text-xs text-neutral-500">{d < 0 ? `hace ${-d} días` : d === 0 ? "hoy" : `en ${d} días`}</small>
                  </span>
                  <span>{deEsa} u.</span>
                  {g.clave === "VENCIDO" ? (
                    <DarDeBajaVencido
                      idProducto={p.id}
                      unidades={p.lotes.filter((x) => diasHasta(x.vence) < 0).reduce((a, x) => a + x.cantidad, 0)}
                      deMarca={!propio}
                    />
                  ) : g.clave !== "TRES" && puedeVerPantalla(sesion, propio ? "precios" : "marcas") ? (
                    <Link href={propio ? "/precios" : p.idMarca ? `/marcas/${p.idMarca}` : "/marcas"} className="rounded-lg border border-neutral-900 px-2.5 py-1.5 text-center text-xs font-bold">
                      {propio ? "Ponerle oferta" : "Ver la marca"}
                    </Link>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      {![...por.values()].some((l) => l.length) && <p className="rounded-2xl bg-[#eef0e8] p-6 text-center font-bold text-[#2f4724]">Nada vence en los próximos 3 meses.</p>}
    </div>
  );
}
