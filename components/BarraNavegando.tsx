"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// La barrita naranja de arriba mientras abre otra pantalla (Gonzalo, 29/11: «toco el
// menú, pongo Mis tareas y se demora mucho en ir a cualquier lado»). Las pantallas se
// arman en el servidor y hasta que llegan no se veía ningún cambio: parecía que el
// toque no había entrado y se volvía a tocar. Aparece al tocar cualquier link de
// adentro del sistema y se va cuando la pantalla nueva ya está.
export default function BarraNavegando() {
  const pathname = usePathname();
  const params = useSearchParams();
  const [destino, setDestino] = useState<string | null>(null);
  const actual = `${pathname}?${params.toString()}`;
  const [desde, setDesde] = useState(actual);

  // Llegó la pantalla nueva (o se cambió de búsqueda): se apaga.
  if (desde !== actual) {
    setDesde(actual);
    setDestino(null);
  }

  useEffect(() => {
    const alTocar = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      setDestino(url.pathname);
    };
    document.addEventListener("click", alTocar);
    return () => document.removeEventListener("click", alTocar);
  }, []);

  // Por las dudas (un link que no navega): no queda prendida para siempre.
  useEffect(() => {
    if (!destino) return;
    const t = setTimeout(() => setDestino(null), 15000);
    return () => clearTimeout(t);
  }, [destino]);

  if (!destino) return null;
  return (
    <div className="fixed left-0 right-0 top-0 z-[60] h-[3px] overflow-hidden print:hidden" role="progressbar" aria-label="Abriendo la pantalla">
      <div className="barra-navegando h-full w-1/3 rounded-full bg-[#e8743b]" />
      <style>{`
        .barra-navegando { animation: barraNavegando 1.1s ease-in-out infinite; }
        @keyframes barraNavegando { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
        @media (prefers-reduced-motion: reduce) { .barra-navegando { animation: none; width: 100%; opacity: .7; } }
      `}</style>
    </div>
  );
}
