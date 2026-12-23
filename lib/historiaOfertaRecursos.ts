import "server-only";
// Lo que necesita la historia de una oferta (lib/historiaOfertaDiseno.tsx): las letras,
// los fondos con textura y la «w» (en assets/historias), y la foto del producto sin el
// fondo blanco, recortada para que quede centrada.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Imagen, Recursos } from "@/lib/historiaOfertaDiseno";

const CARPETA = join(process.cwd(), "assets", "historias");
const leer = (archivo: string) => readFile(join(CARPETA, archivo));
const dataUrl = (b: Buffer, tipo: string) => `data:${tipo};base64,${b.toString("base64")}`;

let cache: Promise<{ recursos: Recursos; fuentes: { name: string; data: Buffer; weight: 500 | 600 | 700 | 800 | 400; style: "normal" | "italic" }[] }> | null = null;

export function recursosHistoria() {
  cache ??= (async () => {
    const [salvia, carbon, cemento, claro, oscuro, wSalvia, logo, f500, f600, f700, f800, serif] = await Promise.all([
      leer("fondo-salvia.jpg"),
      leer("fondo-carbon.jpg"),
      leer("fondo-cemento.jpg"),
      leer("w-claro.png"),
      leer("w-oscuro.png"),
      leer("w-salvia.png"),
      leer("logo-negro.png"),
      leer("barlow-condensed-500.ttf"),
      leer("barlow-condensed-600.ttf"),
      leer("barlow-condensed-700.ttf"),
      leer("barlow-condensed-800.ttf"),
      leer("instrument-serif-italic.ttf"),
    ]);
    const mLogo = await sharp(logo).metadata();
    return {
      recursos: {
        fondo: { salvia: dataUrl(salvia, "image/jpeg"), carbon: dataUrl(carbon, "image/jpeg"), cemento: dataUrl(cemento, "image/jpeg") },
        w: { claro: dataUrl(claro, "image/png"), oscuro: dataUrl(oscuro, "image/png"), salvia: dataUrl(wSalvia, "image/png") },
        logoNegro: { src: dataUrl(logo, "image/png"), w: mLogo.width ?? 400, h: mLogo.height ?? 120 },
      },
      fuentes: [
        { name: "Barlow Condensed", data: f500, weight: 500, style: "normal" },
        { name: "Barlow Condensed", data: f600, weight: 600, style: "normal" },
        { name: "Barlow Condensed", data: f700, weight: 700, style: "normal" },
        { name: "Barlow Condensed", data: f800, weight: 800, style: "normal" },
        { name: "Instrument Serif", data: serif, weight: 400, style: "italic" },
      ],
    };
  })();
  cache.catch(() => (cache = null));
  return cache;
}

async function bajar(url: string): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * La foto sin el fondo: se borra el blanco que toca los bordes (relleno desde afuera, así no
 * se come lo blanco del paquete) y se recorta lo vacío para que el producto quede centrado.
 * Conservador a propósito: mejor que quede un poco de fondo a que se borre el paquete.
 */
