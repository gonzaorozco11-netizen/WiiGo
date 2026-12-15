"use client";

// Deportistas WiiGo en la pantalla asesora (Gonzalo, 2026-12-04). Maqueta
// aprobada: https://claude.ai/artifact/VKNhqjzhsPuXmfvycXdVxm
// - En el inicio, la tarjeta de profesionales se parte en dos: Nutricionistas |
//   Deportistas WiiGo (MediaTarjetaDeportistas).
// - «Deportistas WiiGo»: todos con su foto, filtrados por deporte (ListaDeportistas).
// - La ficha (FichaDeportista): foto, frase, su nutricionista, Instagram con QR,
//   el marcador (sale solo de las carreras), sus carreras con foto (se tocan y
//   se ven grandes) y lo que usa, con la foto del catálogo.
// Pensado para la Joog (1280 × 720, placa débil): sin desenfoques ni sombras
// grandes, y todo entra sin deslizar salvo la fila de carreras si son muchas.
import { useMemo, useState, type ReactNode } from "react";
import { bricolage } from "@/app/fuentes/asesor";
import { MAX_PRODUCTOS_GRUPO, diasParaCarrera, esPorKm, km, marcador, nombreCompleto, type DeportistaPublico } from "@/lib/deportistas";

/** «carrera(s)» para los corredores, «competencia(s)» para los demás (judo, 12/12). */
function palabras(idioma: Idioma, porKm: boolean) {
  return porKm
    ? {
        una: tx(idioma, "carrera", "race", "prova"),
        varias: tx(idioma, "carreras", "races", "provas"),
        sus: tx(idioma, "Sus carreras", "Races", "Suas provas"),
        proxima: tx(idioma, "Próxima carrera", "Next race", "Próxima prova"),
        enCarrera: tx(idioma, "En carrera", "During races", "Na prova"),
        antes: tx(idioma, "Antes de la carrera", "Before racing", "Antes da prova"),
      }
    : {
        una: tx(idioma, "competencia", "competition", "competição"),
        varias: tx(idioma, "competencias", "competitions", "competições"),
        sus: tx(idioma, "Sus competencias", "Competitions", "Suas competições"),
        proxima: tx(idioma, "Próxima competencia", "Next competition", "Próxima competição"),
        enCarrera: tx(idioma, "En competencia", "When competing", "Na competição"),
        antes: tx(idioma, "Día a día", "Day to day", "Dia a dia"),
      };
}

const titular = bricolage;
const BOSQUE = "#22301f";
const CREMA = "#f5efe3";
const NARANJA = "#e8743b";
const BORDE = "#e7dfcf";
const GRIS = "#5d6a55";

type Idioma = "es" | "en" | "pt";
const tx = (idioma: Idioma, es: string, en: string, pt: string) => (idioma === "en" ? en : idioma === "pt" ? pt : es);

export type NutriEnFicha = { id_profesional: string; nombre: string; foto: string | null };

/** El circulito con su cara: la foto agrandada y centrada en el punto de foco (su cara), no la foto entera achicada. */
function Cara({ d, tam, borde }: { d: DeportistaPublico; tam: number; borde: string }) {
  // Con la foto al 300 %, «28 %» en CSS no centra el punto 28 % de la foto: hay que convertirlo.
  // Si la cara está a un costado (Celeste, 15/12), sin esto el círculo mostraba el casco.
  const [fx = "50%", fy = "30%"] = (d.foto_foco ?? "50% 30%").split(" ");
  const x = Math.min(100, Math.max(0, ((parseFloat(fx) / 100) * 3 - 0.5) / 2 * 100));
  return (
    <span
      className="rounded-full overflow-hidden shrink-0 grid place-items-center text-white font-extrabold"
      style={{
        width: tam,
        height: tam,
        backgroundColor: "#3b4a33",
        boxShadow: `0 0 0 3px ${borde}`,
        ...(d.foto ? { backgroundImage: `url(${d.foto})`, backgroundSize: "300% auto", backgroundPosition: `${x}% ${fy}` } : {}),
      }}
    >
      {!d.foto && `${d.nombre.charAt(0)}${(d.apellido ?? "").charAt(0)}`.toUpperCase()}
    </span>
  );
}

