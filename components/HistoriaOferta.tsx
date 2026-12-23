"use client";

// La historia de Instagram de una oferta (Gonzalo, 19/12: «que se genere una historia
// de las ofertas para que podamos subir a Instagram tanto las marcas como yo»).
// La imagen la arma el servidor (app/api/historia-oferta/[id]) con uno de los 10 diseños
// de lib/historiaOfertaDiseno.tsx.
// 23/12 (Gonzalo: «antes de descargar poder ver cuál es la historia así la elijo»): el botón
// abre todas las opciones juntas en miniatura; toca una y recién ahí la descarga o comparte.
// Viene marcada la siguiente a la última que se usó, así no se suben dos iguales seguidas.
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

  const disenos = Array.from({ length: CANTIDAD }, (_, i) => i);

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
        // 23/12 (Gonzalo): todas las opciones juntas a la vista; toca la que quiere y descarga.
        <div className="fixed inset-0 z-50 flex flex-col bg-black/85" role="dialog" aria-modal="true" aria-label={`Historias de ${oferta.nombre}`}>
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-white">
            <span className="min-w-0 text-sm font-bold">
              Elegí la historia · <span className="font-normal text-white/70">{oferta.nombre}</span>
            </span>
            <button type="button" onClick={cerrar} className="shrink-0 rounded-full bg-white/15 px-3 py-1 text-sm font-bold">
              ✕ Cerrar
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            <div className={`mx-auto grid max-w-4xl gap-3 ${CANTIDAD <= 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3 md:grid-cols-5"}`}>
              {disenos.map((d) => {
                const elegida = n === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => void armar(d)}
                    aria-pressed={elegida}
                    aria-label={`Opción ${d + 1}`}
                    className={`relative aspect-[9/16] overflow-hidden rounded-xl bg-neutral-800 ${elegida ? "ring-4 ring-emerald-400" : "opacity-80 hover:opacity-100"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url(d)} alt="" loading="lazy" className="h-full w-full object-cover" />
                    <span className={`absolute left-1.5 top-1.5 rounded-full px-2 py-0.5 text-xs font-black ${elegida ? "bg-emerald-400 text-[#1d2d1d]" : "bg-black/60 text-white"}`}>
                      {elegida ? "✓ " : ""}
                      {d + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="border-t border-white/10 bg-black/60 px-4 py-3">
            <div className="mx-auto flex max-w-md flex-col gap-1">
              <button
                type="button"
                onClick={usarEsta}
                disabled={!vista || vista.n !== n || estado === "armando" || estado === "error"}
                className="w-full rounded-xl bg-white py-3 text-base font-black text-[#2d2d2d] disabled:opacity-50"
              >
                {estado === "armando"
                  ? "Preparando la opción " + (n + 1) + "…"
                  : estado === "error"
                    ? "No se pudo armar · tocala de nuevo"
                    : estado === "listo"
                      ? "✓ Lista · tocá para bajarla de nuevo"
                      : `⬇ Descargar la opción ${n + 1}`}
              </button>
              <p className="text-center text-xs text-white/70">Tocá la que más te guste y después Descargar.</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
