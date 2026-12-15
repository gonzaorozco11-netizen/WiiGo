"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  mandarReposicion,
  cancelarEnvio,
  type DatosReponer,
  type RenglonReponer,
} from "@/app/portal/reponer/actions";
import {
  urlFotoDiferenciaMarca,
  firmasDeEntrega,
  type FirmaEntrega,
  type OrdenPortal,
} from "@/app/portal/actions";
import { finalDelRenglon, motivo } from "@/lib/recepcionDiferencias";

// Reponer, hecho fácil (Gonzalo, 15/12: «les es complicado, me dicen»).
//
// Dos solapas y nada más:
//
//   «Qué traer»: todos sus productos en una sola lista, el que tiene menos
//   stock arriba. La cantidad ya viene puesta con lo vendido (se vendió uno,
//   traé uno); la marca la mira, la mueve si quiere y toca «Lo llevo así».
//   Sale el remito para llevar el día de la entrega.
//
//   «Mis entregas»: cada envío que mandó, con lo que contamos al recibirlo
//   (bien, faltó, vino de más, no vino) y las dos firmas: quien lo trajo de
//   la marca y el operativo que lo recibió.
//
// Antes eran cuatro solapas (Lo que se vendió, Recomendado, A mano, Mis
// envíos) con dos cuentas distintas y tres borradores: correcto, pero había
// que entender el sistema para usarlo. Ahora hay una sola lista y un botón.

function pesos(v: number) {
  return `$${Math.round(v).toLocaleString("es-AR")}`;
}

const DIAS_CORTOS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function soloFecha(iso: string) {
  return (iso ?? "").slice(0, 10);
}

function fechaCorta(iso: string | null) {
  if (!iso) return "—";
  const [a, m, d] = soloFecha(iso).split("-");
  return d && m ? `${d}/${m}/${a?.slice(2)}` : iso;
}

/** «Jue 11/12», en hora de Mendoza. */
function diaYFecha(iso: string | null) {
  if (!iso) return "—";
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return fechaCorta(iso);
  const local = new Date(f.toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" }));
  return `${DIAS_CORTOS[local.getDay()]} ${local.getDate()}/${local.getMonth() + 1}`;
}

function horaCorta(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

type Renglon = RenglonReponer & {
  gondola: string;
  /** Vendido y todavía sin reponer. */
  vendidas: number;
  /** De eso, lo que ya va en un envío que no llegó. */
  mandadas: number;
  /** La cantidad que viene puesta. */
  porDefecto: number;
};

type Estado = { clase: "rojo" | "ocre" | "verde"; texto: string };

function estadoDe(r: Renglon): Estado {
  if (r.stock <= 0) return { clase: "rojo", texto: "Sin stock" };
  if (r.estado === "BAJO" || (r.objetivo > 0 && r.stock / r.objetivo < 0.5)) return { clase: "ocre", texto: "Poco stock" };
  return { clase: "verde", texto: "Bien" };
}

/** Qué tan llena está la góndola de ese producto: 0 vacía, 1 llena. */
function llenado(r: Renglon) {
  if (r.objetivo > 0) return Math.min(1, r.stock / r.objetivo);
  return r.stock > 0 ? 1 : 0;
}

function nombreCompleto(producto: string, variante: string) {
  return variante && variante !== "Único" ? `${producto} · ${variante}` : producto;
}

type LineaRemito = { producto: string; cantidad: number };
type DatosRemito = { fecha: string; lineas: LineaRemito[]; automatica: boolean | null };

export default function PortalReponer({
  datos,
  envios,
}: {
  datos: DatosReponer;
  envios: OrdenPortal[];
}) {
  const [solapa, setSolapa] = useState<"TRAER" | "ENTREGAS">("TRAER");
  const [remito, setRemito] = useState<DatosRemito | null>(null);

  // Una sola lista con todo el catálogo de la marca.
  const renglones = useMemo<Renglon[]>(() => {
    const vend = new Map(datos.vendido.renglones.map((v) => [v.idVariante, v]));
    // Sin ninguna venta todavía (marca nueva), lo que viene puesto es la
    // góndola para llenar; con ventas, exactamente lo vendido.
    const sinVentas = datos.vendido.renglones.length === 0;
    const todos: Renglon[] = [];
    for (const g of datos.gondolas)
      for (const r of g.renglones) {
        const v = vend.get(r.idVariante);
        todos.push({
          ...r,
          gondola: g.nombre,
          vendidas: v ? v.traer + v.mandadas : 0,
          mandadas: v?.mandadas ?? 0,
          porDefecto: sinVentas ? r.sugerido : (v?.traer ?? 0),
        });
      }
    // El que tiene menos stock, arriba (Gonzalo, 15/12).
    return todos.sort(
      (a, b) =>
        llenado(a) - llenado(b) ||
        b.porDefecto - a.porDefecto ||
        a.producto.localeCompare(b.producto)
    );
  }, [datos]);

  const imagenes = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of renglones) {
      if (!r.imagen) continue;
      m.set(r.producto, r.imagen);
      m.set(nombreCompleto(r.producto, r.variante), r.imagen);
    }
    return m;
  }, [renglones]);

  const paraTraer = renglones.reduce((a, r) => a + r.porDefecto, 0);

  return (
    <main className="portal-lienzo rp">
      <div className="rp-tit">
        <div>
          <h1>Reponer</h1>
          <p>
            {solapa === "TRAER"
              ? "Lo que se vende, se repone. Arriba, lo que tiene menos stock."
              : "Lo que mandaste y lo que contamos al recibirlo, con las firmas."}
          </p>
        </div>
        <div className="rp-solapas" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={solapa === "TRAER"}
            className={solapa === "TRAER" ? "act" : undefined}
            onClick={() => setSolapa("TRAER")}
          >
            Qué traer {paraTraer > 0 && <em>{paraTraer}</em>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={solapa === "ENTREGAS"}
            className={solapa === "ENTREGAS" ? "act" : undefined}
            onClick={() => setSolapa("ENTREGAS")}
          >
            Mis entregas
          </button>
        </div>
      </div>

      {solapa === "TRAER" ? (
        <QueTraer datos={datos} renglones={renglones} onMandado={setRemito} />
      ) : (
        <Entregas envios={envios} imagenes={imagenes} datos={datos} verRemito={setRemito} />
      )}

      {remito && <Remito datos={datos} remito={remito} cerrar={() => setRemito(null)} />}
    </main>
  );
}

