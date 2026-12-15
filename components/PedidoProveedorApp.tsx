"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PedidoSugerido, PedidoEsperando } from "@/lib/pedidoProveedor";
import { armarPedidoProveedor } from "@/app/(app)/compras/pedir/actions";

// Armar el pedido al proveedor (Alifrut), del lado del equipo del local.
// Vista previa aprobada por Gonzalo el 2026-11-12: paso 1 de 3. El sistema ya
// trae lo que llegó al mínimo; acá se saca o se cambia algo y se manda.

const kg = (gramos: number) => `${(gramos / 1000).toLocaleString("es-AR", { maximumFractionDigits: 2 })} kg`;
const cuando = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

function Paso({ valor, texto, onMenos, onMas }: { valor: string; texto?: string; onMenos: () => void; onMas: () => void }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button type="button" onClick={onMenos} aria-label="Menos" className="w-8 h-8 rounded-lg border border-neutral-300 bg-white text-lg leading-none">
        −
      </button>
      <span className="min-w-[56px] text-center font-semibold tabular-nums leading-tight">
        {valor}
        {texto && <span className="block text-[10.5px] font-normal text-neutral-500">{texto}</span>}
      </span>
      <button type="button" onClick={onMas} aria-label="Más" className="w-8 h-8 rounded-lg border border-neutral-300 bg-white text-lg leading-none">
        +
      </button>
    </div>
  );
}

