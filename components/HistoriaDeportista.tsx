"use client";

// La tarjeta del deportista para la destacada «Deportistas» de Instagram
// (Gonzalo, 2026-12-04). Mismo molde que la de las nutricionistas y para todos
// igual: foto arriba sin letras encima; abajo el deporte (letra chica, siempre
// del mismo tamaño), el nombre, su frase, la línea en cursiva, 3 etiquetas, su @
// y el botón a wiigo.com.ar. Nada que se venza: ni números, ni edad, ni team.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { nombreCompleto, type DeportistaCompleto } from "@/lib/deportistas";

type Fuentes = { anton: string; figtree: string; caslon: string };

const W = 1080;
const H = 1920;
const ALTO_FOTO = Math.round(H * 0.69);
const MARGEN = 60;
const FONDO = "#0e100b";
const SALVIA = "#c9cfa8";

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
  g = ctx.createLinearGradient(0, ALTO_FOTO - 240, 0, ALTO_FOTO + 2);
  g.addColorStop(0, "rgba(14,16,11,0)");
  g.addColorStop(0.75, "rgba(14,16,11,.88)");
  g.addColorStop(1, FONDO);
  ctx.fillStyle = g;
  ctx.fillRect(0, ALTO_FOTO - 240, W, 242);

  // Arriba: el logo y la pastilla «Deportistas».
  if (logo) {
    const alto = 70;
    ctx.drawImage(logo, 54, 86, (logo.width / logo.height) * alto, alto);
  }
  ctx.font = `italic 400 54px ${f.caslon}`;
  const anchoPill = ctx.measureText("Deportistas").width + 84;
  ctx.fillStyle = "#2b2e27";
  ctx.beginPath();
  ctx.roundRect(W - 54 - anchoPill, 70, anchoPill, 100, 50);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText("Deportistas", W - 54 - anchoPill + 42, 122);

  // Abajo: se mide todo primero y se apoya contra el borde de abajo.
  const ancho = W - MARGEN * 2;
  ctx.textBaseline = "alphabetic";
  ctx.font = `400 104px ${f.anton}`;
  const nombre = renglones(ctx, nombreCompleto(d), ancho).slice(0, 2);
  ctx.font = `600 44px ${f.figtree}`;
  const frase = d.frase ? renglones(ctx, d.frase, ancho - 32).slice(0, 3) : [];
  ctx.font = `600 33px ${f.figtree}`;
  const chips = [d.chip_1, d.chip_2, d.chip_3].filter(Boolean) as string[];
  const filasChips: { texto: string; ancho: number }[][] = [[]];
  let usado = 0;
  for (const c of chips) {
    const a = ctx.measureText(c).width + 52;
    if (usado + a > ancho && filasChips[filasChips.length - 1].length) {
      filasChips.push([]);
      usado = 0;
    }
    filasChips[filasChips.length - 1].push({ texto: c, ancho: a });
    usado += a + 14;
  }
  const arroba = d.instagram ? `@${d.instagram}` : null;

  const alto =
    40 + 22 + // deporte
    nombre.length * 104 + 18 +
    (frase.length ? frase.length * 54 + 18 : 0) +
    (d.linea ? 44 + 22 : 0) +
    (chips.length ? filasChips.length * 70 + 14 : 0) +
    (arroba ? 50 + 30 : 0) +
    96;
  let y = Math.max(ALTO_FOTO - 80, H - 64 - alto);

  // Deporte: letra chica, siempre igual.
  ctx.font = `700 39px ${f.figtree}`;
  espaciado(ctx, 6);
  ctx.fillStyle = SALVIA;
  y += 40;
  ctx.fillText(d.deporte.toUpperCase(), MARGEN, y);
  espaciado(ctx, 0);
  y += 22;

  ctx.font = `400 104px ${f.anton}`;
  ctx.fillStyle = "#fff";
  for (const r of nombre) {
    y += 104;
    ctx.fillText(r, MARGEN, y - 8);
  }
  y += 18;

  if (frase.length) {
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.fillRect(MARGEN, y + 6, 7, frase.length * 54 - 4);
    ctx.font = `600 44px ${f.figtree}`;
    ctx.fillStyle = "#fff";
    for (const r of frase) {
      y += 54;
      ctx.fillText(r, MARGEN + 30, y - 8);
    }
    y += 18;
  }

  if (d.linea) {
    ctx.font = `italic 400 42px ${f.caslon}`;
    ctx.fillStyle = "rgba(255,255,255,.9)";
    y += 44;
    ctx.fillText(d.linea, MARGEN, y - 6);
    y += 22;
  }

  if (chips.length) {
    ctx.font = `600 33px ${f.figtree}`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    for (const fila of filasChips) {
      let x = MARGEN;
      for (const c of fila) {
        ctx.beginPath();
        ctx.roundRect(x, y, c.ancho, 58, 29);
        ctx.stroke();
        ctx.fillText(c.texto, x + 26, y + 30);
        x += c.ancho + 14;
      }
      y += 70;
    }
    ctx.textBaseline = "alphabetic";
    y += 14;
  }

  if (arroba) {
    ctx.font = `800 46px ${f.figtree}`;
    ctx.fillStyle = "#fff";
    const a = ctx.measureText(arroba).width;
    y += 50;
    ctx.fillText(arroba, (W - a) / 2, y - 6);
    ctx.fillRect((W - a) / 2, y + 4, a, 4);
    y += 30;
  }

  // El botón.
  ctx.fillStyle = SALVIA;
  ctx.beginPath();
  ctx.roundRect(MARGEN, y, ancho, 92, 46);
  ctx.fill();
  ctx.fillStyle = "#2b3024";
  ctx.textBaseline = "middle";
  const partes: [string, string][] = [
    ["Conocelo y mirá sus carreras en ", "600"],
    ["wiigo.com.ar", "800"],
  ];
  const medir = (tam: number) =>
    partes.reduce((s, [t, peso]) => {
      ctx.font = `${peso} ${tam}px ${f.figtree}`;
      return s + ctx.measureText(t).width;
    }, 0);
  let tam = 36;
  while (medir(tam) > ancho - 60 && tam > 26) tam--;
  let x = (W - medir(tam)) / 2;
  for (const [t, peso] of partes) {
    ctx.font = `${peso} ${tam}px ${f.figtree}`;
    ctx.fillText(t, x, y + 47);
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
        document.fonts.load(`400 40px ${fuentes.anton}`).catch(() => undefined),
        document.fonts.load(`600 40px ${fuentes.figtree}`).catch(() => undefined),
        document.fonts.load(`800 40px ${fuentes.figtree}`).catch(() => undefined),
        document.fonts.load(`italic 400 40px ${fuentes.caslon}`).catch(() => undefined),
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
        La tarjeta para la destacada «Deportistas». No lleva números ni nada que se venza: se cambia solo si hay una foto mejor. Sus carreras se actualizan
        en la pantalla del local.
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
