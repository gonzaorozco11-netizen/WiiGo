"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Local, MarcaPublica, ProductoPublico, VarianteTotem, Stock } from "@/lib/supabase";

/** Del stock solo hacen falta estas dos columnas para saber cuánto queda. */
type StockTotem = Pick<Stock, "id_variante" | "cantidad">;
import { precioDe, type MedioDePago } from "@/lib/precios";
import type { Clima } from "@/lib/clima";
import { WIIGO_LOGO_DATA_URI, WIIGO_ISOTIPO_DATA_URI } from "@/lib/wiigo-logo-data";
import { FUENTES_BLACK_FRIDAY, WIIGO_PALABRA_BLANCO_DATA_URI } from "@/lib/totemBlackFriday";
import TotemNavidad, { esNavidad } from "@/components/TotemNavidad";
import {
  construirTicketEscPos,
  construirTextoTicket,
  enviarAImpresora,
  urlImpresionRawBt,
  diagnosticoImpresion,
  type DatosTicket,
} from "@/lib/ticket";
import {
  confirmarPedido,
  cancelarPedidoCliente,
  buscarProfesionalPorDniAction,
  buscarClientePorDniAction,
  buscarCodigoProfesionalAction,
  previsualizarDescuentoReferidoAction,
  infoCanjePuntosAction,
  obtenerStockLocal,
  obtenerPreciosLocal,
} from "@/app/self-checkout/[idLocal]/actions";
import { esMismoCodigo } from "@/lib/codigoBarras";
import { esDeNocheSegunSol } from "@/lib/clima";
import { aplicarCombos, partirEnCombos, type Combo } from "@/lib/combos";
import { porcentajePromo, promoSeActiva, type PromoMarca } from "@/lib/promoMarca";
import { elegirSugerencia, type ConfigSugerencias, type Sugerencia } from "@/lib/sugerenciasTotem";

// El cielo (clima, día o noche) cambia despacio: cada 10 minutos alcanza.
const CIELO_POLL_MS = 10 * 60 * 1000;

// Stock cada 30 s y precios cada minuto (eran 8 s y 15 s). Preguntar tan seguido
// todo el día se comía el tope del plan de Vercel, que pausó el proyecto el
// 2026-11-14. Al cobrar, el servidor vuelve a mirar stock y precio igual.
const STOCK_POLL_MS = 30000;
const PRECIOS_POLL_MS = 60000;

type Item = {
  variante: VarianteTotem;
  producto: ProductoPublico;
  marca: MarcaPublica | undefined;
  /** Lo que se cobra pagando con Mercado Pago. */
  precio: number;
  /** Lo que se cobra pagando en efectivo. Queda igual al de lista cuando la
   *  marca todavía no cargó precio de efectivo para ese producto. */
  precioEfectivo: number;
  cantidadDisponible: number;
};

type ItemCarrito = Item & { cantidad: number };

type Paso = "reposo" | "escaneo" | "identificar" | "dni-factura" | "pagar" | "efectivo-esperando" | "mp-esperando" | "pago-en-curso" | "pagado" | "cancelado";
type MedioPago = "EFECTIVO" | "MERCADO_PAGO";

const POLL_MS = 3000;
const TOAST_MS = 2500;

// Un solo comparador reutilizado. `localeCompare` crea uno nuevo en cada
// comparación y ordenar el catálogo con eso es lentísimo en la placa del
// totem; con un Intl.Collator fijo es varias veces más rápido.
const COLLATOR = new Intl.Collator("es", { sensitivity: "base" });

// El totem queda solo en el local: si alguien arma el carrito y se va sin
// pagar, la pantalla se quedaría con SU carrito y el próximo cliente
// encontraría productos ajenos. Se vuelve solo al inicio.
//
// Gonzalo (2026-11-12): «si alguien la abre se queda en armar el carrito; que
// vuelva a la pantalla inicial luego de 30 segundos si no se usa». Con el
// carrito vacío, 30 segundos. Con productos cargados, 1 minuto (antes 2): el
// cliente puede haber ido a la góndola a buscar otro y no tiene que perder lo
// que ya cargó.
const INACTIVIDAD_VACIO_MS = 30000;
const INACTIVIDAD_COMPRA_MS = 60000;
// La pantalla de "listo" tiene que durar lo suficiente para que el cliente
// lea el total, espere el ticket y lo retire de la impresora.
const INACTIVIDAD_FINAL_MS = 100000;
// Se pregunta "¿seguís ahí?" antes de reiniciar: 10 segundos antes con el
// carrito vacío, 20 con productos.
const AVISO_ANTES_VACIO_MS = 10000;
const AVISO_ANTES_MS = 20000;

function formatearMonto(valor: number) {
  return valor.toLocaleString("es-AR", { maximumFractionDigits: 0 });
}

function formatearPedido(numero: number) {
  return `VTA-${String(numero).padStart(4, "0")}`;
}

// Isotipo de WiiGo (la "w" sola) para el encabezado. Va incrustado igual
// que el logo completo — en el totem los archivos de imagen no llegan a
// cargar nunca (ver el comentario grande de CSS_TOTEM).
function IsotipoWiiGo({ alto }: { alto: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={WIIGO_ISOTIPO_DATA_URI} alt="WiiGo" height={alto} style={{ height: alto, width: "auto", display: "block" }} />
  );
}

/**
 * El precio de góndola.
 *
 * `precios` son los que llegaron en la última consulta en vivo. Si todavía no
 * llegó ninguna, o ese producto no vino en ella, se usa el que trajo el
 * servidor al abrir la página — así el totem nunca se queda sin precio por un
 * problema de red.
 */
function precioFinal(
  producto: ProductoPublico,
  variante: VarianteTotem,
  medio: MedioDePago,
  precios?: PreciosEnVivo,
  promoPorcentaje = 0
) {
  const vVivo = precios?.variantes.get(variante.id_variante);
  const pVivo = precios?.productos.get(producto.id_producto);
  // La cuenta —variante pisa a producto, efectivo pisa a lista, y encima la
  // oferta— vive en lib/precios.ts y la comparten el POS, el asesor y el
  // servidor del totem. Acá solo se arma con los valores más frescos que haya.
  return precioDe(
    {
      precio_venta: pVivo !== undefined ? pVivo.venta : producto.precio_venta,
      precio_efectivo: pVivo !== undefined ? pVivo.efectivo : producto.precio_efectivo,
      descuento_porcentaje: producto.descuento_porcentaje,
    },
    {
      precio_venta: vVivo !== undefined ? vVivo.venta : variante.precio_venta,
      precio_efectivo: vVivo !== undefined ? vVivo.efectivo : variante.precio_efectivo,
    },
    medio,
    promoPorcentaje
  );
}

/**
 * La foto del producto en las listas del totem.
 *
 * Con el nombre solo, dos sabores de la misma proteína se leen casi igual y el
 * cliente no sabe cuál agregó. La foto lo resuelve de un vistazo.
 *
 * `loading="lazy"` y `decoding="async"` para la placa del totem: el carrito
 * puede tener varios productos y no hay que frenar la pantalla por las fotos.
 * Si el producto no tiene foto cargada queda el cajoncito, sin hueco raro.
 */
function FotoItem({ producto }: { producto: ProductoPublico }) {
  return (
    <div className="sc-item-icono">
      {producto.imagen ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={producto.imagen}
          alt=""
          className="sc-item-foto"
          loading="lazy"
          decoding="async"
        />
      ) : (
        "📦"
      )}
    </div>
  );
}

type PrecioPar = { venta: number | null; efectivo: number | null };

type PreciosEnVivo = {
  variantes: Map<string, PrecioPar>;
  productos: Map<string, PrecioPar>;
};

// Tormenta reusa la misma foto de lluvia, oscurecida por CSS (ver
// .sc-tormenta-foto) — no hace falta una cuarta foto para eso.
const FOTOS_CLIMA: Record<Clima, string> = {
  soleado: "/clima/soleado.jpg",
  nublado: "/clima/nublado.jpg",
  lluvia: "/clima/lluvia.jpg",
  tormenta: "/clima/lluvia.jpg",
};

