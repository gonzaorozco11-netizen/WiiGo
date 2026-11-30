"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FichaProducto, ProductoPublico } from "@/lib/supabase";

// «Del mundo» en la pantalla asesora (Gonzalo, 28/11). Cada origen es un punto
// naranja y al tocar uno aparece la foto de ese lugar de día o de noche según la hora
// de allá, cómo nace el producto y lo que hay de ahí en la estación.
//
// 30/11: el planeta 3D de la tienda no daba en la Raspberry del monitor (quedaba una
// foto plana metida en un círculo, sin puntos). Ahora es un MAPA PLANO dibujado, con
// los colores del local: los trazos de los países vienen ya calculados en
// public/tienda/mundo/mapa-plano.json (proyección Natural Earth, datos libres de
// world-atlas), así la pantalla no calcula nada y se ve nítido. Al tocar un lugar el
// mapa se acerca (en modo liviano, de golpe, sin animación).

type Idioma = "es" | "en" | "pt";
type Tx = Record<Idioma, string>;
/** Dónde va la etiqueta en el mapa entero: país (código ISO numérico) y corrimiento en px desde el punto. */
type EnMapa = { pais: string; dx: number; dy: number; izq?: boolean };

export const LUGARES_MUNDO: Record<string, { n: Tx; lat: number; lon: number; tz?: string; c?: Tx; m: EnMapa }> = {
  egipto: {
    m: { pais: "818", dx: 10, dy: 40 },
    n: { es: "Egipto", en: "Egypt", pt: "Egito" }, lat: 26.8, lon: 30.8, tz: "Africa/Cairo",
    c: {
      es: "Los <b>dátiles</b> crecen en las palmeras de los oasis, al lado del desierto.",
      en: "<b>Dates</b> grow on the palm trees of the oases, right next to the desert.",
      pt: "As <b>tâmaras</b> crescem nas palmeiras dos oásis, ao lado do deserto.",
    },
  },
  argelia: {
    m: { pais: "012", dx: -44, dy: -30, izq: true },
    n: { es: "Argelia", en: "Algeria", pt: "Argélia" }, lat: 28, lon: 2.6, tz: "Africa/Algiers",
    c: {
      es: "Los <b>dátiles</b> de Argelia crecen en los oasis del Sahara, en palmeras que aguantan el calor del desierto.",
      en: "Algerian <b>dates</b> grow in the oases of the Sahara, on palm trees that stand the desert heat.",
      pt: "As <b>tâmaras</b> da Argélia crescem nos oásis do Saara, em palmeiras que aguentam o calor do deserto.",
    },
  },
  vietnam: {
    m: { pais: "704", dx: -26, dy: 44, izq: true },
    n: { es: "Vietnam", en: "Vietnam", pt: "Vietnã" }, lat: 14.1, lon: 108.3, tz: "Asia/Ho_Chi_Minh",
    c: {
      es: "Las <b>castañas de cajú</b> nacen de un fruto tropical. Vietnam es uno de los lugares que más cajú produce en el mundo.",
      en: "<b>Cashews</b> grow from a tropical fruit. Vietnam is one of the biggest cashew producers in the world.",
      pt: "A <b>castanha de caju</b> nasce de uma fruta tropical. O Vietnã é um dos lugares que mais produzem caju no mundo.",
    },
  },
  brasil: {
    m: { pais: "076", dx: 48, dy: -12 },
    n: { es: "Brasil", en: "Brazil", pt: "Brasil" }, lat: -10, lon: -52, tz: "America/Fortaleza",
    c: {
      es: "El <b>cajú</b> es del nordeste de Brasil: la castaña crece colgada debajo de un fruto rojo y amarillo.",
      en: "<b>Cashew</b> comes from northeast Brazil: the nut hangs under a red and yellow fruit.",
      pt: "O <b>caju</b> é do Nordeste do Brasil: a castanha cresce pendurada embaixo de uma fruta vermelha e amarela.",
    },
  },
  pakistan: {
    m: { pais: "586", dx: -34, dy: -42, izq: true },
    n: { es: "Pakistán · Himalaya", en: "Pakistan · Himalayas", pt: "Paquistão · Himalaia" }, lat: 30.4, lon: 69.3, tz: "Asia/Karachi",
    c: {
      es: "La <b>sal rosa</b> sale de la roca, al pie de las montañas del Himalaya. El rosado viene de los minerales que tiene.",
      en: "<b>Pink salt</b> comes from the rock at the foot of the Himalayas. The pink color comes from its minerals.",
      pt: "O <b>sal rosa</b> sai da rocha, ao pé das montanhas do Himalaia. O rosado vem dos minerais que ele tem.",
    },
  },
  bolivia: {
    m: { pais: "068", dx: -44, dy: -26, izq: true },
    n: { es: "Bolivia", en: "Bolivia", pt: "Bolívia" }, lat: -16.3, lon: -63.6, tz: "America/La_Paz",
    c: {
      es: "Del <b>altiplano boliviano</b>, a más de 3.600 metros y cerca del salar de Uyuni, viene la quinoa real.",
      en: "Royal quinoa comes from the <b>Bolivian highlands</b>, over 3,600 meters up, near the Uyuni salt flat.",
      pt: "Do <b>altiplano boliviano</b>, a mais de 3.600 metros e perto do salar de Uyuni, vem a quinoa real.",
    },
  },
  peru: { m: { pais: "604", dx: -44, dy: -56, izq: true }, n: { es: "Perú", en: "Peru", pt: "Peru" }, lat: -9.2, lon: -75 },
  chile: { m: { pais: "152", dx: -44, dy: 36, izq: true }, n: { es: "Chile", en: "Chile", pt: "Chile" }, lat: -33, lon: -71 },
  china: {
    m: { pais: "156", dx: 24, dy: -44, izq: true },
    n: { es: "China", en: "China", pt: "China" }, lat: 35.9, lon: 104.2, tz: "Asia/Shanghai",
    c: {
      es: "Las <b>semillas de zapallo</b> peladas vienen de los campos del norte de China.",
      en: "Hulled <b>pumpkin seeds</b> come from the fields of northern China.",
      pt: "As <b>sementes de abóbora</b> descascadas vêm dos campos do norte da China.",
    },
  },
  eeuu: {
    m: { pais: "840", dx: -40, dy: -44 },
    n: { es: "Estados Unidos", en: "United States", pt: "Estados Unidos" }, lat: 39, lon: -98, tz: "America/New_York",
    c: {
      es: "Los <b>arándanos rojos</b> crecen en campos que se inundan para cosecharlos: las frutas flotan y se juntan del agua.",
      en: "<b>Cranberries</b> grow in fields that are flooded at harvest: the berries float and are gathered from the water.",
      pt: "Os <b>cranberries</b> crescem em campos que são alagados na colheita: as frutas boiam e são recolhidas da água.",
    },
  },
  iran: { m: { pais: "364", dx: 30, dy: 44 }, n: { es: "Irán", en: "Iran", pt: "Irã" }, lat: 32, lon: 53 },
  turquia: { m: { pais: "792", dx: -14, dy: -58, izq: true }, n: { es: "Turquía", en: "Turkey", pt: "Turquia" }, lat: 39, lon: 35 },
  misiones: {
    m: { pais: "032", dx: 48, dy: 22 },
    n: { es: "Misiones, Argentina", en: "Misiones, Argentina", pt: "Misiones, Argentina" }, lat: -27, lon: -54.6, tz: "America/Argentina/Buenos_Aires",
    c: {
      es: "La <b>yerba</b> crece en la tierra colorada de Misiones, al lado de la selva.",
      en: "<b>Yerba mate</b> grows in the red soil of Misiones, next to the rainforest.",
      pt: "A <b>erva-mate</b> cresce na terra vermelha de Misiones, ao lado da mata.",
    },
  },
  mendoza: {
    m: { pais: "032", dx: -44, dy: 10, izq: true },
    n: { es: "Mendoza, Argentina", en: "Mendoza, Argentina", pt: "Mendoza, Argentina" }, lat: -33.5, lon: -68.8, tz: "America/Argentina/Mendoza",
    c: {
      es: "Nuestros <b>mix</b> se arman acá, en Mendoza, al pie de los Andes.",
      en: "Our <b>trail mixes</b> are made right here in Mendoza, at the foot of the Andes.",
      pt: "Nossos <b>mix</b> são feitos aqui, em Mendoza, ao pé dos Andes.",
    },
  },
  argentina: {
    m: { pais: "032", dx: -24, dy: 62, izq: true },
    n: { es: "Argentina", en: "Argentina", pt: "Argentina" }, lat: -37, lon: -62, tz: "America/Argentina/Buenos_Aires",
    c: {
      es: "Hechos y cosechados en <b>Argentina</b>, de punta a punta del país.",
      en: "Made and harvested in <b>Argentina</b>, from one end of the country to the other.",
      pt: "Feitos e colhidos na <b>Argentina</b>, de ponta a ponta do país.",
    },
  },
};

