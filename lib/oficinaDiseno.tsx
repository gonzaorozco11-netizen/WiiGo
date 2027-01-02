/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text */
import "server-only";
// La placa que diseña Nina, con el estilo que Gonzalo aprobó para enero: título en mayúsculas
// condensadas, bajada en cursiva, etiqueta verde salvia y el logo abajo. Lo que cambia es la foto.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pieza } from "@/lib/oficinaAgentes";
import { altoDe, type Diseno } from "@/lib/oficinaFotos";
import type { Imagen } from "@/lib/historiaOfertaDiseno";

const CREMA = "#f7f1e3", TINTA = "#2a2a28", SALVIA = "#b6c4a0";
const leer = (...p: string[]) => readFile(join(process.cwd(), ...p));
const url = (b: Buffer, t: string) => `data:${t};base64,${b.toString("base64")}`;
export const fondoDe = async (id: string) => url(await leer("assets", "oficina", `${id}.jpg`), "image/jpeg");

type Fuente = { name: string; data: Buffer | ArrayBuffer; weight: 400 | 700; style: "normal" | "italic" };
let cache: Promise<{ fuentes: Fuente[]; blanco: string; negro: string }> | null = null;
/** Instrument Sans condensada es la letra aprobada; si Google no contesta, sale con Barlow, que es parecida. */
export function recursosPlaca() {
  cache ??= (async () => {
    const [serif, blanco, negro] = await Promise.all([leer("assets", "historias", "instrument-serif-italic.ttf"), leer("public", "wiigo-logo-blanco.png"), leer("public", "wiigo-logo-negro.png")]);
    let titulo: Buffer | ArrayBuffer;
    try {
      const css = await (await fetch("https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75,700", { headers: { "user-agent": "curl/8" }, signal: AbortSignal.timeout(5000) })).text();
      const u = css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/)?.[1];
      if (!u) throw new Error("sin ttf");
      titulo = await (await fetch(u, { signal: AbortSignal.timeout(5000) })).arrayBuffer();
    } catch {
      titulo = await leer("assets", "historias", "barlow-condensed-700.ttf");
    }
    return { fuentes: [{ name: "T", data: titulo, weight: 700, style: "normal" }, { name: "S", data: serif, weight: 400, style: "italic" }] as Fuente[], blanco: url(blanco, "image/png"), negro: url(negro, "image/png") };
  })();
  cache.catch(() => (cache = null));
  return cache;
}