// ============================================================================
// Esta pantalla NO usa Tailwind — tiene su propia hoja de estilos, escrita a
// mano acá abajo, y se inyecta tal cual en el HTML sin pasar por ningún
// procesador.
//
// Por qué: el totem de autopedido es una placa Rockchip con Android 11 y
// WebView 83 (de 2020). El fabricante dejó ese motor fijo — no se puede
// actualizar desde Play Store ni cambiar por otro (probado: la lista de
// "Implementación de WebView" solo ofrece la 83). Tailwind 4 genera CSS con
// @layer y colores oklch que ese navegador no entiende, y al no entenderlos
// descarta la hoja ENTERA: la app cargaba y funcionaba, pero se veía como
// texto pelado sin ningún estilo.
//
// Reglas al tocar este archivo — todo esto NO existe en Chrome 83:
//   - `gap` en flexbox (llegó en Chrome 84) → usar margin
//   - `inset` como atajo (Chrome 87)        → usar top/right/bottom/left
//   - oklch(), color-mix()                  → usar hex o rgba()
//   - :where(), :is()                       → escribir el selector completo
//   - aspect-ratio                          → usar alto/ancho fijos
// Las demás pantallas del sistema sí usan Tailwind normalmente; solo esta
// corre en ese hardware.
// ============================================================================
const CSS_TOTEM = `
/* El reset de Tailwind tampoco llega a aplicarse en el totem, así que el
   margen que traen los navegadores por defecto queda a la vista como un
   marco blanco alrededor de todo. Se resetea acá. */
html, body { margin: 0; padding: 0; height: 100%; background: #fafafa; }

.sc-root {
  --sc-accent: #2563eb;
  --sc-accent-dark: #1d4ed8;
  --sc-accent-tint: #eff6ff;
  --sc-fg: #171717;
  --sc-muted: #737373;
  --sc-faint: #a3a3a3;
  --sc-line: #e5e5e5;
  --sc-line-soft: #f5f5f5;
  --sc-bg: #fafafa;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  position: relative;
  background: #fafafa;
  color: #171717;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.45;
}
.sc-root *, .sc-root *::before, .sc-root *::after { box-sizing: border-box; }
.sc-root p, .sc-root h1, .sc-root h2 { margin: 0; }
.sc-root button { font-family: inherit; cursor: pointer; }
.sc-root input { font-family: inherit; }

/* ---------- Encabezado ---------- */
.sc-header {
  flex-shrink: 0;
  border-bottom: 1px solid #e5e5e5;
  background: #ffffff;
  padding: 14px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sc-btn-cancel {
  font-size: 13px;
  color: #a3a3a3;
  background: transparent;
  border: 1px solid #e5e5e5;
  border-radius: 999px;
  padding: 6px 14px;
}
.sc-header-local { font-size: 13px; color: #a3a3a3; text-align: right; line-height: 1.25; }

/* ---------- Pantalla de reposo ---------- */
/* El degradé de cielo va dibujado por CSS detrás de la foto, no como
   adorno: en el totem las imágenes no cargan, y sin esto la pantalla de
   reposo quedaba en blanco con el texto flotando. Con el degradé se ve
   como un cielo aunque la foto nunca llegue. */
.sc-reposo {
  flex: 1 1 auto;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 0 40px;
  cursor: pointer;
}
.sc-cielo-soleado { background: linear-gradient(180deg, #1e6fd9 0%, #4d9ae8 45%, #a9d3f5 100%); }
.sc-cielo-nublado { background: linear-gradient(180deg, #6d7f92 0%, #94a5b5 50%, #c3ced8 100%); }
.sc-cielo-lluvia { background: linear-gradient(180deg, #3f5064 0%, #5d7186 55%, #8b9aa9 100%); }
.sc-cielo-tormenta { background: linear-gradient(180deg, #1d2733 0%, #33414f 55%, #55636f 100%); }

/* De noche el cielo se apaga. Lo decide el amanecer/atardecer real del
   local (Open-Meteo), no una hora fija — ver lib/clima.ts. */
.sc-noche.sc-cielo-soleado { background: linear-gradient(180deg, #060c1e 0%, #12224a 55%, #2a4272 100%); }
.sc-noche.sc-cielo-nublado { background: linear-gradient(180deg, #141922 0%, #232b38 55%, #3b4655 100%); }
.sc-noche.sc-cielo-lluvia { background: linear-gradient(180deg, #0b111a 0%, #18222e 55%, #2a3644 100%); }
.sc-noche.sc-cielo-tormenta { background: linear-gradient(180deg, #04060a 0%, #0f151d 55%, #1b232e 100%); }
.sc-noche .sc-nube { background: radial-gradient(closest-side, rgba(255,255,255,.15), rgba(255,255,255,0)); }
.sc-noche.sc-cielo-tormenta .sc-nube { background: radial-gradient(closest-side, rgba(150,163,177,.28), rgba(150,163,177,0)); }

/* Luna y estrellas: solo con cielo despejado de noche. */
.sc-luna {
  position: absolute;
  top: 7%;
  right: 12%;
  width: 92px;
  height: 92px;
  border-radius: 999px;
  background: radial-gradient(circle at 38% 34%, #fdfbef 0%, #f0ecd6 58%, #ded8bd 100%);
  box-shadow: 0 0 0 18px rgba(253,251,239,.07), 0 0 0 40px rgba(253,251,239,.04);
  z-index: 1;
  pointer-events: none;
}
.sc-estrella {
  position: absolute;
  border-radius: 999px;
  background: #ffffff;
  z-index: 1;
  pointer-events: none;
  animation: sc-titilar ease-in-out infinite alternate;
}
@keyframes sc-titilar {
  from { opacity: .25; }
  to { opacity: 1; }
}

/* Nubes que cruzan la pantalla. Son degradés radiales movidos con
   transform: translateX — lo único que anima suave en la placa del totem
   (no usar filter: blur acá, lo hace arrastrarse). */
.sc-nubes {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 1;
}
.sc-nube {
  position: absolute;
  border-radius: 999px;
  background: radial-gradient(closest-side, rgba(255,255,255,.9), rgba(255,255,255,0));
  animation-name: sc-nube-deriva;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
@keyframes sc-nube-deriva {
  from { transform: translateX(-50vw); }
  to { transform: translateX(120vw); }
}
.sc-cielo-nublado .sc-nube { background: radial-gradient(closest-side, rgba(255,255,255,.75), rgba(255,255,255,0)); }
.sc-cielo-lluvia .sc-nube { background: radial-gradient(closest-side, rgba(206,216,226,.6), rgba(206,216,226,0)); }
.sc-cielo-tormenta .sc-nube { background: radial-gradient(closest-side, rgba(150,163,177,.5), rgba(150,163,177,0)); }

/* Resplandor del sol, solo con cielo despejado. */
.sc-sol {
  position: absolute;
  top: -14%;
  left: -10%;
  width: 70%;
  height: 45%;
  background: radial-gradient(closest-side, rgba(255,248,214,.75), rgba(255,248,214,0));
  pointer-events: none;
  z-index: 1;
  animation: sc-sol-latido 9s ease-in-out infinite;
}
@keyframes sc-sol-latido {
  0%, 100% { opacity: .65; transform: scale(1); }
  50% { opacity: .95; transform: scale(1.08); }
}
.sc-clima-foto {
  position: absolute;
  top: -4%; right: -4%; bottom: -4%; left: -4%;
  width: 108%;
  height: 108%;
  object-fit: cover;
  animation: sc-kenburns 22s ease-in-out infinite alternate;
}
.sc-tormenta-foto { filter: brightness(0.5) contrast(1.15) saturate(0.85); }
@keyframes sc-kenburns {
  0% { transform: scale(1) translate(0, 0); }
  100% { transform: scale(1.14) translate(-1.5%, -2%); }
}
@keyframes sc-gota-caer {
  from { transform: translate(0, 0); }
  to { transform: translate(-30px, 900px); }
}
/* La lluvia va por delante de las nubes (que están en z-index 1). */
.sc-gota {
  position: absolute;
  top: -8%;
  width: 2px;
  z-index: 2;
  background: linear-gradient(rgba(220,235,255,0), rgba(220,235,255,.85));
  animation: sc-gota-caer linear infinite;
}
.sc-niebla {
  position: absolute; left: 0; right: 0; bottom: 0; height: 30%;
  z-index: 2;
  background: linear-gradient(180deg, rgba(180,195,210,0), rgba(180,195,210,.32));
  pointer-events: none;
}
.sc-relampago {
  position: absolute; top: 0; right: 0; bottom: 0; left: 0;
  z-index: 3;
  background: #d9e6ff;
  opacity: 0;
  pointer-events: none;
}
.sc-relampago.sc-flash { animation: sc-flash-anim .5s ease-out; }
@keyframes sc-flash-anim {
  0% { opacity: 0; }
  8% { opacity: .8; }
  18% { opacity: .08; }
  26% { opacity: .55; }
  40% { opacity: 0; }
  100% { opacity: 0; }
}
/* Cartel "Estaciones de pago": placa translúcida arriba del cielo, para que
   desde lejos se entienda qué es el aparato. Blanco con transparencia y no
   un color fijo, así toma el tono del cielo de día, nublado y de noche.
   Sin backdrop-filter (el WebView 83 se arrastra con los filtros) ni gap
   en flex: los separadores van con margin. */
.sc-placa {
  position: absolute;
  z-index: 10;
  top: 48px;
  left: 50%;
  transform: translateX(-50%);
  /* max-content: un bloque absoluto centrado con left: 50% se achica a la
     mitad del ancho y partía el título en dos renglones sin necesidad. */
  width: max-content;
  max-width: calc(100% - 40px);
  padding: 20px 40px 20px;
  border-radius: 24px;
  background: rgba(255,255,255,.16);
  border: 1px solid rgba(255,255,255,.42);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.5), 0 18px 34px -18px rgba(0,0,0,.35);
  text-align: center;
  pointer-events: none;
}
.sc-placa-paso {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .22em;
  text-transform: uppercase;
  color: rgba(255,255,255,.85);
}
/* Con .sc-placa delante: si no, ".sc-root p { margin: 0 }" pisa el margen. */
.sc-placa .sc-placa-titulo {
  margin: 0 0 10px;
  font-size: 38px;
  font-weight: 800;
  letter-spacing: -0.01em;
  line-height: 1.05;
  color: #ffffff;
  text-shadow: 0 2px 10px rgba(0,0,0,.25);
}
.sc-placa-pasos { display: flex; align-items: center; justify-content: center; }
.sc-placa-punto {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #d4ddb4;
  margin: 0 10px;
}
.sc-logo-wrap { position: relative; z-index: 2; }
.sc-logo-glow {
  position: absolute;
  top: -30px; right: -30px; bottom: -30px; left: -30px;
  background: radial-gradient(circle, rgba(212,221,180,.5), rgba(212,221,180,0) 68%);
  filter: blur(6px);
  z-index: -1;
  animation: sc-glow-pulse 6s ease-in-out infinite;
}
@keyframes sc-glow-pulse {
  0%, 100% { opacity: .55; transform: scale(0.96); }
  50% { opacity: .9; transform: scale(1.04); }
}
.sc-logo-card {
  position: relative;
  overflow: hidden;
  border-radius: 28px;
  padding: 32px 36px;
  width: 250px;
  background: linear-gradient(160deg, #ffffff 0%, #f4f5ef 100%);
  box-shadow: 0 40px 70px -24px rgba(0,0,0,.6), 0 14px 26px -12px rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.8);
  animation: sc-float3d 6.5s ease-in-out infinite;
}
@keyframes sc-float3d {
  0%, 100% { transform: rotateX(9deg) rotateY(-11deg) translateY(0px); }
  50% { transform: rotateX(4deg) rotateY(11deg) translateY(-9px); }
}
.sc-logo-card::after {
  content: "";
  position: absolute;
  top: -60%; left: -20%;
  width: 60%; height: 220%;
  background: linear-gradient(115deg, rgba(255,255,255,0) 30%, rgba(255,255,255,.55) 48%, rgba(255,255,255,0) 66%);
  animation: sc-shine 5.5s ease-in-out infinite;
}
@keyframes sc-shine {
  0% { transform: translateX(-40%) rotate(8deg); }
  45%, 100% { transform: translateX(220%) rotate(8deg); }
}
.sc-logo-img { width: 100%; display: block; }
/* Respaldo cuando el archivo del logo no carga (ver .sc-reposo). */
.sc-logo-texto {
  font-size: 46px;
  font-weight: 800;
  letter-spacing: -0.03em;
  color: #a9b498;
  line-height: 1;
}
/* Black Friday (27 al 30/11, opción D que eligió Gonzalo): toda la pantalla de
   inicio en negro con textura en vez del cielo, con las letras de la historia de
   la community (lib/totemBlackFriday.ts, incrustadas) y el acento naranja. Sin
   gap en flex: separaciones con margin. */
.sc-reposo.sc-modo-bf {
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .08 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E"), radial-gradient(60% 40% at 50% 60%, rgba(255,122,26,.14), rgba(255,122,26,0) 70%), #141414 !important;
}
.sc-modo-bf .sc-clima-foto, .sc-modo-bf .sc-sol, .sc-modo-bf .sc-luna, .sc-modo-bf .sc-estrella,
.sc-modo-bf .sc-nubes, .sc-modo-bf .sc-gota, .sc-modo-bf .sc-niebla, .sc-modo-bf .sc-relampago { display: none !important; }
.sc-modo-bf .sc-placa { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.18); }
.sc-bf {
  position: relative;
  z-index: 10;
  margin-top: 34px;
  text-align: center;
}
.sc-root .sc-bf p { margin: 0; }
.sc-bf .sc-bf-sup {
  display: inline-block;
  border: 3px solid #ececec;
  border-radius: 999px;
  padding: 9px 28px 10px;
  font: 700 32px/1 "BF Condensada", "Arial Narrow", sans-serif;
  color: #f6f3e8;
}
.sc-bf .sc-bf-sup img { height: 28px; width: auto; margin-right: 10px; vertical-align: -3px; }
.sc-bf .sc-bf-titulo { margin-top: 10px; }
.sc-bf .sc-bf-black { display: block; font: italic 400 124px/1.05 "BF Caslon", Georgia, serif; color: #f6f3e8; letter-spacing: -0.01em; }
.sc-bf .sc-bf-friday { display: block; font: 500 168px/.86 "BF Condensada", "Arial Narrow", sans-serif; color: #ff7a1a; }
.sc-bf .sc-bf-sub { font: 500 25px/1.2 "BF Condensada", "Arial Narrow", sans-serif; color: #d6d6d6; margin-top: 20px; }
.sc-bf .sc-bf-chip {
  display: inline-block;
  margin-top: 16px;
  padding: 10px 28px;
  border-radius: 999px;
  background: #ff7a1a;
  color: #141414;
  font: 700 29px/1 "BF Condensada", "Arial Narrow", sans-serif;
}
.sc-titulo {
  font-size: 26px;
  font-weight: 800;
  color: #ffffff;
  position: relative;
  z-index: 10;
  margin-top: 26px;
  text-shadow: 0 2px 12px rgba(0,0,0,.35);
}
.sc-tap-hint {
  position: relative;
  z-index: 10;
  margin-top: 26px;
  width: 52px;
  height: 52px;
  border-radius: 999px;
  background: rgba(255,255,255,.12);
  border: 1px solid rgba(255,255,255,.28);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}
.sc-tap-hint::before {
  content: "";
  position: absolute;
  top: -10px; right: -10px; bottom: -10px; left: -10px;
  border-radius: 999px;
  border: 2px solid rgba(255,255,255,.5);
  animation: sc-pulse-ring 2.2s ease-out infinite;
}
@keyframes sc-pulse-ring {
  0% { transform: scale(0.85); opacity: .9; }
  100% { transform: scale(1.55); opacity: 0; }
}
.sc-tap-text {
  font-size: 13px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: .12em;
  color: rgba(255,255,255,.75);
  position: relative;
  z-index: 10;
  margin-top: 14px;
  text-shadow: 0 1px 8px rgba(0,0,0,.35);
}

/* ---------- Buscador / escaneo ---------- */
.sc-pantalla { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.sc-buscador-caja {
  flex-shrink: 0;
  background: #ffffff;
  border-bottom: 1px solid #e5e5e5;
  padding: 12px 20px;
}
.sc-buscador-wrap { position: relative; }
.sc-buscador-icono {
  position: absolute;
  left: 14px;
  top: 50%;
  margin-top: -10px;
  color: #a3a3a3;
  font-size: 18px;
}
.sc-buscador-input {
  width: 100%;
  border-radius: 12px;
  border: 2px solid #2563eb;
  background: #eff6ff;
  padding: 14px 14px 14px 42px;
  font-size: 16px;
  font-weight: 500;
  color: #171717;
}
.sc-buscador-ayuda { font-size: 13px; color: #a3a3a3; margin-top: 14px; margin-bottom: 4px; }
.sc-resultados {
  margin-top: 8px;
  border: 1px solid #e5e5e5;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 10px 22px -12px rgba(0,0,0,.28);
  overflow: hidden;
  max-height: 280px;
  overflow-y: auto;
}
.sc-resultado-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border: 0;
  border-bottom: 1px solid #f5f5f5;
  background: #ffffff;
  text-align: left;
}
.sc-resultado-item:last-child { border-bottom: 0; }
.sc-resultado-item:active { background: #eff6ff; }
.sc-resultado-texto { min-width: 0; padding-right: 10px; }
.sc-resultado-nombre {
  display: block;
  font-size: 15px;
  font-weight: 600;
  color: #171717;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sc-resultado-variante { display: block; font-size: 13px; color: #a3a3a3; }
.sc-resultado-precio { flex-shrink: 0; font-weight: 700; font-size: 15px; color: #1d4ed8; }
.sc-sin-resultados { text-align: center; font-size: 13px; color: #a3a3a3; padding: 12px 0; }

.sc-toast {
  flex-shrink: 0;
  margin: 12px 20px 0 20px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: 12px;
  padding: 10px 14px;
  display: flex;
  align-items: center;
}
.sc-toast-check { color: #059669; font-size: 18px; margin-right: 10px; }
.sc-toast-nombre { font-size: 15px; font-weight: 700; color: #065f46; }
.sc-toast-precio { font-size: 13px; color: #059669; }

.sc-error-caja {
  flex-shrink: 0;
  margin: 12px 20px 0 20px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 12px;
  padding: 10px 14px;
}
.sc-error-texto { font-size: 15px; font-weight: 600; color: #b91c1c; }

/* ---------- Carrito ---------- */
.sc-carrito { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; margin-top: 12px; }
.sc-carrito-head {
  flex-shrink: 0;
  padding: 0 20px 8px 20px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.sc-carrito-titulo { font-weight: 800; color: #171717; font-size: 17px; }
.sc-carrito-count { font-size: 13px; color: #a3a3a3; }
.sc-carrito-vacio {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 0 32px;
  color: #a3a3a3;
}
.sc-carrito-vacio-emoji { font-size: 34px; opacity: .5; margin-bottom: 8px; }
.sc-carrito-vacio-texto { font-size: 15px; max-width: 220px; }
.sc-carrito-lista { flex: 1 1 auto; overflow-y: auto; padding: 0 20px 12px 20px; }
.sc-item {
  display: flex;
  align-items: center;
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 14px;
  padding: 12px 14px;
  margin-bottom: 10px;
}
.sc-item-icono {
  width: 56px;
  height: 56px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid #ececec;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
  margin-right: 12px;
  overflow: hidden;
}
/* La foto del producto en el carrito. Entra entera en vez de recortada: las
   fotos vienen cuadradas con fondo blanco y el envase recortado, y al
   recortarlas se les perdería la etiqueta — que es justo lo que el cliente mira
   para reconocer cuál agregó. */
.sc-item-foto {
  width: 100%;
  height: 100%;
  object-fit: contain;
  padding: 3px;
  box-sizing: border-box;
}
.sc-item-info { flex: 1 1 auto; min-width: 0; }
.sc-item-nombre {
  font-size: 18px;
  font-weight: 600;
  color: #171717;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sc-item-detalle { font-size: 14px; color: #a3a3a3; margin-top: 2px; }
.sc-item-cant { display: flex; align-items: center; flex-shrink: 0; margin: 0 10px; }
.sc-btn-cant {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  border: 1px solid #d4d4d4;
  background: #ffffff;
  color: #737373;
  font-weight: 700;
  font-size: 19px;
  line-height: 1;
}
.sc-btn-cant[disabled] { opacity: .3; }
.sc-item-cant-num { width: 32px; text-align: center; font-weight: 700; font-size: 18px; }
.sc-item-total { width: 82px; text-align: right; font-size: 18px; font-weight: 700; color: #171717; flex-shrink: 0; }

.sc-footer {
  flex-shrink: 0;
  border-top: 1px solid #e5e5e5;
  background: #ffffff;
  padding: 14px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sc-footer-label { font-size: 14px; color: #a3a3a3; }
.sc-footer-total { font-size: 34px; font-weight: 800; color: #171717; letter-spacing: -0.02em; line-height: 1.15; }

/* ---------- Botones ---------- */
.sc-btn-primary {
  background: #2563eb;
  color: #ffffff;
  font-weight: 700;
  font-size: 16px;
  border: 0;
  border-radius: 12px;
  padding: 14px 26px;
}
.sc-btn-primary[disabled] { opacity: .4; }
.sc-btn-primary-full { display: block; width: 100%; border-radius: 16px; padding: 15px 0; }
.sc-btn-outline {
  border: 1px solid #d4d4d4;
  background: #ffffff;
  color: #404040;
  font-weight: 600;
  font-size: 15px;
  border-radius: 12px;
  padding: 13px 28px;
}
.sc-btn-link {
  display: block;
  width: 100%;
  text-align: center;
  font-size: 13px;
  color: #a3a3a3;
  font-weight: 600;
  background: transparent;
  border: 0;
  padding: 10px 0;
}

/* ---------- Paso del DNI para la factura ----------
   Pantalla completa y no un modal: es obligatoria, y un modal invita a
   buscarle la cruz para cerrarlo.
   Ojo con el WebView 83: la propiedad gap acá se usa solo dentro de grid
   (soportada desde Chrome 66); en flexbox no anda hasta la 84, por eso los
   márgenes del pie van a mano.
   Y nada de comillas invertidas en estos comentarios: todo este CSS vive
   dentro de un template literal de JavaScript y una comilla invertida le
   cierra el string a la mitad. */
.sc-dni {
  flex: 1 1 auto;
  overflow-y: auto;
  text-align: center;
  padding: 22px 20px 28px;
}
.sc-dni-icono { font-size: 40px; line-height: 1; }
.sc-dni-titulo { font-size: 27px; font-weight: 800; margin-top: 10px; color: #1c2530; }
.sc-dni-sub {
  font-size: 15px;
  color: #6b7681;
  margin: 6px auto 0;
  max-width: 420px;
}
.sc-dni-visor {
  margin: 20px auto 6px;
  max-width: 340px;
  background: #ffffff;
  border: 2px solid #2a78d6;
  border-radius: 12px;
  padding: 14px 18px;
  font-size: 32px;
  font-weight: 700;
  letter-spacing: .06em;
  color: #1c2530;
  min-height: 62px;
}
.sc-dni-visor-vacio { color: #c3cad1; font-weight: 400; }
.sc-dni-ayuda { font-size: 13px; color: #97a0a9; }
.sc-dni-teclado {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  grid-gap: 9px;
  gap: 9px;
  max-width: 340px;
  margin: 18px auto 0;
}
.sc-dni-tecla {
  background: #ffffff;
  border: 1px solid #dfe3e7;
  border-radius: 10px;
  padding: 15px 0;
  font-size: 24px;
  font-weight: 600;
  color: #1c2530;
}
.sc-dni-tecla-borrar { color: #6b7681; font-size: 20px; }
.sc-dni-tecla-ok {
  background: #17a866;
  border-color: #17a866;
  color: #ffffff;
  font-size: 17px;
}
.sc-dni-tecla-ok:disabled { background: #c3cad1; border-color: #c3cad1; }
.sc-dni-pie {
  display: flex;
  align-items: center;
  justify-content: space-between;
  max-width: 340px;
  margin: 20px auto 0;
  padding-top: 14px;
  border-top: 1px solid #e3e6e9;
}
.sc-dni-pie-label { font-size: 14px; color: #6b7681; }
.sc-dni-pie-total { font-size: 19px; font-weight: 800; color: #1c2530; }

/* ---------- Modales (identificar / pagar) ---------- */
.sc-modal-pantalla { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; position: relative; }
.sc-modal-fondo-lista { flex: 1 1 auto; overflow-y: auto; padding: 16px 20px; opacity: .3; pointer-events: none; }
.sc-modal-capa {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background: rgba(0,0,0,.4);
  display: flex;
  align-items: flex-end;
}
.sc-modal {
  background: #ffffff;
  border-radius: 24px 24px 0 0;
  width: 100%;
  max-height: 92%;
  display: flex;
  flex-direction: column;
  box-shadow: 0 -20px 40px rgba(0,0,0,.25);
  padding: 20px;
  overflow-y: auto;
}
@media (min-width: 640px) {
  .sc-modal-capa { align-items: center; justify-content: center; padding: 16px; }
  .sc-modal { border-radius: 24px; max-width: 520px; }
}
.sc-modal-paso {
  font-size: 12px;
  font-weight: 700;
  color: #2563eb;
  text-transform: uppercase;
  letter-spacing: .06em;
  margin-bottom: 4px;
}
.sc-modal-titulo { font-weight: 800; font-size: 19px; color: #171717; margin-bottom: 2px; }
.sc-modal-sub { font-size: 13px; color: #737373; margin-bottom: 16px; }

.sc-card {
  border-radius: 16px;
  padding: 14px;
  margin-bottom: 10px;
}
.sc-card-accent { background: #eff6ff; border: 1px solid rgba(37,99,235,.3); }
.sc-card-neutral { background: #fafafa; border: 1px solid #e5e5e5; }
.sc-card-purple { background: #faf5ff; border: 1px solid #e9d5ff; }
.sc-card-amber { background: #fffbeb; border: 1px solid #fde68a; }
.sc-card-titulo { font-size: 15px; font-weight: 700; color: #171717; }
.sc-card-titulo-sm { font-size: 13px; font-weight: 700; color: #171717; }
.sc-opcional { font-weight: 400; color: #a3a3a3; }
.sc-input {
  width: 100%;
  border-radius: 10px;
  border: 1px solid #d4d4d4;
  padding: 11px 12px;
  font-size: 15px;
  margin-top: 6px;
  background: #ffffff;
  color: #171717;
}
.sc-input-sm { padding: 7px 10px; font-size: 13px; }
.sc-hint { font-size: 13px; margin-top: 6px; }
.sc-hint-neutral { color: #a3a3a3; }
.sc-hint-ok { color: #059669; font-weight: 600; }
.sc-hint-info { color: #737373; font-weight: 600; }
.sc-hint-error { color: #dc2626; font-weight: 600; }

.sc-canje-titulo { font-size: 15px; font-weight: 700; color: #6b21a8; margin-bottom: 8px; }
.sc-canje-fila {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  background: #ffffff;
  border: 1px solid #e9d5ff;
  border-radius: 10px;
  padding: 8px 12px;
  margin-bottom: 6px;
  cursor: pointer;
}
.sc-canje-marca { display: flex; align-items: center; }
.sc-canje-check { margin-right: 8px; width: 18px; height: 18px; }
.sc-canje-saldo { font-size: 12px; color: #9333ea; text-align: right; }

.sc-puntos-fila {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}
.sc-puntos-texto { font-size: 15px; font-weight: 700; color: #78350f; padding-right: 10px; }
.sc-puntos-check { width: 22px; height: 22px; flex-shrink: 0; }
.sc-puntos-detalle { font-size: 12px; color: #b45309; margin-top: 4px; }

.sc-resumen-fila {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 15px;
  margin-bottom: 4px;
}
.sc-resumen-desc-verde { color: #059669; }
.sc-resumen-desc-violeta { color: #9333ea; }
.sc-resumen-desc-ambar { color: #b45309; }
.sc-total-box {
  background: #eff6ff;
  border: 1px solid rgba(37,99,235,.3);
  border-radius: 16px;
  padding: 16px;
  text-align: center;
  margin: 14px 0;
}
.sc-total-label {
  font-size: 12px;
  font-weight: 700;
  color: #1d4ed8;
  text-transform: uppercase;
  letter-spacing: .06em;
}
.sc-total-monto { font-size: 34px; font-weight: 800; color: #171717; letter-spacing: -0.02em; }
/* Cuando el total que se va a cobrar es el de efectivo, la caja se pone verde:
   el color confirma la decisión que acaba de tomar. */
.sc-total-box-efvo { background: #ecfdf3; border-color: rgba(5,150,105,.35); }
.sc-total-box-efvo .sc-total-label { color: #047857; }

/* Sugerencias (lib/sugerenciasTotem.ts, Gonzalo 28/11). Sin gap: márgenes. */
.sc-sug-pista { display: flex; align-items: center; margin-top: 10px; padding: 10px 12px; border-radius: 16px; background: #fef3c7; border: 2px dashed #d97706; }
.sc-sug-pista-foto { width: 52px; height: 52px; border-radius: 12px; background: #ffffff; margin-right: 12px; flex-shrink: 0; overflow: hidden; }
.sc-sug-pista-foto img { width: 52px; height: 52px; object-fit: contain; }
.sc-sug-pista-tx { flex: 1; min-width: 0; font-size: 15px; line-height: 1.3; color: #44403c; }
.sc-sug-pista-tx b { display: block; font-size: 16px; color: #1c1917; }
.sc-sug-pista-btn { margin-left: 10px; border: 0; border-radius: 12px; background: #d97706; color: #ffffff; font-weight: 800; font-size: 16px; padding: 10px 16px; }
.sc-combo-ok { margin-top: 10px; padding: 10px 14px; border-radius: 16px; background: #dcfce7; border: 2px solid #16a34a; color: #166534; font-weight: 800; font-size: 16px; }
.sc-item-alcanza { color: #b45309; font-weight: 700; }
.sc-sug-fondo { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 70; background: rgba(28,25,23,.6); display: flex; align-items: center; justify-content: center; padding: 24px; }
.sc-sug-caja { width: 100%; max-width: 560px; background: #ffffff; border-radius: 28px; padding: 26px 26px 20px; text-align: center; }
.sc-sug-eti { display: inline-block; border-radius: 999px; padding: 5px 14px; font-size: 14px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; background: #fef3c7; color: #92400e; }
.sc-sug-titulo { margin: 14px 0 6px; font-size: 28px; font-weight: 800; line-height: 1.15; color: #1c1917; }
.sc-sug-frase { margin: 0; font-size: 18px; color: #57534e; }
.sc-sug-fotos { display: flex; justify-content: center; align-items: center; margin: 18px 0 8px; }
.sc-sug-foto { position: relative; width: 120px; height: 120px; border-radius: 18px; background: #f7f8f4; margin: 0 6px; overflow: hidden; }
.sc-sug-foto img { width: 120px; height: 120px; object-fit: contain; }
.sc-sug-foto-grande { width: 200px; height: 200px; }
.sc-sug-foto-grande img { width: 200px; height: 200px; }
.sc-sug-foto-falta { border: 3px solid #d97706; background: #fff7ed; }
.sc-sug-mas { font-size: 22px; font-weight: 800; color: #a8a29e; }
.sc-sug-nombre { margin: 6px 0 0; font-size: 19px; font-weight: 800; color: #1c1917; }
.sc-sug-opciones { display: flex; flex-wrap: wrap; justify-content: center; margin: 10px 0 4px; }
.sc-sug-opcion { border: 2px solid #d6d3d1; background: #ffffff; border-radius: 999px; padding: 9px 16px; margin: 4px; font-size: 16px; font-weight: 700; color: #1c1917; }
.sc-sug-opcion-on { border-color: #1c1917; background: #1c1917; color: #ffffff; }
.sc-sug-precios { margin: 12px 0 16px; }
.sc-sug-precios s { color: #a8a29e; font-size: 20px; margin-right: 12px; }
.sc-sug-precios strong { font-size: 34px; color: #1c1917; }
.sc-sug-ahorro { display: inline-block; margin-left: 12px; border-radius: 999px; padding: 4px 12px; background: #dcfce7; color: #166534; font-weight: 800; font-size: 16px; }
.sc-sug-si { width: 100%; border: 0; border-radius: 20px; background: #3f6b4f; color: #ffffff; font-weight: 800; font-size: 22px; padding: 18px; }
.sc-sug-si small { display: block; font-weight: 600; font-size: 15px; opacity: .85; margin-top: 2px; }
.sc-sug-no { width: 100%; border: 0; background: transparent; color: #57534e; font-weight: 700; font-size: 18px; padding: 14px; margin-top: 6px; }
.sc-alcanza { position: fixed; left: 24px; right: 24px; bottom: 140px; z-index: 60; display: flex; align-items: center; padding: 18px 20px; border-radius: 22px; background: #1c3a2e; color: #ffffff; box-shadow: 0 16px 40px rgba(0,0,0,.3); }
.sc-alcanza-av { width: 56px; height: 56px; border-radius: 50%; background: #86efac; color: #14532d; font-size: 28px; display: flex; align-items: center; justify-content: center; margin-right: 16px; flex-shrink: 0; }
.sc-alcanza b { display: block; font-size: 22px; }
.sc-alcanza span { font-size: 17px; opacity: .9; }

/* El aviso del carrito: aparece mientras carga productos, antes de decidir. */
.sc-efvo-aviso {
  display: flex;
  align-items: center;
  gap: 12px;
  background: #ecfdf3;
  border: 1px solid rgba(5,150,105,.3);
  border-radius: 16px;
  padding: 12px 14px;
  margin-top: 10px;
}
.sc-efvo-emoji { font-size: 26px; flex-shrink: 0; }
.sc-efvo-tx { flex: 1; min-width: 0; }
.sc-efvo-titulo { font-size: 16px; font-weight: 800; color: #065f46; line-height: 1.25; }
.sc-efvo-sub { font-size: 13px; color: #047857; margin-top: 2px; }
.sc-efvo-pct { font-size: 22px; font-weight: 800; color: #065f46; flex-shrink: 0; }
.sc-item-efvo { color: #047857; font-weight: 600; }

.sc-pago-btn {
  position: relative;
  display: flex;
  align-items: center;
  text-align: left;
  width: 100%;
  border: 2px solid #e5e5e5;
  background: #ffffff;
  border-radius: 16px;
  padding: 12px 14px;
  margin-bottom: 10px;
}
.sc-pago-btn-sel { border-color: #2563eb; background: #eff6ff; }
/* El monto de cada forma de pago, a la derecha del nombre. */
.sc-pago-monto { margin-left: auto; text-align: right; flex-shrink: 0; padding-left: 10px; }
.sc-pago-monto-nro { display: block; font-size: 21px; font-weight: 800; color: #171717; letter-spacing: -0.02em; }
.sc-pago-monto-antes { display: block; font-size: 12px; color: #737373; margin-top: 1px; }
.sc-pago-tag {
  position: absolute;
  top: -10px;
  left: 14px;
  background: #059669;
  color: #ffffff;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  padding: 3px 10px;
  letter-spacing: .03em;
}
.sc-pago-icono {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid #e5e5e5;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
  margin-right: 12px;
}
.sc-pago-nombre { display: block; font-weight: 700; font-size: 15px; color: #171717; }
.sc-pago-desc { display: block; font-size: 13px; color: #737373; }
.sc-pago-proximamente {
  display: flex;
  align-items: center;
  border: 2px dashed #e5e5e5;
  border-radius: 16px;
  padding: 12px 14px;
  margin-bottom: 4px;
  opacity: .45;
}

/* ---------- Pantallas finales ---------- */
.sc-final {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px 32px;
  /* La pantalla de "listo" ahora lleva el QR y las dos opciones: en una
     pantalla corta tiene que poder desplazarse en vez de recortarse. */
  overflow-y: auto;
}
.sc-final-emoji { font-size: 40px; margin-bottom: 8px; }
.sc-final-titulo { font-size: 23px; font-weight: 800; color: #171717; margin-bottom: 6px; }
.sc-final-texto { font-size: 15px; color: #737373; max-width: 320px; margin-bottom: 16px; }
.sc-final-monto { font-size: 30px; font-weight: 800; color: #171717; }
.sc-final-pedido { font-size: 13px; color: #a3a3a3; margin-bottom: 16px; }
.sc-esperando { display: flex; align-items: center; font-size: 13px; color: #a3a3a3; }
.sc-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10b981;
  margin-right: 8px;
  animation: sc-latido 1.6s ease-in-out infinite;
}
@keyframes sc-latido { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
.sc-mp-badge {
  display: flex;
  align-items: center;
  background: #eef9f1;
  color: #00a650;
  font-weight: 700;
  font-size: 13px;
  padding: 7px 14px;
  border-radius: 999px;
  margin-bottom: 14px;
}
.sc-qr-box {
  width: 190px;
  height: 190px;
  background: #ffffff;
  border-radius: 16px;
  border: 1px solid #e5e5e5;
  box-shadow: 0 6px 16px -8px rgba(0,0,0,.25);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
  overflow: hidden;
}
.sc-qr-img { width: 100%; height: 100%; object-fit: contain; }
.sc-qr-error { color: #d4d4d4; font-size: 13px; padding: 0 8px; text-align: center; }

/* ---------- Pantalla final: comprobante ---------- */
.sc-check-ok {
  width: 76px;
  height: 76px;
  border-radius: 999px;
  background: #ecfdf5;
  border: 2px solid #a7f3d0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 38px;
  margin-bottom: 14px;
}
.sc-sub-final { font-size: 16px; color: #737373; margin-bottom: 4px; }
.sc-card-qr {
  width: 100%;
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 20px;
  padding: 22px 20px 20px;
  margin-bottom: 18px;
  text-align: center;
}
.sc-card-qr-titulo { font-size: 18px; font-weight: 800; color: #171717; margin-bottom: 3px; }
.sc-card-qr-desc { font-size: 14px; color: #737373; margin-bottom: 16px; }
.sc-qr-img-grande { display: block; width: 190px; height: 190px; margin: 0 auto; }
.sc-card-qr-pie { font-size: 12.5px; color: #a3a3a3; margin-top: 14px; }
.sc-aviso-salida {
  font-size: 15px;
  font-weight: 700;
  color: #1d4ed8;
  background: #eff6ff;
  border: 1px solid rgba(37,99,235,.3);
  border-radius: 12px;
  padding: 12px 16px;
  width: 100%;
}
/* Con qué se paga el QR (28/11): cualquier billetera o banco. */
.sc-billeteras { font-size: 14px; color: #737373; line-height: 1.4; max-width: 440px; margin: -6px auto 14px; text-align: center; }
/* Saldo a favor (28/11): el vuelto guardado. Sin gap ni inset: WebView 83. */
.sc-card-saldo { background: #2d2d2d; color: #ededed; text-align: center; }
.sc-saldo-label { font-size: 13px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: #b6bca2; margin: 0; }
.sc-saldo-monto { font-size: 38px; font-weight: 900; color: #ffffff; margin: 4px 0; }
.sc-saldo-texto { font-size: 15px; line-height: 1.4; color: #d6d6d0; margin: 0 0 10px; }
.sc-saldo-ok { font-size: 17px; font-weight: 800; color: #b6bca2; margin: 0 0 6px; }
.sc-saldo-btn { display: block; width: 100%; margin-top: 10px; background: #b6bca2; color: #2d2d2d; border: 0; border-radius: 14px; padding: 14px; font-size: 17px; font-weight: 900; }
.sc-saldo-btn:disabled { opacity: .5; }
.sc-saldo-link { display: block; width: 100%; margin-top: 8px; background: none; border: 0; color: #d6d6d0; font-size: 14px; font-weight: 700; text-decoration: underline; }
.sc-saldo-pagado { font-size: 16px; font-weight: 800; color: #3f4d33; background: #eef0e8; border: 1.5px solid #b6bca2; border-radius: 12px; padding: 10px 14px; margin: 8px 0 4px; }
/* La historia para Instagram (28/11): está dentro del comprobante del celular.
   Sin gap ni inset: WebView 83. */
.sc-historia-aviso {
  width: 100%;
  display: flex;
  align-items: center;
  background: #2d2d2d;
  color: #ededed;
  border-radius: 14px;
  padding: 12px 16px;
  margin-bottom: 14px;
  text-align: left;
}
.sc-historia-aviso-ic { font-size: 28px; margin-right: 12px; flex-shrink: 0; }
.sc-historia-aviso p { font-size: 15px; line-height: 1.35; margin: 0; }
.sc-historia-aviso b { color: #b6bca2; }
.sc-btn-nueva {
  margin-top: 28px;
  background: transparent;
  border: 0;
  color: #a3a3a3;
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline;
}


/* Aviso antes de volver solo al inicio por inactividad. */
.sc-inactividad {
  position: fixed;
  left: 16px;
  right: 16px;
  bottom: 16px;
  z-index: 60;
  background: #171717;
  color: #ffffff;
  border-radius: 16px;
  padding: 14px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-shadow: 0 18px 36px -14px rgba(0,0,0,.6);
}
.sc-inactividad-texto { font-size: 15px; font-weight: 600; padding-right: 14px; }
.sc-inactividad-sub { display: block; font-size: 13px; font-weight: 400; color: #bdbdbd; margin-top: 2px; }
.sc-inactividad-btn {
  flex-shrink: 0;
  background: #ffffff;
  color: #171717;
  font-weight: 700;
  font-size: 15px;
  border: 0;
  border-radius: 10px;
  padding: 11px 20px;
}
`;

