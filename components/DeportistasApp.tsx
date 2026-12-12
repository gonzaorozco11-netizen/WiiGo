"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  crearDeportista,
  guardarDeportista,
  publicarDeportista,
  bajaDeportista,
  subirFotoDeportista,
  cambiarFotoDeportista,
  guardarCarrera,
  borrarCarrera,
  agregarProductoDeportista,
  quitarProductoDeportista,
  type DatosDeportista,
  type DatosCarrera,
} from "@/app/(app)/deportistas/actions";
import { MAX_LETRAS_DEPORTE, MAX_PRODUCTOS_GRUPO, edadDe, esPorKm, km, marcador, nombreCompleto, textosDeporte, type CarreraDeportista, type DeportistaCompleto } from "@/lib/deportistas";

// Base de Datos → Deportistas (Gonzalo, 2026-12-04). Se carga todo acá: datos,
// foto, carreras con su foto y lo que usa de WiiGo. Lo que se publica sale en la
// pantalla asesora («Deportistas WiiGo» en el inicio).

type Opcion = { id: string; nombre: string };
type ProductoCatalogo = { id: string; nombre: string; imagen: string | null };

const caja = "rounded-2xl border border-neutral-200 bg-white";
const campo = "rounded-lg border border-neutral-300 px-3 py-2 text-sm w-full";
const etiqueta = "block text-xs font-semibold text-neutral-600 mb-1";
const botonPri = "rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40";
const botonSec = "rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-40";

/** Achica la foto en el navegador (1600 px de lado mayor) antes de subirla: las del celular pesan mucho y la pantalla del local es lenta. */
async function achicar(archivo: File, lado = 1600): Promise<File> {
  try {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * escala);
    c.height = Math.round(bmp.height * escala);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    return blob ? new File([blob], "foto.jpg", { type: "image/jpeg" }) : archivo;
  } catch {
    return archivo;
  }
}

async function subir(archivo: File): Promise<{ url?: string; error?: string }> {
  const fd = new FormData();
  fd.append("archivo", await achicar(archivo));
  return subirFotoDeportista(fd);
}

function datosDe(d: DeportistaCompleto | null): DatosDeportista {
  return {
    nombre: d?.nombre ?? "",
    apellido: d?.apellido ?? "",
    deporte: d?.deporte ?? "",
    frase: d?.frase ?? "",
    linea: d?.linea ?? "",
    chip_1: d?.chip_1 ?? "",
    chip_2: d?.chip_2 ?? "",
    chip_3: d?.chip_3 ?? "",
    instagram: d?.instagram ?? "",
    team: d?.team ?? "",
    fecha_nacimiento: d?.fecha_nacimiento ?? "",
    id_profesional: d?.id_profesional ?? "",
    foto_foco: d?.foto_foco ?? "",
    proxima_nombre: d?.proxima_nombre ?? "",
    proxima_lugar: d?.proxima_lugar ?? "",
    proxima_fecha: d?.proxima_fecha ?? "",
  };
}

