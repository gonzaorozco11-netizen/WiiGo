"use client";

// La historia de Instagram de una oferta (Gonzalo, 19/12: «que se genere una historia
// de las ofertas para que podamos subir a Instagram tanto las marcas como yo»).
// La imagen la arma el servidor (app/api/historia-oferta/[id]) con uno de los 10 diseños
// de lib/historiaOfertaDiseno.tsx.
// 23/12 (Gonzalo: «antes de descargar poder ver cuál es la historia así la elijo»): el botón
// abre una vista previa con ‹ › para pasar de diseño, y recién ahí se comparte o descarga.
// Arranca en el siguiente al último que se usó, así no se suben dos iguales seguidas.
// La usan el portal de marcas y la pantalla Historias.
import { useEffect, useRef, useState } from "react";
import { CANTIDAD_DISENOS, type TipoHistoria } from "@/lib/historiaOfertaDiseno";
import { CANTIDAD_DISENOS_COMBO } from "@/lib/historiaComboDiseno";

function siguienteDiseno(clave: string, cantidad: number) {
  let n = Math.floor(Math.random() * cantidad);
  try {
    const guardado = localStorage.getItem(clave);
    if (guardado !== null) n = (Number(guardado) + 1) % cantidad;
  } catch {
    // Sin localStorage: queda al azar.
  }
  return n;
}

function recordarDiseno(clave: string, n: number) {
  try {
    localStorage.setItem(clave, String(n));
  } catch {
    // Sin localStorage: no pasa nada.
  }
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

type Vista = { n: number; archivo: File; url: string };

/**
 * tipo: oferta (con el %), nuevo (entró al local) o volvio (volvió a la góndola).
 * combo: la historia de un combo (oferta.idProducto es el id del combo; 3 diseños).
 */
export default function HistoriaOferta({
  oferta,
  tipo = "oferta",
  className,
}: {
  oferta: { idProducto: string; nombre: string };
  tipo?: TipoHistoria | "combo";
  className?: string;
}) {
  const esCombo = tipo === "combo";
  const CANTIDAD = esCombo ? CANTIDAD_DISENOS_COMBO : CANTIDAD_DISENOS;
  const CLAVE = esCombo ? "wiigo.historia-combo.diseno" : "wiigo.historia-oferta.diseno";
  const url = (d: number) => (esCombo ? `/api/historia-combo/${oferta.idProducto}?d=${d}` : `/api/historia-oferta/${oferta.idProducto}?d=${d}&tipo=${tipo}`);
  const [abierta, setAbierta] = useState(false);
  const [n, setN] = useState(0);
  const [vista, setVista] = useState<Vista | null>(null);
  const [estado, setEstado] = useState<"" | "armando" | "error" | "listo">("");
  const pedido = useRef(0);

  // Arma la imagen del diseño n. Ya queda lista para compartir: así el «Compartir» del
  // iPhone abre en el toque (si se espera al servidor después del toque, Safari lo bloquea).
  async function armar(d: number) {
    const id = ++pedido.current;
    setN(d);
    setEstado("armando");
    let blob: Blob | null = null;
    try {
      const r = await fetch(url(d));
      if (r.ok) blob = await r.blob();
    } catch {
      blob = null;
    }
    if (id !== pedido.current) return; // ya pidió otro diseño
    if (!blob) return setEstado("error");
    const archivo = new File([blob], `wiigo-${tipo}-${nombreArchivo(oferta.nombre)}-${d + 1}.png`, { type: "image/png" });
    setVista((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return { n: d, archivo, url: URL.createObjectURL(archivo) };
    });
    setEstado("");
  }

  useEffect(() => {
    return () => {
      if (vista) URL.revokeObjectURL(vista.url);
    };
  }, [vista]);

  function abrir() {
    setAbierta(true);
    void armar(siguienteDiseno(CLAVE, CANTIDAD));
  }

  function cerrar() {
    pedido.current++;
    setAbierta(false);
    setVista(null);
    setEstado("");
  }

  const mover = (paso: number) => void armar((n + paso + CANTIDAD) % CANTIDAD);

  async function usarEsta() {
    if (!vista) return;
    recordarDiseno(CLAVE, vista.n);
    const archivo = vista.archivo;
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
      const a = document.createElement("a");
      a.href = vista.url;
      a.download = archivo.name;
      a.click();
    }
    setEstado("listo");
  }

  const flecha = "grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-2xl font-black text-[#2d2d2d] disabled:opacity-40";

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        className={className ?? "rounded-xl border-2 border-[#2d2d2d] bg-white px-3 py-2 text-sm font-bold text-[#2d2d2d]"}
      >
        📸 Historia para Instagram
      </button>
      {abierta && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={`Historia de ${oferta.nombre}`} onClick={cerrar}>
          <div className="flex w-full max-w-md items-center justify-between text-white" onClick={(e) => e.stopPropagation()}>
            <span className="text-sm font-bold">
              Diseño {n + 1} de {CANTIDAD}
            </span>
            <button type="button" onClick={cerrar} className="rounded-full bg-white/15 px-3 py-1 text-sm font-bold">
              ✕ Cerrar
            </button>
          </div>
          <div className="flex w-full max-w-md items-center justify-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" className={flecha} onClick={() => mover(-1)} aria-label="Diseño anterior">
              ‹
            </button>
            <div className="relative grid aspect-[9/16] h-[min(68vh,calc((100vw-8rem)*16/9))] place-items-center overflow-hidden rounded-2xl bg-neutral-800">
              {vista && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={vista.url} alt={`Diseño ${vista.n + 1}`} className={`h-full w-full object-contain ${estado === "armando" ? "opacity-40" : ""}`} />
              )}
              {estado === "armando" && <span className="absolute rounded-full bg-black/60 px-3 py-1 text-sm font-bold text-white">Armando…</span>}
              {estado === "error" && (
                <button type="button" onClick={() => void armar(n)} className="absolute rounded-xl bg-white px-3 py-2 text-sm font-bold text-[#2d2d2d]">
                  No se pudo armar · probá de nuevo
                </button>
              )}
            </div>
            <button type="button" className={flecha} onClick={() => mover(1)} aria-label="Diseño siguiente">
              ›
            </button>
          </div>
          <div className="flex w-full max-w-md flex-col gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={usarEsta}
              disabled={!vista || estado === "armando" || estado === "error"}
              className="w-full rounded-xl bg-white py-3 text-base font-black text-[#2d2d2d] disabled:opacity-50"
            >
              {estado === "listo" ? "✓ Lista · tocá para bajarla de nuevo" : "Usar esta: compartir o descargar"}
            </button>
            <p className="text-center text-xs text-white/70">Pasá con ‹ › hasta la que más te guste.</p>
          </div>
        </div>
      )}
    </>
  );
}
