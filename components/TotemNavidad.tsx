"use client";

// Navidad en la pantalla de inicio del tótem (Gonzalo, 2026-12-04): del 8/12 al 6/1.
//
// Es la maqueta aprobada tal cual: un escenario fijo de 1080 × 1920 que se
// escala para entrar en la pantalla, así se ve igual en el tótem que en la
// maqueta. De día y de noche cambia con el mismo amanecer/atardecer que usa el
// cielo del tótem (esDeNoche). Hasta el 31/12 «Felices fiestas / Regalá
// bienestar»; del 1/1 al 6/1 «Feliz 2027».
//
// Hecho para la WebView 83 del tótem (project_wiigo_totem_hardware): imágenes
// incrustadas (lib/totemNavidad.ts), las letras de Black Friday ya incrustadas,
// nada de gap/inset/aspect-ratio, y el movimiento solo con transform y opacity.
import { useEffect, useRef, useState } from "react";
import { FUENTES_BLACK_FRIDAY } from "@/lib/totemBlackFriday";
import { FOTO_PINO_DIA, FOTO_PINO_NOCHE, REGALO_GARRAPINADAS, REGALO_CHOCOLATE, REGALO_COMBO, LOGO_NEGRO } from "@/lib/totemNavidad";

/** Del 8/12 a las 0 h hasta el 6/1 a la medianoche (hora de Argentina). */
export const NAVIDAD_DESDE = Date.parse("2026-12-08T03:00:00Z");
export const NAVIDAD_HASTA = Date.parse("2027-01-07T03:00:00Z");
const ANIO_NUEVO = Date.parse("2027-01-01T03:00:00Z");
export const esNavidad = (t: number) => t >= NAVIDAD_DESDE && t < NAVIDAD_HASTA;

const ANCHO = 1080;
const ALTO = 1920;

