// Dibuja las 8 historias de Instagram en un <canvas> de 1080 × 1920
// (Gonzalo, 2026-11-28). Corre en el celular del cliente: así no gasta
// servidor, las fotos .webp se leen solas y el «multiply» borra el fondo
// blanco de cada foto sobre el papel de cada formato.
//
// Las medidas salen de la maqueta aprobada (389 × 691): se dibuja en esa
// escala y el canvas se agranda solo. Solo los colores de la marca: carbón,
// salvia, niebla y gris. Todas llevan el logo, «Estaciones de Bienestar», la
// dirección, @wiigo.arg y el N.º de compra (con eso se la reconoce cuando
// llega la mención).
import type { ClaveFormato, DatosHistoria } from "@/lib/historiasFormatos";

export const ANCHO = 1080;
export const ALTO = 1920;
const ESCALA = ANCHO / 389;

export type Fuentes = { anton: string; figtree: string; caslon: string; mono: string; caveat: string };
/** Una foto de producto ya recortada (sin el margen blanco), o la original si no se pudo. */
export type Foto = HTMLImageElement | HTMLCanvasElement;
export type Imagenes = { productos: Foto[]; logoNegro: HTMLImageElement | null; logoBlanco: HTMLImageElement | null };

const medidas = (f: Foto) => (f instanceof HTMLImageElement ? [f.naturalWidth, f.naturalHeight] : [f.width, f.height]);

/**
 * Las fotos que ya vienen sin fondo (transparentes). Esas se dibujan tal cual:
 * con «multiply» lo blanco del envase tomaba el color de la historia y quedaba
 * como agujereado (Gonzalo, 23/12: los chips Alpino, la pasta de maní). Las que
 * traen fondo blanco siguen con «multiply», que es lo que les borra el fondo.
 */
const sinFondo = new WeakSet<Foto>();

/**
 * Le saca a la foto el margen blanco (las del catálogo vienen en un cuadrado
 * blanco de 1000 px con el producto al medio). Así cada producto se acomoda
 * justo en su lugar y nunca pisa las letras (Gonzalo, 28/11).
 */
