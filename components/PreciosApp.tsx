"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  calcularPrecio,
  costoPorKg,
  costosSobreTotal,
  gananciaConPrecio,
  hayQueActualizar,
  margenMinimo,
  MEDIOS,
  PRUEBA_PRECIO,
  type ConfigPrecios,
  type Descuenta,
  type Envase,
  type Ganancia,
  type Granel,
  type Medio,
  type ResultadoPrecio,
} from "@/lib/calculoPrecio";
import type { GranelDelModulo, ProductoDelModulo, RubroDelModulo } from "@/lib/datosPrecios";
import type { EstadoAlifrut, ItemCatalogo } from "@/lib/catalogoProveedor";
import { AvisoAlifrut, CambiosAlifrut, CatalogoAlifrut, TraerLista, calcularPendientes } from "@/components/PreciosAlifrut";
import PreciosCompetencia from "@/components/PreciosCompetencia";
import PreciosGondola, { type GondolaLocal, type ProductoGondola } from "@/components/PreciosGondola";
import type { DatosCompetencia } from "@/lib/competenciaLeer";
import { COMERCIOS, precioATuTamano, tamanoComparable } from "@/lib/competencia";
import { colorDeRubro } from "@/lib/coloresRubro";
import {
  guardarConfigPrecios,
  guardarEnvase,
  guardarGranel,
  guardarProductoPrecio,
  guardarRubroPrecio,
  aplicarRubroATodos,
  pasarALaVenta,
  traerGastosYVentas,
  type CambiosConfig,
  type CambiosProducto,
} from "@/app/(app)/precios/actions";

// Módulo Precios (lo que compra WiiGo). Todo se recalcula en el momento,
// mientras se escribe, y se guarda solo un instante después. Lo único que
// cambia lo que se cobra en el local es "Pasar a la venta".

type Props = {
  config: ConfigPrecios;
  marcas: { id: string; nombre: string }[];
  rubros: RubroDelModulo[];
  productos: ProductoDelModulo[];
  granel: GranelDelModulo[];
  envases: Envase[];
  proveedores: { id: string; nombre: string }[];
  puedeConfigurar: boolean;
  /** Producto que llega abierto (desde "Cambiar precio" en Productos). */
  abrir?: string | null;
  /** La lista de Alifrut; null si falta correr sql/precios-alifrut.sql. */
  alifrut?: { items: ItemCatalogo[]; estado: EstadoAlifrut } | null;
  /** La competencia de Mendoza; null si falta correr sql/precios-competencia.sql. */
  competencia?: DatosCompetencia | null;
  /** La góndola de cada local; null si falta correr sql/gondola.sql. */
  gondola?: GondolaLocal[] | null;
  /** Todos los productos activos de todas las marcas, para ubicarlos en la góndola. */
  productosGondola?: ProductoGondola[];
  /** id_producto → marca de fábrica, solo para mostrar al lado del nombre (lib/marcaFabrica.ts). */
  marcasFabrica?: Record<string, string>;
  /** id_producto → de quién toma el costo (lib/preciosPrestados.ts). */
  prestados?: Record<string, { de: string }>;
  /** Al volver de vincular en Productos Alifrut: esa pestaña, con su categoría y búsqueda. */
  pestanaInicial?: "alifrut" | null;
  alifrutInicial?: { cat: string | null; buscar: string | null } | null;
};

type Pestana = "lista" | "competencia" | "gondola" | "alifrut" | "costos" | "config";

