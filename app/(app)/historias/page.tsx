import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { getSupabaseServerClient } from "@/lib/supabase";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import HistoriasApp from "@/components/HistoriasApp";
import HistoriaOferta from "@/components/HistoriaOferta";
import { compartidasRecientes, historiasRecientes } from "@/lib/historias";
import { ofertasVigentes } from "@/lib/ofertasMuestras";
import { novedadesParaInstagram } from "@/lib/novedadesInstagram";

export const dynamic = "force-dynamic";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

// Historias de Instagram de los clientes (Gonzalo, 28/11): cuando llega la
// mención a @wiigo.arg, acá se acreditan los 200 puntos.
// 19/12: arriba, las ofertas vigentes de todas las marcas con su historia para subir
// (solo quien aprueba ofertas; los chicos ven lo de siempre).
export default async function HistoriasPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "historias")) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const verOfertas = puedeVerPantalla(sesion, "aprobaciones");
  const [datos, compartidas, ofertas, novedades] = await Promise.all([
    historiasRecientes(supabase),
    compartidasRecientes(supabase),
    verOfertas ? ofertasVigentes(supabase, null).catch(() => []) : Promise.resolve([]),
    verOfertas ? novedadesParaInstagram(supabase).catch(() => ({ nuevos: [], volvieron: [] })) : Promise.resolve({ nuevos: [], volvieron: [] }),
  ]);
  const fecha = (iso: string) => {
    const [, m, d] = iso.slice(0, 10).split("-");
    return `${Number(d)}/${Number(m)}`;
  };
  const listaNovedades = [
    ...novedades.nuevos.map((p) => ({ ...p, tipo: "nuevo" as const })),
    ...novedades.volvieron.map((p) => ({ ...p, tipo: "volvio" as const })),
  ];
  return (
    <>
      {/* 19/12: lo que entró nuevo o volvió a la góndola, para que los clientes se enteren por Instagram. */}
      {listaNovedades.length > 0 && (
        <section className="mx-auto mb-6 flex max-w-3xl flex-col gap-2 rounded-2xl bg-white p-4">
          <h2 className="text-lg font-bold">📸 Nuevos y que volvieron, para subir a Instagram</h2>
          <p className="text-sm text-neutral-600">Lo que entró por primera vez (últimas 2 semanas) y lo que volvió a la góndola después de agotarse (última semana). Cada vez que tocás sale otro diseño.</p>
          {listaNovedades.map((p) => (
            <div key={`${p.tipo}-${p.idProducto}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2">
              <span className="min-w-0 flex-1">
                <b className="block">{p.nombre}</b>
                <span className="text-sm text-neutral-600">
                  <span className={`mr-1 rounded-full px-2 py-0.5 text-xs font-bold ${p.tipo === "nuevo" ? "bg-[#2b2b29] text-white" : "bg-[#b9bea6] text-[#2b2b29]"}`}>{p.tipo === "nuevo" ? "NUEVO" : "VOLVIÓ"}</span>
                  {p.marca} · {pesos(p.precio)} · {p.tipo === "nuevo" ? "alta" : "entró"} el {fecha(p.cuando)}
                </span>
              </span>
              <HistoriaOferta oferta={p} tipo={p.tipo} />
            </div>
          ))}
        </section>
      )}
      {ofertas.length > 0 && (
        <section className="mx-auto mb-6 flex max-w-3xl flex-col gap-2 rounded-2xl bg-white p-4">
          <h2 className="text-lg font-bold">📸 Ofertas para subir a Instagram</h2>
          <p className="text-sm text-neutral-600">Cada oferta vigente con su historia lista. Las marcas tienen el mismo botón en su portal.</p>
          {ofertas.map((o) => (
            <div key={o.idProducto} className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2">
              <span className="min-w-0 flex-1">
                <b className="block">{o.nombre}</b>
                <span className="text-sm text-neutral-600">
                  {o.marca} · −{o.porcentaje} % · <s>{pesos(o.lista)}</s> {pesos(o.oferta)}
                </span>
              </span>
              <HistoriaOferta oferta={o} />
            </div>
          ))}
        </section>
      )}
      <HistoriasApp {...datos} compartidas={compartidas} />
    </>
  );
}
