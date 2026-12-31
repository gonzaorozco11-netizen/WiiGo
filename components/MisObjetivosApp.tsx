"use client";

// «Mis objetivos» en la tablet (Gonzalo, 31/12; maqueta aprobada «Mis objetivos de enero»).
// Entra completa en una pantalla: el tamaño base (rem) sale de la pantalla, por eso esta
// pantalla tapa todo y tiene su propia hoja (components/objetivos.css).
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { anotarResena, cargarWhatsapp, darDeBajaWhatsapp, felicitar, marcarResena, publicarObjetivos, verDetalle, verResenas, type Resena } from "@/app/(app)/mis-objetivos/actions";
import { Festejos, type TextoFestejo } from "@/components/ObjetivosAvisos";
import type { DetalleObjetivo, SeccionDetalle } from "@/lib/objetivosDetalle";
import PremioDibujo from "@/components/PremioDibujo";
import { POR_PANTALLA, PREMIOS, TOTAL, avance, cadaDiez, colorPlata, cumplidos, dichoCada, dichoClientes, objetivosDe, pesos, type Color, type DatosMes, type Objetivo, type Persona, type Reco, type Recos } from "@/lib/objetivosMes";
import { alientos } from "@/lib/objetivosTextos";
import "@/components/objetivos.css";

export type Contacto = { id: string; nombre: string; telefono: string; interes: string | null; usuario: string | null; fecha: string };
type Tarea = { texto: string; hecha: boolean; href: string };
type Props = {
  datos: DatosMes;
  /** Quién mira. Gonzalo: null, y elige. */
  yo: string | null;
  recos: Record<string, Recos>;
  tareas: Record<string, Tarea[]>;
  festejos: TextoFestejo[];
  felicitoHoy: boolean;
  meFelicito: boolean;
  duenio: { visible: boolean; faltaSql: string | null; contactos: Contacto[] } | null;
  abrirWhatsapp: boolean;
  abrirResena: boolean;
};

const COLOR: Record<Color, string> = { v: "#1b8a4a", a: "#f0b400", r: "#d93434" };
const FONDO: Record<Color, [string, string]> = { v: ["#23a05a", "#12703a"], a: ["#ffce3a", "#f3b61a"], r: ["#e04848", "#b92323"] };
const DEGRADES = ["#ffb15c,#ffdc92", "#a5dc8a,#d8f3c6", "#ffd047,#ffec9e", "#ff9f86,#ffd3c4", "#a9b6ff,#dbe1ff"];
const GRUPOS = ["Fácil de sumar", "Lo más vendido", "No sale", "Todas las marcas"];
const v = (x: Record<string, string | number>) => x as React.CSSProperties;

function Flecha({ atras }: { atras?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="fle" aria-hidden="true">
      <path d={atras ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"} />
    </svg>
  );
}
function Tilde() {
  return (
    <svg viewBox="0 0 24 24" className="til" aria-hidden="true">
      <circle cx="12" cy="12" r="12" />
      <path d="m6.5 12.5 3.7 3.7 7.3-8" />
    </svg>
  );
}
function Anillo({ o }: { o: Objetivo }) {
  return (
    <svg viewBox="0 0 100 100" className="an" aria-hidden="true">
      <circle className="f" cx="50" cy="50" r="42" />
      {o.p > 0 && <circle className="a" cx="50" cy="50" r="42" pathLength={100} style={v({ "--p": o.p * 100 })} />}
      {o.firme && <path d="m35 51 10 10 21-22" />}
    </svg>
  );
}
function Rueda({ objs, mes }: { objs: Objetivo[]; mes: string }) {
  const C = 2 * Math.PI * 80;
  const b = C / TOTAL - 19;
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={`${cumplidos(objs)} de ${TOTAL} cumplidos`}>
      {objs.map((o, i) => (
        <g key={o.k} fill="none" stroke={COLOR[o.color]} strokeWidth="21" strokeLinecap="round" transform={`rotate(${(i * 360) / TOTAL - 85} 100 100)`}>
          <circle cx="100" cy="100" r="80" strokeDasharray={`${b} ${C - b}`} opacity=".2" />
          {o.p > 0 && <circle cx="100" cy="100" r="80" strokeDasharray={`${Math.max(0.1, (o.ok ? 1 : o.p) * b)} ${C}`} />}
        </g>
      ))}
      <text x="100" y="105" style={{ fontSize: 47, fontWeight: 700, letterSpacing: -2 }}>
        {cumplidos(objs)}
        <tspan style={{ fontSize: 23, fontWeight: 600, letterSpacing: 0 }}> de {TOTAL}</tspan>
      </text>
      <text x="100" y="127" style={{ fontSize: 14, fontWeight: 500 }}>
        en {mes}
      </text>
    </svg>
  );
}

function Foto({ r }: { r: Reco }) {
  // eslint-disable-next-line @next/next/no-img-element
  return r.foto ? <img src={r.foto} alt="" loading="lazy" /> : <span className="sinfoto" aria-hidden="true" />;
}

