"use client";

// La tarjeta del deportista para la destacada «Deportistas» de Instagram
// (Gonzalo, 2026-12-04). Igual a la de las nutricionistas (la de Florencia Cutri):
// mismas letras en cada parte —Roboto Condensed en todo y Playfair Display
// cursiva en la pastilla de arriba— y mismos colores (salvia, crema, fondo casi
// negro, botón salvia con letra crema). Foto arriba sin letras encima; abajo el
// deporte (siempre del mismo tamaño), el nombre, su frase, la línea en cursiva,
// 3 etiquetas, su @ y el botón. Nada que se venza: ni números, ni edad, ni team.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { nombreCompleto, type DeportistaCompleto } from "@/lib/deportistas";

type Fuentes = { condensada: string; playfair: string };

const W = 1080;
const H = 1920;
const ALTO_FOTO = Math.round(H * 0.69);
const MARGEN = 60;
const FONDO = "#0c1014";
const SALVIA = "#b0b494";
const BOTON = "#b3b893";
const CREMA = "#f6f2e6";

function cargarImagen(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

function foco(texto: string | null): [number, number] {
  const m = /^(\d{1,3})% (\d{1,3})%$/.exec(texto ?? "");
  return m ? [Number(m[1]) / 100, Number(m[2]) / 100] : [0.5, 0.3];
}

function renglones(ctx: CanvasRenderingContext2D, texto: string, ancho: number): string[] {
  const salida: string[] = [];
  let actual = "";
  for (const palabra of texto.split(/\s+/)) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (ctx.measureText(prueba).width > ancho && actual) {
      salida.push(actual);
      actual = palabra;
    } else actual = prueba;
  }
  if (actual) salida.push(actual);
  return salida;
}

