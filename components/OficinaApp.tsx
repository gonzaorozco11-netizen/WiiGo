"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AGENTES, EQUIPOS, agenteDe, type IdAgente, type Oficina, type Tarea } from "@/lib/oficinaAgentes";
import { aprobar, ensenar, noVa, olvidar, pedirCambio, pedirTarea, queEstudie } from "@/app/(app)/oficina/actions";
import { disenosDe } from "@/lib/oficinaFotos";
import { crearMundo } from "@/components/oficinaMundo";

// La oficina en 3D (Gonzalo, 31/12): se camina, cada agente está en su área y la carpeta va de
// uno a otro hasta el pizarrón. La cadena la mueve esta pantalla: pide un paso, y cuando llega
// pide el siguiente. Si se cierra, sigue donde quedó al volver a abrir.

const THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
const THREE_SRI = "sha384-CI3ELBVUz9XQO+97x6nwMDPosPR5XvsxW2ua7N1Xeygeh1IxtgqtCkGfQY9WWdHu";
type Mundo = ReturnType<typeof crearMundo>;
type Area = IdAgente | "mia";

const IDEAS = ["Una historia para vender algo que casi no sale", "Un reel corto con algo del local", "Una idea para que vuelvan los clientes", "Que conozcan una marca que vende poco"];

/** La placa diseñada. El número de cambios va en la dirección para que no quede la vieja guardada. */
const placaDe = (t: Tarea, d = t.pieza?.diseno ?? 0, w?: number) => `/api/oficina/pieza/${t.id}?d=${d}&v=${t.cambios}-${t.paso}${w ? `&w=${w}` : ""}`;

/** Three.js se carga solo en esta pantalla, no en el resto del sistema. */
function cargarThree(): Promise<unknown> {
  const w = window as unknown as { THREE?: unknown; __three?: Promise<unknown> };
  if (w.THREE) return Promise.resolve(w.THREE);
  w.__three ??= new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = THREE_URL;
    s.integrity = THREE_SRI;
    s.crossOrigin = "anonymous";
    s.onload = () => ok(w.THREE);
    s.onerror = () => { w.__three = undefined; s.remove(); mal(new Error("three")); };
    document.head.append(s);
  });
  return w.__three;
}

/** Lo que escribió un agente: si un renglón termina en un link, el renglón entero lo abre. */
function Aporte({ texto }: { texto: string }) {
  return texto.split("\n").filter(Boolean).map((r, i) => {
    const m = r.match(/^(.*?)\s*(https:\/\/\S+)$/);
    return m ? <p key={i}><a className="enlace" href={m[2]} target="_blank" rel="noreferrer">{m[1] || m[2]}</a> <small>{new URL(m[2]).hostname.replace(/^www\./, "")}</small></p> : <p key={i}>{r}</p>;
  });
}

const cuandoLindo = (c: string | null) => {
  if (!c) return "";
  const [f, h] = c.split(" ");
  const dia = new Date(`${f}T12:00:00Z`).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return h ? `${dia}, ${h}` : dia;
};