/** Las fotos de public/tienda/mundo (de día y de noche). Un lugar sin foto se ve solo con el planeta. */
const CON_FOTO = new Set(["egipto", "argelia", "vietnam", "brasil", "pakistan", "bolivia", "china", "eeuu", "misiones", "mendoza", "argentina"]);

const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const TABLA: [string, string][] = [["misiones", "misiones"], ["mendoza", "mendoza"], ["pakistan", "pakistan"], ["himalaya", "pakistan"], ["egipto", "egipto"], ["argelia", "argelia"], ["vietnam", "vietnam"], ["brasil", "brasil"], ["bolivia", "bolivia"], ["peru", "peru"], ["chile", "chile"], ["china", "china"], ["eeuu", "eeuu"], ["estados unidos", "eeuu"], ["iran", "iran"], ["turqu", "turquia"], ["argentin", "argentina"]];
/** El mismo criterio que la tienda (lugarClave en public/tienda/app.js): el origen escrito en la ficha. */
function lugarDe(origen: string | null | undefined): string | null {
  const t = plano(origen ?? "");
  if (!t) return null;
  for (const [a, b] of TABLA) if (t.includes(a)) return b;
  return null;
}

/** Productos por lugar de origen, de más a menos productos. */
export function productosDelMundo(productos: ProductoPublico[], fichas: Record<string, FichaProducto>) {
  const por: Record<string, ProductoPublico[]> = {};
  for (const p of productos) {
    const k = lugarDe(fichas[p.id_producto]?.origen);
    if (k) (por[k] ??= []).push(p);
  }
  const claves = Object.keys(por).sort((a, b) => por[b].length - por[a].length);
  return { por, claves, total: claves.reduce((a, k) => a + por[k].length, 0) };
}