const pesos = (n: number | null | undefined, dec = 0) =>
  n == null || !Number.isFinite(n) ? "—" : `$${n.toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
const pct = (n: number | null | undefined, dec = 1) =>
  n == null || !Number.isFinite(n) ? "—" : `${(n * 100).toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec })}%`;
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—");
const nombreMedio = (m: Medio) => MEDIOS.find((x) => x.clave === m)?.nombre ?? m;
// Entiende "14.508,74" (como se escribe acá) y también "14508.74" (como lo
// muestra el casillero): con coma, el punto es de miles; sin coma, el punto
// es decimal salvo que separe miles ("14.508").
const aNumero = (s: string) => {
  const t = s.trim();
  if (!t) return null;
  let normal = t;
  if (t.includes(",")) normal = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) normal = t.replace(/\./g, "");
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
};

export default function PreciosApp(props: Props) {
  const router = useRouter();
  const [pestana, setPestana] = useState<Pestana>(props.pestanaInicial && props.alifrut ? props.pestanaInicial : "lista");
  const [cfg, setCfg] = useState<ConfigPrecios>(props.config);
  const [productos, setProductos] = useState(props.productos);
  const [rubros, setRubros] = useState(props.rubros);
  const [granel, setGranel] = useState(props.granel);
  const [envases, setEnvases] = useState(props.envases);
  const [abierto, setAbierto] = useState<string | null>(props.abrir ?? null);
  const [buscar, setBuscar] = useState(() => props.productos.find((p) => p.id === props.abrir)?.nombre ?? "");
  const [filtroRubro, setFiltroRubro] = useState("");
  const [orden, setOrden] = useState<"rubro" | "margen" | "actualizar">("rubro");
  const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);
  const [pasando, setPasando] = useState(false);
  const [ventanaAlifrut, setVentanaAlifrut] = useState<"traer" | "cambios" | null>(null);
  const [soloUno, setSoloUno] = useState<string | null>(null);
  const pasarUno = (id: string) => {
    setSoloUno(id);
    setPasando(true);
  };
  // "Hace 30 días", tomado una sola vez al abrir la pantalla.
  const [hace30] = useState(() => Date.now() - 30 * 86400000);

  // Guardado automático: cada campo espera a que se deje de escribir.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  function avisar(texto: string, mal = false) {
    setAviso({ texto, mal });
    window.setTimeout(() => setAviso((a) => (a?.texto === texto ? null : a)), mal ? 6000 : 1800);
  }
  function guardarLuego(clave: string, accion: () => Promise<{ error: string | null }>, espera = 700) {
    const t = timers.current.get(clave);
    if (t) clearTimeout(t);
    timers.current.set(
      clave,
      setTimeout(() => {
        timers.current.delete(clave);
        accion()
          .then((r) => (r.error ? avisar(r.error, true) : avisar("Guardado")))
          .catch(() => avisar("No se pudo guardar. Revisá la conexión.", true));
      }, espera)
    );
  }

  const granelPorId = useMemo(() => new Map(granel.map((g) => [g.id, g])), [granel]);
  const envasePorId = useMemo(() => new Map(envases.map((e) => [e.id, e])), [envases]);
  const rubroPorId = useMemo(() => new Map(rubros.map((r) => [r.id, r])), [rubros]);

  // El rubro de cada producto va con lo último que se escribió en el rubro.
  const conRubro = (p: ProductoDelModulo): ProductoDelModulo => {
    const r = p.idSubcategoria ? rubroPorId.get(p.idSubcategoria) : undefined;
    return { ...p, rubro: r ? { margen: r.margen, descuentoEfectivo: r.descuentoEfectivo } : null };
  };
  const calculados = useMemo(
    () => productos.map((p) => ({ p, r: calcularPrecio(conRubro(p), cfg, granelPorId, envasePorId) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [productos, rubros, cfg, granelPorId, envasePorId]
  );
  const pendientesAlifrut = useMemo(
    () => (props.alifrut ? calcularPendientes(props.alifrut.items, granel, productos, cfg, envasePorId, conRubro) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.alifrut, granel, productos, rubros, cfg, envasePorId]
  );
  const cerrarVentanaAlifrut = (recargar: boolean) => (recargar ? window.location.reload() : setVentanaAlifrut(null));
  const minimo = margenMinimo(cfg);
  const paraActualizar = calculados.filter(({ p, r }) => r.ok && (hayQueActualizar(r.publico, p.precioHoy, cfg.tolerancia) || (p.precioHoy != null && r.efectivo !== (p.efectivoHoy ?? p.precioHoy) && hayQueActualizar(r.efectivo, p.efectivoHoy ?? p.precioHoy, cfg.tolerancia))));
  const okCalc = calculados.filter((c) => c.r.ok) as { p: ProductoDelModulo; r: Extract<ResultadoPrecio, { ok: true }> }[];
  const promedio = okCalc.length ? okCalc.reduce((t, c) => t + c.r.enEscenario.margen, 0) / okCalc.length : null;
  const bajoMinimo = okCalc.filter((c) => c.r.enEscenario.margen < minimo).length;
  const subieron = granel.filter((g) => g.costoAnterior != null && g.costo > g.costoAnterior && new Date(g.actualizadoEl).getTime() > hace30).length;

  // ---------- Cambios ----------
  function cambiarProducto(id: string, local: Partial<ProductoDelModulo>, servidor: CambiosProducto) {
    setProductos((ps) => ps.map((p) => (p.id === id ? { ...p, ...local } : p)));
    guardarLuego(`p:${id}:${Object.keys(servidor).join(",")}`, () => guardarProductoPrecio(id, servidor));
  }
  function cambiarRubro(id: string, campo: "margen" | "descuentoEfectivo", texto: string) {
    const valor = aNumero(texto);
    setRubros((rs) => rs.map((r) => (r.id === id ? { ...r, [campo]: valor } : r)));
    guardarLuego(`r:${id}:${campo}`, () => guardarRubroPrecio(id, { [campo]: valor }));
  }
  // "Sí, a todos": los productos del rubro dejan su % propio y usan el del rubro.
  // La vuelta hace que los casilleros se vuelvan a dibujar vacíos.
  const [vuelta, setVuelta] = useState(0);
  function aplicarATodoElRubro(id: string, campo: "margen" | "descuentoEfectivo", nombre: string) {
    setProductos((ps) => ps.map((p) => (p.idSubcategoria === id ? { ...p, [campo]: null } : p)));
    setVuelta((v) => v + 1);
    aplicarRubroATodos(id, campo)
      .then((r) => avisar(r.error ?? `Listo: todo ${nombre} usa el ${campo === "margen" ? "margen" : "descuento en efectivo"} del rubro.`, Boolean(r.error)))
      .catch(() => avisar("No se pudo aplicar. Probá de nuevo.", true));
  }
  /**
   * El margen (con tarjeta) que da justo ese precio al público, para "Llevarlo
   * a $1.800" desde Competencia. null si no se puede (falta el costo, o no
   * cubre el costo). Se busca hacia abajo de a 0,01 % hasta que el redondeo
   * dé exactamente ese precio.
   */
  function margenParaPrecio(id: string, precio: number): number | null {
    const p = productos.find((x) => x.id === id);
    if (!p) return null;
    const r = calcularPrecio(conRubro(p), cfg, granelPorId, envasePorId);
    if (!r.costo) return null;
    const iva = (p.iva ?? cfg.ivaGeneral) / 100;
    const exacto = 1 - cfg.iibb / 100 - (1 + iva) * costosSobreTotal(cfg.escenario, cfg) - r.costo.total / (precio / (1 + iva));
    let m = Math.floor(exacto * 10000) / 100;
    for (let i = 0; i < 20 && m > 0; i++) {
      const prueba = calcularPrecio({ ...conRubro(p), margen: m }, cfg, granelPorId, envasePorId);
      if (prueba.ok && prueba.publico === precio) return m;
      if (prueba.ok && prueba.publico < precio) return null;
      m = Math.round((m - 0.01) * 100) / 100;
    }
    return null;
  }
  async function llevarAPrecio(id: string, precio: number) {
    const m = margenParaPrecio(id, precio);
    if (m == null || m <= 0) return avisar(`A ${pesos(precio)} no se cubre el costo.`, true);
    setProductos((ps) => ps.map((p) => (p.id === id ? { ...p, margen: m } : p)));
    setVuelta((v) => v + 1);
    // Se guarda ya (sin esperar): "Pasar a la venta" recalcula con lo que está en la base.
    const r = await guardarProductoPrecio(id, { margen: m }).catch(() => ({ error: "No se pudo guardar el margen." }));
    if (r.error) return avisar(r.error, true);
    pasarUno(id);
  }
  function cambiarConfig(local: Partial<ConfigPrecios>, servidor: CambiosConfig) {
    setCfg((c) => ({ ...c, ...local }));
    if (!props.puedeConfigurar) return avisar("No tenés permiso para cambiar la Configuración: el cambio no se guarda.", true);
    guardarLuego(`c:${Object.keys(servidor).join(",")}`, () => guardarConfigPrecios(servidor));
  }
  function cambiarGranel(id: string, cambios: Partial<GranelDelModulo>) {
    const nuevo = { ...granelPorId.get(id)!, ...cambios };
    setGranel((gs) => gs.map((g) => (g.id === id ? nuevo : g)));
    guardarLuego(`g:${id}`, () =>
      guardarGranel(id, { nombre: nuevo.nombre, idProveedor: nuevo.idProveedor, costo: nuevo.costo, unidad: nuevo.unidad, kgBulto: nuevo.kgBulto }),
      900
    );
  }
  function cambiarEnvase(id: string, cambios: Partial<Envase>) {
    const nuevo = { ...envasePorId.get(id)!, ...cambios };
    setEnvases((es) => es.map((e) => (e.id === id ? nuevo : e)));
    guardarLuego(`e:${id}`, () => guardarEnvase(id, { nombre: nuevo.nombre, costo: nuevo.costo }), 900);
  }

  // ---------- Exportar ----------
  async function exportar() {
    const XLSX = await import("xlsx");
    // Una columna por comercio con lo confirmado, a tu tamaño (como en la Lista de precios).
    const otros = COMERCIOS.filter((c) => c.clave !== "ALIFRUT");
    const filas = calculados.map(({ p, r }) => ({
      Producto: p.nombre,
      Rubro: p.idSubcategoria ? rubroPorId.get(p.idSubcategoria)?.nombre ?? "" : "",
      "Costo neto": r.costo ? Math.round(r.costo.total * 100) / 100 : "",
      "Margen %": Math.round(r.margen * 1000) / 10,
      "Precio al público": r.ok ? r.publico : "",
      "Precio efectivo": r.ok ? r.efectivo : "",
      "Hoy en venta": p.precioHoy ?? "",
      [`Margen real ${nombreMedio(cfg.escenario)} %`]: r.ok ? Math.round(r.enEscenario.margen * 1000) / 10 : "",
      "Margen real efectivo %": r.ok ? Math.round(r.enEfectivo.margen * 1000) / 10 : "",
      "Precio competencia": p.competencia ?? "",
      ...Object.fromEntries(
        otros.map((c) => [`${c.nombre} (confirmado)`, Math.round(confirmadosDe(props.competencia ?? null, p).find((x) => x.comercio === c.clave)?.normal ?? 0) || ""])
      ),
      Error: r.ok ? "" : r.error,
    }));
    const hoja = XLSX.utils.json_to_sheet(filas);
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, "Precios");
    XLSX.writeFile(libro, `precios-wiigo-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="precios">
      <header className="pr-cab">
        <div>
          <div>
            <h1>Precios</h1>
            <p>
              {props.marcas.map((m) => m.nombre).join(" · ")} · calculado para {nombreMedio(cfg.escenario).toLowerCase()} · redondeo a {pesos(cfg.redondeo)}
            </p>
          </div>
          <div className="pr-acciones">
            {/* La lista de precios para clientes, lista para guardar en PDF (app/(app)/precios/lista). */}
            <a className="pr-btn" href="/precios/lista" target="_blank" rel="noopener">
              ⬇ Lista de precios (PDF)
            </a>
            <button type="button" className="pr-btn" onClick={exportar}>
              Exportar a Excel
            </button>
            {props.alifrut && (
              <button type="button" className="pr-btn" onClick={() => setVentanaAlifrut("traer")}>
                Traer mis precios de Alifrut
              </button>
            )}
            <button type="button" className="pr-btn prim" disabled={paraActualizar.length === 0} onClick={() => setPasando(true)}>
              Pasar a la venta{paraActualizar.length ? ` (${paraActualizar.length})` : ""}
            </button>
          </div>
        </div>
      </header>

      <div className="pr-pagina">
        {props.alifrut ? (
          <AvisoAlifrut estado={props.alifrut.estado} pendientes={pendientesAlifrut} onCambios={() => setVentanaAlifrut("cambios")} onTraer={() => setVentanaAlifrut("traer")} />
        ) : (
          <p className="pr-nota">Para traer la lista de Alifrut falta correr sql/precios-alifrut.sql en Supabase.</p>
        )}
        <section className="pr-kpis" aria-label="Resumen">
          <div className={`pr-kpi ${paraActualizar.length ? "ojo" : "ok"}`}>
            <span>Precios para actualizar</span>
            <b>{paraActualizar.length}</b>
            <small>
              de {productos.length} · difieren más de {cfg.tolerancia.toLocaleString("es-AR")} %
            </small>
          </div>
          <div className="pr-kpi ok">
            <span>Ganás en promedio</span>
            <b>{pct(promedio)}</b>
            <small>pagando con {nombreMedio(cfg.escenario).toLowerCase()}</small>
          </div>
          <div className={`pr-kpi ${bajoMinimo ? "mal" : "ok"}`}>
            <span>Debajo del mínimo</span>
            <b>{bajoMinimo}</b>
            <small>mínimo {pct(minimo)}</small>
          </div>
          <div className="pr-kpi azul">
            <span>Costos que subieron</span>
            <b>{subieron}</b>
            <small>en los últimos 30 días</small>
          </div>
        </section>

        <nav className="pr-tabs" role="tablist" aria-label="Partes del módulo">
          {(
            [
              ["lista", "Lista de precios"],
              ["competencia", "Competencia"],
              ["gondola", "Góndola"],
              ...(props.alifrut ? ([["alifrut", `Productos Alifrut${props.alifrut.items.length ? ` (${props.alifrut.items.length})` : ""}`]] as [Pestana, string][]) : []),
              ["costos", "Costos de compra"],
              ["config", "Configuración"],
            ] as [Pestana, string][]
          ).map(([k, t]) => (
            <button key={k} type="button" role="tab" aria-selected={pestana === k} onClick={() => setPestana(k)}>
              {t}
            </button>
          ))}
        </nav>

        {pestana === "lista" && (
          <Lista
            calculados={calculados}
            cfg={cfg}
            minimo={minimo}
            rubros={rubros}
            granel={granel}
            envases={envases}
            abierto={abierto}
            setAbierto={setAbierto}
            buscar={buscar}
            setBuscar={setBuscar}
            filtroRubro={filtroRubro}
            setFiltroRubro={setFiltroRubro}
            orden={orden}
            setOrden={setOrden}
            cambiarProducto={cambiarProducto}
            pasarUno={pasarUno}
            cambiarRubro={cambiarRubro}
            aplicarATodoElRubro={aplicarATodoElRubro}
            vuelta={vuelta}
            competencia={props.competencia ?? null}
            marcasFabrica={props.marcasFabrica ?? {}}
            prestados={props.prestados ?? {}}
          />
        )}
        {pestana === "competencia" && (
          <PreciosCompetencia
            productos={productos}
            rubros={rubros}
            datos={props.competencia ?? null}
            avisar={avisar}
            margenPara={margenParaPrecio}
            llevarA={llevarAPrecio}
            minimo={minimo}
            marcasFabrica={props.marcasFabrica ?? {}}
          />
        )}
        {pestana === "gondola" && (
          <PreciosGondola
            locales={props.gondola ?? null}
            productos={props.productosGondola ?? productos.map((p) => ({ id: p.id, nombre: p.nombre, marca: null }))}
            avisar={avisar}
            alifrut={props.alifrut ? { items: props.alifrut.items, estado: props.alifrut.estado, granel, productos, rubros, envases } : null}
          />
        )}
        {pestana === "alifrut" && props.alifrut && (
          <CatalogoAlifrut
            items={props.alifrut.items}
            estado={props.alifrut.estado}
            granel={granel}
            productos={productos}
            rubros={rubros}
            envases={envases}
            avisar={avisar}
            onTraer={() => setVentanaAlifrut("traer")}
            inicial={props.alifrutInicial ?? null}
          />
        )}
        {ventanaAlifrut === "traer" && <TraerLista onCerrar={cerrarVentanaAlifrut} />}
        {ventanaAlifrut === "cambios" && <CambiosAlifrut pendientes={pendientesAlifrut} onCerrar={cerrarVentanaAlifrut} minimo={minimo} />}
        {pestana === "costos" && (
          <Costos
            granel={granel}
            setGranel={setGranel}
            envases={envases}
            setEnvases={setEnvases}
            proveedores={props.proveedores}
            productos={productos}
            cfg={cfg}
            cambiarGranel={cambiarGranel}
            cambiarEnvase={cambiarEnvase}
            cambiarConfig={cambiarConfig}
            avisar={avisar}
          />
        )}
        {pestana === "config" && <Configuracion cfg={cfg} minimo={minimo} puedeConfigurar={props.puedeConfigurar} cambiarConfig={cambiarConfig} avisar={avisar} />}
      </div>

      {pasando && (
        <PasarALaVenta
          marcasFabrica={props.marcasFabrica}
          minimo={minimo}
          ganaHoy={(p) => gananciaConPrecio(conRubro(p), cfg, granelPorId, envasePorId, cfg.escenario, p.precioHoy)}
          soloUno={Boolean(soloUno)}
          // Desde el botón del producto abierto: solo ese. Desde arriba: todos los que hay que actualizar.
          items={(soloUno ? calculados.filter((c) => c.p.id === soloUno && c.r.ok) : paraActualizar).map(({ p, r }) => ({ p, r: r as Extract<ResultadoPrecio, { ok: true }> }))}
          onCerrar={() => {
            setPasando(false);
            setSoloUno(null);
          }}
          onListo={(n, ids, esperan) => {
            setPasando(false);
            setSoloUno(null);
            // El precio de hoy pasa a ser el nuevo, sin recargar la pantalla. Si
            // ya tenía precio, la caja lo cobra recién cuando pongan el cartel.
            const nuevos = new Map(calculados.filter((c) => ids.includes(c.p.id) && c.r.ok).map((c) => [c.p.id, c.r as Extract<ResultadoPrecio, { ok: true }>]));
            const desde = new Date().toISOString();
            setProductos((ps) =>
              ps.map((p) => {
                const r = nuevos.get(p.id);
                if (!r) return p;
                const cajaLista = p.cartel ? p.cartel.cajaLista : p.precioHoy;
                const cajaEfectivo = p.cartel ? p.cartel.cajaEfectivo : p.efectivoHoy;
                const vuelve = r.publico === cajaLista && r.efectivo === (cajaEfectivo ?? cajaLista);
                const cartel = !cajaLista || vuelve ? null : { desde: p.cartel?.desde ?? desde, cajaLista, cajaEfectivo };
                return { ...p, precioHoy: r.publico, efectivoHoy: r.efectivo, cartel };
              })
            );
            avisar(
              (n === 1 ? "Listo: 1 precio pasado a la venta." : `Listo: ${n} precios pasados a la venta.`) +
                (esperan > 0 ? " La caja los cobra cuando el operativo ponga el cartel." : "")
            );
            router.refresh();
          }}
          onError={(e) => avisar(e, true)}
        />
      )}

      {aviso && (
        <div className={`pr-toast${aviso.mal ? " mal" : ""}`} role="status">
          {aviso.texto}
        </div>
      )}
    </div>
  );
}

