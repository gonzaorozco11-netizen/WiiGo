"use client";

// La historia de Instagram con la compra, en el celular del cliente
// (Gonzalo, 2026-11-28). Le toca uno de los 8 formatos (según el número de
// compra), con «Otra» ve el siguiente, y «Compartir en Instagram» abre el menú
// del celular con la imagen lista. Si nos etiqueta, WiiGo la ve y le suma 200
// puntos (pantalla Historias). Ver lib/historiasDibujo.ts.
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

// El @ de Instagram (Gonzalo, 28/11): con eso los chicos lo encuentran en la tablet al ver
// la mención, sin buscar el número en la foto. Solo letras, números, punto y guion bajo.
const limpiarArroba = (s: string) => s.trim().replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 30);

function avisar(idVenta: string, formato: string, accion: "COMPARTIR" | "GUARDAR", instagram: string) {
  fetch("/api/historia/evento", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idVenta, formato, accion, instagram: limpiarArroba(instagram) || null }),
    keepalive: true,
  }).catch(() => undefined);
}

const CLAVE_ARROBA = "wiigo.instagram";

export default function HistoriaCompraApp({ datos, fuentes }: { datos: DatosHistoria; fuentes: Fuentes }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [indice, setIndice] = useState(() => datos.numero % FORMATOS_HISTORIA.length);
  const [imagenes, setImagenes] = useState<Imagenes | null>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Se recuerda en el celular para la próxima compra.
  const [arroba, setArroba] = useState(() => {
    try {
      return typeof window === "undefined" ? "" : localStorage.getItem(CLAVE_ARROBA) ?? "";
    } catch {
      return "";
    }
  });
  const cambiarArroba = (v: string) => {
    const limpio = limpiarArroba(v);
    setArroba(limpio);
    try {
      localStorage.setItem(CLAVE_ARROBA, limpio);
    } catch {
      // Sin almacenamiento (modo privado): no pasa nada.
    }
  };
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

  const otra = () => {
    setArchivo(null);
    setIndice((i) => (i + 1) % FORMATOS_HISTORIA.length);
  };

  const guardar = useCallback(() => {
    if (!archivo) return;
    const url = URL.createObjectURL(archivo);
    const a = document.createElement("a");
    a.href = url;
    a.download = archivo.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    avisar(datos.idVenta, formato.clave, "GUARDAR", arroba);
    setAviso("Listo: quedó en tus fotos o descargas. Subila a tu historia y etiquetá a @wiigo.arg.");
  }, [archivo, datos.idVenta, formato.clave, arroba]);

  const compartir = useCallback(async () => {
    if (!archivo) return;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [archivo] })) {
      try {
        await nav.share({ files: [archivo] });
        avisar(datos.idVenta, formato.clave, "COMPARTIR", arroba);
        setAviso("¡Bien! Acordate de agregar el sticker de mención con @wiigo.arg.");
      } catch {
        // Cerró el menú sin compartir: no pasa nada.
      }
      return;
    }
    guardar();
  }, [archivo, datos.idVenta, formato.clave, guardar, arroba]);

  return (
    <main className="min-h-screen bg-[#ededed] px-4 py-6 text-[#2d2d2d]">
      <div className="mx-auto flex max-w-sm flex-col items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/wiigo-logo-negro.png" alt="WiiGo" className="h-7 w-auto" />
        <h1 className="mt-4 text-center text-[22px] font-extrabold leading-tight">Subí tu historia y ganá {PUNTOS_POR_HISTORIA} puntos</h1>
        <p className="mt-1.5 text-center text-[14px] leading-snug text-[#555]">
          Etiquetanos con <b className="text-[#2d2d2d]">@wiigo.arg</b> así se te acreditan. Los canjeás por productos WiiGo Dietética.
        </p>

        <div className="relative mt-5 w-[min(300px,78vw)] overflow-hidden rounded-2xl bg-[#dcdcd6] shadow-[0_14px_30px_rgba(0,0,0,.18)]" style={{ aspectRatio: "9 / 16" }}>
          <canvas ref={canvasRef} className="h-full w-full" aria-label={`Historia: ${formato.nombre}`} />
          {!imagenes && <p className="absolute inset-0 grid place-items-center text-[13px] font-semibold text-[#555]">Armando tu historia…</p>}
        </div>

        <div className="mt-3 flex gap-1.5" aria-hidden>
          {FORMATOS_HISTORIA.map((f, i) => (
            <span key={f.clave} className={`h-1.5 w-1.5 rounded-full ${i === indice ? "bg-[#2d2d2d]" : "bg-[#bdbdb6]"}`} />
          ))}
        </div>

        {/* El @ (28/11): así lo encuentran en la tablet cuando ven la mención. */}
        <label className="mt-4 block w-full rounded-2xl border-2 border-[#2d2d2d] bg-white px-3.5 py-3">
          <span className="block text-[12.5px] font-extrabold">
            Tu usuario de Instagram <span className="font-semibold text-[#777]">· así te encontramos</span>
          </span>
          <span className="mt-1.5 flex h-11 items-center rounded-xl border-[1.5px] border-[#bdbdb6] px-3 text-[16px] font-bold">
            <span className="mr-0.5 text-[#999]">@</span>
            <input
              value={arroba}
              onChange={(e) => cambiarArroba(e.target.value)}
              placeholder="tuusuario"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              suppressHydrationWarning
              aria-label="Tu usuario de Instagram"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:font-semibold placeholder:text-[#bdbdb6]"
            />
          </span>
        </label>

        <div className="mt-2.5 grid w-full grid-cols-[auto_1fr] gap-2">
          <button type="button" onClick={otra} className="rounded-2xl border-[1.5px] border-[#bdbdb6] bg-white px-4 py-3.5 text-[15px] font-bold">
            ↻ Otra
          </button>
          <button type="button" onClick={compartir} disabled={!archivo} className="rounded-2xl bg-[#2d2d2d] px-4 py-3.5 text-[15px] font-extrabold text-white disabled:opacity-50">
            Compartir en Instagram
          </button>
        </div>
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