/** La mitad derecha de la tarjeta del inicio. */
export function MediaTarjetaDeportistas({ deportistas, idioma, onAbrir }: { deportistas: DeportistaPublico[]; idioma: Idioma; onAbrir: () => void }) {
  // Pensada para 100 deportistas (meta de Gonzalo, 15/12): siempre 3 caras como máximo
  // (los 3 últimos en sumarse, así el nuevo se ve) y un circulito «+N» con el resto.
  // Sin «Amateurs de Mendoza»: no hacía falta y no entraba.
  // La lista viene por orden de carga: los últimos son los más nuevos.
  const caras = deportistas.slice(-3).reverse();
  const resto = deportistas.length - caras.length;
  const muchos = caras.length + (resto > 0 ? 1 : 0) > 2;
  const tam = muchos ? 42 : 50;
  return (
    <button onClick={onAbrir} className="relative rounded-[24px] px-4 py-4 text-left flex flex-col justify-center min-w-0" style={{ background: BOSQUE, color: CREMA }}>
      <span className="absolute -top-2 right-4 rounded-md px-2 py-0.5 text-[10.5px] font-extrabold tracking-wide text-white" style={{ background: NARANJA }}>
        {tx(idioma, "NUEVO", "NEW", "NOVO")}
      </span>
      <span className={`${titular.className} block font-extrabold text-[19px] xl:text-[22px] tracking-[-.01em] leading-tight mb-2.5`}>Deportistas WiiGo</span>
      <span className="flex items-center gap-3 min-w-0">
        {/* Con 3 o más círculos se achican y se pisan más: con 50 px el botón no entraba (15/12). */}
        <span className={`flex shrink-0 ${muchos ? "pl-4" : "pl-2.5"}`}>
          {caras.map((d) => (
            <span key={d.id_deportista} className={muchos ? "-ml-4" : "-ml-2.5"}>
              <Cara d={d} tam={tam} borde={BOSQUE} />
            </span>
          ))}
          {resto > 0 && (
            <span className={muchos ? "-ml-4" : "-ml-2.5"}>
              <span
                className="rounded-full grid place-items-center font-extrabold text-[14px]"
                style={{ width: tam, height: tam, background: "#3b4a33", color: CREMA, boxShadow: `0 0 0 3px ${BOSQUE}` }}
              >
                +{resto}
              </span>
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="inline-block whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-extrabold text-white" style={{ background: NARANJA }}>
            {deportistas.length === 1 ? tx(idioma, "Conocelo", "Meet them", "Conheça") : tx(idioma, "Conocelos", "Meet them", "Conheça")} →
          </span>
        </span>
      </span>
    </button>
  );
}

/** Todos los deportistas, filtrados por deporte. */
export function ListaDeportistas({ deportistas, idioma, barra, onAbrir }: { deportistas: DeportistaPublico[]; idioma: Idioma; barra: ReactNode; onAbrir: (id: string) => void }) {
  const [deporte, setDeporte] = useState<string | null>(null);
  const deportes = useMemo(() => [...new Set(deportistas.map((d) => d.deporte))].sort(), [deportistas]);
  const lista = deporte ? deportistas.filter((d) => d.deporte === deporte) : deportistas;
  return (
    <div className="flex-1 flex flex-col min-h-0">
      {barra}
      <div className="flex-1 min-h-0 overflow-y-auto px-8 pt-4 pb-8 w-full max-w-6xl mx-auto">
        <h2 className={`${titular.className} font-extrabold tracking-[-.02em] text-[clamp(26px,3vw,40px)] leading-tight`} style={{ color: BOSQUE }}>
          Deportistas WiiGo
        </h2>
        <p className="text-[15px] mt-1" style={{ color: GRIS }}>
          {tx(idioma, "Amateurs de Mendoza. Mirá sus carreras y lo que usan.", "Amateur athletes from Mendoza. See their races and what they use.", "Atletas amadores de Mendoza. Veja suas provas e o que usam.")}
        </p>
        {deportes.length > 1 && (
          <div className="flex flex-wrap gap-2 mt-4">
            {[null, ...deportes].map((dep) => {
              const on = deporte === dep;
              return (
                <button
                  key={dep ?? "todos"}
                  onClick={() => setDeporte(dep)}
                  className="rounded-full border px-4 py-2 text-[14px] font-bold"
                  style={on ? { background: BOSQUE, borderColor: BOSQUE, color: CREMA } : { background: "#fff", borderColor: BORDE, color: BOSQUE }}
                >
                  {dep ? dep.charAt(0) + dep.slice(1).toLowerCase() : tx(idioma, "Todos", "All", "Todos")}
                </button>
              );
            })}
          </div>
        )}
        <div className="grid grid-cols-4 gap-4 mt-5">
          {lista.map((d) => {
            const m = marcador(d.carreras);
            const w = palabras(idioma, esPorKm(d.carreras));
            return (
              <button
                key={d.id_deportista}
                onClick={() => onAbrir(d.id_deportista)}
                className="relative rounded-[20px] overflow-hidden text-left"
                style={{ background: BOSQUE, height: "min(440px, calc(100vh - 260px))", minHeight: 260 }}
              >
                {d.foto && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.foto} alt="" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: d.foto_foco ?? "50% 30%" }} />
                )}
                <span className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(15,20,12,.92) 100%)" }} />
                <span className="absolute left-4 right-4 bottom-4 grid gap-0.5 text-white">
                  <span className="text-[12px] font-bold tracking-[.14em]" style={{ color: "#f3b48c" }}>
                    {d.deporte}
                  </span>
                  <span className={`${titular.className} font-extrabold text-[26px] leading-[1.05]`}>{nombreCompleto(d)}</span>
                  {m.carreras > 0 && (
                    <span className="text-[14px] opacity-85">
                      {m.carreras} {m.carreras === 1 ? w.una : w.varias}
                      {m.masLarga ? ` · ${tx(idioma, "hasta", "up to", "até")} ${km(m.masLarga)}` : ""}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** La ficha del deportista. */
export function FichaDeportista({
  d,
  idioma,
  barra,
  nutri,
  qrInstagram,
  onNutri,
}: {
  d: DeportistaPublico;
  idioma: Idioma;
  barra: ReactNode;
  nutri: NutriEnFicha | null;
  qrInstagram: string | null;
  onNutri: (id: string) => void;
}) {
  const [ampliada, setAmpliada] = useState<string | null>(null);
  const m = marcador(d.carreras);
  const porKm = esPorKm(d.carreras);
  const w = palabras(idioma, porKm);
  const faltan = d.proxima_nombre ? diasParaCarrera(d.proxima_fecha) : null;
  const carreraAmpliada = d.carreras.find((c) => c.id_carrera === ampliada) ?? null;
  const enCarrera = d.productos.filter((p) => p.grupo === "CARRERA").slice(0, MAX_PRODUCTOS_GRUPO);
  const enElDia = d.productos.filter((p) => p.grupo === "DIA").slice(0, MAX_PRODUCTOS_GRUPO);
  const numeros = [
    { n: String(m.carreras), t: w.varias },
    porKm && m.ultras > 0 ? { n: String(m.ultras), t: tx(idioma, "ultras", "ultras", "ultras") } : null,
    porKm && m.masLarga ? { n: km(m.masLarga), t: tx(idioma, "la más larga", "longest", "a mais longa") } : null,
    !porKm && m.sedes > 1 ? { n: String(m.sedes), t: tx(idioma, "ciudades", "cities", "cidades") } : null,
    d.edad !== null ? { n: String(d.edad), t: tx(idioma, "años", "years old", "anos") } : null,
  ].filter(Boolean) as { n: string; t: string }[];

  const grupo = (titulo: string, lista: typeof enCarrera) =>
    lista.length > 0 && (
      <div className="min-w-0">
        <h3 className={`${titular.className} font-bold text-[19px] mb-2`} style={{ color: BOSQUE }}>
          {titulo}
        </h3>
        <div className="grid grid-cols-2 gap-2">
          {lista.map((p) => (
            <div key={p.id} className="flex items-center gap-2.5 rounded-xl bg-white px-2 py-1.5 min-w-0" style={{ border: `1px solid ${BORDE}`, height: 60 }}>
              <span className="w-12 h-12 shrink-0">
                {p.imagen && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.imagen} alt="" className="w-full h-full object-contain" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-bold leading-tight truncate" style={{ color: BOSQUE }}>
                  {p.nombre}
                </span>
                {p.cuando && (
                  <span className="block text-[12.5px] font-semibold truncate" style={{ color: "#c55a24" }}>
                    {p.cuando}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
    );

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {barra}
      {/* pt-5: con pt-3 el recuadro de la próxima carrera quedaba pegado a los idiomas (arriba a la derecha). */}
      <div className="flex-1 min-h-0 grid grid-cols-[360px_minmax(0,1fr)] gap-6 px-6 pt-5 pb-5">
        {/* Izquierda: él */}
        <div className="relative rounded-[22px] overflow-hidden min-h-0" style={{ background: BOSQUE }}>
          {d.foto && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={d.foto} alt="" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: d.foto_foco ?? "50% 30%" }} />
          )}
          <span className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 35%, rgba(20,26,17,.9) 62%, rgba(20,26,17,.97) 100%)" }} />
          <div className="absolute left-0 right-0 bottom-0 p-5 grid gap-2.5 text-white">
            <p className="text-[12.5px] font-bold tracking-[.16em]" style={{ color: "#f3b48c" }}>
              {[d.deporte, d.linea?.split("·")[0]?.trim().toUpperCase()].filter(Boolean).join(" · ")}
            </p>
            <p className={`${titular.className} font-extrabold text-[40px] leading-[.98] tracking-[-.02em]`}>{nombreCompleto(d)}</p>
            {d.frase && <p className="text-[15.5px] leading-snug opacity-95">«{d.frase}»</p>}
            {/* El team va acá y no en la historia de Instagram: cambian de team (Gonzalo, 4/12). */}
            {d.team && (
              <p className="text-[13.5px] opacity-80">
                {tx(idioma, "Entrena con", "Trains with", "Treina com")} {d.team}
              </p>
            )}
            {nutri && (
              <button
                onClick={() => onNutri(nutri.id_profesional)}
                className="flex items-center gap-2.5 rounded-[14px] px-2 py-2 text-left"
                style={{ background: "rgba(245,239,227,.14)", border: "1px solid rgba(245,239,227,.3)" }}
              >
                <span className="w-11 h-11 rounded-full overflow-hidden shrink-0 bg-white/20">
                  {nutri.foto && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={nutri.foto} alt="" className="w-full h-full object-cover object-top" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold tracking-[.08em] uppercase" style={{ color: "#f3b48c" }}>
                    {tx(idioma, "Su nutricionista", "Nutritionist", "Sua nutricionista")}
                  </span>
                  <span className="block text-[15px] font-bold truncate">{nutri.nombre}</span>
                </span>
                <span className="rounded-full px-2.5 py-1 text-[13px] font-extrabold text-white shrink-0" style={{ background: NARANJA }}>
                  {tx(idioma, "Ver", "See", "Ver")} →
                </span>
              </button>
            )}
            {d.instagram && (
              <div className="flex items-center gap-3 rounded-[14px] px-2.5 py-2" style={{ background: CREMA, color: BOSQUE }}>
                {qrInstagram && <span className="w-[60px] h-[60px] shrink-0 [&_svg]:w-full [&_svg]:h-full" dangerouslySetInnerHTML={{ __html: qrInstagram }} />}
                <span className="min-w-0">
                  <span className={`${titular.className} block font-extrabold text-[18px] truncate`}>@{d.instagram}</span>
                  <span className="block text-[13px]" style={{ color: GRIS }}>
                    {tx(idioma, "Escaneá y seguilo", "Scan to follow", "Escaneie e siga")}
                  </span>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Derecha: números, carreras y lo que usa */}
        <div className="min-h-0 min-w-0 flex flex-col justify-between gap-4">
          {(numeros.length > 0 || faltan !== null) && (
            <div className="flex gap-3 min-w-0">
              {numeros.length > 0 && (
                <div className="flex-1 min-w-0 grid rounded-2xl bg-white" style={{ gridTemplateColumns: `repeat(${numeros.length}, minmax(0,1fr))`, border: `1px solid ${BORDE}` }}>
                  {numeros.map((x, i) => (
                    <div key={x.t} className="px-3.5 py-2.5 min-w-0" style={i ? { borderLeft: `1px solid ${BORDE}` } : undefined}>
                      <b className={`${titular.className} block font-extrabold text-[32px] leading-none`} style={{ color: BOSQUE }}>
                        {x.n}
                      </b>
                      <span className="text-[13px]" style={{ color: GRIS }}>
                        {x.t}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {/* La próxima carrera con cuenta regresiva: se esconde sola cuando pasa la fecha. */}
              {faltan !== null && (
                <div className="flex items-center gap-3 rounded-2xl px-4 py-2 shrink-0 max-w-[330px]" style={{ background: BOSQUE, color: CREMA }}>
                  <span className="text-center">
                    <b className={`${titular.className} block font-extrabold text-[34px] leading-none`} style={{ color: NARANJA }} suppressHydrationWarning>
                      {faltan}
                    </b>
                    <span className="text-[11px] font-bold tracking-[.12em]">{faltan === 1 ? tx(idioma, "DÍA", "DAY", "DIA") : tx(idioma, "DÍAS", "DAYS", "DIAS")}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] font-bold tracking-[.1em] uppercase opacity-75">{w.proxima}</span>
                    <span className="block text-[15px] font-bold leading-tight truncate">{d.proxima_nombre}</span>
                    {d.proxima_lugar && <span className="block text-[12.5px] opacity-80 truncate">{d.proxima_lugar}</span>}
                  </span>
                </div>
              )}
            </div>
          )}

          {d.carreras.length > 0 && (
            <div className="min-w-0">
              <h3 className={`${titular.className} font-bold text-[20px] mb-2`} style={{ color: BOSQUE }}>
                {w.sus}{" "}
                <small className="text-[13.5px] font-medium ml-1" style={{ color: GRIS }}>
                  {tx(idioma, "Tocá una para verla en grande", "Tap one to see it big", "Toque para ver em grande")}
                </small>
              </h3>
              <div className="grid grid-flow-col auto-cols-[calc((100%_-_50px)/6)] gap-2.5 overflow-x-auto pb-1">
                {d.carreras.map((c) => (
                  <button key={c.id_carrera} onClick={() => c.foto && setAmpliada(c.id_carrera)} className="relative aspect-[3/4] rounded-[14px] overflow-hidden text-left" style={{ background: BOSQUE }}>
                    {c.foto && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.foto} alt="" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: c.foto_foco ?? "50% 40%" }} />
                    )}
                    <span className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 45%, rgba(15,20,12,.9) 100%)" }} />
                    {c.km || c.categoria ? (
                      <span
                        className={`${titular.className} absolute top-2 left-2 rounded-lg px-2 py-0.5 font-extrabold text-white whitespace-nowrap`}
                        style={{ background: NARANJA, fontSize: c.km ? 15 : 12.5 }}
                      >
                        {c.km ? km(c.km) : c.categoria}
                      </span>
                    ) : null}
                    <span className="absolute left-2.5 right-2 bottom-2 grid text-white">
                      <b className="text-[13px] leading-tight line-clamp-2">{c.nombre}</b>
                      <span className="text-[11.5px] opacity-85 truncate">{[c.lugar?.split(",")[0], c.anio].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {(enCarrera.length > 0 || enElDia.length > 0) && (
            <div className="grid grid-cols-2 gap-5">
              {grupo(w.enCarrera, enCarrera)}
              {grupo(w.antes, enElDia)}
            </div>
          )}
        </div>
      </div>

      {/* La foto de una carrera, grande. Se cierra tocando en cualquier lado. */}
      {carreraAmpliada?.foto && (
        <button onClick={() => setAmpliada(null)} className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3" style={{ background: "rgba(15,20,12,.96)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={carreraAmpliada.foto} alt="" className="max-h-[80vh] max-w-[90vw] object-contain rounded-2xl" />
          <span className="flex items-center gap-4 text-[16px]" style={{ color: CREMA }}>
            <b className={`${titular.className} text-[20px]`}>
              {carreraAmpliada.nombre} {carreraAmpliada.km ? km(carreraAmpliada.km) : (carreraAmpliada.categoria ?? "")}
            </b>
            <span>{[carreraAmpliada.lugar, carreraAmpliada.anio].filter(Boolean).join(" · ")}</span>
            <span className="rounded-full px-4 py-2 font-bold text-white" style={{ background: NARANJA }}>
              {tx(idioma, "Cerrar", "Close", "Fechar")} ✕
            </span>
          </span>
        </button>
      )}
    </div>
  );
}

/** En la ficha de la nutricionista: los deportistas que acompaña. */
export function DeportistasQueAcompana({ deportistas, idioma, onAbrir }: { deportistas: DeportistaPublico[]; idioma: Idioma; onAbrir: (id: string) => void }) {
  if (deportistas.length === 0) return null;
  return (
    <div className="rounded-xl p-3 flex flex-col gap-2" style={{ background: "#f0f2ec" }}>
      <p className="text-[11px] font-extrabold uppercase tracking-[.12em]" style={{ color: "#646759" }}>
        {tx(idioma, "Deportistas que acompaña", "Athletes she supports", "Atletas que acompanha")}
      </p>
      <div className="flex flex-wrap gap-2">
        {deportistas.map((d) => (
          <button key={d.id_deportista} onClick={() => onAbrir(d.id_deportista)} className="flex items-center gap-2 rounded-full bg-white pl-1 pr-3 py-1">
            <Cara d={d} tam={30} borde="#fff" />
            <span className="text-[12px] font-bold" style={{ color: BOSQUE }}>
              {nombreCompleto(d)} · {d.deporte.charAt(0) + d.deporte.slice(1).toLowerCase()}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