export default function MisObjetivosApp(p: Props) {
  const { datos, duenio } = p;
  const router = useRouter();
  const [quien, setQuien] = useState<string>(p.yo ?? datos.personas[0]?.idUsuario ?? "");
  const [tab, setTab] = useState(0);
  const [grupo, setGrupo] = useState(0);
  const [modo, setModo] = useState(0);
  const [abierto, setAbierto] = useState<"premios" | "whatsapp" | "resena" | Objetivo["k"] | null>(p.abrirWhatsapp ? "whatsapp" : p.abrirResena ? "resena" : null);
  const persona = datos.personas.find((x) => x.idUsuario === quien);
  const otro = datos.personas.find((x) => x.idUsuario !== quien);

  useEffect(() => {
    const t = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(null);
    addEventListener("keydown", t);
    return () => removeEventListener("keydown", t);
  }, []);

  return (
    <div className={`obj-r obj-pant${duenio ? " con-barra" : ""}`}>
      {/* El tamaño base sale de la pantalla mientras está abierta; al salir se va solo. */}
      <style>{"html{font-size:max(10px,min(1.25vw,2.28vh))}@media(orientation:portrait){html{font-size:max(10px,min(2vw,1.36vh))}}@media(max-width:599px){html{font-size:15.5px}}"}</style>
      {duenio && <BarraDuenio {...duenio} datos={datos} personas={datos.personas} quien={quien} elegir={setQuien} />}
      {persona ? (
        <UnaPersona
          key={quien}
          p={persona}
          otro={otro}
          datos={datos}
          recos={p.recos[quien]}
          tareas={p.tareas[quien] ?? []}
          meFelicito={p.meFelicito}
          felicitoHoy={p.felicitoHoy}
          mira={!!duenio}
          tab={tab}
          ir={setTab}
          grupo={grupo}
          setGrupo={setGrupo}
          modo={modo}
          setModo={setModo}
          abrir={setAbierto}
        />
      ) : quien === "contactos" && duenio ? (
        <Contactos lista={duenio.contactos} />
      ) : quien === "resenas" && duenio ? (
        <div className="cuerpo ct">
          <h1>Reseñas</h1>
          <p>Los nombres que anotaron. Cuando encuentres la reseña, marcala.</p>
          <ListaResenas controla />
        </div>
      ) : (
        <Equipo datos={datos} />
      )}

      {persona && abierto === "premios" && <Premios p={persona} datos={datos} cerrar={() => setAbierto(null)} />}
      {persona && abierto === "resena" && <Resenas mira={!!duenio} p={persona} datos={datos} cerrar={() => setAbierto(null)} />}
      {persona && abierto === "whatsapp" && (
        <Whatsapp
          mira={!!duenio}
          cerrar={() => setAbierto(null)}
          listo={() => {
            setAbierto(null);
            router.refresh();
          }}
        />
      )}
      {persona && abierto && abierto !== "premios" && abierto !== "whatsapp" && abierto !== "resena" && (
        <Detalle key={abierto} o={objetivosDe(persona, datos).find((o) => o.k === abierto)!} mes={datos.mes} id={persona.idUsuario} cerrar={() => setAbierto(null)} carga={!datos.sinPremios && !datos.previa && !datos.cerrado} whatsapp={() => setAbierto("whatsapp")} vender={(g) => { setAbierto(null); setGrupo(g); setTab(1); }} />
      )}
      {/* La lista cambia cuando suma algo: la clave hace que aparezca el festejo nuevo. */}
      <Festejos key={p.festejos.map((f) => f.clave).join()} lista={p.festejos} />
    </div>
  );
}

// ---------------------------------------------------------------- arriba de todo

function BarraDuenio({ visible, faltaSql, personas, datos, quien, elegir }: NonNullable<Props["duenio"]> & { datos: DatosMes; personas: Persona[]; quien: string; elegir: (q: string) => void }) {
  const router = useRouter();
  const [seguro, setSeguro] = useState(false);
  const [error, setError] = useState<string | null>(faltaSql);
  const [pend, start] = useTransition();
  const cambiar = () =>
    start(async () => {
      const r = await publicarObjetivos(!visible).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
      setSeguro(false);
      setError(r.error);
      router.refresh();
    });
  return (
    <div className="maq">
      <Link href="/" className="vol">
        <Flecha atras />
        Inicio
      </Link>
      <span className="sg">
        {[...personas.map((x) => [x.idUsuario, x.nombre]), ["equipo", "Equipo"], ["contactos", "WhatsApp"], ["resenas", "Reseñas"]].map(([id, t]) => (
          <button key={id} type="button" aria-pressed={quien === id} onClick={() => elegir(id)}>
            {t}
          </button>
        ))}
      </span>
      {quien === "equipo" && <Meses datos={datos} />}
      {seguro ? (
        <span className="sg">
          <button type="button" disabled={pend} onClick={cambiar} aria-pressed="true">
            {visible ? "Sí, ocultarlo" : "Sí, que lo vean"}
          </button>
          <button type="button" onClick={() => setSeguro(false)}>
            No
          </button>
        </span>
      ) : (
        <button type="button" className={`pub${visible ? " on" : ""}`} onClick={() => setSeguro(true)}>
          {visible ? "Los chicos lo ven" : "Solo lo ves vos. Mostrárselo al equipo"}
        </button>
      )}
      {error && (
        <span role="alert" className="err">
          {error}
        </span>
      )}
    </div>
  );
}

function Plata({ titulo, base, meta, hoy, ventas, dos, de, onClick }: { de?: string; titulo: string; base: number; meta: number; hoy: number | null; ventas: number; dos?: boolean; onClick?: () => void }) {
  const ok = hoy != null && hoy >= meta;
  const cuerpo = (
    <>
      <strong>{titulo}</strong>
      <span className="dn">
        <span>
          <small>{de ?? (hoy == null ? "Diciembre" : dos ? "Llevan" : "Llevás")}</small>
          <b>{pesos(hoy ?? base)}</b>
        </span>
        <span className="de">
          <small>{de ? "Meta nueva" : ok ? "Meta cumplida" : dos ? "Lleguen a" : "Llegá a"}</small>
          <b>{pesos(meta)}</b>
        </span>
      </span>
      <span className="li">
        <i style={{ width: `${avance(de ? 0 : base, meta, hoy ?? base) * 100}%`, background: COLOR[de && (hoy ?? 0) < meta ? "a" : colorPlata(base, meta, hoy, ventas)] }} />
      </span>
    </>
  );
  return onClick ? (
    <button type="button" className={`mt${dos ? " loc" : ""}`} onClick={onClick}>
      {cuerpo}
    </button>
  ) : (
    <div className={`mt${dos ? " loc" : ""}`}>{cuerpo}</div>
  );
}

type PersonaProps = {
  p: Persona;
  otro: Persona | undefined;
  datos: DatosMes;
  recos: Recos | undefined;
  tareas: Tarea[];
  meFelicito: boolean;
  felicitoHoy: boolean;
  mira: boolean;
  tab: number;
  ir: (n: number) => void;
  grupo: number;
  setGrupo: (n: number) => void;
  modo: number;
  setModo: (n: number) => void;
  abrir: (k: "premios" | "whatsapp" | "resena" | Objetivo["k"]) => void;
};

