"use client";

// Tablero de la marca: «Por vencer en el local», ofertas y muestras (Gonzalo, 19/12,
// maqueta aprobada «Ofertas y muestras de las marcas»). Tiene que ser fácil y verse
// bien en el celular: una lista, dos botones por producto, el formulario se abre ahí.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { pedirPromo } from "@/app/portal/cambios/actions";
import { darMuestra } from "@/app/portal/muestras/actions";
import HistoriaOferta from "@/components/HistoriaOferta";
import { TOPE_MUESTRAS_MES, type OfertaVigente, type PorVencerMarca, type ProductoMarca } from "@/lib/ofertasMuestras";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const masDias = (dias: number) => new Date(Date.now() - 3 * 3600000 + dias * 86400000).toISOString().slice(0, 10);
const fecha = (iso: string) => {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
};

const GRUPOS: { id: PorVencerMarca["grupo"]; t: string; color: string; plegado: boolean }[] = [
  { id: "VENCIDO", t: "Vencido", color: "#b42318", plegado: false },
  { id: "MES", t: "Vence este mes", color: "#d4560f", plegado: false },
  { id: "DOS", t: "Vence el mes que viene", color: "#b7791f", plegado: true },
  { id: "TRES", t: "Vence en 3 meses", color: "#5b6b45", plegado: true },
];

type Abierto = { idProducto: string; que: "OFERTA" | "MUESTRA" } | null;