function espaciado(ctx: CanvasRenderingContext2D, px: number) {
  // letterSpacing existe en Chrome 99+; si no, se dibuja sin espaciado.
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`;
}

function dibujar(canvas: HTMLCanvasElement, d: DeportistaCompleto, f: Fuentes, foto: HTMLImageElement | null, logo: HTMLImageElement | null) {
  const RC = f.condensada;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = FONDO;
  ctx.fillRect(0, 0, W, H);

  // La foto arriba, recortada hacia donde está él.
  if (foto) {
    const [fx, fy] = foco(d.foto_foco);
    const escala = Math.max(W / foto.width, ALTO_FOTO / foto.height);
    const dw = foto.width * escala;
    const dh = foto.height * escala;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, ALTO_FOTO);
    ctx.clip();
    ctx.drawImage(foto, (W - dw) * fx, (ALTO_FOTO - dh) * fy, dw, dh);
    ctx.restore();
  }
  let g = ctx.createLinearGradient(0, 0, 0, 260);
  g.addColorStop(0, "rgba(0,0,0,.38)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 260);
  g = ctx.createLinearGradient(0, ALTO_FOTO - 400, 0, ALTO_FOTO + 2);
  g.addColorStop(0, "rgba(12,16,20,0)");
  g.addColorStop(0.6, "rgba(12,16,20,.9)");
  g.addColorStop(1, FONDO);
  ctx.fillStyle = g;
  ctx.fillRect(0, ALTO_FOTO - 400, W, 402);

  // Arriba: el logo y la pastilla «Deportistas» (como «Profesionales» en la de las nutris).
  if (logo) ctx.drawImage(logo, 56, 92, (logo.width / logo.height) * 62, 62);
  ctx.font = `italic 400 58px ${f.playfair}`;
  const anchoPill = ctx.measureText("Deportistas").width + 96;
  ctx.fillStyle = "#2b2b2b";
  ctx.beginPath();
  ctx.roundRect(W - 52 - anchoPill, 72, anchoPill, 104, 52);
  ctx.fill();
  ctx.fillStyle = CREMA;
  ctx.textBaseline = "middle";
  ctx.fillText("Deportistas", W - 52 - anchoPill + 48, 126);

  // Abajo: se mide todo primero y se apoya contra el borde de abajo.
  const ancho = W - MARGEN * 2;
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 80px ${RC}`;
  const nombre = renglones(ctx, nombreCompleto(d), ancho).slice(0, 2);
  ctx.font = `400 48px ${RC}`;
  const frase = d.frase ? renglones(ctx, d.frase, ancho - 32).slice(0, 3) : [];
  ctx.font = `400 38px ${RC}`;
  const chips = [d.chip_1, d.chip_2, d.chip_3].filter(Boolean) as string[];
  const filasChips: { texto: string; ancho: number }[][] = [[]];
  let usado = 0;
  for (const c of chips) {
    const a = ctx.measureText(c).width + 64;
    if (usado + a > ancho && filasChips[filasChips.length - 1].length) {
      filasChips.push([]);
      usado = 0;
    }
    filasChips[filasChips.length - 1].push({ texto: c, ancho: a });
    usado += a + 18;
  }
  const arroba = d.instagram ? `@${d.instagram}` : null;

  const alto =
    46 + 34 +
    nombre.length * 88 + 30 +
    (frase.length ? frase.length * 58 + 34 : 0) +
    (d.linea ? 44 + 34 : 0) +
    (chips.length ? filasChips.length * 80 + 44 : 0) +
    (arroba ? 54 + 56 : 0) +
    86;
  let y = Math.max(ALTO_FOTO - 200, H - 64 - alto);

  // Deporte: siempre igual, letra espaciada color salvia.
  ctx.font = `700 46px ${RC}`;
  espaciado(ctx, 5);
  ctx.fillStyle = SALVIA;
  y += 46;
  ctx.fillText(d.deporte.toUpperCase(), MARGEN, y);
  espaciado(ctx, 0);
  y += 34;

  ctx.font = `700 80px ${RC}`;
  ctx.fillStyle = CREMA;
  for (const r of nombre) {
    y += 88;
    ctx.fillText(r, MARGEN - 2, y - 12);
  }
  y += 30;

  if (frase.length) {
    ctx.fillStyle = "rgba(246,242,230,.6)";
    ctx.fillRect(MARGEN, y + 4, 5, frase.length * 58 + 4);
    ctx.font = `400 48px ${RC}`;
    ctx.fillStyle = CREMA;
    for (const r of frase) {
      y += 58;
      ctx.fillText(r, MARGEN + 28, y - 8);
    }
    y += 34;
  }

  if (d.linea) {
    ctx.font = `italic 300 44px ${RC}`;
    ctx.fillStyle = CREMA;
    y += 44;
    ctx.fillText(d.linea, MARGEN, y - 4);
    y += 34;
  }

  if (chips.length) {
    ctx.font = `400 38px ${RC}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = CREMA;
    ctx.fillStyle = CREMA;
    ctx.textBaseline = "middle";
    for (const fila of filasChips) {
      let x = MARGEN;
      for (const c of fila) {
        ctx.beginPath();
        ctx.roundRect(x, y, c.ancho, 62, 31);
        ctx.stroke();
        ctx.fillText(c.texto, x + 32, y + 32);
        x += c.ancho + 18;
      }
      y += 80;
    }
    ctx.textBaseline = "alphabetic";
    y += 44;
  }

  if (arroba) {
    ctx.font = `italic 800 54px ${RC}`;
    ctx.fillStyle = CREMA;
    const a = ctx.measureText(arroba).width;
    y += 54;
    ctx.fillText(arroba, (W - a) / 2, y - 8);
    ctx.fillRect((W - a) / 2, y + 2, a, 4);
    y += 56;
  }

  // El botón: salvia con letra crema, como en la de las nutris.
  ctx.fillStyle = BOTON;
  ctx.beginPath();
  ctx.roundRect(MARGEN, y, ancho, 86, 43);
  ctx.fill();
  ctx.fillStyle = CREMA;
  ctx.textBaseline = "middle";
  const partes: [string, string][] = [
    ["Conocelo y mirá sus carreras en ", "400"],
    ["wiigo.com.ar", "700"],
    [" — Deportistas", "400"],
  ];
  const medir = (tam: number) =>
    partes.reduce((s, [t, peso]) => {
      ctx.font = `${peso} ${tam}px ${RC}`;
      return s + ctx.measureText(t).width;
    }, 0);
  let tam = 38;
  while (medir(tam) > ancho - 56 && tam > 28) tam--;
  let x = (W - medir(tam)) / 2;
  for (const [t, peso] of partes) {
    ctx.font = `${peso} ${tam}px ${RC}`;
    ctx.fillText(t, x, y + 45);
    x += ctx.measureText(t).width;
  }
  ctx.textBaseline = "alphabetic";
}

export default function HistoriaDeportista({ d, fuentes }: { d: DeportistaCompleto; fuentes: Fuentes }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const faltan = [!d.foto && "la foto", !d.frase && "la frase", !d.instagram && "el Instagram", ![d.chip_1, d.chip_2, d.chip_3].every(Boolean) && "las 3 etiquetas"].filter(
    Boolean
  ) as string[];

  useEffect(() => {
    let vivo = true;
    (async () => {
      await Promise.all([
        document.fonts.load(`400 40px ${fuentes.condensada}`).catch(() => undefined),
        document.fonts.load(`700 40px ${fuentes.condensada}`).catch(() => undefined),
        document.fonts.load(`italic 300 40px ${fuentes.condensada}`).catch(() => undefined),
        document.fonts.load(`italic 800 40px ${fuentes.condensada}`).catch(() => undefined),
        document.fonts.load(`italic 400 40px ${fuentes.playfair}`).catch(() => undefined),
      ]);
      const [foto, logo] = await Promise.all([d.foto ? cargarImagen(d.foto) : Promise.resolve(null), cargarImagen("/wiigo-logo-blanco.png")]);
      const canvas = canvasRef.current;
      if (!vivo || !canvas) return;
      dibujar(canvas, d, fuentes, foto, logo);
      try {
        canvas.toBlob((b) => vivo && setArchivo(b ? new File([b], `wiigo-deportista-${d.nombre.toLowerCase()}.png`, { type: "image/png" }) : null), "image/png");
      } catch {
        // Una foto que el navegador no deja exportar: el botón queda apagado.
      }
    })();
    return () => {
      vivo = false;
    };
  }, [d, fuentes]);

  const descargar = useCallback(() => {
    if (!archivo) return;
    const url = URL.createObjectURL(archivo);
    const a = document.createElement("a");
    a.href = url;
    a.download = archivo.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setAviso("Listo: quedó en descargas. Subila a tu historia y guardala en la destacada «Deportistas».");
  }, [archivo]);

  const compartir = useCallback(async () => {
    if (!archivo) return;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [archivo] })) {
      try {
        await nav.share({ files: [archivo] });
      } catch {
        // Cerró el menú sin elegir: no pasa nada.
      }
    } else descargar();
  }, [archivo, descargar]);

  return (
    <div className="max-w-4xl">
      <Link href="/deportistas" className="text-sm font-semibold text-neutral-600 hover:underline">
        ‹ Deportistas
      </Link>
      <h1 className="text-2xl font-bold text-neutral-900 mt-2">Historia de {nombreCompleto(d)}</h1>
      <p className="text-sm text-neutral-500 mt-1 max-w-prose">
        La tarjeta para la destacada «Deportistas», con las mismas letras y colores que la de las nutricionistas. No lleva números ni nada que se venza: se
        cambia solo si hay una foto mejor.
      </p>
      {faltan.length > 0 && (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">Le falta {faltan.join(", ")}: cargalo en su ficha para que la historia quede completa.</p>
      )}
      <div className="mt-5 flex flex-wrap gap-6 items-start">
        <canvas ref={canvasRef} className="w-[320px] sm:w-[360px] rounded-[22px] shadow-xl bg-neutral-900" style={{ aspectRatio: "9 / 16" }} />
        <div className="grid gap-3 max-w-xs">
          <button type="button" className="rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40" disabled={!archivo} onClick={compartir}>
            Compartir (en el celular)
          </button>
          <button type="button" className="rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 disabled:opacity-40" disabled={!archivo} onClick={descargar}>
            Descargar la imagen
          </button>
          {aviso && <p className="text-sm text-emerald-700">{aviso}</p>}
          <p className="text-xs text-neutral-500">Tamaño de historia de Instagram: 1080 × 1920.</p>
        </div>
      </div>
    </div>
  );
}
