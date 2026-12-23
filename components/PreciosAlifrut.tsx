"use client";

import { useEffect, useMemo, useState } from "react";
import { calcularPrecio, costoPorKg, gananciaConPrecio, type ConfigPrecios, type Envase, type Ganancia, type Granel } from "@/lib/calculoPrecio";
import type { GranelDelModulo, ProductoDelModulo, RubroDelModulo } from "@/lib/datosPrecios";
import { granelDesdeItem, type EstadoAlifrut, type ItemCatalogo } from "@/lib/catalogoProveedor";
import { normalizar, type UnidadLista } from "@/lib/listaAlifrut";
import { nombreConTamano } from "@/lib/nombreProducto";
import { aplicarCambiosAlifrut, guardarUnidadItem, importarListaAlifrut, vincularItem, type ResumenLista } from "@/app/(app)/precios/alifrut-actions";

// La lista exclusiva de Alifrut adentro de Precios (Gonzalo, 2026-10-29).
// Lo que cambia la base recarga la página al cerrar la ventana: son cosas de
// una vez por día y así todo lo de abajo (lista, costos) queda al día.

const pesos = (n: number | null | undefined, dec = 0) =>
  n == null || !Number.isFinite(n) ? "—" : `$${n.toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
const pctCambio = (nuevo: number, viejo: number) => {
  const v = (nuevo / viejo - 1) * 100;
  return `${v > 0 ? "+" : "−"}${Math.abs(v).toLocaleString("es-AR", { maximumFractionDigits: 1 })} %`;
};
/** 0,307 → «30,7 %». */
const pct = (f: number | null | undefined) => (f == null || !Number.isFinite(f) ? "—" : `${(Math.round(f * 1000) / 10).toLocaleString("es-AR")} %`);
const fechaCorta = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }) : "—");
const DIA = 86400000;

export type Pendiente = {
  granel: GranelDelModulo;
  item: ItemCatalogo;
  nuevo: Omit<Granel, "id">;
  afectados: {
    p: ProductoDelModulo;
    antes: number | null;
    despues: number | null;
    /** Cuánto ganás de verdad (con el costo nuevo) si queda el precio de hoy o si pasa al nuevo (23/12). */
    ganaAntes: Ganancia | null;
    ganaDespues: Ganancia | null;
    ganaAntesEfvo: Ganancia | null;
    ganaDespuesEfvo: Ganancia | null;
  }[];
};

/** Lo que Alifrut cambió y todavía no se pasó a lo que usa WiiGo, con el precio que daría cada producto. */
export function calcularPendientes(
  items: ItemCatalogo[],
  granel: GranelDelModulo[],
  productos: ProductoDelModulo[],
  cfg: ConfigPrecios,
  envases: Map<string, Envase>,
  conRubro: (p: ProductoDelModulo) => ProductoDelModulo
): Pendiente[] {
  const porId = new Map(items.map((i) => [i.id, i]));
  const salida: Pendiente[] = [];
  for (const g of granel) {
    const item = g.idItem ? porId.get(g.idItem) : undefined;
    if (!item) continue;
    const nuevo = granelDesdeItem({ costo_neto: item.costo, unidad: item.unidad, cantidad: item.cantidad, nombre: g.nombre });
    if (Math.abs(nuevo.costo - g.costo) < 0.01 && nuevo.unidad === g.unidad && (nuevo.kgBulto ?? null) === (g.kgBulto ?? null)) continue;
    const mapa = new Map<string, Granel>([[g.id, { ...nuevo, id: g.id }]]);
    const afectados = productos
      .filter((p) => p.idGranel === g.id)
      .map((p) => {
        const pr = conRubro(p);
        const r = calcularPrecio(pr, cfg, mapa, envases);
        return {
          p,
          antes: p.precioHoy,
          despues: r.ok ? r.publico : null,
          ganaAntes: gananciaConPrecio(pr, cfg, mapa, envases, cfg.escenario, p.precioHoy),
          ganaDespues: r.ok ? gananciaConPrecio(pr, cfg, mapa, envases, cfg.escenario, r.publico) : null,
          ganaAntesEfvo: gananciaConPrecio(pr, cfg, mapa, envases, "efectivo", p.efectivoHoy ?? p.precioHoy),
          ganaDespuesEfvo: r.ok ? gananciaConPrecio(pr, cfg, mapa, envases, "efectivo", r.efectivo) : null,
        };
      });
    salida.push({ granel: g, item, nuevo, afectados });
  }
  return salida;
}

// ---------- Aviso de arriba ----------

export function AvisoAlifrut(props: { estado: EstadoAlifrut; pendientes: Pendiente[]; onCambios: () => void; onTraer: () => void }) {
  const { estado, pendientes } = props;
  const productos = new Set(pendientes.flatMap((x) => x.afectados.filter((a) => a.antes).map((a) => a.p.id))).size;
  const traida = estado.traidaEl ? new Date(estado.traidaEl).getTime() : 0;
  const huella = estado.huellaCambioEl ? new Date(estado.huellaCambioEl).getTime() : 0;
  // "Ahora", tomado una vez al abrir la pantalla.
  const [ahora] = useState(() => Date.now());

  let aviso: React.ReactNode = null;
  if (pendientes.length) {
    const suben = pendientes.filter((x) => x.nuevo.costo > x.granel.costo).length;
    aviso = (
      <div className="pr-alerta">
        <div>
          <b>Alifrut cambió {pendientes.length === 1 ? "1 costo" : `${pendientes.length} costos`} de lo que vendés</b>
          <small>
            {suben ? `${suben} ${suben === 1 ? "subió" : "subieron"}` : ""}
            {suben && pendientes.length - suben ? " y " : ""}
            {pendientes.length - suben ? `${pendientes.length - suben} ${pendientes.length - suben === 1 ? "bajó" : "bajaron"}` : ""}
            {productos ? `. Mueven el precio de ${productos === 1 ? "1 producto tuyo" : `${productos} productos tuyos`}.` : "."}
          </small>
        </div>
        <button type="button" className="pr-btn ojo" onClick={props.onCambios}>
          Ver cambios y actualizar
        </button>
      </div>
    );
  } else if (!traida) {
    aviso = (
      <div className="pr-alerta suave">
        <div>
          <b>Traé tu lista de Alifrut</b>
          <small>Con tus precios cargados, el sistema te avisa cada vez que algo sube o baja.</small>
        </div>
        <button type="button" className="pr-btn prim" onClick={props.onTraer}>
          Traer mis precios
        </button>
      </div>
    );
  } else if (huella > traida || ahora - traida > 7 * DIA) {
    aviso = (
      <div className="pr-alerta suave">
        <div>
          <b>{huella > traida ? `Alifrut actualizó su lista el ${fechaCorta(estado.huellaCambioEl)}` : `Tu lista de Alifrut es del ${fechaCorta(estado.listaDel)}`}</b>
          <small>Traé tus precios para ver si cambió algo de lo que vendés.</small>
        </div>
        <button type="button" className="pr-btn prim" onClick={props.onTraer}>
          Traer mis precios
        </button>
      </div>
    );
  }
  return (
    <>
      {aviso}
      <p className="pr-estado">
        <span>
          <i className={traida && ahora - traida < 2 * DIA ? "ok" : "ojo"} />
          Tu lista de Alifrut: {traida ? `del ${fechaCorta(estado.listaDel)}, traída el ${fechaCorta(estado.traidaEl)}` : "todavía no la trajiste"}
        </span>
        {huella > 0 && (
          <span>
            <i className="ok" />
            Alifrut cambió algo por última vez el {fechaCorta(estado.huellaCambioEl)} (se revisa solo cada mañana)
          </span>
        )}
      </p>
    </>
  );
}

// ---------- Traer mis precios ----------

export function TraerLista({ onCerrar }: { onCerrar: (recargar: boolean) => void }) {
  const [texto, setTexto] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resumen, setResumen] = useState<ResumenLista | null>(null);

  async function leer(t: string) {
    if (!t.trim()) return;
    setLeyendo(true);
    setError(null);
    const r = await importarListaAlifrut(t).catch(() => ({ error: "No se pudo leer. Revisá la conexión y probá de nuevo.", resumen: undefined }));
    setLeyendo(false);
    if (r.error) setError(r.error);
    else setResumen(r.resumen ?? null);
  }

  return (
    <Modal titulo="Traer mis precios de Alifrut" bajada="Tus precios son solo tuyos: hasta que Alifrut te pase un link privado, se traen así." onCerrar={() => onCerrar(Boolean(resumen))}>
      <div className="pr-m-cuerpo">
        <ol className="pr-m-pasos">
          <li>
            Entrá a{" "}
            <a href="https://www.alifrut-distribuidora.com.ar/productos" target="_blank" rel="noreferrer">
              alifrut-distribuidora.com.ar
            </a>{" "}
            con tu usuario y abrí <b>Lista de precios</b>.
          </li>
          <li>
            Apretá <b>Ctrl+A</b> y después <b>Ctrl+C</b>.
          </li>
          <li>
            Volvé acá y pegá con <b>Ctrl+V</b> en el recuadro. Se lee solo.
          </li>
        </ol>
        <textarea
          id="pr-lista-alifrut"
          className="pr-pegar"
          value={texto}
          placeholder="Pegá acá tu lista de Alifrut"
          aria-label="Pegá acá tu lista de Alifrut"
          onChange={(e) => setTexto(e.target.value)}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            setTimeout(() => leer(t), 0);
          }}
          disabled={leyendo}
        />
        {leyendo && <p className="pr-nota">Leyendo la lista…</p>}
        {error && <p className="pr-nota mal">{error}</p>}
        {resumen && (
          <p className="pr-nota ok">
            Leí {resumen.leidos} productos de tu lista{resumen.fecha ? ` del ${fechaCorta(resumen.fecha)}` : ""}.{" "}
            {resumen.cambiaron ? `Cambiaron ${resumen.cambiaron} costos${resumen.cambiaronQueUsas ? `, ${resumen.cambiaronQueUsas} de lo que vendés` : ", ninguno de lo que vendés"}.` : "No cambió ningún costo."}
            {resumen.nuevos ? ` Hay ${resumen.nuevos} productos nuevos.` : ""}
          </p>
        )}
      </div>
      <footer className="pr-m-pie">
        {!resumen && (
          <button type="button" className="pr-btn" disabled={leyendo || !texto.trim()} onClick={() => leer(texto)}>
            Leer lo pegado
          </button>
        )}
        <button type="button" className="pr-btn prim" onClick={() => onCerrar(Boolean(resumen))}>
          {resumen ? "Listo" : "Cerrar"}
        </button>
      </footer>
    </Modal>
  );
}

// ---------- Ver cambios y actualizar ----------

export function CambiosAlifrut({ pendientes, onCerrar, minimo = 0.1 }: { pendientes: Pendiente[]; onCerrar: (recargar: boolean) => void; /** Margen mínimo (fracción). */ minimo?: number }) {
  const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(pendientes.map((x) => x.granel.id)));
  const [pasando, setPasando] = useState(false);
  const [resultado, setResultado] = useState<{ texto: string; mal?: boolean } | null>(null);
  // Si baja el costo, el precio se queda (Gonzalo, 17/12); producto por producto se puede «Bajarlo a».
  const noBajar = true;
  const [bajarIgual, setBajarIgual] = useState<Set<string>>(() => new Set());

  async function aplicar() {
    setPasando(true);
    const r = await aplicarCambiosAlifrut([...elegidos], { noBajar, bajarIgual: [...bajarIgual] }).catch(() => ({ error: "No se pudo actualizar. Revisá la conexión.", costos: 0, precios: 0, esperan: 0, mantenidos: 0 }));
    setPasando(false);
    // Lo que ya estaba a la venta no cambia en la caja hasta que ponen el cartel
    // nuevo (antes decía «precio nuevo en la caja» y no era así, 2026-11-06).
    const n = r.precios ?? 0;
    const esperan = r.esperan ?? 0;
    const mantenidos = r.mantenidos ?? 0;
    const ya = n - esperan;
    setResultado(
      r.error
        ? { texto: r.error, mal: true }
        : {
            texto:
              `Listo: ${r.costos === 1 ? "1 costo actualizado" : `${r.costos} costos actualizados`}` +
              (n === 0 ? "." : `, ${n === 1 ? "1 precio nuevo" : `${n} precios nuevos`}.`) +
              (ya > 0 ? ` ${ya === 1 ? "1 ya se cobra" : `${ya} ya se cobran`} en la caja.` : "") +
              (esperan > 0
                ? ` ${esperan === 1 ? "El otro" : `Los otros ${esperan}`}: la caja sigue cobrando el precio de antes hasta que el operativo ponga el cartel nuevo y toque «Lo puse» en Mis Tareas.`
                : "") +
              (mantenidos > 0 ? ` ${mantenidos === 1 ? "1 bajaba y quedó" : `${mantenidos} bajaban y quedaron`} con el precio de hoy.` : ""),
          }
    );
  }

  // Más fácil de leer (Gonzalo, 17/12: «es medio confuso»): separados en «subieron» y «bajaron»,
  // con palabras en vez de flechas sueltas: qué te cobra Alifrut y qué precio queda en la góndola.
  const subieron = pendientes.filter((x) => x.nuevo.costo > x.granel.costo);
  const bajaron = pendientes.filter((x) => x.nuevo.costo <= x.granel.costo);
  const pctTexto = (nuevo: number, viejo: number) => `${Math.abs(Math.round(((nuevo - viejo) / viejo) * 1000) / 10).toLocaleString("es-AR")} %`;
  const tilde = (id: string, set: typeof setElegidos, on: boolean) =>
    set((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const gris = { color: "#6b7280", fontSize: 13 } as const;

  const tarjeta = (x: Pendiente) => {
    const sube = x.nuevo.costo > x.granel.costo;
    const nombres = x.afectados.length ? x.afectados : null;
    return (
      <div key={x.granel.id} style={{ padding: "12px 20px", borderTop: "1px solid #eee", display: "flex", gap: 12, alignItems: "flex-start" }}>
        <input
          type="checkbox"
          id={`pr-cambio-${x.granel.id}`}
          checked={elegidos.has(x.granel.id)}
          disabled={Boolean(resultado)}
          onChange={(e) => tilde(x.granel.id, setElegidos, e.target.checked)}
          style={{ marginTop: 4, width: 18, height: 18 }}
          aria-label={`Actualizar ${x.item.nombre}`}
        />
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
          {/* Lo que vendés (si no lo usa ningún producto, el nombre de Alifrut). */}
          <b style={{ fontSize: 16 }}>{nombres ? nombres.map((a) => a.p.nombre).join(" · ") : x.item.nombre}</b>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 14 }}>
            <span style={gris}>Costo</span>
            <span>
              {pesos(x.granel.costo)} → <b>{pesos(x.nuevo.costo)}</b>
            </span>
            <span className={`pr-delta ${sube ? "sube" : "baja"}`}>
              {sube ? "subió" : "bajó"} {pctTexto(x.nuevo.costo, x.granel.costo)}
            </span>
          </div>
          {!nombres && <span style={gris}>No lo vendés</span>}
          {x.afectados.map((a) => {
            const baja = Boolean(a.antes && a.despues != null && a.despues < a.antes);
            const queda = baja && noBajar && !bajarIgual.has(a.p.id);
            const muchaBaja = baja && a.antes && a.despues != null && (a.antes - a.despues) / a.antes >= 0.1;
            // Bajó el costo (Gonzalo, 23/12): dos opciones con cuánto ganás de verdad en cada una.
            if (baja && noBajar && !resultado && a.antes && a.despues != null) {
              const opcion = (dejar: boolean) => {
                const elegida = dejar ? !bajarIgual.has(a.p.id) : bajarIgual.has(a.p.id);
                const g = dejar ? a.ganaAntes : a.ganaDespues;
                const ge = dejar ? a.ganaAntesEfvo : a.ganaDespuesEfvo;
                const sano = g != null && g.margen >= minimo + 0.05;
                return (
                  <button
                    key={dejar ? "dejar" : "bajar"}
                    type="button"
                    aria-pressed={elegida}
                    onClick={() => tilde(a.p.id, setBajarIgual, !dejar)}
                    style={{
                      textAlign: "left",
                      cursor: "pointer",
                      background: elegida ? (dejar ? "#ecfdf5" : "#fff7ed") : "#fff",
                      border: `2px solid ${elegida ? (dejar ? "#047857" : "#b45309") : "#e5e7eb"}`,
                      borderRadius: 12,
                      padding: "10px 12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      minWidth: 0,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600, color: "#4b5563" }}>{dejar ? "Dejarlo en" : "Bajarlo a"}</span>
                    <b style={{ fontSize: 22, lineHeight: 1 }}>{pesos(dejar ? a.antes : a.despues)}</b>
                    <span style={{ fontSize: 13 }}>
                      Ganás <b style={{ fontSize: 16, color: sano ? "#047857" : "#b45309" }}>{pct(g?.margen)}</b>
                    </span>
                    <span style={{ fontSize: 12, color: "#4b5563" }}>
                      {g ? `${pesos(g.ganancia)} por unidad` : ""}
                      {ge ? ` · efectivo ${pct(ge.margen)}` : ""}
                    </span>
                  </button>
                );
              };
              return (
                <div key={a.p.id} style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 14 }}>
                  {x.afectados.length > 1 && <span style={gris}>{a.p.nombre}</span>}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, maxWidth: 420 }}>
                    {opcion(true)}
                    {opcion(false)}
                  </div>
                  {queda && muchaBaja && <span style={{ color: "#b45309", fontWeight: 600, fontSize: 13 }}>Mirá la competencia</span>}
                </div>
              );
            }
            return (
              <div key={a.p.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 14 }}>
                <span style={gris}>{x.afectados.length > 1 ? `Góndola · ${a.p.nombre}` : "Góndola"}</span>
                {!a.antes ? (
                  <span className="pr-sinprecio">Sin precio todavía: no se pasa solo</span>
                ) : queda ? (
                  <b>Se queda en {pesos(a.antes)}</b>
                ) : (
                  <span>
                    {pesos(a.antes)} → <b>{pesos(a.despues)}</b>
                  </span>
                )}
                {a.antes && a.ganaDespues && !queda && (
                  <span style={gris}>
                    ganás {pct(a.ganaAntes?.margen)} → <b style={{ color: "#111827" }}>{pct(a.ganaDespues.margen)}</b>
                  </span>
                )}
                {baja && noBajar && !resultado && (
                  <button
                    type="button"
                    className="pr-btn"
                    style={{ padding: "3px 10px", fontSize: 13 }}
                    onClick={() => tilde(a.p.id, setBajarIgual, !bajarIgual.has(a.p.id))}
                  >
                    {bajarIgual.has(a.p.id) ? `Dejarlo en ${pesos(a.antes)}` : `Bajarlo a ${pesos(a.despues)}`}
                  </button>
                )}
                {queda && muchaBaja && (
                  <span style={{ color: "#b45309", fontWeight: 600, fontSize: 13, flexBasis: "100%" }}>
                    Mirá la competencia
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const seccion = (titulo: string, lista: Pendiente[]) =>
    lista.length > 0 && (
      <section>
        <h3 style={{ margin: 0, padding: "14px 20px 8px", fontSize: 15, fontWeight: 800 }}>
          {titulo} ({lista.length})
        </h3>
        {lista.map(tarjeta)}
      </section>
    );

  return (
    <Modal titulo="Cambios de Alifrut" bajada="Se actualiza lo tildado." onCerrar={() => onCerrar(Boolean(resultado && !resultado.mal))}>
      {seccion("Subieron", subieron)}
      {seccion("Bajaron", bajaron)}
      {resultado && <p className={`pr-nota ${resultado.mal ? "mal" : "ok"}`} style={{ margin: "12px 20px 0" }}>{resultado.texto}</p>}
      <footer className="pr-m-pie">
        <button type="button" className="pr-btn" onClick={() => onCerrar(Boolean(resultado && !resultado.mal))}>
          {resultado ? "Cerrar" : "Ahora no"}
        </button>
        {!resultado && (
          <button type="button" className="pr-btn prim" disabled={pasando || elegidos.size === 0} onClick={aplicar}>
            {pasando ? "Actualizando…" : "Actualizar y pasar a la venta"}
          </button>
        )}
      </footer>
    </Modal>
  );
}

// ---------- Pestaña Productos Alifrut ----------

const NOMBRE_UNIDAD: Record<UnidadLista, string> = { KG: "por kg", BOLSA: "bolsa", CAJA: "caja", UNIDAD: "de a una" };

export function CatalogoAlifrut(props: {
  items: ItemCatalogo[];
  estado: EstadoAlifrut;
  granel: GranelDelModulo[];
  productos: ProductoDelModulo[];
  rubros: RubroDelModulo[];
  envases: Envase[];
  avisar: (t: string, mal?: boolean) => void;
  onTraer: () => void;
  /** Lo que estaba mirando antes de vincular (vuelve por la dirección, ver precios/page.tsx). */
  inicial?: { cat: string | null; buscar: string | null } | null;
}) {
  const [items, setItems] = useState(props.items);
  const [cat, setCat] = useState<string>(props.inicial?.cat || "*");
  const [buscar, setBuscar] = useState(props.inicial?.buscar ?? "");
  const [vinculando, setVinculando] = useState<ItemCatalogo | null>(null);
  const [ahora] = useState(() => Date.now());

  // Al volver de vincular, al mismo lugar de la lista.
  useEffect(() => {
    try {
      const y = Number(sessionStorage.getItem("precios.alifrut.scroll"));
      sessionStorage.removeItem("precios.alifrut.scroll");
      if (y > 0) window.requestAnimationFrame(() => window.scrollTo(0, y));
    } catch {}
  }, []);

  /**
   * Después de vincular o crear: se recarga para traer lo nuevo, pero en esta
   * pestaña, con el mismo filtro y a la misma altura (Gonzalo, 2026-11-06: «que
   * no se me vuelva a Lista de precios, ahí sigo agregando»).
   */
  function recargarAca() {
    try {
      sessionStorage.setItem("precios.alifrut.scroll", String(Math.round(window.scrollY)));
    } catch {}
    const u = new URL(window.location.href);
    u.searchParams.delete("producto");
    u.searchParams.set("pestana", "alifrut");
    if (cat !== "*") u.searchParams.set("cat", cat);
    else u.searchParams.delete("cat");
    if (buscar.trim()) u.searchParams.set("q", buscar.trim());
    else u.searchParams.delete("q");
    window.location.replace(u.toString());
  }

  const usosPorItem = useMemo(() => {
    const m = new Map<string, ProductoDelModulo[]>();
    for (const g of props.granel) {
      if (!g.idItem) continue;
      const lista = m.get(g.idItem) ?? [];
      lista.push(...props.productos.filter((p) => p.idGranel === g.id));
      m.set(g.idItem, lista);
    }
    return m;
  }, [props.granel, props.productos]);

  const traida = props.estado.traidaEl ? new Date(props.estado.traidaEl).getTime() : 0;
  const yaNoEsta = (i: ItemCatalogo) => traida > 0 && new Date(i.vistoEl).getTime() < traida - 60000;
  const cambioReciente = (i: ItemCatalogo) => i.costoAnterior != null && i.cambioEl != null && ahora - new Date(i.cambioEl).getTime() < 30 * DIA;

  const categorias = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.categoria ?? "Sin categoría", (m.get(i.categoria ?? "Sin categoría") ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es"));
  }, [items]);

  const q = normalizar(buscar);
  const filas = items.filter((i) => {
    if (cat === "uso" && !usosPorItem.get(i.id)?.length) return false;
    if (cat === "cambio" && !cambioReciente(i)) return false;
    if (cat !== "*" && cat !== "uso" && cat !== "cambio" && (i.categoria ?? "Sin categoría") !== cat) return false;
    return !q || normalizar(`${i.nombre} ${i.marca ?? ""}`).includes(q);
  });

  async function cambiarUnidad(i: ItemCatalogo, unidad: UnidadLista, cantidad: number) {
    setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, unidad, cantidad, revisada: true } : x)));
    const r = await guardarUnidadItem(i.id, unidad, cantidad).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    props.avisar(r.error ?? "Guardado", Boolean(r.error));
  }

  if (!items.length) {
    return (
      <section className="pr-tarjeta pr-vacio">
        <h2>Todavía no trajiste tu lista de Alifrut</h2>
        <p className="baj">La traés una vez y quedan acá todos sus productos, con tus precios, por categoría.</p>
        <button type="button" className="pr-btn prim" onClick={props.onTraer}>
          Traer mis precios
        </button>
      </section>
    );
  }

  return (
    <div className="pr-cat">
      <nav className="pr-tarjeta pr-cats" aria-label="Categorías de Alifrut">
        <button type="button" aria-pressed={cat === "*"} onClick={() => setCat("*")}>
          Todas<span>{items.length}</span>
        </button>
        <button type="button" aria-pressed={cat === "uso"} onClick={() => setCat("uso")}>
          Los que uso<span>{items.filter((i) => usosPorItem.get(i.id)?.length).length}</span>
        </button>
        <button type="button" aria-pressed={cat === "cambio"} onClick={() => setCat("cambio")}>
          Cambiaron este mes<span>{items.filter(cambioReciente).length}</span>
        </button>
        <hr />
        {categorias.map(([c, n]) => (
          <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}>
            {c}
            <span>{n}</span>
          </button>
        ))}
      </nav>
      <section className="pr-tarjeta" style={{ padding: 0, minWidth: 0 }}>
        <div className="pr-cat-filtros">
          <input id="pr-buscar-alifrut" type="search" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar en Alifrut: almendra, granola, avena…" aria-label="Buscar en el catálogo de Alifrut" />
        </div>
        <div className="pr-env">
          <table className="pr-tabla pr-tabla-ali">
            <colgroup>
              <col />
              <col style={{ width: 146 }} />
              <col style={{ width: 116 }} />
              <col style={{ width: 134 }} />
              <col style={{ width: 70 }} />
              <col style={{ width: 124 }} />
            </colgroup>
            <thead>
              <tr>
                <th>Producto de Alifrut</th>
                <th>Viene</th>
                <th style={{ textAlign: "right" }}>Costo sin IVA</th>
                <th style={{ textAlign: "right" }}>Por kg o c/u</th>
                <th>Cambio</th>
                <th>Lo usás en</th>
              </tr>
            </thead>
            <tbody>
              {filas.length === 0 && (
                <tr>
                  <td colSpan={6} className="pr-tenue" style={{ textAlign: "center", padding: 24 }}>
                    No hay productos con ese filtro.
                  </td>
                </tr>
              )}
              {filas.map((i) => {
                const g = granelDesdeItem({ costo_neto: i.costo, unidad: i.unidad, cantidad: i.cantidad });
                const base = costoPorKg({ ...g, id: i.id });
                const usos = usosPorItem.get(i.id) ?? [];
                return (
                  <tr key={i.id} className={yaNoEsta(i) ? "pr-gris" : undefined}>
                    <td className="pr-prod">
                      <b>{i.nombre}</b>
                      <small>
                        {i.marca ? `${i.marca} · ` : ""}
                        {i.categoria ?? "Sin categoría"}
                        {yaNoEsta(i) ? " · ya no está en la lista" : ""}
                      </small>
                    </td>
                    <td>
                      <span className="pr-viene">
                        <select
                          value={i.unidad}
                          onChange={(e) => {
                            const u = e.target.value as UnidadLista;
                            cambiarUnidad(i, u, u === "KG" || u === "UNIDAD" ? 1 : i.cantidad > 1 ? i.cantidad : u === "CAJA" ? 12 : 2);
                          }}
                          aria-label={`Cómo viene ${i.nombre}`}
                        >
                          {(Object.keys(NOMBRE_UNIDAD) as UnidadLista[]).map((u) => (
                            <option key={u} value={u}>
                              {NOMBRE_UNIDAD[u]}
                            </option>
                          ))}
                        </select>
                        {(i.unidad === "BOLSA" || i.unidad === "CAJA") && (
                          <input
                            className="pr-in"
                            inputMode="decimal"
                            defaultValue={i.cantidad}
                            onBlur={(e) => {
                              const n = Number(e.target.value.replace(",", "."));
                              if (n > 0 && n !== i.cantidad) cambiarUnidad(i, i.unidad, n);
                            }}
                            aria-label={i.unidad === "CAJA" ? "Unidades de la caja" : "Kg de la bolsa"}
                          />
                        )}
                        {i.unidad === "BOLSA" && <span className="pr-tenue">kg</span>}
                        {i.unidad === "CAJA" && <span className="pr-tenue">u.</span>}
                      </span>
                      {!i.revisada && <small className="pr-falta">revisá cómo viene</small>}
                    </td>
                    <td className="n" style={{ textAlign: "right" }}>
                      {pesos(i.costo, 2)}
                    </td>
                    <td className="n" style={{ textAlign: "right" }}>
                      {pesos(base, 2)} <span className="pr-tenue">{g.unidad === "CAJA" ? "c/u" : "/kg"}</span>
                    </td>
                    <td>
                      {cambioReciente(i) ? (
                        <span className={`pr-delta ${i.costo > (i.costoAnterior as number) ? "sube" : "baja"}`} title={`Antes ${pesos(i.costoAnterior, 2)}, cambió el ${fechaCorta(i.cambioEl)}`}>
                          {pctCambio(i.costo, i.costoAnterior as number)}
                        </span>
                      ) : (
                        <span className="pr-tenue">—</span>
                      )}
                    </td>
                    <td>
                      {usos.map((p) => (
                        <span key={p.id} className="pr-vinc">
                          {p.nombre}
                        </span>
                      ))}
                      <button type="button" className="pr-btn chico" onClick={() => setVinculando(i)}>
                        {usos.length ? "+ Otro tamaño" : "Vincular"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {vinculando && (
        <Vincular
          item={vinculando}
          rubros={props.rubros}
          envases={props.envases}
          productos={props.productos.filter((p) => !usosPorItem.get(vinculando.id)?.some((u) => u.id === p.id))}
          usos={usosPorItem.get(vinculando.id) ?? []}
          granel={props.granel}
          onCerrar={(recargar) => (recargar ? recargarAca() : setVinculando(null))}
        />
      )}
    </div>
  );
}

// ---------- Vincular ----------

export function Vincular(props: {
  item: ItemCatalogo;
  rubros: RubroDelModulo[];
  envases: Envase[];
  productos: ProductoDelModulo[];
  /** Los productos de WiiGo que ya salen de este. */
  usos: ProductoDelModulo[];
  granel: GranelDelModulo[];
  onCerrar: (recargar: boolean) => void;
  /** Desde la góndola: dónde va a quedar planificado ("Mueble 1 · fila arriba · lugar 5"). */
  destino?: string | null;
  /** Desde la góndola: los productos que quedaron, para ubicar el primero. */
  alTerminar?: (productos: { id: string; nombre: string }[]) => void;
}) {
  const { item } = props;
  const porUnidad = item.unidad === "CAJA" || item.unidad === "UNIDAD";
  const chica = props.envases.find((e) => /chica/i.test(e.nombre)) ?? props.envases[0];
  const grande = props.envases.find((e) => /grande/i.test(e.nombre)) ?? props.envases[props.envases.length - 1];
  // Los tamaños de bolsita que se arman en el local (120, 130 y 150 g sumados por Gonzalo, 2026-10-29).
  // Y los que agregue a mano con «Otro tamaño» (Gonzalo, 2026-11-06: la harina de almendra va en 350 g).
  const [extras, setExtras] = useState<number[]>([]);
  const [otro, setOtro] = useState("");
  const opciones = porUnidad ? [null] : [...new Set([100, 120, 130, 150, 200, 250, 500, 1000, ...extras])].sort((a, b) => a - b);
  const [tamanos, setTamanos] = useState<Map<number | null, string>>(() => new Map(porUnidad ? [[null, ""]] : []));
  const envaseDe = (g: number | null) => (g == null ? "" : g >= 1000 ? "" : g <= 250 ? chica?.id ?? "" : grande?.id ?? "");
  function agregarOtro() {
    const g = Math.round(Number(otro.replace(",", ".")));
    if (!Number.isFinite(g) || g < 10 || g > 5000) return setError("Poné el tamaño en gramos, entre 10 y 5000 (ej: 350).");
    setError(null);
    setExtras((xs) => (xs.includes(g) ? xs : [...xs, g]));
    setTamanos((m) => new Map(m).set(g, m.get(g) ?? envaseDe(g)));
    setOtro("");
  }
  const rubroParecido = props.rubros.find((r) => item.categoria && normalizar(r.nombre).includes(normalizar(item.categoria).split(" ")[0]));
  const [rubro, setRubro] = useState(rubroParecido?.id ?? "");
  const [existente, setExistente] = useState("");
  // Primero la pregunta, y un solo camino por vez: con los dos a la vista se
  // unía el producto de Gonzalo y además se creaba otro igual (2026-10-29).
  const palabra = normalizar(item.nombre).split(" ")[0];
  // El nombre de Alifrut es para Alifrut ("Mani Con Sal Premium Exportacion"):
  // en WiiGo se pone el que quiera Gonzalo. Arranca sin lo que va entre paréntesis.
  const [nombre, setNombre] = useState(() => item.nombre.replace(/\s*-?\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim());
  const [modo, setModo] = useState<"existente" | "nuevo">(() => (props.productos.some((p) => normalizar(p.nombre).includes(palabra)) ? "existente" : "nuevo"));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  /**
   * La marca que va a ver el cliente después del nombre, con las mismas reglas
   * que lib/marcaFabrica.ts: solo si viene envasado (sin bolsita), nunca
   * «Alifrut», nada en Cereales y no si el nombre ya la dice.
   */
  function marcaVisible(g: number | null): string | null {
    const m = item.marca?.trim();
    if (!m || /^alifrut$/i.test(m)) return null;
    if (tamanos.get(g)) return null;
    const nombreRubro = props.rubros.find((r) => r.id === rubro)?.nombre ?? "";
    if (/^cereales$/i.test(nombreRubro.trim())) return null;
    if (normalizar(nombre).replace(/\s+/g, "").includes(normalizar(m).replace(/\s+/g, ""))) return null;
    return m;
  }

  async function guardar() {
    setGuardando(true);
    setError(null);
    const r = await vincularItem(item.id, {
      tamanos: modo === "nuevo" ? [...tamanos.entries()].map(([gramos, idEnvase]) => ({ gramos, idEnvase: idEnvase || null })) : [],
      idSubcategoria: rubro || null,
      idProductoExistente: modo === "existente" ? existente || null : null,
      nombre: nombre.trim() || null,
    }).catch(() => ({ error: "No se pudo guardar. Revisá la conexión.", creados: 0, productos: [] as { id: string; nombre: string }[] }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    setListo(
      (modo === "existente"
        ? "Listo: tu producto ahora toma el costo de Alifrut. Revisalo en la Lista de precios."
        : `Creé ${r.creados === 1 ? "1 producto" : `${r.creados} productos`} en Productos, «Sin precio». Revisalos en la Lista de precios y pasalos a la venta.`) +
        (props.destino && r.productos?.length ? ` «${r.productos[0].nombre}» quedó planificado en ${props.destino}.` : "")
    );
    props.alTerminar?.(r.productos ?? []);
  }
  const yaUsan = props.usos;

  return (
    <Modal titulo={`Vincular «${item.nombre}»${item.marca ? ` · ${item.marca}` : ""}`} bajada={porUnidad ? `Se vende de a una. Costo por unidad: ${pesos(granelDesdeItem({ costo_neto: item.costo, unidad: item.unidad, cantidad: item.cantidad }).costo / (item.unidad === "CAJA" ? item.cantidad : 1), 2)}.` : `Costo ${pesos(costoPorKg({ ...granelDesdeItem({ costo_neto: item.costo, unidad: item.unidad, cantidad: item.cantidad }), id: "" }), 2)} el kg, sin IVA.`} onCerrar={() => props.onCerrar(Boolean(listo))}>
      <div className="pr-m-cuerpo">
        {props.destino && !listo && <p className="pr-nota">Va a quedar planificado en <b>{props.destino}</b> («Falta fraccionar»). Si creás varios tamaños, se ubica el primero.</p>}
        <b>¿Ya tenés este producto cargado en WiiGo?</b>
        <div className="pr-m-modo" role="radiogroup" aria-label="¿Ya tenés este producto cargado?">
          <label className={modo === "existente" ? "sel" : undefined}>
            <input type="radio" name="pr-modo" id="pr-modo-existente" checked={modo === "existente"} onChange={() => setModo("existente")} />
            <span>
              <b>Sí, ya lo tengo</b>
              <small>Lo uno a este de Alifrut. No se crea nada nuevo.</small>
            </span>
          </label>
          <label className={modo === "nuevo" ? "sel" : undefined}>
            <input type="radio" name="pr-modo" id="pr-modo-nuevo" checked={modo === "nuevo"} onChange={() => setModo("nuevo")} />
            <span>
              <b>No, crearlo</b>
              <small>Se crean los tamaños que elijas, con código de barras.</small>
            </span>
          </label>
        </div>
        {yaUsan.length > 0 && (
          <p className="pr-nota">Ya lo usan: {yaUsan.map((p) => p.nombre).join(", ")}.</p>
        )}
      </div>
      {modo === "existente" ? (
        <div className="pr-m-cuerpo" style={{ paddingTop: 0 }}>
          <label className="pr-m-campo">
            Tu producto
            <select value={existente} onChange={(e) => setExistente(e.target.value)}>
              <option value="">Elegí…</option>
              {props.productos.map((p) => {
                const hoy = p.idGranel ? props.granel.find((g) => g.id === p.idGranel)?.nombre : null;
                return (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                    {hoy ? ` · hoy sale de ${hoy}` : ""}
                  </option>
                );
              })}
            </select>
          </label>
          {existente && props.productos.find((p) => p.id === existente)?.idGranel && (
            <p className="pr-nota">
              Lo cambiás de proveedor: desde ahora su costo sale de este. El stock que ya tenés se sigue vendiendo con el mismo producto y al precio nuevo.
            </p>
          )}
        </div>
      ) : (
      <div className="pr-m-cuerpo" style={{ paddingTop: 0 }}>
        <label className="pr-m-campo">
          Nombre en WiiGo
          <input
            id="pr-vinc-nombre"
            className="pr-m-input"
            value={nombre}
            maxLength={120}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Ej: Maní con sal"
          />
          <small className="pr-tenue" style={{ fontWeight: 400 }}>
            Sin el tamaño: lo agrega el sistema. Lo podés cambiar después en Productos.
          </small>
        </label>
        <span className="pr-tenue" style={{ fontSize: 13 }}>
          Elegí los tamaños. Quedan «Sin precio», listos para revisar y pasar a la venta.
        </span>
        <div className="pr-m-tamanos">
          {opciones.map((g) => {
            const marcado = tamanos.has(g);
            const defecto = envaseDe(g);
            return (
              <div key={String(g)} className={marcado ? "sel" : undefined}>
                <label>
                  <input
                    type="checkbox"
                    id={`pr-tam-${g ?? "u"}`}
                    checked={marcado}
                    onChange={(e) =>
                      setTamanos((m) => {
                        const n = new Map(m);
                        if (e.target.checked) n.set(g, defecto);
                        else n.delete(g);
                        return n;
                      })
                    }
                  />
                  {g == null ? "Por unidad, como viene" : g >= 1000 ? `${(g / 1000).toLocaleString("es-AR")} kg` : `${g} g`}
                </label>
                {marcado && (
                  <select value={tamanos.get(g) ?? ""} onChange={(e) => setTamanos((m) => new Map(m).set(g, e.target.value))} aria-label="Bolsita">
                    <option value="">Sin bolsita</option>
                    {props.envases.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.nombre}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
        </div>
        {!porUnidad && (
          <div className="pr-m-otro">
            <label htmlFor="pr-tam-otro">Otro tamaño</label>
            <input
              id="pr-tam-otro"
              className="pr-m-input"
              inputMode="numeric"
              value={otro}
              onChange={(e) => setOtro(e.target.value.replace(/[^\d,.]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  agregarOtro();
                }
              }}
              placeholder="Ej: 350"
            />
            <span>g</span>
            <button type="button" className="pr-btn chico" disabled={!otro.trim()} onClick={agregarOtro}>
              + Agregar
            </button>
          </div>
        )}
        {tamanos.size > 0 && nombre.trim() && (
          <div className="pr-m-asi">
            <span>Así va a figurar:</span>
            {[...tamanos.keys()]
              .sort((a, b) => (a ?? 0) - (b ?? 0))
              .map((g) => {
                const m = marcaVisible(g);
                return (
                  <b key={String(g)}>
                    {nombreConTamano(nombre, g)}
                    {m && <span className="pr-m-marca"> ({m})</span>}
                  </b>
                );
              })}
            {[...tamanos.keys()].some((g) => marcaVisible(g)) && (
              <small className="pr-tenue" style={{ flexBasis: "100%" }}>
                La marca entre paréntesis la agrega el sistema solo, en lo que ve el cliente: no hace falta escribirla.
              </small>
            )}
          </div>
        )}
        {tamanos.size > 0 && (
          <label className="pr-m-campo">
            Rubro
            <select value={rubro} onChange={(e) => setRubro(e.target.value)}>
              <option value="">Sin rubro</option>
              {props.rubros.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      )}
      {(error || listo) && (
        <div className="pr-m-cuerpo" style={{ paddingTop: 0 }}>
          {error && <p className="pr-nota mal">{error}</p>}
          {listo && <p className="pr-nota ok">{listo}</p>}
        </div>
      )}
      <footer className="pr-m-pie">
        <button type="button" className="pr-btn" onClick={() => props.onCerrar(Boolean(listo))}>
          {listo ? "Listo" : "Cancelar"}
        </button>
        {!listo && (
          <button type="button" className="pr-btn prim" disabled={guardando || (modo === "existente" ? !existente : tamanos.size === 0 || !nombre.trim())} onClick={guardar}>
            {guardando ? "Guardando…" : modo === "existente" ? "Unir" : tamanos.size === 0 ? "Crear" : `Crear ${tamanos.size === 1 ? "1 producto" : `${tamanos.size} productos`}`}
          </button>
        )}
      </footer>
    </Modal>
  );
}

function Modal(props: { titulo: string; bajada: string; onCerrar: () => void; children: React.ReactNode }) {
  return (
    <div className="pr-fondo" onClick={(e) => e.target === e.currentTarget && props.onCerrar()} onKeyDown={(e) => e.key === "Escape" && props.onCerrar()}>
      <div className="pr-modal pr-modal-ali" role="dialog" aria-modal="true" aria-label={props.titulo}>
        <header>
          <h2>{props.titulo}</h2>
          <p>{props.bajada}</p>
        </header>
        {props.children}
      </div>
    </div>
  );
}