const PAQUETE_RAWBT = "ru.a402d.rawbtprinter";

// Panel para averiguar por qué no imprime, en vez de probar a ciegas.
// Se abre con ?diagnostico=1 en la URL. Muestra qué expone el navegador del
// totem y deja disparar cada método de impresión por separado.
function PanelDiagnostico({ local }: { local: string }) {
  const [info, setInfo] = useState<ReturnType<typeof diagnosticoImpresion> | null>(null);
  const [ultimo, setUltimo] = useState<string>("—");

  useEffect(() => setInfo(diagnosticoImpresion()), []);

  const datosDePrueba = (): DatosTicket => ({
    numeroPedido: "PRUEBA",
    local,
    medioPago: "Efectivo",
    fecha: new Date(),
    lineas: [{ nombre: "Producto de prueba", variante: null, cantidad: 1, precioUnitario: 1000, importe: 1000 }],
    subtotal: 1000,
    descuentos: [],
    total: 1000,
  });

  const ticketDePrueba = () => construirTicketEscPos(datosDePrueba());

  function probar(nombre: string, accion: () => void) {
    try {
      accion();
      setUltimo(`${nombre}: ejecutado sin error`);
    } catch (e) {
      setUltimo(`${nombre}: ERROR — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const caja: React.CSSProperties = {
    position: "fixed",
    top: 10,
    left: 10,
    right: 10,
    zIndex: 999,
    background: "#111827",
    color: "#f9fafb",
    borderRadius: 12,
    padding: 14,
    fontSize: 13,
    fontFamily: "monospace",
    maxHeight: "70%",
    overflowY: "auto",
  };
  const boton: React.CSSProperties = {
    display: "block",
    width: "100%",
    marginTop: 8,
    padding: "12px 10px",
    borderRadius: 8,
    border: 0,
    background: "#2563eb",
    color: "#fff",
    fontSize: 14,
    fontWeight: 700,
  };

  return (
    <div style={caja}>
      <p style={{ fontWeight: 700, marginBottom: 8 }}>Diagnóstico de impresión</p>
      <p>Interfaz de Fully: {info?.hayInterfazFully ? "SÍ" : "NO"}</p>
      <p>Tiene startIntent: {info?.tieneStartIntent ? "SÍ" : "NO"}</p>
      <p style={{ wordBreak: "break-all" }}>Funciones: {info?.funcionesFully.join(", ") || "(ninguna)"}</p>
      <p style={{ wordBreak: "break-all", marginTop: 8, color: "#93c5fd" }}>{info?.userAgent}</p>
      <p style={{ marginTop: 10, color: "#fde68a" }}>Último intento → {ultimo}</p>

      <button
        style={boton}
        onClick={() =>
          probar("fully.startIntent", () => {
            const fully = (window as unknown as { fully?: { startIntent?: (u: string) => void } }).fully;
            if (!fully?.startIntent) throw new Error("no existe fully.startIntent");
            fully.startIntent(urlImpresionRawBt(ticketDePrueba()));
          })
        }
      >
        1) Probar fully.startIntent
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("location rawbt:", () => {
            window.location.href = urlImpresionRawBt(ticketDePrueba());
          })
        }
      >
        2) Probar rawbt: directo
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("intent://", () => {
            const b64 = urlImpresionRawBt(ticketDePrueba()).replace("rawbt:", "");
            window.location.href = `intent:${b64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
          })
        }
      >
        3) Probar intent:// a RawBT
      </button>

      <button style={boton} onClick={() => probar("window.print", () => window.print())}>
        4) Probar window.print()
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("fully.startIntent(intent://)", () => {
            const fully = (window as unknown as { fully?: { startIntent?: (u: string) => void } }).fully;
            if (!fully?.startIntent) throw new Error("no existe fully.startIntent");
            const b64 = urlImpresionRawBt(ticketDePrueba()).replace("rawbt:", "");
            fully.startIntent(`intent:${b64}#Intent;scheme=rawbt;package=${PAQUETE_RAWBT};end;`);
          })
        }
      >
        5) fully.startIntent con intent://
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("fully.startIntentBySending", () => {
            const fully = (window as unknown as { fully?: { startIntentBySending?: (u: string) => void } }).fully;
            if (!fully?.startIntentBySending) throw new Error("no existe startIntentBySending");
            fully.startIntentBySending(urlImpresionRawBt(ticketDePrueba()));
          })
        }
      >
        6) fully.startIntentBySending
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("startIntentBySending(texto)", () => {
            const fully = (window as unknown as { fully?: { startIntentBySending?: (u: string) => void } }).fully;
            if (!fully?.startIntentBySending) throw new Error("no existe startIntentBySending");
            fully.startIntentBySending(construirTextoTicket(datosDePrueba()).join("\n"));
          })
        }
      >
        8) Compartir el TEXTO del ticket a RawBT
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("startIntent(rawbt:texto)", () => {
            const fully = (window as unknown as { fully?: { startIntent?: (u: string) => void } }).fully;
            if (!fully?.startIntent) throw new Error("no existe fully.startIntent");
            fully.startIntent("rawbt:" + encodeURIComponent(construirTextoTicket(datosDePrueba()).join("\n")));
          })
        }
      >
        9) startIntent con rawbt: + texto plano
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("startIntent(rawbt:base64 escapado)", () => {
            const fully = (window as unknown as { fully?: { startIntent?: (u: string) => void } }).fully;
            if (!fully?.startIntent) throw new Error("no existe fully.startIntent");
            // El base64 lleva "+", "/" y "=", que son caracteres especiales
            // dentro de una URL. Sin escaparlos, la dirección se corta y por
            // eso los intentos con ESC/POS no llegaban.
            const b64 = urlImpresionRawBt(ticketDePrueba()).replace("rawbt:base64,", "");
            fully.startIntent("rawbt:base64," + encodeURIComponent(b64));
          })
        }
      >
        10) rawbt: + ESC/POS escapado (mejor formato)
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("fully.print()", () => {
            const fully = (window as unknown as { fully?: { print?: () => void } }).fully;
            if (!fully?.print) throw new Error("no existe fully.print");
            fully.print();
          })
        }
      >
        11) fully.print() (impresión propia de Fully)
      </button>

      <button
        style={boton}
        onClick={() =>
          probar("fully.startApplication", () => {
            const fully = (window as unknown as { fully?: { startApplication?: (p: string) => void } }).fully;
            if (!fully?.startApplication) throw new Error("no existe startApplication");
            fully.startApplication(PAQUETE_RAWBT);
          })
        }
      >
        7) Abrir RawBT (verifica el nombre del paquete)
      </button>
    </div>
  );
}

