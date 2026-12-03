"use client";

// La historia de Instagram con la compra, en el celular del cliente
// (Gonzalo, 2026-11-28). Le toca uno de los 8 formatos (según el número de
// compra), deslizando la foto ve otro, y «Compartir en Instagram» abre el menú
// del celular con la imagen lista. Si nos etiqueta, WiiGo la ve y le suma 200
// puntos (pantalla Historias). Ver lib/historiasDibujo.ts.
//
// 2/12 (Gonzalo): sin el campo del @ («es ponerle un paso más»): en la tablet se
// la encuentra por el N.º de compra, que sale en todas las historias. Y se cambia
// de historia deslizando la foto (o con las flechitas), no con un botón abajo.
import { useCallback, useEffect, useRef, useState } from "react";
import { FORMATOS_HISTORIA, PUNTOS_POR_HISTORIA, type DatosHistoria } from "@/lib/historiasFormatos";
import { dibujarHistoria, recortarFoto, type Foto, type Fuentes, type Imagenes } from "@/lib/historiasDibujo";

function cargarImagen(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

// El @ ya no se pide (2/12). Si quedó guardado de antes en este celular, igual se manda:
// a los chicos les ahorra buscar el número.
const CLAVE_ARROBA = "wiigo.instagram";
function arrobaGuardado() {
  try {
    return localStorage.getItem(CLAVE_ARROBA) || null;
  } catch {
    return null;
  }
}

function avisar(idVenta: string, formato: string, accion: "COMPARTIR" | "GUARDAR") {
  fetch("/api/historia/evento", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idVenta, formato, accion, instagram: arrobaGuardado() }),
    keepalive: true,
  }).catch(() => undefined);
}

