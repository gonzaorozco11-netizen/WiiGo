"use client";

// La historia de Instagram de una oferta (Gonzalo, 19/12: «que se genere una historia
// de las ofertas para que podamos subir a Instagram tanto las marcas como yo»).
// Un botón: arma la imagen 1080×1920 con los colores de WiiGo y abre «Compartir»
// del celular (o la descarga en la compu). La usan el portal de marcas y la
// pantalla Historias. Los datos salen de lib/ofertasMuestras.ts (ofertasVigentes).
import { useState } from "react";
import type { OfertaVigente } from "@/lib/ofertasMuestras";

const SALVIA = "#b6bca2";
const TINTA = "#2d2d2d";
const PAPEL = "#f3f3ef";
const LETRA = "Arial, Helvetica, sans-serif";

function cargar(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

function partir(ctx: CanvasRenderingContext2D, texto: string, ancho: number, max = 3): string[] {
  const palabras = texto.split(/\s+/);
  const lineas: string[] = [];
  let actual = "";
  for (const p of palabras) {
    const prueba = actual ? `${actual} ${p}` : p;
    if (ctx.measureText(prueba).width > ancho && actual) {
      lineas.push(actual);
      actual = p;
    } else actual = prueba;
  }
  if (actual) lineas.push(actual);
  if (lineas.length > max) {
    const cortadas = lineas.slice(0, max);
    cortadas[max - 1] = cortadas[max - 1].replace(/\s*\S*$/, "…");
    return cortadas;
  }
  return lineas;
}

/** «CREATINA 300gr - STAR NUTRITION» → «Creatina 300gr» (sin la marca repetida, en minúscula). */
function nombreLindo(nombre: string) {
  const base = nombre.split(" - ")[0].trim();
  // Casi todo en mayúsculas («CHIA PUDDINGS x280GR»): se pasa a minúscula para que se lea mejor.
  const may = (base.match(/[A-ZÁÉÍÓÚÑ]/g) ?? []).length;
  const letras = (base.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ]/g) ?? []).length;
  const min = may > letras * 0.7 ? base.toLowerCase() : base;
  return min.charAt(0).toUpperCase() + min.slice(1);
}

async function dibujar(o: OfertaVigente): Promise<Blob | null> {
  const c = document.createElement("canvas");
  c.width = 1080;
  c.height = 1920;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const [logo, foto] = await Promise.all([cargar("/wiigo-logo-negro.png"), o.foto ? cargar(o.foto) : Promise.resolve(null)]);

  // Fondo verde de la marca y una tarjeta clara con el producto.
  ctx.fillStyle = SALVIA;
  ctx.fillRect(0, 0, 1080, 1920);
  ctx.fillStyle = PAPEL;
  ctx.beginPath();
  ctx.roundRect(70, 300, 940, 1180, 48);
  ctx.fill();

  if (logo) {
    const h = 110;
    const w = (logo.naturalWidth / logo.naturalHeight) * h;
    ctx.drawImage(logo, (1080 - w) / 2, 110, w, h);
  }

  // El descuento, grande, arriba a la derecha de la tarjeta.
  ctx.fillStyle = TINTA;
  ctx.beginPath();
  ctx.arc(860, 340, 135, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = `900 76px ${LETRA}`;
  ctx.fillText(`−${o.porcentaje}%`, 860, 366);

  if (foto) {
    const caja = 560;
    const k = Math.min(caja / foto.naturalWidth, caja / foto.naturalHeight);
    const w = foto.naturalWidth * k;
    const h = foto.naturalHeight * k;
    ctx.drawImage(foto, (1080 - w) / 2, 410 + (caja - h) / 2, w, h);
    // El círculo del % va arriba de la foto.
    ctx.fillStyle = TINTA;
    ctx.beginPath();
    ctx.arc(860, 340, 135, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = `900 76px ${LETRA}`;
    ctx.fillText(`−${o.porcentaje}%`, 860, 366);
  }

  ctx.fillStyle = TINTA;
  ctx.textAlign = "center";
  ctx.font = `700 34px ${LETRA}`;
  ctx.fillText(o.marca.toUpperCase(), 540, 1030);
  ctx.font = `700 58px ${LETRA}`;
  partir(ctx, nombreLindo(o.nombre), 840, 2).forEach((l, i) => ctx.fillText(l, 540, 1100 + i * 66));

  // Precio: el viejo tachado y el nuevo grande.
  ctx.font = `400 52px ${LETRA}`;
  ctx.fillStyle = "#6b6e66";
  const viejo = pesos(o.lista);
  const anchoViejo = ctx.measureText(viejo).width;
  ctx.fillText(viejo, 540, 1250);
  ctx.fillRect(540 - anchoViejo / 2, 1233, anchoViejo, 5);
  ctx.fillStyle = TINTA;
  ctx.font = `900 112px ${LETRA}`;
  ctx.fillText(pesos(o.oferta), 540, 1375);

  if (o.hasta) {
    const [, m, d] = o.hasta.split("-");
    ctx.font = `700 46px ${LETRA}`;
    ctx.fillText(`Hasta el ${Number(d)}/${Number(m)}`, 540, 1580);
  }

  ctx.font = `700 40px ${LETRA}`;
  ctx.fillText("Arístides Villanueva 256", 540, 1690);
  ctx.font = `400 38px ${LETRA}`;
  ctx.fillText("Pedí en tienda.wiigo.com.ar y retiralo en 15 min", 540, 1750);
  ctx.font = `700 40px ${LETRA}`;
  ctx.fillText("@wiigo.arg", 540, 1830);

  return new Promise((ok) => {
    try {
      c.toBlob((b) => ok(b), "image/png");
    } catch {
      ok(null);
    }
  });
}

export default function HistoriaOferta({ oferta, className }: { oferta: OfertaVigente; className?: string }) {
  const [estado, setEstado] = useState<"" | "armando" | "listo" | "error">("");

  async function compartir() {
    setEstado("armando");
    const blob = await dibujar(oferta);
    if (!blob) return setEstado("error");
    const archivo = new File([blob], `wiigo-oferta-${nombreLindo(oferta.nombre).replace(/\W+/g, "-").toLowerCase()}.png`, { type: "image/png" });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [archivo] })) {
      try {
        await nav.share({ files: [archivo] });
      } catch {
        // Cerró el menú: no pasa nada.
      }
    } else {
      const url = URL.createObjectURL(archivo);
      const a = document.createElement("a");
      a.href = url;
      a.download = archivo.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    setEstado("listo");
  }

  return (
    <button
      type="button"
      onClick={compartir}
      disabled={estado === "armando"}
      className={className ?? "rounded-xl border-2 border-[#2d2d2d] bg-white px-3 py-2 text-sm font-bold text-[#2d2d2d] disabled:opacity-50"}
    >
      {estado === "armando" ? "Armando…" : estado === "error" ? "No se pudo armar, probá de nuevo" : estado === "listo" ? "✓ Historia lista · otra vez" : "📸 Historia para Instagram"}
    </button>
  );
}