function UnaPersona(x: PersonaProps) {
  const { p, otro, datos, tab, ir } = x;
  const frases = alientos(p, otro, datos, x.meFelicito);
  const [n, setN] = useState(0);
  const cuantas = frases.length;
  useEffect(() => {
    const t = setInterval(() => !document.hidden && setN((i) => i + 1), 5500);
    return () => clearInterval(t);
  }, []);
  const total = datos.personas.reduce((a, y) => a + y.ventas, 0);
  // En diciembre no había metas: el cuadro dice el mes en vez de «Llevás».
  const de = datos.sinPremios ? datos.nombreMes.charAt(0).toUpperCase() + datos.nombreMes.slice(1) : undefined;
  const aNumeros = (m: number) => () => {
    x.setModo(m);
    ir(2);
  };
  return (
    <div className="cuerpo">
      <header className="cab">
        {!x.mira && (
          <Link href="/" className="vol">
            <Flecha atras />
            Inicio
          </Link>
        )}
        <div>
          <h1>Hola, {p.nombre}</h1>
          <p aria-live="polite">
            <span key={n % cuantas}>{frases[n % cuantas]}</span>
          </p>
        </div>
        <div className="mt2">
          <Plata titulo="Tu ticket promedio" base={p.meta.ticket[0]} meta={p.meta.ticket[1]} hoy={p.ticket} ventas={p.ventas} de={de} onClick={aNumeros(0)} />
          <Plata titulo="Tu WiiGo Dietética" base={p.meta.dietetica[0]} meta={p.meta.dietetica[1]} hoy={p.dietetica} ventas={p.ventasDietetica} de={de} onClick={aNumeros(1)} />
          <Plata titulo="El local, entre los dos" base={datos.metas.local[0]} meta={datos.metas.local[1]} hoy={datos.local} ventas={total} dos de={de} onClick={aNumeros(2)} />
        </div>
      </header>
      <div key={tab} className={`vi v${tab + 1}`}>
        {tab === 0 ? <Hoy {...x} /> : tab === 1 ? <VenderMas {...x} /> : tab === 2 ? <Numeros {...x} /> : <VsEquipo {...x} />}
      </div>
      <nav className="tabs" role="tablist" style={v({ "--n": tab })}>
        {["Hoy", "Vender más", "Mis números", "Equipo"].map((t, i) => (
          <button key={t} type="button" role="tab" aria-selected={i === tab} onClick={() => ir(i)}>
            {t}
          </button>
        ))}
      </nav>
    </div>
  );
}

// ---------------------------------------------------------------- Hoy

/** Elegir el mes. Abre solo en el que estamos. */
function Meses({ datos }: { datos: DatosMes }) {
  return (
    <span className="mes">
      {datos.meses.slice(-3).map((m) => (
        <Link key={m.mes} href={`/mis-objetivos?mes=${m.mes}`} replace aria-current={m.mes === datos.mes ? "true" : undefined}>
          {m.nombre}
        </Link>
      ))}
    </span>
  );
}