// ---------- Lista ----------

type Calculado = { p: ProductoDelModulo; r: ResultadoPrecio };
const tono = (m: number, minimo: number) => (m < minimo ? "mal" : m < minimo + 0.05 ? "ojo" : "ok");

function Margen({ m, minimo }: { m: number; minimo: number }) {
  const t = tono(m, minimo);
  return (
    <span className="pr-mg">
      <span className={`n c-${t}`}>{pct(m)}</span>
      <span className="pr-barra">
        <i className={`b-${t}`} style={{ width: `${Math.max(4, Math.min(100, (m / 0.6) * 100))}%` }} />
      </span>
    </span>
  );
}

/** Las mismas columnas en el encabezado y en la tabla de cada rubro, para que queden alineadas. */
function ColumnasLista() {
  return (
    <colgroup>
      <col style={{ width: "18%" }} />
      <col style={{ width: "7%" }} />
      <col style={{ width: "8%" }} />
      <col style={{ width: "9%" }} />
      <col style={{ width: "9%" }} />
      <col style={{ width: "11%" }} />
      <col style={{ width: "11%" }} />
      <col style={{ width: "11%" }} />
      {/* Competencia confirmada: hasta 4 comercios, uno debajo del otro. */}
      <col style={{ width: "16%" }} />
    </colgroup>
  );
}

/**
 * Lo que cobra Alifrut al público por tu mismo tamaño (de la pestaña
 * Competencia): con tarjeta y en efectivo, con su descuento publicado. Para
 * ver cómo estás contra tu propio proveedor (Gonzalo, 2026-10-29).
 */
type Alifrut = { normal: number; efectivo: number; oferta: boolean; agotado: boolean; sinConfirmar: boolean; desc: number } | null;
function alifrutDe(datos: DatosCompetencia | null, p: ProductoDelModulo): Alifrut {
  const v = datos?.vinculos[p.id]?.find((x) => x.comercio === "ALIFRUT");
  // Su peso neto o el tamaño del nombre (x200cc): sin eso los líquidos quedaban sin precio.
  const tam = tamanoComparable(p);
  if (!v?.item || !tam) return null;
  // Lo que viene cerrado (sin bolsita) solo contra el mismo tamaño (Gonzalo, 2026-11-07).
  const normal = precioATuTamano(v.item, tam, !p.idEnvase);
  if (normal == null) return null;
  const desc = datos?.alifrutDescEfectivo ?? 5;
  return { normal, efectivo: normal * (1 - desc / 100), oferta: Boolean(v.item.precioAntes), agotado: !v.item.disponible, sinConfirmar: v.estado === "PROPUESTO", desc };
}

/**
 * Lo que cobra cada comercio de la competencia por tu mismo tamaño. Solo lo
 * que Gonzalo ya confirmó en Competencia: un equivalente sin verificar puede
 * ser otro producto (Gonzalo, 2026-11-04: «los que te voy verificando»).
 * Primero era solo Sabor y Gran; desde el 2026-11-06 van todos los
 * confirmados (menos Alifrut, que tiene su columna), del más barato al más caro.
 */
type Confirmado = { comercio: string; nombre: string; normal: number; oferta: boolean; agotado: boolean };
function confirmadosDe(datos: DatosCompetencia | null, p: ProductoDelModulo): Confirmado[] {
  const gramos = tamanoComparable(p);
  if (!gramos) return [];
  return (datos?.vinculos[p.id] ?? [])
    .flatMap((v) => {
      if (v.comercio === "ALIFRUT" || v.estado !== "CONFIRMADO" || !v.item) return [];
      // El precio normal: si está en oferta, el de antes (la oferta se avisa aparte).
      const normal = precioATuTamano({ precio: v.item.precioAntes ?? v.item.precio, gramos: v.item.gramos }, gramos, !p.idEnvase);
      if (normal == null) return [];
      // Corto para que entre en la columna: "Jumbo Mendoza" → "Jumbo".
      const nombre = (COMERCIOS.find((c) => c.clave === v.comercio)?.nombre ?? v.comercio).replace(/ Mendoza$/, "");
      return [{ comercio: v.comercio, nombre, normal, oferta: Boolean(v.item.precioAntes), agotado: !v.item.disponible }];
    })
    .sort((a, b) => a.normal - b.normal);
}

/**
 * Los comercios que tienen un equivalente propuesto que todavía no confirmaste
 * (sin Alifrut, que va en su columna). Gonzalo veía las celdas verdes de
 * Alifrut en Competencia y pensaba que estaba todo confirmado (2026-11-07):
 * así sabe por qué la columna está vacía y qué le falta.
 */
function sinConfirmarDe(datos: DatosCompetencia | null, p: ProductoDelModulo): string[] {
  return (datos?.vinculos[p.id] ?? [])
    .filter((v) => v.comercio !== "ALIFRUT" && v.estado === "PROPUESTO" && v.item)
    .map((v) => (COMERCIOS.find((c) => c.clave === v.comercio)?.nombre ?? v.comercio).replace(/ Mendoza$/, ""));
}

function PreciosConfirmados({ lista, tuyo, sinConfirmar = [] }: { lista: Confirmado[]; tuyo: number | null; sinConfirmar?: string[] }) {
  if (lista.length === 0) {
    return sinConfirmar.length > 0 ? (
      <span className="pr-conf-falta" title="Confirmalos en la pestaña Competencia (✓ Sí) y aparecen acá">
        Sin confirmar: {sinConfirmar.join(", ")}
      </span>
    ) : (
      <span className="pr-tenue">—</span>
    );
  }
  return (
    <span className="pr-conf">
      {lista.map((o) => {
        const dif = tuyo && o.normal > 0 ? tuyo / o.normal - 1 : null;
        return (
          <span key={o.comercio} className="pr-conf-fila" title={[o.oferta && "tiene oferta", o.agotado && "agotado"].filter(Boolean).join(" · ") || undefined}>
            <span className="quien">
              {o.nombre}
              {(o.oferta || o.agotado) && <i>{o.agotado ? " · agotado" : " · oferta"}</i>}
            </span>
            <span className="n">{pesos(o.normal)}</span>
            {dif != null ? (
              <span className={`pr-comp ${dif > 0 ? "caro" : "barato"}`} title={dif > 0 ? "Tu precio con tarjeta está arriba" : "Tu precio con tarjeta está abajo"}>
                {dif > 0 ? "+" : "−"}
                {Math.round(Math.abs(dif) * 100)}%
              </span>
            ) : (
              <span />
            )}
          </span>
        );
      })}
    </span>
  );
}

function PrecioAlifrut({ a, tuyo, efectivo = false }: { a: Alifrut; tuyo: number | null; efectivo?: boolean }) {
  if (!a) return <span className="pr-tenue">—</span>;
  const suyo = efectivo ? a.efectivo : a.normal;
  const dif = tuyo && suyo > 0 ? tuyo / suyo - 1 : null;
  return (
    <span className="pr-ali">
      <span className="n">{pesos(suyo)}</span>
      {dif != null && (
        <span className={`pr-comp ${dif > 0 ? "caro" : "barato"}`} title={dif > 0 ? "Tu precio está arriba del de Alifrut" : "Tu precio está abajo del de Alifrut"}>
          {dif > 0 ? "+" : "−"}
          {Math.round(Math.abs(dif) * 100)}%
        </span>
      )}
      <small>
        {efectivo ? `efectivo −${a.desc.toLocaleString("es-AR")} %` : a.oferta ? "en oferta" : "con tarjeta"}
        {!efectivo && a.agotado ? " · agotado" : ""}
        {!efectivo && a.sinConfirmar ? " · sin confirmar" : ""}
      </small>
    </span>
  );
}

/**
 * «Espera cartel»: el precio nuevo ya se pasó, pero la caja sigue cobrando el
 * del cartel puesto hasta que lo cambien. Corto para que entre en la celda, y
 * con «?» que lo explica al tocarlo (Gonzalo, 2026-11-06: «no entiendo qué
 * significa»; en la tablet un title no se ve).
 */
