"use client";

import { useEffect, useState } from "react";

// El ojo del Inicio del Dueño (17/12), como el de Mercado Pago: lo vendido
// arranca siempre como «$ ***» y se ve al tocar el ojo. Cada monto va con
// <Monto> (abajo). No se recuerda: cada vez que se entra, arranca tapado.
export default function OjoMontos() {
  const [ver, setVer] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.montos = ver ? "ver" : "";
    return () => {
      document.documentElement.dataset.montos = "";
    };
  }, [ver]);
  return (
    <button
      type="button"
      onClick={() => setVer((v) => !v)}
      className="inline-grid place-items-center w-9 h-9 rounded-full text-accent hover:bg-accent-tint align-middle"
      aria-label={ver ? "Ocultar montos" : "Ver montos"}
      aria-pressed={ver}
    >
      {ver ? (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      ) : (
        // Ojo cerrado: la curva con las pestañas.
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 10c2.5 3.2 5.5 4.8 9 4.8s6.5-1.6 9-4.8" />
          <path d="M6.5 13.2 5 15.5M12 14.8V17.5M17.5 13.2 19 15.5" />
        </svg>
      )}
    </button>
  );
}

/** Un monto que se ve como «$ ***» hasta que se toca el ojo. */
export function Monto({ texto }: { texto: string }) {
  return (
    <>
      <span className="monto-tapado">$ ***</span>
      <span className="monto-ver">{texto}</span>
    </>
  );
}