export function recortarFoto(img: HTMLImageElement): Foto {
  try {
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const k = Math.min(1, 240 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    const cx = c.getContext("2d", { willReadFrequently: true });
    if (!cx) return img;
    cx.drawImage(img, 0, 0, cw, ch);
    const px = cx.getImageData(0, 0, cw, ch).data;
    // Sin fondo: al menos 3 de las 4 esquinas transparentes.
    const alfa = (x: number, y: number) => px[(y * cw + x) * 4 + 3];
    const transparente = [alfa(0, 0), alfa(cw - 1, 0), alfa(0, ch - 1), alfa(cw - 1, ch - 1)].filter((a) => a < 40).length >= 3;
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4;
        if (px[i + 3] > 20 && (px[i] < 236 || px[i + 1] < 236 || px[i + 2] < 236)) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (transparente) sinFondo.add(img);
    if (x1 < x0 || y1 < y0) return img;
    const m = 2; // un poquito de aire
    const sx = Math.max(0, (x0 - m) / k);
    const sy = Math.max(0, (y0 - m) / k);
    const sw = Math.min(w, (x1 + m + 1) / k) - sx;
    const sh = Math.min(h, (y1 + m + 1) / k) - sy;
    const r = Math.min(1, 900 / Math.max(sw, sh));
    const out = document.createElement("canvas");
    out.width = Math.round(sw * r);
    out.height = Math.round(sh * r);
    out.getContext("2d")?.drawImage(img, sx, sy, sw, sh, 0, 0, out.width, out.height);
    if (transparente) sinFondo.add(out);
    return out;
  } catch {
    return img; // una foto que el navegador no deja leer: va entera
  }
}

const C = {
  carbon: "#2d2d2d",
  gris: "#a8a8a8",
  niebla: "#ededed",
  salvia: "#b6bca2",
  salviaO: "#8e957a",
  salviaOO: "#6f7a62",
  papel: "#fafaf7",
  tinta2: "#555555",
};

type Ctx = CanvasRenderingContext2D;
type OpcTexto = { size: number; fam: string; weight?: string | number; italic?: boolean; color?: string; align?: CanvasTextAlign; spacing?: number };

function fuente(ctx: Ctx, o: OpcTexto) {
  ctx.font = `${o.italic ? "italic " : ""}${o.weight ?? 400} ${o.size}px ${o.fam}`;
}

/** Texto en una línea; `spacing` separa letra por letra (las etiquetas en mono). */
function texto(ctx: Ctx, s: string, x: number, y: number, o: OpcTexto) {
  fuente(ctx, o);
  ctx.fillStyle = o.color ?? C.carbon;
  const sp = o.spacing ?? 0;
  if (!sp) {
    ctx.textAlign = o.align ?? "left";
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  }
  const letras = [...s];
  const ancho = letras.reduce((a, l) => a + ctx.measureText(l).width, 0) + sp * (letras.length - 1);
  let cx = o.align === "center" ? x - ancho / 2 : o.align === "right" ? x - ancho : x;
  ctx.textAlign = "left";
  for (const l of letras) {
    ctx.fillText(l, cx, y);
    cx += ctx.measureText(l).width + sp;
  }
  return ancho;
}

function medir(ctx: Ctx, s: string, o: OpcTexto) {
  fuente(ctx, o);
  return ctx.measureText(s).width;
}

/** Parte un texto en renglones que entren en `max`. */
function renglones(ctx: Ctx, s: string, max: number, o: OpcTexto) {
  fuente(ctx, o);
  const salida: string[] = [];
  let linea = "";
  for (const p of s.split(/\s+/)) {
    const prueba = linea ? `${linea} ${p}` : p;
    if (ctx.measureText(prueba).width > max && linea) {
      salida.push(linea);
      linea = p;
    } else linea = prueba;
  }
  if (linea) salida.push(linea);
  return salida;
}

/** Varios renglones; devuelve dónde terminó (la base del último). */
function parrafo(ctx: Ctx, s: string, x: number, y: number, max: number, alto: number, o: OpcTexto, tope = 9) {
  const ls = renglones(ctx, s, max, o).slice(0, tope);
  ls.forEach((l, i) => texto(ctx, l, x, y + i * alto, o));
  return y + (ls.length - 1) * alto;
}

function caja(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function sombra(ctx: Ctx, blur: number, dy: number, alfa: number) {
  ctx.shadowColor = `rgba(0,0,0,${alfa})`;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = dy;
}
function sinSombra(ctx: Ctx) {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function girado(ctx: Ctx, cx: number, cy: number, grados: number, dibujar: () => void) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((grados * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  dibujar();
  ctx.restore();
}

function linea(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, ancho = 1, guiones: number[] = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = ancho;
  ctx.setLineDash(guiones);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Una foto de producto metida entera en su lugar (x, y, w, h), apoyada abajo y
 * centrada; si la foto trae fondo blanco, desaparece sobre el papel (multiply). Si va
 * girada, se achica un poco para que las puntas no se salgan del lugar.
 */
function foto(ctx: Ctx, img: Foto, x: number, y: number, w: number, h: number, grados = 0) {
  const [iw, ih] = medidas(img);
  const k = Math.min(w / (iw || 1), h / (ih || 1)) * (grados ? 0.92 : 1);
  const dw = iw * k;
  const dh = ih * k;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) - (grados ? h * 0.03 : 0);
  girado(ctx, dx + dw / 2, dy + dh / 2, grados, () => {
    ctx.globalCompositeOperation = sinFondo.has(img) ? "source-over" : "multiply";
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.globalCompositeOperation = "source-over";
  });
}

/**
 * 1, 2 o 3 productos dentro de un recuadro, sin salirse nunca de él: así no
 * tocan las letras de alrededor. En fila si el recuadro es ancho; si es
 * angosto, dos arriba y uno adelante.
 */
function productos(ctx: Ctx, imgs: Foto[], x: number, y: number, w: number, h: number, recorte?: [number, number, number, number]) {
  if (recorte) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(...recorte);
    ctx.clip();
    productos(ctx, imgs, x, y, w, h);
    ctx.restore();
    return;
  }
  const n = Math.min(imgs.length, 3);
  if (n === 1) {
    foto(ctx, imgs[0], x, y, w, h);
    return;
  }
  const giros = [-4, 4, -3];
  if (n === 2 || w / h >= 1.4) {
    const hueco = w * 0.04;
    const ancho = (w - hueco * (n - 1)) / n;
    for (let i = 0; i < n; i++) foto(ctx, imgs[i], x + i * (ancho + hueco), y, ancho, h, giros[i]);
    return;
  }
  foto(ctx, imgs[0], x, y, w * 0.48, h * 0.52, -4);
  foto(ctx, imgs[1], x + w * 0.52, y, w * 0.48, h * 0.52, 4);
  foto(ctx, imgs[2], x + w * 0.22, y + h * 0.5, w * 0.56, h * 0.5);
}

function logo(ctx: Ctx, img: HTMLImageElement | null, cx: number, y: number, alto: number, alinear: "center" | "left" = "center") {
  if (!img) return;
  const w = (alto * img.naturalWidth) / (img.naturalHeight || 1);
  ctx.drawImage(img, alinear === "center" ? cx - w / 2 : cx, y, w, alto);
}

function arroba(ctx: Ctx, F: Fuentes, color: string, y = 655) {
  texto(ctx, "@wiigo.arg", 194.5, y, { size: 14, fam: F.figtree, weight: 800, color, align: "center" });
}

function sello(ctx: Ctx, F: Fuentes, cx: number, cy: number, r: number, grados: number, lineas: string[], o: { color: string; tam: number; relleno?: string }) {
  girado(ctx, cx, cy, grados, () => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (o.relleno) {
      ctx.fillStyle = o.relleno;
      ctx.fill();
    }
    ctx.strokeStyle = o.color;
    ctx.lineWidth = r > 50 ? 4 : 3;
    ctx.globalAlpha = 0.9;
    ctx.stroke();
    const alto = o.tam * 1.05;
    lineas.forEach((l, i) => texto(ctx, l.toUpperCase(), cx, cy + o.tam * 0.38 + (i - (lineas.length - 1) / 2) * alto, { size: o.tam, fam: F.anton, color: o.color, align: "center" }));
    ctx.globalAlpha = 1;
  });
}

const numeroDe = (d: DatosHistoria) => `N.º ${d.numero}`;

/* ============================ los 8 formatos ============================ */

function prontuario(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.niebla;
  ctx.fillRect(0, 0, 389, 691);
  ctx.fillStyle = "rgba(45,45,45,.2)";
  for (let y = 33; y < 691; y += 35) ctx.fillRect(0, y, 389, 2);
  logo(ctx, I.logoNegro, 194.5, 34, 26);
  [["1,80", 318], ["1,70", 388], ["1,60", 458]].forEach(([t, y]) => texto(ctx, t as string, 377, y as number, { size: 11, fam: F.mono, weight: 700, color: "#7a7a7a", align: "right" }));
  texto(ctx, "ME", 194.5, 142, { size: 70, fam: F.anton, align: "center" });
  texto(ctx, "AGARRARON", 194.5, 204, { size: 70, fam: F.anton, align: "center" });
  texto(ctx, "en una Estación de Bienestar", 194.5, 236, { size: 22, fam: F.caslon, italic: true, align: "center" });
  productos(ctx, I.productos, 50, 258, 290, 184);

  sombra(ctx, 22, 10, 0.3);
  ctx.fillStyle = C.carbon;
  ctx.fillRect(46, 452, 297, 78);
  sinSombra(ctx);
  texto(ctx, "WIIGO · ESTACIONES DE BIENESTAR", 62, 476, { size: 17, fam: F.anton, color: C.salvia, spacing: 1 });
  const m = { size: 11.5, fam: F.mono, weight: 600, color: C.niebla };
  texto(ctx, `CASO ${numeroDe(d)}`, 62, 498, m);
  texto(ctx, d.fecha.replace(/\//g, "·"), 327, 498, { ...m, align: "right" });
  texto(ctx, "ARÍSTIDES VILLANUEVA 256", 62, 516, m);
  texto(ctx, "MZA", 327, 516, { ...m, align: "right" });

  const o = { size: 15, fam: F.figtree, weight: 800 };
  const l1 = "Delito: entrar por una barrita";
  const l2 = "y salir con todo esto 🙋";
  const w = Math.max(medir(ctx, l1, o), medir(ctx, l2, o)) + 22;
  girado(ctx, 194.5, 598, -1.5, () => {
    ctx.fillStyle = C.salvia;
    ctx.fillRect(194.5 - w / 2, 574, w, 48);
    texto(ctx, l1, 194.5, 594, { ...o, align: "center" });
    texto(ctx, l2, 194.5, 613, { ...o, align: "center" });
  });
  arroba(ctx, F, C.carbon);
}

function llegando(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = "#dfe2d6";
  ctx.fillRect(0, 0, 389, 691);
  ctx.fillStyle = C.niebla;
  ctx.fillRect(0, 0, 389, 212);
  ctx.fillStyle = C.salvia;
  ctx.beginPath();
  ctx.arc(318, 150, 18, 0, Math.PI * 2);
  ctx.fill();
  const poli = (pts: number[], color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fill();
  };
  poli([0, 214, 0, 182, 34, 150, 62, 170, 104, 124, 146, 168, 178, 142, 214, 176, 256, 120, 296, 164, 334, 140, 389, 172, 389, 214], C.salviaO);
  poli([0, 214, 0, 196, 50, 172, 88, 192, 130, 160, 170, 190, 226, 158, 270, 192, 318, 170, 389, 196, 389, 214], C.salviaOO);
  poli([104, 124, 93, 137, 99, 135, 104, 140, 109, 134, 115, 137], "#fff");
  poli([256, 120, 244, 134, 251, 132, 256, 137, 261, 131, 268, 135], "#fff");
  poli([178, 142, 170, 151, 178, 149, 186, 152], "#fff");
  texto(ctx, "LOS ANDES", 16, 206, { size: 8.5, fam: F.mono, weight: 700, color: C.niebla, spacing: 1.5 });
  // Parque San Martín
  ctx.fillStyle = C.salvia;
  ctx.beginPath();
  ctx.moveTo(0, 224);
  ctx.bezierCurveTo(40, 214, 74, 228, 92, 252);
  ctx.bezierCurveTo(110, 278, 98, 316, 70, 332);
  ctx.bezierCurveTo(44, 346, 14, 342, 0, 334);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = C.salviaO;
  for (const [x, y, r] of [[22, 246, 6], [46, 240, 5], [70, 262, 6], [30, 318, 5], [64, 310, 6]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  texto(ctx, "PARQUE", 12, 282, { size: 8.5, fam: F.mono, weight: 700, spacing: 1 });
  texto(ctx, "SAN MARTÍN", 12, 294, { size: 8.5, fam: F.mono, weight: 700, spacing: 1 });
  // Calles
  ctx.save();
  ctx.strokeStyle = C.papel;
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  for (const x of [112, 182, 252, 322]) {
    ctx.beginPath();
    ctx.moveTo(x, 222);
    ctx.lineTo(x, 470);
    ctx.stroke();
  }
  for (const y of [236, 296, 396]) {
    ctx.beginPath();
    ctx.moveTo(100, y);
    ctx.lineTo(389, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 0.13;
  texto(ctx, "MENDOZA", 196, 284, { size: 34, fam: F.anton, spacing: 2 });
  ctx.globalAlpha = 1;
  // Arístides Villanueva
  ctx.save();
  ctx.strokeStyle = C.carbon;
  ctx.lineWidth = 14;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(98, 352);
  ctx.lineTo(389, 336);
  ctx.stroke();
  ctx.restore();
  girado(ctx, 196, 349, -3.1, () => texto(ctx, "ARÍSTIDES VILLANUEVA", 196, 349, { size: 9.5, fam: F.anton, color: C.salvia, spacing: 1.8 }));
  // La ruta desde «vos»
  ctx.save();
  ctx.strokeStyle = C.carbon;
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.setLineDash([2, 9]);
  ctx.beginPath();
  ctx.moveTo(352, 432);
  ctx.bezierCurveTo(352, 404, 300, 406, 292, 380);
  ctx.bezierCurveTo(284, 360, 200, 372, 150, 350);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = C.papel;
  ctx.strokeStyle = C.carbon;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(352, 432, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  texto(ctx, "vos", 336, 420, { size: 10, fam: F.figtree, weight: 800, align: "right" });
  // El pin 256
  ctx.fillStyle = "rgba(45,45,45,.25)";
  ctx.beginPath();
  ctx.ellipse(150, 348, 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.carbon;
  ctx.beginPath();
  ctx.moveTo(150, 348);
  ctx.bezierCurveTo(126, 320, 118, 306, 118, 292);
  ctx.arc(150, 292, 32, Math.PI, 0);
  ctx.bezierCurveTo(182, 306, 174, 320, 150, 348);
  ctx.fill();
  ctx.fillStyle = C.salvia;
  ctx.beginPath();
  ctx.arc(150, 292, 23, 0, Math.PI * 2);
  ctx.fill();
  texto(ctx, "256", 150, 297, { size: 15, fam: F.anton, align: "center" });

  // El GPS
  sombra(ctx, 22, 10, 0.25);
  ctx.fillStyle = C.carbon;
  caja(ctx, 18, 36, 353, 84, 18);
  ctx.fill();
  sinSombra(ctx);
  ctx.fillStyle = C.salvia;
  caja(ctx, 32, 56, 44, 44, 12);
  ctx.fill();
  ctx.fillStyle = C.carbon;
  ctx.beginPath();
  ctx.moveTo(54, 66);
  ctx.lineTo(44, 90);
  ctx.lineTo(54, 85);
  ctx.lineTo(64, 90);
  ctx.closePath();
  ctx.fill();
  texto(ctx, "LLEGANDO A", 88, 58, { size: 10, fam: F.mono, weight: 700, color: C.gris, spacing: 1.6 });
  texto(ctx, "ESTACIÓN DE", 88, 83, { size: 23, fam: F.anton, color: C.salvia });
  texto(ctx, "BIENESTAR", 88, 107, { size: 23, fam: F.anton, color: C.salvia });
  texto(ctx, "2", 346, 84, { size: 30, fam: F.anton, color: C.niebla, align: "center" });
  texto(ctx, "MIN", 346, 100, { size: 9, fam: F.mono, weight: 700, color: C.niebla, align: "center", spacing: 1 });

  const rec = "Recalculando… desvío por la merienda 🍪";
  const ro = { size: 13, fam: F.figtree, weight: 800 };
  const rw = medir(ctx, rec, ro) + 26;
  girado(ctx, 194.5, 140, -2, () => {
    ctx.fillStyle = C.niebla;
    caja(ctx, 194.5 - rw / 2, 126, rw, 28, 14);
    ctx.fill();
    ctx.strokeStyle = C.carbon;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    texto(ctx, rec, 194.5, 145, { ...ro, align: "center" });
  });

  // El pasaje
  sombra(ctx, 24, 12, 0.18);
  ctx.fillStyle = C.salvia;
  caja(ctx, 18, 450, 353, 170, 16);
  ctx.fill();
  sinSombra(ctx);
  logo(ctx, I.logoNegro, 32, 461, 16, "left");
  texto(ctx, `PASE ${numeroDe(d)}`, 357, 473, { size: 9.5, fam: F.mono, weight: 700, align: "right", spacing: 1 });
  linea(ctx, 18, 484, 371, 484, "rgba(45,45,45,.35)", 2, [6, 5]);
  productos(ctx, I.productos, 28, 494, 120, 116);
  const et = { size: 8.5, fam: F.mono, weight: 700, color: "#55604a", spacing: 1.2 };
  const va = { size: 17, fam: F.anton };
  const celda = (x: number, y: number, label: string, valor: string) => {
    texto(ctx, label, x, y, et);
    parrafo(ctx, valor.toUpperCase(), x, y + 19, 100, 18, va, 2);
  };
  celda(160, 506, "NOMBRE", d.nombre ?? "Cliente WiiGo");
  celda(268, 506, "ANDÉN", "Arístides 256");
  celda(160, 556, "DESDE", "«Paso un toque»");
  celda(268, 556, "HASTA", "Salí con bolsa");
  arroba(ctx, F, C.carbon);
}

function receta(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.salvia;
  ctx.fillRect(0, 0, 389, 691);
  girado(ctx, 194.5, 336, 1.5, () => {
    sombra(ctx, 34, 18, 0.18);
    ctx.fillStyle = C.papel;
    ctx.fillRect(30, 56, 329, 561);
    sinSombra(ctx);
    logo(ctx, I.logoNegro, 52, 76, 26, "left");
    const m = { size: 9, fam: F.mono, weight: 700, align: "right" as const, spacing: 0.5 };
    texto(ctx, `RECETA ${numeroDe(d)}`, 337, 84, m);
    texto(ctx, "ARÍSTIDES VILLANUEVA 256", 337, 96, m);
    texto(ctx, "MENDOZA", 337, 108, m);
    linea(ctx, 52, 116, 337, 116, C.carbon, 1.5);
    texto(ctx, "Rx", 52, 176, { size: 60, fam: F.caslon, weight: 700, italic: true });
    texto(ctx, "PACIENTE:", 52, 202, { size: 12, fam: F.mono, weight: 600 });
    const nom = d.nombre ?? "Cliente WiiGo";
    const nw = texto(ctx, nom, 130, 202, { size: 22, fam: F.caslon, italic: true });
    linea(ctx, 124, 207, 136 + nw, 207, C.gris, 1);
    productos(ctx, I.productos, 60, 222, 269, 134);
    const tam = d.productos.length >= 3 ? 14.5 : 16.5;
    const alto = tam * 1.42;
    const o = { size: tam, fam: F.caslon, italic: true };
    let y = 380;
    // Una frase por tipo: dos barritas no repiten la indicación.
    for (const frase of [...new Set(d.productos.map((p) => p.frase))].slice(0, 3)) {
      const fin = parrafo(ctx, frase, 52, y, 285, alto, o, 2);
      linea(ctx, 52, fin + 6, 337, fin + 6, "#d6d6d0", 1);
      y = fin + alto + 4;
    }
    sello(ctx, F, 97, 552, 45, -14, ["Receta", "aprobada"], { color: C.salviaOO, tam: 13 });
    texto(ctx, "WiiGo", 285, 560, { size: 26, fam: F.caslon, italic: true, align: "center" });
    linea(ctx, 240, 568, 330, 568, C.carbon, 1);
    texto(ctx, "DR. BIENESTAR", 285, 584, { size: 9.5, fam: F.mono, weight: 700, align: "center", spacing: 1 });
  });
  arroba(ctx, F, C.carbon, 652);
}

function multa(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.carbon;
  ctx.fillRect(0, 0, 389, 691);
  girado(ctx, 194.5, 327, -1.5, () => {
    sombra(ctx, 34, 18, 0.4);
    ctx.fillStyle = C.niebla;
    ctx.fillRect(26, 48, 337, 559);
    sinSombra(ctx);
    for (let x = 26, i = 0; x < 363; x += 18, i++) {
      ctx.fillStyle = i % 2 ? C.carbon : C.salvia;
      ctx.fillRect(x, 48, Math.min(18, 363 - x), 10);
    }
    logo(ctx, I.logoNegro, 46, 74, 26, "left");
    const m = { size: 9, fam: F.mono, weight: 700, align: "right" as const, spacing: 0.7 };
    texto(ctx, "TRIBUNAL DE FALTAS", 343, 78, m);
    texto(ctx, "DEL BIENESTAR", 343, 90, m);
    texto(ctx, `ACTA ${numeroDe(d)}`, 343, 102, m);
    linea(ctx, 46, 110, 343, 110, C.carbon, 2);
    texto(ctx, "ACTA DE", 46, 152, { size: 40, fam: F.anton });
    texto(ctx, "INFRACCIÓN", 46, 190, { size: 40, fam: F.anton });
    texto(ctx, `MENDOZA · ${d.fecha} · ${d.hora} H`, 46, 208, { size: 10, fam: F.mono, weight: 700, spacing: 1.4 });
    const et = { size: 8.5, fam: F.mono, weight: 700, color: "#666", spacing: 1.4 };
    const va = { size: 17, fam: F.caslon, italic: true };
    let y = 232;
    const campo = (label: string, valor: string) => {
      texto(ctx, label, 46, y, et);
      const fin = parrafo(ctx, valor, 46, y + 20, 297, 21, va, 2);
      linea(ctx, 46, fin + 8, 343, fin + 8, C.gris, 1, [3, 3]);
      y = fin + 26;
    };
    campo("A NOMBRE DE", d.nombre ?? "Cliente WiiGo");
    campo("FALTA COMETIDA", "Ir a buscar una sola cosa y llevarse tres");
    texto(ctx, "PENA", 46, y, et);
    productos(ctx, I.productos, 46, y + 8, 180, 108);
    sello(ctx, F, 296, y + 56, 54, -16, ["Pagada"], { color: C.salviaOO, tam: 26 });
    y += 134;
    linea(ctx, 46, y - 12, 343, y - 12, C.gris, 1, [3, 3]);
    campo("LUGAR DE PAGO", "Arístides Villanueva 256");
  });
  arroba(ctx, F, C.salvia);
}

function ticket(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.salvia;
  ctx.fillRect(0, 0, 389, 691);
  girado(ctx, 194.5, 330, -2.5, () => {
    // El papel con el corte en zigzag abajo.
    sombra(ctx, 34, 18, 0.22);
    ctx.fillStyle = C.papel;
    ctx.beginPath();
    ctx.moveTo(44, 56);
    ctx.lineTo(345, 56);
    ctx.lineTo(345, 595);
    for (let x = 345; x > 44; x -= 16) {
      ctx.lineTo(x - 8, 603);
      ctx.lineTo(Math.max(44, x - 16), 595);
    }
    ctx.closePath();
    ctx.fill();
    sinSombra(ctx);
    logo(ctx, I.logoNegro, 194.5, 76, 26);
    const m = { size: 10.5, fam: F.mono, weight: 700 };
    texto(ctx, "ESTACIONES DE BIENESTAR", 194.5, 120, { ...m, align: "center", spacing: 2.1 });
    texto(ctx, `TICKET ${numeroDe(d)} · ${d.fecha} ${d.hora}`, 194.5, 136, { size: 9.5, fam: F.mono, weight: 600, align: "center" });
    linea(ctx, 64, 146, 325, 146, C.gris, 1.5, [4, 4]);
    productos(ctx, I.productos, 70, 156, 249, 124);
    linea(ctx, 64, 290, 325, 290, C.gris, 1.5, [4, 4]);
    const li = { size: 11, fam: F.mono, weight: 600 };
    const lineas = d.lineas.slice(0, 4);
    let y = 308;
    for (const l of lineas) {
      let t = `${l.cantidad} × ${l.corto.toUpperCase()}`;
      while (medir(ctx, t, li) > 236 && t.length > 6) t = t.slice(0, -1);
      texto(ctx, t, 64, y, li);
      texto(ctx, "✓", 325, y, { ...li, align: "right" });
      y += 18;
    }
    if (d.lineas.length > 4) {
      texto(ctx, `+ ${d.lineas.length - 4} MÁS`, 64, y, li);
      y += 18;
    }
    linea(ctx, 64, y - 6, 325, y - 6, C.gris, 1.5, [4, 4]);
    y += 26;
    texto(ctx, "TOTAL", 64, y, { size: 26, fam: F.anton });
    texto(ctx, "VALIÓ LA PENA", 325, y, { size: 26, fam: F.anton, align: "right" });
    y += 20;
    texto(ctx, "FORMA DE PAGO", 64, y, li);
    texto(ctx, "ANTOJO", 325, y, { ...li, align: "right" });
    y += 16;
    texto(ctx, "VUELTO", 64, y, li);
    texto(ctx, "GANAS DE VOLVER", 325, y, { ...li, align: "right" });
    // Código de barras (de adorno, sale del número de compra).
    y += 12;
    ctx.fillStyle = C.carbon;
    let semilla = d.numero * 9301 + 49297;
    for (let x = 64; x < 325; ) {
      semilla = (semilla * 9301 + 49297) % 233280;
      const w = 1 + (semilla % 3);
      ctx.fillRect(x, y, w, 34);
      x += w + 1 + ((semilla >> 3) % 3);
    }
    y += 52;
    texto(ctx, "ARÍSTIDES VILLANUEVA 256 · MENDOZA", 194.5, y, { size: 10, fam: F.mono, weight: 700, align: "center" });
    texto(ctx, "¡GRACIAS, VOLVÉ PRONTO!", 194.5, y + 15, { size: 10, fam: F.mono, weight: 700, align: "center" });
  });
  arroba(ctx, F, C.carbon, 650);
}

function credencial(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.niebla;
  ctx.fillRect(0, 0, 389, 691);
  logo(ctx, I.logoNegro, 194.5, 36, 26);
  texto(ctx, "OFICIALMENTE", 194.5, 130, { size: 50, fam: F.anton, align: "center" });
  texto(ctx, "DEL CLUB", 194.5, 176, { size: 50, fam: F.anton, align: "center" });
  texto(ctx, "Carnet oficial · WiiGo Club", 194.5, 204, { size: 17, fam: F.caslon, italic: true, align: "center" });
  girado(ctx, 194.5, 362, -4, () => {
    sombra(ctx, 40, 22, 0.3);
    ctx.fillStyle = C.carbon;
    caja(ctx, 34, 236, 321, 252, 18);
    ctx.fill();
    sinSombra(ctx);
    ctx.save();
    caja(ctx, 34, 236, 321, 252, 18);
    ctx.clip();
    ctx.fillStyle = C.salvia;
    ctx.fillRect(34, 236, 321, 46);
    ctx.restore();
    logo(ctx, I.logoNegro, 50, 248, 22, "left");
    texto(ctx, "WIIGO CLUB", 339, 264, { size: 10, fam: F.mono, weight: 700, align: "right", spacing: 1.4 });
    ctx.fillStyle = C.niebla;
    caja(ctx, 50, 298, 110, 136, 10);
    ctx.fill();
    ctx.save();
    caja(ctx, 50, 298, 110, 136, 10);
    ctx.clip();
    productos(ctx, I.productos.slice(0, 1), 60, 308, 90, 116);
    ctx.restore();
    const et = { size: 8.5, fam: F.mono, weight: 700, color: C.gris, spacing: 1.4 };
    const va = { size: 19, fam: F.anton, color: C.niebla };
    texto(ctx, "NOMBRE", 176, 308, et);
    texto(ctx, (d.nombre ?? "Cliente WiiGo").toUpperCase(), 176, 329, va);
    texto(ctx, "NIVEL", 176, 350, et);
    texto(ctx, "YA ME SALUDAN", 176, 371, { ...va, color: C.salvia });
    texto(ctx, "POR EL NOMBRE", 176, 391, { ...va, color: C.salvia });
    texto(ctx, "EN EL CLUB DESDE", 176, 412, et);
    texto(ctx, "LA 1.ª BARRITA", 176, 433, va);
    texto(ctx, `N.º ${String(d.numero).padStart(7, "0").replace(/(\d{4})(\d{3})$/, "$1 $2")}`, 50, 472, { size: 12, fam: F.mono, weight: 700, color: C.gris, spacing: 2.4 });
    const g = ctx.createLinearGradient(301, 442, 339, 472);
    g.addColorStop(0, "#c9ceb6");
    g.addColorStop(1, C.salviaO);
    ctx.fillStyle = g;
    caja(ctx, 301, 442, 38, 30, 6);
    ctx.fill();
  });
  texto(ctx, "Válida en Arístides Villanueva 256", 194.5, 548, { size: 17, fam: F.figtree, weight: 800, align: "center" });
  texto(ctx, "Mendoza · Estaciones de Bienestar", 194.5, 568, { size: 13, fam: F.figtree, weight: 600, color: C.tinta2, align: "center" });
  arroba(ctx, F, C.carbon);
}

function diploma(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.salvia;
  ctx.fillRect(0, 0, 389, 691);
  sombra(ctx, 34, 18, 0.2);
  ctx.fillStyle = C.papel;
  ctx.fillRect(22, 46, 345, 565);
  sinSombra(ctx);
  ctx.strokeStyle = C.carbon;
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 56, 325, 545);
  ctx.lineWidth = 1;
  ctx.strokeRect(39, 63, 311, 531);
  logo(ctx, I.logoNegro, 194.5, 80, 26);
  texto(ctx, "Universidad del Bienestar", 194.5, 134, { size: 19, fam: F.caslon, italic: true, align: "center" });
  const m = { size: 9.5, fam: F.mono, weight: 700, color: "#666", align: "center" as const, spacing: 1.9 };
  texto(ctx, "OTORGA A", 194.5, 162, m);
  const nom = d.nombre ?? "Cliente WiiGo";
  const nw = texto(ctx, nom, 194.5, 204, { size: 40, fam: F.caslon, italic: true, align: "center" });
  linea(ctx, 194.5 - nw / 2 - 14, 214, 194.5 + nw / 2 + 14, 214, C.gris, 1);
  texto(ctx, "EL TÍTULO DE", 194.5, 240, m);
  texto(ctx, "ESPECIALISTA EN", 194.5, 278, { size: 29, fam: F.anton, align: "center" });
  texto(ctx, "«SOLO VINE A MIRAR»", 194.5, 309, { size: 29, fam: F.anton, color: C.salviaOO, align: "center" });
  productos(ctx, I.productos, 104, 318, 181, 104);
  texto(ctx, "VECES QUE SOLO MIRÓ: 0 · PROMEDIO: 10", 194.5, 442, { size: 10, fam: F.mono, weight: 700, align: "center", spacing: 0.6 });
  texto(ctx, `REGISTRO ${numeroDe(d)} · ${d.fecha}`, 194.5, 460, { size: 9, fam: F.mono, weight: 700, color: "#666", align: "center", spacing: 0.6 });
  sello(ctx, F, 96, 540, 40, -12, ["Con", "honores"], { color: C.carbon, tam: 12, relleno: C.salvia });
  texto(ctx, "WiiGo", 290, 540, { size: 24, fam: F.caslon, italic: true, align: "center" });
  linea(ctx, 240, 548, 340, 548, C.carbon, 1);
  texto(ctx, "RECTOR · ARÍSTIDES 256", 282, 562, { size: 8.5, fam: F.mono, weight: 700, align: "center", spacing: 0.3 });
  arroba(ctx, F, C.carbon, 650);
}

function polaroid(ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  ctx.fillStyle = C.carbon;
  ctx.fillRect(0, 0, 389, 691);
  logo(ctx, I.logoBlanco, 194.5, 40, 24);
  texto(ctx, "Estaciones de Bienestar", 194.5, 104, { size: 24, fam: F.caslon, italic: true, color: C.niebla, align: "center" });
  girado(ctx, 194.5, 312, 3, () => {
    sombra(ctx, 34, 18, 0.45);
    ctx.fillStyle = C.niebla;
    ctx.fillRect(56, 150, 277, 324);
    sinSombra(ctx);
    ctx.fillStyle = C.papel;
    ctx.fillRect(70, 164, 249, 240);
    productos(ctx, I.productos, 86, 180, 217, 212);
    texto(ctx, "mi botín de hoy", 194.5, 438, { size: 28, fam: F.caveat, weight: 700, align: "center" });
    texto(ctx, "(lo que falta ya me lo comí)", 194.5, 460, { size: 19, fam: F.caveat, weight: 700, color: C.tinta2, align: "center" });
    girado(ctx, 194.5, 150, -4, () => {
      ctx.fillStyle = "rgba(182,188,162,.92)";
      ctx.fillRect(146.5, 136, 96, 28);
    });
  });
  const tag = `EVIDENCIA ${numeroDe(d)}`;
  const to = { size: 11, fam: F.mono, weight: 700, spacing: 1.3 };
  const tw = medir(ctx, tag, to) + tag.length * 1.3 + 20;
  girado(ctx, 363 - tw / 2, 163, -8, () => {
    sombra(ctx, 14, 6, 0.3);
    ctx.fillStyle = C.salvia;
    ctx.fillRect(363 - tw, 150, tw, 26);
    sinSombra(ctx);
    texto(ctx, tag, 363 - tw + 10, 167, to);
  });
  texto(ctx, "ARÍSTIDES VILLANUEVA 256", 194.5, 590, { size: 28, fam: F.anton, color: C.salvia, align: "center" });
  texto(ctx, "Mendoza", 194.5, 612, { size: 13, fam: F.figtree, weight: 700, color: C.gris, align: "center" });
  arroba(ctx, F, C.niebla);
}

const DIBUJOS: Record<ClaveFormato, (ctx: Ctx, d: DatosHistoria, F: Fuentes, I: Imagenes) => void> = {
  prontuario,
  llegando,
  receta,
  multa,
  ticket,
  credencial,
  diploma,
  polaroid,
};

export function dibujarHistoria(canvas: HTMLCanvasElement, formato: ClaveFormato, d: DatosHistoria, F: Fuentes, I: Imagenes) {
  canvas.width = ANCHO;
  canvas.height = ALTO;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ESCALA, 0, 0, ESCALA, 0, 0);
  ctx.textBaseline = "alphabetic";
  ctx.clearRect(0, 0, 389, 691);
  DIBUJOS[formato](ctx, d, F, I);
}