function Chip({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border-2 px-4 py-2 text-[15px] font-semibold ${on ? "border-[#2d2d2d] bg-[#2d2d2d] text-white" : "border-neutral-200 bg-white text-[#2d2d2d]"}`}
    >
      {children}
    </button>
  );
}

function Botones({ onOferta, onMuestra, conOferta, chicos }: { onOferta: () => void; onMuestra: () => void; conOferta: boolean; chicos?: boolean }) {
  // 19/12: en la lista, los mismos botones pero más chicos (Gonzalo: «no quiero que ocupe tanto espacio»).
  const c = chicos ? "rounded-lg border border-[#2d2d2d] bg-white px-2.5 py-1 text-xs font-bold" : "rounded-xl border-2 border-[#2d2d2d] bg-white px-3 py-2 text-sm font-bold";
  return (
    <div className={chicos ? "mt-1.5 flex flex-wrap gap-1.5" : "mt-2 flex flex-wrap gap-2"}>
      {!conOferta && (
        <button type="button" onClick={onOferta} className={c}>
          Poner en oferta
        </button>
      )}
      <button type="button" onClick={onMuestra} className={c}>
        Dar de muestra para que conozcan tu producto
      </button>
    </div>
  );
}

function FormOferta({ p, onListo, onCerrar }: { p: ProductoMarca; onListo: (t: string) => void; onCerrar: () => void }) {
  const [pct, setPct] = useState(20);
  const [dias, setDias] = useState(7);
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-[#f3f3ef] p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">¿Cuánto descuento?</p>
      <div className="flex flex-wrap gap-2">
        {[10, 15, 20, 30].map((n) => (
          <Chip key={n} on={pct === n} onClick={() => setPct(n)}>
            {n} %
          </Chip>
        ))}
      </div>
      {p.precio > 0 && (
        <p className="flex items-baseline justify-between rounded-xl bg-white px-3 py-2 text-sm">
          <span>
            Va a salir <s className="text-neutral-500">{pesos(p.precio)}</s>
          </span>
          <b className="text-xl">{pesos(p.precio * (1 - pct / 100))}</b>
        </p>
      )}
      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">¿Cuánto tiempo?</p>
      <div className="flex flex-wrap gap-2">
        <Chip on={dias === 7} onClick={() => setDias(7)}>1 semana</Chip>
        <Chip on={dias === 14} onClick={() => setDias(14)}>2 semanas</Chip>
      </div>
      <p className="text-[13px] text-neutral-600">
        Sale con el cartel «Oferta» en el tótem, la caja y la tienda online. Tu ganancia se calcula sobre el precio con descuento. WiiGo la revisa y
        entra cuando el local cambia los carteles.
      </p>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCerrar} className="flex-1 rounded-xl border border-neutral-300 bg-white px-3 py-3 font-bold">
          Cancelar
        </button>
        <button
          type="button"
          disabled={pend}
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                const r = await pedirPromo(p.idProducto, pct, hoyAR(), masDias(dias - 1));
                if (r.error) setError(r.error);
                else onListo(`Listo: pediste ${pct} % en ${p.nombre}. Te avisamos cuando esté en góndola.`);
              } catch (e) {
                setError(e instanceof Error ? e.message : "No se pudo mandar.");
              }
            })
          }
          className="flex-[2] rounded-xl bg-[#b6bca2] px-3 py-3 font-bold text-[#2d2d2d] disabled:opacity-50"
        >
          {pend ? "Mandando…" : "Poner en oferta"}
        </button>
      </div>
    </div>
  );
}

function FormMuestra({ p, onListo, onCerrar }: { p: ProductoMarca; onListo: (t: string) => void; onCerrar: () => void }) {
  const conStock = p.variantes.filter((v) => v.stock > 0);
  const [idVar, setIdVar] = useState(conStock[0]?.id ?? "");
  const [n, setN] = useState(1);
  const [para, setPara] = useState<"DEGUSTACION" | "REGALO">("DEGUSTACION");
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  const v = p.variantes.find((x) => x.id === idVar);
  const max = Math.min(TOPE_MUESTRAS_MES, v?.stock ?? 0);

  if (!conStock.length)
    return (
      <div className="mt-3 rounded-2xl bg-[#f3f3ef] p-4 text-sm">
        No hay unidades de este producto en el local.{" "}
        <button type="button" onClick={onCerrar} className="font-bold underline">
          Cerrar
        </button>
      </div>
    );

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-[#f3f3ef] p-4">
      {conStock.length > 1 && (
        <>
          <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">¿Cuál?</p>
          <div className="flex flex-wrap gap-2">
            {conStock.map((x) => (
              <Chip key={x.id} on={x.id === idVar} onClick={() => { setIdVar(x.id); setN(1); }}>
                {x.nombre}
              </Chip>
            ))}
          </div>
        </>
      )}
      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">¿Cuántas unidades? (hay {v?.stock ?? 0})</p>
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => setN((x) => Math.max(1, x - 1))} className="h-12 w-12 rounded-xl border-2 border-neutral-300 bg-white text-2xl font-bold">
          −
        </button>
        <b className="min-w-8 text-center text-3xl tabular-nums">{n}</b>
        <button type="button" onClick={() => setN((x) => Math.min(Math.max(1, max), x + 1))} className="h-12 w-12 rounded-xl border-2 border-neutral-300 bg-white text-2xl font-bold">
          +
        </button>
      </div>
      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">¿Para qué?</p>
      <div className="flex flex-wrap gap-2">
        <Chip on={para === "DEGUSTACION"} onClick={() => setPara("DEGUSTACION")}>Degustación en el local</Chip>
        <Chip on={para === "REGALO"} onClick={() => setPara("REGALO")}>Regalo con la compra</Chip>
      </div>
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
        Se {n === 1 ? "descuenta" : "descuentan"} <b>{n} {n === 1 ? "unidad" : "unidades"}</b> de tu stock. No se cobra ni se liquida: la regalás vos. Hasta{" "}
        {TOPE_MUESTRAS_MES} por producto por mes.
      </p>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCerrar} className="flex-1 rounded-xl border border-neutral-300 bg-white px-3 py-3 font-bold">
          Cancelar
        </button>
        <button
          type="button"
          disabled={pend || !idVar}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await darMuestra(idVar, n, para);
              if (r.error) setError(r.error);
              else onListo(`Listo: el local va a abrir ${n} × ${p.nombre} para que lo prueben.`);
            })
          }
          className="flex-[2] rounded-xl bg-[#b6bca2] px-3 py-3 font-bold text-[#2d2d2d] disabled:opacity-50"
        >
          {pend ? "Mandando…" : "Mandar al local"}
        </button>
      </div>
    </div>
  );
}

export default function PortalOfertasMuestras({
  porVencer,
  productos,
  ofertas,
}: {
  porVencer: PorVencerMarca[];
  productos: ProductoMarca[];
  ofertas: OfertaVigente[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState<Abierto>(null);
  const [otro, setOtro] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [verGrupo, setVerGrupo] = useState<PorVencerMarca["grupo"][]>([]);
  const porId = useMemo(() => new Map(productos.map((p) => [p.idProducto, p])), [productos]);
  const conOferta = useMemo(() => new Set(ofertas.map((o) => o.idProducto)), [ofertas]);

  const listo = (t: string) => {
    setAbierto(null);
    setOtro("");
    setAviso(t);
    router.refresh();
  };

  const formDe = (idProducto: string) => {
    const p = porId.get(idProducto);
    if (!p || abierto?.idProducto !== idProducto) return null;
    return abierto.que === "OFERTA" ? (
      <FormOferta p={p} onListo={listo} onCerrar={() => setAbierto(null)} />
    ) : (
      <FormMuestra p={p} onListo={listo} onCerrar={() => setAbierto(null)} />
    );
  };

  const abrir = (idProducto: string, que: "OFERTA" | "MUESTRA") => {
    setAviso(null);
    setAbierto({ idProducto, que });
  };

  return (
    <section className="modulo">
      <div className="modulo-cab">
        <h2>Ofertas y muestras</h2>
        <p className="desc">Lo tuyo que está por vencer en el local, y cómo moverlo</p>
      </div>

      {aviso && <p className="mb-3 rounded-xl bg-[#eef0e8] px-3 py-2 text-sm font-semibold text-[#2f4724]">{aviso}</p>}

      {/* Las ofertas que ya están en el precio, con su historia para Instagram. */}
      {ofertas.length > 0 && (
        <div className="mb-4 flex flex-col gap-2">
          <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">En oferta ahora</p>
          {ofertas.map((o) => (
            <div key={o.idProducto} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-neutral-200 bg-white p-3">
              <span className="min-w-0 flex-1">
                <b className="block">{o.nombre}</b>
                <span className="text-sm text-neutral-600">
                  −{o.porcentaje} % · <s>{pesos(o.lista)}</s> {pesos(o.oferta)}
                  {o.hasta ? ` · hasta el ${fecha(o.hasta)}` : ""}
                </span>
              </span>
              <HistoriaOferta oferta={o} />
            </div>
          ))}
        </div>
      )}

      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">Por vencer en el local</p>
      {porVencer.length === 0 ? (
        <p className="mt-1 text-sm text-neutral-600">Nada tuyo vence en los próximos 3 meses.</p>
      ) : (
        // 19/12 (maqueta aprobada): un grupo por color, separado por una línea. Vencido y este
        // mes abiertos; 2 y 3 meses cerrados en una línea que se abre al tocar.
        GRUPOS.map((g) => {
          const items = porVencer.filter((v) => v.grupo === g.id);
          if (!items.length) return null;
          const abiertoG = !g.plegado || verGrupo.includes(g.id) || items.some((v) => abierto?.idProducto === v.idProducto);
          return (
            <div key={g.id} className="mt-3 border-t-2 pt-2" style={{ borderColor: g.color }}>
              <button
                type="button"
                disabled={!g.plegado}
                onClick={() => setVerGrupo((x) => (x.includes(g.id) ? x.filter((y) => y !== g.id) : [...x, g.id]))}
                className="flex w-full items-center gap-2 text-left text-xs font-extrabold uppercase tracking-wide"
                style={{ color: g.color }}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: g.color }} />
                {g.t}
                <span className={`ml-auto text-xs font-semibold normal-case tracking-normal ${g.plegado ? "underline" : "text-neutral-500"}`}>
                  {g.plegado ? (abiertoG ? "Ocultar ▾" : `Ver ${items.length} ▸`) : `${items.length} ${items.length === 1 ? "producto" : "productos"}`}
                </span>
              </button>
              {abiertoG && (
                <ul className="mt-1 flex flex-col">
                  {items.map((v) => (
                    <li key={v.idProducto} className="border-t border-neutral-100 py-2 first:border-t-0">
                      <b className="block text-sm leading-snug">{v.nombre}</b>
                      <span className="text-xs text-neutral-600">
                        {v.dias < 0 ? `Venció el ${fecha(v.vence)}` : `Vence el ${fecha(v.vence)}`} · {v.unidades} u.
                      </span>
                      {v.grupo === "VENCIDO" ? (
                        <p className="mt-1 text-xs text-neutral-500">Lo apartamos para que lo retires.</p>
                      ) : (
                        porId.has(v.idProducto) && (
                          <Botones chicos conOferta={conOferta.has(v.idProducto)} onOferta={() => abrir(v.idProducto, "OFERTA")} onMuestra={() => abrir(v.idProducto, "MUESTRA")} />
                        )
                      )}
                      {formDe(v.idProducto)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })
      )}

      {/* Cualquier otro producto suyo. */}
      <div className="mt-4 border-t border-neutral-200 pt-4">
        <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">Otro producto</p>
        <select
          value={otro}
          onChange={(e) => {
            setOtro(e.target.value);
            setAbierto(null);
            setAviso(null);
          }}
          className="mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-3 text-[15px]"
        >
          <option value="">Elegí un producto…</option>
          {productos.map((p) => (
            <option key={p.idProducto} value={p.idProducto}>
              {p.nombre}
            </option>
          ))}
        </select>
        {otro && !porVencer.some((v) => v.idProducto === otro) && (
          <>
            <Botones conOferta={conOferta.has(otro)} onOferta={() => abrir(otro, "OFERTA")} onMuestra={() => abrir(otro, "MUESTRA")} />
            {formDe(otro)}
          </>
        )}
        {otro && porVencer.some((v) => v.idProducto === otro) && <p className="mt-2 text-sm text-neutral-600">Este está arriba, en «Por vencer».</p>}
      </div>
    </section>
  );
}