function EsperaCartel({ caja, nuevo }: { caja: number | null; nuevo: number | null }) {
  // Dónde se abre: flota sobre todo (la tarjeta del rubro recorta lo que sobresale).
  const [donde, setDonde] = useState<{ top: number; left: number } | null>(null);
  const abierto = donde !== null;
  useEffect(() => {
    if (!abierto) return;
    const cerrar = () => setDonde(null);
    window.addEventListener("scroll", cerrar, true);
    window.addEventListener("resize", cerrar);
    return () => {
      window.removeEventListener("scroll", cerrar, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);
  function alternar(e: MouseEvent<HTMLButtonElement>) {
    if (abierto) return setDonde(null);
    const r = e.currentTarget.getBoundingClientRect();
    const ancho = 270;
    setDonde({ top: Math.min(r.bottom + 6, window.innerHeight - 190), left: Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8)) });
  }
  return (
    <span className="pr-espera-env" onClick={(e) => e.stopPropagation()}>
      <span className="pr-espera">
        ⏳ Espera cartel
        <button type="button" className="pr-espera-q" aria-expanded={abierto} aria-label="¿Qué significa?" onClick={alternar}>
          ?
        </button>
      </span>
      {donde && (
        <span className="pr-espera-pop" role="note" style={{ top: donde.top, left: donde.left }}>
          <b>La caja sigue cobrando {pesos(caja)}</b>, el precio del cartel que está puesto en la góndola.
          <br />
          Cuando el operativo ponga el cartel nuevo y toque <b>«Lo puse»</b> en Mis Tareas, la caja empieza a cobrar <b>{pesos(nuevo)}</b>.
          <br />
          Así nunca se cobra distinto de lo que dice la góndola.
          <button type="button" className="pr-espera-cerrar" onClick={() => setDonde(null)}>
            Entendido
          </button>
        </span>
      )}
    </span>
  );
}

/** Cuánto cambia contra lo que está hoy a la venta. */
function Delta({ nuevo, hoy }: { nuevo: number | null; hoy: number }) {
  const dif = nuevo == null ? 0 : nuevo - hoy;
  if (!dif) return null;
  return <span className={`pr-delta ${dif > 0 ? "sube" : "baja"}`}>{`${dif > 0 ? "+" : "−"}${pesos(Math.abs(dif))}`}</span>;
}

function Lista(props: {
  calculados: Calculado[];
  cfg: ConfigPrecios;
  minimo: number;
  rubros: RubroDelModulo[];
  granel: GranelDelModulo[];
  envases: Envase[];
  abierto: string | null;
  setAbierto: (id: string | null) => void;
  buscar: string;
  setBuscar: (s: string) => void;
  filtroRubro: string;
  setFiltroRubro: (s: string) => void;
  orden: "rubro" | "margen" | "actualizar";
  setOrden: (o: "rubro" | "margen" | "actualizar") => void;
  cambiarProducto: (id: string, local: Partial<ProductoDelModulo>, servidor: CambiosProducto) => void;
  cambiarRubro: (id: string, campo: "margen" | "descuentoEfectivo", texto: string) => void;
  aplicarATodoElRubro: (id: string, campo: "margen" | "descuentoEfectivo", nombre: string) => void;
  vuelta: number;
  pasarUno: (id: string) => void;
  competencia: DatosCompetencia | null;
  marcasFabrica?: Record<string, string>;
  /** id_producto → de quién toma el costo, cuando el proveedor no lo tiene en su lista (lib/preciosPrestados.ts). */
  prestados?: Record<string, { de: string }>;
}) {
  const { cfg, minimo } = props;
  // Al terminar de escribir el % de un rubro: si hay productos con el suyo
  // cargado a mano, pregunta si se lo aplica a todos.
  const [pregunta, setPregunta] = useState<{ id: string; campo: "margen" | "descuentoEfectivo"; valor: number; cuantos: number } | null>(null);
  function alSalirDelRubro(r: RubroDelModulo, campo: "margen" | "descuentoEfectivo", texto: string) {
    const valor = aNumero(texto);
    if (valor == null) return setPregunta(null);
    const cuantos = props.calculados.filter((c) => c.p.idSubcategoria === r.id && c.p[campo] != null && c.p[campo] !== valor).length;
    setPregunta(cuantos > 0 ? { id: r.id, campo, valor, cuantos } : null);
  }
  const q = props.buscar.trim().toLowerCase();
  // También por la marca («entre nuts»).
  let filas = props.calculados.filter(
    ({ p }) => (!q || `${p.nombre} ${props.marcasFabrica?.[p.id] ?? ""}`.toLowerCase().includes(q)) && (!props.filtroRubro || p.idSubcategoria === props.filtroRubro)
  );
  const margenDe = (c: Calculado) => (c.r.ok ? c.r.enEscenario.margen : -9);
  if (props.orden === "margen") filas = [...filas].sort((a, b) => margenDe(a) - margenDe(b));
  if (props.orden === "actualizar")
    filas = [...filas].sort((a, b) => Number(b.r.ok && hayQueActualizar(b.r.publico, b.p.precioHoy, cfg.tolerancia)) - Number(a.r.ok && hayQueActualizar(a.r.publico, a.p.precioHoy, cfg.tolerancia)));

  const rubroPorId = new Map(props.rubros.map((r) => [r.id, r]));
  const grupos: { rubro: RubroDelModulo | null; titulo: string; filas: Calculado[] }[] = [];
  if (props.orden === "rubro") {
    // Por nombre de rubro, y lo que no tiene rubro al final.
    const ids = [...new Set(filas.map((c) => c.p.idSubcategoria ?? ""))].sort((a, b) => {
      const na = rubroPorId.get(a)?.nombre;
      const nb = rubroPorId.get(b)?.nombre;
      if (!na || !nb) return na ? -1 : nb ? 1 : 0;
      return na.localeCompare(nb, "es");
    });
    for (const id of ids) grupos.push({ rubro: rubroPorId.get(id) ?? null, titulo: rubroPorId.get(id)?.nombre ?? "Sin rubro", filas: filas.filter((c) => (c.p.idSubcategoria ?? "") === id) });
  } else {
    grupos.push({ rubro: null, titulo: props.orden === "margen" ? "Del margen más bajo al más alto" : "Primero los que hay que actualizar", filas });
  }

  return (
    <section className="pr-tarjeta">
      <div className="pr-filtros">
        <input value={props.buscar} onChange={(e) => props.setBuscar(e.target.value)} placeholder="Buscar producto" aria-label="Buscar producto" />
        <select value={props.filtroRubro} onChange={(e) => props.setFiltroRubro(e.target.value)} aria-label="Rubro">
          <option value="">Todos los rubros</option>
          {props.rubros.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nombre}
            </option>
          ))}
        </select>
        <select value={props.orden} onChange={(e) => props.setOrden(e.target.value as "rubro" | "margen" | "actualizar")} aria-label="Ordenar">
          <option value="rubro">Por rubro</option>
          <option value="actualizar">Primero los que hay que actualizar</option>
          <option value="margen">Por margen real (menor primero)</option>
        </select>
        <span className="info">Margen mínimo {pct(minimo)}</span>
      </div>
      <div className="pr-leyenda">
        <span>
          <i className="b-ok" />
          Margen sano
        </span>
        <span>
          <i className="b-ojo" />
          Cerca del mínimo
        </span>
        <span>
          <i className="b-mal" />
          Debajo del mínimo
        </span>
      </div>
      {/* Cada rubro en su tarjeta, con su color; cada producto en dos renglones:
          tarjeta arriba (el margen) y efectivo abajo (el descuento, que sigue al
          precio de tarjeta). Pedido de Gonzalo, 2026-10-29. */}
      <div className="pr-env">
        <div className="pr-rubros">
          <table className="pr-tabla pr-tabla-cab">
            <ColumnasLista />
            <thead>
              <tr>
                <th>Producto</th>
                <th>Costo</th>
                <th className="izq">Cómo paga</th>
                <th>
                  Margen<small>o descuento</small>
                </th>
                <th>Precio</th>
                <th>Hoy en venta</th>
                <th>
                  Ganás<small>limpio, lo que te queda</small>
                </th>
                <th>
                  Alifrut<small>al público, a tu tamaño</small>
                </th>
                <th>
                  Competencia confirmada<small>a tu tamaño · vs. tu precio tarjeta</small>
                </th>
              </tr>
            </thead>
          </table>
          {grupos.map((g) => {
            const idx = g.rubro ? props.rubros.findIndex((x) => x.id === g.rubro!.id) : -1;
            const [rc, rt, ro] = colorDeRubro(idx);
            return (
              <div key={`g-${g.titulo}`} className="pr-rubro" style={{ "--rc": rc, "--rt": rt, "--ro": ro } as CSSProperties}>
                <div className="pr-rubro-cab">
                  <span className="nom">
                    <span className="pr-gn">{g.titulo}</span>
                    <span className="pr-gm">
                      {g.filas.length} {g.filas.length === 1 ? "producto" : "productos"}
                    </span>
                  </span>
                  {g.rubro && (
                    <span className="pr-gctrl">
                      <label>
                        Margen tarjeta{" "}
                        <input
                          className="pr-in"
                          inputMode="decimal"
                          defaultValue={g.rubro.margen ?? ""}
                          placeholder={String(cfg.margenDefecto)}
                          onChange={(e) => props.cambiarRubro(g.rubro!.id, "margen", e.target.value)}
                          onBlur={(e) => alSalirDelRubro(g.rubro!, "margen", e.target.value)}
                          aria-label={`Margen del rubro ${g.titulo}`}
                        />{" "}
                        %
                      </label>
                      <label>
                        Descuento efectivo{" "}
                        <input
                          className="pr-in ef"
                          inputMode="decimal"
                          defaultValue={g.rubro.descuentoEfectivo ?? ""}
                          placeholder={String(cfg.descuentoEfectivo)}
                          onChange={(e) => props.cambiarRubro(g.rubro!.id, "descuentoEfectivo", e.target.value)}
                          onBlur={(e) => alSalirDelRubro(g.rubro!, "descuentoEfectivo", e.target.value)}
                          aria-label={`Descuento por efectivo del rubro ${g.titulo}`}
                        />{" "}
                        %
                      </label>
                    </span>
                  )}
                </div>
                {g.rubro && pregunta?.id === g.rubro.id && (
                  <div className="pr-rubro-preg" role="alert">
                    <span>
                      {pregunta.cuantos === 1 ? "1 producto" : `${pregunta.cuantos} productos`} de {g.titulo} {pregunta.cuantos === 1 ? "tiene" : "tienen"} su propio{" "}
                      {pregunta.campo === "margen" ? "margen" : "descuento en efectivo"} cargado a mano. ¿Les aplico el{" "}
                      <b>{pregunta.valor.toLocaleString("es-AR")} %</b> a todos?
                    </span>
                    <span className="bot">
                      <button
                        type="button"
                        className="pr-btn prim chico"
                        onClick={() => {
                          props.aplicarATodoElRubro(pregunta.id, pregunta.campo, g.titulo);
                          setPregunta(null);
                        }}
                      >
                        Sí, a todos
                      </button>
                      <button type="button" className="pr-btn chico" onClick={() => setPregunta(null)}>
                        No, dejarlos como están
                      </button>
                    </span>
                  </div>
                )}
                <table className="pr-tabla">
                  <ColumnasLista />
                  <tbody>
                    {g.filas.flatMap((c, i) => {
                      const { p, r } = c;
                      const abierto = props.abierto === p.id;
                      const g2 = p.idGranel ? props.granel.find((x) => x.id === p.idGranel) : null;
                      const sub = g2
                        ? g2.unidad === "CAJA"
                          ? `1 unidad de ${g2.nombre.toLowerCase()}${(g2.kgBulto ?? 1) > 1 ? ` (caja de ${g2.kgBulto})` : ""}`
                          : `${p.gramos ?? "?"} g de ${g2.nombre.toLowerCase()}${p.idEnvase ? " + bolsita" : ""}`
                        : p.idEnvase
                          ? "por unidad + envase"
                          : "viene envasado";
                      const hoyEf = p.precioHoy ? p.efectivoHoy ?? p.precioHoy : null;
                      const ali = alifrutDe(props.competencia, p);
                      const confirmados = confirmadosDe(props.competencia, p);
                      const clase = `fila${i % 2 === 1 ? " par" : ""}${abierto ? " abierta" : ""}`;
                      const abrir = () => props.setAbierto(abierto ? null : p.id);
                      const filasProd = [
                        <tr key={p.id} className={`${clase} t`} onClick={abrir}>
                          <td className="pr-prod" rowSpan={2}>
                            <b>
                              {p.nombre}
                              {/* Como la ve el cliente (lib/marcaFabrica.ts): «en todos lados» (Gonzalo, 2026-11-07). */}
                              {props.marcasFabrica?.[p.id] && <span style={{ fontWeight: 500, color: "var(--tinta-3)" }}> ({props.marcasFabrica[p.id]})</span>}
                            </b>
                            <small>{sub}</small>
                            {/* La marca del producto de Alifrut cuando el cliente no la ve (a granel, con bolsita): solo para él. */}
                            {g2?.marcaOrigen && !props.marcasFabrica?.[p.id] && <span className="pr-marca-origen">{g2.marcaOrigen}</span>}
                            {/* Arreglo provisorio a la vista para no olvidarlo (Gonzalo, 2026-11-11). */}
                            {props.prestados?.[p.id] && (
                              <span
                                title="El proveedor no lo tiene en su lista: toma el costo de este otro. Cuando lo sume, vinculalo al suyo."
                                style={{ display: "block", width: "fit-content", marginTop: 3, padding: "1px 7px", borderRadius: 999, fontSize: 11, fontWeight: 600, background: "#fff4d6", color: "#8a5a00", border: "1px solid #f0d58a" }}
                              >
                                Costo prestado de {props.prestados[p.id].de}
                              </span>
                            )}
                          </td>
                          <td className="n pr-tenue pr-cost" rowSpan={2}>
                            {r.costo ? pesos(r.costo.total) : "—"}
                          </td>
                          <td className="izq">
                            <span className="pr-medio-chip t">Tarjeta</span>
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <input
                              key={`m-${props.vuelta}`}
                              className="pr-in"
                              inputMode="decimal"
                              defaultValue={p.margen ?? ""}
                              placeholder={String(Math.round(r.margen * 100))}
                              onChange={(e) => {
                                const v = aNumero(e.target.value);
                                props.cambiarProducto(p.id, { margen: v }, { margen: v });
                              }}
                              aria-label={`Margen de ${p.nombre}`}
                            />{" "}
                            %
                          </td>
                          <td>{r.ok ? <span className="pr-precio">{pesos(r.publico)}</span> : <span className="pr-err">{r.error.length > 30 ? "Revisar" : r.error}</span>}</td>
                          <td>
                            {p.precioHoy ? (
                              <>
                                <span className="pr-hoy">{pesos(p.precioHoy)}</span>
                                <Delta nuevo={r.ok ? r.publico : null} hoy={p.precioHoy} />
                                {p.cartel && <EsperaCartel caja={p.cartel.cajaLista} nuevo={p.precioHoy} />}
                              </>
                            ) : (
                              <span className="pr-sinprecio" title="No aparece a la venta hasta que lo pases">
                                Sin precio
                              </span>
                            )}
                          </td>
                          <td>
                            {r.ok ? (
                              <>
                                <Margen m={r.enEscenario.margen} minimo={minimo} />
                                <small className="pr-hoy-ef">
                                  {pesos(r.enEscenario.ganancia)} por unidad · pagando con {nombreMedio(cfg.escenario).split(" ")[0].toLowerCase()}
                                </small>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <PrecioAlifrut a={ali} tuyo={r.ok ? r.publico : null} />
                          </td>
                          <td rowSpan={2} className="pr-conf-celda">
                            <PreciosConfirmados lista={confirmados} tuyo={r.ok ? r.publico : null} sinConfirmar={sinConfirmarDe(props.competencia, p)} />
                          </td>
                        </tr>,
                        <tr key={`${p.id}-ef`} className={`${clase} e`} onClick={abrir}>
                          <td className="izq">
                            <span className="pr-medio-chip e">Efectivo</span>
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <span className="pr-menos">−</span>
                            <input
                              key={`d-${props.vuelta}`}
                              className="pr-in ef"
                              inputMode="decimal"
                              defaultValue={p.descuentoEfectivo ?? ""}
                              placeholder={String(p.rubro?.descuentoEfectivo ?? cfg.descuentoEfectivo)}
                              onChange={(e) => {
                                const v = aNumero(e.target.value);
                                props.cambiarProducto(p.id, { descuentoEfectivo: v }, { descuentoEfectivo: v });
                              }}
                              aria-label={`Descuento por efectivo de ${p.nombre}`}
                            />{" "}
                            %
                          </td>
                          <td>{r.ok ? <span className="pr-precio ef">{pesos(r.efectivo)}</span> : "—"}</td>
                          <td>
                            {hoyEf ? (
                              <>
                                <span className="pr-hoy">{pesos(hoyEf)}</span>
                                <Delta nuevo={r.ok ? r.efectivo : null} hoy={hoyEf} />
                              </>
                            ) : (
                              <span className="pr-tenue">—</span>
                            )}
                          </td>
                          <td>{r.ok ? <Margen m={r.enEfectivo.margen} minimo={minimo} /> : "—"}</td>
                          <td>
                            <PrecioAlifrut a={ali} tuyo={r.ok ? r.efectivo : null} efectivo />
                          </td>
                        </tr>,
                      ];
                      if (abierto)
                        filasProd.push(
                          <tr key={`${p.id}-det`} className="detalle">
                            <td colSpan={9}>
                              <Detalle c={c} cfg={cfg} minimo={minimo} granel={props.granel} envases={props.envases} cambiarProducto={props.cambiarProducto} pasarUno={props.pasarUno} />
                            </td>
                          </tr>
                        );
                      return filasProd;
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </div>
      {props.calculados.length === 0 && <p className="pr-tenue" style={{ padding: "16px 0" }}>Todavía no hay productos de marcas propias.</p>}
    </section>
  );
}

function Detalle({
  c,
  cfg,
  minimo,
  granel,
  envases,
  cambiarProducto,
  pasarUno,
}: {
  c: Calculado;
  cfg: ConfigPrecios;
  minimo: number;
  granel: GranelDelModulo[];
  envases: Envase[];
  cambiarProducto: (id: string, local: Partial<ProductoDelModulo>, servidor: CambiosProducto) => void;
  pasarUno: (id: string) => void;
}) {
  const { p, r } = c;
  const [editando, setEditando] = useState(false);
  const esGranel = Boolean(p.idGranel);
  const g = p.idGranel ? granel.find((x) => x.id === p.idGranel) : null;
  const porKg = g ? costoPorKg(g) : null;
  const max = r.ok ? Math.max(...MEDIOS.map((m) => r.porMedio[m.clave].ganancia), r.enEfectivo.ganancia, 1) : 1;
  const filaMedio = (t: string, x: { ganancia: number; margen: number }) => (
    <div className="pr-medio" key={t}>
      <span>{t}</span>
      <span className="b">
        <i className={`b-${tono(x.margen, minimo)}`} style={{ width: `${Math.max(0, (x.ganancia / max) * 100)}%` }} />
      </span>
      <span className="g n">{pesos(x.ganancia, 2)}</span>
      <span className={`p n c-${tono(x.margen, minimo)}`}>{pct(x.margen)}</span>
    </div>
  );

  return (
    <div className="pr-det">
      <div className="pr-caja">
        <h3>Cómo se llega al precio</h3>
        {r.costo ? (
          <ul className="pr-pasos">
            {esGranel && g?.unidad === "CAJA" ? (
              <li>
                <span>{(g.kgBulto ?? 1) > 1 ? `1 unidad de una caja de ${g.kgBulto}` : "Costo del proveedor"}</span>
                <span className="n">{pesos(r.costo.mercaderia, 2)}</span>
              </li>
            ) : esGranel && porKg != null ? (
              <>
                <li>
                  <span>
                    {p.gramos} g a {pesos(porKg, 2)} el kg
                  </span>
                  <span className="n">{pesos(r.costo.mercaderia, 2)}</span>
                </li>
                <li>
                  <span>Merma de fraccionado ({cfg.merma.toLocaleString("es-AR")} %)</span>
                  <span className="n">{pesos(r.costo.merma, 2)}</span>
                </li>
              </>
            ) : (
              <li>
                <span>Costo neto del proveedor</span>
                <span className="n">{pesos(r.costo.mercaderia, 2)}</span>
              </li>
            )}
            {r.costo.envase > 0 && (
              <li>
                <span>Bolsita / envase</span>
                <span className="n">{pesos(r.costo.envase, 2)}</span>
              </li>
            )}
            {p.idEnvase && (
              <li>
                <span>Etiqueta</span>
                {r.costo.etiqueta > 0 ? <span className="n">{pesos(r.costo.etiqueta, 2)}</span> : <span className="pr-falta">falta cargar en Costos de compra</span>}
              </li>
            )}
            <li className="sep">
              <span>Costo neto (sin IVA de la compra)</span>
              <span className="n">{pesos(r.costo.total, 2)}</span>
            </li>
            <li>
              <span>Margen {r.origenMargen === "producto" ? "del producto" : r.origenMargen === "rubro" ? "del rubro" : "por defecto"}</span>
              <span className="n">{pct(r.margen, 0)}</span>
            </li>
            {r.ok && (
              <>
                <li>
                  <span>Divisor</span>
                  <span className="n">{r.divisor.toFixed(6).replace(".", ",")}</span>
                </li>
                <li>
                  <span>Precio neto</span>
                  <span className="n">{pesos(r.neto, 2)}</span>
                </li>
                <li>
                  <span>Con IVA {(r.iva * 100).toLocaleString("es-AR")} %</span>
                  <span className="n">{pesos(r.conIva, 2)}</span>
                </li>
                <li className="sep grande">
                  <span>Al público</span>
                  <span className="n">{pesos(r.publico)}</span>
                </li>
                <li>
                  <span>En efectivo (−{(r.descuentoEfectivo * 100).toLocaleString("es-AR")} %)</span>
                  <span className="n">{pesos(r.efectivo)}</span>
                </li>
              </>
            )}
          </ul>
        ) : null}
        {/* El de arriba de todo queda lejos cuando el producto está abierto más abajo. */}
        {r.ok && (r.publico !== p.precioHoy || r.efectivo !== (p.efectivoHoy ?? p.precioHoy)) ? (
          <button type="button" className="pr-btn prim" style={{ marginTop: 12, width: "100%" }} onClick={() => pasarUno(p.id)}>
            {p.precioHoy ? `Pasar a la venta a ${pesos(r.publico)}` : `Ponerlo a la venta a ${pesos(r.publico)}`}
          </button>
        ) : r.ok && p.cartel ? (
          <p className="pr-nota ojo">
            Pasado a la venta: la caja lo cobra cuando el operativo ponga el cartel. Hasta entonces cobra {pesos(p.cartel.cajaLista)} (efectivo{" "}
            {pesos(p.cartel.cajaEfectivo ?? p.cartel.cajaLista)}).
          </p>
        ) : r.ok ? (
          <p className="pr-nota ok">Ya está a la venta a este precio.</p>
        ) : null}
        {!r.costo && (
          <p className="pr-nota mal">{!r.ok ? r.error : ""}</p>
        )}
        {!r.ok && r.costo && <p className="pr-nota mal">{r.error}</p>}
      </div>

      <div className="pr-caja">
        <h3>Cuánto ganás según cómo paga</h3>
        {r.ok ? (
          <>
            {/* El que paga en efectivo paga el precio de efectivo: una sola fila,
                no una a precio de lista que nunca se cobra y otra con descuento. */}
            {MEDIOS.map((m) => {
              const nombre = m.nombre.split(" ")[0];
              const titulo = m.clave === "efectivo" && r.descuentoEfectivo > 0 ? `${nombre} (${pesos(r.efectivo)})` : nombre;
              return filaMedio(m.clave === cfg.escenario ? `${titulo} · base` : titulo, m.clave === "efectivo" ? r.enEfectivo : r.porMedio[m.clave]);
            })}
            <p className={`pr-nota ${r.descuentoMaximoEfectivo >= r.descuentoEfectivo ? "ok" : "mal"}`}>
              Podés hacer hasta <b>{pct(Math.max(0, r.descuentoMaximoEfectivo))}</b> de descuento en efectivo y seguir arriba del mínimo ({pct(minimo)}).
              {r.descuentoMaximoEfectivo < r.descuentoEfectivo && " El descuento que tiene hoy lo deja abajo."}
            </p>
            {r.enEscenario.margen < minimo && <p className="pr-nota mal">Con {nombreMedio(cfg.escenario).toLowerCase()} ganás menos que el margen mínimo.</p>}
          </>
        ) : (
          <p className="pr-tenue">Completá los datos del producto para ver la cuenta.</p>
        )}
      </div>

      <div className="pr-caja">
        {/* Con candado: se ven, y para cambiarlos hay que tocar "Editar datos".
            Así un toque sin querer no cambia el costo (Gonzalo, 2026-10-29). */}
        <h3 className="pr-h3-fila">
          Datos del producto
          <button type="button" className={`pr-btn chico${editando ? " prim" : ""}`} onClick={() => setEditando((x) => !x)}>
            {editando ? "Listo" : "Editar datos"}
          </button>
        </h3>
        {!editando ? (
          <dl className="pr-datos">
            <div>
              <dt>Se compra</dt>
              <dd>{esGranel ? (g?.unidad === "CAJA" ? "Por caja" : "A granel") : "Envasado"}</dd>
            </div>
            {esGranel ? (
              <>
                <div>
                  <dt>Producto del proveedor</dt>
                  <dd>
                    {g?.nombre ?? "—"}
                    {g?.idItem ? " · Alifrut" : ""}
                  </dd>
                </div>
                {g?.idItem && (
                  <div>
                    <dt>Marca (solo interno)</dt>
                    <dd>{g.marcaOrigen ?? "Sin marca · a granel de Alifrut"}</dd>
                  </div>
                )}
                {g?.unidad !== "CAJA" && (
                  <div>
                    <dt>Gramos de la bolsita</dt>
                    <dd>{p.gramos ? `${p.gramos} g` : "—"}</dd>
                  </div>
                )}
              </>
            ) : (
              <div>
                <dt>Costo neto por unidad</dt>
                <dd>{p.costoUnidad ? pesos(p.costoUnidad, 2) : "—"}</dd>
              </div>
            )}
            <div>
              <dt>Bolsita / envase</dt>
              <dd>{p.idEnvase ? (() => { const e = envases.find((x) => x.id === p.idEnvase); return e ? `${e.nombre} · ${pesos(e.costo)}` : "—"; })() : "Sin envase"}</dd>
            </div>
            <div>
              <dt>IVA de venta</dt>
              <dd>{(p.iva ?? cfg.ivaGeneral).toLocaleString("es-AR")} %</dd>
            </div>
          </dl>
        ) : (
        <div className="pr-campos">
          <div className="ancho" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 600, color: "var(--tinta-2)" }}>Se compra</span>
            <span className="pr-seg">
              <button
                type="button"
                aria-pressed={esGranel}
                disabled={granel.length === 0}
                title={granel.length === 0 ? "Primero cargá lo que viene a granel en Costos de compra" : ""}
                onClick={() => !esGranel && granel[0] && cambiarProducto(p.id, { idGranel: granel[0].id }, { idGranel: granel[0].id })}
              >
                A granel
              </button>
              <button type="button" aria-pressed={!esGranel} onClick={() => esGranel && cambiarProducto(p.id, { idGranel: null }, { idGranel: null })}>
                Envasado
              </button>
            </span>
          </div>
          {esGranel ? (
            <>
              <label className={g?.unidad === "CAJA" ? "ancho" : undefined}>
                De qué producto del proveedor
                <select value={p.idGranel ?? ""} onChange={(e) => cambiarProducto(p.id, { idGranel: e.target.value }, { idGranel: e.target.value })}>
                  {granel.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nombre}
                      {x.idItem ? " · Alifrut" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label hidden={g?.unidad === "CAJA"}>
                Gramos de la bolsita
                <input
                  inputMode="numeric"
                  defaultValue={p.gramos ?? ""}
                  onChange={(e) => {
                    const v = aNumero(e.target.value);
                    cambiarProducto(p.id, { gramos: v }, { gramos: v });
                  }}
                />
              </label>
            </>
          ) : (
            <label className="ancho">
              Costo neto por unidad (sin IVA)
              <input
                inputMode="decimal"
                defaultValue={p.costoUnidad ?? ""}
                onChange={(e) => {
                  const v = aNumero(e.target.value);
                  if (v && v > 0) cambiarProducto(p.id, { costoUnidad: v }, { costo: v });
                }}
              />
            </label>
          )}
          <label>
            Bolsita / envase
            <select
              value={p.idEnvase ?? ""}
              onChange={(e) => {
                const v = e.target.value || null;
                cambiarProducto(p.id, { idEnvase: v, costoExtra: v ? envases.find((x) => x.id === v)?.costo ?? 0 : 0 }, { idEnvase: v });
              }}
            >
              <option value="">Sin envase (ya viene envasado)</option>
              {envases.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nombre} · {pesos(x.costo)}
                </option>
              ))}
            </select>
          </label>
          <label>
            IVA de venta
            <select
              value={String(p.iva ?? cfg.ivaGeneral)}
              onChange={(e) => {
                const v = Number(e.target.value);
                cambiarProducto(p.id, { iva: v }, { iva: v });
              }}
            >
              <option value="21">21 %</option>
              <option value="10.5">10,5 %</option>
            </select>
          </label>
        </div>
        )}
        <p className="pr-tenue" style={{ fontSize: 12, marginTop: 9 }}>
          Costo actualizado el {fecha(g?.actualizadoEl ?? p.costoActualizadoEl)}
          {g && g.costoAnterior != null && g.costo !== g.costoAnterior && (
            <span className="pr-sube">
              {" "}
              · {g.costo > g.costoAnterior ? "subió" : "bajó"} {pct(g.costo / g.costoAnterior - 1)}
            </span>
          )}
        </p>
      </div>
    </div>
  );
}

// ---------- Costos de compra ----------

function Costos(props: {
  granel: GranelDelModulo[];
  setGranel: React.Dispatch<React.SetStateAction<GranelDelModulo[]>>;
  envases: Envase[];
  setEnvases: React.Dispatch<React.SetStateAction<Envase[]>>;
  proveedores: { id: string; nombre: string }[];
  productos: ProductoDelModulo[];
  cfg: ConfigPrecios;
  cambiarGranel: (id: string, cambios: Partial<GranelDelModulo>) => void;
  cambiarEnvase: (id: string, cambios: Partial<Envase>) => void;
  cambiarConfig: (local: Partial<ConfigPrecios>, servidor: CambiosConfig) => void;
  avisar: (t: string, mal?: boolean) => void;
}) {
  const [nuevo, setNuevo] = useState({ nombre: "", costo: "", unidad: "KG" as Granel["unidad"], kgBulto: "", idProveedor: "" });
  const [nuevoEnv, setNuevoEnv] = useState({ nombre: "", costo: "" });
  const [creando, setCreando] = useState(false);

  async function crearGranel() {
    setCreando(true);
    const r = await guardarGranel(null, { nombre: nuevo.nombre, idProveedor: nuevo.idProveedor || null, costo: nuevo.costo, unidad: nuevo.unidad, kgBulto: nuevo.kgBulto });
    setCreando(false);
    if (r.error || !r.id) return props.avisar(r.error ?? "No se pudo crear.", true);
    props.setGranel((gs) => [
      ...gs,
      {
        id: r.id!,
        nombre: nuevo.nombre.trim(),
        costo: aNumero(nuevo.costo) ?? 0,
        unidad: nuevo.unidad,
        kgBulto: nuevo.unidad !== "KG" ? aNumero(nuevo.kgBulto) : null,
        idItem: null,
        marcaOrigen: null,
        idProveedor: nuevo.idProveedor || null,
        costoAnterior: null,
        actualizadoEl: new Date().toISOString(),
      },
    ]);
    setNuevo({ nombre: "", costo: "", unidad: "KG", kgBulto: "", idProveedor: "" });
    props.avisar("Agregado");
  }
  async function crearEnvase() {
    setCreando(true);
    const r = await guardarEnvase(null, nuevoEnv);
    setCreando(false);
    if (r.error || !r.id) return props.avisar(r.error ?? "No se pudo crear.", true);
    props.setEnvases((es) => [...es, { id: r.id!, nombre: nuevoEnv.nombre.trim(), costo: aNumero(nuevoEnv.costo) ?? 0 }]);
    setNuevoEnv({ nombre: "", costo: "" });
    props.avisar("Agregada");
  }

  return (
    <div className="pr-grid">
      <section className="pr-tarjeta pr-ancho">
        <h2>Lo que se compra a otros proveedores</h2>
        <p className="baj">Lo de Alifrut no se carga acá: sale de su lista, en la pestaña Productos Alifrut.</p>
        <p className="baj">
          El costo de la lista del proveedor, sin IVA. Si viene por bolsa (por ejemplo, avena en bolsa de 3 kg), poné el precio de la bolsa y cuántos kg trae: el
          sistema saca el costo por kg. Un cambio acá recalcula todos los tamaños que salen de él (100 g, 250 g…).
        </p>
        <div className="pr-env">
          <table className="pr-costos">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Proveedor</th>
                <th style={{ textAlign: "right" }}>Costo neto</th>
                <th>Viene</th>
                <th style={{ textAlign: "right" }}>Kg / unidades</th>
                <th style={{ textAlign: "right" }}>Por kg / c.u.</th>
                <th>Tamaños</th>
                <th>Actualizado</th>
              </tr>
            </thead>
            <tbody>
              {props.granel.filter((g) => !g.idItem).map((g) => {
                const porKg = costoPorKg(g);
                const usos = props.productos.filter((p) => p.idGranel === g.id).length;
                return (
                  <tr key={g.id}>
                    <td>
                      <input defaultValue={g.nombre} onChange={(e) => e.target.value.trim() && props.cambiarGranel(g.id, { nombre: e.target.value })} aria-label="Nombre" />
                    </td>
                    <td>
                      <select value={g.idProveedor ?? ""} onChange={(e) => props.cambiarGranel(g.id, { idProveedor: e.target.value || null })} aria-label="Proveedor">
                        <option value="">—</option>
                        {props.proveedores.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nombre}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ width: 130 }}>
                      <input
                        className="n"
                        inputMode="decimal"
                        defaultValue={g.costo}
                        onChange={(e) => {
                          const v = aNumero(e.target.value);
                          if (v && v > 0) props.cambiarGranel(g.id, { costo: v });
                        }}
                        aria-label="Costo neto"
                      />
                    </td>
                    <td style={{ width: 120 }}>
                      <select value={g.unidad} onChange={(e) => props.cambiarGranel(g.id, { unidad: e.target.value as Granel["unidad"], kgBulto: e.target.value !== "KG" ? g.kgBulto ?? 1 : null })} aria-label="Viene">
                        <option value="KG">por kg</option>
                        <option value="BULTO">por bolsa</option>
                        <option value="CAJA">por caja</option>
                      </select>
                    </td>
                    <td style={{ width: 110 }}>
                      {g.unidad !== "KG" ? (
                        <input
                          className="n"
                          inputMode="decimal"
                          defaultValue={g.kgBulto ?? ""}
                          onChange={(e) => {
                            const v = aNumero(e.target.value);
                            if (v && v > 0) props.cambiarGranel(g.id, { kgBulto: v });
                          }}
                          aria-label={g.unidad === "CAJA" ? "Unidades de la caja" : "Kg de la bolsa"}
                        />
                      ) : (
                        <span className="pr-tenue">—</span>
                      )}
                    </td>
                    <td className="n" style={{ textAlign: "right" }}>
                      {pesos(porKg, 2)}
                    </td>
                    <td className="pr-tenue">{usos}</td>
                    <td>
                      {fecha(g.actualizadoEl)}
                      {g.costoAnterior != null && g.costo !== g.costoAnterior && (
                        <span className="pr-sube">
                          {" "}
                          {g.costo > g.costoAnterior ? "▲" : "▼"} {pct(Math.abs(g.costo / g.costoAnterior - 1))}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td>
                  <input value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="Nuevo: ej. Castañas de cajú" aria-label="Nombre del nuevo" />
                </td>
                <td>
                  <select value={nuevo.idProveedor} onChange={(e) => setNuevo({ ...nuevo, idProveedor: e.target.value })} aria-label="Proveedor del nuevo">
                    <option value="">—</option>
                    {props.proveedores.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className="n" inputMode="decimal" value={nuevo.costo} onChange={(e) => setNuevo({ ...nuevo, costo: e.target.value })} placeholder="Costo" aria-label="Costo del nuevo" />
                </td>
                <td>
                  <select value={nuevo.unidad} onChange={(e) => setNuevo({ ...nuevo, unidad: e.target.value as Granel["unidad"] })} aria-label="Viene">
                    <option value="KG">por kg</option>
                    <option value="BULTO">por bolsa</option>
                    <option value="CAJA">por caja</option>
                  </select>
                </td>
                <td>
                  {nuevo.unidad !== "KG" && (
                    <input className="n" inputMode="decimal" value={nuevo.kgBulto} onChange={(e) => setNuevo({ ...nuevo, kgBulto: e.target.value })} placeholder={nuevo.unidad === "CAJA" ? "unid." : "kg"} aria-label="Kg de la bolsa o unidades de la caja" />
                  )}
                </td>
                <td colSpan={3}>
                  <button type="button" className="pr-btn chico prim" disabled={creando || !nuevo.nombre.trim() || !nuevo.costo} onClick={crearGranel}>
                    Agregar
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="baj" style={{ marginTop: 10, marginBottom: 0 }}>
          Para que un producto salga de un granel, abrilo en la Lista de precios y en «Se compra» elegí «A granel».
        </p>
      </section>

      <section className="pr-tarjeta">
        <h2>Bolsitas y etiquetas</h2>
        <p className="baj">Lo que cuesta cada bolsita, sin la etiqueta. Cambiás el precio una vez y se recalcula todo lo que la usa.</p>
        <table className="pr-costos" style={{ minWidth: 0 }}>
          <tbody>
            {props.envases.map((e) => (
              <tr key={e.id}>
                <td>
                  <input defaultValue={e.nombre} onChange={(ev) => ev.target.value.trim() && props.cambiarEnvase(e.id, { nombre: ev.target.value })} aria-label="Nombre de la bolsita" />
                </td>
                <td style={{ width: 120 }}>
                  <input
                    className="n"
                    inputMode="decimal"
                    defaultValue={e.costo}
                    onChange={(ev) => {
                      const v = aNumero(ev.target.value);
                      if (v != null && v >= 0) props.cambiarEnvase(e.id, { costo: v });
                    }}
                    aria-label="Costo de la bolsita"
                  />
                </td>
              </tr>
            ))}
            <tr>
              <td>
                <input value={nuevoEnv.nombre} onChange={(e) => setNuevoEnv({ ...nuevoEnv, nombre: e.target.value })} placeholder="Nueva: ej. Frasco 500 cc" aria-label="Nombre de la nueva bolsita" />
              </td>
              <td>
                <input className="n" inputMode="decimal" value={nuevoEnv.costo} onChange={(e) => setNuevoEnv({ ...nuevoEnv, costo: e.target.value })} placeholder="Costo" aria-label="Costo de la nueva" />
              </td>
            </tr>
          </tbody>
        </table>
        <div style={{ marginTop: 8 }}>
          <button type="button" className="pr-btn chico" disabled={creando || !nuevoEnv.nombre.trim() || nuevoEnv.costo === ""} onClick={crearEnvase}>
            Agregar bolsita
          </button>
        </div>
        {/* Aparte de la bolsita: es la misma para todas y el precio llega
            después (Gonzalo, 2026-10-28: "todavía no lo tengo"). */}
        <div className="pr-fila" style={{ marginTop: 14 }}>
          <span>
            Etiqueta ($ por bolsita)
            <small>{props.cfg.etiqueta > 0 ? "Se suma a todo lo que se embolsa." : "Todavía sin cargar: los precios salen sin la etiqueta."}</small>
          </span>
          <input
            type="text"
            inputMode="decimal"
            defaultValue={props.cfg.etiqueta || ""}
            placeholder="0"
            onChange={(e) => {
              const v = e.target.value.trim() === "" ? 0 : aNumero(e.target.value);
              if (v != null && v >= 0) props.cambiarConfig({ etiqueta: v }, { etiqueta: v });
            }}
            aria-label="Costo de la etiqueta por bolsita"
          />
        </div>
      </section>

      <section className="pr-tarjeta">
        <h2>Merma de fraccionado</h2>
        <p className="baj">Lo que se pierde al fraccionar: polvo, rotos y el poquito de más que siempre se pone en la balanza. Se suma al costo de lo que viene a granel.</p>
        <div className="pr-fila">
          <span>
            Merma (%)<small>Entre 2 % y 4 % es lo habitual hasta medirlo de verdad</small>
          </span>
          <input
            type="number"
            step="0.5"
            defaultValue={props.cfg.merma}
            onChange={(e) => {
              const v = aNumero(e.target.value);
              if (v != null && v >= 0) props.cambiarConfig({ merma: v }, { merma: v });
            }}
          />
        </div>
      </section>
    </div>
  );
}

// ---------- Configuración ----------

function Configuracion({
  cfg,
  minimo,
  puedeConfigurar,
  cambiarConfig,
  avisar,
}: {
  cfg: ConfigPrecios;
  minimo: number;
  puedeConfigurar: boolean;
  cambiarConfig: (local: Partial<ConfigPrecios>, servidor: CambiosConfig) => void;
  avisar: (t: string, mal?: boolean) => void;
}) {
  const [trayendo, setTrayendo] = useState(false);
  const [clave, setClave] = useState(0); // para refrescar los casilleros al traer datos

  const numeroFila = (k: keyof CambiosConfig & keyof ConfigPrecios, titulo: string, sub: string, paso = "0.01") => (
    <div className="pr-fila">
      <span>
        {titulo}
        {sub && <small>{sub}</small>}
      </span>
      <input
        type="number"
        step={paso}
        defaultValue={cfg[k] as number}
        disabled={!puedeConfigurar}
        onChange={(e) => {
          const v = aNumero(e.target.value);
          if (v != null) cambiarConfig({ [k]: v } as Partial<ConfigPrecios>, { [k]: v } as CambiosConfig);
        }}
      />
    </div>
  );
  const comision = (m: Medio) => {
    const clave = m === "qr" ? "comisionQr" : m === "debito" ? "comisionDebito" : "comisionCredito";
    return (
      <input
        type="number"
        step="0.01"
        defaultValue={cfg.comisiones[m]}
        disabled={m === "efectivo" || !puedeConfigurar}
        onChange={(e) => {
          const v = aNumero(e.target.value);
          if (v != null && m !== "efectivo") cambiarConfig({ comisiones: { ...cfg.comisiones, [m]: v } }, { [clave]: v } as CambiosConfig);
        }}
        aria-label={`Comisión ${nombreMedio(m)}`}
      />
    );
  };
  function tildar(m: Medio, k: keyof Descuenta, valor: boolean) {
    const descuenta = { ...cfg.descuenta, [m]: { ...cfg.descuenta[m], [k]: valor } };
    cambiarConfig({ descuenta }, { descuenta });
  }
  async function traer() {
    setTrayendo(true);
    const r = await traerGastosYVentas();
    setTrayendo(false);
    if (r.error) return avisar(r.error, true);
    cambiarConfig({ gastosFijos: r.gastos ?? 0, ventas: r.ventas ?? 0 }, {});
    setClave((n) => n + 1);
    avisar(`Listo: promedio de ${r.meses?.length ?? 0} ${r.meses?.length === 1 ? "mes" : "meses"} del Estado de Resultados.`);
  }

  // La prueba de Gonzalo, con sus números fijos.
  const prueba = calcularPrecio(PRUEBA_PRECIO.producto, PRUEBA_PRECIO.cfg, new Map(), new Map());
  const ok = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const e = PRUEBA_PRECIO.esperado;

  return (
    <div className="pr-grid">
      {!puedeConfigurar && <p className="pr-aviso ojo pr-ancho">Para cambiar estos números hace falta el permiso de editar la Configuración.</p>}
      <section className="pr-tarjeta">
        <h2>Impuestos</h2>
        <p className="baj">Son los mismos de la pantalla Configuración: cambiarlos acá los cambia en Rentabilidad y el resultado del mes.</p>
        <div className="pr-conf">
          {numeroFila("ivaGeneral", "IVA general (%)", "Cada producto puede tener el suyo (21 % o 10,5 %)", "0.5")}
          {numeroFila("iibb", "Ingresos Brutos (%)", "Sobre el precio sin IVA")}
          {numeroFila("cheque", "Impuesto a los débitos y créditos (%)", "Sobre el total cobrado")}
          {numeroFila("sircreb", "SIRCREB (%)", "Sobre el total cobrado")}
          <div className="pr-fila">
            <span>
              ¿El SIRCREB se descuenta de Ingresos Brutos?
              <small>{cfg.sircrebDescontable ? "Sí: es un adelanto de IIBB, no se suma al precio" : "No: se suma como costo"}</small>
            </span>
            <button
              type="button"
              className="pr-sw"
              role="switch"
              aria-checked={cfg.sircrebDescontable}
              disabled={!puedeConfigurar}
              onClick={() => cambiarConfig({ sircrebDescontable: !cfg.sircrebDescontable }, { sircrebDescontable: !cfg.sircrebDescontable })}
              aria-label="SIRCREB descontable de Ingresos Brutos"
            />
          </div>
        </div>
      </section>

      <section className="pr-tarjeta pr-ancho">
        <h2>Medios de pago</h2>
        <p className="baj">Comisión sin IVA (la misma de Configuración). Tildá qué se resta en cada medio: cambia la ganancia que ves, no el precio de lista.</p>
        <div className="pr-env">
          <table className="pr-medios">
            <thead>
              <tr>
                <th>Medio</th>
                <th>Comisión %</th>
                <th>IVA</th>
                <th>IIBB</th>
                <th>Comisión</th>
                <th>Cheque</th>
                <th>SIRCREB</th>
              </tr>
            </thead>
            <tbody>
              {MEDIOS.map((m) => (
                <tr key={m.clave}>
                  <td>{m.nombre}</td>
                  <td>{comision(m.clave)}</td>
                  {(["iva", "iibb", "com", "cheque", "sircreb"] as (keyof Descuenta)[]).map((k) => (
                    <td key={k}>
                      <input
                        type="checkbox"
                        checked={cfg.descuenta[m.clave][k]}
                        disabled={!puedeConfigurar || (k === "sircreb" && cfg.sircrebDescontable)}
                        onChange={(ev) => tildar(m.clave, k, ev.target.checked)}
                        aria-label={`${m.nombre}: restar ${k}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="nota">
                <td colSpan={7}>
                  El precio de lista siempre lleva IVA e IIBB, porque es el que cobra la caja. Con el SIRCREB descontable de IIBB, no se resta en ningún medio.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 10 }}>
          <span style={{ fontWeight: 600 }}>El precio de lista se calcula para</span>
          <div className="pr-radio">
            {MEDIOS.map((m) => (
              <button key={m.clave} type="button" aria-pressed={cfg.escenario === m.clave} disabled={!puedeConfigurar} onClick={() => cambiarConfig({ escenario: m.clave }, { escenario: m.clave })}>
                {m.nombre}
              </button>
            ))}
          </div>
          <p className="baj" style={{ marginTop: 6, marginBottom: 0 }}>
            El peor caso es tarjeta de crédito: así ningún medio te deja abajo.
          </p>
        </div>
      </section>

      <section className="pr-tarjeta" key={`margen-${clave}`}>
        <h2>Margen</h2>
        <p className="baj">El margen mínimo es lo que necesitás para cubrir los gastos fijos, más un colchón.</p>
        <div className="pr-conf">
          {numeroFila("margenDefecto", "Margen por defecto (%)", "Si el producto y su rubro no tienen uno propio", "1")}
          {numeroFila("gastosFijos", "Gastos fijos por mes ($)", "Alquiler, sueldos, servicios…", "1000")}
          {numeroFila("ventas", "Ventas por mes con IVA ($)", "", "1000")}
          {numeroFila("colchon", "Colchón (%)", "", "1")}
          <div className="pr-fila">
            <span>
              Margen mínimo<small>Gastos fijos ÷ ventas sin IVA + colchón. Sin datos: 10 %</small>
            </span>
            <b className="n" style={{ textAlign: "right", fontSize: 16 }}>
              {pct(minimo)}
            </b>
          </div>
        </div>
        <button type="button" className="pr-btn chico" style={{ marginTop: 10 }} disabled={trayendo || !puedeConfigurar} onClick={traer}>
          {trayendo ? "Calculando…" : "Traer gastos y ventas del Estado de Resultados (últimos 3 meses)"}
        </button>
      </section>

      <section className="pr-tarjeta">
        <h2>Redondeo, efectivo y avisos</h2>
        <p className="baj">Los precios se redondean siempre hacia arriba.</p>
        <div className="pr-conf">
          {numeroFila("redondeo", "Redondear a múltiplos de ($)", "Es el mismo redondeo de todo el sistema", "10")}
          {numeroFila("descuentoEfectivo", "Descuento por efectivo (%)", "Cada rubro o producto puede tener el suyo", "1")}
          {numeroFila("tolerancia", "Avisar si el precio de hoy difiere más de (%)", "Para no cambiar la góndola por diferencias chicas", "0.5")}
        </div>
      </section>

      <section className="pr-tarjeta pr-ancho">
        <h2>Prueba de la fórmula</h2>
        <p className="baj">
          Tus números: costo $1.150, margen 35 %, crédito 6,49 %, QR 0,8 %, cheque 0,6 %, SIRCREB descontable y redondeo a $50. Usa esos valores fijos, aparte de la
          configuración: si alguno sale en rojo, la cuenta está mal.
        </p>
        {prueba.ok && (
          <div className="pr-prueba">
            {[
              ["Precio neto", prueba.neto, e.neto, 2],
              ["Con IVA", prueba.conIva, e.conIva, 2],
              ["Al público", prueba.publico, e.publico, 0],
              ["Ganancia con crédito", prueba.porMedio.credito.ganancia, e.credito, 2],
              ["Ganancia con QR", prueba.porMedio.qr.ganancia, e.qr, 2],
              ["Ganancia en efectivo", prueba.porMedio.efectivo.ganancia, e.efectivo, 2],
            ].map(([t, v, esperado, dec]) => (
              <div key={t as string} className={ok(v as number, esperado as number) ? "ok" : "mal"}>
                <span>{t as string}</span>
                <b>
                  {pesos(v as number, dec as number)} {ok(v as number, esperado as number) ? "✓" : "✗"}
                </b>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ---------- Pasar a la venta ----------

function PasarALaVenta({
  items,
  onCerrar,
  onListo,
  onError,
  marcasFabrica,
  minimo,
  ganaHoy,
  soloUno,
}: {
  items: { p: ProductoDelModulo; r: Extract<ResultadoPrecio, { ok: true }> }[];
  onCerrar: () => void;
  onListo: (n: number, ids: string[], esperan: number) => void;
  onError: (e: string) => void;
  marcasFabrica?: Record<string, string>;
  /** Margen mínimo (fracción): por debajo, «Ganás» va en naranja. */
  minimo: number;
  /** Cuánto se gana hoy, al precio de la góndola y con el costo de ahora. */
  ganaHoy: (p: ProductoDelModulo) => Ganancia | null;
  /** Desde el botón de un producto: ese va tildado aunque baje. */
  soloUno: boolean;
}) {
  // Los que bajan el precio vienen destildados (Gonzalo, 23/12): se pasan solo si los tilda.
  const baja = (i: (typeof items)[number]) => Boolean(i.p.precioHoy && i.r.publico < i.p.precioHoy);
  const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(items.filter((i) => soloUno || !baja(i)).map((i) => i.p.id)));
  const pctG = (g: Ganancia | null | undefined) => (g == null || !Number.isFinite(g.margen) ? "—" : `${(Math.round(g.margen * 1000) / 10).toLocaleString("es-AR")} %`);
  const colorG = (g: Ganancia | null | undefined) => (g && g.margen >= minimo + 0.05 ? "#047857" : "#b45309");
  const [enviando, setEnviando] = useState(false);

  async function confirmar() {
    setEnviando(true);
    const r = await pasarALaVenta([...elegidos]);
    setEnviando(false);
    if (r.error) return onError(r.error);
    onListo(r.cambiados ?? 0, [...elegidos], r.esperan ?? 0);
  }

  return (
    <div className="pr-fondo" role="dialog" aria-modal="true" aria-labelledby="pasar-titulo" onClick={onCerrar}>
      <div className="pr-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="pasar-titulo">Pasar a la venta</h2>
          <p>
            Se crea la tarea de cambiar el cartel de góndola. La caja, el tótem, la pantalla asesora y los pedidos cobran el precio nuevo{" "}
            <b>recién cuando el operativo pone el cartel</b> y lo marca como puesto: así nunca se cobra distinto de lo que dice la góndola. Un producto que
            todavía no tenía precio entra al toque.
          </p>
        </header>
        <div className="cuerpo">
          <table className="pr-cambios">
            <tbody>
              {items.map(({ p, r }) => (
                <tr key={p.id}>
                  <td style={{ width: 28 }}>
                    <input
                      type="checkbox"
                      checked={elegidos.has(p.id)}
                      onChange={(e) => {
                        const n = new Set(elegidos);
                        if (e.target.checked) n.add(p.id);
                        else n.delete(p.id);
                        setElegidos(n);
                      }}
                      aria-label={`Pasar ${p.nombre}`}
                    />
                  </td>
                  <td>
                    {p.nombre}
                    {marcasFabrica?.[p.id] && <span className="pr-tenue"> ({marcasFabrica[p.id]})</span>}
                    {baja({ p, r }) && (
                      <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#b45309" }}>Baja el precio{soloUno ? "" : ": tildalo solo si querés bajarlo"}</span>
                    )}
                  </td>
                  <td className="n">
                    {pesos(p.precioHoy)} → <b>{pesos(r.publico)}</b>
                  </td>
                  <td className="n pr-tenue">
                    efectivo {pesos(p.efectivoHoy ?? p.precioHoy)} → {pesos(r.efectivo)}
                  </td>
                  <td className="n" title="Lo que te queda limpio, pagando con tarjeta">
                    ganás{" "}
                    {p.precioHoy ? (
                      <>
                        <span style={{ color: colorG(ganaHoy(p)) }}>{pctG(ganaHoy(p))}</span> →{" "}
                      </>
                    ) : null}
                    <b style={{ color: colorG(r.enEscenario) }}>{pctG(r.enEscenario)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer>
          <span className="pr-tenue" style={{ marginRight: "auto", fontSize: 13 }}>
            {elegidos.size} de {items.length}
          </span>
          <button type="button" className="pr-btn" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="button" className="pr-btn prim" disabled={enviando || elegidos.size === 0} onClick={confirmar}>
            {enviando ? "Pasando…" : `Pasar ${elegidos.size} a la venta`}
          </button>
        </footer>
      </div>
    </div>
  );
}
