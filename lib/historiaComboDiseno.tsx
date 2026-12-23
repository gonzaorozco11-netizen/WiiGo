// Las historias de Instagram de los combos (Gonzalo, 23/12: «los combos para las historias,
// así lo puedo descargar también del sistema»). Son los 3 diseños que aprobó en la galería
// de ese día: «legibles los precios, no tanto texto, sin precio de góndola ni en efectivo».
// A · foto + lo que trae + precio · B · ticket con el total · C · frase + foto en círculo.
//
// Se dibuja en el servidor con next/og (app/api/historia-combo/[id]/route.tsx). Reglas de
// next/og: todo en flex, las imágenes con ancho y alto.
import type { CSSProperties } from "react";
import type { Imagen, Recursos } from "@/lib/historiaOfertaDiseno";

export const CANTIDAD_DISENOS_COMBO = 3;

export type DatosHistoriaCombo = {
  /** «Combo WiiGo», «Combo Star Nutrition». */
  kicker: string;
  /** «Desayuno», «Whey + creatina». */
  nombre: string;
  precio: number;
  /** El precio en efectivo, si es más barato (23/12: Gonzalo lo quiere ver). */
  efectivo: number | null;
  /** Lo que trae, corto: «2 × Creatina 300 g». */
  lineas: string[];
  frase: string;
  foto: Imagen | null;
};

const CARBON = "#2d2d2d";
const NIEBLA = "#ededed";
const SALVIA = "#b6bca2";
const PAPEL = "#fbfbf8";
const C = "Barlow Condensed";
const SERIF = "Instrument Serif";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const col = (s: CSSProperties = {}): CSSProperties => ({ display: "flex", flexDirection: "column", alignItems: "center", ...s });

/** Las frases con humor de la galería del 23/12, por el nombre corto del combo. */
const FRASES: Record<string, string> = {
  desayuno: "Desayuno que mejora el día.",
  "pileta y ruta": "Para el viaje (si llega).",
  fiestas: "«Agarro uno solo». Ajá.",
  deportista: "Para el post gym.",
  "merienda en el parque": "Sé el que lleva la merienda.",
  previa: "Invitado favorito, asegurado.",
  "avena fit": "Organizado, aunque sea un día.",
  matero: "El mate ponelo vos.",
  "2 creatinas": "Una y la de repuesto.",
};

export function fraseCombo(nombreCorto: string) {
  const k = nombreCorto.toLowerCase();
  if (FRASES[k]) return FRASES[k];
  if (/whey/.test(k)) return "Tu shaker lo estaba esperando.";
  return "Todo junto, más fácil.";
}

function Foto({ f, w, h }: { f: Imagen | null; w: number; h: number }) {
  if (!f) return null;
  const k = Math.min(w / f.w, h / f.h);
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={f.src} width={Math.round(f.w * k)} height={Math.round(f.h * k)} />;
}

function Precio({ n, fondo, tinta, s }: { n: number; fondo: string; tinta: string; s?: CSSProperties }) {
  const texto = pesos(n);
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        width: "100%",
        borderRadius: 44,
        background: fondo,
        color: tinta,
        fontFamily: C,
        fontWeight: 800,
        fontSize: texto.length > 7 ? 200 : 230,
        lineHeight: 1,
        padding: "34px 0 40px",
        ...s,
      }}
    >
      {texto}
    </div>
  );
}

/** «En efectivo $X», como en las historias de productos. */
function Efectivo({ n, color, s }: { n: number | null; color: string; s?: CSSProperties }) {
  if (!n) return null;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        alignSelf: "center",
        border: `5px solid ${color}`,
        color,
        borderRadius: 999,
        fontFamily: C,
        fontWeight: 700,
        fontSize: 64,
        lineHeight: 1,
        padding: "14px 44px 18px",
        marginTop: 24,
        ...s,
      }}
    >
      En efectivo {pesos(n)}
    </div>
  );
}

