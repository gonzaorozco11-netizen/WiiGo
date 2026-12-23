import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { getSupabaseServerClient } from "@/lib/supabase";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import HistoriasApp from "@/components/HistoriasApp";
import HistoriaOferta from "@/components/HistoriaOferta";
import { compartidasRecientes, historiasRecientes } from "@/lib/historias";
import { ofertasVigentes } from "@/lib/ofertasMuestras";
import { novedadesParaInstagram } from "@/lib/novedadesInstagram";
import NovedadesInstagram from "@/components/NovedadesInstagram";

export const dynamic = "force-dynamic";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

type Frenado = { nombre: string; bolsitas: number; usuario: string | null };

/**
 * Fraccionados empezados y sin sumar al stock (Gonzalo, 23/12): esas bolsitas no están a
 * la venta y por eso no aparecen como «Nuevo» o «Volvió». Una fila en
 * fraccionados_en_curso se borra recién al sumarlas, así que todas las que hay están frenadas.
 */
async function fraccionadosFrenados(supabase: ReturnType<typeof getSupabaseServerClient>): Promise<Frenado[]> {
  const { data, error } = await supabase.from("fraccionados_en_curso").select("id_variante_bolsa, bolsitas, usuario").limit(50);
  if (error || !data?.length) return [];
  const filas = data as { id_variante_bolsa: string | null; bolsitas: number | null; usuario: string | null }[];
  const ids = [...new Set(filas.map((f) => f.id_variante_bolsa).filter((x): x is string => Boolean(x)))];
  const { data: vars } = ids.length
    ? await supabase.from("variantes_producto").select("id_variante, productos(nombre)").in("id_variante", ids)
    : { data: [] };
  const nombre = new Map(
    ((vars ?? []) as unknown as { id_variante: string; productos: { nombre: string } | null }[]).map((v) => [v.id_variante, v.productos?.nombre ?? "Producto"]),
  );
  return filas.map((f) => ({ nombre: nombre.get(f.id_variante_bolsa ?? "") ?? "Producto", bolsitas: Number(f.bolsitas ?? 0), usuario: f.usuario }));
}

// Historias de Instagram de los clientes (Gonzalo, 28/11): cuando llega la
// mención a @wiigo.arg, acá se acreditan los 200 puntos.
// 19/12: arriba, las ofertas vigentes de todas las marcas con su historia para subir
// (solo quien aprueba ofertas; los chicos ven lo de siempre).
export default async function HistoriasPage() {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "historias")) return <PantallaBloqueada />;
  const supabase = getSupabaseServerClient();
  const verOfertas = puedeVerPantalla(sesion, "aprobaciones");
  const [datos, compartidas, ofertas, novedades, frenados] = await Promise.all([
    historiasRecientes(supabase),
    compartidasRecientes(supabase),
    verOfertas ? ofertasVigentes(supabase, null).catch(() => []) : Promise.resolve([]),
    verOfertas ? novedadesParaInstagram(supabase).catch(() => ({ nuevos: [], volvieron: [] })) : Promise.resolve({ nuevos: [], volvieron: [] }),
    verOfertas ? fraccionadosFrenados(supabase).catch(() => []) : Promise.resolve([] as Frenado[]),
  ]);
  const listaNovedades = [
    ...novedades.nuevos.map((p) => ({ ...p, tipo: "nuevo" as const })),
    ...novedades.volvieron.map((p) => ({ ...p, tipo: "volvio" as const })),
  ];
  return (
    <>
      {frenados.length > 0 && (
        <section className="mx-auto mb-4 flex max-w-3xl flex-col gap-1 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <h2 className="font-bold text-amber-900">⚠️ Fraccionado sin terminar: todavía no aparece acá</h2>
          <p className="text-sm text-amber-900">
            Estas bolsitas no están a la venta hasta que en <b>Fraccionar</b> tilden «Pegué las etiquetas» y toquen <b>Sumar al stock</b>.
          </p>
          <ul className="mt-1 text-sm text-amber-950">
            {frenados.map((f, i) => (
              <li key={i}>
                • <b>{f.nombre}</b> · {f.bolsitas} bolsitas{f.usuario ? ` · lo empezó ${f.usuario}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* 19/12: lo que entró nuevo o volvió a la góndola, para que los clientes se enteren por Instagram. */}
      {listaNovedades.length > 0 && <NovedadesInstagram items={listaNovedades} />}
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