// ======================= QUÉ TRAER =======================

function QueTraer({
  datos,
  renglones,
  onMandado,
}: {
  datos: DatosReponer;
  renglones: Renglon[];
  onMandado: (r: DatosRemito) => void;
}) {
  const router = useRouter();
  const [cambios, setCambios] = useState<Map<string, number>>(new Map());
  const [busca, setBusca] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();
  const buscador = useRef<HTMLInputElement>(null);

  const cantidad = (r: Renglon) => cambios.get(r.idVariante) ?? r.porDefecto;
  function tocar(id: string, n: number) {
    setError(null);
    setCambios((previo) => new Map(previo).set(id, Math.max(0, Math.round(n) || 0)));
  }

  const q = busca.trim().toLowerCase();
  const visibles = q
    ? renglones.filter((r) => `${r.producto} ${r.variante} ${r.gondola}`.toLowerCase().includes(q))
    : renglones;

  const elegidos = renglones.filter((r) => cantidad(r) > 0);
  const unidades = elegidos.reduce((a, r) => a + cantidad(r), 0);
  const valorizado = elegidos.reduce((a, r) => a + cantidad(r) * r.precio, 0);
  // Avisar ANTES de mandar si algo se pasa del tope: si no, el envío queda
  // esperando aprobación y la marca no entiende por qué.
  const sobreTope = elegidos.filter((r) => r.stock + r.enCamino + cantidad(r) > r.tope).length;

  function mandar() {
    setError(null);
    const items = elegidos.map((r) => ({ idVariante: r.idVariante, cantidad: cantidad(r) }));
    const lineas = elegidos.map((r) => ({ producto: nombreCompleto(r.producto, r.variante), cantidad: cantidad(r) }));
    empezar(async () => {
      const r = await mandarReposicion(items);
      if (r.error) return setError(r.error);
      setCambios(new Map());
      onMandado({ fecha: new Date().toISOString(), lineas, automatica: Boolean(r.automatica) });
      router.refresh();
    });
  }

  const p = datos.proxima;
  const cuando = p
    ? p.faltanDias === 0
      ? "es hoy"
      : p.faltanDias === 1
        ? "mañana"
        : `en ${p.faltanDias} días`
    : "";

  return (
    <div className="rp-cuerpo">
      <div className="rp-izq">
        {/* En el celular la próxima entrega va arriba de la lista. */}
        {p && (
          <div className="rp-entrega rp-solo-celu">
            <div>
              <small>Próxima entrega</small>
              <b>
                {p.etiqueta.charAt(0).toUpperCase() + p.etiqueta.slice(1)} · {p.horario} h
              </b>
            </div>
            <span>{cuando}</span>
          </div>
        )}

        {datos.yaMandado && <YaMandado y={datos.yaMandado} />}

        {renglones.length > 8 && (
          <div className="rp-buscar">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <circle cx="7" cy="7" r="4.6" />
              <path d="M10.4 10.4 14 14" strokeLinecap="round" />
            </svg>
            <input
              ref={buscador}
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar un producto tuyo (una promo, un sabor nuevo…)"
              aria-label="Buscar un producto tuyo"
            />
          </div>
        )}

        {renglones.length === 0 ? (
          <p className="vacio">Todavía no tenés productos cargados en WiiGo.</p>
        ) : (
          <div className="rp-lista">
            <div className="rp-lcab">
              <span />
              <span>Producto</span>
              <span>En góndola</span>
              <span>Se vendió</span>
              <span className="d">Traé</span>
            </div>
            {visibles.length === 0 && <p className="rp-nada">Ningún producto tuyo con ese nombre.</p>}
            {visibles.map((r) => (
              <FilaTraer key={r.idVariante} r={r} n={cantidad(r)} tocar={tocar} />
            ))}
          </div>
        )}
      </div>

      <aside className="rp-panel">
        <div className="rp-caja">
          <h3>Tu próxima entrega</h3>
          {p && (
            <div className="rp-entrega">
              <div>
                <b>
                  {p.etiqueta.charAt(0).toUpperCase() + p.etiqueta.slice(1)}
                </b>
                <small>
                  de {p.horario} h{datos.direccion ? ` · ${datos.direccion}` : ""}
                </small>
              </div>
              <span>{cuando}</span>
            </div>
          )}
          <div className="rp-res">
            <div>
              <span>Productos</span>
              <b>{elegidos.length}</b>
            </div>
            <div>
              <span>Unidades</span>
              <b>{unidades}</b>
            </div>
            {valorizado > 0 && (
              <div className="tenue">
                <span>A precio de góndola</span>
                <span>{pesos(valorizado)}</span>
              </div>
            )}
          </div>
          {sobreTope > 0 && (
            <p className="rp-ojo">
              {sobreTope === 1 ? "Un producto se pasa" : `${sobreTope} productos se pasan`} del tope
              acordado: se puede mandar igual, pero el envío queda esperando que WiiGo lo apruebe.
            </p>
          )}
          {error && <p className="rep-error">{error}</p>}
          <div className="rp-pie-celu">
            <button type="button" className="rp-boton" disabled={unidades === 0 || pendiente} onClick={mandar}>
              {pendiente ? "Mandando…" : unidades === 0 ? "Nada para llevar" : "Lo llevo así"}
              <small>
                {unidades === 0
                  ? "Está todo repuesto"
                  : `${unidades} ${unidades === 1 ? "unidad" : "unidades"} · ${elegidos.length} ${
                      elegidos.length === 1 ? "producto" : "productos"
                    } · sale el remito`}
              </small>
            </button>
          </div>
          {renglones.length > 8 && (
            <button
              type="button"
              className="rp-link"
              onClick={() => {
                buscador.current?.focus();
                buscador.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            >
              + Agregar otra cosa (promo, sabor nuevo)
            </button>
          )}
        </div>

        <div className="rp-caja rp-solo-compu">
          <h3>Cómo funciona</h3>
          <ol className="rp-pasos">
            <li>Cada producto tuyo que se vende suma uno para traer.</li>
            <li>Revisás la cantidad y tocás «Lo llevo así».</li>
            <li>El día de entrega llevás el remito. Lo que contamos queda en «Mis entregas», con las firmas.</li>
          </ol>
        </div>
      </aside>
    </div>
  );
}

function FilaTraer({ r, n, tocar }: { r: Renglon; n: number; tocar: (id: string, n: number) => void }) {
  const e = estadoDe(r);
  const ancho = Math.max(4, llenado(r) * 100);
  return (
    <div className={`rp-fila${n === 0 ? " nada" : ""}`}>
      <Foto src={r.imagen} />
      <div className="rp-prod">
        <b>{r.producto}</b>
        <span>{r.variante && r.variante !== "Único" ? r.variante : r.gondola}</span>
        {/* En el celular el estado va acá abajo del nombre. */}
        <span className="rp-solo-celu rp-estado-celu">
          <i className={`rp-chip ${e.clase}`}>{e.texto}</i> quedan {r.stock}
          {r.objetivo > 0 ? ` de ${r.objetivo}` : ""}
        </span>
      </div>
      <div className="rp-gon">
        <i className={`rp-chip ${e.clase}`}>{e.texto}</i>
        <div className="rp-barra">
          <i className={e.clase} style={{ width: `${ancho}%` }} />
        </div>
        <small>
          {r.stock}
          {r.objetivo > 0 ? ` de ${r.objetivo}` : ""} en góndola
        </small>
      </div>
      <div className="rp-vend">
        {r.vendidas > 0 ? (
          <>
            <b>{r.vendidas}</b>
            <small>{r.mandadas > 0 ? `${r.mandadas} ya en camino` : "sin reponer"}</small>
          </>
        ) : (
          <small>Sin ventas</small>
        )}
      </div>
      <div className="rp-traer">
        {n > 0 ? (
          <>
            <button type="button" onClick={() => tocar(r.idVariante, n - 1)} aria-label={`Uno menos de ${r.producto}`}>
              −
            </button>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={n}
              onChange={(ev) => tocar(r.idVariante, Number(ev.target.value))}
              aria-label={`Cuántas unidades de ${r.producto}`}
            />
            <button type="button" onClick={() => tocar(r.idVariante, n + 1)} aria-label={`Uno más de ${r.producto}`}>
              +
            </button>
          </>
        ) : (
          <button type="button" className="rp-sumar" onClick={() => tocar(r.idVariante, 1)}>
            + Sumar
          </button>
        )}
      </div>
    </div>
  );
}

function Foto({ src, chica = false }: { src: string | null | undefined; chica?: boolean }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={`rp-foto${chica ? " chica" : ""}`} src={src} alt="" loading="lazy" />
  ) : (
    <span className={`rp-foto vacia${chica ? " chica" : ""}`} aria-hidden />
  );
}

function YaMandado({ y }: { y: NonNullable<DatosReponer["yaMandado"]> }) {
  return (
    <div className="rep-aviso">
      {y.estado === "PROPUESTA" ? (
        <>
          Mandaste un envío de <b>{y.unidades} unidades</b> que está <b>esperando que WiiGo lo apruebe</b>.
          No hace falta que lo mandes de nuevo.
        </>
      ) : (
        <>
          Ya tenés un envío de <b>{y.unidades} unidades</b> mandado y todavía sin recibir. Lo de abajo
          ya lo descuenta, así que no vas a llevar dos veces lo mismo.
        </>
      )}
      {y.sePuedeDarDeBaja && (
        <>
          {" "}
          ¿Te falta agregar o sacar algo? <BajaEnvio idOrden={y.idOrden} compacto />
        </>
      )}
    </div>
  );
}

// ======================= REMITO =======================

/**
 * El papel que la marca lleva el día de la entrega: qué trae, cuánto, a dónde.
 * Se imprime o se manda por WhatsApp a quien reparte.
 */
function Remito({ datos, remito, cerrar }: { datos: DatosReponer; remito: DatosRemito; cerrar: () => void }) {
  const total = remito.lineas.reduce((a, l) => a + l.cantidad, 0);
  const entrega = datos.proxima ? `${datos.proxima.etiqueta} de ${datos.proxima.horario} h` : "";

  const texto = [
    `Remito para WiiGo · ${datos.marca}`,
    `Mandado el ${diaYFecha(remito.fecha)}`,
    entrega ? `Entrega: ${entrega}` : "",
    datos.direccion ? `Dirección: ${datos.direccion}` : "",
    "",
    ...remito.lineas.map((l) => `• ${l.cantidad} × ${l.producto}`),
    "",
    `Total: ${total} ${total === 1 ? "unidad" : "unidades"}`,
    "Al entregar, firmás en la tablet del local con tu nombre y apellido.",
  ]
    .filter((x, i, arr) => x !== "" || (i > 0 && arr[i - 1] !== ""))
    .join("\n");

  return (
    <div className="modal-fondo rp-remito-fondo" onClick={cerrar}>
      <div className="modal-caja rp-remito" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Remito">
        {remito.automatica !== null && (
          <p className="rp-listo no-imprimir">
            {remito.automatica
              ? "✅ Listo, ya figura en la recepción de WiiGo."
              : "✅ Mandado. Queda esperando que WiiGo lo apruebe, porque algo se pasa del tope acordado."}
          </p>
        )}
        <div className="rp-remito-cab">
          <div>
            <small>Remito de entrega</small>
            <h2>{datos.marca} → WiiGo</h2>
          </div>
          <span className="mono">{diaYFecha(remito.fecha)}</span>
        </div>
        {(entrega || datos.direccion) && (
          <p className="rp-remito-donde">
            {entrega && (
              <>
                Entrega: <b>{entrega}</b>
              </>
            )}
            {datos.direccion && (
              <>
                <br />
                {datos.direccion}
              </>
            )}
          </p>
        )}
        <table className="rp-remito-tabla">
          <thead>
            <tr>
              <th>Producto</th>
              <th className="c">Cantidad</th>
            </tr>
          </thead>
          <tbody>
            {remito.lineas.map((l, i) => (
              <tr key={i}>
                <td>{l.producto}</td>
                <td className="c mono">{l.cantidad}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Total</td>
              <td className="c mono">{total}</td>
            </tr>
          </tbody>
        </table>
        <div className="rp-remito-firmas">
          <div>
            <span />
            <small>Entregó (nombre y apellido)</small>
          </div>
          <div>
            <span />
            <small>Recibió · WiiGo</small>
          </div>
        </div>
        <div className="rp-remito-botones no-imprimir">
          <button type="button" className="rp-boton chico" onClick={() => window.print()}>
            Imprimir
          </button>
          <a
            className="rp-boton chico verde"
            href={`https://wa.me/?text=${encodeURIComponent(texto)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Mandar por WhatsApp
          </a>
          <button type="button" className="rp-link" onClick={cerrar}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

// ======================= MIS ENTREGAS =======================

const POR_PAGINA = 15;

/**
 * Cada envío, con lo que contamos y las firmas.
 *
 * Es el único lugar donde la marca ve que mandó 8 y entraron 6. Sin eso, la
 * diferencia aparece recién en la liquidación y ahí ya es una discusión.
 */
function Entregas({
  envios,
  imagenes,
  datos,
  verRemito,
}: {
  envios: OrdenPortal[];
  imagenes: Map<string, string>;
  datos: DatosReponer;
  verRemito: (r: DatosRemito) => void;
}) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [cuantas, setCuantas] = useState(POR_PAGINA);

  if (envios.length === 0) {
    return <p className="vacio">Todavía no mandaste ninguna entrega. Cuando mandes una, la vas a ver acá.</p>;
  }

  return (
    <div className="rp-ents">
      {envios.slice(0, cuantas).map((o) => (
        <Entrega
          key={o.idOrden}
          o={o}
          abierta={abierta === o.idOrden}
          alternar={() => setAbierta(abierta === o.idOrden ? null : o.idOrden)}
          imagenes={imagenes}
          datos={datos}
          verRemito={verRemito}
        />
      ))}
      {envios.length > cuantas && (
        <button type="button" className="rp-link" onClick={() => setCuantas(cuantas + POR_PAGINA)}>
          Ver entregas más viejas
        </button>
      )}
    </div>
  );
}

function Entrega({
  o,
  abierta,
  alternar,
  imagenes,
  datos,
  verRemito,
}: {
  o: OrdenPortal;
  abierta: boolean;
  alternar: () => void;
  imagenes: Map<string, string>;
  datos: DatosReponer;
  verRemito: (r: DatosRemito) => void;
}) {
  const sinEfecto = o.estado === "CANCELADA" || o.estado === "RECHAZADA";
  const llegaron = o.lineas.reduce((a, l) => a + l.recibida, 0);
  const productos = o.lineas.length || o.mandado.length;
  const diferencias = o.lineas.filter((l) => l.diferencia !== 0).length;
  const faltaron = o.lineas.reduce((a, l) => a + Math.max(0, l.solicitada - l.recibida), 0);
  const enCamino = !o.recibidaEl && !sinEfecto;

  return (
    <div className={`rp-ent${abierta ? " abierta" : ""}${sinEfecto ? " apagada" : ""}`}>
      <button type="button" className="rp-ent-cab" onClick={alternar} aria-expanded={abierta}>
        <div className="rp-ent-quien">
          <b>Entrega del {diaYFecha(o.fecha)}</b>
          <small>
            {o.recibidaEl
              ? `Recibida el ${diaYFecha(o.recibidaEl)}${o.recibidaPor ? ` por ${o.recibidaPor}` : ""}`
              : `Mandada el ${diaYFecha(o.fecha)}`}
            <span className="rp-solo-celu">
              {" "}
              · mandaste {o.totalUnidades}
              {o.recibidaEl ? ` · llegaron ${llegaron}` : ""}
            </span>
          </small>
        </div>
        <div className="rp-ent-n rp-solo-compu">
          <small>Mandaste</small>
          <span>{o.totalUnidades}</span>
        </div>
        <div className="rp-ent-n rp-solo-compu">
          <small>Llegaron</small>
          <span>{o.recibidaEl ? llegaron : "—"}</span>
        </div>
        <div className="rp-ent-n rp-solo-compu">
          <small>Productos</small>
          <span>{productos}</span>
        </div>
        <EstadoEntrega o={o} diferencias={diferencias} />
        <span className="rp-flecha" aria-hidden>
          {abierta ? "⌄" : "›"}
        </span>
      </button>

      {abierta && (
        <div className="rp-det">
          {o.motivoRechazo && <p className="rep-motivo">{o.motivoRechazo}</p>}

          {o.lineas.length > 0 ? (
            <>
              <div className="rp-dh">
                <span />
                <span>Producto</span>
                <span>Mandaste</span>
                <span>Llegó</span>
                <span>Resultado</span>
              </div>
              {o.lineas.map((l, i) => (
                <div className="rp-dr" key={i}>
                  <Foto src={imagenes.get(l.producto)} chica />
                  <span className="rp-dr-nom">{l.producto}</span>
                  <span className="n" data-et="mandaste">
                    {l.solicitada}
                  </span>
                  <span className="n" data-et="llegó">
                    {l.recibida}
                  </span>
                  <span className="rp-dr-res">
                    <Final l={l} />
                  </span>
                </div>
              ))}
              {faltaron > 0 && (
                <p className="rp-nota">
                  Lo que faltó ({faltaron} {faltaron === 1 ? "unidad" : "unidades"}) vuelve a aparecer en
                  «Qué traer», así lo llevás en la próxima entrega.
                </p>
              )}
            </>
          ) : o.mandado.length > 0 ? (
            <>
              <p className="rp-nota">
                {sinEfecto
                  ? "Este envío no llegó a recibirse."
                  : "Todavía no se recibió. Cuando la reciban en el local vas a ver al lado cuánto llegó de cada producto, y las firmas."}
              </p>
              {o.mandado.map((l, i) => (
                <div className="rp-dr corta" key={i}>
                  <Foto src={imagenes.get(l.producto)} chica />
                  <span className="rp-dr-nom">{l.producto}</span>
                  <span className="n" data-et="mandaste">
                    {l.cantidad}
                  </span>
                </div>
              ))}
            </>
          ) : (
            <p className="rp-nota">Todavía no se recibió.</p>
          )}

          {o.recibidaEl && <Firmas idOrden={o.idOrden} marca={datos.marca} />}

          {enCamino && (
            <div className="rp-ent-acciones">
              {o.mandado.length > 0 && (
                <button
                  type="button"
                  className="rp-boton chico"
                  onClick={() =>
                    verRemito({
                      fecha: o.fecha,
                      lineas: o.mandado.map((l) => ({ producto: l.producto, cantidad: l.cantidad })),
                      automatica: null,
                    })
                  }
                >
                  Ver el remito
                </button>
              )}
              {(o.estado === "PENDIENTE" || o.estado === "PROPUESTA") && <BajaEnvio idOrden={o.idOrden} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function EstadoEntrega({ o, diferencias }: { o: OrdenPortal; diferencias: number }) {
  if (o.estado === "PROPUESTA") return <span className="rp-est ocre">Esperando aprobación</span>;
  if (o.estado === "RECHAZADA") return <span className="rp-est rojo">Rechazada</span>;
  if (o.estado === "CANCELADA") return <span className="rp-est gris">Dada de baja</span>;
  if (!o.recibidaEl) return <span className="rp-est salvia">Esperando la entrega</span>;
  return diferencias > 0 ? (
    <span className="rp-est ocre">
      {diferencias} {diferencias === 1 ? "diferencia" : "diferencias"}
    </span>
  ) : (
    <span className="rp-est verde">Llegó todo bien</span>
  );
}

/**
 * Las dos firmas de la entrega. Se piden recién al abrirla: cada firma es una
 * imagen y traerlas con la lista entera pesaría de más.
 */
function Firmas({ idOrden, marca }: { idOrden: string; marca: string }) {
  const [firmas, setFirmas] = useState<FirmaEntrega[] | null>(null);

  useEffect(() => {
    let vivo = true;
    firmasDeEntrega(idOrden).then((f) => {
      if (vivo) setFirmas(f);
    });
    return () => {
      vivo = false;
    };
  }, [idOrden]);

  if (firmas === null) return <p className="rp-nota tenue">Cargando las firmas…</p>;

  const conFirma = firmas.filter((f) => f.entregoFirma || f.recibioFirma);
  if (conFirma.length === 0) {
    // Entregas de antes del 15/12: se recibían sin firmar.
    return (
      <p className="rp-nota tenue">
        Esta entrega es de antes de que se firmara al recibir.
        {firmas[0]?.recibioNombre ? ` La recibió ${firmas[0].recibioNombre}.` : ""}
      </p>
    );
  }

  return (
    <>
      {conFirma.map((f, i) => (
        <div className="rp-firmas" key={i}>
          <div className="rp-firma">
            <small>Entregó · {marca}</small>
            {f.entregoFirma ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.entregoFirma} alt={`Firma de ${f.entregoNombre ?? "quien entregó"}`} />
            ) : (
              <span className="rp-firma-vacia" />
            )}
            <b>{f.entregoNombre ?? "—"}</b>
            <span>
              {diaYFecha(f.fecha)} · {horaCorta(f.fecha)} h
            </span>
          </div>
          <div className="rp-firma">
            <small>Recibió · WiiGo</small>
            {f.recibioFirma ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.recibioFirma} alt={`Firma de ${f.recibioNombre ?? "quien recibió"}`} />
            ) : (
              <span className="rp-firma-vacia" />
            )}
            <b>{f.recibioNombre ?? "—"}</b>
            <span>
              {diaYFecha(f.fecha)} · {horaCorta(f.fecha)} h
            </span>
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * En qué quedó un renglón, dicho entero: no es lo mismo «faltaron 6 porque
 * vinieron rotas y volvieron con tu repartidor» que «faltaron 6». Los casos
 * los decide `finalDelRenglon`, la misma función que usa el lado de adentro.
 */
function Final({
  l,
}: {
  l: {
    solicitada: number;
    recibida: number;
    diferencia: number;
    motivoFaltante: string | null;
    resolucion: string | null;
    devueltoEl: string | null;
    idDetalleRecepcion: string | null;
    tieneFoto: boolean;
  };
}) {
  const final = finalDelRenglon({
    solicitada: l.solicitada,
    recibida: l.recibida,
    resolucion: l.resolucion,
  });

  const foto = l.tieneFoto && l.idDetalleRecepcion ? <VerFoto id={l.idDetalleRecepcion} /> : null;

  if (final === "COMPLETO") return <span className="rp-res-txt verde">Bien</span>;

  if (final === "FALTO") {
    const m = motivo(l.motivoFaltante);
    return (
      <>
        <span className="rp-res-txt rojo">
          {l.recibida === 0 ? "No vino" : `Faltó ${l.solicitada - l.recibida}`}
        </span>
        {m ? (
          <>
            <b className="rep-final-motivo">{m.etiqueta}</b>
            <small className="rep-final-nota">{m.destino}</small>
          </>
        ) : (
          <small className="rep-final-nota">No quedó anotado por qué. Si lo mandaste, avisanos.</small>
        )}
        {foto}
      </>
    );
  }

  if (final === "SOBRO_SE_QUEDA") {
    return (
      <>
        <span className="rp-res-txt ocre">Vino {l.diferencia} de más</span>
        <small className="rep-final-nota">Quedó en tu góndola en consignación. Se liquida cuando se venda.</small>
        {foto}
      </>
    );
  }

  if (final === "SOBRO_A_DEVOLVER") {
    return (
      <>
        <span className="rp-res-txt ocre">Vino {l.diferencia} de más</span>
        <small className="rep-final-nota">
          {l.devueltoEl
            ? `Se te devolvió el ${fechaCorta(l.devueltoEl)}.`
            : "Está apartado para que lo retires. Pedilo cuando pase tu repartidor."}
        </small>
        {foto}
      </>
    );
  }

  return (
    <>
      <span className="rp-res-txt ocre">Vino {l.diferencia} de más</span>
      <small className="rep-final-nota">Entró a la góndola. WiiGo está decidiendo si se queda o lo retirás.</small>
      {foto}
    </>
  );
}

/**
 * La prueba de lo que no cerró. El link se pide al apretar: el bucket es
 * privado y la URL firmada vence. Se manda el id del renglón, no el path.
 */
function VerFoto({ id }: { id: string }) {
  const [abriendo, setAbriendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function abrir() {
    setError(null);
    setAbriendo(true);
    const r = await urlFotoDiferenciaMarca(id);
    setAbriendo(false);
    if (r.error || !r.url) return setError(r.error ?? "No se pudo abrir la foto.");
    window.open(r.url, "_blank", "noopener");
  }

  if (error) return <small className="rep-final-nota rojo">{error}</small>;

  return (
    <button type="button" className="rep-ver-foto" onClick={abrir} disabled={abriendo}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <path d="M2 5.5h2.5l1-1.5h5l1 1.5H14v8H2z" />
        <circle cx="8" cy="9" r="2.4" />
      </svg>
      {abriendo ? "Abriendo…" : "Ver la foto"}
    </button>
  );
}

/**
 * Dar de baja un envío mandado, en dos pasos: el segundo dice qué pasa con la
 * mercadería. Mientras no lo reciban en el local se puede.
 */
function BajaEnvio({ idOrden, compacto }: { idOrden: string; compacto?: boolean }) {
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  function darDeBaja() {
    setError(null);
    empezar(async () => {
      const r = await cancelarEnvio(idOrden);
      if (r.error) {
        setConfirmando(false);
        return setError(r.error);
      }
      router.refresh();
    });
  }

  if (error) return <p className="rep-error">{error}</p>;

  if (!confirmando) {
    const boton = (
      <button type="button" className="rep-baja-link" onClick={() => setConfirmando(true)}>
        Dar de baja este envío
      </button>
    );
    if (compacto) return boton;
    return (
      <div className="rep-baja">
        {boton}
        <small>Mientras no lo reciban en el local lo podés dar de baja y volver a armarlo.</small>
      </div>
    );
  }

  return (
    <div className={`rep-baja confirmar${compacto ? " compacto" : ""}`}>
      <p>
        Se da de baja el envío entero. Si ya lo despachaste, avisale al local antes de que llegue.
        Después lo volvés a armar desde <b>Qué traer</b>, que te muestra todo de nuevo.
      </p>
      <div className="rep-baja-botones">
        <button type="button" className="rep-baja-si" onClick={darDeBaja} disabled={pendiente}>
          {pendiente ? "Dando de baja…" : "Sí, darlo de baja"}
        </button>
        <button type="button" className="rep-baja-no" onClick={() => setConfirmando(false)} disabled={pendiente}>
          Dejarlo como está
        </button>
      </div>
    </div>
  );
}