const CSS = `
.nv-caja { position: absolute; left: 0; top: 0; right: 0; bottom: 0; overflow: hidden; }
.nv-esc { position: absolute; left: 0; top: 0; width: ${ANCHO}px; height: ${ALTO}px; transform-origin: 0 0; overflow: hidden; text-align: center; }
.nv-esc p { margin: 0; }
.nv-noche { color: #f5efe3; }
.nv-dia { color: #22301f; }
.nv-abs { position: absolute; }
.nv-foto { position: absolute; left: 0; top: 80px; width: ${ANCHO}px; height: ${ALTO}px; }
.nv-placa { position: absolute; left: 50%; top: 44px; transform: translateX(-50%); padding: 18px 40px; border-radius: 20px; z-index: 9; }
.nv-noche .nv-placa { background: rgba(10,24,12,.6); border: 2px solid rgba(255,255,255,.16); }
.nv-dia .nv-placa { background: rgba(255,250,242,.78); border: 2px solid rgba(34,48,31,.12); }
.nv-placa b { display: block; font: 700 40px/1 "BF Condensada", "Arial Narrow", sans-serif; white-space: nowrap; }
.nv-placa span { display: block; margin-top: 8px; font: 700 18px/1 "BF Condensada", "Arial Narrow", sans-serif; letter-spacing: .28em; opacity: .8; }
.nv-centro { position: absolute; left: 0; right: 0; top: 280px; z-index: 6; }
.nv-logo { position: relative; display: inline-block; background: #fff; border-radius: 30px; padding: 26px 44px; box-shadow: 0 20px 40px -18px rgba(0,0,0,.5); animation: nv-flotar 4s ease-in-out infinite; }
.nv-logo img { height: 74px; width: auto; display: block; }
.nv-felices { display: inline-block; margin-top: 40px; font: italic 400 110px/1 "BF Caslon", Georgia, serif; }
.nv-noche .nv-felices { color: #e2bd6a; }
.nv-dia .nv-felices { color: #b0402b; }
.nv-fiestas { margin-top: -6px !important; font: 700 170px/.9 "BF Condensada", "Arial Narrow", sans-serif; letter-spacing: -4px; }
.nv-regala { margin-top: 22px !important; font: 700 44px/1.2 "BF Condensada", "Arial Narrow", sans-serif; }
.nv-regalos { margin: 20px 0 0 110px; white-space: nowrap; }
.nv-regalo { display: inline-block; width: 200px; margin: 0 18px; vertical-align: top; white-space: normal; }
.nv-regalo span { display: block; width: 170px; height: 170px; margin: 0 auto; border-radius: 50%; background: #fff; overflow: hidden; }
.nv-noche .nv-regalo span { box-shadow: 0 0 0 7px rgba(226,189,106,.75), 0 24px 36px -20px rgba(0,0,0,.8); }
.nv-dia .nv-regalo span { box-shadow: 0 0 0 7px rgba(176,64,43,.85), 0 24px 36px -22px rgba(34,48,31,.45); }
.nv-regalo img { width: 170px; height: 170px; display: block; }
.nv-regalo b { display: block; margin-top: 16px; font: 700 30px/1.15 "BF Condensada", "Arial Narrow", sans-serif; }
.nv-toca { position: absolute; right: 60px; top: 1170px; width: 560px; z-index: 6; }
.nv-toca span { display: block; padding: 34px 20px; border-radius: 30px; background: #e8743b; color: #fff; font: 700 44px/1.1 "BF Condensada", "Arial Narrow", sans-serif; box-shadow: 0 18px 36px -16px rgba(0,0,0,.5); animation: nv-latir 2.2s ease-in-out infinite; }
.nv-toca i { display: block; font-style: normal; font-size: 84px; margin-top: 22px; animation: nv-tocar 1.6s ease-in-out infinite; }
.nv-trineo { position: absolute; left: 0; top: 168px; width: 360px; height: 125px; z-index: 3; animation: nv-volar 18s linear infinite; }
.nv-foco { animation: nv-brilla 2.4s ease-in-out infinite; }
.nv-chispa { position: absolute; border-radius: 50%; z-index: 2; opacity: 0; animation: nv-chispa ease-in-out infinite;
  background: radial-gradient(circle, rgba(255,236,180,1) 0, rgba(255,210,120,.5) 30%, rgba(255,210,120,0) 68%); }
@keyframes nv-flotar { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-12px); } }
@keyframes nv-latir { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.04); } }
@keyframes nv-tocar { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-14px); } }
@keyframes nv-volar { 0% { transform: translate(-560px, 30px) rotate(-5deg); } 100% { transform: translate(1180px, -40px) rotate(-5deg); } }
@keyframes nv-brilla { 0%, 100% { opacity: .3; } 50% { opacity: 1; } }
@keyframes nv-chispa { 0%, 100% { opacity: 0; } 50% { opacity: 1; } }
`;

const COLORES_DIA = ["#e8a72c", "#c4362c", "#e8743b", "#2f7fc1", "#c4362c"];
const COLORES_NOCHE = ["#f3c46b", "#f5efe3", "#e8743b", "#d9b25f", "#c4554a"];

/** Los focos de arriba: un tramo a cada lado del cartel (en el medio no, ahí va «Estaciones de pago»). */
function Guirnalda({ dia }: { dia: boolean }) {
  const cols = dia ? COLORES_DIA : COLORES_NOCHE;
  const alto = 190;
  const r = 11;
  const paso = ANCHO / 3;
  const c = alto * 0.62;
  const tramos: React.ReactNode[] = [];
  let k = 0;
  for (const t of [0, 2]) {
    const x0 = t * paso;
    const focos: React.ReactNode[] = [];
    for (let i = 1; i <= 5; i++) {
      const u = i / 6;
      const x = x0 + paso * u;
      const y = 14 + (c - 14) * 4 * u * (1 - u) + r * 0.7;
      const cc = cols[k % 5];
      focos.push(
        <g key={i} className="nv-foco" style={{ animationDelay: `${(k % 3) * 0.8}s` }}>
          <circle cx={x} cy={y} r={r * 2.6} fill={cc} opacity={dia ? 0.2 : 0.25} />
          <circle cx={x} cy={y} r={r} fill={cc} />
        </g>
      );
      k++;
    }
    tramos.push(
      <g key={t}>
        <path d={`M${x0} 14 Q ${x0 + paso / 2} ${c * 2 - 14} ${x0 + paso} 14`} fill="none" stroke={dia ? "#3b5a35" : "#24331f"} strokeWidth={4} />
        {focos}
      </g>
    );
  }
  return (
    <svg className="nv-abs" style={{ left: 0, top: 0, width: ANCHO, height: alto, zIndex: 8 }} viewBox={`0 0 ${ANCHO} ${alto}`}>
      {tramos}
    </svg>
  );
}