function Hoy({ p, otro, datos, recos, tareas, ir, setGrupo, abrir }: PersonaProps) {
  const objs = objetivosDe(p, datos);
  const n = cumplidos(objs);
  const lleno = n === TOTAL && !datos.sinPremios;
  const no = otro ? cumplidos(objetivosDe(otro, datos)) : 0;
  const h = recos?.hoy;
  return (
    <>
      <section className={`c do${lleno ? " full" : ""}`}>
        <div className="an6">
          <Rueda objs={objs} mes={datos.nombreMes} />
          {lleno ? (
            <p className="feli">
              <b>¡Felicitaciones, {p.nombre}!</b>
              {datos.cerrado ? "Cumpliste todo el mes" : "Mantenelo hasta fin de mes"}
            </p>
          ) : (
            <p className="ref">
              {(["v", "a", "r"] as Color[]).map((c, i) => (
                <span key={c}>
                  <i style={{ background: COLOR[c] }} />
                  {["Cumplido", "En camino", "Atrasado"][i]}
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="ls">
          <p className="toca">
            {lleno ? "Tocá uno para ver el detalle" : "Tocá uno y te digo cómo"}
            <Meses datos={datos} />
          </p>
          {objs.map((o) => (
            <button key={o.k} type="button" className={o.firme ? "ya cum" : o.ok ? "ya" : ""} style={v({ "--k": COLOR[o.color] })} onClick={() => abrir(o.k)}>
              <span>{o.corto}</span>
              {o.firme ? (
                <b className="cu">
                  <Tilde />
                  ¡Cumplido!
                </b>
              ) : (
                <b>
                  {o.ok ? "✓ " : ""}
                  {o.valor} {o.valor === "—" ? "" : o.de}
                </b>
              )}
              <span className="bb" style={{ background: `${COLOR[o.color]}33` }}>
                <i style={{ width: `${(o.ok ? 1 : o.p) * 100}%` }} />
              </span>
              <Flecha />
            </button>
          ))}
          <FilaResenas p={p} datos={datos} abrir={() => abrir("resena")} />
        </div>
        <div className={`prs${datos.sinPremios ? " una" : ""}`}>
          {datos.sinPremios && (
            <button type="button" onClick={() => abrir("premios")}>
              <Flecha />
              <span className="dibs">
                <PremioDibujo tipo="mix" />
                <PremioDibujo tipo="burger" />
                <PremioDibujo tipo="trago" />
              </span>
              <small>En {datos.nombreMes} no hay premios</small>
              <b>Arrancan el mes que viene</b>
              <span>Tocá y mirá qué se gana</span>
            </button>
          )}
          {!datos.sinPremios && PREMIOS.map((pr, i) => {
            const ok = n >= pr.con;
            const paso = ok && i === 0 && n >= PREMIOS[1].con;
            return (
              <button key={pr.con} type="button" className={paso ? "paso" : ok ? "si" : ""} onClick={() => abrir("premios")}>
                <Flecha />
                <small>{paso ? "Superado: vas por el mayor" : ok ? (datos.cerrado ? "¡Premio ganado!" : "Vas bien, mantenelo") : `Con ${pr.con} de ${TOTAL}, te ${pr.con - n === 1 ? "falta 1" : `faltan ${pr.con - n}`}`}</small>
                <PremioDibujo tipo={pr.dibujo} />
                <b>{pr.titulo}</b>
                <span>{pr.extra}</span>
              </button>
            );
          })}
        </div>
      </section>

      {h ? (
        <button
          type="button"
          className="ju"
          style={{ background: `linear-gradient(120deg,${DEGRADES[h.grupo]})` }}
          onClick={() => {
            setGrupo(h.grupo);
            ir(1);
          }}
        >
          <Foto r={h.reco} />
          <div>
            <p>Hoy ofrecé</p>
            <h2>{h.reco.nombre}</h2>
          </div>
          <p>{h.motivo}</p>
          <span className="ir">Ver qué decir</span>
        </button>
      ) : (
        <div className="c ju" />
      )}

      <div className="ab">
        {otro && (
          <button type="button" className="c eqp" onClick={() => ir(3)}>
            <h3>
              {n === no ? "Van empatados" : n > no ? "Vas primero" : `Estás a ${no - n === 1 ? "1 objetivo" : `${no - n} objetivos`} de ${otro.nombre}`}
              <Flecha />
            </h3>
            {datos.personas.map((z) => {
              const w = cumplidos(objetivosDe(z, datos));
              return (
                <div key={z.idUsuario} className="pj">
                  <span>{z.nombre}</span>
                  {w} de {TOTAL}
                  <div className="bar">
                    <i className={z === p ? "ya" : ""} style={{ width: `${(w / TOTAL) * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </button>
        )}
        <section className="c ta2">
          <h3>Tareas de hoy</h3>
          <div className="hoy">
            {tareas.map((t) => (
              <Link key={t.texto} href={t.href} className={t.hecha ? "si" : ""}>
                <i />
                {t.texto}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Vender más

const delTurno = (l: Reco[], pag: number) => (l.length ? l[pag % l.length] : null);

function VenderMas({ p, recos, grupo, setGrupo, abrir }: PersonaProps) {
  const [vuelta, setVuelta] = useState<string | null>(null);
  const [pag, setPag] = useState(0);
  if (!recos) return <p className="c vacio">No se pudieron leer los productos. Volvé a entrar en un rato.</p>;
  const falta = p.meta.ticket[1] - (p.ticket ?? p.meta.ticket[0]);
  const deMarca = grupo === 3;
  const marcas = [...p.marcas].sort((a, b) => Math.min(1, a.x / a.m) - Math.min(1, b.x / b.m));
  const pend = p.marcas.filter((m) => m.x < m.m && !m.sinStock).length;
  const todos = [recos.facil, recos.vendido, recos.nunca][grupo] ?? [];
  const pantallas = Math.max(1, Math.ceil(todos.length / POR_PANTALLA));
  const inicio = (pag % pantallas) * POR_PANTALLA;
  const hayMas = deMarca ? recos.marcas.some((m) => m.recos.length > 1) : pantallas > 1;
  const lista = deMarca
    ? marcas.map((m) => ({ marca: m, r: delTurno(recos.marcas.find((x) => x.marca === m.nombre)?.recos ?? [], pag) }))
    : todos.slice(inicio, inicio + POR_PANTALLA).map((r) => ({ marca: null, r }));
  return (
    <>
      <div className="tit">
        <div>
          <h2>
            {deMarca ? (
              pend ? (
                <>
                  {pend === 1 ? "Te falta " : "Te faltan "}
                  <em>{pend === 1 ? "1 marca" : `${pend} marcas`}</em>
                </>
              ) : (
                <>
                  Llegaste con <em>todas las marcas</em>
                </>
              )
            ) : grupo === 2 ? (
              <>
                Que hoy salga <em>uno de estos</em>
              </>
            ) : falta <= 0 ? (
              <>
                Tu promedio pasó la meta por <em>{pesos(-falta)}</em>
              </>
            ) : (
              <>
                Te falta subir <em>{pesos(falta)}</em> tu promedio
              </>
            )}
          </h2>
          <p>
            {deMarca ? "Cuenta cualquier producto de la marca. Tocá uno y te digo qué decir." : grupo === 2 ? "Todavía nadie se los llevó. Tocá uno y te digo qué decir." : "Todo lo que vendas suma. Estos son ideas: tocá uno y te digo qué decir."}
          </p>
        </div>
        <div className="gs">
          {GRUPOS.map((g, i) => (
            <button key={g} type="button" aria-pressed={i === grupo} onClick={() => { setGrupo(i); setPag(0); setVuelta(null); }}>
              {g}
            </button>
          ))}
          {hayMas && (
            <button type="button" className="otros" onClick={() => { setPag((x) => x + 1); setVuelta(null); }}>
              Ver otros
            </button>
          )}
          {grupo === 2 && (
            <button type="button" className="otros" onClick={() => abrir("di")}>
              Ver todos
            </button>
          )}
        </div>
      </div>
      <div className={`pr4 n${lista.length}`}>
        {lista.map(({ marca, r }, i) => {
          const id = r?.id ?? marca!.nombre;
          const ok = !!marca && marca.x >= marca.m;
          const fondo = `linear-gradient(160deg,${DEGRADES[i % DEGRADES.length]})`;
          if (!r)
            return (
              <div key={id} className="pd" style={v({ "--g": fondo, "--i": i })}>
                <span>
                  <span className="pq2">{marca!.nombre}</span>
                  <span className="sinfoto" />
                  <span className="no">{marca!.sinStock ? "Sin stock" : "Lo que hay está por vencer"}</span>
                  <span className="cd">
                    {ok ? "Cumplida" : marca!.sinStock ? "Este mes" : "Llevás"}
                    <b>{ok ? `✓ ${marca!.x} de ${marca!.m}` : marca!.sinStock ? "no cuenta" : `${marca!.x} de ${marca!.m}`}</b>
                  </span>
                </span>
              </div>
            );
          return (
            <button key={id} type="button" className={`pd${vuelta === id ? " vuelta" : ""}`} style={v({ "--g": fondo, "--i": i })} onClick={() => setVuelta((x) => (x === id ? null : id))} aria-label={`${r.nombre}: ${r.frase}`}>
              <span>
                {marca && <span className="pq2">{marca.nombre}</span>}
                <Foto r={r} />
                <span className="no">{r.nombre}</span>
                <span className="pc">{pesos(r.precio)}</span>
                <span className="cd">
                  {marca ? (ok ? "Cumplida" : "Llevás") : falta <= 0 ? "Ofrecelo a" : "Llegás si lo llevan"}
                  <b>{marca ? `${ok ? "✓ " : ""}${marca.x} de ${marca.m}` : dichoClientes(cadaDiez(falta, r.precio))}</b>
                </span>
              </span>
              <span className="at">
                <small>Decile</small>
                <q>{r.frase}</q>
                <small>Tocá para volver</small>
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Mis números

// Diez ventas de ejemplo: unas chicas, otras grandes. Sumar un producto a las chicas sube la línea.
const FORMA = [0.35, 0.6, 1.9, 0.45, 1.1, 0.3, 2.2, 0.8, 1.5, 0.8];
const ORDEN = [5, 0, 3, 1, 7, 9, 4, 8, 2, 6];

function Numeros({ p, datos, recos, modo, setModo, abrir }: PersonaProps) {
  const [sel, setSel] = useState<number | null>(null);
  const [base, meta] = modo === 2 ? datos.metas.local : modo ? p.meta.dietetica : p.meta.ticket;
  const real = modo === 2 ? datos.local : modo ? p.dietetica : p.ticket;
  const hoy = real ?? base;
  const ventas = modo === 2 ? datos.personas.reduce((a, y) => a + y.ventas, 0) : modo ? p.ventasDietetica : p.ventas;
  const opciones = (recos?.facil ?? []).slice(0, 3);
  const o = sel == null ? null : opciones[sel];
  const n = o ? Math.min(10, cadaDiez(meta - hoy, o.precio)) : 0;
  const t = hoy + (o ? (o.precio * n) / 10 : 0);
  const tope = hoy * 2.75;
  const ok = t >= meta;
  return (
    <>
      <section className="c tk">
        <div className="mo">
          {["Mi ticket", "WiiGo Dietética", "El local"].map((x, i) => (
            <button key={x} type="button" aria-pressed={i === modo} onClick={() => { setModo(i); setSel(null); }}>
              {x}
            </button>
          ))}
        </div>
        <div className="pz">
          <span>
            <small>{o ? (modo === 2 ? "El local llegaría a" : "Llegarías a") : real == null ? "En diciembre" : datos.sinPremios ? `En ${datos.nombreMes}` : modo === 2 ? "El local lleva" : "Llevás"}</small>
            <b>{pesos(t)}</b>
          </span>
          <span className="me3">
            <small>{modo === 2 ? "Entre los dos, llegar a" : "Tenés que llegar a"}</small>
            <b>{pesos(meta)}</b>
          </span>
          <div className="ba3">
            <i style={{ width: `${avance(datos.sinPremios ? 0 : base, meta, t) * 100}%`, background: COLOR[ok ? "v" : datos.sinPremios ? "a" : colorPlata(base, meta, real, ventas)] }} />
          </div>
          <p className={`fa2${ok ? " ok" : ""}`}>{ok ? (o && hoy < meta ? "¡Con eso llegás a la meta!" : "Meta cumplida") : `Te faltan ${pesos(meta - t)} por venta`}</p>
        </div>
        <div className="gr" role="img" aria-label={`Diez ventas de ejemplo y su promedio, ${pesos(t)}`}>
          {FORMA.map((k, i) => (
            <div key={i}>
              <u style={{ height: o && ORDEN.indexOf(i) < n ? `${(o.precio / tope) * 100}%` : 0 }} />
              <i style={{ height: `${((k * hoy) / tope) * 100}%` }} />
            </div>
          ))}
          <div className="pl" style={{ bottom: `${(t / tope) * 100}%` }} />
        </div>
        <p className="ej">{modo === 1 ? "Lo que llevan de WiiGo Dietética en 10 ventas de ejemplo" : modo === 2 ? "10 ventas de ejemplo, sumando los dos turnos" : "10 ventas de ejemplo de tu turno: unas chicas, otras grandes"}</p>
        <p className="fin" aria-live="polite">
          {o ? `Si ${modo === 2 ? "los dos suman" : "sumás"} esto en ${dichoCada(n)}, ${modo === 2 ? "el promedio del local" : "tu promedio"} sube ${pesos(t - hoy)}.` : hoy >= meta ? "Ya pasaste la meta. Tocá uno para seguir subiendo:" : "¿Cómo lo subís? Tocá uno y mirá:"}
        </p>
        <div className="su">
          {opciones.map((r, i) => (
            <button key={r.id} type="button" aria-pressed={sel === i} onClick={() => setSel((x) => (x === i ? null : i))}>
              <Foto r={r} />
              <span>
                {r.nombre}
                <small>{pesos(r.precio)}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
      <div className="g">
        {objetivosDe(p, datos).slice(1).map((o) => (
          <Cuadro key={o.k} o={o} onClick={() => abrir(o.k)} />
        ))}
      </div>
    </>
  );
}

function Cuadro({ o, onClick, extra }: { o: Objetivo; onClick?: () => void; extra?: string }) {
  const [c2, c1] = FONDO[o.color];
  const clase = `c o${o.ok ? " ok" : ""}${o.firme ? " cum" : ""}${o.color === "a" ? " am" : ""}`;
  const cuerpo = (
    <>
      <h3>{o.titulo}</h3>
      <Anillo o={o} />
      <div>
        <div className="nu">
          {o.valor}
          {o.k !== "tk" && o.k !== "st" && <small>{o.de}</small>}
        </div>
        {o.firme ? (
          <p className="es cu">
            <Tilde />
            ¡Cumplido!
          </p>
        ) : (
          <p className="es">{extra ?? o.estado}</p>
        )}
      </div>
      {onClick && (
        <span className="vc">
          <Flecha />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button type="button" className={clase} style={v({ "--k": c1, "--k2": c2 })} onClick={onClick}>
      {cuerpo}
    </button>
  ) : (
    <div className={clase} style={v({ "--k": c1, "--k2": c2 })}>
      {cuerpo}
    </div>
  );
}

// ---------------------------------------------------------------- Equipo

// Del compañero se ven las ventas, los contactos y el stock. Las cajas con diferencia, solo cada uno.
function VsEquipo({ p, otro, datos, mira, felicitoHoy }: PersonaProps) {
  const [mando, setMando] = useState(felicitoHoy);
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  if (!otro) return null;
  const A = objetivosDe(p, datos);
  const B = objetivosDe(otro, datos);
  const filas = A.slice(0, 6).map((a, i) => ({ a, b: B[i] }));
  const mejor = filas.filter((f) => f.a.p > f.b.p).length;
  const peor = filas.filter((f) => f.b.p > f.a.p).length;
  return (
    <>
      <section className="c dd">
        <div>
          <Rueda objs={A} mes={datos.nombreMes} />
          <b>{mira ? p.nombre : "Vos"}</b>
        </div>
        <div>
          <Rueda objs={B} mes={datos.nombreMes} />
          <b>{otro.nombre}</b>
        </div>
      </section>
      <section className="c du">
        <div>
          <h2>{mejor > peor ? `Vas adelante en ${mejor} de 6` : peor > mejor ? `${otro.nombre} va adelante en ${peor} de 6` : "Van muy parejos"}</h2>
          <div className="ley">
            <span>{mira ? p.nombre : "Vos"}</span>
            <span>{otro.nombre}</span>
          </div>
        </div>
        {filas.map(({ a, b }) => (
          <div key={a.k} className="fl">
            <b>{a.valor}</b>
            <em>{a.k === "tk" ? "Ticket" : a.corto}</em>
            <b>{b.valor}</b>
            <div className="dob">
              <div>
                <i style={{ width: `${(a.ok ? 1 : a.p) * 100}%`, background: COLOR[a.color] }} />
              </div>
              <div>
                <i style={{ width: `${(b.ok ? 1 : b.p) * 100}%`, background: COLOR[b.color] }} />
              </div>
            </div>
          </div>
        ))}
      </section>
      <section className="no2">
        <h3>Lo último de {otro.nombre}</h3>
        {otro.ultimas.map((u) => (
          <p key={u.texto} style={v({ "--k": "#ffd047" })}>
            <i />
            {u.texto}
            <span>{u.cuando}</span>
          </p>
        ))}
        {!otro.ultimas.length && <p>Todavía no hay novedades este mes.</p>}
        {!datos.sinPremios && !datos.cerrado && !datos.previa && <button
          type="button"
          className="fel"
          disabled={mando || pend || mira}
          onClick={() =>
            start(async () => {
              const r = await felicitar().catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
              setError(r.error);
              if (!r.error) setMando(true);
            })
          }
        >
          {error ?? (mando ? `${otro.nombre} va a ver tu felicitación` : `Felicitar a ${otro.nombre}`)}
        </button>}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- lo que se abre encima

function Hoja({ cerrar, titulo, clase, estilo, children }: { cerrar: () => void; titulo: string; clase?: string; estilo?: React.CSSProperties; children: React.ReactNode }) {
  return (
    <div className="telon" onClick={(e) => e.target === e.currentTarget && cerrar()}>
      <div className={`hoja${clase ? ` ${clase}` : ""}`} role="dialog" aria-modal="true" aria-label={titulo} style={estilo}>
        {children}
      </div>
    </div>
  );
}

function Detalle({ o, mes, id, cerrar, carga, whatsapp, vender }: { o: Objetivo; mes: string; id: string; cerrar: () => void; carga: boolean; whatsapp: () => void; vender: (g: number) => void }) {
  const otro = o.k === "ws" && carga ? ["Cargar un cliente", whatsapp] : o.k === "ma" ? ["Ver qué ofrecer", () => vender(3)] : o.k === "di" ? ["Ver cómo ofrecerlos", () => vender(2)] : o.k === "tk" ? ["Ver qué ofrecer", () => vender(0)] : null;
  return (
    <Hoja cerrar={cerrar} titulo={o.titulo} clase={`hd${o.firme ? " hc" : ""}`} estilo={v({ "--k": COLOR[o.color] })}>
      <header>
        <Anillo o={o} />
        <h2>
          {o.titulo}: {o.valor} {o.valor === "—" ? "" : o.de}
        </h2>
      </header>
      <p>{o.firme ? "¡Cumplido! Ya es tuyo por este mes. Lo que sumes de más ayuda a la meta del local." : o.tip}</p>
      <p className="d">{o.detalle}</p>
      <div className="acc">
        {otro && (
          <button type="button" className="pri" onClick={otro[1] as () => void}>
            {otro[0] as string}
          </button>
        )}
        <button type="button" autoFocus className={otro ? "" : "pri"} onClick={cerrar}>
          Listo
        </button>
      </div>
      <Datos mes={mes} id={id} k={o.k} />
    </Hoja>
  );
}

/** Los números y las fotos de ese objetivo: se piden al abrirlo. */
function Datos({ mes, id, k }: { mes: string; id: string; k: Objetivo["k"] }) {
  const [d, setD] = useState<DetalleObjetivo | "error" | null>(null);
  useEffect(() => {
    let vivo = true;
    verDetalle(mes, id, k)
      .then((r) => vivo && setD(r ?? "error"))
      .catch(() => vivo && setD("error"));
    return () => {
      vivo = false;
    };
  }, [mes, id, k]);
  if (!d) return <p className="d esp">Buscando tus datos…</p>;
  if (d === "error") return <p className="d esp">No se pudieron leer los datos. Cerrá y probá de nuevo.</p>;
  return (
    <div className="dat">
      <div className="res">
        {d.resumen.map((r) => (
          <p key={r}>{r}</p>
        ))}
      </div>
      {d.secciones.map((s) => (
        <Seccion key={s.titulo} s={s} />
      ))}
    </div>
  );
}

const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function Seccion({ s }: { s: SeccionDetalle }) {
  const [busca, setBusca] = useState("");
  const filas = s.buscar && busca.trim() ? s.filas.filter((f) => sinTildes(`${f.titulo} ${f.sub ?? ""}`).includes(sinTildes(busca.trim()))) : s.filas;
  return (
    <section>
      <h3>{s.titulo}</h3>
      {s.nota && <p className="nt">{s.nota}</p>}
      {s.buscar && s.filas.length > 8 && <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar" aria-label="Buscar un producto" />}
      {!filas.length && <p className="nt">{s.filas.length ? "No hay ninguno con ese nombre." : s.vacio}</p>}
      <ul className={s.tarjetas ? "tar" : "ren"}>
        {filas.map((f) => (
          <li key={f.id} className={f.tono}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {f.foto ? <img src={f.foto} alt="" loading="lazy" /> : s.tarjetas ? <span className="sf" aria-hidden="true" /> : null}
            <span className="tx">
              <b>{f.titulo}</b>
              {f.sub && <small>{f.sub}</small>}
            </span>
            {f.valor && <em>{f.valor}</em>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Premios({ p, datos, cerrar }: { p: Persona; datos: DatosMes; cerrar: () => void }) {
  // Mirando diciembre, se muestra lo que se gana en el mes que arranca.
  const antes = !!datos.sinPremios;
  const n = antes ? 0 : cumplidos(objetivosDe(p, datos));
  const mes = antes ? (datos.meses[datos.meses.findIndex((x) => x.mes === datos.mes) + 1]?.nombre ?? datos.nombreMes) : datos.nombreMes;
  return (
    <Hoja cerrar={cerrar} titulo={`Qué ganás en ${mes}`} clase="hp">
      <header>
        <div>
          <h2>Qué ganás en {mes}</h2>
          <p>
            {antes ? `Arranca el 1 de ${mes}, de cero.` : `Hoy cumplís ${n} de ${TOTAL}.`}
          </p>
        </div>
        <div className="acc">
          <button type="button" autoFocus className="pri" onClick={cerrar}>
            Listo
          </button>
        </div>
      </header>
      <div className="pms">
        {PREMIOS.map((pr, i) => {
          const ok = n >= pr.con;
          const paso = i === 0 && n >= PREMIOS[1].con;
          return (
            <section key={pr.con} className={`pm ${i ? "p7" : "p5"}${ok && !paso ? " ga" : ""}`}>
              <h3>{i ? `Con los ${TOTAL}` : `Con ${pr.con} de ${TOTAL}`}</h3>
              <ul>
                {pr.detalle.map(([tipo, a, b]) => (
                  <li key={a}>
                    <PremioDibujo tipo={tipo} texto={a.split(" de")[0].replace(" ", "")} />
                    <div>
                      <b>{a}</b>
                      <span>{b}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="pf">
                <div className="pb">
                  <i style={{ width: `${Math.max(3, Math.min(100, (n / pr.con) * 100))}%` }} />
                </div>
                <p>
                  {antes ? `Con ${pr.con} objetivos cumplidos` : paso ? "Superado: vas por el mayor" : ok ? (datos.cerrado ? "¡Ganado! Pedíselo a Gonzalo" : "Ya llegaste. Mantenelo hasta fin de mes") : datos.cerrado ? "Este mes no se llegó" : pr.con - n === 1 ? "Te falta 1 objetivo" : `Te faltan ${pr.con - n} objetivos`}
                </p>
              </div>
            </section>
          );
        })}
      </div>
      <p className="d">Se gana al cerrar {mes} y se usa durante el mes siguiente.</p>
    </Hoja>
  );
}

const INTERESES = ["Ofertas", "WiiGo Dietética", "Deporte", "Viandas", "Cosmética"];

function Whatsapp({ cerrar, listo, mira }: { cerrar: () => void; listo: () => void; mira: boolean }) {
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [interes, setInteres] = useState<string[]>([]);
  const [acepta, setAcepta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  return (
    <Hoja cerrar={cerrar} titulo="Cargar el WhatsApp de un cliente" clase="hw">
      <h2>WhatsApp de un cliente</h2>
      <p>Preguntale: «¿Querés que te avisemos cuando hay ofertas?»</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await cargarWhatsapp({ nombre, telefono, interes: interes.join(", "), acepta }).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
            if (r.error) setError(r.error);
            else listo();
          });
        }}
      >
        <div className="dosc">
          <label>
            Nombre
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" maxLength={80} />
          </label>
          <label>
            Celular
            <input value={telefono} onChange={(e) => setTelefono(e.target.value)} inputMode="tel" autoComplete="off" maxLength={24} placeholder="261 555 1234" />
          </label>
        </div>
        <fieldset>
          <legend>¿Qué le interesa?</legend>
          {INTERESES.map((x) => (
            <button key={x} type="button" aria-pressed={interes.includes(x)} onClick={() => setInteres((l) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]))}>
              {x}
            </button>
          ))}
        </fieldset>
        <label className="chk">
          <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} />
          Me dijo que sí, que le escribamos por WhatsApp
        </label>
        {error && (
          <p role="alert" className="err">
            {error}
          </p>
        )}
        <div className="acc">
          <button type="submit" className="pri" disabled={pend || mira || !acepta || nombre.trim().length < 2 || telefono.replace(/\D/g, "").length < 7}>
            {mira ? "Lo cargan los chicos" : pend ? "Guardando…" : "Guardar"}
          </button>
          <button type="button" onClick={cerrar}>
            Cancelar
          </button>
        </div>
      </form>
    </Hoja>
  );
}

// ---------------------------------------------------------------- reseñas

/** Va con los demás, pero aparte: no cuenta para los 7 ni para los premios. */
function FilaResenas({ p, datos, abrir }: { p: Persona; datos: DatosMes; abrir: () => void }) {
  const x = p.resenas.anotadas;
  const m = datos.metas.resenas;
  const ok = x >= m;
  const color = COLOR[ok ? "v" : "a"];
  return (
    <button type="button" className={ok && !datos.sinPremios ? "ya cum" : ""} style={v({ "--k": color })} onClick={abrir}>
      <span>Reseñas</span>
      {ok && !datos.sinPremios ? (
        <b className="cu">
          <Tilde />
          ¡Cumplido!
        </b>
      ) : (
        <b>{datos.sinPremios ? "No se medía" : `${x} de ${m}`}</b>
      )}
      <span className="bb" style={{ background: `${color}33` }}>
        <i style={{ width: `${datos.sinPremios ? 0 : Math.min(100, (x / m) * 100)}%` }} />
      </span>
      <Flecha />
    </button>
  );
}

function ListaResenas({ controla, vuelta = 0 }: { controla?: boolean; vuelta?: number }) {
  const [r, setR] = useState<{ error: string | null; lista: Resena[] } | null>(null);
  const [otra, setOtra] = useState(0);
  const [pend, start] = useTransition();
  useEffect(() => {
    let vivo = true;
    verResenas()
      .then((x) => vivo && setR(x))
      .catch(() => vivo && setR({ error: "No hubo conexión. Probá de nuevo.", lista: [] }));
    return () => {
      vivo = false;
    };
  }, [vuelta, otra]);
  if (!r) return <p className="d">Buscando…</p>;
  if (r.error) return <p className="err">{r.error}</p>;
  if (!r.lista.length) return <p className="d">Todavía no hay ninguna anotada.</p>;
  const porQuien = Object.entries(r.lista.reduce<Record<string, [number, number]>>((a, x) => {
    const k = x.usuario?.split(" ")[0] ?? "Sin nombre";
    a[k] = [(a[k]?.[0] ?? 0) + 1, (a[k]?.[1] ?? 0) + (x.dejada ? 1 : 0)];
    return a;
  }, {}));
  return (
    <>
      {controla && <p className="rs">{porQuien.map(([k, [a, b]]) => `${k}: anotó ${a}, encontraste ${b}`).join(" · ")}</p>}
      <ul className="c lr">
        {r.lista.map((x) => (
          <li key={x.id}>
            <span>
              <b>{x.cliente}</b>
              {controla ? `${x.usuario?.split(" ")[0] ?? ""}, ${x.fecha}` : x.fecha}
            </span>
            {controla ? (
              <button
                type="button"
                disabled={pend}
                aria-pressed={x.dejada}
                onClick={() =>
                  start(async () => {
                    const y = await marcarResena(x.id, !x.dejada).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
                    if (y.error) setR({ error: y.error, lista: [] });
                    else setOtra((n) => n + 1);
                  })
                }
              >
                {x.dejada ? "✓ Está" : "Marcar que está"}
              </button>
            ) : (
              x.dejada && <em>✓ Confirmada</em>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Resenas({ cerrar, mira, p, datos }: { cerrar: () => void; mira: boolean; p: Persona; datos: DatosMes }) {
  const router = useRouter();
  const [cliente, setCliente] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const [pend, start] = useTransition();
  return (
    <Hoja cerrar={cerrar} titulo="Reseñas" clase="hw">
      <h2>Reseñas{datos.sinPremios ? "" : `: ${p.resenas.anotadas} de ${datos.metas.resenas}`}</h2>
      <p>Cuando ya pagó, decile: «¿Nos dejás tu opinión en Google? Nos ayuda mucho». Si la dejó, anotá su nombre acá.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await anotarResena(cliente).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
            setError(r.error);
            if (!r.error) {
              setCliente("");
              setVuelta((n) => n + 1);
              router.refresh();
            }
          });
        }}
      >
        <label>
          Nombre y apellido del cliente
          <input value={cliente} onChange={(e) => setCliente(e.target.value)} autoComplete="off" maxLength={80} autoFocus />
        </label>
        {error && (
          <p role="alert" className="err">
            {error}
          </p>
        )}
        <div className="acc">
          <button type="submit" className="pri" disabled={pend || mira || cliente.trim().length < 2}>
            {mira ? "Lo cargan los chicos" : pend ? "Guardando…" : "Anotar"}
          </button>
          <button type="button" onClick={cerrar}>
            Listo
          </button>
        </div>
      </form>
      {!mira && <ListaResenas vuelta={vuelta} />}
    </Hoja>
  );
}

// ---------------------------------------------------------------- lo que ve Gonzalo

function Equipo({ datos }: { datos: DatosMes }) {
  const total = datos.personas.reduce((a, y) => a + y.ventas, 0);
  return (
    <div className="cuerpo jf">
      <header className="cab">
        <div>
          <h1>Equipo</h1>
          <p>{datos.sinPremios ? `${datos.nombreMes}, para comparar: no había objetivos` : datos.cerrado ? `Así cerró ${datos.nombreMes}` : `${datos.dia} de ${datos.nombreMes}`}</p>
        </div>
        <div className="mt2 solo">
          <Plata titulo="El local, entre los dos" base={datos.metas.local[0]} meta={datos.metas.local[1]} hoy={datos.local} ventas={total} dos />
        </div>
      </header>
      {datos.personas.map((p) => {
        const objs = objetivosDe(p, datos);
        return (
          <section key={p.idUsuario} className="eq">
            <h2>
              {p.nombre}, {cumplidos(objs)} de {TOTAL}
            </h2>
            <div className="g">
              {objs.map((o) => (
                <Cuadro key={o.k} o={o} extra={o.k === "tk" ? (p.dietetica == null ? o.estado : `Dietética ${pesos(p.dietetica)}`) : undefined} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Contactos({ lista }: { lista: Contacto[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  return (
    <div className="cuerpo ct">
      <h1>WhatsApp de clientes</h1>
      <p>Dijeron que sí a que les escribas. Si alguno pide que no, dalo de baja.</p>
      {error && (
        <p role="alert" className="err">
          {error}
        </p>
      )}
      <ul className="c">
        {lista.map((c) => (
          <li key={c.id}>
            <span>
              <b>{c.nombre}</b>
              {c.interes ?? "Sin anotar qué le interesa"}
            </span>
            <span>
              {c.usuario?.split(" ")[0]}, {c.fecha}
            </span>
            <a href={`https://wa.me/${c.telefono}`} target="_blank" rel="noreferrer">
              Escribirle
            </a>
            <button
              type="button"
              disabled={pend}
              onClick={() =>
                start(async () => {
                  const r = await darDeBajaWhatsapp(c.id).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
                  setError(r.error);
                  router.refresh();
                })
              }
            >
              Dar de baja
            </button>
          </li>
        ))}
        {!lista.length && <li>Todavía no cargaron ninguno.</li>}
      </ul>
    </div>
  );
}
