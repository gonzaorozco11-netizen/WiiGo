"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { armarPedidoProveedor, productosDelProveedor, type ProductoParaAgregar } from "@/app/(app)/compras/pedir/actions";
import { coincide } from "@/components/FiltroSeleccion";
import { kgAGramos } from "@/lib/gramos";

// Pedido nuevo en blanco al proveedor (Gonzalo, 2/12: «uno nuevo, no de lo que
// me dice ahí»). Se elige cada producto y su cantidad; recién al guardar se crea
// el pedido (armarPedidoProveedor), así no quedan pedidos vacíos dando vueltas.
// Después sigue igual que el sugerido: cargarlo en la web y Recepción.

// En la unidad del proveedor (3/12): el granel por kilo o por bolsa cerrada, lo
// envasado por unidad o por caja. `cantidad` es lo que se guarda: gramos o unidades.
type Renglon = { p: ProductoParaAgregar; cantidad: number };

const kg = (g: number) => `${(g / 1000).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg`;
const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString("es-AR")} ${n === 1 ? uno : varios}`;

/** Cómo se vende: «bolsa cerrada de 5 kg», «por kilo», «caja de 12», «por unidad». */
function comoSeVende(p: ProductoParaAgregar) {
  if (p.unidad === "BULTO") return `bolsa cerrada de ${kg(p.paso)}`;
  if (p.unidad === "KG") return "por kilo";
  if (p.unidad === "CAJA") return `caja de ${p.paso}`;
  return "por unidad";
}
/** Lo que se escribe en el casillero. */
function etiquetaCantidad(p: ProductoParaAgregar) {
  if (p.unidad === "BULTO") return `Bolsas de ${kg(p.paso)}`;
  if (p.unidad === "KG") return "Kilos";
  if (p.unidad === "CAJA") return `Cajas de ${p.paso}`;
  return "Unidades";
}
/** Lo escrito → gramos (granel) o unidades. */
function aCantidad(p: ProductoParaAgregar, texto: string) {
  if (p.unidad === "KG") return kgAGramos(texto);
  const n = Math.round(Number(texto.replace(",", ".")));
  if (!n || n <= 0) return 0;
  return p.unidad === "BULTO" || p.unidad === "CAJA" ? n * p.paso : n;
}
const mostrar = (r: Renglon) => {
  if (r.p.unidad === "BULTO") return `${plural(r.cantidad / r.p.paso, "bolsa", "bolsas")} de ${kg(r.p.paso)} (${kg(r.cantidad)})`;
  if (r.p.unidad === "KG") return kg(r.cantidad);
  if (r.p.unidad === "CAJA") return `${plural(r.cantidad / r.p.paso, "caja", "cajas")} (${r.cantidad} u.)`;
  return plural(r.cantidad, "unidad", "unidades");
};

export default function PedidoNuevoApp({
  proveedor,
  idLocal,
  puedeCargar,
}: {
  proveedor: { id: string; nombre: string };
  idLocal: string;
  puedeCargar: boolean;
}) {
  const router = useRouter();
  const [productos, setProductos] = useState<ProductoParaAgregar[] | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [elegido, setElegido] = useState<ProductoParaAgregar | null>(null);
  const [cantidad, setCantidad] = useState("");
  const [renglones, setRenglones] = useState<Renglon[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mandado, setMandado] = useState(false);
  const [guardando, start] = useTransition();

  useEffect(() => {
    productosDelProveedor(proveedor.id).then((r) => {
      if (r.error) setError(r.error);
      setProductos(r.productos);
    });
  }, [proveedor.id]);

  const yaEstan = useMemo(() => new Set(renglones.map((r) => r.p.idVariante)), [renglones]);
  const visibles = useMemo(
    () => (productos ?? []).filter((p) => busqueda.trim() && coincide([p.nombre, ...p.para], busqueda)).slice(0, 10),
    [productos, busqueda]
  );

  function agregar() {
    if (!elegido) return;
    const n = aCantidad(elegido, cantidad);
    if (!n || n <= 0) return setError(`Poné cuántas: ${etiquetaCantidad(elegido).toLowerCase()}.`);
    setError(null);
    setRenglones((rs) =>
      yaEstan.has(elegido.idVariante) ? rs.map((r) => (r.p.idVariante === elegido.idVariante ? { ...r, cantidad: r.cantidad + n } : r)) : [...rs, { p: elegido, cantidad: n }]
    );
    setElegido(null);
    setBusqueda("");
    setCantidad("");
  }

  function guardar() {
    if (renglones.length === 0) return;
    setError(null);
    start(async () => {
      const r = await armarPedidoProveedor(
        proveedor.id,
        idLocal,
        renglones.map((x) => ({ idVariante: x.p.idVariante, cantidad: x.cantidad }))
      );
      if (r.error || !r.idOrden) return setError(r.error ?? "No se pudo guardar el pedido.");
      if (puedeCargar) router.push(`/compras/pedir/${r.idOrden}`);
      else setMandado(true);
    });
  }

  if (mandado) {
    return (
      <div className="max-w-md mx-auto text-center py-14">
        <p className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-700 grid place-items-center text-2xl font-bold mx-auto mb-3">✓</p>
        <h1 className="text-lg font-semibold text-neutral-900">Se lo mandaste a Gonzalo</h1>
        <p className="text-sm text-neutral-500 mt-1">Lo carga en la web de {proveedor.nombre} y después aparece en Recepción.</p>
      </div>
    );
  }

  const kilos = renglones.filter((r) => r.p.esGranel).reduce((a, r) => a + r.cantidad, 0) / 1000;
  const unidades = renglones.filter((r) => !r.p.esGranel).reduce((a, r) => a + r.cantidad, 0);

  return (
    <div className="max-w-2xl mx-auto pb-28">
      <Link href="/compras/pedir" className="text-sm text-accent hover:underline">
        ← Volver al pedido sugerido
      </Link>
      <h1 className="text-xl font-semibold text-neutral-900 mt-2">Pedido nuevo a {proveedor.nombre}</h1>
      <p className="text-sm text-neutral-500 mt-0.5 mb-4">Buscá cada producto y poné cuánto querés. Después lo cargás en la web de {proveedor.nombre}, como siempre.</p>

      <div className="rounded-xl border-2 border-sky-300 bg-white p-3 mb-5">
        {!elegido ? (
          <>
            <label htmlFor="pn-buscar" className="block text-sm font-semibold text-sky-900 mb-2">
              Agregar un producto
            </label>
            <input
              id="pn-buscar"
              type="search"
              autoFocus
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscá el producto: avena, tostadas, chips…"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-accent"
            />
            {productos === null && <p className="text-xs text-neutral-500 mt-2">Cargando productos…</p>}
            <ul className="mt-2 flex flex-col gap-1">
              {visibles.map((p) => (
                <li key={p.idVariante}>
                  <button
                    type="button"
                    onClick={() => setElegido(p)}
                    className="w-full text-left rounded-lg px-3 py-2 text-sm hover:bg-neutral-50 border border-neutral-100"
                  >
                    {p.nombre}
                    <span className="ml-2 text-[11px] font-semibold text-amber-700">{comoSeVende(p)}</span>
                    {yaEstan.has(p.idVariante) && <span className="ml-2 text-[11px] font-semibold text-emerald-700">ya está en el pedido</span>}
                    {p.para.length > 0 && <span className="block text-[11.5px] text-neutral-500">Para: {p.para.join(" · ")}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {productos && busqueda.trim() && visibles.length === 0 && (
              <p className="text-xs text-neutral-500 mt-2">
                No aparece. Si es nuevo, primero dalo de alta en <b>Productos</b> y vinculalo con {proveedor.nombre}; después lo sumás acá.
              </p>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[12rem]">
              <p className="text-sm font-semibold text-neutral-900">{elegido.nombre}</p>
              <p className="text-xs text-neutral-500">Alifrut lo vende {comoSeVende(elegido)}</p>
              <button type="button" onClick={() => setElegido(null)} className="text-xs text-accent hover:underline">
                Elegir otro
              </button>
            </div>
            <label className="text-xs text-neutral-600">
              {etiquetaCantidad(elegido)}
              <input
                autoFocus
                inputMode="decimal"
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") agregar();
                }}
                className="block w-28 mt-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm tabular-nums"
              />
            </label>
            <button type="button" onClick={agregar} className="rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-4 py-2 text-sm font-semibold">
              Agregar
            </button>
          </div>
        )}
      </div>

      <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">En el pedido · {renglones.length}</h2>
      {renglones.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">Todavía no agregaste nada. Buscá arriba el primer producto.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {renglones.map((r) => (
            <li key={r.p.idVariante} className="rounded-xl border border-neutral-200 bg-white px-3 py-2.5 flex items-center gap-3">
              <span className="min-w-0 flex-1 text-sm font-semibold text-neutral-900">{r.p.nombre}</span>
              <span className="text-sm tabular-nums text-neutral-700 whitespace-nowrap">{mostrar(r)}</span>
              <button
                type="button"
                onClick={() => setRenglones((rs) => rs.filter((x) => x.p.idVariante !== r.p.idVariante))}
                className="text-xs text-red-600 hover:underline"
                aria-label={`Sacar ${r.p.nombre}`}
              >
                Sacar
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="fixed bottom-0 left-0 right-0 lg:left-60 bg-white border-t border-neutral-200 px-4 py-3 print:hidden">
        <div className="max-w-2xl mx-auto">
          {error && <p className="text-sm text-red-600 mb-2">{error}</p>}
          <p className="text-xs text-neutral-500 mb-2 tabular-nums">
            <b className="text-neutral-900">{renglones.length}</b> productos · <b className="text-neutral-900">{kilos.toLocaleString("es-AR")} kg</b> a granel ·{" "}
            <b className="text-neutral-900">{unidades}</b> envasados
          </p>
          <button
            type="button"
            onClick={guardar}
            disabled={guardando || renglones.length === 0}
            className="w-full rounded-xl bg-accent hover:bg-accent-dark text-white py-3 text-sm font-semibold disabled:opacity-50"
          >
            {guardando ? "Guardando..." : puedeCargar ? `Guardar y cargarlo en ${proveedor.nombre}` : "Mandárselo a Gonzalo"}
          </button>
        </div>
      </div>
    </div>
  );
}
