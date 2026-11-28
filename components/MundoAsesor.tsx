"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FichaProducto, ProductoPublico } from "@/lib/supabase";

// «Del mundo» en la pantalla asesora (Gonzalo, 28/11: «que el mundo se vea en la
// pantalla asesora, igual que en la tienda online»). El mismo planeta de la tienda
// (public/tienda/app.js, three.js r128): se gira con el dedo, cada origen es un punto
// naranja y al tocar uno aparece la foto de ese lugar de día o de noche según la hora
// de allá, cómo nace el producto y lo que hay de ahí en la estación.
//
// En la Raspberry del monitor (modo liviano, lib/placaLiviana.ts) el planeta va más
// simple: textura chica, sin estrellas, a medio cuadro. Si igual anda a tirones (menos
// de 12 cuadros por segundo), queda la Tierra quieta y se elige el lugar de la lista.

type Idioma = "es" | "en" | "pt";
type Tx = Record<Idioma, string>;

export const LUGARES_MUNDO: Record<string, { n: Tx; lat: number; lon: number; tz?: string; c?: Tx }> = {
  egipto: {
    n: { es: "Egipto", en: "Egypt", pt: "Egito" }, lat: 26.8, lon: 30.8, tz: "Africa/Cairo",
    c: {
      es: "Los <b>dátiles</b> crecen en las palmeras de los oasis, al lado del desierto.",
      en: "<b>Dates</b> grow on the palm trees of the oases, right next to the desert.",
      pt: "As <b>tâmaras</b> crescem nas palmeiras dos oásis, ao lado do deserto.",
    },
  },
  argelia: {
    n: { es: "Argelia", en: "Algeria", pt: "Argélia" }, lat: 28, lon: 2.6, tz: "Africa/Algiers",
    c: {
      es: "Los <b>dátiles</b> de Argelia crecen en los oasis del Sahara, en palmeras que aguantan el calor del desierto.",
      en: "Algerian <b>dates</b> grow in the oases of the Sahara, on palm trees that stand the desert heat.",
      pt: "As <b>tâmaras</b> da Argélia crescem nos oásis do Saara, em palmeiras que aguentam o calor do deserto.",
    },
  },
  vietnam: {
    n: { es: "Vietnam", en: "Vietnam", pt: "Vietnã" }, lat: 14.1, lon: 108.3, tz: "Asia/Ho_Chi_Minh",
    c: {
      es: "Las <b>castañas de cajú</b> nacen de un fruto tropical. Vietnam es uno de los lugares que más cajú produce en el mundo.",
      en: "<b>Cashews</b> grow from a tropical fruit. Vietnam is one of the biggest cashew producers in the world.",
      pt: "A <b>castanha de caju</b> nasce de uma fruta tropical. O Vietnã é um dos lugares que mais produzem caju no mundo.",
    },
  },
  brasil: {
    n: { es: "Brasil", en: "Brazil", pt: "Brasil" }, lat: -10, lon: -52, tz: "America/Fortaleza",
    c: {
      es: "El <b>cajú</b> es del nordeste de Brasil: la castaña crece colgada debajo de un fruto rojo y amarillo.",
      en: "<b>Cashew</b> comes from northeast Brazil: the nut hangs under a red and yellow fruit.",
      pt: "O <b>caju</b> é do Nordeste do Brasil: a castanha cresce pendurada embaixo de uma fruta vermelha e amarela.",
    },
  },
  pakistan: {
    n: { es: "Pakistán · Himalaya", en: "Pakistan · Himalayas", pt: "Paquistão · Himalaia" }, lat: 30.4, lon: 69.3, tz: "Asia/Karachi",
    c: {
      es: "La <b>sal rosa</b> sale de la roca, al pie de las montañas del Himalaya. El rosado viene de los minerales que tiene.",
      en: "<b>Pink salt</b> comes from the rock at the foot of the Himalayas. The pink color comes from its minerals.",
      pt: "O <b>sal rosa</b> sai da rocha, ao pé das montanhas do Himalaia. O rosado vem dos minerais que ele tem.",
    },
  },
  bolivia: {
    n: { es: "Bolivia", en: "Bolivia", pt: "Bolívia" }, lat: -16.3, lon: -63.6, tz: "America/La_Paz",
    c: {
      es: "Del <b>altiplano boliviano</b>, a más de 3.600 metros y cerca del salar de Uyuni, viene la quinoa real.",
      en: "Royal quinoa comes from the <b>Bolivian highlands</b>, over 3,600 meters up, near the Uyuni salt flat.",
      pt: "Do <b>altiplano boliviano</b>, a mais de 3.600 metros e perto do salar de Uyuni, vem a quinoa real.",
    },
  },
  peru: { n: { es: "Perú", en: "Peru", pt: "Peru" }, lat: -9.2, lon: -75 },
  chile: { n: { es: "Chile", en: "Chile", pt: "Chile" }, lat: -33, lon: -71 },
  china: {
    n: { es: "China", en: "China", pt: "China" }, lat: 35.9, lon: 104.2, tz: "Asia/Shanghai",
    c: {
      es: "Las <b>semillas de zapallo</b> peladas vienen de los campos del norte de China.",
      en: "Hulled <b>pumpkin seeds</b> come from the fields of northern China.",
      pt: "As <b>sementes de abóbora</b> descascadas vêm dos campos do norte da China.",
    },
  },
  eeuu: {
    n: { es: "Estados Unidos", en: "United States", pt: "Estados Unidos" }, lat: 39, lon: -98, tz: "America/New_York",
    c: {
      es: "Los <b>arándanos rojos</b> crecen en campos que se inundan para cosecharlos: las frutas flotan y se juntan del agua.",
      en: "<b>Cranberries</b> grow in fields that are flooded at harvest: the berries float and are gathered from the water.",
      pt: "Os <b>cranberries</b> crescem em campos que são alagados na colheita: as frutas boiam e são recolhidas da água.",
    },
  },
  iran: { n: { es: "Irán", en: "Iran", pt: "Irã" }, lat: 32, lon: 53 },
  turquia: { n: { es: "Turquía", en: "Turkey", pt: "Turquia" }, lat: 39, lon: 35 },
  misiones: {
    n: { es: "Misiones, Argentina", en: "Misiones, Argentina", pt: "Misiones, Argentina" }, lat: -27, lon: -54.6, tz: "America/Argentina/Buenos_Aires",
    c: {
      es: "La <b>yerba</b> crece en la tierra colorada de Misiones, al lado de la selva.",
      en: "<b>Yerba mate</b> grows in the red soil of Misiones, next to the rainforest.",
      pt: "A <b>erva-mate</b> cresce na terra vermelha de Misiones, ao lado da mata.",
    },
  },
  mendoza: {
    n: { es: "Mendoza, Argentina", en: "Mendoza, Argentina", pt: "Mendoza, Argentina" }, lat: -33.5, lon: -68.8, tz: "America/Argentina/Mendoza",
    c: {
      es: "Nuestros <b>mix</b> se arman acá, en Mendoza, al pie de los Andes.",
      en: "Our <b>trail mixes</b> are made right here in Mendoza, at the foot of the Andes.",
      pt: "Nossos <b>mix</b> são feitos aqui, em Mendoza, ao pé dos Andes.",
    },
  },
  argentina: {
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
    es: (n: number, l: number) => `${n} productos con su origen en ${l} lugares · girá el planeta y tocá uno`,
    en: (n: number, l: number) => `${n} products from ${l} places · spin the planet and tap one`,
    pt: (n: number, l: number) => `${n} produtos de ${l} lugares · gire o planeta e toque um`,
  },
  subLugar: {
    es: (n: number) => `${n} ${n === 1 ? "producto" : "productos"} · tocá otro lugar en el planeta`,
    en: (n: number) => `${n} ${n === 1 ? "product" : "products"} · tap another place on the planet`,
    pt: (n: number) => `${n} ${n === 1 ? "produto" : "produtos"} · toque outro lugar no planeta`,
  },
  pregunta1: { es: "¿De dónde viene", en: "Where does your", pt: "De onde vem" },
  pregunta2: { es: "lo que", en: "food", pt: "o que você" },
  pregunta3: { es: "comés", en: "come from", pt: "come" },
  bajada: {
    es: "Girá el planeta con el dedo y tocá un lugar: te mostramos cómo nace y lo que tenemos de ahí en la estación.",
    en: "Spin the planet with your finger and tap a place: see how it's grown and what we have from there.",
    pt: "Gire o planeta com o dedo e toque um lugar: mostramos como nasce e o que temos de lá na estação.",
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
        <Planeta claves={claves} cuantos={(k) => (mundo.por[k] ?? []).length} nombre={nombreLugar} elegido={elegido} onElegir={elegir} liviano={liviano} idioma={idioma} />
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

/* ---------------- el planeta (el mismo de la tienda) ---------------- */

// three.js se carga de cdnjs como en la tienda (una sola vez): no está entre las dependencias.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Three = any;
let promesaThree: Promise<Three> | null = null;
function cargarThree(): Promise<Three> {
  const w = window as unknown as { THREE?: Three };
  if (w.THREE) return Promise.resolve(w.THREE);
  promesaThree ??= new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
    s.onload = () => (w.THREE ? ok(w.THREE) : mal(new Error("sin three")));
    s.onerror = () => {
      promesaThree = null;
      mal(new Error("sin three"));
    };
    document.head.appendChild(s);
  });
  return promesaThree;
}
function hayWebGL() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl") || c.getContext("experimental-webgl"));
  } catch {
    return false;
  }
}