export default function HistoriaCompraApp({ datos, fuentes }: { datos: DatosHistoria; fuentes: Fuentes }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [indice, setIndice] = useState(() => datos.numero % FORMATOS_HISTORIA.length);
  const [imagenes, setImagenes] = useState<Imagenes | null>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Dónde empezó a deslizar el dedo.
  const toque = useRef<{ x: number; y: number } | null>(null);
  const formato = FORMATOS_HISTORIA[indice];

  // Las letras y las fotos, una sola vez.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const fams = [fuentes.anton, fuentes.figtree, fuentes.caslon, fuentes.mono, fuentes.caveat];
      await Promise.all([
        ...fams.map((f) => document.fonts.load(`700 20px ${f}`).catch(() => undefined)),
        ...fams.map((f) => document.fonts.load(`400 20px ${f}`).catch(() => undefined)),
        document.fonts.load(`italic 400 20px ${fuentes.caslon}`).catch(() => undefined),
      ]);
      const [productos, logoNegro, logoBlanco] = await Promise.all([
        Promise.all(datos.productos.map((p) => cargarImagen(p.foto))),
        cargarImagen("/wiigo-logo-negro.png"),
        cargarImagen("/wiigo-logo-blanco.png"),
      ]);
      // Sin el margen blanco de cada foto: así entran justo y no pisan las letras.
      const fotos: Foto[] = (productos.filter(Boolean) as HTMLImageElement[]).map(recortarFoto);
      if (vivo) setImagenes({ productos: fotos, logoNegro, logoBlanco });
    })();
    return () => {
      vivo = false;
    };
  }, [datos.productos, fuentes]);

  // Cada vez que cambia el formato: se dibuja y se deja lista la imagen para compartir
  // (el celular exige compartir en el mismo toque, sin esperar a armarla).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imagenes) return;
    dibujarHistoria(canvas, formato.clave, datos, fuentes, imagenes);
    try {
      canvas.toBlob((b) => setArchivo(b ? new File([b], `wiigo-historia-${datos.numero}.png`, { type: "image/png" }) : null), "image/png");
    } catch {
      // Una foto que el navegador no deja exportar: los botones quedan apagados.
    }
  }, [formato.clave, datos, fuentes, imagenes]);

  const mover = (paso: 1 | -1) => {
    setArchivo(null);
    setIndice((i) => (i + paso + FORMATOS_HISTORIA.length) % FORMATOS_HISTORIA.length);
  };

  // Deslizar la foto: a la izquierda la siguiente, a la derecha la anterior.
  const empezarToque = (e: React.TouchEvent) => {
    const t = e.touches[0];
    toque.current = { x: t.clientX, y: t.clientY };
  };
  const terminarToque = (e: React.TouchEvent) => {
    const inicio = toque.current;
    toque.current = null;
    if (!inicio) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - inicio.x;
    const dy = t.clientY - inicio.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) mover(dx < 0 ? 1 : -1);
  };

  const guardar = useCallback(() => {
    if (!archivo) return;
    const url = URL.createObjectURL(archivo);
    const a = document.createElement("a");
    a.href = url;
    a.download = archivo.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    avisar(datos.idVenta, formato.clave, "GUARDAR");
    setAviso("Listo: quedó en tus fotos o descargas. Subila a tu historia y etiquetá a @wiigo.arg.");
  }, [archivo, datos.idVenta, formato.clave]);

  const compartir = useCallback(async () => {
    if (!archivo) return;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [archivo] })) {
      try {
        await nav.share({ files: [archivo] });
        avisar(datos.idVenta, formato.clave, "COMPARTIR");
        setAviso("¡Bien! Acordate de agregar el sticker de mención con @wiigo.arg.");
      } catch {
        // Cerró el menú sin compartir: no pasa nada.
      }
      return;
    }
    guardar();
  }, [archivo, datos.idVenta, formato.clave, guardar]);

  return (
    <main className="min-h-screen bg-[#ededed] px-4 py-6 text-[#2d2d2d]">
      <div className="mx-auto flex max-w-sm flex-col items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/wiigo-logo-negro.png" alt="WiiGo" className="h-7 w-auto" />
        <h1 className="mt-4 text-center text-[22px] font-extrabold leading-tight">Subí tu historia y ganá {PUNTOS_POR_HISTORIA} puntos</h1>
        <p className="mt-1.5 text-center text-[14px] leading-snug text-[#555]">
          Etiquetanos con <b className="text-[#2d2d2d]">@wiigo.arg</b> así se te acreditan. Los canjeás por productos WiiGo Dietética.
        </p>

        <p className="mt-4 text-[12.5px] font-semibold text-[#777]">← Deslizá la foto para ver otra →</p>

        {/* Deslizando la foto (o con las flechitas) se cambia de historia (2/12). */}
        <div className="relative mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => mover(-1)}
            aria-label="Historia anterior"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[20px] font-bold shadow-sm"
          >
            ‹
          </button>
          <div
            className="relative w-[min(280px,66vw)] overflow-hidden rounded-2xl bg-[#dcdcd6] shadow-[0_14px_30px_rgba(0,0,0,.18)]"
            style={{ aspectRatio: "9 / 16", touchAction: "pan-y" }}
            onTouchStart={empezarToque}
            onTouchEnd={terminarToque}
          >
            <canvas ref={canvasRef} className="h-full w-full" aria-label={`Historia: ${formato.nombre}`} />
            {!imagenes && <p className="absolute inset-0 grid place-items-center text-[13px] font-semibold text-[#555]">Armando tu historia…</p>}
          </div>
          <button
            type="button"
            onClick={() => mover(1)}
            aria-label="Historia siguiente"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[20px] font-bold shadow-sm"
          >
            ›
          </button>
        </div>

        <div className="mt-3 flex gap-1.5" aria-hidden>
          {FORMATOS_HISTORIA.map((f, i) => (
            <span key={f.clave} className={`h-1.5 w-1.5 rounded-full ${i === indice ? "bg-[#2d2d2d]" : "bg-[#bdbdb6]"}`} />
          ))}
        </div>

        <button
          type="button"
          onClick={compartir}
          disabled={!archivo}
          className="mt-4 w-full rounded-2xl bg-[#2d2d2d] px-4 py-3.5 text-[15px] font-extrabold text-white disabled:opacity-50"
        >
          Compartir en Instagram
        </button>
        <button type="button" onClick={guardar} disabled={!archivo} className="mt-2 text-[13.5px] font-semibold text-[#555] underline underline-offset-2 disabled:opacity-50">
          Guardar la foto
        </button>

        {aviso && <p className="mt-3 rounded-xl bg-[#b6bca2] px-3.5 py-2.5 text-center text-[13px] font-semibold">{aviso}</p>}

        <ol className="mt-5 w-full space-y-2 rounded-2xl bg-white px-4 py-4 text-[13.5px] leading-snug">
          <li>
            <b>1.</b> Tocá <b>Compartir en Instagram</b> y elegí <b>Historia</b>.
          </li>
          <li>
            <b>2.</b> Agregá el sticker de <b>mención</b> con <b>@wiigo.arg</b>.
          </li>
          <li>
            <b>3.</b> Cuando la veamos, te sumamos <b>{PUNTOS_POR_HISTORIA} puntos</b> y te avisamos por mail.
          </li>
        </ol>
        <p className="mt-3 text-center text-[12px] leading-snug text-[#777]">
          {datos.nombre
            ? `Una historia con puntos por mes. Los puntos van a tu cuenta de WiiGo Club.`
            : "Esta compra se hizo sin DNI: cuando nos etiquetes, mandanos tu DNI por mensaje y te los sumamos."}
        </p>
        <a href={`/comprobante/${datos.idVenta}`} className="mt-4 text-[13px] font-semibold text-[#555] underline underline-offset-2">
          ‹ Volver al comprobante
        </a>
      </div>
    </main>
  );
}