function horaDe(tz: string) {
  try {
    const p = new Intl.DateTimeFormat("es-AR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
    const h = Number(p.find((x) => x.type === "hour")?.value ?? 12) % 24;
    return { h, txt: `${String(h).padStart(2, "0")}:${p.find((x) => x.type === "minute")?.value ?? "00"}` };
  } catch {
    return { h: 12, txt: "" };
  }
}

const TXT = {
  titulo: { es: "De cada rincón, a tu estación", en: "From every corner, to your station", pt: "De cada canto, para a sua estação" },
  desde: { es: "Desde", en: "From", pt: "De" },
  sub: {
    es: (n: number, l: number) => `${n} productos con su origen en ${l} lugares · tocá uno`,
    en: (n: number, l: number) => `${n} products from ${l} places · tap one`,
    pt: (n: number, l: number) => `${n} produtos de ${l} lugares · toque um`,
  },
  subLugar: {
    es: (n: number) => `${n} ${n === 1 ? "producto" : "productos"} de ahí en la estación`,
    en: (n: number) => `${n} ${n === 1 ? "product" : "products"} from there at the station`,
    pt: (n: number) => `${n} ${n === 1 ? "produto" : "produtos"} de lá na estação`,
  },
  pregunta1: { es: "¿De dónde viene", en: "Where does your", pt: "De onde vem" },
  pregunta2: { es: "lo que", en: "food", pt: "o que você" },
  pregunta3: { es: "comés", en: "come from", pt: "come" },
  bajada: {
    es: "Tocá un lugar en el mapa: te mostramos cómo nace y lo que tenemos de ahí en la estación.",
    en: "Tap a place on the map: see how it's grown and what we have from there.",
    pt: "Toque um lugar no mapa: mostramos como nasce e o que temos de lá na estação.",
  },
  productos: { es: (n: number) => `${n} ${n === 1 ? "producto" : "productos"}`, en: (n: number) => `${n} ${n === 1 ? "product" : "products"}`, pt: (n: number) => `${n} ${n === 1 ? "produto" : "produtos"}` },
  ahoraEn: { es: "Ahora en", en: "Now in", pt: "Agora em" },
  horaAlla: { es: "hora de allá", en: "local time", pt: "hora local" },
  sello: { es: "✓ Lo tenés en la estación", en: "✓ Available here at the station", pt: "✓ Você encontra aqui na estação" },
  donde: { es: "Dónde está", en: "Where is it", pt: "Onde está" },
  todos: { es: "Todos", en: "All", pt: "Todos" },
  viajando: { es: "Viajando a", en: "Flying to", pt: "Viajando para" },
};

export default function MundoAsesor({
  productos,
  fichaPorProducto,
  idioma,
  liviano,
  agotados,
  textoSinStock,
  claseTitular,
  nombreDe,
  marcaDe,
  precioDe,
  onAbrir,
}: {
  productos: ProductoPublico[];
  fichaPorProducto: Record<string, FichaProducto>;
  idioma: Idioma;
  liviano: boolean;
  agotados: Set<string>;
  textoSinStock: string;
  claseTitular: string;
  nombreDe: (p: ProductoPublico) => string;
  marcaDe: (p: ProductoPublico) => string;
  precioDe: (p: ProductoPublico) => ReactNode;
  onAbrir: (idProducto: string) => void;
}) {
  const mundo = useMemo(() => productosDelMundo(productos, fichaPorProducto), [productos, fichaPorProducto]);
  const claves = useMemo(() => mundo.claves.filter((k) => LUGARES_MUNDO[k]), [mundo]);
  const [elegido, setElegido] = useState<string | null>(null);
  const [viaje, setViaje] = useState(0);

  function elegir(k: string | null) {
    const nuevo = k && k !== elegido ? k : null;
    setElegido(nuevo);
    if (nuevo) setViaje((v) => v + 1);
  }

  const nombreLugar = (k: string) => LUGARES_MUNDO[k]?.n[idioma] ?? k;
  const lista = elegido ? [...(mundo.por[elegido] ?? [])].sort((a, b) => Number(agotados.has(a.id_producto)) - Number(agotados.has(b.id_producto))) : [];
  const L = elegido ? LUGARES_MUNDO[elegido] : null;
  const hora = L?.tz ? horaDe(L.tz) : null;
  const dia = hora ? hora.h >= 6 && hora.h < 21 : true;

  return (
    <div className="mw-cuerpo">
      <style>{CSS}</style>
      {/* ---- el planeta ---- */}
      <div className="mw-espacio">
        <div className="mw-titulo">
          <b className={claseTitular}>{elegido ? `${TXT.desde[idioma]} ${nombreLugar(elegido)}` : TXT.titulo[idioma]}</b>
          <span>{elegido ? TXT.subLugar[idioma]((mundo.por[elegido] ?? []).length) : TXT.sub[idioma](mundo.total, claves.length)}</span>
        </div>
        <MapaPlano claves={claves} cuantos={(k) => (mundo.por[k] ?? []).length} nombre={nombreLugar} elegido={elegido} onElegir={elegir} liviano={liviano} />
        <div className="mw-chips">
          <button type="button" onClick={() => elegir(null)} aria-pressed={!elegido}>
            {TXT.todos[idioma]}
          </button>
          {claves.map((k) => (
            <button key={k} type="button" onClick={() => elegir(k)} aria-pressed={elegido === k}>
              {nombreLugar(k)} · {(mundo.por[k] ?? []).length}
            </button>
          ))}
        </div>
      </div>

      {/* ---- lo de ese lugar ---- */}
      <div className="mw-lado">
        {!elegido ? (
          <div>
            <h2 className={`${claseTitular} mw-pregunta`}>
              {TXT.pregunta1[idioma]}
              <br />
              {TXT.pregunta2[idioma]} <span>{TXT.pregunta3[idioma]}</span>?
            </h2>
            <p className="mw-bajada">{TXT.bajada[idioma]}</p>
            <div className="mw-lugares">
              {claves.map((k) => (
                <button key={k} type="button" className="mw-lugar" onClick={() => elegir(k)}>
                  {CON_FOTO.has(k) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/tienda/mundo/${k}-dia.webp`} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <span className="mw-sinfoto">🌍</span>
                  )}
                  <span>
                    <b className={claseTitular}>{nombreLugar(k)}</b>
                    <small>{TXT.productos[idioma]((mundo.por[k] ?? []).length)}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div key={elegido}>
            {CON_FOTO.has(elegido) && (
              <div className="mw-postal">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/tienda/mundo/${elegido}-${dia ? "dia" : "noche"}.webp`} alt="" decoding="async" />
                <div className="mw-tono" />
                <div className="mw-ahora">
                  <div>
                    <small>{TXT.ahoraEn[idioma]}</small>
                    <b className={claseTitular}>{nombreLugar(elegido)}</b>
                  </div>
                  {hora && (
                    <div className="mw-hora">
                      <b className={claseTitular}>
                        {dia ? "☀️" : "🌙"} {hora.txt}
                      </b>
                      <small>{TXT.horaAlla[idioma]}</small>
                    </div>
                  )}
                </div>
                {!liviano && (
                  <div className="mw-viaje" key={viaje} aria-hidden>
                    <span>
                      <i>✈</i> {TXT.viajando[idioma]} {nombreLugar(elegido)}…
                    </span>
                  </div>
                )}
              </div>
            )}
            {L?.c && <p className="mw-cuento" dangerouslySetInnerHTML={{ __html: L.c[idioma] }} />}
            <span className="mw-sello">{TXT.sello[idioma]}</span>
            <div className="mw-prods">
              {lista.map((p) => {
                const sin = agotados.has(p.id_producto);
                return (
                  <div key={p.id_producto} role="button" tabIndex={0} className="mw-prod" onClick={() => onAbrir(p.id_producto)} style={sin ? { opacity: 0.6 } : undefined}>
                    <span className="mw-foto">
                      {p.imagen ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.imagen} alt="" loading="lazy" decoding="async" />
                      ) : (
                        "🌿"
                      )}
                    </span>
                    <span className="mw-prod-txt">
                      <b>{nombreDe(p)}</b>
                      <small>{sin ? textoSinStock : marcaDe(p)}</small>
                      <span className="mw-precio">{precioDe(p)}</span>
                    </span>
                    <span className="mw-donde">📍 {TXT.donde[idioma]}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- el mapa plano ---------------- */

type Mapa = { contorno: string; paises: { id: string; d: string }[] };
let promesaMapa: Promise<Mapa> | null = null;
/** Los trazos de los países, ya calculados (se bajan una sola vez por visita). */
function cargarMapa(): Promise<Mapa> {
  promesaMapa ??= fetch("/tienda/mundo/mapa-plano.json")
    .then((r) => {
      if (!r.ok) throw new Error("sin mapa");
      return r.json() as Promise<Mapa>;
    })
    .catch((e) => {
      promesaMapa = null;
      throw e;
    });
  return promesaMapa;
}

/** La misma proyección con la que se calcularon los trazos (Natural Earth, escala 180). */
function proyectar(lon: number, lat: number): [number, number] {
  const l = (lon * Math.PI) / 180;
  const p = (lat * Math.PI) / 180;
  const p2 = p * p;
  const p4 = p2 * p2;
  const x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
  const y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
  return [x * 180, -y * 180];
}

type Vista = { x: number; y: number; w: number; h: number };
/** El mapa entero, recortado a donde están los lugares (de Estados Unidos a China). */
const MUNDO: Vista = { x: -345, y: -205, w: 700, h: 385 };
function vistaDe(k: string): Vista {
  const L = LUGARES_MUNDO[k];
  const [x, y] = proyectar(L.lon, L.lat);
  return { x: x - 115, y: y - 85, w: 230, h: 170 };
}
/** La vista estirada para llenar el recuadro sin deformar el mapa. */
function ajustar(v: Vista, W: number, H: number): Vista {
  if (!W || !H) return v;
  const a = W / H;
  if (v.w / v.h > a) {
    const h = v.w / a;
    return { x: v.x, y: v.y - (h - v.h) / 2, w: v.w, h };
  }
  const w = v.h * a;
  return { x: v.x - (w - v.w) / 2, y: v.y, w, h: v.h };
}

let reja = "";
for (let i = -150; i <= 150; i += 30) reja += `M${i * 3.06} -260V260`;
for (let j = -60; j <= 60; j += 30) reja += `M-520 ${-j * 3.16}H520`;

function MapaPlano({
  claves,
  cuantos,
  nombre,
  elegido,
  onElegir,
  liviano,
}: {
  claves: string[];
  cuantos: (k: string) => number;
  nombre: (k: string) => string;
  elegido: string | null;
  onElegir: (k: string) => void;
  liviano: boolean;
}) {
  const cont = useRef<HTMLDivElement>(null);
  const paisesRef = useRef<SVGGElement>(null);
  const [mapa, setMapa] = useState<Mapa | null>(null);
  const [tam, setTam] = useState({ w: 0, h: 0 });
  const [vista, setVista] = useState<Vista>(MUNDO);
  const vistaRef = useRef<Vista>(MUNDO);

  useEffect(() => {
    let vivo = true;
    cargarMapa()
      .then((m) => vivo && setMapa(m))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    const el = cont.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTam({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Al elegir un lugar el mapa se acerca; en la Raspberry (liviano), de golpe.
  useEffect(() => {
    const dest = elegido && LUGARES_MUNDO[elegido] ? vistaDe(elegido) : MUNDO;
    const dur = liviano || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700;
    const ini = vistaRef.current;
    const t0 = performance.now();
    let raf = 0;
    const paso = (t: number) => {
      const p = dur ? Math.min(1, (t - t0) / dur) : 1;
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const v = { x: ini.x + (dest.x - ini.x) * e, y: ini.y + (dest.y - ini.y) * e, w: ini.w + (dest.w - ini.w) * e, h: ini.h + (dest.h - ini.h) * e };
      vistaRef.current = v;
      setVista(v);
      if (p < 1) raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
  }, [elegido, liviano]);

  // Los países con productos van más claros; el elegido, en naranja.
  const conProductos = useMemo(() => new Set(claves.map((k) => LUGARES_MUNDO[k].m.pais)), [claves]);
  const trazos = useMemo(
    () => (mapa ? mapa.paises.map((p) => `<path class="mw-p${conProductos.has(p.id) ? " mw-con" : ""}" data-id="${p.id}" d="${p.d}"/>`).join("") : ""),
    [mapa, conProductos]
  );
  const paisElegido = elegido ? LUGARES_MUNDO[elegido]?.m.pais : null;
  useEffect(() => {
    const g = paisesRef.current;
    if (!g) return;
    g.querySelectorAll(".mw-sel").forEach((p) => p.classList.remove("mw-sel"));
    if (paisElegido) g.querySelectorAll(`[data-id="${paisElegido}"]`).forEach((p) => p.classList.add("mw-sel"));
  }, [paisElegido, trazos]);

  const v = ajustar(vista, tam.w, tam.h);
  // De lejos la etiqueta va afuera, con una rayita; de cerca, pegada al punto.
  const lejos = Math.max(0, 1 - (MUNDO.w / vista.w - 1) / 2);
  const marcas = tam.w
    ? claves.map((k) => {
        const L = LUGARES_MUNDO[k];
        const [px, py] = proyectar(L.lon, L.lat);
        const x = ((px - v.x) / v.w) * tam.w;
        const y = ((py - v.y) / v.h) * tam.h;
        const ex = x + L.m.dx * lejos + (L.m.izq ? -12 : 12) * (1 - lejos);
        const ey = y + L.m.dy * lejos;
        const visible = x > -20 && x < tam.w + 20 && y > -20 && y < tam.h + 20;
        return { k, x, y, ex, ey, visible, izq: Boolean(L.m.izq) };
      })
    : [];

  return (
    <div className="mw-mapa" ref={cont}>
      {mapa && (
        <svg viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
          <defs>
            <clipPath id="mw-contorno">
              <path d={mapa.contorno} />
            </clipPath>
          </defs>
          <g clipPath="url(#mw-contorno)">
            <path className="mw-reja" d={reja} />
            <g ref={paisesRef} dangerouslySetInnerHTML={{ __html: trazos }} />
          </g>
        </svg>
      )}
      <svg className="mw-rayas" aria-hidden>
        {marcas.map((m) =>
          m.visible && lejos > 0.2 ? <line key={m.k} x1={m.x} y1={m.y} x2={m.ex} y2={m.ey} /> : null
        )}
      </svg>
      {marcas.map((m) =>
        m.visible ? (
          <span key={`p-${m.k}`} className="mw-punto" style={{ left: m.x, top: m.y }} aria-hidden />
        ) : null
      )}
      {marcas.map((m) =>
        m.visible ? (
          <button
            key={`e-${m.k}`}
            type="button"
            className={`mw-etq${m.izq ? " mw-izq" : ""}`}
            style={{ left: m.ex, top: m.ey }}
            aria-pressed={elegido === m.k}
            onClick={() => onElegir(m.k)}
          >
            {nombre(m.k).split(/,| · /)[0]}
            <small>{cuantos(m.k)}</small>
          </button>
        ) : null
      )}
    </div>
  );
}

const CSS = `
.mw-cuerpo{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:20px;padding:14px 22px 18px}
.mw-espacio{position:relative;min-height:0;border-radius:28px;overflow:hidden;background:#22301f}
.mw-titulo{position:absolute;left:24px;top:18px;right:24px;color:#f5efe3;pointer-events:none;z-index:2}
.mw-titulo b{display:block;font-weight:800;font-size:28px;line-height:1.02;letter-spacing:-.02em}
.mw-titulo span{display:block;margin-top:5px;font-size:14px;color:#c9d1bd;font-weight:600}
.mw-mapa{position:absolute;left:0;right:0;top:84px;bottom:66px}
.mw-mapa svg{position:absolute;inset:0;width:100%;height:100%}
.mw-mapa .mw-p{fill:#3c4c36;stroke:#22301f;stroke-width:.35}
.mw-mapa .mw-p.mw-con{fill:#7f9670}
.mw-mapa .mw-p.mw-sel{fill:#e8743b}
.mw-reja{fill:none;stroke:rgba(245,239,227,.07);stroke-width:.5}
.mw-rayas{pointer-events:none;overflow:visible}
.mw-rayas line{stroke:rgba(245,239,227,.55);stroke-width:1.2}
.mw-punto{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#e8743b;box-shadow:0 0 0 4px rgba(232,116,59,.28),inset 0 0 0 1.5px #22301f;pointer-events:none}
.mw-etq{position:absolute;white-space:nowrap;border:0;border-radius:999px;padding:6px 12px;background:#f5efe3;color:#22301f;font-size:14px;font-weight:800;transform:translate(0,-50%)}
.mw-etq.mw-izq{transform:translate(-100%,-50%)}
.mw-etq small{font-size:12px;font-weight:700;color:#7a8270;margin-left:5px}
.mw-etq[aria-pressed="true"]{background:#e8743b;color:#2a1406}
.mw-etq[aria-pressed="true"] small{color:#5a2a10}
.mw-chips{position:absolute;left:0;right:0;bottom:0;height:66px;display:flex;gap:8px;align-items:center;padding:0 16px;overflow-x:auto;z-index:2;scrollbar-width:none}
.mw-chips::-webkit-scrollbar{display:none}
.mw-chips button{flex:none;border:1px solid rgba(245,239,227,.22);background:rgba(245,239,227,.08);color:#f5efe3;border-radius:999px;padding:10px 15px;font-size:14px;font-weight:700}
.mw-chips button[aria-pressed="true"]{background:#e8743b;border-color:#e8743b;color:#2a1406}
.mw-lado{min-width:0;min-height:0;overflow-y:auto;padding-right:4px}
.mw-pregunta{font-weight:800;font-size:38px;line-height:.98;letter-spacing:-.03em;margin:4px 0 8px;color:#1f261c}
.mw-pregunta span{color:#e8743b}
.mw-bajada{margin:0 0 16px;color:#4d5545;font-size:17px;line-height:1.35;max-width:40ch}
.mw-lugares{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.mw-lugar{border:1px solid #e8dfcd;background:#fffaf2;border-radius:18px;padding:10px 12px;display:flex;align-items:center;gap:10px;text-align:left;color:#1f261c}
.mw-lugar img{width:48px;height:48px;border-radius:12px;object-fit:cover;flex:none}
.mw-sinfoto{width:48px;height:48px;border-radius:12px;background:#22301f;display:grid;place-items:center;font-size:20px;flex:none}
.mw-lugar b{display:block;font-weight:800;font-size:16px;line-height:1.1}
.mw-lugar small{display:block;font-size:12.5px;color:#857f6f;font-weight:600;margin-top:2px}
.mw-postal{position:relative;height:200px;border-radius:24px;overflow:hidden;background:#0b1420}
.mw-postal img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.mw-tono{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 40%,rgba(0,0,0,.65))}
.mw-ahora{position:absolute;left:18px;right:18px;bottom:14px;display:flex;justify-content:space-between;align-items:flex-end;color:#fff}
.mw-ahora small{display:block;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.85}
.mw-ahora b{font-weight:800;font-size:28px;line-height:1}
.mw-hora{text-align:right}
.mw-hora b{font-size:26px}
.mw-viaje{position:absolute;inset:0;display:grid;place-items:center;background:rgba(5,8,13,.55);color:#fff;font-size:18px;font-weight:800;animation:mwIrse .9s ease forwards .5s}
.mw-viaje i{display:inline-block;font-style:normal;animation:mwVolar .9s ease-in-out}
@keyframes mwVolar{from{transform:translateX(-120px)}to{transform:translateX(0)}}
@keyframes mwIrse{to{opacity:0;visibility:hidden}}
.mw-cuento{margin:12px 2px 4px;font-size:16px;line-height:1.4;color:#3a4134}
.mw-sello{display:inline-block;margin:4px 0 12px;font-size:12.5px;font-weight:800;color:#4f6a3b;background:#e6edda;border-radius:999px;padding:4px 10px}
.mw-prods{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding-bottom:6px}
.mw-prod{display:flex;gap:10px;align-items:center;background:#fff;border:1px solid #eee5d3;border-radius:18px;padding:8px 10px 8px 8px;text-align:left;color:#1f261c;min-width:0}
.mw-foto{width:62px;height:62px;border-radius:12px;background:#f3ede1;flex:none;display:grid;place-items:center;overflow:hidden;font-size:22px}
.mw-foto img{width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply}
.mw-prod-txt{min-width:0;flex:1}
.mw-prod-txt b{display:block;font-size:14px;line-height:1.15;font-weight:800;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.mw-prod-txt small{display:block;font-size:12px;color:#857f6f;font-weight:600;margin-top:2px}
.mw-precio{display:block;margin-top:3px}
.mw-donde{flex:none;border-radius:999px;background:#22301f;color:#f5efe3;font-size:12px;font-weight:800;padding:7px 10px;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.mw-viaje{display:none}}
`;