export default function PedidoProveedorApp({
  proveedor,
  idLocal,
  sugerido,
  esperando,
  puedeCargar,
}: {
  proveedor: { id: string; nombre: string };
  idLocal: string;
  sugerido: PedidoSugerido;
  esperando: PedidoEsperando[];
  /** Quien maneja Compras: al guardar, sigue directo a cargarlo en el proveedor. */
  puedeCargar: boolean;
}) {
  const router = useRouter();
  const [enviando, startEnvio] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  // Lo que no se vendió en 30 días va aparte y sin tildar (lib/pedidoProveedor.ts, Gonzalo 10/12).
  const granelTodo = useMemo(() => sugerido.granel.filter((g) => g.pedirG > 0), [sugerido]);
  // Orden por urgencia (Gonzalo, 15/12): sin stock arriba, después los más vendidos, lo que no llega y lo que queda poco.
  const PRIORIDAD = ["SIN_STOCK", "TOP", "ROTACION", "PISO", "MIN_MAX", "SIN_VENTAS"];
  const prio = (m: string | undefined) => { const i = PRIORIDAD.indexOf(m ?? ""); return i < 0 ? PRIORIDAD.length : i; };
  const prioGranel = (g: PedidoSugerido["granel"][number]) => Math.min(...g.bolsitas.map((b) => prio(b.motivo)));
  const aPedir = useMemo(() => granelTodo.filter((g) => !g.sinVentas).sort((a, b) => prioGranel(a) - prioGranel(b)), [granelTodo]);
  const granelSin = useMemo(() => granelTodo.filter((g) => g.sinVentas), [granelTodo]);
  const envNormales = useMemo(() => sugerido.envasados.filter((e) => !e.sinVentas).sort((a, b) => prio(a.motivo) - prio(b.motivo)), [sugerido]);
  const envSin = useMemo(() => sugerido.envasados.filter((e) => e.sinVentas), [sugerido]);
  const aFraccionar = useMemo(
    () => sugerido.granel.filter((g) => !g.sinVentas).flatMap((g) => g.bolsitas.filter((b) => b.delDeposito > 0).map((b) => ({ ...b, deposito: g.enDepositoG }))),
    [sugerido]
  );
  const depositoVacio = sugerido.granel.every((g) => g.enDepositoG <= 0);

  const [fuera, setFuera] = useState<Set<string>>(() => new Set([...granelSin.map((g) => g.idVarianteGranel), ...envSin.map((e) => e.idVariante)]));
  const [cant, setCant] = useState<Record<string, number>>(() => ({
    ...Object.fromEntries(granelTodo.map((g) => [g.idVarianteGranel, g.pedirG])),
    ...Object.fromEntries(sugerido.envasados.map((e) => [e.idVariante, e.pedir])),
  }));
  const alternar = (id: string) =>
    setFuera((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  const cambiar = (id: string, delta: number, minimo: number) => setCant((prev) => ({ ...prev, [id]: Math.max(minimo, (prev[id] ?? 0) + delta) }));

  // Buscador (Gonzalo, 15/12): ver cuántas quedan de cualquier producto y sumarlo aunque la cuenta no lo pida.
  const [q, setQ] = useState("");
  type Extra = { nombre: string; esGranel: boolean; paso: number; porCaja: number };
  const [extras, setExtras] = useState<Record<string, Extra>>({});
  const enLista = useMemo(() => new Set([...granelTodo.map((g) => g.idVarianteGranel), ...sugerido.envasados.map((e) => e.idVariante)]), [granelTodo, sugerido]);
  const normal = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const resultados = useMemo(() => {
    const palabras = normal(q.trim()).split(/\s+/).filter(Boolean);
    if (!palabras.length || q.trim().length < 2) return [];
    return (sugerido.todos ?? []).filter((p) => { const t = normal(`${p.nombre} ${p.marca ?? ""} ${p.nombrePedir}`); return palabras.every((w) => t.includes(w)); }).slice(0, 15);
  }, [q, sugerido]);
  const sumarExtra = (p: NonNullable<PedidoSugerido["todos"]>[number]) => {
    if (enLista.has(p.idPedir)) {
      setFuera((prev) => { const s = new Set(prev); s.delete(p.idPedir); return s; });
      return;
    }
    const paso = p.esGranel ? p.kgBulto * 1000 : p.porCaja;
    setExtras((prev) => ({ ...prev, [p.idPedir]: { nombre: p.esGranel ? p.nombrePedir : p.nombre, esGranel: p.esGranel, paso, porCaja: p.porCaja } }));
    setCant((prev) => ({ ...prev, [p.idPedir]: prev[p.idPedir] && prev[p.idPedir] > 0 ? prev[p.idPedir] : paso }));
  };
  const quitarExtra = (id: string) => setExtras((prev) => { const n = { ...prev }; delete n[id]; return n; });
  const idsExtras = Object.keys(extras);

  const granelIncluido = granelTodo.filter((g) => !fuera.has(g.idVarianteGranel));
  const envIncluido = sugerido.envasados.filter((e) => !fuera.has(e.idVariante));
  const totalKg = granelIncluido.reduce((a, g) => a + (cant[g.idVarianteGranel] ?? 0), 0) + idsExtras.filter((id) => extras[id].esGranel).reduce((a, id) => a + (cant[id] ?? 0), 0);
  const totalUnidades = envIncluido.reduce((a, e) => a + (cant[e.idVariante] ?? 0), 0) + idsExtras.filter((id) => !extras[id].esGranel).reduce((a, id) => a + (cant[id] ?? 0), 0);
  const productos = granelIncluido.length + envIncluido.length + idsExtras.length;

  function mandar() {
    setError(null);
    const lineas = [
      ...granelIncluido.map((g) => ({ idVariante: g.idVarianteGranel, cantidad: cant[g.idVarianteGranel] ?? 0 })),
      ...envIncluido.map((e) => ({ idVariante: e.idVariante, cantidad: cant[e.idVariante] ?? 0 })),
      ...idsExtras.map((id) => ({ idVariante: id, cantidad: cant[id] ?? 0 })),
    ];
    startEnvio(async () => {
      const r = await armarPedidoProveedor(proveedor.id, idLocal, lineas);
      if (r.error) return setError(r.error);
      if (puedeCargar && r.idOrden) router.push(`/compras/pedir/${r.idOrden}`);
      else setListo(true);
    });
  }

  if (listo) {
    return (
      <div className="max-w-md mx-auto text-center py-14">
        <p className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-700 grid place-items-center text-2xl font-bold mx-auto mb-3">✓</p>
        <h1 className="text-lg font-semibold text-neutral-900">Se lo mandaste a Gonzalo</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Le llega un aviso. Cuando lo cargue en {proveedor.nombre}, el pedido aparece en Recepción esperando que llegue.
        </p>
      </div>
    );
  }

  const nada = granelTodo.length === 0 && sugerido.envasados.length === 0 && aFraccionar.length === 0;

  // Por qué se pide (10/12): lo vendido en 30 días, o «nuevo» si todavía va con mínimo y máximo.
  const porVentas = (v: number | null) => (v === null ? "hasta el máximo" : v === 0 ? "sin ventas en 30 días" : `vendiste ${v} en 30 días`);
  // Por qué está en el pedido (15/12), con color: lo que más importa primero.
  const MOTIVO: Record<string, [string, string]> = {
    SIN_STOCK: ["Sin stock", "bg-red-50 text-red-700"],
    TOP: ["⭐ De los más vendidos", "bg-violet-50 text-violet-800"],
    ROTACION: ["No llega a la próxima semana", "bg-amber-50 text-amber-800"],
    PISO: ["Queda poco y se vende", "bg-amber-50 text-amber-800"],
    MIN_MAX: ["Llegó al mínimo", "bg-neutral-100 text-neutral-600"],
  };
  const chipMotivo = (m: string | undefined) =>
    m && MOTIVO[m] ? <span className={`text-[10.5px] font-bold rounded px-1.5 py-0.5 ${MOTIVO[m][1]}`}>{MOTIVO[m][0]}</span> : null;

  const filaGranel = (g: PedidoSugerido["granel"][number]) => {
    const id = g.idVarianteGranel;
    const afuera = fuera.has(id);
    const paso = g.kgBulto * 1000;
    const valor = cant[id] ?? 0;
    return (
      <li key={id} className={`rounded-xl border border-neutral-200 bg-white px-3 py-2.5 flex items-center gap-3 ${afuera ? "opacity-50" : ""}`}>
        <input type="checkbox" checked={!afuera} onChange={() => alternar(id)} aria-label={`Pedir ${g.nombreProveedor}`} className="w-[18px] h-[18px] accent-accent shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-neutral-900">
            {g.nombreProveedor}
            {g.marca && <span className="font-normal text-neutral-500"> ({g.marca})</span>}
          </span>
          {g.bolsitas
            .filter((b) => b.faltan > b.delDeposito)
            .map((b) => (
              <span key={b.idVariante} className="block text-xs text-neutral-500">
                {b.nombre}: quedan {b.hay} · {porVentas(b.vendidos30)}
              </span>
            ))}
          <span className="flex flex-wrap gap-1 mt-1">
            {(() => {
              const orden = ["SIN_STOCK", "TOP", "ROTACION", "PISO", "MIN_MAX"];
              const m = orden.find((x) => g.bolsitas.some((b) => b.motivo === x));
              return chipMotivo(m);
            })()}
            {/* Lo que hay a granel en el depósito (Gonzalo, 10/12: para no pedir lo que ya está guardado). */}
            <span className={`text-[10.5px] font-bold rounded px-1.5 py-0.5 ${g.enDepositoG > 0 ? "bg-sky-50 text-sky-800" : "bg-neutral-100 text-neutral-600"}`}>
              📦 Depósito: {g.enDepositoG > 0 ? kg(g.enDepositoG) : "nada"}
            </span>
            {g.unidad === "BULTO" && <span className="text-[10.5px] font-bold rounded px-1.5 py-0.5 bg-amber-50 text-amber-800">Bolsa de {g.kgBulto} kg</span>}
            {g.noTenia && (
              <span className="text-[10.5px] font-bold rounded px-1.5 py-0.5 bg-neutral-100 text-neutral-600">
                {proveedor.nombre} no tenía el {cuando(g.noTenia).split(",")[0]}
              </span>
            )}
          </span>
        </span>
        <Paso
          valor={kg(valor)}
          texto={g.unidad === "BULTO" ? `${valor / paso} ${valor / paso === 1 ? "bolsa" : "bolsas"}` : undefined}
          onMenos={() => cambiar(id, -paso, paso)}
          onMas={() => cambiar(id, paso, paso)}
        />
      </li>
    );
  };

  const filaEnv = (e: PedidoSugerido["envasados"][number]) => {
    const id = e.idVariante;
    const afuera = fuera.has(id);
    const valor = cant[id] ?? 0;
    return (
      <li key={id} className={`rounded-xl border border-neutral-200 bg-white px-3 py-2.5 flex items-center gap-3 ${afuera ? "opacity-50" : ""}`}>
        <input type="checkbox" checked={!afuera} onChange={() => alternar(id)} aria-label={`Pedir ${e.nombre}`} className="w-[18px] h-[18px] accent-accent shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-neutral-900">
            {e.nombre}
            {e.marca && <span className="font-normal text-neutral-500"> ({e.marca})</span>}
          </span>
          <span className="block text-xs text-neutral-500">
            Quedan {e.hay} · {porVentas(e.vendidos30)}
            {e.enCamino > 0 && ` · vienen ${e.enCamino} en camino`}
          </span>
          <span className="flex flex-wrap gap-1 mt-1">
            {chipMotivo(e.motivo)}
            {e.porCaja > 1 && (
              <span className="text-[10.5px] font-bold rounded px-1.5 py-0.5 bg-amber-50 text-amber-800">
                Caja de {e.porCaja}: queda en {e.hay + valor}
              </span>
            )}
            {e.noTenia && (
              <span className="text-[10.5px] font-bold rounded px-1.5 py-0.5 bg-neutral-100 text-neutral-600">
                {proveedor.nombre} no tenía el {cuando(e.noTenia).split(",")[0]}
              </span>
            )}
          </span>
        </span>
        <Paso
          valor={e.porCaja > 1 ? String(valor / e.porCaja) : String(valor)}
          texto={e.porCaja > 1 ? (valor / e.porCaja === 1 ? "caja" : "cajas") : "unid."}
          onMenos={() => cambiar(id, -e.porCaja, e.porCaja)}
          onMas={() => cambiar(id, e.porCaja, e.porCaja)}
        />
      </li>
    );
  };

  return (
    <div className="max-w-2xl mx-auto pb-28">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-neutral-900">Pedido a {proveedor.nombre}</h1>
        {/* Historial y cuenta corriente (Gonzalo, 19/11): solo quien lleva las compras. */}
        {puedeCargar && (
          <div className="flex gap-2">
            <Link href="/compras/pedir/historial" className="rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50">
              Historial de pedidos
            </Link>
            <Link href="/compras/pedir/historial?ver=cuenta" className="rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50">
              Cuenta corriente
            </Link>
          </div>
        )}
      </div>
      <p className="text-sm text-neutral-500 mt-0.5 mb-3">
        Reposición semanal: se pide lo que no llega a la próxima semana (10 días) para cubrir 3, con más colchón en los 20 más vendidos.
        Lo que se vendió en los últimos 60 días nunca queda en menos de 2. Sacá lo que no quieras o cambiá la cantidad.
      </p>
      {/* Pedido en blanco, elegido a mano (Gonzalo, 2/12). */}
      <Link
        href="/compras/pedir/nuevo"
        className="mb-4 flex items-center justify-between gap-3 rounded-xl border-2 border-dashed border-sky-300 bg-white px-4 py-3 text-sm text-sky-900 hover:bg-sky-50"
      >
        <span>
          <b>+ Armar un pedido nuevo</b>
          <span className="block text-xs text-neutral-500">En blanco: elegís vos cada producto y cuánto, sin lo sugerido.</span>
        </span>
        <span className="font-semibold shrink-0">→</span>
      </Link>

      <section className="mb-5" aria-label="Buscar un producto">
        <label className="flex items-center gap-2 rounded-xl border border-neutral-300 bg-white px-3 py-2.5 focus-within:border-accent">
          <span aria-hidden="true">🔎</span>
          <span className="sr-only">Buscar un producto</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar: cuántas quedan y sumarlo al pedido"
            className="flex-1 min-w-0 bg-transparent text-sm outline-none"
          />
        </label>
        {q.trim().length >= 2 && (
          <ul className="mt-2 flex flex-col gap-1.5">
            {resultados.length === 0 && <li className="text-sm text-neutral-500 px-1">No hay ningún producto de {proveedor.nombre} con ese nombre.</li>}
            {resultados.map((p) => {
              const yaEsta = enLista.has(p.idPedir) && !fuera.has(p.idPedir);
              const sumado = Boolean(extras[p.idPedir]);
              return (
                <li key={p.idVariante} className="rounded-xl border border-neutral-200 bg-white px-3 py-2 flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-neutral-900">
                      {p.nombre}
                      {p.marca && <span className="font-normal text-neutral-500"> ({p.marca})</span>}
                    </span>
                    <span className="block text-xs text-neutral-600 tabular-nums">
                      <b className={p.hay <= 0 ? "text-red-700" : p.hay <= p.minimo ? "text-amber-700" : "text-neutral-900"}>Quedan {p.hay}</b>
                      {p.maximo > 0 && ` (mín. ${p.minimo} · máx. ${p.maximo})`}
                      {p.vendidos30 !== null && ` · ${p.vendidos30 === 0 ? "sin ventas en 30 días" : `vendiste ${p.vendidos30} en 30 días`}`}
                      {p.enCamino > 0 && ` · vienen ${p.enCamino}`}
                    </span>
                    {p.esGranel && (
                      <span className="block text-xs text-neutral-500">
                        Se pide el granel: {p.nombrePedir} · 📦 Depósito: {p.enDepositoG > 0 ? kg(p.enDepositoG) : "nada"}
                      </span>
                    )}
                  </span>
                  {yaEsta ? (
                    <span className="text-xs font-semibold text-emerald-700 shrink-0">✓ En el pedido</span>
                  ) : sumado ? (
                    <span className="text-xs font-semibold text-emerald-700 shrink-0">✓ Sumado</span>
                  ) : (
                    <button type="button" onClick={() => sumarExtra(p)} className="shrink-0 rounded-lg bg-accent hover:bg-accent-dark text-white px-3 py-1.5 text-xs font-semibold">
                      + Sumar
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {esperando.length > 0 && (
        <div className="mb-4 rounded-xl bg-sky-50 text-sky-900 px-4 py-3 text-sm">
          <b>Ya hay {esperando.length === 1 ? "un pedido" : `${esperando.length} pedidos`} esperando que se cargue en {proveedor.nombre}</b>{" "}
          ({esperando.map((p) => `${p.quien}, ${cuando(p.fecha)}`).join(" · ")}). Lo que está ahí no vuelve a aparecer acá.
          {puedeCargar && (
            <span className="block mt-1">
              {esperando.map((p) => (
                <Link key={p.idOrden} href={`/compras/pedir/${p.idOrden}`} className="mr-3 font-semibold text-accent hover:underline">
                  Cargar el de {p.quien} →
                </Link>
              ))}
            </span>
          )}
        </div>
      )}

      {depositoVacio && aPedir.length > 0 && (
        <div className="mb-4 rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm">
          Para el sistema no hay granel en el depósito. Si hay bolsas guardadas, cargalas primero en{" "}
          <Link href="/fraccionar" className="font-semibold underline">
            Fraccionar → Cargar lo que ya está en el depósito
          </Link>
          : si no, este pedido te pide kilos que ya tenés.
        </div>
      )}

      {nada && (
        <div className="rounded-2xl border border-neutral-200 bg-white p-8 text-center">
          <p className="text-2xl mb-1" aria-hidden="true">
            ✓
          </p>
          <p className="font-semibold text-neutral-900">No hace falta pedir nada</p>
          <p className="text-sm text-neutral-500 mt-1">Ningún producto llegó a su mínimo.</p>
        </div>
      )}

      {/* Lo que se embolsa con el granel del depósito no se pide (Gonzalo, 20/11: el pedido,
          solo con lo que se compra). Queda un renglón que lleva al Depósito, donde está la lista. */}
      {aFraccionar.length > 0 && (
        <Link
          href="/fraccionar"
          className="mb-5 flex items-center justify-between gap-3 rounded-xl bg-sky-50 border border-sky-100 px-4 py-3 text-sm text-sky-900 hover:bg-sky-100"
        >
          <span>
            📦 <b>{aFraccionar.length} {aFraccionar.length === 1 ? "producto no se pide" : "productos no se piden"}</b>: hay granel en el depósito para
            embolsarlos.
          </span>
          <span className="font-semibold shrink-0">Ver en Depósito →</span>
        </Link>
      )}

      {aPedir.length > 0 && (
        <section className="mb-5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">
            Pedir a granel (kilos) · {granelIncluido.length}
          </h2>
          <ul className="flex flex-col gap-2">
            {aPedir.map(filaGranel)}
          </ul>
        </section>
      )}

      {envNormales.length > 0 && (
        <section className="mb-5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">
            Pedir envasados · {envNormales.filter((e) => !fuera.has(e.idVariante)).length}
          </h2>
          <ul className="flex flex-col gap-2">{envNormales.map(filaEnv)}</ul>
        </section>
      )}

      {/* Sin ventas en 30 días (Gonzalo, 10/12): aparte y SIN tildar; se tilda a mano si se quiere pedir igual. */}
      {(granelSin.length > 0 || envSin.length > 0) && (
        <section className="mb-5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500">Sin ventas en 60 días · ¿pedir igual?</h2>
          <p className="text-xs text-neutral-500 mt-0.5 mb-2">Llegaron al mínimo pero no se vendió ninguno. No van en el pedido salvo que los tildes.</p>
          <ul className="flex flex-col gap-2">
            {granelSin.map(filaGranel)}
            {envSin.map(filaEnv)}
          </ul>
        </section>
      )}

      {idsExtras.length > 0 && (
        <section className="mb-5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-2">Sumados a mano · {idsExtras.length}</h2>
          <ul className="flex flex-col gap-2">
            {idsExtras.map((id) => {
              const x = extras[id];
              const valor = cant[id] ?? x.paso;
              return (
                <li key={id} className="rounded-xl border border-neutral-200 bg-white px-3 py-2.5 flex items-center gap-3">
                  <button type="button" onClick={() => quitarExtra(id)} aria-label={`Sacar ${x.nombre}`} className="w-7 h-7 rounded-full text-neutral-500 hover:bg-neutral-100 shrink-0">
                    ✕
                  </button>
                  <span className="min-w-0 flex-1 text-sm font-semibold text-neutral-900">
                    {x.nombre}
                    <span className="block text-xs font-normal text-neutral-500">{x.esGranel ? "A granel" : "Envasado"}</span>
                  </span>
                  <Paso
                    valor={x.esGranel ? kg(valor) : x.porCaja > 1 ? String(valor / x.porCaja) : String(valor)}
                    texto={x.esGranel ? undefined : x.porCaja > 1 ? (valor / x.porCaja === 1 ? "caja" : "cajas") : "unid."}
                    onMenos={() => cambiar(id, -x.paso, x.paso)}
                    onMas={() => cambiar(id, x.paso, x.paso)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(granelTodo.length > 0 || sugerido.envasados.length > 0 || idsExtras.length > 0) && (
        <div className="fixed bottom-0 left-0 right-0 lg:left-60 bg-white border-t border-neutral-200 px-4 py-3 print:hidden">
          <div className="max-w-2xl mx-auto">
            {error && <p className="text-sm text-red-600 mb-2">{error}</p>}
            <p className="text-xs text-neutral-500 mb-2 tabular-nums">
              <b className="text-neutral-900">{productos}</b> productos · <b className="text-neutral-900">{kg(totalKg)}</b> a granel ·{" "}
              <b className="text-neutral-900">{totalUnidades}</b> envasados
            </p>
            <button
              type="button"
              onClick={mandar}
              disabled={enviando || productos === 0}
              className="w-full rounded-xl bg-accent hover:bg-accent-dark text-white py-3 text-sm font-semibold disabled:opacity-50"
            >
              {enviando ? "Guardando..." : puedeCargar ? `Guardar y cargarlo en ${proveedor.nombre}` : "Mandárselo a Gonzalo"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
