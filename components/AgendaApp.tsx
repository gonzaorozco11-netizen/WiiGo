"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ItemAgenda } from "@/lib/agenda";
import {
  anularAgenda,
  cargarGastoRapido,
  crearPagosAgenda,
  deshacerAgenda,
  marcarHechoAgenda,
  cobrarCanonAgenda,
  verFotoAgenda,
  type TipoFactura,
} from "@/app/(app)/agenda/actions";

// Pagos y cobros (17/12): calendario del mes, lo atrasado, cargar echeq en serie,
// «Pagado» con la foto del comprobante y cargar gasto en 10 segundos.

type Cat = { id: string; nombre: string };
type Sub = { id: string; idCategoria: string; nombre: string };

const pesos = (v: number | null) => (v == null ? "sin monto" : `$${Math.round(v).toLocaleString("es-AR")}`);
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function mesVecino(mes: string, d: number) {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

function fechaCorta(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function chipClase(it: ItemAgenda) {
  const base = "block w-full text-left text-[11px] font-semibold leading-tight rounded px-1.5 py-1 truncate";
  if (it.hecho) return `${base} bg-neutral-100 text-neutral-500 line-through`;
  return it.tipo === "COBRO" ? `${base} bg-blue-50 text-blue-800 hover:bg-blue-100` : `${base} bg-orange-50 text-orange-900 hover:bg-orange-100`;
}

export default function AgendaApp(props: {
  mes: string;
  hoy: string;
  items: ItemAgenda[];
  atrasados: ItemAgenda[];
  sinSql: boolean;
  abrirGasto: boolean;
  categorias: Cat[];
  subcategorias: Sub[];
  resultado: React.ReactNode;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<null | { tipo: "nuevo"; cual: "PAGO" | "COBRO" } | { tipo: "gasto" } | { tipo: "item"; item: ItemAgenda }>(
    props.abrirGasto ? { tipo: "gasto" } : null
  );
  const [aviso, setAviso] = useState<string | null>(null);

  const [anio, mesN] = props.mes.split("-").map(Number);
  const celdas = useMemo(() => {
    const primero = new Date(Date.UTC(anio, mesN - 1, 1)).getUTCDay(); // 0 = domingo
    const vacias = (primero + 6) % 7;
    const dias = new Date(anio, mesN, 0).getDate();
    const porDia = new Map<string, ItemAgenda[]>();
    for (const it of props.items) porDia.set(it.fecha, [...(porDia.get(it.fecha) ?? []), it]);
    const out: { dia: number | null; fecha: string; items: ItemAgenda[] }[] = [];
    for (let i = 0; i < vacias; i++) out.push({ dia: null, fecha: "", items: [] });
    for (let d = 1; d <= dias; d++) {
      const fecha = `${props.mes}-${String(d).padStart(2, "0")}`;
      out.push({ dia: d, fecha, items: porDia.get(fecha) ?? [] });
    }
    while (out.length % 7) out.push({ dia: null, fecha: "", items: [] });
    return out;
  }, [anio, mesN, props.items, props.mes]);

  const pendientes = props.items.filter((i) => !i.hecho);
  const aPagar = pendientes.filter((i) => i.tipo === "PAGO").reduce((a, i) => a + (i.monto ?? 0), 0);
  const aCobrar = pendientes.filter((i) => i.tipo === "COBRO").reduce((a, i) => a + (i.monto ?? 0), 0);

  function listo(texto: string) {
    setModal(null);
    setAviso(texto);
    router.refresh();
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Link href={`/agenda?mes=${mesVecino(props.mes, -1)}`} aria-label="Mes anterior" className="h-11 w-11 grid place-items-center rounded-lg border border-neutral-300 bg-white text-lg">
          ‹
        </Link>
        <h1 className="text-xl font-semibold text-neutral-900 min-w-40 text-center capitalize">
          {MESES[mesN - 1]} {anio}
        </h1>
        <Link href={`/agenda?mes=${mesVecino(props.mes, 1)}`} aria-label="Mes siguiente" className="h-11 w-11 grid place-items-center rounded-lg border border-neutral-300 bg-white text-lg">
          ›
        </Link>
        <div className="flex flex-wrap gap-2 ml-auto">
          <button type="button" className="rounded-lg bg-emerald-700 text-white px-4 py-2.5 text-sm font-semibold" onClick={() => setModal({ tipo: "gasto" })}>
            + Cargar gasto
          </button>
          <button type="button" className="rounded-lg border-2 border-neutral-900 bg-white px-4 py-2 text-sm font-semibold" onClick={() => setModal({ tipo: "nuevo", cual: "PAGO" })}>
            + Echeq o pago con fecha
          </button>
          <button type="button" className="rounded-lg border-2 border-blue-700 text-blue-800 bg-white px-4 py-2 text-sm font-semibold" onClick={() => setModal({ tipo: "nuevo", cual: "COBRO" })}>
            + Cobro con fecha
          </button>
        </div>
      </div>

      {props.sinSql && (
        <p className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 mb-3">
          Falta correr <b>sql/agenda-pagos.sql</b> en Supabase (SQL Editor → New query → pegar → Run). Hasta entonces se ven los gastos fijos y el canon, pero no se pueden cargar echeq.
        </p>
      )}
      {aviso && (
        <p className="text-sm bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-3 mb-3" role="status">
          {aviso}
        </p>
      )}

      <div className="flex flex-wrap gap-4 items-start">
        <div className="flex-[999_1_560px] min-w-0 space-y-3">
          {props.atrasados.length > 0 && (
            <section className="rounded-xl border-2 border-red-300 bg-red-50 p-3">
              <h2 className="text-sm font-bold text-red-800 mb-1.5">Atrasados</h2>
              <ul className="space-y-1">
                {props.atrasados.map((it) => (
                  <li key={it.id}>
                    <button type="button" className="w-full flex items-center gap-2 text-sm text-left rounded-lg px-2 py-1.5 hover:bg-red-100" onClick={() => setModal({ tipo: "item", item: it })}>
                      <span className="text-xs font-semibold text-red-700 shrink-0">{fechaCorta(it.fecha)}</span>
                      <span className="flex-1 min-w-0 truncate">
                        {it.tipo === "COBRO" ? "Cobrar" : "Pagar"}: {it.titulo}
                      </span>
                      <b className="tabular-nums">{pesos(it.monto)}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="bg-white border border-neutral-200 rounded-xl p-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600 mb-2">
              <span className="flex items-center gap-1.5">
                <i className="h-3 w-3 rounded-sm bg-orange-200 inline-block" /> Pagar · pendiente {pesos(aPagar)}
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-3 w-3 rounded-sm bg-blue-200 inline-block" /> Cobrar · pendiente {pesos(aCobrar)}
              </span>
              <span className="flex items-center gap-1.5">
                <s>tachado</s> ya está
              </span>
            </div>
            {/* El calendario, en compu y tablet. En el celular, la lista de abajo. */}
            <div className="hidden sm:grid grid-cols-7 gap-1">
              {DIAS.map((d) => (
                <span key={d} className="text-center text-[11px] font-bold text-neutral-400 pb-1">
                  {d}
                </span>
              ))}
              {celdas.map((c, i) => (
                <div
                  key={i}
                  className={`min-h-24 rounded-lg p-1 flex flex-col gap-0.5 ${
                    c.dia == null ? "" : c.fecha === props.hoy ? "border-2 border-neutral-900 bg-white" : "border border-neutral-100 bg-neutral-50/50"
                  }`}
                >
                  {c.dia != null && <span className={`text-[11px] font-semibold ${c.fecha < props.hoy ? "text-neutral-400" : "text-neutral-800"}`}>{c.dia}</span>}
                  {c.items.slice(0, 4).map((it) => (
                    <button key={it.id} type="button" className={chipClase(it)} title={`${it.titulo} · ${pesos(it.monto)}`} onClick={() => setModal({ tipo: "item", item: it })}>
                      {it.titulo}
                    </button>
                  ))}
                  {c.items.length > 4 && <span className="text-[10px] text-neutral-500">+{c.items.length - 4} más</span>}
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-neutral-200 rounded-xl p-3">
            <h2 className="text-sm font-bold text-neutral-900 mb-1.5">Todo el mes</h2>
            {props.items.length === 0 ? (
              <p className="text-sm text-neutral-500">No hay nada cargado este mes.</p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {props.items.map((it) => (
                  <li key={it.id}>
                    <button type="button" className={`w-full flex items-center gap-2 text-sm text-left py-2 ${it.hecho ? "text-neutral-400" : ""}`} onClick={() => setModal({ tipo: "item", item: it })}>
                      <span className={`text-xs w-20 shrink-0 ${it.fecha === props.hoy ? "font-bold text-neutral-900" : "text-neutral-500"}`}>{fechaCorta(it.fecha)}</span>
                      <span className={`text-[11px] font-bold rounded px-1.5 py-0.5 shrink-0 ${it.tipo === "COBRO" ? "bg-blue-50 text-blue-800" : "bg-orange-50 text-orange-900"}`}>{it.tipo === "COBRO" ? "Cobrar" : "Pagar"}</span>
                      <span className={`flex-1 min-w-0 truncate ${it.hecho ? "line-through" : ""}`}>{it.titulo}</span>
                      <b className="tabular-nums shrink-0">{pesos(it.monto)}</b>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="flex-[1_1_320px] min-w-0 space-y-3">{props.resultado}</aside>
      </div>

      {modal?.tipo === "nuevo" && <NuevoPago cual={modal.cual} hoy={props.hoy} categorias={props.categorias} subcategorias={props.subcategorias} onCerrar={() => setModal(null)} onListo={listo} />}
      {modal?.tipo === "gasto" && <GastoRapido categorias={props.categorias} subcategorias={props.subcategorias} onCerrar={() => setModal(null)} onListo={listo} />}
      {modal?.tipo === "item" && <DetalleItem item={modal.item} onCerrar={() => setModal(null)} onListo={listo} />}
    </div>
  );
}

// ---------- Piezas ----------

function Modal({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={titulo} className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-4 pb-2 sticky top-0 bg-white">
          <h2 className="text-lg font-bold text-neutral-900">{titulo}</h2>
          <button type="button" aria-label="Cerrar" className="h-10 w-10 rounded-lg text-xl text-neutral-500" onClick={onCerrar}>
            ×
          </button>
        </div>
        <div className="px-5 pb-5 space-y-3">{children}</div>
      </div>
    </div>
  );
}

const etiqueta = "block text-xs font-bold text-neutral-600 mb-1";
const campo = "w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base";

function Opciones<T extends string>({ valor, opciones, onCambio }: { valor: T | null; opciones: { v: T; t: string; d?: string }[]; onCambio: (v: T) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {opciones.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={valor === o.v}
          className={`rounded-lg px-3 py-2 text-left text-sm ${valor === o.v ? "border-2 border-emerald-700 bg-emerald-50 font-semibold text-emerald-900" : "border border-neutral-300"}`}
          onClick={() => onCambio(o.v)}
        >
          {o.t}
          {o.d && <span className="block text-[11px] font-normal text-neutral-500">{o.d}</span>}
        </button>
      ))}
    </div>
  );
}

function ElegirCategoria(props: {
  categorias: Cat[];
  subcategorias: Sub[];
  idCategoria: string;
  idSubcategoria: string;
  nuevaSub: string;
  onCambio: (c: { idCategoria: string; idSubcategoria: string; nuevaSub: string }) => void;
  permitirNueva: boolean;
}) {
  const subs = props.subcategorias.filter((s) => s.idCategoria === props.idCategoria);
  return (
    <>
      <div>
        <span className={etiqueta}>¿De qué es?</span>
        <div className="flex flex-wrap gap-1.5">
          {props.categorias.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={props.idCategoria === c.id}
              className={`rounded-full px-3 py-1.5 text-sm ${props.idCategoria === c.id ? "bg-emerald-700 text-white font-semibold" : "border border-neutral-300"}`}
              onClick={() => props.onCambio({ idCategoria: c.id, idSubcategoria: "", nuevaSub: "" })}
            >
              {c.nombre}
            </button>
          ))}
        </div>
      </div>
      {props.idCategoria && (
        <div>
          <span className={etiqueta}>¿Qué cosa?</span>
          <div className="flex flex-wrap gap-1.5">
            {subs.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={props.idSubcategoria === s.id}
                className={`rounded-full px-3 py-1.5 text-sm ${props.idSubcategoria === s.id ? "bg-emerald-700 text-white font-semibold" : "border border-neutral-300"}`}
                onClick={() => props.onCambio({ idCategoria: props.idCategoria, idSubcategoria: s.id, nuevaSub: "" })}
              >
                {s.nombre}
              </button>
            ))}
          </div>
          {props.permitirNueva && (
            <input
              className={`${campo} mt-2`}
              placeholder="u otra nueva (ej.: Limpieza, Decoración)"
              aria-label="Subcategoría nueva"
              value={props.nuevaSub}
              onChange={(e) => props.onCambio({ idCategoria: props.idCategoria, idSubcategoria: "", nuevaSub: e.target.value })}
            />
          )}
        </div>
      )}
    </>
  );
}

function GastoRapido({ categorias, subcategorias, onCerrar, onListo }: { categorias: Cat[]; subcategorias: Sub[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const [total, setTotal] = useState("");
  const [cat, setCat] = useState({ idCategoria: "", idSubcategoria: "", nuevaSub: "" });
  const [detalle, setDetalle] = useState("");
  const [medio, setMedio] = useState<"EFECTIVO_ADMIN" | "TRANSFERENCIA" | null>(null);
  const [factura, setFactura] = useState<TipoFactura | null>(null);
  const [fotoFactura, setFotoFactura] = useState<File | null>(null);
  const [fotoPago, setFotoPago] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = Number(total.replace(/\./g, "").replace(",", "."));
  const neto = t > 0 ? Math.round((t / 1.21) * 100) / 100 : 0;

  async function guardar() {
    setError(null);
    if (!(t > 0)) return setError("Poné cuánto pagaste.");
    if (!cat.idCategoria) return setError("Elegí de qué es.");
    if (!cat.idSubcategoria && !cat.nuevaSub.trim()) return setError("Elegí qué cosa (o escribí una nueva).");
    if (!medio) return setError("Elegí cómo lo pagaste.");
    if (!factura) return setError("Elegí qué factura te dieron.");
    const fd = new FormData();
    fd.set("total", String(t));
    fd.set("id_categoria", cat.idCategoria);
    if (cat.idSubcategoria) fd.set("id_subcategoria", cat.idSubcategoria);
    else fd.set("nueva_subcategoria_gasto", cat.nuevaSub.trim());
    if (detalle.trim()) fd.set("descripcion", detalle.trim());
    fd.set("medio_pago", medio);
    fd.set("tipo_factura", factura);
    if (fotoFactura) fd.set("factura", fotoFactura);
    if (fotoPago) fd.set("pago", fotoPago);
    setGuardando(true);
    const r = await cargarGastoRapido(fd).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    onListo(`Gasto de ${pesos(t)} guardado.`);
  }

  return (
    <Modal titulo="Cargar gasto" onCerrar={onCerrar}>
      <label className="block">
        <span className={etiqueta}>¿Cuánto pagaste? (total)</span>
        <input className={`${campo} text-2xl font-bold`} inputMode="decimal" placeholder="$ 0" value={total} onChange={(e) => setTotal(e.target.value)} autoFocus />
      </label>
      <ElegirCategoria categorias={categorias} subcategorias={subcategorias} {...cat} onCambio={setCat} permitirNueva />
      <label className="block">
        <span className={etiqueta}>Detalle (opcional)</span>
        <input className={campo} placeholder="Palo de limpieza y trapos" value={detalle} onChange={(e) => setDetalle(e.target.value)} />
      </label>
      <div>
        <span className={etiqueta}>¿Cómo lo pagaste?</span>
        <Opciones
          valor={medio}
          onCambio={setMedio}
          opciones={[
            { v: "EFECTIVO_ADMIN", t: "Efectivo", d: "sale de la Caja Administración" },
            { v: "TRANSFERENCIA", t: "Transferencia o tarjeta", d: "del banco" },
          ]}
        />
      </div>
      <div>
        <span className={etiqueta}>¿Te hicieron factura?</span>
        <Opciones
          valor={factura}
          onCambio={setFactura}
          opciones={[
            { v: "A_SOCIEDAD", t: "A a la sociedad", d: "Nuovo Impero · descontás IVA" },
            { v: "A_PERSONAL", t: "A mi nombre", d: "no descuenta IVA" },
            { v: "CONSUMIDOR_FINAL", t: "Consumidor final", d: "ticket B o C" },
            { v: "SIN_FACTURA", t: "Sin factura", d: "queda anotado igual" },
          ]}
        />
        {factura === "A_SOCIEDAD" && t > 0 && (
          <p className="text-xs text-emerald-900 bg-emerald-50 rounded-lg px-3 py-2 mt-2">
            Se anota {pesos(neto)} + IVA {pesos(t - neto)}. Sacale foto a la factura.
          </p>
        )}
        {factura === "A_PERSONAL" && <p className="text-xs text-neutral-600 mt-2">La próxima pedila a nombre de NUOVO IMPERO SAS para descontar el IVA.</p>}
      </div>
      <label className="block">
        <span className={etiqueta}>Foto de la factura o ticket</span>
        <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFotoFactura(e.target.files?.[0] ?? null)} />
      </label>
      <label className="block">
        <span className={etiqueta}>Foto del comprobante de pago (opcional)</span>
        <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFotoPago(e.target.files?.[0] ?? null)} />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" className="w-full rounded-xl bg-neutral-900 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar gasto"}
      </button>
    </Modal>
  );
}

function NuevoPago({
  cual,
  hoy,
  categorias,
  subcategorias,
  onCerrar,
  onListo,
}: {
  cual: "PAGO" | "COBRO";
  hoy: string;
  categorias: Cat[];
  subcategorias: Sub[];
  onCerrar: () => void;
  onListo: (t: string) => void;
}) {
  const [titulo, setTitulo] = useState(cual === "PAGO" ? "Echeq" : "");
  const [aQuien, setAQuien] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [medio, setMedio] = useState(cual === "PAGO" ? "ECHEQ" : "TRANSFERENCIA");
  const [numero, setNumero] = useState("");
  const [cuantos, setCuantos] = useState("1");
  const [cada, setCada] = useState("30");
  const [esGasto, setEsGasto] = useState<"NO" | "SI" | null>(cual === "COBRO" ? "NO" : null);
  const [cat, setCat] = useState({ idCategoria: "", idSubcategoria: "", nuevaSub: "" });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Math.max(1, Math.floor(Number(cuantos) || 1));

  async function guardar() {
    setError(null);
    if (cual === "PAGO" && !esGasto) return setError("Decí si es un gasto del local o un pago de mercadería.");
    if (esGasto === "SI" && (!cat.idCategoria || !cat.idSubcategoria)) return setError("Elegí de qué gasto es.");
    setGuardando(true);
    const r = await crearPagosAgenda({
      tipo: cual,
      titulo: aQuien.trim() ? `${titulo.trim()} ${cual === "PAGO" ? "a" : "de"} ${aQuien.trim()}` : titulo,
      aQuien,
      monto: Number(monto.replace(/\./g, "").replace(",", ".")) || null,
      fecha,
      medio,
      numero,
      cuantos: n,
      cadaDias: Number(cada),
      idCategoria: esGasto === "SI" ? cat.idCategoria : null,
      idSubcategoria: esGasto === "SI" ? cat.idSubcategoria : null,
    }).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setGuardando(false);
    if (r.error) return setError(r.error);
    onListo(n > 1 ? `Listo: ${n} cargados. Te aviso 3 días antes de cada uno.` : "Listo. Te aviso 3 días antes y el mismo día.");
  }

  return (
    <Modal titulo={cual === "PAGO" ? "Echeq o pago con fecha" : "Cobro con fecha"} onCerrar={onCerrar}>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={etiqueta}>Qué es</span>
          <input className={campo} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={cual === "PAGO" ? "Echeq, IVA, Seguro…" : "Publicidad, alquiler…"} />
        </label>
        <label className="block">
          <span className={etiqueta}>{cual === "PAGO" ? "A quién" : "De quién"}</span>
          <input className={campo} value={aQuien} onChange={(e) => setAQuien(e.target.value)} placeholder={cual === "PAGO" ? "Proveedor, contador, AFIP…" : "Marca o persona"} />
        </label>
        <label className="block">
          <span className={etiqueta}>Monto {n > 1 ? "de cada uno" : ""}</span>
          <input className={campo} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="$ 0" />
        </label>
        <label className="block">
          <span className={etiqueta}>{n > 1 ? "Primera fecha" : "Fecha"}</span>
          <input type="date" className={campo} value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="block">
          <span className={etiqueta}>Cómo</span>
          <select className={campo} value={medio} onChange={(e) => setMedio(e.target.value)}>
            <option value="ECHEQ">Echeq</option>
            <option value="TRANSFERENCIA">Transferencia</option>
            <option value="DEBITO">Débito automático</option>
            <option value="EFECTIVO">Efectivo</option>
            <option value="OTRO">Otro</option>
          </select>
        </label>
        <label className="block">
          <span className={etiqueta}>N.º (opcional)</span>
          <input className={campo} value={numero} onChange={(e) => setNumero(e.target.value)} placeholder={medio === "ECHEQ" ? "n.º del primer echeq" : ""} />
        </label>
      </div>
      <div className="rounded-lg border border-dashed border-neutral-300 p-3">
        <span className={etiqueta}>¿Son varios? (ej.: 5 echeq)</span>
        <div className="flex items-center gap-2 text-sm flex-wrap">
          <input className={`${campo} w-20`} inputMode="numeric" value={cuantos} onChange={(e) => setCuantos(e.target.value)} aria-label="Cuántos" />
          <span>en total, cada</span>
          <select className={`${campo} w-auto`} value={cada} onChange={(e) => setCada(e.target.value)} aria-label="Cada cuánto">
            <option value="7">7 días</option>
            <option value="15">15 días</option>
            <option value="30">30 días</option>
            <option value="0">mes (mismo día)</option>
          </select>
        </div>
      </div>
      {cual === "PAGO" && (
        <div>
          <span className={etiqueta}>¿Es un gasto del local?</span>
          <Opciones
            valor={esGasto}
            onCambio={setEsGasto}
            opciones={[
              { v: "NO", t: "No, es mercadería", d: "lo que se compra para vender" },
              { v: "SI", t: "Sí, es un gasto", d: "al pagarlo queda en Gastos" },
            ]}
          />
        </div>
      )}
      {esGasto === "SI" && <ElegirCategoria categorias={categorias} subcategorias={subcategorias} {...cat} onCambio={setCat} permitirNueva={false} />}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" className="w-full rounded-xl bg-neutral-900 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={guardando} onClick={guardar}>
        {guardando ? "Guardando…" : n > 1 ? `Cargar los ${n}` : "Guardar"}
      </button>
    </Modal>
  );
}

const MEDIOS_CANON = ["Transferencia", "Efectivo", "Mercado Pago"];

function DetalleItem({ item, onCerrar, onListo }: { item: ItemAgenda; onCerrar: () => void; onListo: (t: string) => void }) {
  const [monto, setMonto] = useState(item.monto ? String(Math.round(item.monto)) : "");
  const [foto, setFoto] = useState<File | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deAgenda = item.origen === "AGENDA";
  const [medio, setMedio] = useState<string | null>(null);

  async function cobrarCanon() {
    setError(null);
    const m = Number(monto.replace(/\./g, "").replace(",", "."));
    if (!(m > 0)) return setError("Poné el monto cobrado.");
    if (!medio) return setError("Elegí cómo pagó.");
    setTrabajando(true);
    const r = await cobrarCanonAgenda(item.id, m, medio).catch(() => ({ error: "No se pudo guardar. Revisá la conexión." }));
    setTrabajando(false);
    if (r.error) return setError(r.error);
    onListo("Canon cobrado.");
  }

  async function hecho() {
    setError(null);
    const fd = new FormData();
    fd.set("id", item.id);
    const m = Number(monto.replace(/\./g, "").replace(",", "."));
    if (m > 0) fd.set("monto", String(m));
    if (foto) fd.set("foto", foto);
    setTrabajando(true);
    const r = await marcarHechoAgenda(fd).catch(() => ({ error: "No se pudo guardar. Revisá la conexión.", gasto: false }));
    setTrabajando(false);
    if (r.error) return setError(r.error);
    onListo(item.tipo === "COBRO" ? "Marcado como cobrado." : r.gasto ? "Marcado como pagado y anotado en Gastos." : "Marcado como pagado.");
  }

  async function otra(accion: "deshacer" | "anular" | "anularSerie") {
    setError(null);
    setTrabajando(true);
    const r = await (accion === "deshacer" ? deshacerAgenda(item.id) : anularAgenda(item.id, accion === "anularSerie")).catch(() => ({ error: "No se pudo. Revisá la conexión." }));
    setTrabajando(false);
    if (r.error) return setError(r.error);
    onListo(accion === "deshacer" ? "Volvió a pendiente." : "Borrado.");
  }

  async function verFoto() {
    if (!item.comprobantePath) return;
    const { url } = await verFotoAgenda(item.comprobantePath);
    if (url) window.open(url, "_blank", "noopener");
  }

  return (
    <Modal titulo={item.titulo} onCerrar={onCerrar}>
      <p className="text-sm text-neutral-600">
        {item.tipo === "COBRO" ? "Cobrar" : "Pagar"} · {fechaCorta(item.fecha)}
        {item.medio ? ` · ${item.medio === "ECHEQ" ? "Echeq" : item.medio.toLowerCase()}` : ""}
        {item.numero ? ` n.º ${item.numero}` : ""}
      </p>
      <p className="text-2xl font-bold tabular-nums">{pesos(item.monto)}</p>
      {item.nota && <p className="text-sm text-neutral-600">{item.nota}</p>}

      {item.origen === "CANON" && !item.hecho ? (
        // El canon se marca cobrado acá mismo, con la forma de pago (Gonzalo, 17/12).
        <>
          <label className="block">
            <span className={etiqueta}>Monto cobrado (con IVA)</span>
            <input className={campo} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          </label>
          <div>
            <span className={etiqueta}>¿Cómo pagó?</span>
            <div className="grid grid-cols-3 gap-2 mt-1">
              {MEDIOS_CANON.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMedio(m)}
                  className={`rounded-xl border py-2.5 text-sm font-semibold ${medio === m ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300"}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="w-full rounded-xl bg-neutral-900 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={trabajando || !medio} onClick={cobrarCanon}>
            {trabajando ? "Guardando…" : "Cobrado"}
          </button>
        </>
      ) : !deAgenda ? (
        <>
          <p className="text-sm text-neutral-600">
            {item.origen === "FIJO"
              ? item.hecho
                ? "Ya está cargado este mes."
                : "Es un gasto fijo: se confirma el monto y se carga en Gastos e Ingresos."
              : item.hecho
                ? "La marca ya lo pagó."
                : "Es el canon de la marca: se ve y se cobra desde Marcas."}
          </p>
          {item.href && (
            <Link href={item.href} className="block w-full text-center rounded-xl bg-neutral-900 text-white py-3 font-bold">
              {item.origen === "FIJO" ? "Ir a Gastos e Ingresos" : "Ir a Marcas"}
            </Link>
          )}
        </>
      ) : item.hecho ? (
        <>
          <p className="text-sm text-emerald-800">✓ {item.tipo === "COBRO" ? "Cobrado" : "Pagado"}.</p>
          {item.comprobantePath && (
            <button type="button" className="w-full rounded-xl border border-neutral-300 py-3 font-semibold" onClick={verFoto}>
              Ver el comprobante
            </button>
          )}
          <button type="button" className="w-full rounded-xl border border-neutral-300 py-3 text-sm" disabled={trabajando} onClick={() => otra("deshacer")}>
            Lo marqué sin querer: volver a pendiente
          </button>
        </>
      ) : (
        <>
          <label className="block">
            <span className={etiqueta}>Monto {item.tipo === "COBRO" ? "cobrado" : "pagado"}</span>
            <input className={campo} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          </label>
          <label className="block">
            <span className={etiqueta}>Foto del comprobante (opcional)</span>
            <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
          </label>
          {item.esGasto && item.tipo === "PAGO" && <p className="text-xs text-neutral-500">Al marcarlo pagado queda anotado en Gastos, con la foto.</p>}
          <button type="button" className="w-full rounded-xl bg-neutral-900 text-white py-3.5 text-base font-bold disabled:opacity-50" disabled={trabajando} onClick={hecho}>
            {trabajando ? "Guardando…" : item.tipo === "COBRO" ? "Cobrado" : "Pagado"}
          </button>
          <div className="flex gap-2">
            <button type="button" className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm text-red-700" disabled={trabajando} onClick={() => otra("anular")}>
              Borrar este
            </button>
            {item.cuotas && item.cuotas > 1 && (
              <button type="button" className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm text-red-700" disabled={trabajando} onClick={() => otra("anularSerie")}>
                Borrar los pendientes de la serie
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </Modal>
  );
}