function Planeta({
  claves,
  cuantos,
  nombre,
  elegido,
  onElegir,
  liviano,
  idioma,
}: {
  claves: string[];
  cuantos: (k: string) => number;
  nombre: (k: string) => string;
  elegido: string | null;
  onElegir: (k: string) => void;
  liviano: boolean;
  idioma: Idioma;
}) {
  const cont = useRef<HTMLDivElement>(null);
  const [quieto, setQuieto] = useState(false);
  const cuantosRef = useRef(cuantos);
  const nombreRef = useRef(nombre);
  const etiqueta = (k: string) => `<i></i>${nombreRef.current(k)} · ${cuantosRef.current(k)}`;
  // Lo que el cuadro a cuadro necesita leer siempre al día, sin volver a crear el planeta.
  const vivo = useRef<{ elegido: string | null; onElegir: (k: string) => void; marcar: (k: string | null) => void; pines: { k: string; boton: HTMLButtonElement }[] }>({
    elegido,
    onElegir,
    marcar: () => {},
    pines: [],
  });
  useEffect(() => {
    vivo.current.elegido = elegido;
    vivo.current.onElegir = onElegir;
    vivo.current.marcar(elegido);
  }, [elegido, onElegir]);

  useEffect(() => {
    const el = cont.current;
    if (!el) return;
    if (!hayWebGL()) {
      queueMicrotask(() => setQuieto(true));
      return;
    }
    let cancelado = false;
    let raf = 0;
    let limpiar = () => {};
    cargarThree()
      .then((THREE) => {
        if (cancelado) return;
        const renderer = new THREE.WebGLRenderer({ antialias: !liviano, alpha: true, powerPreference: liviano ? "low-power" : "default" });
        renderer.setPixelRatio(liviano ? 1 : Math.min(2, window.devicePixelRatio || 1));
        const escena = new THREE.Scene();
        const camara = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
        camara.position.set(0, 0, 4.2);
        const carga = new THREE.TextureLoader();
        const grupo = new THREE.Group();
        escena.add(grupo);
        const seg = liviano ? 40 : 64;
        const material = liviano
          ? new THREE.MeshPhongMaterial({ map: carga.load("/tienda/img/tierra-liviana.jpg"), specular: new THREE.Color(0x1d2a3a), shininess: 12 })
          : new THREE.MeshPhongMaterial({ map: carga.load("/tienda/img/tierra.jpg"), bumpMap: carga.load("/tienda/img/tierra-relieve.jpg"), bumpScale: 0.035, specular: new THREE.Color(0x1d2a3a), shininess: 16 });
        grupo.add(new THREE.Mesh(new THREE.SphereGeometry(1, seg, seg), material));
        const atm = new THREE.Mesh(
          new THREE.SphereGeometry(1.14, seg, seg),
          new THREE.ShaderMaterial({
            vertexShader: "varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
            fragmentShader: "varying vec3 vN; void main(){ float i = pow(0.66 - dot(vN, vec3(0.0, 0.0, 1.0)), 3.0); gl_FragColor = vec4(0.45, 0.7, 1.0, 1.0) * i; }",
            blending: THREE.AdditiveBlending,
            side: THREE.BackSide,
            transparent: true,
          })
        );
        escena.add(atm);
        escena.add(new THREE.AmbientLight(0xffffff, 0.38));
        const sol = new THREE.DirectionalLight(0xffffff, 1.1);
        sol.position.set(-3, 1.6, 3.2);
        escena.add(sol);
        if (!liviano) {
          const est = new THREE.BufferGeometry();
          const pos = new Float32Array(900 * 3);
          for (let i = 0; i < 900; i++) {
            const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(18 + Math.random() * 20);
            pos[i * 3] = v.x;
            pos[i * 3 + 1] = v.y;
            pos[i * 3 + 2] = v.z;
          }
          est.setAttribute("position", new THREE.BufferAttribute(pos, 3));
          escena.add(new THREE.Points(est, new THREE.PointsMaterial({ color: 0xffffff, size: 0.05, transparent: true, opacity: 0.75 })));
        }
        const aVector = (lat: number, lon: number, r: number) => {
          const phi = ((90 - lat) * Math.PI) / 180;
          const th = ((lon + 180) * Math.PI) / 180;
          return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
        };
        const etiquetas = document.createElement("div");
        etiquetas.className = "mw-etiquetas";
        const pines = claves.map((k) => {
          const L = LUGARES_MUNDO[k];
          const p = aVector(L.lat, L.lon, 1.005);
          const punto = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), new THREE.MeshBasicMaterial({ color: 0xe8743b }));
          punto.position.copy(p);
          grupo.add(punto);
          const aro = new THREE.Mesh(new THREE.RingGeometry(0.022, 0.03, 32), new THREE.MeshBasicMaterial({ color: 0xe8743b, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
          aro.position.copy(p);
          aro.lookAt(p.clone().multiplyScalar(2));
          grupo.add(aro);
          const boton = document.createElement("button");
          boton.type = "button";
          boton.className = "mw-pin";
          boton.onclick = () => vivo.current.onElegir(k);
          boton.innerHTML = etiqueta(k);
          etiquetas.appendChild(boton);
          return { k, pos: p, aro, boton, ancho: 0 };
        });
        vivo.current.pines = pines;
        grupo.rotation.set(0.35, -1.0, 0);
        el.appendChild(renderer.domElement);
        el.appendChild(etiquetas);

        let objetivo: { x: number; y: number } | null = null;
        let arrastre: { x: number; y: number; rx: number; ry: number } | null = null;
        let tocado = 0;
        const marcar = (k: string | null) => {
          pines.forEach((p) => p.boton.setAttribute("aria-pressed", String(p.k === k)));
          if (!k) {
            objetivo = null;
            return;
          }
          const L = LUGARES_MUNDO[k];
          const v = aVector(L.lat, L.lon, 1);
          objetivo = { y: -Math.atan2(v.x, v.z), x: (L.lat * Math.PI) / 180 };
        };
        vivo.current.marcar = marcar;
        marcar(vivo.current.elegido);

        const ajustar = () => {
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (!w || !h) return;
          renderer.setSize(w, h, false);
          camara.aspect = w / h;
          camara.updateProjectionMatrix();
          pines.forEach((p) => (p.ancho = 0));
        };
        ajustar();
        const ro = new ResizeObserver(ajustar);
        ro.observe(el);

        el.onpointerdown = (e) => {
          if ((e.target as HTMLElement).closest(".mw-pin")) return;
          arrastre = { x: e.clientX, y: e.clientY, ry: grupo.rotation.y, rx: grupo.rotation.x };
          objetivo = null;
        };
        el.onpointermove = (e) => {
          if (!arrastre) return;
          grupo.rotation.y = arrastre.ry + (e.clientX - arrastre.x) * 0.006;
          grupo.rotation.x = Math.max(-1.1, Math.min(1.1, arrastre.rx + (e.clientY - arrastre.y) * 0.004));
        };
        el.onpointerup = el.onpointercancel = el.onpointerleave = () => {
          arrastre = null;
          tocado = performance.now();
        };

        const menosMov = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const cam = new THREE.Vector3();
        const w2 = new THREE.Vector3();
        // En la Raspberry: medio cuadro (unos 30 por segundo) y, si en los primeros
        // segundos anda a menos de 12, la Tierra queda quieta (ver arriba).
        // Se mide el tiempo entre cuadros dibujados; los saltos de más de medio segundo no
        // cuentan (la ventana tapada o la pantalla en reposo frenan el navegador: no es la placa).
        let impar = false;
        let anterior = 0;
        let pasos: number[] | null = liviano ? [] : null;
        const cuadro = (t: number) => {
          raf = requestAnimationFrame(cuadro);
          if (liviano) {
            impar = !impar;
            if (impar) return;
            if (pasos) {
              if (anterior && t - anterior < 500) pasos.push(t - anterior);
              anterior = t;
              if (pasos.length >= 45) {
                const orden = [...pasos].sort((a, b) => a - b);
                const mediana = orden[Math.floor(orden.length / 2)];
                pasos = null;
                if (mediana > 1000 / 12) {
                  cancelAnimationFrame(raf);
                  limpiar();
                  setQuieto(true);
                  return;
                }
              }
            }
          }
          if (objetivo) {
            let dy = objetivo.y - grupo.rotation.y;
            dy = Math.atan2(Math.sin(dy), Math.cos(dy));
            grupo.rotation.y += dy * (liviano ? 0.12 : 0.07);
            grupo.rotation.x += (objetivo.x - grupo.rotation.x) * (liviano ? 0.12 : 0.07);
          } else if (!arrastre && !menosMov && t - tocado > 1500) grupo.rotation.y += liviano ? 0.0032 : 0.0016;
          atm.rotation.copy(grupo.rotation);
          const s = 1 + 0.35 * Math.sin(t / 400);
          grupo.updateMatrixWorld();
          cam.copy(camara.position).normalize();
          const w = el.clientWidth;
          const h = el.clientHeight;
          const puestos: { x: number; y: number; w: number; h: number }[] = [];
          const elegidoAhora = vivo.current.elegido;
          pines
            .slice()
            .sort((a, b) => Number(b.k === elegidoAhora) - Number(a.k === elegidoAhora) || cuantosRef.current(b.k) - cuantosRef.current(a.k))
            .forEach((p) => {
              p.aro.scale.set(s, s, s);
              w2.copy(p.pos).applyMatrix4(grupo.matrixWorld);
              const frente = w2.clone().normalize().dot(cam) > 0.18;
              const pr = w2.clone().project(camara);
              const x = (pr.x * 0.5 + 0.5) * w;
              const y = (-pr.y * 0.5 + 0.5) * h;
              if (!p.ancho) p.ancho = p.boton.offsetWidth;
              const izq = x > w * 0.62;
              const caja = { x: izq ? x - p.ancho + 11 : x - 11, y: y - 15, w: p.ancho, h: 30 };
              const choca = frente && puestos.some((o) => caja.x < o.x + o.w && caja.x + caja.w > o.x && caja.y < o.y + o.h && caja.y + caja.h > o.y);
              if (frente && !choca) puestos.push(caja);
              p.boton.classList.toggle("mw-punto", choca);
              p.boton.classList.toggle("mw-izq", izq);
              p.boton.style.transform = choca ? `translate(${x - 11}px,${y - 11}px)` : `translate(${caja.x}px,${caja.y}px)`;
              p.boton.style.opacity = frente ? "1" : "0";
              p.boton.style.pointerEvents = frente ? "auto" : "none";
            });
          renderer.render(escena, camara);
        };
        raf = requestAnimationFrame(cuadro);

        limpiar = () => {
          ro.disconnect();
          el.onpointerdown = el.onpointermove = el.onpointerup = el.onpointercancel = el.onpointerleave = null;
          renderer.dispose();
          renderer.forceContextLoss?.();
          renderer.domElement.remove();
          etiquetas.remove();
          vivo.current.pines = [];
        };
      })
      .catch(() => {
        if (!cancelado) setQuieto(true);
      });
    return () => {
      cancelado = true;
      cancelAnimationFrame(raf);
      limpiar();
    };
    // El planeta se arma una vez por visita: los lugares y el modo no cambian mientras se mira.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liviano]);

  // Los nombres del pin, al día con el idioma.
  useEffect(() => {
    cuantosRef.current = cuantos;
    nombreRef.current = nombre;
    vivo.current.pines.forEach((p) => {
      p.boton.innerHTML = etiqueta(p.k);
      (p as { ancho?: number }).ancho = 0;
    });
  }, [idioma, cuantos, nombre]);

  return (
    <div className="mw-globo" ref={cont}>
      {quieto && <div className="mw-quieta" aria-hidden />}
    </div>
  );
}

const CSS = `
.mw-cuerpo{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:20px;padding:14px 22px 18px}
.mw-espacio{position:relative;min-height:0;border-radius:28px;overflow:hidden;background:radial-gradient(ellipse at 50% 42%,#0d1a2b 0%,#05080d 72%)}
.mw-titulo{position:absolute;left:24px;top:18px;right:24px;color:#e8eef5;pointer-events:none;z-index:2}
.mw-titulo b{display:block;font-weight:800;font-size:28px;line-height:1.02;letter-spacing:-.02em}
.mw-titulo span{display:block;margin-top:5px;font-size:14px;color:#b9c6d6;font-weight:600}
.mw-globo{position:absolute;left:0;right:0;top:78px;bottom:66px;cursor:grab;touch-action:none}
.mw-globo canvas{position:absolute;inset:0;width:100%!important;height:100%!important}
.mw-etiquetas{position:absolute;inset:0;pointer-events:none;z-index:1}
.mw-pin{position:absolute;left:0;top:0;pointer-events:auto;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:6px 12px 6px 8px;display:inline-flex;align-items:center;gap:7px;background:rgba(8,14,22,.8);color:#fff;font-size:14px;font-weight:800;white-space:nowrap;transition:opacity .25s}
.mw-pin i{width:10px;height:10px;border-radius:50%;background:#e8743b;box-shadow:0 0 0 4px rgba(232,116,59,.3)}
.mw-pin[aria-pressed="true"]{background:#e8743b;color:#2a1406}
.mw-pin[aria-pressed="true"] i{background:#fff}
.mw-pin.mw-izq{flex-direction:row-reverse;padding:6px 8px 6px 12px}
.mw-pin.mw-punto{font-size:0;gap:0;padding:6px;background:transparent;border-color:transparent}
.mw-quieta{position:absolute;left:50%;top:50%;height:86%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;
  background:radial-gradient(circle at 35% 35%,rgba(255,255,255,0) 45%,rgba(0,0,0,.7) 100%),url(/tienda/img/tierra-liviana.jpg) 30% 50%/auto 100% repeat-x}
.mw-chips{position:absolute;left:0;right:0;bottom:0;height:66px;display:flex;gap:8px;align-items:center;padding:0 16px;overflow-x:auto;background:linear-gradient(transparent,rgba(5,8,13,.9) 40%);z-index:2;scrollbar-width:none}
.mw-chips::-webkit-scrollbar{display:none}
.mw-chips button{flex:none;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#e8eef5;border-radius:999px;padding:10px 15px;font-size:14px;font-weight:700}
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