export default function DeportistasApp({
  deportistas,
  profesionales,
  productos,
  faltaSql,
}: {
  deportistas: DeportistaCompleto[];
  profesionales: Opcion[];
  productos: ProductoCatalogo[];
  faltaSql: boolean;
}) {
  const [abierto, setAbierto] = useState<string | null>(deportistas[0]?.id_deportista ?? null);
  const [nuevo, setNuevo] = useState(deportistas.length === 0);
  const actual = deportistas.find((d) => d.id_deportista === abierto) ?? null;
  const deportes = useMemo(() => [...new Set(deportistas.map((d) => d.deporte))].sort(), [deportistas]);
  const publicados = deportistas.filter((d) => d.publicado).length;

  return (
    <div className="max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Deportistas</h1>
          <p className="text-sm text-neutral-500 mt-1 max-w-prose">
            Los deportistas amateurs que salen en la pantalla del local, en «Deportistas WiiGo»: su foto, sus carreras y lo que usan. Se ven cuando los publicás.
          </p>
        </div>
        <span className="text-sm text-neutral-500">
          {publicados} publicados · {deportistas.length - publicados} sin publicar
        </span>
      </div>

      {faltaSql && (
        <p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Falta correr sql/deportistas.sql en Supabase. Hasta entonces no se puede cargar nada.
        </p>
      )}

      <div className="flex flex-wrap gap-3 mb-6">
        {deportistas.map((d) => (
          <button
            key={d.id_deportista}
            type="button"
            onClick={() => {
              setAbierto(d.id_deportista);
              setNuevo(false);
            }}
            className={`${caja} flex items-center gap-3 pl-2 pr-4 py-2 text-left ${abierto === d.id_deportista && !nuevo ? "ring-2 ring-neutral-900" : ""}`}
          >
            <span className="w-12 h-12 rounded-full overflow-hidden bg-neutral-100 shrink-0">
              {d.foto && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.foto} alt="" className="w-full h-full object-cover" style={{ objectPosition: d.foto_foco ?? "50% 30%" }} />
              )}
            </span>
            <span>
              <span className="block text-sm font-bold text-neutral-900">{nombreCompleto(d)}</span>
              <span className="block text-xs text-neutral-500">
                {d.deporte} · {d.publicado ? <b className="text-emerald-700">Publicado</b> : "Sin publicar"}
              </span>
            </span>
          </button>
        ))}
        {!faltaSql && (
          <button type="button" onClick={() => setNuevo(true)} className="rounded-2xl border-2 border-dashed border-neutral-300 px-5 py-3 text-sm font-bold text-neutral-700 hover:border-neutral-400">
            + Sumar deportista
          </button>
        )}
      </div>

      {nuevo && !faltaSql ? (
        <Alta deportes={deportes} onCreado={(id) => { setAbierto(id); setNuevo(false); }} onCancelar={deportistas.length ? () => setNuevo(false) : undefined} />
      ) : actual ? (
        <Editor key={actual.id_deportista} d={actual} deportes={deportes} profesionales={profesionales} productos={productos} />
      ) : null}
    </div>
  );
}

