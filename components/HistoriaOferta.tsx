"use client";

// La historia de Instagram de una oferta (Gonzalo, 19/12: «que se genere una historia
// de las ofertas para que podamos subir a Instagram tanto las marcas como yo»).
// La imagen la arma el servidor (app/api/historia-oferta/[id]) con uno de los 10 diseños
// de lib/historiaOfertaDiseno.tsx. Van rotando: cada vez que se toca sale el siguiente,
// así no se suben dos iguales seguidas. Abre «Compartir» del celular (o la descarga en la compu).
// La usan el portal de marcas y la pantalla Historias.
import { useState } from "react";
import { CANTIDAD_DISENOS, type TipoHistoria } from "@/lib/historiaOfertaDiseno";

const CLAVE = "wiigo.historia-oferta.diseno";

function siguienteDiseno() {
  let n = Math.floor(Math.random() * CANTIDAD_DISENOS);
  try {
    const guardado = localStorage.getItem(CLAVE);
    if (guardado !== null) n = (Number(guardado) + 1) % CANTIDAD_DISENOS;
    localStorage.setItem(CLAVE, String(n));
  } catch {
    // Sin localStorage: queda al azar.
  }
  return n;
}

const nombreArchivo = (nombre: string) =>
  nombre
    .split(" - ")[0]
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

/** tipo: oferta (con el %), nuevo (entró al local) o volvio (volvió a la góndola). */
export default function HistoriaOferta({ oferta, tipo = "oferta", className }: { oferta: { idProducto: string; nombre: string }; tipo?: TipoHistoria; className?: string }) {
  const [estado, setEstado] = useState<"" | "armando" | "listo" | "error">("");

  async function compartir() {
    setEstado("armando");
    const n = siguienteDiseno();
    let blob: Blob | null = null;
    try {
      const r = await fetch(`/api/historia-oferta/${oferta.idProducto}?d=${n}&tipo=${tipo}`);
      if (r.ok) blob = await r.blob();
    } catch {
      blob = null;
    }
    if (!blob) return setEstado("error");
    const archivo = new File([blob], `wiigo-${tipo}-${nombreArchivo(oferta.nombre)}-${n + 1}.png`, { type: "image/png" });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    let compartida = false;
    if (nav.share && nav.canShare?.({ files: [archivo] })) {
      try {
        await nav.share({ files: [archivo] });
        compartida = true;
      } catch (e) {
        // Cerró el menú: no pasa nada. Si el celular no lo dejó abrir, se descarga.
        compartida = (e as Error)?.name === "AbortError";
      }
    }
    if (!compartida) {
      const url = URL.createObjectURL(archivo);
      const a = document.createElement("a");
      a.href = url;
      a.download = archivo.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    setEstado("listo");
  }

  return (
    <button
      type="button"
      onClick={compartir}
      disabled={estado === "armando"}
      className={className ?? "rounded-xl border-2 border-[#2d2d2d] bg-white px-3 py-2 text-sm font-bold text-[#2d2d2d] disabled:opacity-50"}
    >
      {estado === "armando" ? "Armando…" : estado === "error" ? "No se pudo armar, probá de nuevo" : estado === "listo" ? "✓ Lista · tocá para otro diseño" : "📸 Historia para Instagram"}
    </button>
  );
}
