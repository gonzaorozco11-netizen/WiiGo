"use client";

import { useEffect, useState } from "react";

// El 👁 del Inicio del Dueño (17/12): lo vendido arranca siempre tapado y se
// ve al tocar el ojo. Lo tapado lleva la clase «monto-privado» (globals.css).
// No se recuerda: cada vez que se entra, arranca tapado.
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
      className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
      aria-pressed={ver}
    >
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
        {ver && <path d="M3 3l18 18" />}
      </svg>
      {ver ? "Ocultar montos" : "Ver montos"}
    </button>
  );
}