function Pie({ color, abajo }: { color: string; abajo?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        fontFamily: C,
        fontWeight: 600,
        fontSize: 32,
        letterSpacing: 2.5,
        color,
        ...(abajo ? { position: "absolute", left: 0, right: 0, bottom: 70 } : { marginTop: 34 }),
      }}
    >
      ESTACIONES DE BIENESTAR · @WIIGO.ARG
    </div>
  );
}

const Kicker = ({ t, color, s }: { t: string; color: string; s?: CSSProperties }) => (
  <div style={{ display: "flex", fontFamily: C, fontWeight: 700, fontSize: 46, letterSpacing: 8, color, ...s }}>{t.toUpperCase()}</div>
);

const tamNombre = (n: string) => (n.length > 16 ? 120 : 160);

function Logo({ r, ancho }: { r: Recursos; ancho: number }) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={r.logoNegro.src} width={ancho} height={Math.round((ancho * r.logoNegro.h) / r.logoNegro.w)} />;
}

/** A · Foto + lo que trae + precio. */
function A(d: DatosHistoriaCombo, r: Recursos) {
  const n = d.lineas.length;
  return (
    <div style={col({ width: 1080, height: 1920, background: NIEBLA, color: CARBON, padding: "100px 80px 70px" })}>
      <Logo r={r} ancho={280} />
      <Kicker t={d.kicker} color="#6d7258" s={{ marginTop: 40 }} />
      <div style={{ display: "flex", fontFamily: SERIF, fontStyle: "italic", fontSize: tamNombre(d.nombre), lineHeight: 0.95, textAlign: "center", marginTop: 10 }}>{d.nombre}</div>
      <div style={col({ flex: 1, justifyContent: "center", width: "100%", margin: "24px 0" })}>
        {/* Lo que queda de alto: menos si va el efectivo o si el nombre ocupa 2 renglones. */}
        <Foto f={d.foto} w={920} h={(n > 3 ? 640 : 720) - (d.efectivo ? 130 : 0) - (d.nombre.length > 10 ? 150 : 0)} />
      </div>
      <div style={col({ fontFamily: C, fontWeight: 600, fontSize: n > 3 ? 56 : 62, lineHeight: 1.18, marginBottom: 34 })}>
        {d.lineas.map((l, i) => (
          <div key={i} style={{ display: "flex" }}>
            {l}
          </div>
        ))}
      </div>
      <Precio n={d.precio} fondo={CARBON} tinta="#ffffff" />
      <Efectivo n={d.efectivo} color={CARBON} />
      <Pie color="#5c5c5c" />
    </div>
  );
}

/** B · Ticket: solo lo que trae y el total. */
function B(d: DatosHistoriaCombo, r: Recursos) {
  const largo = d.lineas.some((l) => l.length > 20);
  return (
    <div style={col({ position: "relative", width: 1080, height: 1920, background: CARBON, justifyContent: "center", padding: "100px 80px 160px" })}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={r.w.claro} width={150} height={150} style={{ marginBottom: 50, objectFit: "contain" }} />
      <Kicker t={d.kicker} color={SALVIA} />
      <div style={{ display: "flex", fontFamily: SERIF, fontStyle: "italic", color: "#ffffff", fontSize: tamNombre(d.nombre), lineHeight: 0.95, textAlign: "center", margin: "10px 0 60px" }}>
        {d.nombre}
      </div>
      <div style={{ display: "flex", flexDirection: "column", width: "100%", background: PAPEL, padding: "60px 56px 70px", borderRadius: 8, color: CARBON }}>
        {d.lineas.map((l, i) => (
          <div key={i} style={{ display: "flex", fontFamily: C, fontWeight: 700, fontSize: largo ? 58 : 64, lineHeight: 1.3 }}>
            · {l}
          </div>
        ))}
        <div style={{ display: "flex", borderTop: "4px dashed #a8a8a8", margin: "40px 0 30px" }} />
        <div style={{ display: "flex", justifyContent: "center", fontFamily: C, fontWeight: 700, fontSize: 56, letterSpacing: 11 }}>TOTAL</div>
        <Precio n={d.precio} fondo={PAPEL} tinta={CARBON} s={{ padding: 0, borderRadius: 0 }} />
        <Efectivo n={d.efectivo} color={CARBON} s={{ marginTop: 20 }} />
      </div>
      <Pie color={SALVIA} abajo />
    </div>
  );
}