function Alta({ deportes, onCreado, onCancelar }: { deportes: string[]; onCreado: (id: string) => void; onCancelar?: () => void }) {
  const router = useRouter();
  const [datos, setDatos] = useState(datosDe(null));
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();
  return (
    <div className={`${caja} p-5 max-w-xl`}>
      <h2 className="text-lg font-bold text-neutral-900 mb-1">Sumar un deportista</h2>
      <p className="text-sm text-neutral-500 mb-4">Empezá por el nombre y el deporte. Después cargás la foto, las carreras y lo que usa.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          <span className={etiqueta}>Nombre</span>
          <input className={campo} value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} />
        </label>
        <label>
          <span className={etiqueta}>Apellido</span>
          <input className={campo} value={datos.apellido} onChange={(e) => setDatos({ ...datos, apellido: e.target.value })} />
        </label>
        <CampoDeporte valor={datos.deporte} deportes={deportes} onCambio={(v) => setDatos({ ...datos, deporte: v })} />
      </div>
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button
          type="button"
          className={botonPri}
          disabled={pendiente}
          onClick={() =>
            empezar(async () => {
              setError(null);
              const r = await crearDeportista(datos);
              if (r.error || !r.id) return setError(r.error ?? "No se pudo crear.");
              router.refresh();
              onCreado(r.id);
            })
          }
        >
          {pendiente ? "Creando…" : "Crear y seguir"}
        </button>
        {onCancelar && (
          <button type="button" className={botonSec} onClick={onCancelar}>
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}

function CampoDeporte({ valor, deportes, onCambio }: { valor: string; deportes: string[]; onCambio: (v: string) => void }) {
  return (
    <label>
      <span className={etiqueta}>
        Deporte <span className="font-normal text-neutral-400">(hasta {MAX_LETRAS_DEPORTE} letras)</span>
      </span>
      <input
        className={`${campo} uppercase`}
        list="deportes-cargados"
        maxLength={MAX_LETRAS_DEPORTE}
        placeholder="ULTRA TRAIL, JUDO…"
        value={valor}
        onChange={(e) => onCambio(e.target.value.toUpperCase())}
      />
      <datalist id="deportes-cargados">
        {deportes.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
    </label>
  );
}

/** La foto con su punto de foco: se toca dónde está la cara y así se recorta sin cortarlo. */
function FotoConFoco({ url, foco, onFoco, alto = "h-72" }: { url: string; foco: string | null; onFoco: (f: string) => void; alto?: string }) {
  const [x, y] = (foco ?? "50% 30%").split(" ").map((v) => parseInt(v, 10));
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className={`relative w-full ${alto} rounded-xl overflow-hidden bg-neutral-900 cursor-crosshair`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = Math.round(((e.clientX - r.left) / r.width) * 100);
          const py = Math.round(((e.clientY - r.top) / r.height) * 100);
          onFoco(`${Math.min(100, Math.max(0, px))}% ${Math.min(100, Math.max(0, py))}%`);
        }}
        title="Tocá dónde está su cara"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="w-full h-full object-contain" />
        <span className="absolute w-6 h-6 -ml-3 -mt-3 rounded-full border-[3px] border-white shadow" style={{ left: `${x}%`, top: `${y}%`, background: "rgba(232,116,59,.6)" }} />
      </button>
      <p className="text-xs text-neutral-500">Tocá la foto donde está su cara: así las miniaturas lo muestran a él y no el fondo.</p>
    </div>
  );
}

function Editor({ d, deportes, profesionales, productos }: { d: DeportistaCompleto; deportes: string[]; profesionales: Opcion[]; productos: ProductoCatalogo[] }) {
  const router = useRouter();
  const [datos, setDatos] = useState(datosDe(d));
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();
  const cambio = (campo: keyof DatosDeportista) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDatos({ ...datos, [campo]: e.target.value });
  const m = marcador(d.carreras);
  const edad = edadDe(d.fecha_nacimiento);

  const hacer = (f: () => Promise<{ error: string | null }>, mensaje?: string) => {
    setError(null);
    setOk(null);
    empezar(async () => {
      const r = await f();
      if (r.error) return setError(r.error);
      if (mensaje) setOk(mensaje);
      router.refresh();
    });
  };

  async function fotoPrincipal(archivo: File | undefined) {
    if (!archivo) return;
    setError(null);
    const r = await subir(archivo);
    if (r.error || !r.url) return setError(r.error ?? "No se pudo subir.");
    hacer(() => cambiarFotoDeportista(d.id_deportista, r.url!, "50% 30%"), "Foto cargada. Tocala donde está su cara.");
  }

  return (
    <div className="grid gap-5">
      {/* Arriba: publicar, historia y el resumen */}
      <div className={`${caja} p-4 flex flex-wrap items-center gap-3`}>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${d.publicado ? "bg-emerald-50 text-emerald-700" : "bg-neutral-100 text-neutral-600"}`}>
          {d.publicado ? "Publicado: sale en la pantalla" : "Sin publicar: todavía no sale"}
        </span>
        <span className="text-sm text-neutral-500">
          {m.carreras} {textosDeporte(esPorKm(d.carreras)).varias}
          {m.ultras ? ` · ${m.ultras} ultras` : ""}
          {m.masLarga ? ` · la más larga ${km(m.masLarga)}` : ""}
          {edad !== null ? ` · ${edad} años` : ""}
        </span>
        <span className="flex-1" />
        <Link href={`/deportistas/${d.id_deportista}/historia`} className={botonSec}>
          Historia de Instagram
        </Link>
        <button type="button" className={d.publicado ? botonSec : botonPri} disabled={pendiente} onClick={() => hacer(() => publicarDeportista(d.id_deportista, !d.publicado))}>
          {d.publicado ? "Sacar de la pantalla" : "Publicar"}
        </button>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {ok && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{ok}</p>}

      <div className="grid lg:grid-cols-[340px_minmax(0,1fr)] gap-5 items-start">
        {/* Foto principal */}
        <div className={`${caja} p-4 grid gap-3`}>
          <h2 className="font-bold text-neutral-900">Foto principal</h2>
          {d.foto ? (
            <FotoConFoco url={d.foto} foco={d.foto_foco} onFoco={(f) => hacer(() => cambiarFotoDeportista(d.id_deportista, d.foto, f))} />
          ) : (
            <p className="text-sm text-neutral-500">Sin foto. La ideal: él en acción, de cuerpo entero, parada (vertical).</p>
          )}
          <label className={`${botonSec} text-center cursor-pointer`}>
            {d.foto ? "Cambiar foto" : "Subir foto"}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => fotoPrincipal(e.target.files?.[0])} />
          </label>
        </div>

        {/* Datos */}
        <div className={`${caja} p-4`}>
          <h2 className="font-bold text-neutral-900 mb-3">Sus datos</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <label>
              <span className={etiqueta}>Nombre</span>
              <input className={campo} value={datos.nombre} onChange={cambio("nombre")} />
            </label>
            <label>
              <span className={etiqueta}>Apellido</span>
              <input className={campo} value={datos.apellido} onChange={cambio("apellido")} />
            </label>
            <CampoDeporte valor={datos.deporte} deportes={deportes} onCambio={(v) => setDatos({ ...datos, deporte: v })} />
            <label>
              <span className={etiqueta}>Instagram</span>
              <input className={campo} placeholder="nicodies" value={datos.instagram} onChange={cambio("instagram")} />
            </label>
            <label className="sm:col-span-2">
              <span className={etiqueta}>
                Su frase <span className="font-normal text-neutral-400">(en primera persona, 1 o 2 renglones)</span>
              </span>
              <textarea className={campo} rows={2} maxLength={160} placeholder="Corro en la montaña porque ahí se me ordena la cabeza." value={datos.frase} onChange={cambio("frase")} />
            </label>
            <label className="sm:col-span-2">
              <span className={etiqueta}>
                Línea en cursiva <span className="font-normal text-neutral-400">(nada que se venza)</span>
              </span>
              <input className={campo} maxLength={70} placeholder="Amateur · En la montaña desde 2019" value={datos.linea} onChange={cambio("linea")} />
            </label>
            <div className="sm:col-span-2">
              <span className={etiqueta}>
                Las 3 etiquetas de la historia <span className="font-normal text-neutral-400">(zona · especialidad · dónde; sin números ni team)</span>
              </span>
              <div className="grid grid-cols-3 gap-2">
                <input className={campo} maxLength={22} placeholder="Mendoza" value={datos.chip_1} onChange={cambio("chip_1")} />
                <input className={campo} maxLength={22} placeholder="Distancias largas" value={datos.chip_2} onChange={cambio("chip_2")} />
                <input className={campo} maxLength={22} placeholder="Montaña" value={datos.chip_3} onChange={cambio("chip_3")} />
              </div>
            </div>
            <label>
              <span className={etiqueta}>Team con el que entrena</span>
              <input className={campo} value={datos.team} onChange={cambio("team")} />
            </label>
            <label>
              <span className={etiqueta}>Fecha de nacimiento <span className="font-normal text-neutral-400">(se muestra solo la edad)</span></span>
              <input type="date" className={campo} value={datos.fecha_nacimiento} onChange={cambio("fecha_nacimiento")} />
            </label>
            <div className="sm:col-span-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3">
              <span className={etiqueta}>
                Su próxima carrera <span className="font-normal text-neutral-400">(sale con cuenta regresiva y se esconde sola cuando pasa)</span>
              </span>
              <div className="grid sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] gap-2">
                <input className={`${campo} bg-white`} placeholder="Puerto Vallarta by UTMB" value={datos.proxima_nombre} onChange={cambio("proxima_nombre")} />
                <input className={`${campo} bg-white`} placeholder="Jalisco, México" value={datos.proxima_lugar} onChange={cambio("proxima_lugar")} />
                <input type="date" className={`${campo} bg-white`} value={datos.proxima_fecha} onChange={cambio("proxima_fecha")} />
              </div>
            </div>
            <label className="sm:col-span-2">
              <span className={etiqueta}>Su nutricionista</span>
              <select className={campo} value={datos.id_profesional} onChange={cambio("id_profesional")}>
                <option value="">Ninguna</option>
                {profesionales.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2 mt-4">
            <button type="button" className={botonPri} disabled={pendiente} onClick={() => hacer(() => guardarDeportista(d.id_deportista, { ...datos, foto_foco: d.foto_foco ?? "" }), "Guardado.")}>
              {pendiente ? "Guardando…" : "Guardar datos"}
            </button>
          </div>
        </div>
      </div>

      <Carreras d={d} />
      <LoQueUsa d={d} productos={productos} />

      <div className="flex justify-end">
        <button
          type="button"
          className="text-sm font-semibold text-red-600 hover:underline"
          disabled={pendiente}
          onClick={() => {
            if (window.confirm(`¿Dar de baja a ${nombreCompleto(d)}? Deja de verse en la pantalla.`)) hacer(() => bajaDeportista(d.id_deportista));
          }}
        >
          Dar de baja
        </button>
      </div>
    </div>
  );
}

const CARRERA_VACIA: DatosCarrera = { nombre: "", lugar: "", anio: "", km: "", categoria: "", foto: null, foto_foco: "" };

function Carreras({ d }: { d: DeportistaCompleto }) {
  const router = useRouter();
  const [editando, setEditando] = useState<{ id: string | null; datos: DatosCarrera } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [pendiente, empezar] = useTransition();

  const abrir = (c: CarreraDeportista | null) =>
    setEditando({
      id: c?.id_carrera ?? null,
      datos: c
        ? { nombre: c.nombre, lugar: c.lugar ?? "", anio: c.anio ? String(c.anio) : "", km: c.km ? String(c.km) : "", categoria: c.categoria ?? "", foto: c.foto, foto_foco: c.foto_foco ?? "" }
        : CARRERA_VACIA,
    });

  async function foto(archivo: File | undefined) {
    if (!archivo || !editando) return;
    setSubiendo(true);
    const r = await subir(archivo);
    setSubiendo(false);
    if (r.error || !r.url) return setError(r.error ?? "No se pudo subir.");
    setEditando({ ...editando, datos: { ...editando.datos, foto: r.url, foto_foco: "50% 40%" } });
  }

  const hacer = (f: () => Promise<{ error: string | null }>, despues?: () => void) => {
    setError(null);
    empezar(async () => {
      const r = await f();
      if (r.error) return setError(r.error);
      despues?.();
      router.refresh();
    });
  };

  return (
    <div className={`${caja} p-4`}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="font-bold text-neutral-900">Sus carreras o competencias</h2>
          <p className="text-xs text-neutral-500">
            Nombre, lugar, año, kilómetros (o la categoría, si su deporte no se mide en km) y una foto. Sin puesto ni tiempo. Se ordenan solas: la más nueva arriba.
          </p>
        </div>
        {!editando && (
          <button type="button" className={botonPri} onClick={() => abrir(null)}>
            + Agregar carrera
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

      {editando && (
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 mb-4 grid md:grid-cols-[260px_minmax(0,1fr)] gap-4">
          <div className="grid gap-2 content-start">
            {editando.datos.foto ? (
              <FotoConFoco
                url={editando.datos.foto}
                foco={editando.datos.foto_foco || null}
                alto="h-56"
                onFoco={(f) => setEditando({ ...editando, datos: { ...editando.datos, foto_foco: f } })}
              />
            ) : (
              <div className="h-56 rounded-xl border-2 border-dashed border-neutral-300 grid place-items-center text-sm text-neutral-500">Sin foto</div>
            )}
            <label className={`${botonSec} text-center cursor-pointer bg-white`}>
              {subiendo ? "Subiendo…" : editando.datos.foto ? "Cambiar foto" : "Subir foto"}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => foto(e.target.files?.[0])} />
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 content-start">
            <label className="sm:col-span-2">
              <span className={etiqueta}>Nombre de la carrera</span>
              <input className={campo} placeholder="UTMB Mont-Blanc" value={editando.datos.nombre} onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, nombre: e.target.value } })} />
            </label>
            <label className="sm:col-span-2">
              <span className={etiqueta}>Lugar</span>
              <input className={campo} placeholder="Chamonix, Francia" value={editando.datos.lugar} onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, lugar: e.target.value } })} />
            </label>
            <label>
              <span className={etiqueta}>Año</span>
              <input className={campo} inputMode="numeric" placeholder="2026" value={editando.datos.anio} onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, anio: e.target.value } })} />
            </label>
            <label>
              <span className={etiqueta}>Kilómetros <span className="font-normal text-neutral-400">(si no aplica, vacío)</span></span>
              <input className={campo} inputMode="decimal" placeholder="174" value={editando.datos.km} onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, km: e.target.value } })} />
            </label>
            <label className="sm:col-span-2">
              <span className={etiqueta}>
                Categoría <span className="font-normal text-neutral-400">(judo, etc.: va en lugar de los km)</span>
              </span>
              <input className={campo} placeholder="SM -90 kg" value={editando.datos.categoria} onChange={(e) => setEditando({ ...editando, datos: { ...editando.datos, categoria: e.target.value } })} />
            </label>
            <div className="sm:col-span-2 flex gap-2">
              <button
                type="button"
                className={botonPri}
                disabled={pendiente || subiendo}
                onClick={() => hacer(() => guardarCarrera(d.id_deportista, editando.id, editando.datos), () => setEditando(null))}
              >
                {pendiente ? "Guardando…" : "Guardar carrera"}
              </button>
              <button type="button" className={`${botonSec} bg-white`} onClick={() => setEditando(null)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {d.carreras.length === 0 && !editando ? (
        <p className="text-sm text-neutral-500">Todavía no tiene carreras cargadas.</p>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {d.carreras.map((c) => (
            <div key={c.id_carrera} className="flex items-center gap-3 rounded-xl border border-neutral-200 p-2">
              <span className="relative w-16 h-16 rounded-lg overflow-hidden bg-neutral-100 shrink-0">
                {c.foto && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.foto} alt="" className="w-full h-full object-cover" style={{ objectPosition: c.foto_foco ?? "50% 40%" }} />
                )}
                {c.km || c.categoria ? (
                  <span className="absolute left-1 bottom-1 rounded bg-black/75 px-1 text-[10px] font-bold text-white">{c.km ? km(c.km) : c.categoria}</span>
                ) : null}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-neutral-900 truncate">{c.nombre}</span>
                <span className="block text-xs text-neutral-500 truncate">
                  {[c.lugar, c.anio ?? "año: falta"].filter(Boolean).join(" · ")}
                </span>
                <span className="flex gap-3 mt-1">
                  <button type="button" className="text-xs font-semibold text-neutral-700 hover:underline" onClick={() => abrir(c)}>
                    Editar
                  </button>
                  <button
                    type="button"
                    className="text-xs font-semibold text-red-600 hover:underline"
                    onClick={() => {
                      if (window.confirm(`¿Borrar «${c.nombre}»?`)) hacer(() => borrarCarrera(c.id_carrera));
                    }}
                  >
                    Borrar
                  </button>
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LoQueUsa({ d, productos }: { d: DeportistaCompleto; productos: ProductoCatalogo[] }) {
  const router = useRouter();
  const t = textosDeporte(esPorKm(d.carreras));
  const [busca, setBusca] = useState("");
  const [elegido, setElegido] = useState<ProductoCatalogo | null>(null);
  const [grupo, setGrupo] = useState<"CARRERA" | "DIA">("CARRERA");
  const [cuando, setCuando] = useState("");
  const [titulo, setTitulo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();
  const ya = new Set(d.productos.map((p) => p.id_producto));
  const resultados = useMemo(() => {
    const q = busca
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
    if (q.length < 2) return [];
    const palabras = q.split(/\s+/);
    return productos
      .filter((p) => !ya.has(p.id))
      .filter((p) => {
        const n = p.nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
        return palabras.every((w) => n.includes(w));
      })
      .slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca, productos, d.productos]);

  const hacer = (f: () => Promise<{ error: string | null }>, despues?: () => void) => {
    setError(null);
    empezar(async () => {
      const r = await f();
      if (r.error) return setError(r.error);
      despues?.();
      router.refresh();
    });
  };

  const grupoLista = (g: "CARRERA" | "DIA", titulo: string) => {
    const lista = d.productos.filter((p) => p.grupo === g);
    return (
      <div>
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
          {titulo} <span className="font-normal normal-case tracking-normal">({lista.length} de {MAX_PRODUCTOS_GRUPO})</span>
        </h3>
        {lista.length === 0 ? (
          <p className="text-sm text-neutral-400">Nada todavía.</p>
        ) : (
          <div className="grid gap-2">
            {lista.map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded-xl border border-neutral-200 p-2">
                <span className="w-11 h-11 shrink-0 rounded-lg bg-white border border-neutral-100 overflow-hidden">
                  {p.imagen && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imagen} alt="" className="w-full h-full object-contain" />
                  )}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-neutral-900 truncate">{p.nombre}</span>
                  <span className="block text-xs text-neutral-500 truncate">
                    {p.cuando ?? "—"}
                    {p.nombre !== p.nombre_catalogo && ` · ${p.nombre_catalogo}`}
                  </span>
                </span>
                <button type="button" className="text-xs font-semibold text-red-600 hover:underline" disabled={pendiente} onClick={() => hacer(() => quitarProductoDeportista(p.id))}>
                  Quitar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`${caja} p-4`}>
      <h2 className="font-bold text-neutral-900">Lo que usa</h2>
      <p className="text-xs text-neutral-500 mb-4">
        Del catálogo, con la foto de siempre. Hasta {MAX_PRODUCTOS_GRUPO} en cada grupo, que es lo que entra prolijo en la pantalla. Solo lo que de verdad usa, sin
        prometer resultados.
      </p>
      <div className="grid md:grid-cols-2 gap-5 mb-5">
        {grupoLista("CARRERA", t.grupoCarrera)}
        {grupoLista("DIA", t.grupoDia)}
      </div>

      <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
        <p className="text-sm font-semibold text-neutral-900 mb-2">Sumar un producto</p>
        {elegido ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto_minmax(0,1fr)_auto] gap-2 items-end">
            <div className="flex items-center gap-2 min-w-0 sm:col-span-2 lg:col-span-1">
              <span className="w-10 h-10 shrink-0 rounded-lg bg-white border border-neutral-100 overflow-hidden">
                {elegido.imagen && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={elegido.imagen} alt="" className="w-full h-full object-contain" />
                )}
              </span>
              <span className="text-sm font-semibold truncate">{elegido.nombre}</span>
            </div>
            <label>
              <span className={etiqueta}>Nombre corto <span className="font-normal text-neutral-400">(para la pantalla)</span></span>
              <input className={campo} maxLength={24} placeholder="Creatina Star" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
            </label>
            <label>
              <span className={etiqueta}>Grupo</span>
              <select className={campo} value={grupo} onChange={(e) => setGrupo(e.target.value as "CARRERA" | "DIA")}>
                <option value="CARRERA">{t.grupoCarrera}</option>
                <option value="DIA">{t.grupoDia}</option>
              </select>
            </label>
            <label>
              <span className={etiqueta}>Cuándo lo usa <span className="font-normal text-neutral-400">(corto)</span></span>
              <input className={campo} maxLength={28} placeholder="En las subidas" value={cuando} onChange={(e) => setCuando(e.target.value)} />
            </label>
            <span className="flex gap-2">
              <button
                type="button"
                className={botonPri}
                disabled={pendiente}
                onClick={() =>
                  hacer(() => agregarProductoDeportista(d.id_deportista, elegido.id, grupo, cuando, titulo), () => {
                    setElegido(null);
                    setBusca("");
                    setCuando("");
                    setTitulo("");
                  })
                }
              >
                Sumar
              </button>
              <button type="button" className={`${botonSec} bg-white`} onClick={() => setElegido(null)}>
                ✕
              </button>
            </span>
          </div>
        ) : (
          <>
            <input className={`${campo} bg-white`} placeholder="Buscá en el catálogo: dátiles, creatina, granola…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            {resultados.length > 0 && (
              <div className="mt-2 grid gap-1">
                {resultados.map((p) => (
                  <button key={p.id} type="button" className="flex items-center gap-2 rounded-lg bg-white border border-neutral-200 p-1.5 text-left hover:border-neutral-400" onClick={() => setElegido(p)}>
                    <span className="w-9 h-9 shrink-0 rounded-md overflow-hidden">
                      {p.imagen && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.imagen} alt="" className="w-full h-full object-contain" />
                      )}
                    </span>
                    <span className="text-sm">{p.nombre}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      </div>
    </div>
  );
}