// El dibujante no mide letras: se estima el ancho de cada una, apenas de más para que nunca se salga.
const ancho = (t: string, cursiva: boolean) =>
  [...t].reduce((a, c) => a + (cursiva ? (/[mwMW]/.test(c) ? 0.66 : /[iljtfr .,;:'!]/.test(c) ? 0.27 : /[A-ZÁÉÍÓÚÑ0-9]/.test(c) ? 0.56 : 0.43) : /[MW]/.test(c) ? 0.78 : /[I .,;:'!¡]/.test(c) ? 0.28 : 0.55), 0);

/** Parte el texto en los renglones que lo dejan más grande. */
export function acomodar(t: string, cursiva: boolean, max: number, lugar: number, renglones: number) {
  const pal = t.trim().split(/\s+/);
  let mejor = { lineas: [t.trim()], letra: 0, largo: 0 };
  const probar = (desde: number, hechas: string[]) => {
    if (desde === pal.length) {
      const largo = Math.max(...hechas.map((l) => ancho(l, cursiva))), letra = Math.min(max, Math.floor(lugar / largo));
      // Un renglón más solo si agranda bastante. A igual tamaño y renglones, el reparto más parejo: sin palabras sueltas.
      const mas = hechas.length - mejor.lineas.length;
      const gana = !mejor.letra || (mas > 0 ? letra > mejor.letra * 1.15 : mas < 0 ? letra * 1.15 >= mejor.letra : letra > mejor.letra || (letra === mejor.letra && largo < mejor.largo));
      if (gana) mejor = { lineas: hechas, letra, largo };
      return;
    }
    if (hechas.length === renglones) return;
    for (let i = desde + 1; i <= pal.length; i++) probar(i, [...hechas, pal.slice(desde, i).join(" ")]);
  };
  if (pal.length <= 9) probar(0, []);
  else mejor = { lineas: [t.trim()], letra: Math.min(max, Math.floor(lugar / ancho(t, cursiva))), largo: 0 };
  return mejor;
}

export function placa(p: Pieza, d: Diseno, r: { fondo: string; blanco: string; negro: string; foto: Imagen | null }) {
  const H = altoDe(p.formato), alta = H === 1920, prod = d.clase === "producto", oscuro = prod || (d.clase === "foto" && !!d.foto.claro);
  const zona = prod ? "arriba" : d.clase === "foto" ? d.foto.texto : "medio", color = oscuro ? TINTA : CREMA;
  const t = acomodar(p.titulo.toLocaleUpperCase("es-AR").replace(/\.$/, ""), false, alta ? 176 : 156, 880, 3);
  const b = p.bajada ? acomodar(p.bajada.replace(/\.$/, ""), true, Math.min(128, Math.round(t.letra * 0.78)), 880, 2) : null;
  // El producto ocupa lo que queda entre el texto y el logo.
  const fin = (alta ? 250 : 90) + (p.etiqueta ? 112 : 0) + t.lineas.length * t.letra + (b ? 8 + b.lineas.length * b.letra * 1.08 : 0);
  const libre = H - (alta ? 330 : 150) - fin - 60;
  const foto = prod && r.foto ? { src: r.foto.src, e: Math.min(780 / r.foto.w, libre / r.foto.h), w: r.foto.w, h: r.foto.h } : null;
  return (
    <div style={{ width: 1080, height: H, display: "flex", position: "relative", fontFamily: "T", color }}>
      <img src={r.fondo} width={1080} height={H} style={{ position: "absolute", top: 0, left: 0, width: 1080, height: H, objectFit: "cover" }} />
      {!oscuro && <div style={{ position: "absolute", top: 0, left: 0, width: 1080, height: H, background: zona === "medio" ? "rgba(26,26,24,0.5)" : "rgba(26,26,24,0.4)" }} />}
      <div
        style={{
          position: "absolute", left: 90, width: 900, display: "flex", flexDirection: "column", alignItems: "center",
          ...(zona === "arriba" ? { top: alta ? 250 : 90 } : zona === "abajo" ? { bottom: alta ? 340 : 170 } : { top: 0, height: H - 60, justifyContent: "center" }),
        }}
      >
        {p.etiqueta ? <div style={{ display: "flex", fontFamily: "S", fontStyle: "italic", background: oscuro ? CREMA : SALVIA, color: TINTA, borderRadius: 99, fontSize: 54, lineHeight: 1, padding: "10px 40px 18px", marginBottom: 30 }}>{p.etiqueta}</div> : null}
        {t.lineas.map((l, i) => <div key={i} style={{ display: "flex", fontWeight: 700, fontSize: t.letra, lineHeight: 1, letterSpacing: "-0.012em", whiteSpace: "nowrap" }}>{l}</div>)}
        {b?.lineas.map((l, i) => <div key={`b${i}`} style={{ display: "flex", fontFamily: "S", fontStyle: "italic", fontSize: b.letra, lineHeight: 1.08, marginTop: i ? 0 : 8, whiteSpace: "nowrap" }}>{l}</div>)}
      </div>
      {foto && (
        <div style={{ position: "absolute", left: 0, bottom: alta ? 330 : 150, width: 1080, display: "flex", justifyContent: "center" }}>
          <div style={{ position: "absolute", bottom: -26, left: 540 - foto.w * foto.e * 0.46, width: foto.w * foto.e * 0.92, height: 52, borderRadius: 400, background: "radial-gradient(ellipse at center, rgba(40,50,35,0.5), rgba(40,50,35,0) 70%)" }} />
          <img src={foto.src} width={Math.round(foto.w * foto.e)} height={Math.round(foto.h * foto.e)} />
        </div>
      )}
      <div style={{ position: "absolute", left: 0, bottom: alta ? 210 : 62, width: 1080, display: "flex", justifyContent: "center" }}>
        <img src={oscuro ? r.negro : r.blanco} height={50} />
      </div>
    </div>
  );
}
