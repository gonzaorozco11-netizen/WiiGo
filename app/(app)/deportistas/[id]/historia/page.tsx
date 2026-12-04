import { notFound } from "next/navigation";
import { Playfair_Display, Roboto_Condensed } from "next/font/google";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import HistoriaDeportista from "@/components/HistoriaDeportista";
import { traerDeportistas } from "@/lib/deportistas";

// La tarjeta del deportista para la destacada «Deportistas» de Instagram
// (Gonzalo, 2026-12-04). Las mismas letras que la de las nutricionistas:
// Roboto Condensed en todo y Playfair Display cursiva en la pastilla de arriba.
// La arma el sistema: así nunca sale una distinta de otra.
export const dynamic = "force-dynamic";

const condensada = Roboto_Condensed({ subsets: ["latin"], weight: ["300", "400", "700", "800"], style: ["normal", "italic"] });
const playfair = Playfair_Display({ subsets: ["latin"], weight: ["400"], style: ["italic"] });

export default async function HistoriaDeportistaPage({ params }: { params: Promise<{ id: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "deportistas")) return <PantallaBloqueada />;
  const { id } = await params;
  const lista = await traerDeportistas(getSupabaseServerClient(), { soloPublicados: false });
  const d = lista?.find((x) => x.id_deportista === id);
  if (!d) notFound();
  return (
    <div>
      {/* Para que el navegador baje las letras antes de dibujar. */}
      <div aria-hidden style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}>
        <span className={condensada.className}>a</span>
        <b className={condensada.className}>a</b>
        <i className={condensada.className}>a</i>
        <i className={playfair.className}>a</i>
      </div>
      <HistoriaDeportista d={d} fuentes={{ condensada: condensada.style.fontFamily, playfair: playfair.style.fontFamily }} />
    </div>
  );
}