/** Destellos sobre las luces del pino de la foto (abajo a la izquierda). Siempre los mismos. */
const CHISPAS = (() => {
  let sem = 7;
  const az = () => (sem = (sem * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 12 }, () => {
    const v = 0.1 + az() * 0.9;
    const y = 1140 + v * 680;
    const mitad = 20 + v * 200;
    const x = 225 + (az() - 0.5) * 2 * mitad;
    const t = 22 + az() * 18;
    return { left: x - t / 2, top: y - t / 2, t, dur: 2 + az() * 2.5, delay: az() * 3 };
  });
})();

function Trineo({ dia }: { dia: boolean }) {
  const c = dia ? "rgba(44,58,40,.6)" : "rgba(245,236,214,.75)";
  return (
    <svg className="nv-trineo" viewBox="0 0 520 180">
      <g fill={c}>
        {/* Papá Noel mirando para el lado al que vuela. */}
        <g transform="translate(240 0) scale(-1 1)">
          <path d="M40 120 C 60 140, 150 140, 190 118 L 200 95 L 90 95 C 85 110, 70 118, 50 112 Z" />
          <path d="M30 140 C 80 150, 180 150, 210 132" stroke={c} strokeWidth={7} fill="none" />
          <path d="M115 95 C 108 70, 120 52, 140 52 C 160 52, 168 70, 162 95 Z" />
          <circle cx={140} cy={44} r={14} />
          <path d="M128 36 L 150 20 L 160 40 Z" />
          <circle cx={152} cy={18} r={5} />
          <path d="M95 92 C 100 78, 112 74, 118 82 L 112 96 Z" />
        </g>
        <path d="M200 105 L 300 92" stroke={c} strokeWidth={4} />
        <ellipse cx={320} cy={92} rx={42} ry={15} />
        <path d="M350 82 C 360 66, 372 62, 380 66 L 372 84 Z" />
        <circle cx={384} cy={64} r={10} />
        <path d="M380 56 L 372 36 M378 46 L 366 40 M386 56 L 396 36 M392 46 L 404 42" stroke={c} strokeWidth={4} fill="none" />
        <path d="M296 102 L 282 128 M310 104 L 304 132 M336 104 L 346 130 M346 100 L 364 124" stroke={c} strokeWidth={6} fill="none" />
        <path d="M362 92 L 420 84" stroke={c} strokeWidth={4} />
        <ellipse cx={440} cy={84} rx={40} ry={14} />
        <path d="M468 74 C 478 58, 490 54, 498 58 L 490 76 Z" />
        <circle cx={502} cy={56} r={10} />
        <path d="M498 48 L 490 28 M496 38 L 484 32 M504 48 L 514 28 M510 38 L 520 34" stroke={c} strokeWidth={4} fill="none" />
        <path d="M418 94 L 404 120 M430 96 L 424 124 M456 96 L 466 122 M466 92 L 484 116" stroke={c} strokeWidth={6} fill="none" />
      </g>
      <circle cx={502} cy={58} r={6} fill="#e8543b" />
    </svg>
  );
}

/** El gorro de Papá Noel, puesto en la esquina de la tarjeta del logo (sin tapar las letras). */
function Gorro() {
  return (
    <svg className="nv-abs" style={{ left: -40, top: -74, width: 132, height: 116, transform: "rotate(-24deg)", zIndex: 10 }} viewBox="0 0 200 176">
      <path d="M24 132 C 30 66, 84 18, 142 26 C 166 30, 184 52, 180 84 C 166 66, 150 58, 136 62 C 152 84, 160 108, 166 132 Z" fill="#c4362c" />
      <path d="M136 62 C 150 58, 166 66, 180 84 C 172 72, 158 66, 146 68 Z" fill="#9e2a22" />
      <path d="M52 124 C 70 86, 100 56, 136 46" stroke="#a52a22" strokeWidth={7} fill="none" opacity={0.45} />
      <rect x={10} y={122} width={178} height={40} rx={20} fill="#f6f2e6" />
      <rect x={10} y={146} width={178} height={16} rx={8} fill="#e4dccb" />
      <circle cx={180} cy={92} r={21} fill="#f6f2e6" />
      <circle cx={174} cy={86} r={7} fill="#fff" />
    </svg>
  );
}