export default function OficinaApp({ inicial }: { inicial: Oficina }) {
  const [tareas, setTareas] = useState(inicial.tareas);
  const [lecciones, setLecciones] = useState(inicial.lecciones);
  const [area, setArea] = useState<Area | null>(null);
  const [cerca, setCerca] = useState<Area | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [lista, setLista] = useState(false);
  const [sin3d, setSin3d] = useState(false);
  const [camino, setCamino] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const mundo = useRef<Mundo | null>(null);
  const lienzo = useRef<HTMLCanvasElement>(null);
  const carteles = useRef<HTMLDivElement>(null);
  const palo = useRef<HTMLDivElement>(null);
  const corriendo = useRef(false);

  const poner = useCallback((t: Tarea | null | undefined) => {
    if (t) setTareas((l) => (l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [t, ...l]));
  }, []);

  // Una carpeta por vez: la más vieja que esté en camino y sin error.
  const enCamino = tareas.filter((t) => t.estado === "EN_CAMINO");
  const activa = [...enCamino].reverse().find((t) => !t.error) ?? null;
  const trabaja = activa ? activa.ruta[activa.paso] : null;
  const paraVos = tareas.filter((t) => t.estado === "PARA_APROBAR");
  const conError = enCamino.find((t) => t.error);

  const idActiva = activa?.id ?? null;
  const pasoActivo = activa?.paso ?? -1;
  useEffect(() => {
    if (!idActiva || corriendo.current) return;
    corriendo.current = true;
    (async () => {
      let seguir = true;
      try {
        const r = await fetch("/api/oficina/avanzar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: idActiva }) });
        const d = (await r.json()) as { error: string | null; tarea: Tarea | null };
        // La tiene otra pantalla: se espera medio minuto, no se insiste.
        if (d.error === "OCUPADA") await new Promise((ok) => setTimeout(ok, 30000));
        else if (d.error && !d.tarea?.error) { setAviso(d.error); seguir = false; }
        poner(d.tarea);
        if (d.tarea?.estado === "PARA_APROBAR") setAviso("Ya la tenés en tu pizarrón para aprobar.");
      } catch {
        setAviso("Se cortó la conexión. La carpeta quedó donde estaba: volvé a entrar para seguir.");
        seguir = false;
      }
      corriendo.current = false;
      if (seguir) setVuelta((v) => v + 1);
    })();
  }, [idActiva, pasoActivo, vuelta, poner]);

  // El mundo 3D se arma una sola vez.
  useEffect(() => {
    let vivo = true;
    cargarThree()
      .then((T) => {
        if (!vivo || !lienzo.current || !carteles.current || !palo.current) return;
        mundo.current = crearMundo(T, { lienzo: lienzo.current, carteles: carteles.current, palo: palo.current }, { abrirArea: (k: string) => { setArea(k as Area); setLista(false); }, alAcercarse: (k: string | null) => { setCerca(k as Area | null); if (k) setCamino(true); } });
        if (!mundo.current) setSin3d(true);
        setVuelta((v) => v + 1);
      })
      .catch(() => vivo && setSin3d(true));
    return () => {
      vivo = false;
      mundo.current?.destruir();
      mundo.current = null;
    };
  }, []);

  const tapado = !!area || nueva || !!abierta;
  useEffect(() => {
    const m = mundo.current;
    if (!m) return;
    m.pausa(tapado);
    m.estado({
      trabaja,
      pizarron: tareas.filter((t) => t.estado !== "EN_CAMINO").slice(0, 14).map((t) => ({ id: t.id, titulo: t.pieza?.titulo || t.pedido, foto: t.pieza ? placaDe(t, undefined, 420) : null, estado: t.estado })),
      carteles: Object.fromEntries([...AGENTES.map((a) => [a.id, { nombre: a.nombre, area: a.area, nota: trabaja === a.id ? "trabajando" : "", numero: 0 }]), ["mia", { nombre: "Tu pizarrón", area: "", nota: "", numero: paraVos.length }]]),
    });
  }, [tareas, trabaja, paraVos.length, tapado, vuelta]);

  const ir = (k: Area) => {
    setLista(false);
    if (mundo.current) mundo.current.ir(k);
    else setArea(k);
  };
  const cerrar = () => { setArea(null); setAbierta(null); setNueva(false); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && (setAbierta(null), setNueva(false), setArea(null), setLista(false));
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);

  const tareaAbierta = tareas.find((t) => t.id === abierta) ?? null;
  return (
    <div className="ofi3">
      <canvas ref={lienzo} className="lienzo" aria-label="La oficina en tres dimensiones. Con las flechas caminás; con la letra E hablás." />
      <div ref={carteles} className="carteles" aria-hidden="true" />
      <div ref={palo} className="palo"><i /></div>

      {!tapado && (
        <>
          <div className="tope">
            <Link href="/" className="bot osc">Salir</Link>
            <div className="mis">
              <b>{activa ? `${agenteDe(trabaja!)?.nombre} está con tu tarea` : paraVos.length ? `Tenés ${paraVos.length} para aprobar` : "La oficina está libre"}</b>
              {activa ? <span className="tramo">{activa.ruta.map((a, i) => <i key={i} className={i < activa.paso ? "h" : i === activa.paso ? "a" : ""} />)}</span> : <span>{paraVos.length ? "Están en tu pizarrón" : "Pedile algo al área que quieras"}</span>}
            </div>
            <button className="bot" onClick={() => setLista((v) => !v)} aria-expanded={lista}>Ir a un área</button>
          </div>
          {(lista || sin3d) && (
            <div className="lugares">
              {AGENTES.map((a) => <button key={a.id} onClick={() => ir(a.id)}><b>{a.area}</b><span>{a.nombre}{trabaja === a.id ? ", trabajando" : ""}</span></button>)}
              <button className="mia" onClick={() => ir("mia")}><b>Tu área</b><span>Pizarrón{paraVos.length ? `, ${paraVos.length} para aprobar` : ""}</span></button>
            </div>
          )}
          <div className="abajo">
            {cerca ? (
              <button className="bot pri" onClick={() => setArea(cerca)}>{cerca === "mia" ? "Mirar el pizarrón" : `Hablar con ${agenteDe(cerca)?.nombre}`}</button>
            ) : !camino && !sin3d ? <p>Tocá el piso o arrastrá el dedo para caminar. En la compu, con las flechas.</p> : null}
            <button className="bot nue" onClick={() => setNueva(true)}>Pedir una tarea</button>
          </div>
        </>
      )}

      {(aviso || conError || inicial.faltaSql || inicial.sinClave) && (
        <div className="cinta" role="status">
          <p>{inicial.faltaSql ? "Falta correr sql/oficina.sql en Supabase. Hasta entonces no se guardan tareas." : inicial.sinClave ? "Falta conectar la inteligencia artificial (ANTHROPIC_API_KEY en Vercel)." : conError ? `${agenteDe(conError.ruta[conError.paso])?.nombre} no pudo: ${conError.error}` : aviso}</p>
          {conError && !inicial.faltaSql ? <button onClick={() => poner({ ...conError, error: null })}>Probar de nuevo</button> : aviso ? <button onClick={() => setAviso(null)}>Listo</button> : null}
        </div>
      )}

      {area && area !== "mia" && <PanelAgente key={area} id={area} tareas={tareas} trabaja={trabaja === area ? activa : null} lecciones={lecciones.filter((l) => l.agente === area)} alSumar={(l) => setLecciones((x) => [l, ...x])} alBorrar={(id) => setLecciones((x) => x.filter((l) => l.id !== id))} cerrar={cerrar} />}
      {area === "mia" && <Pizarron tareas={tareas} abrir={setAbierta} pedir={() => setNueva(true)} cerrar={cerrar} />}
      {nueva && <NuevaTarea cerrar={() => setNueva(false)} lista={(t) => { poner(t); cerrar(); setAviso(null); }} />}
      {tareaAbierta && <Ficha key={tareaAbierta.id + tareaAbierta.estado} t={tareaAbierta} poner={poner} alSumar={(l) => setLecciones((x) => [l, ...x])} cerrar={() => setAbierta(null)} />}
    </div>
  );
}

function PanelAgente({ id, tareas, trabaja, lecciones, alSumar, alBorrar, cerrar }: { id: IdAgente; tareas: Tarea[]; trabaja: Tarea | null; lecciones: Oficina["lecciones"]; alSumar: (l: Oficina["lecciones"][number]) => void; alBorrar: (id: string) => void; cerrar: () => void }) {
  const a = agenteDe(id)!;
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [estudio, setEstudio] = useState<string | null>(null);
  const suyas = tareas.flatMap((t) => { const p = t.pasos.filter((x) => x.agente === id).pop(); return p ? [{ t, p }] : []; });
  const cerradas = suyas.filter((x) => x.t.estado === "APROBADA" || x.t.estado === "NO_VA");
  const derecho = cerradas.filter((x) => x.t.estado === "APROBADA" && !x.t.cambios).length;
  const sumar = async () => {
    setOcupado(true);
    const r = await ensenar(id, texto);
    setOcupado(false);
    if (r.error || !r.leccion) return setError(r.error);
    setError(null);
    setTexto("");
    alSumar(r.leccion);
  };
  const suyasDeGonzalo = lecciones.filter((l) => !/^(Aprendió|Estudió): /.test(l.texto)).length;
  const estudia = async () => {
    setOcupado(true);
    setError(null);
    const r = await queEstudie(id).catch(() => ({ error: "No se pudo. Probá de nuevo.", lecciones: undefined }));
    setOcupado(false);
    if (r.error) return setError(r.error);
    r.lecciones?.forEach(alSumar);
    setEstudio(r.lecciones?.length ? `Anotó ${r.lecciones.length === 1 ? "una cosa nueva" : "dos cosas nuevas"}.` : "Leyó las noticias y nada le pareció útil para WiiGo.");
  };
  return (
    <aside className="panel" role="dialog" aria-label={`${a.nombre}, ${a.area}`}>
      <button className="bot osc" onClick={cerrar} autoFocus>Seguir caminando</button>
      <header><h2>{a.nombre}</h2><p>{a.area}. {a.hace}</p></header>
      {trabaja && <p className="ahora">Ahora está con: «{trabaja.pedido.split("\n")[0]}»</p>}
      <section>
        <h3>Lo último que hizo</h3>
        {suyas.length ? <ul className="hizo">{suyas.slice(0, 4).map(({ t, p }) => <li key={t.id}><b>{t.pedido.split("\n")[0]}</b><Aporte texto={p.aporte} />{p.ojo && <p className="ojo">{p.ojo}</p>}</li>)}</ul> : <p className="gris">Todavía no le pasó ninguna carpeta.</p>}
      </section>
      <section className="cuaderno">
        <h3>Su cuaderno</h3>
        <ul>
          {lecciones.map((l) => <li key={l.id} className={/^(Aprendió|Estudió): /.test(l.texto) ? "" : "tuya"}><span>{l.texto}</span><button onClick={async () => { const r = await olvidar(l.id); if (r.error) setError(r.error); else alBorrar(l.id); }}>Olvidar</button></li>)}
          {a.reglas.map((r) => <li key={r}>{r}</li>)}
        </ul>
        <label htmlFor="ens">Enseñale algo</label>
        <textarea id="ens" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} placeholder="Lo va a usar desde la próxima tarea" />
        {error && <p className="mal">{error}</p>}
        <button className="bot pri" disabled={!texto.trim() || ocupado} onClick={sumar}>{ocupado ? "Anotando…" : "Anotarlo"}</button>
      </section>
      <section>
        <h3>Cómo viene mejorando</h3>
        <p><b>{suyasDeGonzalo}</b> {suyasDeGonzalo === 1 ? "lección" : "lecciones"} de tus correcciones y <b>{lecciones.length - suyasDeGonzalo}</b> que sacó por su cuenta.</p>
        <p>{cerradas.length ? <><b>{derecho} de {cerradas.length}</b> tareas aprobadas sin pedir cambios.</> : "Cuando apruebes las primeras vas a ver cuántas salen sin cambios."}</p>
        <p className="gris">Cómo se mide: {a.mide}</p>
        <p className="gris">Los lunes estudia las noticias de su tema.{estudio ? ` ${estudio}` : ""}</p>
        <button className="bot" disabled={ocupado} onClick={estudia}>{ocupado ? "Un momento…" : "Que estudie ahora"}</button>
      </section>
    </aside>
  );
}