export async function fotoSinFondo(url: string | null): Promise<Imagen | null> {
  if (!url) return null;
  const buf = await bajar(url);
  if (!buf) return null;
  try {
    const { data, info } = await sharp(buf).resize(900, 900, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    // Si la foto ya viene sin fondo (transparente en las esquinas), se usa tal cual: el borrado
    // de abajo, que entra desde el borde, seguía de largo por lo transparente y se comía lo
    // blanco y gris del envase (Gonzalo, 23/12: los chips Alpino, la pasta de maní).
    const alfa = (x: number, y: number) => data[(y * W + x) * 4 + 3];
    const esquinas = [alfa(0, 0), alfa(W - 1, 0), alfa(0, H - 1), alfa(W - 1, H - 1)].filter((a) => a < 40).length;
    if (esquinas >= 3) {
      const recortado = await sharp(buf).resize(900, 900, { fit: "inside" }).ensureAlpha().trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
      return { src: dataUrl(recortado.data, "image/png"), w: recortado.info.width, h: recortado.info.height };
    }
    // El color del fondo sale del borde de la foto (algunas no son blanco puro, sino gris claro).
    const borde: number[][] = [];
    for (let x = 0; x < W; x += 7) borde.push([x, 0], [x, H - 1]);
    for (let y = 0; y < H; y += 7) borde.push([0, y], [W - 1, y]);
    const claros = borde
      .map(([x, y]) => (y * W + x) * 4)
      .filter((k) => data[k + 3] > 200 && Math.min(data[k], data[k + 1], data[k + 2]) > 200)
      .map((k) => (data[k] + data[k + 1] + data[k + 2]) / 3)
      .sort((a, b) => a - b);
    const tono = claros.length ? claros[Math.floor(claros.length / 2)] : 255;
    const fondo = (i: number) => {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
      const mn = Math.min(r, g, b);
      const mx = Math.max(r, g, b);
      return a < 20 || (mx - mn < 14 && Math.abs((r + g + b) / 3 - tono) < 13) || (mn > 246 && mx - mn < 10);
    };
    const visto = new Uint8Array(W * H);
    const pila: number[] = [];
    for (let x = 0; x < W; x++) pila.push(x, (H - 1) * W + x);
    for (let y = 0; y < H; y++) pila.push(y * W, y * W + W - 1);
    while (pila.length) {
      const i = pila.pop()!;
      if (visto[i] || !fondo(i)) continue;
      visto[i] = 1;
      const x = i % W, y = (i / W) | 0;
      if (x > 0) pila.push(i - 1);
      if (x < W - 1) pila.push(i + 1);
      if (y > 0) pila.push(i - W);
      if (y < H - 1) pila.push(i + W);
    }
    // Las sombras grises (la de la vianda, la franja del serum): se siguen borrando desde el
    // fondo mientras el gris cambie de a poquito. El contorno del producto es un salto
    // brusco, así que ahí se frena y no se come un paquete plateado.
    const luz = (i: number) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
    const gris = (i: number) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) - Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < 16;
    // Si se llevó buena parte de lo que quedaba, no era una sombra: era el producto (un
    // paquete plateado). En ese caso se deshace y queda solo el primer recorte.
    const sombra = Uint8Array.from(visto);
    const cola: number[] = [];
    let producto = 0;
    for (let i = 0; i < W * H; i++) if (visto[i]) cola.push(i); else producto++;
    let sacados = 0;
    while (cola.length) {
      const i = cola.pop()!;
      const x = i % W, y = (i / W) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
        if (j < 0 || sombra[j] || !gris(j) || luz(j) < 120 || Math.abs(luz(j) - luz(i)) > 3) continue;
        sombra[j] = 1;
        sacados++;
        cola.push(j);
      }
    }
    if (process.env.HISTORIA_DEBUG) console.log("sombra", (sacados / Math.max(1, producto)).toFixed(2));
    if (sacados < producto * 0.45) visto.set(sombra);
    for (let i = 0; i < W * H; i++) {
      if (visto[i]) {
        data[i * 4 + 3] = 0;
        continue;
      }
      const x = i % W, y = (i / W) | 0;
      const toca = (x > 0 && visto[i - 1]) || (x < W - 1 && visto[i + 1]) || (y > 0 && visto[i - W]) || (y < H - 1 && visto[i + W]);
      if (toca) data[i * 4 + 3] = Math.min(data[i * 4 + 3], 150);
    }
    const limpio = await sharp(data, { raw: info }).png().toBuffer();
    const recortado = await sharp(limpio).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
    return { src: dataUrl(recortado.data, "image/png"), w: recortado.info.width, h: recortado.info.height };
  } catch {
    return null;
  }
}

/** El logo de la marca, cuadrado, para el sticker. */
export async function logoMarca(url: string | null): Promise<Imagen | null> {
  if (!url) return null;
  const buf = await bajar(url);
  if (!buf) return null;
  try {
    const png = await sharp(buf).resize(400, 400, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
    return { src: dataUrl(png, "image/png"), w: 400, h: 400 };
  } catch {
    return null;
  }
}
