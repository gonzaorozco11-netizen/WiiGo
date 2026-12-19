"use client";

// «✨ Nueva mejora» al entrar al portal (Gonzalo, 19/12: «todas estas mejoras que voy
// haciendo, que a las marcas les figure apenas ingresan… como nueva mejora»).
// Salen de NOVEDADES (lib/guia/contenido.ts, audiencia "marca"): para avisar una
// mejora nueva alcanza con agregar una línea ahí. Se muestran una sola vez por
// aparato: lo visto se guarda en el navegador. Después quedan en «¿Alguna duda?» → Novedades.
import { useEffect, useState } from "react";

type Item = { fecha: string; titulo: string; detalle: string };
const CLAVE = "wiigo.portal.novedades-vistas";
const idDe = (n: Item) => `${n.fecha}|${n.titulo}`;

export default function NovedadesPortal({ novedades, soloLectura }: { novedades: Item[]; soloLectura: boolean }) {
  const [nuevas, setNuevas] = useState<Item[]>([]);

  useEffect(() => {
    if (soloLectura) return;
    let vistas: string[] = [];
    try {
      vistas = JSON.parse(localStorage.getItem(CLAVE) ?? "[]");
    } catch {
      vistas = [];
    }
    const faltan = novedades.filter((n) => !vistas.includes(idDe(n)));
    // La primera vez que entra una marca nueva: solo lo de las últimas 2 semanas, no todo el historial.
    setNuevas(faltan.slice(0, 5));
  }, [novedades, soloLectura]);

  if (!nuevas.length) return null;

  const cerrar = () => {
    try {
      const vistas: string[] = JSON.parse(localStorage.getItem(CLAVE) ?? "[]");
      localStorage.setItem(CLAVE, JSON.stringify([...new Set([...vistas, ...novedades.map(idDe)])].slice(-100)));
    } catch {
      // Sin localStorage vuelve a aparecer la próxima: no pasa nada grave.
    }
    setNuevas([]);
  };

  const fecha = (iso: string) => {
    const [, m, d] = iso.split("-");
    return `${Number(d)}/${Number(m)}`;
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={cerrar}>
      <div
        role="dialog"
        aria-label="Nuevas mejoras"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white sm:max-w-md sm:rounded-3xl"
      >
        <div className="bg-[#b6bca2] px-6 pb-5 pt-6 text-[#2d2d2d]">
          <p className="text-xs font-bold uppercase tracking-widest">✨ {nuevas.length === 1 ? "Nueva mejora" : "Nuevas mejoras"}</p>
          <h2 className="mt-1 text-2xl font-extrabold leading-tight">Tu portal está mejor</h2>
          <p className="mt-1 text-sm">Esto es lo que sumamos para que vendas más y lo veas más fácil.</p>
        </div>
        <ul className="flex flex-col gap-4 overflow-y-auto px-6 py-5">
          {nuevas.map((n) => (
            <li key={idDe(n)} className="flex gap-3">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-[#b6bca2]" />
              <span>
                <b className="block text-[16px] leading-snug text-[#2d2d2d]">{n.titulo}</b>
                <span className="block text-[14.5px] leading-snug text-neutral-600">{n.detalle}</span>
                <span className="text-xs text-neutral-400">{fecha(n.fecha)}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="border-t border-neutral-100 p-4">
          <button type="button" onClick={cerrar} className="w-full rounded-2xl bg-[#2d2d2d] py-3.5 text-[16px] font-bold text-white">
            ¡Genial, a verlo!
          </button>
        </div>
      </div>
    </div>
  );
}