function Pizarron({ tareas, abrir, pedir, cerrar }: { tareas: Tarea[]; abrir: (id: string) => void; pedir: () => void; cerrar: () => void }) {
  const grupos: [string, Tarea[], string][] = [
    ["Para aprobar", tareas.filter((t) => t.estado === "PARA_APROBAR"), "Nada por ahora."],
    ["En camino", tareas.filter((t) => t.estado === "EN_CAMINO"), "Ninguna carpeta dando vueltas."],
    ["Aprobadas", tareas.filter((t) => t.estado === "APROBADA").slice(0, 8), "Todavía ninguna."],
    ["No van", tareas.filter((t) => t.estado === "NO_VA").slice(0, 4), "Ninguna."],
  ];
  return (
    <div className="hoja" role="dialog" aria-label="Tu pizarrón">
      <div className="barra"><button className="bot osc" onClick={cerrar} autoFocus>Volver a la oficina</button><button className="bot pri" onClick={pedir}>Pedir una tarea</button></div>
      <h1>Tu pizarrón</h1>
      <p className="gris">Lo que no apruebes, no sale.</p>
      <div className="marco">
        {grupos.map(([n, l, vacio]) => (
          <section key={n}>
            <h2>{n}{l.length ? <i>{l.length}</i> : null}</h2>
            {l.length ? l.map((t) => (
              <button key={t.id} className={`papel ${t.estado}`} onClick={() => abrir(t.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {t.pieza && t.estado !== "EN_CAMINO" && <img src={placaDe(t, undefined, 420)} alt="" loading="lazy" />}
                <b>{t.estado !== "EN_CAMINO" && t.pieza?.titulo ? t.pieza.titulo : t.pedido.split("\n")[0]}</b>
                <small>{t.estado === "EN_CAMINO" ? `${agenteDe(t.ruta[t.paso])?.nombre}, ${t.paso + 1} de ${t.ruta.length}` : [t.pieza?.formato, cuandoLindo(t.pieza?.cuando ?? null)].filter(Boolean).join(" · ")}</small>
              </button>
            )) : <p>{vacio}</p>}
          </section>
        ))}
      </div>
    </div>
  );
}

function NuevaTarea({ cerrar, lista }: { cerrar: () => void; lista: (t: Tarea) => void }) {
  const [texto, setTexto] = useState("");
  const [area, setArea] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const mandar = async () => {
    setOcupado(true);
    const r = await pedirTarea(texto, area || undefined);
    setOcupado(false);
    if (r.error || !r.tarea) return setError(r.error ?? "No se pudo.");
    lista(r.tarea);
  };
  return (
    <div className="velo" onClick={(e) => e.target === e.currentTarget && !ocupado && cerrar()}>
      <div className="carta" role="dialog" aria-label="Pedir una tarea">
        <h2>¿Qué necesitás?</h2>
        <p className="gris">La hace el área que corresponde y te llega para aprobar. A las demás solo las consultan si hay plata, promos o algo que les toca.</p>
        <textarea autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={600} aria-label="Tu pedido" placeholder="Contalo como se lo dirías a una persona" />
        <div className="ideas">{IDEAS.map((i) => <button key={i} onClick={() => setTexto(i)}>{i}</button>)}</div>
        <label className="quien">¿Quién la hace?<select value={area} onChange={(e) => setArea(e.target.value)}><option value="">Que decidan ellos</option>{EQUIPOS.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select></label>
        {error && <p className="mal">{error}</p>}
        <div className="fila"><button className="bot pri" disabled={ocupado || texto.trim().length < 5} onClick={mandar}>{ocupado ? "Armando la carpeta…" : "Mandar a la oficina"}</button><button className="bot" disabled={ocupado} onClick={cerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function Ficha({ t, poner, alSumar, cerrar }: { t: Tarea; poner: (t: Tarea | null | undefined) => void; alSumar: (l: Oficina["lecciones"][number]) => void; cerrar: () => void }) {
  const [modo, setModo] = useState<"" | "cambio" | "no">("");
  const [quien, setQuien] = useState<IdAgente>(t.pieza ? "dis" : t.ruta[0]);
  const [texto, setTexto] = useState("");
  const [elegidas, setElegidas] = useState(t.equipo.map((_, i) => i));
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [diseno, setDiseno] = useState(t.pieza?.diseno ?? 0);
  const p = t.pieza;
  // Solo habla Control, y una vez: los avisos de cada uno quedan en su área (Gonzalo, 1/1).
  const ojos = t.pasos.filter((x) => x.agente === "con").slice(-1).filter((x) => x.ojo);
  // Sin placa (una tarea de Finanzas, por ejemplo), lo que importa es lo que contestó cada área: la última versión.
  const respuesta = t.pasos.filter((x) => x.agente !== "con" && !t.pasos.some((y) => y.agente === x.agente && y.orden > x.orden));
  const hacer = async (f: () => ReturnType<typeof aprobar>) => {
    setOcupado(true);
    setError(null);
    const r = await f().catch(() => ({ error: "No se pudo. Probá de nuevo." }) as Awaited<ReturnType<typeof aprobar>>);
    setOcupado(false);
    if (r.leccion) alSumar(r.leccion);
    if (r.aviso) return setAviso(r.aviso);
    poner(r.tarea);
    if (r.error) return setError(r.error);
    cerrar();
  };
  return (
    <div className="velo" onClick={(e) => e.target === e.currentTarget && !ocupado && cerrar()}>
      <div className="carta grande" role="dialog" aria-label={p?.titulo || t.pedido}>
        <div className="cuerpo">
          {p && (
            <div className="placas">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="placa" src={placaDe(t, diseno, 720)} alt={`${p.titulo}. ${p.bajada ?? ""}`} />
              {t.estado === "PARA_APROBAR" && <div className="opciones" role="group" aria-label="Opciones de diseño">{disenosDe(p).map((_, i) => (
                <button key={i} aria-pressed={diseno === i} aria-label={`Opción ${i + 1}`} onClick={() => setDiseno(i)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={placaDe(t, i, 420)} alt="" />
                </button>
              ))}</div>}
              <a className="bot" href={placaDe(t, diseno)} download={`WiiGo - ${p.titulo}.jpg`}>Descargar</a>
            </div>
          )}
          <div>
            {p && <p className="gris">{t.pedido.split("\n")[0]}</p>}
            <h2>{p?.titulo || t.pedido.split("\n")[0]}</h2>
            {!p && respuesta.map((x) => <div key={x.orden} className="texto"><b>{agenteDe(x.agente)?.nombre}, {agenteDe(x.agente)?.area}</b><Aporte texto={x.aporte} /></div>)}
            {p && <p className="gris">{[p.formato, cuandoLindo(p.cuando), p.producto && `${p.producto}${p.precio ? `, $${p.precio.toLocaleString("es-AR")}` : ""}`].filter(Boolean).join(" · ")}</p>}
            {p?.texto && <p className="texto">{p.texto}</p>}
            {!!p?.guion?.length && <><h3 className="tomas">Cómo se filma</h3><ol className="guion">{p.guion.map((g, i) => <li key={i}>{g}</li>)}</ol></>}
          </div>
        </div>
        {ojos.map((x) => <p key={x.orden} className="ojo"><b>{agenteDe(x.agente)?.nombre}:</b> {x.ojo}</p>)}
        <details open={t.estado === "EN_CAMINO"}><summary>Por dónde pasó</summary><ol className="pasos">{t.pasos.map((x) => <li key={x.orden}><b>{agenteDe(x.agente)?.nombre}, {agenteDe(x.agente)?.area}</b><Aporte texto={x.aporte} /></li>)}</ol></details>
        {t.equipo.length > 0 && t.estado !== "NO_VA" && (
          <fieldset disabled={t.estado !== "PARA_APROBAR"}>
            <legend>Tareas para el equipo</legend>
            {t.equipo.map((x, i) => <label key={i}><input type="checkbox" checked={elegidas.includes(i)} onChange={() => setElegidas((l) => (l.includes(i) ? l.filter((n) => n !== i) : [...l, i]))} /> <span>{x.titulo} <small>({x.para}{x.cuando ? `, ${cuandoLindo(x.cuando)}` : ""})</small></span></label>)}
          </fieldset>
        )}
        {error && <p className="mal">{error}</p>}
        {aviso && <div className="ojo"><p>{aviso} ¿La aprobás igual?</p><div className="fila"><button className="bot pri" disabled={ocupado} onClick={() => hacer(() => aprobar(t.id, elegidas, diseno, true))}>Aprobar igual</button><button className="bot" onClick={() => { setAviso(null); setModo("cambio"); setQuien("con"); setTexto(aviso); }}>Que la corrijan</button></div></div>}
        {t.estado === "PARA_APROBAR" && !aviso && (modo ? (
          <div className="pide">
            {modo === "cambio" && <label>¿A quién?<select value={quien} onChange={(e) => setQuien(e.target.value as IdAgente)}>{AGENTES.map((a) => <option key={a.id} value={a.id}>{a.nombre}, {a.area}</option>)}</select></label>}
            <label>{modo === "cambio" ? "¿Qué le cambiás?" : "¿Por qué no va? Así aprenden (opcional)"}<textarea autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} /></label>
            <div className="fila"><button className="bot pri" disabled={ocupado || (modo === "cambio" && !texto.trim())} onClick={() => hacer(() => (modo === "cambio" ? pedirCambio(t.id, quien, texto) : noVa(t.id, texto)))}>{ocupado ? "Un segundo…" : modo === "cambio" ? "Pedir el cambio" : "No va"}</button><button className="bot" disabled={ocupado} onClick={() => setModo("")}>Volver</button></div>
          </div>
        ) : (
          <div className="decide"><button className="bot pri" disabled={ocupado} onClick={() => hacer(() => aprobar(t.id, elegidas, diseno))}>{ocupado ? "Un segundo…" : "Aprobar"}</button><button className="bot" disabled={ocupado} onClick={() => setModo("cambio")}>Cambiar</button><button className="bot" disabled={ocupado} onClick={() => setModo("no")}>No va</button></div>
        ))}
        {t.estado === "APROBADA" && p?.texto && <div className="fila"><button className="bot pri" onClick={async () => { await navigator.clipboard.writeText([p.texto, ...(p.guion?.length ? ["", "Cómo se filma:", ...p.guion.map((g, i) => `${i + 1}. ${g}`)] : [])].join("\n")).catch(() => {}); setCopiado(true); }}>{copiado ? "Copiado" : "Copiar el texto"}</button></div>}
        <button className="cer" disabled={ocupado} onClick={cerrar}>Cerrar</button>
      </div>
    </div>
  );
}