export default function TotemNavidad({ noche }: { noche: boolean }) {
  const caja = useRef<HTMLDivElement>(null);
  const [escala, setEscala] = useState({ s: 0.5, x: 0, y: 0 });
  const [anioNuevo, setAnioNuevo] = useState(() => Date.now() >= ANIO_NUEVO);

  // El escenario de 1080 × 1920 entra entero en la pantalla, centrado.
  useEffect(() => {
    function medir() {
      const el = caja.current;
      if (!el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const s = Math.min(w / ANCHO, h / ALTO);
      setEscala({ s, x: (w - ANCHO * s) / 2, y: (h - ALTO * s) / 2 });
    }
    medir();
    window.addEventListener("resize", medir);
    const t = setInterval(() => setAnioNuevo(Date.now() >= ANIO_NUEVO), 10 * 60 * 1000);
    return () => {
      window.removeEventListener("resize", medir);
      clearInterval(t);
    };
  }, []);

  const dia = !noche;
  return (
    <div ref={caja} className="nv-caja" style={{ background: dia ? "#e4cdb6" : "#0b1c0e" }}>
      <style>{FUENTES_BLACK_FRIDAY}</style>
      <style>{CSS}</style>
      <div
        className={`nv-esc ${dia ? "nv-dia" : "nv-noche"}`}
        style={{ transform: `translate(${escala.x}px, ${escala.y}px) scale(${escala.s})`, background: dia ? "#e4cdb6" : "#0b1c0e" }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="nv-foto" src={dia ? FOTO_PINO_DIA : FOTO_PINO_NOCHE} alt="" />
        {/* La foto empieza 80 px más abajo: un degradé del color del fondo esconde el borde. */}
        <div
          className="nv-abs"
          style={{
            left: 0,
            top: 70,
            width: ANCHO,
            height: 140,
            background: `linear-gradient(180deg, ${dia ? "rgba(228,205,182,1)" : "rgba(11,28,14,1)"}, ${dia ? "rgba(228,205,182,0)" : "rgba(11,28,14,0)"})`,
          }}
        />
        <Guirnalda dia={dia} />
        {CHISPAS.map((c, i) => (
          <div
            key={i}
            className="nv-chispa"
            style={{ left: c.left, top: c.top, width: c.t, height: c.t, animationDuration: `${c.dur}s`, animationDelay: `-${c.delay}s` }}
          />
        ))}
        <Trineo dia={dia} />
        <div className="nv-placa">
          <b>Estaciones de pago</b>
          <span>ESCANEÁ · PAGÁ · LISTO</span>
        </div>
        <div className="nv-centro">
          <span className="nv-logo">
            {/* El logo negro con «Estaciones de bienestar», como en la maqueta: el del tótem es verde claro y sobre blanco se lava. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LOGO_NEGRO} alt="WiiGo" />
            <Gorro />
          </span>
          <br />
          <span className="nv-felices">{anioNuevo ? "Feliz" : "Felices"}</span>
          <p className="nv-fiestas">{anioNuevo ? "2027" : "fiestas"}</p>
          <p className="nv-regala">{anioNuevo ? "Empezá el año con bienestar" : "Regalá bienestar"}</p>
          <div className="nv-regalos">
            <div className="nv-regalo">
              <span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={REGALO_GARRAPINADAS} alt="" />
              </span>
              <b>Garrapiñadas</b>
            </div>
            <div className="nv-regalo">
              <span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={REGALO_CHOCOLATE} alt="" />
              </span>
              <b>Con chocolate</b>
            </div>
            <div className="nv-regalo">
              <span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={REGALO_COMBO} alt="" />
              </span>
              <b>Combo Fiestas</b>
            </div>
          </div>
        </div>
        <div className="nv-toca">
          <span>
            Tocá la pantalla
            <br />
            para empezar
          </span>
          <i>👆</i>
        </div>
      </div>
    </div>
  );
}
