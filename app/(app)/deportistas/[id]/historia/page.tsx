import { notFound } from "next/navigation";
import { Anton, Figtree, Libre_Caslon_Text } from "next/font/google";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import HistoriaDeportista from "@/components/HistoriaDeportista";
import { traerDeportistas } from "@/lib/deportistas";

// La tarjeta del deportista para la destacada «Deportistas» de Instagram
// (Gonzalo, 2026-12-04). Mismo molde para todos, la arma el sistema: así nunca
// sale una distinta de otra. Ver components/HistoriaDeportista.tsx.
export const dynamic = "force-dynamic";

const anton = Anton({ subsets: ["latin"], weight: "400" });
const figtree = Figtree({ subsets: ["latin"], weight: ["500", "600", "700", "800"] });
const caslon = Libre_Caslon_Text({ subsets: ["latin"], weight: ["400"], style: ["italic"] });

export default async function HistoriaDeportistaPage({ params }: { params: Promise<{ id: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!puedeVerPantalla(sesion, "deportistas")) return <PantallaBloqueada />;
  const { id } = await params;
  const lista = await traerDeportistas(getSupabaseServerClient(), { soloPublicados: false });
  const d = lista?.find((x) => x.id_deportista === id);
  if (!d) notFound();
  return (
    <div className={figtree.className}>
      {/* Para que el navegador baje las letras antes de dibujar. */}
      <div aria-hidden style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}>
        <span className={anton.className}>a</span>
        <i className={caslon.className}>a</i>
      </div>
      <HistoriaDeportista d={d} fuentes={{ anton: anton.style.fontFamily, figtree: figtree.style.fontFamily, caslon: caslon.style.fontFamily }} />
    </div>
  );
}
