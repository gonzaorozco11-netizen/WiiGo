"use client";

// La tarjeta del deportista para la destacada «Deportistas» de Instagram
// (Gonzalo, 2026-12-04). Igual a la de las nutricionistas (la de Florencia Cutri):
// mismas letras en cada parte —Roboto Condensed en todo y Playfair Display
// cursiva en la pastilla de arriba— y mismos colores (salvia, crema, fondo casi
// negro, botón salvia con letra crema). La foto entera, oscurecida abajo; encima el
// deporte (siempre del mismo tamaño), el nombre, su frase, la línea en cursiva,
// 3 etiquetas, su @ y el botón. Nada que se venza: ni números, ni edad, ni team.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { esPorKm, nombreCompleto, type DeportistaCompleto } from "@/lib/deportistas";

type Fuentes = { condensada: string; playfair: string };

const W = 1080;
const H = 1920;
// La foto ocupa toda la historia, como la de Florencia (Gonzalo eligió esta, 4/12):
// se oscurece de a poco desde y=930 hasta negro puro en y=1720, igual que la de ella.
const ALTO_FOTO = H;
const OSCURO_DESDE = 930;
const OSCURO_HASTA = 1720;
const FONDO = "#000000";
// Medidas tomadas píxel por píxel de la historia de Florencia Cutri (4/12), en 1080 × 1920.
const M = {
  logo: { x: 80, y: 152, alto: 53 },
  pill: { derecha: 998, y: 136, alto: 82, padding: 58, anchoProfesionales: 227 },
  texto: 100,
  deporte: { tam: 48, espaciado: 4 },
  nombre: { tam: 84, renglon: 86 },
  frase: { tam: 46, renglon: 45, x: 131, barra: 103 },
  linea: 44,
  chip: { x: 92, tam: 38, alto: 61, padding: 32, separacion: 22, borde: 2.5 },
  arroba: 50,
  boton: { x: 82, abajo: 1836, alto: 84, tam: 38 },
  // Espacios entre líneas de base, de abajo hacia arriba.
  espacios: { arrobaABoton: 84, chipsAArroba: 81, lineaAChips: 34, fraseALinea: 90, nombreAFrase: 82, deporteANombre: 126 },
};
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

  // La foto en toda la historia, recortada hacia donde está él.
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
  g = ctx.createLinearGradient(0, OSCURO_DESDE, 0, OSCURO_HASTA);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,1)");
  ctx.fillStyle = g;
  ctx.fillRect(0, OSCURO_DESDE, W, OSCURO_HASTA - OSCURO_DESDE);
  ctx.fillStyle = FONDO;
  ctx.fillRect(0, OSCURO_HASTA, W, H - OSCURO_HASTA);

  // Arriba: el logo y la pastilla «Deportistas», en el lugar y del tamaño de «Profesionales».
  if (logo) ctx.drawImage(logo, M.logo.x, M.logo.y, (logo.width / logo.height) * M.logo.alto, M.logo.alto);
  ctx.font = `italic 400 100px ${f.playfair}`;
  const tamPill = (100 * M.pill.anchoProfesionales) / ctx.measureText("Profesionales").width;
  ctx.font = `italic 400 ${tamPill}px ${f.playfair}`;
  const anchoPill = ctx.measureText("Deportistas").width + M.pill.padding * 2;
  ctx.fillStyle = "#2b2b2b";
  ctx.beginPath();
  ctx.roundRect(M.pill.derecha - anchoPill, M.pill.y, anchoPill, M.pill.alto, M.pill.alto / 2);
  ctx.fill();
  ctx.fillStyle = CREMA;
  ctx.textBaseline = "middle";
  ctx.fillText("Deportistas", M.pill.derecha - anchoPill + M.pill.padding, M.pill.y + M.pill.alto / 2 + 3);
  ctx.textBaseline = "alphabetic";

  // Abajo: se apoya en el botón y sube, con los mismos espacios que la de Florencia.
  ctx.font = `700 ${M.nombre.tam}px ${RC}`;
  const nombre = renglones(ctx, nombreCompleto(d), W - M.texto * 2).slice(0, 2);
  ctx.font = `400 ${M.frase.tam}px ${RC}`;
  const frase = d.frase ? renglones(ctx, d.frase, W - M.frase.x - M.texto).slice(0, 3) : [];
  ctx.font = `400 ${M.chip.tam}px ${RC}`;
  const chips = [d.chip_1, d.chip_2, d.chip_3].filter(Boolean) as string[];
  const filasChips: { texto: string; ancho: number }[][] = [[]];
  let usado = 0;
  for (const c of chips) {
    const a = ctx.measureText(c).width + M.chip.padding * 2;
    if (usado + a > W - M.chip.x * 2 && filasChips[filasChips.length - 1].length) {
      filasChips.push([]);
      usado = 0;
    }
    filasChips[filasChips.length - 1].push({ texto: c, ancho: a });
    usado += a + M.chip.separacion;
  }
  const arroba = d.instagram ? `@${d.instagram}` : null;

  const botonY = M.boton.abajo - M.boton.alto;
  let y = botonY;
  const arrobaY = arroba ? (y -= M.espacios.arrobaABoton) : null;
  if (chips.length) y -= M.espacios.chipsAArroba;
  const chipsArriba = chips.length ? (y -= filasChips.length * M.chip.alto + (filasChips.length - 1) * 14) : null;
  const lineaY = d.linea ? (y -= chips.length ? M.espacios.lineaAChips : M.espacios.chipsAArroba) : null;
  const fraseUltima = frase.length ? (y -= M.espacios.fraseALinea) : null;
  const frasePrimera = frase.length ? (y -= (frase.length - 1) * M.frase.renglon) : null;
  y -= M.espacios.nombreAFrase;
  const nombrePrimero = (y -= (nombre.length - 1) * M.nombre.renglon);
  const deporteY = nombrePrimero - M.espacios.deporteANombre;

  // Deporte: siempre del mismo tamaño, espaciado y color salvia (como «NUTRICIONISTA»).
  ctx.font = `700 ${M.deporte.tam}px ${RC}`;
  espaciado(ctx, M.deporte.espaciado);
  ctx.fillStyle = SALVIA;
  // Sombra suave para que se lea sobre fotos claras (judogi blanco, 12/12).
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.9)";
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 2;
  // Dos pasadas: la sombra se suma y queda un halo oscuro detrás de las letras.
  ctx.fillText(d.deporte.toUpperCase(), M.texto, deporteY);
  ctx.fillText(d.deporte.toUpperCase(), M.texto, deporteY);
  ctx.restore();
  espaciado(ctx, 0);

  ctx.font = `700 ${M.nombre.tam}px ${RC}`;
  ctx.fillStyle = CREMA;
  nombre.forEach((r, i) => ctx.fillText(r, M.texto - 4, nombrePrimero + i * M.nombre.renglon));

  if (frasePrimera !== null && fraseUltima !== null) {
    ctx.fillStyle = "rgba(246,242,230,.55)";
    ctx.fillRect(M.frase.barra, frasePrimera - 36, 4, fraseUltima - frasePrimera + 48);
    ctx.font = `400 ${M.frase.tam}px ${RC}`;
    ctx.fillStyle = CREMA;
    frase.forEach((r, i) => ctx.fillText(r, M.frase.x, frasePrimera + i * M.frase.renglon));
  }

  if (lineaY !== null && d.linea) {
    ctx.font = `italic 300 ${M.linea}px ${RC}`;
    ctx.fillStyle = CREMA;
    ctx.fillText(d.linea, M.texto + 4, lineaY);
  }

  if (chipsArriba !== null) {
    ctx.font = `400 ${M.chip.tam}px ${RC}`;
    ctx.lineWidth = M.chip.borde;
    ctx.strokeStyle = CREMA;
    ctx.fillStyle = CREMA;
    ctx.textBaseline = "middle";
    filasChips.forEach((fila, k) => {
      let x = M.chip.x;
      const yy = chipsArriba + k * (M.chip.alto + 14);
      for (const c of fila) {
        ctx.beginPath();
        ctx.roundRect(x, yy, c.ancho, M.chip.alto, M.chip.alto / 2);
        ctx.stroke();
        ctx.fillText(c.texto, x + M.chip.padding, yy + M.chip.alto / 2 + 1);
        x += c.ancho + M.chip.separacion;
      }
    });
    ctx.textBaseline = "alphabetic";
  }

  if (arroba && arrobaY !== null) {
    ctx.font = `italic 800 ${M.arroba}px ${RC}`;
    ctx.fillStyle = CREMA;
    const a = ctx.measureText(arroba).width;
    ctx.fillText(arroba, (W - a) / 2, arrobaY);
    ctx.fillRect((W - a) / 2, arrobaY + 7, a, 4);
  }

  // El botón: salvia con letra crema, como en la de las nutris.
  ctx.fillStyle = BOTON;
  ctx.beginPath();
  ctx.roundRect(M.boton.x, botonY, W - M.boton.x * 2, M.boton.alto, M.boton.alto / 2);
  ctx.fill();
  ctx.fillStyle = CREMA;
  ctx.textBaseline = "middle";
  const partes: [string, string][] = [
    // Sin «Conocelo/Conocela»: sirve igual para deportistas mujeres y varones (Celeste, 15/12).
    [`Mirá sus ${esPorKm(d.carreras) ? "carreras" : "competencias"} en `, "400"],
    ["wiigo.com.ar", "700"],
    [" — Deportistas", "400"],
  ];
  const medir = (tam: number) =>
    partes.reduce((s, [t, peso]) => {
      ctx.font = `${peso} ${tam}px ${RC}`;
      return s + ctx.measureText(t).width;
    }, 0);
  let tam = M.boton.tam;
  while (medir(tam) > W - M.boton.x * 2 - 56 && tam > 28) tam--;
  let x = (W - medir(tam)) / 2;
  for (const [t, peso] of partes) {
    ctx.font = `${peso} ${tam}px ${RC}`;
    ctx.fillText(t, x, botonY + M.boton.alto / 2 + 1);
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