/** C · Frase corta + foto en círculo + precio. */
function C3(d: DatosHistoriaCombo, r: Recursos) {
  return (
    <div style={col({ position: "relative", width: 1080, height: 1920, background: SALVIA, color: CARBON, justifyContent: "center", padding: "100px 80px 160px" })}>
      <Logo r={r} ancho={260} />
      <div style={{ display: "flex", fontFamily: SERIF, fontStyle: "italic", fontSize: d.frase.length > 22 ? 104 : 124, lineHeight: 1, textAlign: "center", marginTop: 60 }}>{d.frase}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 700, height: 700, borderRadius: 350, background: NIEBLA, margin: "56px 0 44px", overflow: "hidden" }}>
        <Foto f={d.foto} w={540} h={540} />
      </div>
      <Kicker t={d.kicker} color="#4a4d3d" s={{ fontSize: 44, letterSpacing: 7 }} />
      <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 72, letterSpacing: 2, textAlign: "center", lineHeight: 1, marginTop: 8 }}>{d.nombre.toUpperCase()}</div>
      <Precio n={d.precio} fondo={CARBON} tinta="#ffffff" s={{ marginTop: 44 }} />
      <Efectivo n={d.efectivo} color={CARBON} />
      <Pie color={CARBON} abajo />
    </div>
  );
}

export function disenoHistoriaCombo(n: number, d: DatosHistoriaCombo, r: Recursos) {
  return [A, B, C3][((n % CANTIDAD_DISENOS_COMBO) + CANTIDAD_DISENOS_COMBO) % CANTIDAD_DISENOS_COMBO](d, r);
}

/** «Combo Desayuno WiiGo» → «Desayuno»; «Star · Whey 2 lb + creatina 300 g» → «Whey 2 lb + creatina 300 g». */
export function nombreCortoCombo(nombre: string) {
  const sinMarca = nombre.includes(" · ") ? nombre.split(" · ").slice(1).join(" · ") : nombre;
  // Sin los tamaños en el título (ya van en la lista): «Whey + creatina».
  const corto = sinMarca
    .replace(/^combo\s+/i, "")
    .replace(/\s+wiigo$/i, "")
    .replace(/\s*\d+([.,]\d+)?\s?(g|gr|grs|kg|lb|lbs|ml|l)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return corto || nombre;
}

/** Lo que trae un grupo, corto: si hay sabores a elegir, lo que tienen en común. */
export function lineaGrupo(cantidad: number, nombres: string[]) {
  const limpio = (s: string) =>
    s
      .split(" - ")[0]
      .replace(/\s*x\s?\d+[\w.]*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  const lista = nombres.map(limpio).filter(Boolean);
  let texto = lista[0] ?? "";
  if (lista.length > 1) {
    const palabras = lista.map((s) => s.split(" "));
    const comun: string[] = [];
    for (let i = 0; i < palabras[0].length; i++) {
      if (palabras.every((p) => p[i]?.toLowerCase() === palabras[0][i].toLowerCase())) comun.push(palabras[0][i]);
      else break;
    }
    if (comun.length) texto = comun.join(" ");
  }
  // Todo en mayúsculas (los suplementos) se pasa a normal.
  const may = (texto.match(/[A-ZÁÉÍÓÚÑ]/g) ?? []).length;
  const letras = (texto.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ]/g) ?? []).length;
  if (may > letras * 0.7) texto = texto.charAt(0) + texto.slice(1).toLowerCase();
  if (texto.length > 30) texto = texto.slice(0, 30).replace(/\s+\S*$/, "");
  return (cantidad > 1 ? `${cantidad} × ` : "") + texto;
}