export default function SelfCheckoutApp({
  local,
  productos,
  variantes,
  marcas,
  stock,
  clima: climaInicial,
  esDeNoche: esDeNocheInicial,
  montoPideDni,
  version,
  combos: combosIniciales = [],
  sugerencias = null,
}: {
  /** La versión publicada cuando se abrió esta página (ver lib/version.ts). */
  version: string;
  /** Qué ofrecer antes de pagar (lib/sugerenciasServidor.ts). */
  sugerencias?: ConfigSugerencias | null;
  /** Combos activos (lib/combos.ts): bajan solos si están sus productos. */
  combos?: Combo[];
  local: Local;
  // Tipos recortados a propósito: esta pantalla es pública y solo recibe las
  // columnas que puede mostrar. Ver app/self-checkout/[idLocal]/page.tsx.
  productos: ProductoPublico[];
  variantes: VarianteTotem[];
  marcas: MarcaPublica[];
  stock: StockTotem[];
  clima: Clima;
  esDeNoche: boolean;
  /** Monto a partir del cual ARCA exige el DNI del comprador. 0 = nunca. */
  montoPideDni: number;
}) {
  const [paso, setPaso] = useState<Paso>("reposo");

  // El cielo del reposo se vuelve a pedir cada 10 minutos: el tótem se abre a
  // la mañana y antes quedaba de día toda la noche (Gonzalo, 2026-11-09).
  //
  // Y los dos tótems tienen que cambiar juntos (Gonzalo, 2026-11-12: uno quedó
  // de día y el otro de noche):
  //   - el clima se pide a la misma hora en los dos: al cumplirse cada 10
  //     minutos del reloj (19:50, 20:00…), no 10 minutos después de prenderse;
  //   - si es de noche lo decide cada tótem con su reloj, cada 30 segundos, con
  //     el amanecer y el atardecer de hoy: pasan a la noche en el mismo minuto;
  //   - por una URL fija (app/api/self-checkout/cielo) y no por un Server
  //     Action, que después de un deploy deja de existir y el cielo se clavaba.
  const [cielo, setCielo] = useState<{ clima: Clima; esDeNoche: boolean; amanecer: number | null; atardecer: number | null }>({
    clima: climaInicial,
    esDeNoche: esDeNocheInicial,
    amanecer: null,
    atardecer: null,
  });
  const { clima, esDeNoche } = cielo;
  useEffect(() => {
    let vivo = true;
    let proxima: ReturnType<typeof setTimeout> | null = null;
    const pedir = () => {
      fetch(`/api/self-checkout/cielo?local=${encodeURIComponent(local.id_local)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((nuevo: { clima: Clima; esDeNoche: boolean; amanecer?: number | null; atardecer?: number | null } | null) => {
          if (!vivo || !nuevo) return;
          const amanecer = nuevo.amanecer ?? null;
          const atardecer = nuevo.atardecer ?? null;
          const noche = amanecer !== null && atardecer !== null ? esDeNocheSegunSol(amanecer, atardecer, Date.now()) : nuevo.esDeNoche;
          setCielo((prev) =>
            prev.clima === nuevo.clima && prev.esDeNoche === noche && prev.amanecer === amanecer && prev.atardecer === atardecer
              ? prev
              : { clima: nuevo.clima, esDeNoche: noche, amanecer, atardecer }
          );
        })
        .catch(() => {});
    };
    const programar = () => {
      // 5 segundos después de cada múltiplo de 10 minutos del reloj.
      const falta = CIELO_POLL_MS - (Date.now() % CIELO_POLL_MS) + 5000;
      proxima = setTimeout(() => {
        pedir();
        programar();
      }, falta);
    };
    const primera = setTimeout(pedir, 0);
    programar();
    const reloj = setInterval(() => {
      setCielo((prev) => {
        if (prev.amanecer === null || prev.atardecer === null) return prev;
        const noche = esDeNocheSegunSol(prev.amanecer, prev.atardecer, Date.now());
        return noche === prev.esDeNoche ? prev : { ...prev, esDeNoche: noche };
      });
    }, 30_000);
    return () => {
      vivo = false;
      clearTimeout(primera);
      if (proxima) clearTimeout(proxima);
      clearInterval(reloj);
    };
  }, [local.id_local]);

  // En el totem las imágenes no llegan a cargar (ver el comentario grande de
  // CSS_TOTEM). Si fallan, se esconden y quedan el degradé de cielo y el
  // nombre escrito — así no se ven los íconos de imagen rota.
  const [fotoClimaFallo, setFotoClimaFallo] = useState(false);
  const [logoFallo, setLogoFallo] = useState(false);

  // El totem queda prendido todo el día sin que nadie lo recargue — el
  // stock que trajo el servidor al abrirse la pestaña se iría
  // desactualizando con cada entrega, ajuste o venta que pase mientras
  // tanto en cualquier otro lado (POS, otro totem, Stock). Se vuelve a
  // consultar solo, todo el tiempo, para que el disponible que ve el
  // cliente sea siempre el real.
  const [stockEnVivo, setStockEnVivo] = useState<Map<string, number>>(
    () => new Map(stock.map((s) => [s.id_variante, s.cantidad]))
  );
  useEffect(() => {
    let cancelado = false;
    async function actualizar() {
      try {
        const filas = await obtenerStockLocal(local.id_local);
        if (cancelado || filas.length === 0) return;
        // Se actualiza solo lo que efectivamente llegó en esta consulta —
        // nunca se reemplaza el mapa entero. Así, si una consulta viene
        // incompleta (falta algún producto puntual, algo que puede pasar
        // ante un problema pasajero del lado de la base de datos), ese
        // producto conserva su último stock bueno conocido en vez de
        // quedar en 0 por error.
        setStockEnVivo((prev) => {
          const map = new Map(prev);
          filas.forEach((f) => map.set(f.idVariante, f.cantidad));
          return map;
        });
      } catch {
        // Falla de red pasajera — se mantiene el último stock conocido.
      }
    }
    const id = setInterval(actualizar, STOCK_POLL_MS);
    return () => {
      cancelado = true;
      clearInterval(id);
    };
  }, [local.id_local]);

  // Los PRECIOS se actualizan solos, como el stock: un cambio impacta en el
  // acto y sin recargar. Antes había que esperar la recarga de abajo, que
  // pasa cada 10 minutos y solo en reposo — una tarde ocupada podía quedarse
  // toda con el precio viejo.
  const [preciosEnVivo, setPreciosEnVivo] = useState<PreciosEnVivo | null>(null);
  // Se prende cuando aparece o desaparece un producto. Eso sí necesita
  // rearmar la página, y es lo único que la necesita.
  const [hayCatalogoNuevo, setHayCatalogoNuevo] = useState(false);
  // Los combos se refrescan con los precios (obtenerPreciosLocal), sin recargar.
  const [combos, setCombos] = useState<Combo[]>(combosIniciales);
  // Promo de marca llevando otra cosa (lib/promoMarca.ts, 16/12). Llega con los precios.
  const [promoMarca, setPromoMarca] = useState<PromoMarca | null>(null);
  // Black Friday (Gonzalo, 27/11): cartel en la pantalla de inicio hasta el lunes 30. Se apaga
  // solo el martes 1/12 a las 0 h (el tótem queda prendido días: se revisa cada 10 minutos).
  const [blackFriday, setBlackFriday] = useState(() => Date.now() < Date.parse("2026-12-01T03:00:00Z"));
  useEffect(() => {
    if (!blackFriday) return;
    const t = setInterval(() => setBlackFriday(Date.now() < Date.parse("2026-12-01T03:00:00Z")), 10 * 60 * 1000);
    return () => clearInterval(t);
  }, [blackFriday]);
  // Navidad (Gonzalo, 4/12): del 8/12 al 6/1 la pantalla de inicio es la del pino
  // (components/TotemNavidad.tsx). Se prende y se apaga sola (se revisa cada 10
  // minutos: el tótem queda prendido días). Con ?navidad=1 se ve antes, para probarla.
  const [navidad, setNavidad] = useState(
    () => esNavidad(Date.now()) || (typeof window !== "undefined" && /[?&]navidad=1(&|$)/.test(window.location.search))
  );
  useEffect(() => {
    if (/[?&]navidad=1(&|$)/.test(window.location.search)) return;
    const t = setInterval(() => setNavidad(esNavidad(Date.now())), 10 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const idsCargados = useMemo(() => new Set(variantes.map((v) => v.id_variante)), [variantes]);
  const productosCargados = useMemo(() => new Map(productos.map((p) => [p.id_producto, p.nombre])), [productos]);

  useEffect(() => {
    let cancelado = false;
    async function actualizar() {
      try {
        const p = await obtenerPreciosLocal();
        if (cancelado || p.variantes.length === 0) return;

        // La misma consulta sirve para detectar altas y bajas: si la lista de
        // productos activos ya no es la que se cargó al abrir, hay catálogo
        // nuevo. Comparar tamaños no alcanza — un alta y una baja a la vez
        // dejarían el mismo total.
        // También un producto que ya existía y recién ahora tiene precio: al
        // abrir el tótem no vino (sin precio no se muestra) y si no, recién
        // aparecía con la recarga de las 4 (las aceitunas Doña Juana, 2026-11-11).
        const distinto =
          p.variantes.length !== idsCargados.size ||
          p.variantes.some((v) => !idsCargados.has(v.idVariante)) ||
          p.productos.some((x) => (x.precio ?? 0) > 0 && !productosCargados.has(x.idProducto)) ||
          // Y un nombre cambiado: si no, el precio nuevo se veía con el nombre viejo hasta
          // las 4 (las bananitas a $4.500 decían «100 g», 28/12).
          // El cargado puede traer la marca atrás, «(Entre Nuts)»: eso no es un cambio.
          (p.nombres ?? []).some((x) => {
            const cargado = productosCargados.get(x.idProducto);
            return cargado !== undefined && cargado !== x.nombre && !cargado.startsWith(`${x.nombre} (`);
          });
        if (distinto) setHayCatalogoNuevo(true);
        // Los combos, con la misma consulta: si cambió un precio, se ve sin recargar (17/11).
        if (p.combos) {
          const nuevos = p.combos;
          setCombos((prev) => (JSON.stringify(prev) === JSON.stringify(nuevos) ? prev : nuevos));
        }
        // La promo de marca (16/12), con la misma consulta: se prende y se apaga sola por fecha.
        const promoNueva = p.promoMarca ?? null;
        setPromoMarca((prev) => (JSON.stringify(prev) === JSON.stringify(promoNueva) ? prev : promoNueva));

        setPreciosEnVivo((prev) => {
          // Si no cambió ningún precio no se toca el estado. En la placa del
          // totem un re-render de más se nota, y lo normal es que estos
          // números no cambien en todo el día.
          const igual = (a: PrecioPar | undefined, venta: number | null, efectivo: number | null) =>
            a !== undefined && a.venta === venta && a.efectivo === efectivo;
          if (
            prev &&
            p.variantes.every((v) => igual(prev.variantes.get(v.idVariante), v.precio, v.precioEfectivo)) &&
            p.productos.every((x) => igual(prev.productos.get(x.idProducto), x.precio, x.precioEfectivo))
          ) {
            return prev;
          }
          return {
            variantes: new Map(
              p.variantes.map((v) => [v.idVariante, { venta: v.precio, efectivo: v.precioEfectivo }])
            ),
            productos: new Map(
              p.productos.map((x) => [x.idProducto, { venta: x.precio, efectivo: x.precioEfectivo }])
            ),
          };
        });
      } catch {
        // Falla de red pasajera — se mantienen los últimos precios buenos.
      }
    }
    actualizar();
    const id = setInterval(actualizar, PRECIOS_POLL_MS);
    return () => {
      cancelado = true;
      clearInterval(id);
    };
  }, [idsCargados, productosCargados]);

  // La recarga completa ya no va por reloj.
  //
  // Antes se recargaba cada 10 minutos pasara lo que pasara: en la placa del
  // totem eso son unos segundos de pantalla en blanco, 144 veces por día, y
  // desde afuera parece que se rompió. Ahora recarga solo cuando hay un
  // producto nuevo o dado de baja — lo único que de verdad necesita rearmar
  // la página, porque los precios ya se actualizan solos.
  //
  // Y siempre en reposo: nunca en medio de una compra.
  useEffect(() => {
    if (!hayCatalogoNuevo || paso !== "reposo") return;
    // Un respiro antes de recargar, por si alguien acaba de tocar la pantalla
    // y el paso está por cambiar.
    const id = setTimeout(() => window.location.reload(), 4000);
    return () => clearTimeout(id);
  }, [hayCatalogoNuevo, paso]);

  // Red de seguridad: una vez por día, de madrugada, para levantar cambios
  // que no cambian la lista de productos (un nombre, una foto). A esa hora el
  // local está cerrado y el parpadeo no lo ve nadie.
  useEffect(() => {
    const id = setInterval(() => {
      const hora = new Date().getHours();
      if (hora === 4 && paso === "reposo") window.location.reload();
    }, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [paso]);

  // Gotas de la pantalla de reposo con lluvia/tormenta — se calculan una
  // sola vez por clima (no en cada render) para que no "salten" de lugar.
  const gotas = useMemo(() => {
    if (clima !== "lluvia" && clima !== "tormenta") return [];
    // Pocas gotas a propósito: la placa del totem (RK3566) se arrastra si
    // tiene que animar muchas a la vez, y visualmente no cambia nada.
    const cantidad = clima === "tormenta" ? 30 : 20;
    const velocidad = clima === "tormenta" ? 1.6 : 0.9;
    const minLen = clima === "tormenta" ? 18 : 14;
    const maxLen = clima === "tormenta" ? 28 : 20;
    return Array.from({ length: cantidad }, () => ({
      left: Math.random() * 110 - 5,
      height: minLen + Math.random() * (maxLen - minLen),
      opacity: 0.4 + Math.random() * 0.5,
      duration: (0.45 + Math.random() * 0.35) / velocidad,
      delay: -Math.random() * 2,
    }));
  }, [clima]);

  // Nubes de la pantalla de reposo. Igual que las gotas, se calculan una
  // sola vez por clima para que no salten de lugar en cada render. Con
  // tormenta van más rápido y más bajas.
  const nubes = useMemo(() => {
    const apuradas = clima === "tormenta";
    return [
      { top: 6, ancho: 62, alto: 20, dur: apuradas ? 48 : 95, delay: 0, op: 0.55 },
      { top: 20, ancho: 44, alto: 14, dur: apuradas ? 34 : 68, delay: -22, op: 0.4 },
      { top: 38, ancho: 78, alto: 24, dur: apuradas ? 62 : 125, delay: -50, op: 0.32 },
      { top: 62, ancho: 52, alto: 16, dur: apuradas ? 42 : 84, delay: -12, op: 0.28 },
    ];
  }, [clima]);

  // Estrellas: solo con cielo despejado de noche, y calculadas una sola vez.
  const estrellas = useMemo(() => {
    if (!esDeNoche || clima !== "soleado") return [];
    return Array.from({ length: 26 }, () => ({
      left: Math.random() * 100,
      top: Math.random() * 62,
      tam: 2 + Math.random() * 2.5,
      dur: 1.6 + Math.random() * 3.4,
      delay: -Math.random() * 4,
    }));
  }, [esDeNoche, clima]);

  // Relámpago al azar en tormenta — cambiar la key remonta el div y
  // reinicia la animación CSS cada vez, sin necesidad de refs.
  const [flashKey, setFlashKey] = useState(0);
  useEffect(() => {
    if (clima !== "tormenta") return;
    const id = setInterval(() => setFlashKey((k) => k + 1), 3200 + Math.random() * 2600);
    return () => clearInterval(id);
  }, [clima]);

  const [carrito, setCarrito] = useState<Record<string, number>>({});
  // Sugerencias (lib/sugerenciasTotem.ts): una sola vez por compra, al tocar «Ir a pagar».
  const [sugOfrecida, setSugOfrecida] = useState(false);
  const [modalSug, setModalSug] = useState<Sugerencia | null>(null);
  const [opcionSug, setOpcionSug] = useState<string | null>(null);
  // Lo que sumó por la sugerencia y le alcanza el operativo (por variante).
  const [alcanzar, setAlcanzar] = useState<Record<string, true>>({});
  const [avisoAlcanza, setAvisoAlcanza] = useState<string | null>(null);
  // Rota el impulso entre compras (cambia en cada «volver a empezar»).
  const [semillaSug, setSemillaSug] = useState(0);
  const [dni, setDni] = useState("");
  // DNI para la factura. Solo se pide cuando la compra supera el monto a
  // partir del cual ARCA obliga a identificar al comprador, y solo si el
  // cliente no se identificó ya con sus puntos WiiGo (ahí ya tenemos el dato).
  const [dniFactura, setDniFactura] = useState("");
  const [codigoProfesional, setCodigoProfesional] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [medioPagoElegido, setMedioPagoElegido] = useState<MedioPago>("EFECTIVO");

  const [pedido, setPedido] = useState<{
    idVenta: string;
    numero: number;
    total: number;
    descuento: number;
    qrImagen?: string;
    /** Lo que pagó con su saldo a favor (28/11). */
    saldoUsado?: number;
  } | null>(
    null
  );
  // QR del comprobante para el celular del cliente. Lo arma el servidor
  // cuando la venta pasa a PAGADA (ver app/api/self-checkout/estado-pedido).
  const [qrComprobante, setQrComprobante] = useState<string | null>(null);
  // Si la venta se facturó sola (depende del medio de pago y de lo que esté
  // tildado en Configuración), detrás del QR hay una factura de verdad y hay
  // que decírselo al cliente con esas palabras.
  const [facturada, setFacturada] = useState(false);
  const [profesional, setProfesional] = useState<{
    idProfesional: string;
    nombre: string;
    tienePin: boolean;
    saldosPorMarca: { idMarca: string; nombreMarca: string; saldo: number; tipoRecompensa: string }[];
  } | null>(null);
  const [marcasCanje, setMarcasCanje] = useState<Set<string>>(new Set());
  const [pinCanje, setPinCanje] = useState("");
  const [codigoInfo, setCodigoInfo] = useState<{ nombre: string | null; error: string | null } | null>(null);
  const [buscandoCodigo, setBuscandoCodigo] = useState(false);
  const [clienteInfo, setClienteInfo] = useState<{ existe: boolean; puntos: number; nombre: string | null; saldo?: number; conMail?: boolean } | null>(null);
  // Saldo a favor (28/11): el vuelto que le guardamos en la caja. El DNI no es
  // secreto: para usarlo, un código que le llega al mail (/api/self-checkout/saldo).
  const [saldoFase, setSaldoFase] = useState<"nada" | "codigo" | "ok">("nada");
  const [saldoMail, setSaldoMail] = useState<string | null>(null);
  const [codigoSaldo, setCodigoSaldo] = useState("");
  const [permisoSaldo, setPermisoSaldo] = useState<string | null>(null);
  const [saldoError, setSaldoError] = useState<string | null>(null);
  const [saldoEnviando, setSaldoEnviando] = useState(false);
  function quitarSaldo() {
    setSaldoFase("nada");
    setPermisoSaldo(null);
    setCodigoSaldo("");
    setSaldoError(null);
  }
  function pasoSaldo(cuerpo: Record<string, string>, listo: (r: { mail?: string; permiso?: string }) => void) {
    setSaldoError(null);
    setSaldoEnviando(true);
    fetch("/api/self-checkout/saldo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) })
      .then((r) => r.json())
      .then((r: { error?: string; mail?: string; permiso?: string }) => {
        if (r.error) setSaldoError(r.error);
        else listo(r);
      })
      .catch(() => setSaldoError("No se pudo. Probá de nuevo."))
      .finally(() => setSaldoEnviando(false));
  }
  function pedirCodigoSaldo() {
    pasoSaldo({ accion: "codigo", dni: dni.trim() }, (r) => {
      setSaldoMail(r.mail ?? null);
      setCodigoSaldo("");
      setSaldoFase("codigo");
    });
  }
  function verificarCodigoSaldo() {
    pasoSaldo({ accion: "verificar", dni: dni.trim(), codigo: codigoSaldo }, (r) => {
      setPermisoSaldo(r.permiso ?? null);
      setSaldoFase(r.permiso ? "ok" : "nada");
    });
  }
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [infoPuntos, setInfoPuntos] = useState<{
    puntosDisponibles: number;
    valorPorPunto: number;
    topePorcentaje: number;
    maxDescuento: number;
    puntosNecesarios: number;
    soloPropios: boolean;
  } | null>(null);
  const [usarPuntosWiigo, setUsarPuntosWiigo] = useState(false);

  // El mismo DNI que identifica al cliente también identifica si es un
  // profesional que puede pagar con el saldo que acumuló vendiendo marcas.
  useEffect(() => {
    const dniLimpio = dni.trim();
    if (dniLimpio.length < 6) {
      setProfesional(null);
      setMarcasCanje(new Set());
      return;
    }
    const timeout = setTimeout(() => {
      buscarProfesionalPorDniAction(dniLimpio).then(setProfesional);
    }, 400);
    return () => clearTimeout(timeout);
  }, [dni]);

  // Aviso en vivo de que el DNI se está reconociendo — sin esto el campo
  // queda mudo mientras se escribe (el cliente se identifica/crea recién al
  // confirmar el pedido, ver confirmarPedido en actions.ts).
  useEffect(() => {
    const dniLimpio = dni.trim();
    if (dniLimpio.length < 6) {
      setClienteInfo(null);
      return;
    }
    setBuscandoCliente(true);
    const timeout = setTimeout(() => {
      buscarClientePorDniAction(dniLimpio)
        .then(setClienteInfo)
        .finally(() => setBuscandoCliente(false));
    }, 400);
    return () => clearTimeout(timeout);
  }, [dni]);

  // Confirmar en vivo si el código de profesional existe, misma idea que el DNI.
  useEffect(() => {
    const codigoLimpio = codigoProfesional.trim();
    if (!codigoLimpio) {
      setCodigoInfo(null);
      return;
    }
    setBuscandoCodigo(true);
    const timeout = setTimeout(() => {
      buscarCodigoProfesionalAction(codigoLimpio)
        .then(setCodigoInfo)
        .finally(() => setBuscandoCodigo(false));
    }, 400);
    return () => clearTimeout(timeout);
  }, [codigoProfesional]);

  const [toast, setToast] = useState<{ nombre: string; precio: number } | null>(null);
  const toastTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Un código que el lector leyó pero no es de ningún producto activo.
  const [avisoCodigo, setAvisoCodigo] = useState<string | null>(null);
  const avisoTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [busquedaTexto, setBusquedaTexto] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);

  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id_producto, p])), [productos]);
  const marcaPorId = useMemo(() => new Map(marcas.map((m) => [m.id_marca, m])), [marcas]);
  const stockPorVariante = stockEnVivo;

  // El catálogo ordenado se arma UNA sola vez. Antes esto se rehacía entero
  // —incluido el .sort()— cada 8 segundos, cuando llegaba el stock nuevo:
  // en la placa del totem eso trababa la pantalla justo mientras el cliente
  // cargaba productos. El orden alfabético no depende del stock, así que se
  // separa. Se guarda además el nombre en minúsculas para no recalcularlo en
  // cada tecla del buscador.
  const catalogoOrdenado = useMemo(() => {
    return variantes
      .map((variante) => {
        const producto = productoPorId.get(variante.id_producto);
        if (!producto) return null;
        return {
          variante,
          producto,
          marca: marcaPorId.get(producto.id_marca),
          precio: precioFinal(producto, variante, "OTRO", preciosEnVivo ?? undefined),
          precioEfectivo: precioFinal(producto, variante, "EFECTIVO", preciosEnVivo ?? undefined),
          nombreBusqueda: producto.nombre.toLowerCase(),
        };
      })
      .filter((i): i is NonNullable<typeof i> => i !== null)
      .sort((a, b) => COLLATOR.compare(a.producto.nombre, b.producto.nombre));
    // `preciosEnVivo` solo cambia de identidad cuando algún precio cambió de
    // verdad (ver el poll), así que esta lista no se rearma al pedo.
  }, [variantes, productoPorId, marcaPorId, preciosEnVivo]);

  // Solo esto se rehace cuando llega stock nuevo: agregar el disponible, sin
  // volver a ordenar. Incluye lo que figura en cero a propósito: un producto
  // escaneado está en la mano del cliente y tiene que poder entrar al
  // carrito aunque el número del sistema esté mal. La búsqueda por nombre,
  // en cambio, sigue mostrando solo lo que tiene stock (ahí el cliente elige
  // de una lista y podría pedir algo que no está en la góndola).
  const items = useMemo<Item[]>(() => {
    const resultado: Item[] = [];
    for (const base of catalogoOrdenado) {
      const cantidadDisponible = Math.max(0, stockPorVariante.get(base.variante.id_variante) ?? 0);
      resultado.push({
        variante: base.variante,
        producto: base.producto,
        marca: base.marca,
        precio: base.precio,
        precioEfectivo: base.precioEfectivo,
        cantidadDisponible,
      });
    }
    return resultado;
  }, [catalogoOrdenado, stockPorVariante]);

  const itemPorVariante = useMemo(() => new Map(items.map((i) => [i.variante.id_variante, i])), [items]);
  // Códigos cargados después de abrir el tótem (sin ceros de adelante → variante).
  const codigosNuevos = useRef(new Map<string, string>());

  const resultadosBusqueda = useMemo(() => {
    const q = busquedaTexto.trim().toLowerCase();
    if (!q) return [];
    const encontrados: Item[] = [];
    for (const base of catalogoOrdenado) {
      if (!base.nombreBusqueda.includes(q)) continue;
      const cantidadDisponible = stockPorVariante.get(base.variante.id_variante) ?? 0;
      if (cantidadDisponible <= 0) continue;
      encontrados.push({
        variante: base.variante,
        producto: base.producto,
        marca: base.marca,
        precio: base.precio,
        precioEfectivo: base.precioEfectivo,
        cantidadDisponible,
      });
      if (encontrados.length >= 20) break; // corta apenas llena la lista
    }
    return encontrados;
  }, [catalogoOrdenado, stockPorVariante, busquedaTexto]);

  // Con la promo de marca (16/12): si hay otra cosa en el carrito, lo de esa marca baja (misma cuenta que el servidor).
  const promoActiva = useMemo(
    () =>
      promoSeActiva(
        promoMarca,
        Object.entries(carrito).map(([id, cant]) => {
          const it = itemPorVariante.get(id);
          return { idMarca: it?.producto.id_marca ?? null, importe: (it?.precio ?? 0) * cant };
        })
      ),
    [promoMarca, carrito, itemPorVariante]
  );
  const itemsCarrito = useMemo<ItemCarrito[]>(() => {
    return Object.entries(carrito)
      .map(([idVariante, cantidad]) => {
        const item = itemPorVariante.get(idVariante);
        if (!item) return null;
        const pct = porcentajePromo(promoMarca, promoActiva, item.producto.id_marca);
        if (pct > 0) {
          return {
            ...item,
            cantidad,
            precio: precioFinal(item.producto, item.variante, "OTRO", preciosEnVivo ?? undefined, pct),
            precioEfectivo: precioFinal(item.producto, item.variante, "EFECTIVO", preciosEnVivo ?? undefined, pct),
          };
        }
        return { ...item, cantidad };
      })
      .filter((i): i is ItemCarrito => i !== null);
  }, [carrito, itemPorVariante, promoMarca, promoActiva, preciosEnVivo]);

  const totalItemsCarrito = itemsCarrito.reduce((acc, i) => acc + i.cantidad, 0);

  // Tres números distintos y cada uno tiene su lugar:
  //   subtotalLista    lo que sale pagando con Mercado Pago
  //   subtotalEfvo     lo que sale pagando en efectivo
  //   subtotalCarrito  el que manda: sigue al medio de pago elegido, y es sobre
  //                    el que se calculan descuentos, canje y puntos
  //
  // En el carrito se muestra el de lista aunque arranque elegido "efectivo": el
  // cliente todavía no decidió nada y bajarle el total de entrada haría que
  // después "suba" si elige Mercado Pago. El de efectivo se muestra al lado,
  // como lo que es, una promesa.
  // Combos (lib/combos.ts): si están los productos de un combo, baja solo. La
  // misma cuenta hace confirmarPedido en el servidor, así se cobra lo que se ve.
  const combosLista = useMemo(
    () =>
      aplicarCombos(
        itemsCarrito.map((i) => ({ clave: i.variante.id_variante, idProducto: i.producto.id_producto, cantidad: i.cantidad, precio: i.precio })),
        combos,
        "LISTA"
      ),
    [itemsCarrito, combos]
  );
  const combosEfvo = useMemo(
    () =>
      aplicarCombos(
        itemsCarrito.map((i) => ({ clave: i.variante.id_variante, idProducto: i.producto.id_producto, cantidad: i.cantidad, precio: i.precioEfectivo })),
        combos,
        "EFECTIVO"
      ),
    [itemsCarrito, combos]
  );
  const combosAhora = medioPagoElegido === "EFECTIVO" ? combosEfvo : combosLista;

  // La variante con stock de cada producto (para sumar lo sugerido).
  const varianteConStock = useMemo(() => {
    const m = new Map<string, Item>();
    for (const i of items) {
      if (i.cantidadDisponible <= 0) continue;
      const ya = m.get(i.producto.id_producto);
      if (!ya || i.cantidadDisponible > ya.cantidadDisponible) m.set(i.producto.id_producto, i);
    }
    return m;
  }, [items]);
  const sugerencia = useMemo<Sugerencia | null>(() => {
    const lineas = itemsCarrito.map((i) => ({
      idProducto: i.producto.id_producto,
      idSubcategoria: i.producto.id_subcategoria ?? null,
      idMarca: i.producto.id_marca ?? null,
      nombre: i.producto.nombre,
      cantidad: i.cantidad,
      precio: i.precio,
    }));
    const yaEnCombo = new Set<string>();
    for (const p of combosLista.porciones) {
      const it = itemPorVariante.get(p.clave);
      if (it) yaEnCombo.add(it.producto.id_producto);
    }
    return elegirSugerencia(
      lineas,
      combos,
      sugerencias,
      { precioDe: (id) => varianteConStock.get(id)?.precio ?? 0, hayStock: (id) => varianteConStock.has(id) },
      yaEnCombo,
      semillaSug
    );
  }, [itemsCarrito, combos, sugerencias, varianteConStock, combosLista, itemPorVariante, semillaSug]);

  /** Anota la sugerencia (sql/sugerencias-totem.sql). Si falla, no pasa nada. */
  function registrarSugerencia(s: Sugerencia, idProducto: string, aceptada: boolean) {
    fetch("/api/self-checkout/sugerencia", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ local: local.id_local, tipo: s.tipo, producto: idProducto, aceptada, total: subtotalLista }),
    }).catch(() => {});
  }
  function abrirSugerencia(s: Sugerencia) {
    setSugOfrecida(true);
    setModalSug(s);
    setOpcionSug(s.opciones[0] ?? null);
  }
  /** «Ir a pagar»: la primera vez, si hay algo para ofrecer, antes se ofrece. */
  function irAPagar() {
    if (sugerencia && !sugOfrecida) {
      abrirSugerencia(sugerencia);
      return;
    }
    setPaso("identificar");
  }
  /** Un pitido corto para que el operativo mire el tótem (el toque del cliente lo habilita). */
  function sonarAviso() {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const vol = ctx.createGain();
      osc.connect(vol);
      vol.connect(ctx.destination);
      vol.gain.value = 0.18;
      osc.frequency.value = 880;
      osc.start();
      setTimeout(() => (osc.frequency.value = 1320), 160);
      setTimeout(() => {
        osc.stop();
        ctx.close().catch(() => {});
      }, 380);
    } catch {
      // sin sonido no pasa nada
    }
  }
  function aceptarSugerencia() {
    const s = modalSug;
    const id = opcionSug ?? s?.opciones[0];
    const item = id ? varianteConStock.get(id) : undefined;
    setModalSug(null);
    if (!s || !id || !item) return;
    const idVariante = item.variante.id_variante;
    setCarrito((prev) => ({ ...prev, [idVariante]: (prev[idVariante] ?? 0) + 1 }));
    setAlcanzar((prev) => ({ ...prev, [idVariante]: true }));
    registrarSugerencia(s, id, true);
    sonarAviso();
    setAvisoAlcanza("Te lo alcanzamos al tótem");
    fetch(`/api/self-checkout/sugerencia?local=${encodeURIComponent(local.id_local)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { nombre?: string | null } | null) => {
        if (j?.nombre) setAvisoAlcanza(`${j.nombre} te lo alcanza`);
      })
      .catch(() => {});
  }
  function rechazarSugerencia() {
    const s = modalSug;
    setModalSug(null);
    if (s) registrarSugerencia(s, opcionSug ?? s.opciones[0], false);
    setPaso("identificar");
  }
  // El cartel de «te lo alcanza» se va solo.
  useEffect(() => {
    if (!avisoAlcanza) return;
    const t = setTimeout(() => setAvisoAlcanza(null), 9000);
    return () => clearTimeout(t);
  }, [avisoAlcanza]);
  const subtotalLista = itemsCarrito.reduce((acc, i) => acc + i.precio * i.cantidad, 0) - combosLista.descuento;
  const subtotalEfvo = itemsCarrito.reduce((acc, i) => acc + i.precioEfectivo * i.cantidad, 0) - combosEfvo.descuento;
  const ahorroEfectivo = Math.max(subtotalLista - subtotalEfvo, 0);
  const subtotalCarrito = medioPagoElegido === "EFECTIVO" ? subtotalEfvo : subtotalLista;
  // Cada renglón partido en lo suelto y lo del combo, con lo que se cobra de cada parte.
  const lineasCobro = partirEnCombos(
    itemsCarrito.map((i) => ({ ...i, precioUnitario: medioPagoElegido === "EFECTIVO" ? i.precioEfectivo : i.precio })),
    (i) => i.variante.id_variante,
    combosAhora.porciones
  );

  /** El precio de una línea según cómo se está pagando. */
  function precioSegunMedio(i: ItemCarrito) {
    return medioPagoElegido === "EFECTIVO" ? i.precioEfectivo : i.precio;
  }

  // Marcas presentes en el carrito con el saldo del profesional para cada
  // una — si el saldo no cubre todo el importe de esa marca, se aplica como
  // descuento parcial (lo que haya disponible) y el resto se paga normal.
  const marcasEnCarrito = useMemo(() => {
    const subtotalPorMarca = new Map<string, number>();
    for (const i of lineasCobro) {
      if (!i.producto.id_marca) continue;
      subtotalPorMarca.set(i.producto.id_marca, (subtotalPorMarca.get(i.producto.id_marca) ?? 0) + i.subtotal);
    }
    if (!profesional) return [];
    return profesional.saldosPorMarca
      .filter((s) => subtotalPorMarca.has(s.idMarca))
      .map((s) => ({ ...s, subtotalCarrito: subtotalPorMarca.get(s.idMarca) ?? 0 }));
  }, [lineasCobro, profesional]);

  const descuentoCanje = marcasEnCarrito
    .filter((m) => marcasCanje.has(m.idMarca))
    .reduce((acc, m) => acc + Math.min(m.subtotalCarrito, m.saldo), 0);

  // Vista previa en vivo del descuento que el código de profesional le da al
  // cliente (si la marca eligió "Descuento en el momento") — antes no se
  // consultaba nunca acá, así que el total en pantalla no bajaba aunque
  // confirmarPedido ya lo calculara bien.
  const [descuentoReferidoPreview, setDescuentoReferidoPreview] = useState(0);
  useEffect(() => {
    const codigoLimpio = codigoProfesional.trim();
    // Lo que está en un combo no suma para la profesional (lib/combos.ts).
    const sueltas = lineasCobro.filter((i) => !i.idCombo);
    if (!codigoLimpio || sueltas.length === 0) {
      setDescuentoReferidoPreview(0);
      return;
    }
    const timeout = setTimeout(() => {
      previsualizarDescuentoReferidoAction(
        codigoLimpio,
        sueltas.map((i) => ({
          idMarca: i.producto.id_marca,
          cantidad: i.cantidad,
          precioUnitario: i.precioUnitario,
        })),
        dni
      ).then(setDescuentoReferidoPreview);
    }, 400);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigoProfesional, itemsCarrito, dni, medioPagoElegido, combos]);

  // Mismo orden que confirmarPedido: primero el descuento de referido,
  // después el canje con saldo propio del profesional, y recién sobre lo
  // que queda se calculan los puntos WiiGo del cliente.
  const totalConCanje = Math.max(subtotalCarrito - descuentoReferidoPreview - descuentoCanje, 0);
  const descuentoPuntosPreview = usarPuntosWiigo && infoPuntos ? infoPuntos.maxDescuento : 0;
  const totalAntesDeSaldo = Math.max(totalConCanje - descuentoPuntosPreview, 0);
  // Su saldo a favor, solo con el código del mail verificado: cubre lo que queda, sin tope.
  const saldoPreview = permisoSaldo ? Math.min(clienteInfo?.saldo ?? 0, totalAntesDeSaldo) : 0;
  const totalFinal = Math.max(totalAntesDeSaldo - saldoPreview, 0);

  // ¿Hay que pedirle el DNI antes de cobrar? Solo si la compra supera el
  // monto configurado y no tenemos ya su documento por los puntos WiiGo.
  const haceFaltaDni =
    montoPideDni > 0 && totalFinal >= montoPideDni && dni.trim().length < 6 && dniFactura.length < 6;

  // Un solo lugar decide a dónde va el botón "Continuar", así el paso del DNI
  // no se puede saltear por ninguno de los caminos que llegan al cobro.
  function irACobrar() {
    setPaso(haceFaltaDni ? "dni-factura" : "pagar");
  }

  // Cuánto puede cubrir con sus puntos WiiGo sobre lo que le queda por pagar
  // — solo vista previa, el server recalcula todo al confirmar el pedido.
  useEffect(() => {
    const dniLimpio = dni.trim();
    if (dniLimpio.length < 6 || totalConCanje <= 0) {
      setInfoPuntos(null);
      return;
    }
    const timeout = setTimeout(() => {
      infoCanjePuntosAction(
        dniLimpio,
        totalConCanje,
        lineasCobro.map((i) => ({ idMarca: i.producto.id_marca, importe: i.subtotal }))
      ).then(setInfoPuntos);
    }, 400);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dni, totalConCanje, itemsCarrito]);

  function toggleMarcaCanje(idMarca: string) {
    setMarcasCanje((prev) => {
      const next = new Set(prev);
      if (next.has(idMarca)) next.delete(idMarca);
      else next.add(idMarca);
      return next;
    });
  }

  const mostrarToast = useCallback((nombre: string, precio: number) => {
    if (toastTimeout.current) clearTimeout(toastTimeout.current);
    setToast({ nombre, precio });
    toastTimeout.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimeout.current) clearTimeout(toastTimeout.current);
    };
  }, []);

  // `escaneado`: el cliente tiene el producto en la mano, así que entra al
  // carrito aunque el sistema diga que no hay stock (la venta queda "a
  // revisar" al cobrarse). Desde la lista del buscador sí se respeta el tope.
  function agregarAlCarrito(idVariante: string, escaneado = false) {
    const item = itemPorVariante.get(idVariante);
    if (!item) return;
    const actual = carrito[idVariante] ?? 0;
    if (!escaneado && actual >= item.cantidadDisponible) return;
    setCarrito((prev) => ({ ...prev, [idVariante]: (prev[idVariante] ?? 0) + 1 }));
    setAvisoCodigo(null);
    mostrarToast(item.producto.nombre, item.precio);
  }

  // Lo que hace un código leído por el lector, venga del buscador o de la
  // pantalla sin cursor. Devuelve si lo encontró.
  function procesarCodigo(leido: string): boolean {
    const codigo = leido.trim();
    if (!codigo) return false;
    if (esLinkDeQr(codigo)) {
      avisarQrDelEnvase();
      return false;
    }
    const conocido = codigosNuevos.current.get(codigo.replace(/\D/g, "").replace(/^0+/, ""));
    const coincidencia = conocido
      ? itemPorVariante.get(conocido)
      : items.find((i) => mismoCodigo(i.variante.codigo_barras, codigo));
    // Escanear desde la pantalla de inicio arranca la compra directamente
    // (también si el código no existe, para que el cliente vea el aviso).
    if (paso === "reposo") setPaso("escaneo");
    if (!coincidencia) {
      // El aviso reemplaza al "Agregado" del producto anterior: si no, el
      // cliente ve el cartel verde y cree que entró.
      if (toastTimeout.current) clearTimeout(toastTimeout.current);
      setToast(null);
      // Con el número que leyó el lector: así el personal ve si el código del
      // envase no es el que está cargado (Gonzalo, 2026-11-12, con una creatina
      // que «no la lee» y tenía otro código en el sistema).
      const avisar = () => {
        setAvisoCodigo(`No encontramos ese producto (código ${codigo}). Pedile ayuda al personal.`);
        if (avisoTimeout.current) clearTimeout(avisoTimeout.current);
        avisoTimeout.current = setTimeout(() => setAvisoCodigo(null), 6000);
      };
      // Puede ser un código cargado después de que se abrió el tótem: se
      // pregunta antes de decir que no existe, y queda recordado. Por una URL
      // fija y no por un Server Action: después de un deploy, el Server Action
      // de la página vieja ya no existe y un código recién corregido no entraba
      // (app/api/self-checkout/codigo).
      fetch(`/api/self-checkout/codigo?codigo=${encodeURIComponent(codigo)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { idVariante: null }))
        .then(({ idVariante }: { idVariante: string | null }) => {
          if (idVariante && itemPorVariante.has(idVariante)) {
            codigosNuevos.current.set(codigo.replace(/\D/g, "").replace(/^0+/, ""), idVariante);
            agregarAlCarrito(idVariante, true);
          } else avisar();
        })
        .catch(avisar);
      return false;
    }
    agregarAlCarrito(coincidencia.variante.id_variante, true);
    return true;
  }

  // Algunos envases (la Creapure de Gold, 2026-11-12) traen además un QR con
  // un link. Si el lector lee el QR en vez de las rayitas, «escribe» el link
  // en el buscador y al cliente le parece que el tótem se fue a otra página.
  // Nunca se navega a ese link: se borra y se le explica qué escanear.
  function esLinkDeQr(texto: string) {
    return /^(https?:\/\/|www\.)/i.test(texto) || texto.indexOf("://") !== -1;
  }
  function avisarQrDelEnvase() {
    if (paso === "reposo") setPaso("escaneo");
    if (toastTimeout.current) clearTimeout(toastTimeout.current);
    setToast(null);
    setAvisoCodigo("Ese es el QR del envase. Escaneá el código de barras: el de las rayitas.");
    if (avisoTimeout.current) clearTimeout(avisoTimeout.current);
    avisoTimeout.current = setTimeout(() => setAvisoCodigo(null), 5000);
  }

  // Compara dos códigos tolerando la diferencia UPC/EAN.
  //
  // Un envase importado de EEUU trae 12 dígitos (UPC-A) y el mismo producto
  // figura en muchos catálogos con 13 (el EAN, que es el UPC con un 0 adelante).
  // Según el lector, uno lee una cosa y otro la otra. Sin los ceros de la
  // izquierda los dos quedan iguales y el cliente no se queda con un producto
  // que "no lo toma". Y si el lector no manda el último número (el
  // verificador), también lo toma (lib/codigoBarras.ts).
  function mismoCodigo(guardado: string | null, leido: string) {
    return esMismoCodigo(guardado, leido);
  }

  // El lector de código de barras conecta como teclado: "escribe" el
  // código leído y remata con Enter, todo en milisegundos, en el mismo
  // buscador de arriba. Si lo que se tipeó matchea un código de barras
  // exacto, se agrega solo (comportamiento de escaneo); si no matchea,
  // se deja el texto tal cual para que el cliente elija de la lista que
  // se despliega abajo (búsqueda manual por nombre).
  function handleBuscadorKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const valor = e.currentTarget.value.trim();
    if (!valor) return;
    // El lector leyó el QR del envase (un link) en vez del código de barras.
    if (esLinkDeQr(valor)) {
      e.preventDefault();
      setBusquedaTexto("");
      avisarQrDelEnvase();
      return;
    }
    // Solo números y largo de código: es una lectura del lector (o alguien
    // tipeando un código). Si no es eso, es una búsqueda por nombre y se deja.
    const pareceCodigo = /^\d{6,14}$/.test(valor);
    if (!pareceCodigo) {
      const coincidencia = items.find((i) => mismoCodigo(i.variante.codigo_barras, valor));
      if (coincidencia) {
        agregarAlCarrito(coincidencia.variante.id_variante, true);
        setBusquedaTexto("");
      }
      return;
    }
    procesarCodigo(valor);
    setBusquedaTexto("");
  }

  // El lector escribe como un teclado, pero solo llega al buscador si el
  // cursor está ahí. Si el cliente tocó el carrito o cualquier otra parte, el
  // foco se va y la lectura se perdía sin hacer nada. Esto escucha el
  // teclado de toda la pantalla y reconoce una lectura por la velocidad: el
  // lector manda todos los dígitos en pocos milisegundos, una persona no.
  // También funciona desde la pantalla de inicio: escanear arranca la compra.
  const procesarCodigoRef = useRef(procesarCodigo);
  procesarCodigoRef.current = procesarCodigo;
  useEffect(() => {
    if (paso !== "reposo" && paso !== "escaneo") return;
    let buffer = "";
    let ultima = 0;
    let rapido = true;
    let cierre: ReturnType<typeof setTimeout> | null = null;

    function despachar() {
      if (cierre) clearTimeout(cierre);
      cierre = null;
      const codigo = buffer;
      const fueLector = rapido && codigo.length >= 6;
      buffer = "";
      rapido = true;
      if (fueLector) procesarCodigoRef.current(codigo);
      return fueLector;
    }

    function alTeclear(e: KeyboardEvent) {
      // Si el foco está en un campo de texto, ese campo se encarga (el
      // buscador tiene su propio manejo de Enter).
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;

      const ahora = Date.now();
      if (e.key === "Enter" || e.key === "Tab") {
        if (buffer && despachar()) e.preventDefault();
        return;
      }
      if (e.key.length !== 1) return;
      if (ahora - ultima > 100) {
        // Pausa larga: empieza una lectura nueva.
        buffer = "";
        rapido = true;
      } else if (buffer && ahora - ultima > 60) {
        rapido = false;
      }
      ultima = ahora;
      buffer += e.key;
      // Algunos lectores vienen configurados sin Enter al final: si la ráfaga
      // se corta, se toma como lectura terminada.
      if (cierre) clearTimeout(cierre);
      cierre = setTimeout(despachar, 150);
    }

    window.addEventListener("keydown", alTeclear);
    return () => {
      window.removeEventListener("keydown", alTeclear);
      if (cierre) clearTimeout(cierre);
    };
  }, [paso]);

  useEffect(() => {
    if (paso !== "escaneo") return;
    searchInputRef.current?.focus();
  }, [paso]);

  // El QR del envase leído por el lector sin Enter al final: el link queda
  // escrito en el buscador (pasó con la Creapure de Gold, 2026-11-12: quedó
  // «http://www.goldnutrition.com.ar»). Si sigue ahí un instante después, se
  // borra y se avisa qué escanear.
  const avisarQrRef = useRef(avisarQrDelEnvase);
  avisarQrRef.current = avisarQrDelEnvase;
  useEffect(() => {
    if (!esLinkDeQr(busquedaTexto.trim())) return;
    const t = setTimeout(() => {
      setBusquedaTexto("");
      avisarQrRef.current();
    }, 400);
    return () => clearTimeout(t);
  }, [busquedaTexto]);

  // Sin tope por stock: lo que está en el carrito el cliente lo tiene en la
  // mano, y cada unidad que suma la paga. Si el sistema decía menos, la venta
  // queda "a revisar" al cobrarse (misma regla que el mostrador).
  function cambiarCantidad(idVariante: string, delta: number) {
    setCarrito((prev) => {
      const actual = prev[idVariante] ?? 0;
      const nueva = Math.min(actual + delta, 99);
      if (nueva <= 0) {
        const { [idVariante]: _omit, ...resto } = prev;
        return resto;
      }
      return { ...prev, [idVariante]: nueva };
    });
  }

  function volverAEmpezar() {
    setCarrito({});
    setSugOfrecida(false);
    setModalSug(null);
    setAlcanzar({});
    setAvisoAlcanza(null);
    setSemillaSug((n) => n + 1);
    setDni("");
    setCodigoProfesional("");
    setPedido(null);
    setError(null);
    setBusquedaTexto("");
    setAvisoCodigo(null);
    setProfesional(null);
    setMarcasCanje(new Set());
    setPinCanje("");
    setInfoPuntos(null);
    setUsarPuntosWiigo(false);
    setQrComprobante(null);
    setFacturada(false);
    setDniFactura("");
    quitarSaldo();
    setPaso("reposo");
  }

  function handleConfirmar(medioPago: MedioPago) {
    setError(null);
    setEnviando(true);
    confirmarPedido(
      local.id_local,
      itemsCarrito.map((i) => ({
        idVariante: i.variante.id_variante,
        idMarca: i.producto.id_marca,
        cantidad: i.cantidad,
        // Informativo: el servidor recalcula el precio contra la base según el
        // medio de pago y no confía en este número.
        precioUnitario: medioPago === "EFECTIVO" ? i.precioEfectivo : i.precio,
      })),
      dni,
      codigoProfesional,
      medioPago,
      profesional && marcasCanje.size > 0
        ? { idProfesional: profesional.idProfesional, pin: pinCanje, marcas: [...marcasCanje] }
        : undefined,
      usarPuntosWiigo,
      dniFactura,
      permisoSaldo ?? undefined
    )
      .then((r) => {
        if (r.error || !r.pedido) {
          setError(r.error ?? "Algo salió mal, probá de nuevo.");
          return;
        }
        setPedido(r.pedido);
        // Lo cubrió entero con su saldo a favor: ya quedó pagada, directo al «¡Listo!».
        if (r.pedido.total <= 0 && (r.pedido.saldoUsado ?? 0) > 0) {
          const idVenta = r.pedido.idVenta;
          fetch(`/api/self-checkout/estado-pedido?idVenta=${encodeURIComponent(idVenta)}`, { cache: "no-store" })
            .then((x) => (x.ok ? x.json() : null))
            .then((x) => {
              if (x?.qrComprobante) setQrComprobante(x.qrComprobante);
              setFacturada(Boolean(x?.facturada));
            })
            .catch(() => {})
            .finally(() => setPaso("pagado"));
          return;
        }
        setPaso(medioPago === "EFECTIVO" ? "efectivo-esperando" : "mp-esperando");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Algo salió mal, probá de nuevo."))
      .finally(() => setEnviando(false));
  }

  // Mientras espera que confirmen el pago, el totem se fija solo cada
  // pocos segundos si ya cambió de estado — así pasa a la pantalla final
  // sin que el cliente tenga que tocar nada.
  useEffect(() => {
    if ((paso !== "efectivo-esperando" && paso !== "mp-esperando" && paso !== "pago-en-curso") || !pedido) return;
    const intervalo = setInterval(() => {
      // Endpoint con URL fija en vez de Server Action: ver el comentario en
      // app/api/self-checkout/estado-pedido/route.ts. El totem queda abierto
      // días entre deploys y los Server Actions no sobreviven a eso.
      fetch(`/api/self-checkout/estado-pedido?idVenta=${encodeURIComponent(pedido.idVenta)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((r) => {
          if (!r) return;
          if (r.estado === "PAGADA") {
            if (r.qrComprobante) setQrComprobante(r.qrComprobante);
            setFacturada(Boolean(r.facturada));
            setPaso("pagado");
          } else if (r.estado === "CANCELADA") setPaso("cancelado");
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(intervalo);
  }, [paso, pedido]);

  // Panel de diagnóstico de impresión. Se abre de dos formas: con
  // ?diagnostico=1 en la URL, o tocando 5 veces seguidas el logo del
  // encabezado — esto último para no tener que editar la Start URL de Fully
  // en el totem, que es incómodo. Un cliente no lo va a abrir de casualidad.
  const [mostrarDiagnostico, setMostrarDiagnostico] = useState(false);
  useEffect(() => {
    setMostrarDiagnostico(new URLSearchParams(window.location.search).has("diagnostico"));
  }, []);

  const toquesLogo = useRef<number[]>([]);
  function handleToqueLogo() {
    const ahora = Date.now();
    toquesLogo.current = [...toquesLogo.current, ahora].filter((t) => ahora - t < 3000);
    if (toquesLogo.current.length >= 5) {
      toquesLogo.current = [];
      setMostrarDiagnostico((v) => !v);
    }
  }

  // Prueba de impresión sin tener que hacer una venta entera: abrir la misma
  // URL del totem con ?imprimir-prueba=1 al final manda un ticket de ejemplo
  // apenas carga. Sirve para saber si el problema está en la impresora o en
  // el flujo de la venta.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("imprimir-prueba")) return;
    const datos: DatosTicket = {
      numeroPedido: "PRUEBA",
      local: local.nombre,
      medioPago: "Efectivo",
      fecha: new Date(),
      lineas: [
        { nombre: "Producto de prueba", variante: "Vainilla", cantidad: 2, precioUnitario: 1500, importe: 3000 },
        { nombre: "Otro producto de prueba", variante: null, cantidad: 1, precioUnitario: 850, importe: 850 },
      ],
      subtotal: 3850,
      descuentos: [],
      total: 3850,
    };
    enviarAImpresora(construirTicketEscPos(datos), construirTextoTicket(datos));
  }, [local.nombre]);

  // El totem NO imprime en papel. Se probaron todos los caminos posibles
  // (ver el panel de diagnóstico y el comentario de enviarAImpresora en
  // lib/ticket.ts): RawBT siempre abre una ventana de confirmación, y con el
  // botón IMPRIMIR deshabilitado. El comprobante se entrega por QR.
  //
  // Todo lo necesario para volver a imprimir sigue en lib/ticket.ts
  // (construirTicketEscPos, construirTextoTicket, enviarAImpresora) para
  // cuando exista una app puente propia en el totem.

  // Vuelta automática al inicio por inactividad. A propósito NO se aplica
  // mientras se espera la confirmación del pago: ahí el pedido ya existe en
  // la base y lo resuelve el personal desde Cobros en Efectivo — el totem no
  // debe tocar nada de eso solo.
  const ultimaActividad = useRef(Date.now());
  const [avisoInactividad, setAvisoInactividad] = useState<number | null>(null);

  function registrarActividad() {
    ultimaActividad.current = Date.now();
    setAvisoInactividad((previo) => (previo === null ? previo : null));
  }

  const carritoVacio = Object.keys(carrito).length === 0;
  useEffect(() => {
    const armandoPedido =
      paso === "escaneo" || paso === "identificar" || paso === "dni-factura" || paso === "pagar";
    const pantallaFinal = paso === "pagado" || paso === "cancelado" || paso === "pago-en-curso";
    if (!armandoPedido && !pantallaFinal) {
      setAvisoInactividad(null);
      return;
    }
    ultimaActividad.current = Date.now();
    setAvisoInactividad(null);
    // Abrió la pantalla y no cargó nada: vuelve rápido al inicio.
    const vacio = armandoPedido && carritoVacio;
    const limite = !armandoPedido ? INACTIVIDAD_FINAL_MS : vacio ? INACTIVIDAD_VACIO_MS : INACTIVIDAD_COMPRA_MS;
    const avisoAntes = vacio ? AVISO_ANTES_VACIO_MS : AVISO_ANTES_MS;
    const id = setInterval(() => {
      const inactivo = Date.now() - ultimaActividad.current;
      if (inactivo >= limite) {
        volverAEmpezar();
        return;
      }
      if (armandoPedido && inactivo >= limite - avisoAntes) {
        setAvisoInactividad(Math.ceil((limite - inactivo) / 1000));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [paso, carritoVacio]);

  // Versión nueva publicada: el totem se recarga solo, pero únicamente
  // cuando nadie lo está usando. Antes quedaba con la versión vieja hasta la
  // recarga de las 4 de la mañana, o hasta que alguien lo recargara a mano.
  //
  // Cada 2 minutos pregunta qué versión hay publicada. Si cambió, espera a
  // que se den las dos cosas: estar en la pantalla de inicio (nunca en medio
  // de una compra ni esperando un pago) y que haya pasado 1 minuto desde el
  // último toque. Si alguien toca la pantalla, la recarga se posterga sola.
  const [hayVersionNueva, setHayVersionNueva] = useState(false);
  useEffect(() => {
    if (version === "local" || hayVersionNueva) return;
    const preguntar = () => {
      fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((r) => {
          if (r && typeof r.version === "string" && r.version !== "local" && r.version !== version) {
            setHayVersionNueva(true);
          }
        })
        .catch(() => {}); // sin internet un rato: se vuelve a preguntar
    };
    const id = setInterval(preguntar, 2 * 60 * 1000);
    return () => clearInterval(id);
  }, [version, hayVersionNueva]);

  useEffect(() => {
    if (!hayVersionNueva || paso !== "reposo") return;
    const QUIETO_MS = 60 * 1000;
    const id = setInterval(() => {
      if (Date.now() - ultimaActividad.current >= QUIETO_MS) window.location.reload();
    }, 5000);
    return () => clearInterval(id);
  }, [hayVersionNueva, paso]);

  function handleCancelarPedido() {
    if (!pedido) {
      volverAEmpezar();
      return;
    }
    if (enviando) return;
    // Si ya pagó y el banco todavía lo está aprobando, no se cancela: la venta
    // se registra sola cuando se aprueba, aunque el tótem siga con otro cliente.
    setEnviando(true);
    cancelarPedidoCliente(pedido.idVenta)
      .then((r) => (r.pagoEnCurso ? setPaso("pago-en-curso") : volverAEmpezar()))
      .catch(volverAEmpezar)
      .finally(() => setEnviando(false));
  }

  return (
    <div
      className="sc-root"
      onPointerDown={registrarActividad}
      onTouchStart={registrarActividad}
      onKeyDown={registrarActividad}
    >
      <style>{CSS_TOTEM}</style>

      {paso !== "reposo" && (
        <header className="sc-header">
          {/* 5 toques seguidos acá abren el panel de diagnóstico. */}
          <span onClick={handleToqueLogo}>
            <IsotipoWiiGo alto={38} />
          </span>
          {paso === "escaneo" ||
          paso === "identificar" ||
          paso === "dni-factura" ||
          paso === "pagar" ||
          paso === "mp-esperando" ? (
            <button onClick={handleCancelarPedido} className="sc-btn-cancel">
              Cancelar
            </button>
          ) : (
            <span className="sc-header-local">
              {local.nombre}
              <br />
              Terminal
            </span>
          )}
        </header>
      )}

      {paso === "reposo" && (
        <div onClick={() => setPaso("escaneo")} className={`sc-reposo sc-cielo-${clima}${esDeNoche ? " sc-noche" : ""}${blackFriday ? " sc-modo-bf" : ""}`}>
          {navidad ? (
            <TotemNavidad noche={esDeNoche} />
          ) : (
          <>
          {/* Las fotos de clima son todas de día — de noche no van, queda el
              degradé nocturno con la luna y las estrellas. */}
          {!fotoClimaFallo && !esDeNoche && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={FOTOS_CLIMA[clima]}
              alt=""
              onError={() => setFotoClimaFallo(true)}
              className={`sc-clima-foto${clima === "tormenta" ? " sc-tormenta-foto" : ""}`}
            />
          )}

          {clima === "soleado" && !esDeNoche && <div className="sc-sol" />}
          {clima === "soleado" && esDeNoche && <div className="sc-luna" />}
          {estrellas.map((e, i) => (
            <span
              key={i}
              className="sc-estrella"
              style={{
                left: `${e.left}%`,
                top: `${e.top}%`,
                width: e.tam,
                height: e.tam,
                animationDuration: `${e.dur}s`,
                animationDelay: `${e.delay}s`,
              }}
            />
          ))}

          <div className="sc-nubes">
            {nubes.map((n, i) => (
              <span
                key={i}
                className="sc-nube"
                style={{
                  top: `${n.top}%`,
                  width: `${n.ancho}%`,
                  height: `${n.alto}%`,
                  opacity: n.op,
                  animationDuration: `${n.dur}s`,
                  animationDelay: `${n.delay}s`,
                }}
              />
            ))}
          </div>

          {(clima === "lluvia" || clima === "tormenta") && (
            <>
              {gotas.map((g, i) => (
                <span
                  key={i}
                  className="sc-gota"
                  style={{
                    left: `${g.left}%`,
                    height: g.height,
                    opacity: g.opacity,
                    animationDuration: `${g.duration}s`,
                    animationDelay: `${g.delay}s`,
                  }}
                />
              ))}
              <div className="sc-niebla" />
            </>
          )}
          {clima === "tormenta" && <div key={flashKey} className="sc-relampago sc-flash" />}

          <div className="sc-placa">
            <p className="sc-placa-titulo">Estaciones de pago</p>
            <div className="sc-placa-pasos">
              <span className="sc-placa-paso">Escaneá</span>
              <span className="sc-placa-punto" />
              <span className="sc-placa-paso">Pagá</span>
              <span className="sc-placa-punto" />
              <span className="sc-placa-paso">Listo</span>
            </div>
          </div>

          <div className="sc-logo-wrap" style={{ perspective: "1100px" }}>
            <div className="sc-logo-glow" />
            <div className="sc-logo-card">
              {logoFallo ? (
                <p className="sc-logo-texto">WiiGo</p>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={WIIGO_LOGO_DATA_URI}
                  alt="WiiGo"
                  onError={() => setLogoFallo(true)}
                  className="sc-logo-img"
                  style={{ filter: "drop-shadow(0 10px 14px rgba(30,35,20,.28))" }}
                />
              )}
            </div>
          </div>

          <h1 className="sc-titulo">Tu compra, a tu ritmo</h1>

          {blackFriday && (
            <div className="sc-bf">
              <style>{FUENTES_BLACK_FRIDAY}</style>
              <p className="sc-bf-sup">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={WIIGO_PALABRA_BLANCO_DATA_URI} alt="WiiGo" />
                se une al
              </p>
              <p className="sc-bf-titulo">
                <span className="sc-bf-black">black</span>
                <span className="sc-bf-friday">FRIDAY</span>
              </p>
              <p className="sc-bf-sub">Llevá los combos y el precio baja solo</p>
              <p className="sc-bf-chip">Hasta el lunes 30</p>
            </div>
          )}

          <div className="sc-tap-hint">👆</div>
          <p className="sc-tap-text">Tocá la pantalla para empezar</p>
          </>
          )}
        </div>
      )}

      {paso === "escaneo" && (
        <div className="sc-pantalla">
          <div className="sc-buscador-caja">
            <div className="sc-buscador-wrap">
              <span className="sc-buscador-icono">🔍</span>
              <input
                ref={searchInputRef}
                value={busquedaTexto}
                onChange={(e) => setBusquedaTexto(e.target.value)}
                onKeyDown={handleBuscadorKeyDown}
                placeholder="Buscá un producto por nombre..."
                className="sc-buscador-input"
                // Sin autocorrector: el teclado de la tablet cambiaba «gold» por «golf» y no
                // encontraba Gold Nutrition (Gonzalo, 2026-11-13). Las marcas no están en su diccionario.
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <p className="sc-buscador-ayuda">📷 También podés escanear el código de barras en cualquier momento</p>

            {resultadosBusqueda.length > 0 && (
              <div className="sc-resultados">
                {resultadosBusqueda.map((i) => (
                  <button
                    key={i.variante.id_variante}
                    onClick={() => {
                      agregarAlCarrito(i.variante.id_variante);
                      setBusquedaTexto("");
                      searchInputRef.current?.focus();
                    }}
                    className="sc-resultado-item"
                  >
                    <span className="sc-resultado-texto">
                      <span className="sc-resultado-nombre">{i.producto.nombre}</span>
                      {i.variante.nombre !== "Único" && <span className="sc-resultado-variante">{i.variante.nombre}</span>}
                    </span>
                    <span className="sc-resultado-precio">${formatearMonto(i.precio)}</span>
                  </button>
                ))}
              </div>
            )}
            {busquedaTexto.trim() && resultadosBusqueda.length === 0 && (
              <p className="sc-sin-resultados">No encontramos productos con ese nombre.</p>
            )}
          </div>

          {toast && (
            <div className="sc-toast">
              <span className="sc-toast-check">✓</span>
              <div>
                <p className="sc-toast-nombre">{toast.nombre}</p>
                <p className="sc-toast-precio">Agregado · ${formatearMonto(toast.precio)}</p>
              </div>
            </div>
          )}

          {avisoCodigo && !toast && (
            <div className="sc-error-caja">
              <p className="sc-error-texto">{avisoCodigo}</p>
            </div>
          )}

          {error && !toast && !avisoCodigo && (
            <div className="sc-error-caja">
              <p className="sc-error-texto">{error}</p>
            </div>
          )}

          <div className="sc-carrito">
            <div className="sc-carrito-head">
              <h2 className="sc-carrito-titulo">Tu carrito</h2>
              <span className="sc-carrito-count">
                {totalItemsCarrito} producto{totalItemsCarrito === 1 ? "" : "s"}
              </span>
            </div>

            {itemsCarrito.length === 0 ? (
              <div className="sc-carrito-vacio">
                <span className="sc-carrito-vacio-emoji">🛒</span>
                <p className="sc-carrito-vacio-texto">Todavía no escaneaste ningún producto</p>
              </div>
            ) : (
              <div className="sc-carrito-lista">
                {itemsCarrito.map((i) => (
                  <div key={i.variante.id_variante} className="sc-item">
                    <FotoItem producto={i.producto} />
                    <div className="sc-item-info">
                      <p className="sc-item-nombre">{i.producto.nombre}</p>
                      <p className="sc-item-detalle">
                        {i.variante.nombre !== "Único" && `${i.variante.nombre} · `}${formatearMonto(i.precio)} c/u
                        {i.precioEfectivo < i.precio && (
                          <span className="sc-item-efvo"> · en efectivo ${formatearMonto(i.precioEfectivo)}</span>
                        )}
                        {alcanzar[i.variante.id_variante] && <span className="sc-item-alcanza"> · te lo alcanzamos</span>}
                      </p>
                    </div>
                    <div className="sc-item-cant">
                      <button onClick={() => cambiarCantidad(i.variante.id_variante, -1)} className="sc-btn-cant">
                        −
                      </button>
                      <span className="sc-item-cant-num">{i.cantidad}</span>
                      <button
                        onClick={() => cambiarCantidad(i.variante.id_variante, 1)}
                        className="sc-btn-cant"
                      >
                        +
                      </button>
                    </div>
                    <p className="sc-item-total">${formatearMonto(i.precio * i.cantidad)}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Combos: el que ya armó, y el que le falta uno (sin interrumpir: «Ver» abre la oferta). */}
            {/* Promo de marca (16/12): ya activa, o el empujón si solo lleva de esa marca. */}
            {promoMarca && promoActiva && (
              <div className="sc-combo-ok">🏷️ ¡{promoMarca.nombreMarca} con −{promoMarca.porcentaje}%! Ya está en el precio.</div>
            )}
            {promoMarca && !promoActiva && itemsCarrito.some((i) => i.producto.id_marca === promoMarca.idMarca) && (
              <div className="sc-combo-ok">🏷️ Sumá cualquier otro producto y {promoMarca.nombreMarca} baja −{promoMarca.porcentaje}%</div>
            )}
            {combosLista.aplicados.map((a) => (
              <div key={a.combo.id} className="sc-combo-ok">
                🎉 ¡Armaste el {a.combo.nombre}!{a.descuento >= 500 ? ` Ahorrás $${formatearMonto(a.descuento)}` : ""}
              </div>
            ))}
            {sugerencia && sugerencia.tipo === "COMBO" && (
              <div className="sc-sug-pista">
                <div className="sc-sug-pista-foto">
                  {varianteConStock.get(sugerencia.opciones[0])?.producto.imagen && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={varianteConStock.get(sugerencia.opciones[0])?.producto.imagen ?? ""} alt="" />
                  )}
                </div>
                <div className="sc-sug-pista-tx">
                  <b>{sugerencia.titulo}</b>
                  {sugerencia.frase}
                </div>
                <button type="button" className="sc-sug-pista-btn" onClick={() => abrirSugerencia(sugerencia)}>
                  Ver
                </button>
              </div>
            )}

            {/* El ahorro aparece acá y no recién al elegir el medio de pago: el
                que trajo efectivo tiene que enterarse temprano, antes de haber
                decidido mentalmente pagar con tarjeta. Va el monto en pesos,
                que mueve más que el porcentaje. */}
            {ahorroEfectivo > 0 && (
              <div className="sc-efvo-aviso">
                <span className="sc-efvo-emoji">💵</span>
                <div className="sc-efvo-tx">
                  <p className="sc-efvo-titulo">
                    Pagando en efectivo te llevás todo por ${formatearMonto(subtotalEfvo)}
                  </p>
                  <p className="sc-efvo-sub">Te ahorrás ${formatearMonto(ahorroEfectivo)} en esta compra</p>
                </div>
                <span className="sc-efvo-pct">
                  −{Math.round((ahorroEfectivo / subtotalLista) * 100)}%
                </span>
              </div>
            )}

            <div className="sc-footer">
              <div>
                <p className="sc-footer-label">Total</p>
                <p className="sc-footer-total">${formatearMonto(subtotalLista)}</p>
              </div>
              <button onClick={irAPagar} disabled={itemsCarrito.length === 0} className="sc-btn-primary">
                Ir a pagar →
              </button>
            </div>
          </div>

          {/* La oferta antes de pagar: una sola vez por compra. */}
          {modalSug && (
            <div className="sc-sug-fondo">
              <div className="sc-sug-caja" role="dialog" aria-modal="true">
                <span className="sc-sug-eti">{modalSug.tipo === "COMBO" ? "Antes de pagar" : modalSug.tipo === "COMPLEMENTO" ? modalSug.frase : "Antes de pagar"}</span>
                <h2 className="sc-sug-titulo">{modalSug.titulo}</h2>
                {modalSug.tipo !== "COMPLEMENTO" && modalSug.frase && <p className="sc-sug-frase">{modalSug.frase}</p>}
                <div className="sc-sug-fotos">
                  {(() => {
                    const it = varianteConStock.get(opcionSug ?? modalSug.opciones[0]);
                    return (
                      <div className={`sc-sug-foto sc-sug-foto-grande${modalSug.tipo === "COMBO" ? " sc-sug-foto-falta" : ""}`}>
                        {it?.producto.imagen && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={it.producto.imagen} alt="" />
                        )}
                      </div>
                    );
                  })()}
                </div>
                <p className="sc-sug-nombre">{varianteConStock.get(opcionSug ?? modalSug.opciones[0])?.producto.nombre}</p>
                {modalSug.opciones.length > 1 && (
                  <div className="sc-sug-opciones">
                    {modalSug.opciones.slice(0, 5).map((id) => {
                      const nombre = varianteConStock.get(id)?.producto.nombre ?? "";
                      const comun = modalSug.opciones
                        .map((o) => varianteConStock.get(o)?.producto.nombre ?? "")
                        .reduce((a, b) => {
                          let k = 0;
                          while (k < a.length && k < b.length && a[k] === b[k]) k++;
                          return a.slice(0, k);
                        });
                      const corto = nombre.slice(comun.length).replace(/\s*x?\d+\s*(g|gr|kg|ml|l|lt)\.?$/i, "").trim() || nombre;
                      return (
                        <button key={id} type="button" onClick={() => setOpcionSug(id)} className={`sc-sug-opcion${(opcionSug ?? modalSug.opciones[0]) === id ? " sc-sug-opcion-on" : ""}`}>
                          {corto}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="sc-sug-precios">
                  {modalSug.combo ? (
                    <>
                      <s>${formatearMonto(modalSug.combo.suelto)}</s>
                      <strong>${formatearMonto(modalSug.combo.enCombo)}</strong>
                      {modalSug.combo.ahorro >= 500 && <span className="sc-sug-ahorro">Ahorrás ${formatearMonto(modalSug.combo.ahorro)}</span>}
                    </>
                  ) : (
                    <strong>${formatearMonto(varianteConStock.get(opcionSug ?? modalSug.opciones[0])?.precio ?? 0)}</strong>
                  )}
                </div>
                <button type="button" className="sc-sug-si" onClick={aceptarSugerencia}>
                  Sí, sumalo
                  <small>Te lo alcanzamos al tótem</small>
                </button>
                <button type="button" className="sc-sug-no" onClick={rechazarSugerencia}>
                  No, gracias, ir a pagar
                </button>
              </div>
            </div>
          )}

          {avisoAlcanza && (
            <div className="sc-alcanza" role="status">
              <div className="sc-alcanza-av">🙋</div>
              <div>
                <b>¡Listo! {avisoAlcanza}</b>
                <span>Podés seguir con el pago mientras tanto.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {paso === "identificar" && (
        <div className="sc-modal-pantalla">
          <div className="sc-modal-fondo-lista">
            {itemsCarrito.map((i) => (
              <div key={i.variante.id_variante} className="sc-item">
                <FotoItem producto={i.producto} />
                <p className="sc-item-nombre sc-item-info">{i.producto.nombre}</p>
                <p className="sc-item-total">${formatearMonto(i.precio * i.cantidad)}</p>
              </div>
            ))}
          </div>

          <div className="sc-modal-capa">
            <div className="sc-modal">
              <p className="sc-modal-paso">Paso 1 de 2</p>
              <h2 className="sc-modal-titulo">¿Sos cliente WiiGo Club?</h2>
              <p className="sc-modal-sub">¡Acumulá puntos con cada compra! Es opcional.</p>

              <div className="sc-card sc-card-accent">
                <p className="sc-card-titulo">
                  Tu DNI <span className="sc-opcional">Opcional</span>
                </p>
                <input
                  value={dni}
                  onChange={(e) => {
                    setDni(e.target.value);
                    quitarSaldo();
                  }}
                  placeholder="Ingresá tu DNI"
                  inputMode="numeric"
                  className="sc-input"
                />
                {buscandoCliente && <p className="sc-hint sc-hint-neutral">Buscando...</p>}
                {!buscandoCliente && clienteInfo?.existe && (
                  <p className="sc-hint sc-hint-ok">
                    ¡Hola{clienteInfo.nombre ? ` ${clienteInfo.nombre}` : ""}! Tenés {clienteInfo.puntos} puntos WiiGo.
                  </p>
                )}
                {!buscandoCliente && clienteInfo && !clienteInfo.existe && (
                  <p className="sc-hint sc-hint-info">
                    Todavía no estás registrado — esta compra no suma puntos. Pedile a alguien del local que te registre para la próxima.
                  </p>
                )}
              </div>

              {/* Su saldo a favor (28/11): con el código del mail, para que nadie use el de otro. */}
              {!buscandoCliente && clienteInfo?.existe && (clienteInfo.saldo ?? 0) > 0 && (
                <div className="sc-card sc-card-saldo">
                  {saldoFase === "ok" ? (
                    <>
                      <p className="sc-saldo-ok">✓ Se descuentan ${formatearMonto(Math.min(clienteInfo.saldo ?? 0, totalAntesDeSaldo))} de tu saldo a favor</p>
                      <button onClick={quitarSaldo} className="sc-saldo-link">
                        No usarlo ahora
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="sc-saldo-label">Tenés a favor</p>
                      <p className="sc-saldo-monto">${formatearMonto(clienteInfo.saldo ?? 0)}</p>
                      <p className="sc-saldo-texto">
                        Es el vuelto que te guardamos.
                        {clienteInfo.conMail ? " Para usarlo en esta compra te mandamos un código a tu mail." : " Usalo en la caja con tu DNI."}
                      </p>
                      {clienteInfo.conMail && saldoFase === "nada" && (
                        <button onClick={pedirCodigoSaldo} disabled={saldoEnviando} className="sc-saldo-btn">
                          {saldoEnviando ? "Mandando..." : "Mandame el código"}
                        </button>
                      )}
                      {saldoFase === "codigo" && (
                        <>
                          <p className="sc-saldo-texto">Te lo mandamos a {saldoMail ?? "tu mail"}. Escribilo acá:</p>
                          <input
                            value={codigoSaldo}
                            onChange={(e) => setCodigoSaldo(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            placeholder="6 números"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            className="sc-input"
                          />
                          <button onClick={verificarCodigoSaldo} disabled={codigoSaldo.length < 6 || saldoEnviando} className="sc-saldo-btn">
                            {saldoEnviando ? "Revisando..." : "Usar mi saldo"}
                          </button>
                          <button onClick={pedirCodigoSaldo} disabled={saldoEnviando} className="sc-saldo-link">
                            Mandar de nuevo
                          </button>
                        </>
                      )}
                      {saldoError && <p className="sc-hint sc-hint-error">{saldoError}</p>}
                    </>
                  )}
                </div>
              )}

              <div className="sc-card sc-card-neutral">
                <p className="sc-card-titulo-sm">
                  ¿Te recomendó una profesional? <span className="sc-opcional">Opcional</span>
                </p>
                <input
                  value={codigoProfesional}
                  onChange={(e) => setCodigoProfesional(e.target.value)}
                  placeholder="Código de la profesional"
                  className="sc-input sc-input-sm"
                  // Un código no es una palabra: el autocorrector lo cambiaría.
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
                {buscandoCodigo && <p className="sc-hint sc-hint-neutral">Buscando...</p>}
                {!buscandoCodigo && codigoInfo?.nombre && <p className="sc-hint sc-hint-ok">✓ {codigoInfo.nombre}</p>}
                {!buscandoCodigo && codigoInfo?.error && <p className="sc-hint sc-hint-error">✗ {codigoInfo.error}</p>}
              </div>

              {profesional && marcasEnCarrito.length > 0 && (
                <div className="sc-card sc-card-purple">
                  <p className="sc-canje-titulo">🤝 {profesional.nombre}, podés pagar con tu saldo</p>
                  {marcasEnCarrito.map((m) => {
                    const alcanza = m.saldo >= m.subtotalCarrito;
                    const montoAplicado = Math.min(m.saldo, m.subtotalCarrito);
                    return (
                      <label key={m.idMarca} className="sc-canje-fila">
                        <span className="sc-canje-marca">
                          <input
                            type="checkbox"
                            className="sc-canje-check"
                            checked={marcasCanje.has(m.idMarca)}
                            onChange={() => toggleMarcaCanje(m.idMarca)}
                          />
                          {m.nombreMarca} — ${formatearMonto(m.subtotalCarrito)}
                        </span>
                        <span className="sc-canje-saldo">
                          Saldo: ${formatearMonto(m.saldo)}
                          {!alcanza && ` (descuenta $${formatearMonto(montoAplicado)}, resto se paga normal)`}
                        </span>
                      </label>
                    );
                  })}
                  {marcasCanje.size > 0 && (
                    <input
                      value={pinCanje}
                      onChange={(e) => setPinCanje(e.target.value)}
                      placeholder="Tu PIN"
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      className="sc-input"
                    />
                  )}
                </div>
              )}

              {infoPuntos && infoPuntos.maxDescuento > 0 && (
                <div className="sc-card sc-card-amber">
                  <label className="sc-puntos-fila">
                    <span className="sc-puntos-texto">
                      ⭐ Usar mis puntos WiiGo — cubre hasta ${formatearMonto(infoPuntos.maxDescuento)}
                    </span>
                    <input
                      type="checkbox"
                      className="sc-puntos-check"
                      checked={usarPuntosWiigo}
                      onChange={(e) => setUsarPuntosWiigo(e.target.checked)}
                    />
                  </label>
                  <p className="sc-puntos-detalle">
                    Usa {infoPuntos.puntosNecesarios} de tus {infoPuntos.puntosDisponibles} puntos.
                    {infoPuntos.soloPropios && " Valen en productos WiiGo (granel y marca propia)."}
                  </p>
                </div>
              )}
              {infoPuntos && infoPuntos.maxDescuento <= 0 && infoPuntos.soloPropios && infoPuntos.valorPorPunto > 0 && infoPuntos.puntosDisponibles > 0 && (
                <div className="sc-card sc-card-amber">
                  <p className="sc-puntos-detalle">
                    ⭐ Tenés {infoPuntos.puntosDisponibles} puntos (${formatearMonto(infoPuntos.puntosDisponibles * infoPuntos.valorPorPunto)}). Los podés usar en productos WiiGo: granel y marca propia.
                  </p>
                </div>
              )}

              <button
                onClick={irACobrar}
                disabled={marcasCanje.size > 0 && pinCanje.length < 4}
                className="sc-btn-primary sc-btn-primary-full"
              >
                Continuar
              </button>
              <button onClick={irACobrar} className="sc-btn-link">
                Omitir este paso
              </button>
              <button onClick={() => setPaso("escaneo")} className="sc-btn-link">
                ‹ Volver al carrito
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paso obligatorio, sin "omitir": arriba de cierto monto ARCA no acepta
          la factura sin el documento del comprador, y dejarlo pasar sería
          cobrar sin poder facturar. Por debajo del monto esta pantalla no
          aparece nunca (ver haceFaltaDni). */}
      {paso === "dni-factura" && (
        <div className="sc-dni">
          <div className="sc-dni-icono">🪪</div>
          <h2 className="sc-dni-titulo">Necesitamos tu DNI</h2>
          <p className="sc-dni-sub">
            Por el monto de la compra, ARCA pide identificar al comprador. Es solo el número, sin puntos.
          </p>

          <div className="sc-dni-visor">
            {dniFactura || <span className="sc-dni-visor-vacio">—</span>}
          </div>
          <p className="sc-dni-ayuda">Escribí tu número de documento</p>

          <div className="sc-dni-teclado">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => (
              <button
                key={n}
                onClick={() => setDniFactura((d) => (d.length >= 9 ? d : d + n))}
                className="sc-dni-tecla"
              >
                {n}
              </button>
            ))}
            <button onClick={() => setDniFactura((d) => d.slice(0, -1))} className="sc-dni-tecla sc-dni-tecla-borrar">
              ⌫
            </button>
            <button
              onClick={() => setDniFactura((d) => (d.length >= 9 ? d : d + "0"))}
              className="sc-dni-tecla"
            >
              0
            </button>
            <button
              onClick={() => setPaso("pagar")}
              disabled={dniFactura.length < 7}
              className="sc-dni-tecla sc-dni-tecla-ok"
            >
              Continuar
            </button>
          </div>

          <div className="sc-dni-pie">
            <span className="sc-dni-pie-label">Total de tu compra</span>
            <span className="sc-dni-pie-total">${formatearMonto(totalFinal)}</span>
          </div>

          <button onClick={() => setPaso("identificar")} className="sc-btn-link">
            ‹ Volver
          </button>
        </div>
      )}

      {paso === "pagar" && (
        <div className="sc-modal-pantalla">
          <div className="sc-modal-fondo-lista">
            {itemsCarrito.map((i) => (
              <div key={i.variante.id_variante} className="sc-item">
                <FotoItem producto={i.producto} />
                <p className="sc-item-nombre sc-item-info">{i.producto.nombre}</p>
                <p className="sc-item-total">${formatearMonto(i.precio * i.cantidad)}</p>
              </div>
            ))}
          </div>

          <div className="sc-modal-capa">
            <div className="sc-modal">
              <p className="sc-modal-paso">Paso 2 de 2</p>
              <h2 className="sc-modal-titulo" style={{ marginBottom: 14 }}>
                ¿Cómo querés pagar?
              </h2>

              <div className="sc-resumen-fila">
                <span>Subtotal</span>
                <span>${formatearMonto(subtotalCarrito + combosAhora.descuento)}</span>
              </div>
              {promoMarca && promoActiva && (
                <div className="sc-resumen-fila sc-resumen-desc-verde">
                  <span>🏷️ Promo {promoMarca.nombreMarca} −{promoMarca.porcentaje}% (ya en el precio)</span>
                </div>
              )}
              {combosAhora.aplicados.map((a) => (
                <div key={a.combo.id} className="sc-resumen-fila sc-resumen-desc-verde">
                  <span>
                    🎁 Combo {a.combo.nombre}
                    {a.veces > 1 ? ` ×${a.veces}` : ""}
                  </span>
                  <span>-${formatearMonto(a.descuento)}</span>
                </div>
              ))}
              {descuentoReferidoPreview > 0 && (
                <div className="sc-resumen-fila sc-resumen-desc-verde">
                  <span>Descuento por código de profesional</span>
                  <span>-${formatearMonto(descuentoReferidoPreview)}</span>
                </div>
              )}
              {descuentoCanje > 0 && (
                <div className="sc-resumen-fila sc-resumen-desc-violeta">
                  <span>Pagado con saldo de profesional</span>
                  <span>-${formatearMonto(descuentoCanje)}</span>
                </div>
              )}
              {descuentoPuntosPreview > 0 && (
                <div className="sc-resumen-fila sc-resumen-desc-ambar">
                  <span>Pagado con puntos WiiGo</span>
                  <span>-${formatearMonto(descuentoPuntosPreview)}</span>
                </div>
              )}
              {saldoPreview > 0 && (
                <div className="sc-resumen-fila sc-resumen-desc-verde">
                  <span>Tu saldo a favor</span>
                  <span>-${formatearMonto(saldoPreview)}</span>
                </div>
              )}

              {/* Cada forma de pago muestra su propio monto: el cliente no
                  tiene que hacer la cuenta ni confiar en un cartel, ve los dos
                  números enfrentados. */}
              <button
                onClick={() => setMedioPagoElegido("EFECTIVO")}
                className={`sc-pago-btn${medioPagoElegido === "EFECTIVO" ? " sc-pago-btn-sel" : ""}`}
              >
                {ahorroEfectivo > 0 && (
                  <span className="sc-pago-tag">Te ahorrás ${formatearMonto(ahorroEfectivo)}</span>
                )}
                <span className="sc-pago-icono">💵</span>
                <span>
                  <span className="sc-pago-nombre">Efectivo</span>
                  <span className="sc-pago-desc">Pagás en caja con el personal</span>
                </span>
                <span className="sc-pago-monto">
                  <span className="sc-pago-monto-nro">${formatearMonto(subtotalEfvo)}</span>
                  {ahorroEfectivo > 0 && (
                    <span className="sc-pago-monto-antes">en vez de ${formatearMonto(subtotalLista)}</span>
                  )}
                </span>
              </button>
              <button
                onClick={() => setMedioPagoElegido("MERCADO_PAGO")}
                className={`sc-pago-btn${medioPagoElegido === "MERCADO_PAGO" ? " sc-pago-btn-sel" : ""}`}
              >
                <span className="sc-pago-icono">📱</span>
                <span>
                  {/* El QR es interoperable: lo paga cualquier billetera o banco (Gonzalo, 28/11:
                      la gente preguntaba «¿aceptan MODO?»). El crédito está apagado en el QR. */}
                  <span className="sc-pago-nombre">QR con tu celular</span>
                  <span className="sc-pago-desc">Mercado Pago, MODO, Naranja X o la app de tu banco</span>
                </span>
                <span className="sc-pago-monto">
                  <span className="sc-pago-monto-nro">${formatearMonto(subtotalLista)}</span>
                </span>
              </button>
              <div className="sc-pago-proximamente">
                <span className="sc-pago-icono">💳</span>
                <span>
                  <span className="sc-pago-nombre">Débito / Crédito</span>
                  <span className="sc-pago-desc">Próximamente</span>
                </span>
              </div>

              {/* El total va después de elegir, no antes: así el número grande
                  ya es el que va a pagar y se ve el costo de la decisión. */}
              <div className={`sc-total-box${medioPagoElegido === "EFECTIVO" && ahorroEfectivo > 0 ? " sc-total-box-efvo" : ""}`}>
                <p className="sc-total-label">
                  {medioPagoElegido === "EFECTIVO" && ahorroEfectivo > 0
                    ? "Total a pagar en efectivo"
                    : "Total a pagar"}
                </p>
                <p className="sc-total-monto">${formatearMonto(totalFinal)}</p>
              </div>

              {error && (
                <p className="sc-hint sc-hint-error" role="alert">
                  {error}
                </p>
              )}

              <button
                onClick={() => handleConfirmar(medioPagoElegido)}
                disabled={enviando}
                className="sc-btn-primary sc-btn-primary-full"
                style={{ marginTop: 14 }}
              >
                {enviando ? "Confirmando..." : "Confirmar y pagar"}
              </button>
              <button onClick={() => setPaso("identificar")} className="sc-btn-link">
                ‹ Volver
              </button>
            </div>
          </div>
        </div>
      )}

      {paso === "efectivo-esperando" && pedido && (
        <div className="sc-final">
          <div className="sc-final-emoji">🧾</div>
          <h2 className="sc-final-titulo">Entregá el efectivo al personal</h2>
          <p className="sc-final-texto">
            Un miembro del equipo va a revisar los productos que seleccionaste y recibir el dinero antes de que te
            retires.
          </p>
          <p className="sc-final-monto">${formatearMonto(pedido.total)}</p>
          <p className="sc-final-pedido">Pedido #{formatearPedido(pedido.numero)}</p>
          <div className="sc-esperando">
            <span className="sc-dot" />
            Esperando confirmación del personal...
          </div>
        </div>
      )}

      {paso === "mp-esperando" && pedido && (
        <div className="sc-final">
          <div className="sc-mp-badge">📱 Pagá con QR</div>
          <p className="sc-final-texto">Escaneá este código con la app de tu billetera o de tu banco</p>
          <p className="sc-billeteras">Mercado Pago, MODO, Naranja X o la app de tu banco · con dinero en cuenta o débito</p>
          <div className="sc-qr-box">
            {pedido.qrImagen ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={pedido.qrImagen} alt="Código QR de Mercado Pago" className="sc-qr-img" />
            ) : (
              <span className="sc-qr-error">No se pudo generar el QR</span>
            )}
          </div>
          <p className="sc-final-monto">${formatearMonto(pedido.total)}</p>
          <div className="sc-esperando" style={{ marginTop: 12 }}>
            <span className="sc-dot" />
            Esperando el pago...
          </div>
        </div>
      )}

      {paso === "pago-en-curso" && pedido && (
        <div className="sc-final">
          <div className="sc-final-emoji">⏳</div>
          <h2 className="sc-final-titulo">Tu pago está en camino</h2>
          <p className="sc-final-texto" style={{ marginBottom: 12 }}>
            Tu banco lo está aprobando. No vuelvas a pagar: avisale al equipo con tu número de pedido.
          </p>
          <p className="sc-final-pedido" style={{ marginBottom: 26 }}>
            Pedido #{formatearPedido(pedido.numero)} · ${formatearMonto(pedido.total)}
          </p>
          <button onClick={volverAEmpezar} className="sc-btn-primary">
            Terminar
          </button>
        </div>
      )}

      {paso === "pagado" && pedido && (
        <div className="sc-final">
          <div className="sc-check-ok">✅</div>
          <h2 className="sc-final-titulo">¡Listo!</h2>
          <p className="sc-sub-final">Gracias por tu compra.</p>
          {(pedido.saldoUsado ?? 0) > 0 && (
            <p className="sc-saldo-pagado">💰 Usaste ${formatearMonto(pedido.saldoUsado ?? 0)} de tu saldo a favor</p>
          )}
          <p className="sc-final-pedido" style={{ marginBottom: 26 }}>
            Pedido #{formatearPedido(pedido.numero)} · ${formatearMonto(pedido.total)}
          </p>

          {/* Solo el QR: el botón de papel se sacó porque para el cliente era
              un camino sin salida (ver comentario más arriba). */}
          {qrComprobante ? (
            <>
              <div className="sc-card-qr">
                <p className="sc-card-qr-titulo">
                  {facturada ? "📱 Escaneá y llevate tu factura" : "📱 Escaneá y llevate tu comprobante"}
                </p>
                <p className="sc-card-qr-desc">Apuntá con la cámara de tu celular</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrComprobante}
                  alt={facturada ? "Código QR de la factura" : "Código QR del comprobante"}
                  className="sc-qr-img-grande"
                />
                <p className="sc-card-qr-pie">
                  {facturada
                    ? "Factura electrónica autorizada por ARCA · no hace falta instalar nada"
                    : "Se abre el detalle de tu compra · no hace falta instalar nada"}
                </p>
              </div>
              {/* La historia para Instagram va dentro del comprobante (28/11): el mismo QR. */}
              <div className="sc-historia-aviso">
                <span className="sc-historia-aviso-ic">📸</span>
                <p>
                  Adentro te espera <b>tu historia para Instagram</b>. Subila, etiquetanos y sumá <b>200 puntos</b>.
                </p>
              </div>
              {/* Control de salida: mientras no haya impresora, lo que el
                  personal revisa es el comprobante en el celular. */}
              <p className="sc-aviso-salida">Mostralo al personal antes de salir 🙌</p>
            </>
          ) : (
            <p className="sc-final-texto">Avisale al personal antes de salir.</p>
          )}

          <button onClick={volverAEmpezar} className="sc-btn-nueva">
            Nueva compra
          </button>
        </div>
      )}

      {mostrarDiagnostico && <PanelDiagnostico local={local.nombre} />}

      {avisoInactividad !== null && (
        <div className="sc-inactividad">
          <span className="sc-inactividad-texto">
            ¿Seguís ahí?
            <span className="sc-inactividad-sub">
              Volvemos al inicio en {avisoInactividad} segundo{avisoInactividad === 1 ? "" : "s"}.
            </span>
          </span>
          <button onClick={registrarActividad} className="sc-inactividad-btn">
            Sigo acá
          </button>
        </div>
      )}

      {paso === "cancelado" && (
        <div className="sc-final">
          <div className="sc-final-emoji">✕</div>
          <h2 className="sc-final-titulo">Pedido cancelado</h2>
          <p className="sc-final-texto" style={{ marginBottom: 24 }}>
            Podés empezar una compra nueva cuando quieras.
          </p>
          <button onClick={volverAEmpezar} className="sc-btn-primary">
            Empezar de nuevo
          </button>
        </div>
      )}
    </div>
  );
}
