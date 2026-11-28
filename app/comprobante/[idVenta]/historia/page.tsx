import { notFound } from "next/navigation";
import { Anton, Caveat, Figtree, Libre_Caslon_Text, Roboto_Mono } from "next/font/google";
import { getSupabaseServerClient } from "@/lib/supabase";
import { datosHistoria } from "@/lib/historias";
import HistoriaCompraApp from "@/components/HistoriaCompraApp";

// La historia de Instagram con la compra (Gonzalo, 2026-11-28). Pública como el
// comprobante (proxy.ts deja pasar /comprobante): el UUID de la venta hace de
// llave. La dibuja el celular (lib/historiasDibujo.ts) con estas letras.
export const dynamic = "force-dynamic";

const anton = Anton({ subsets: ["latin"], weight: "400" });
const figtree = Figtree({ subsets: ["latin"], weight: ["500", "600", "700", "800"] });
const caslon = Libre_Caslon_Text({ subsets: ["latin"], weight: ["400", "700"], style: ["normal", "italic"] });
const mono = Roboto_Mono({ subsets: ["latin"], weight: ["600", "700"] });
const caveat = Caveat({ subsets: ["latin"], weight: "700" });

export const metadata = { title: "Tu historia · WiiGo" };

export default async function HistoriaPage({ params }: { params: Promise<{ idVenta: string }> }) {
  const { idVenta } = await params;
  const datos = await datosHistoria(getSupabaseServerClient(), idVenta);
  if (!datos) notFound();
  return (
    <div className={`${figtree.className}`}>
      {/* Para que el navegador baje las letras antes de dibujar. */}
      <div aria-hidden style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}>
        <span className={anton.className}>a</span>
        <span className={caslon.className}>a</span>
        <i className={caslon.className}>a</i>
        <span className={mono.className}>a</span>
        <span className={caveat.className}>a</span>
      </div>
      <HistoriaCompraApp
        datos={datos}
        fuentes={{
          anton: anton.style.fontFamily,
          figtree: figtree.style.fontFamily,
          caslon: caslon.style.fontFamily,
          mono: mono.style.fontFamily,
          caveat: caveat.style.fontFamily,
        }}
      />
    </div>
  );
}
