"use client";

// Historias de Instagram (Gonzalo, 28/11). Llega la mención a @wiigo.arg. Desde el
// 28/11 el cliente escribe su @ al compartir, así que arriba está la lista de los que
// compartieron estos días: los chicos buscan el @ de la mención y tocan «Se subió»
// (200 puntos, una vez por mes, y un mail). Abajo, el buscador por número de compra
// (el que se ve en la foto: «CASO N.º 1023») o por @, para el que no aparece.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { buscarCompra, marcarSubida } from "@/app/(app)/historias/actions";
import type { CompraParaValidar, Compartida } from "@/lib/historias";
import { FORMATOS_HISTORIA, PUNTOS_POR_HISTORIA } from "@/lib/historiasFormatos";

type Fila = { id: string; numero: number; cliente: string; puntos: number; por: string | null; at: string; formato: string | null };

const cuando = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "");

function hace(iso: string, ahora: number) {
  const min = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 60000));
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return cuando(iso);
}

// La miniatura: el nombre del formato en los colores de la historia, para comparar con la que se ve en Instagram.
const MINI: Record<string, { fondo: string; texto: string }> = {};
const TONOS = [
  { fondo: "#2d2d2d", texto: "#b6bca2" },
  { fondo: "#b6bca2", texto: "#2d2d2d" },
  { fondo: "#f2efe6", texto: "#2d2d2d" },
];
FORMATOS_HISTORIA.forEach((f, i) => (MINI[f.clave] = TONOS[i % TONOS.length]));

export default function HistoriasApp({ filas, sinTabla, compartidas = [] }: { filas: Fila[]; sinTabla: boolean; compartidas?: Compartida[] }) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [compra, setCompra] = useState<CompraParaValidar | null>(null);
  const [dni, setDni] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [ahora] = useState(() => Date.now());

  const abrir = async (q: string) => {
    setError(null);
    setListo(null);
    setCompra(null);
    setOcupado("buscar");
    const r = await buscarCompra(q);
    setOcupado(null);
    if (r.error) return setError(r.error);
    setCompra(r.compra ?? null);
  };

  const buscar = (e: React.FormEvent) => {
    e.preventDefault();
    abrir(texto);
  };

  const aprobar = async (idVenta: string, dniCliente?: string) => {
    setError(null);
    setListo(null);
    setOcupado(idVenta);
    const r = await marcarSubida(idVenta, dniCliente);
    setOcupado(null);
    if (r.error) return setError(r.error);
    setListo(
      r.puntos
        ? `Listo: +${r.puntos} puntos${r.nombre ? ` a ${r.nombre}` : ""}.${r.mail ? " Le llegó el mail." : " No tiene mail cargado, así que no se le avisó."}`
        : "Quedó anotada, pero ya había cobrado una historia este mes: no se sumaron puntos."
    );
    setCompra(null);
    setTexto("");
    setDni("");
    router.refresh();
  };

  // Desde la lista: con cliente, se aprueba directo; sin DNI, se abre abajo para pedirlo.
  const tocarFila = (c: Compartida) => {
    if (c.tieneCliente) aprobar(c.idVenta);
    else abrir(String(c.numero));
  };

  const formato = compra?.formato ? FORMATOS_HISTORIA.find((f) => f.clave === compra.formato)?.nombre : null;
  const pendientes = compartidas.filter((c) => !c.aprobada);
  const yaAprobadas = compartidas.filter((c) => c.aprobada);

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-extrabold text-neutral-900">Historias de Instagram</h1>
      <p className="mt-1 text-[14px] leading-relaxed text-neutral-600">
        Cuando alguien menciona a <b>@wiigo.arg</b> en su historia, buscalo en la lista por su <b>@</b> y tocá <b>Se subió</b>: se le suman {PUNTOS_POR_HISTORIA} puntos (uno por mes) y
        le llega un mail.
      </p>

      {sinTabla && (
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-900">Falta correr <b>sql/historias-instagram.sql</b> en Supabase.</p>
      )}

      {error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800">{error}</p>}
      {listo && <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[14px] font-semibold text-emerald-900">{listo}</p>}

      {/* ---- los que compartieron estos días ---- */}
      <div className="mt-5 flex items-baseline justify-between">
        <h2 className="text-[15px] font-extrabold text-neutral-900">Compartieron estos días</h2>
        <span className="text-[12px] font-semibold text-neutral-500">los más nuevos arriba</span>
      </div>
      {compartidas.length === 0 ? (
        <p className="mt-2 rounded-2xl border border-dashed border-neutral-300 px-4 py-4 text-[13.5px] text-neutral-500">
          Nadie compartió su historia en los últimos 3 días. Si te llegó una mención igual, buscala abajo por el número de la foto.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {[...pendientes, ...yaAprobadas].map((c) => {
            const tono = (c.formato && MINI[c.formato]) || TONOS[0];
            return (
              <li key={c.idVenta} className={`grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border bg-white px-3 py-2.5 ${c.aprobada ? "border-neutral-200 opacity-70" : "border-neutral-200"}`}>
                <span
                  className="grid aspect-[9/16] w-12 place-items-center rounded-md px-0.5 text-center text-[9px] font-extrabold uppercase leading-tight"
                  style={{ background: tono.fondo, color: tono.texto, border: tono.fondo === "#f2efe6" ? "1px solid #ddd" : undefined }}
                  aria-hidden
                >
                  {c.formatoNombre ?? "—"}
                </span>
                <span className="min-w-0">
                  {c.instagram ? (
                    <b className="block truncate text-[17px] text-neutral-900">@{c.instagram}</b>
                  ) : (
                    <b className="block text-[14px] font-bold text-neutral-400">Sin @</b>
                  )}
                  <span className="block truncate text-[13px] font-semibold text-neutral-700">
                    {c.cliente ?? "Sin DNI"} · compra N.º {c.numero}
                  </span>
                  <span className="block text-[12px] text-neutral-500">
                    {c.formatoNombre ? `${c.accion === "COMPARTIR" ? "Compartió" : "Guardó"} «${c.formatoNombre}»` : c.accion === "COMPARTIR" ? "Compartió" : "Guardó"} · {hace(c.cuando, ahora)}
                  </span>
                </span>
                {c.aprobada ? (
                  <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-bold text-emerald-800">
                    ✓ {c.puntosAprobada ? `+${c.puntosAprobada}` : "Anotada"}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => tocarFila(c)}
                    disabled={ocupado !== null}
                    className="whitespace-nowrap rounded-xl bg-neutral-900 px-3.5 py-2.5 text-left text-[14px] font-extrabold leading-tight text-white disabled:opacity-50"
                  >
                    {ocupado === c.idVenta ? "Guardando…" : "✓ Se subió"}
                    <span className="block text-[11px] font-bold opacity-75">
                      {!c.tieneCliente ? "pedile el DNI" : c.yaCobroEsteMes ? "ya cobró este mes" : `+${PUNTOS_POR_HISTORIA} puntos`}
                    </span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* ---- el que no está en la lista: por número de la foto o por @ ---- */}
      <h2 className="mt-7 text-[15px] font-extrabold text-neutral-900">¿No está en la lista?</h2>
      <p className="mt-0.5 text-[13px] text-neutral-500">Buscá por el número que sale en la foto («CASO N.º 1023») o por su @.</p>
      <form onSubmit={buscar} className="mt-2 flex gap-2">
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="N.º de compra o @usuario"
          aria-label="Número de compra o usuario de Instagram"
          autoCapitalize="none"
          autoCorrect="off"
          className="h-12 min-w-0 flex-1 rounded-xl border border-neutral-300 bg-white px-4 text-[16px] font-semibold"
        />
        <button disabled={ocupado !== null || !texto.trim()} className="h-12 rounded-xl bg-neutral-900 px-5 text-[15px] font-bold text-white disabled:opacity-50">
          Buscar
        </button>
      </form>

      {compra && (
        <div className="mt-4 rounded-2xl border border-neutral-200 bg-white p-5">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-neutral-500">Compra N.º {compra.numero}</p>
          <p className="mt-1 text-[20px] font-extrabold text-neutral-900">{compra.cliente?.nombre ?? "Sin cliente (compró sin DNI)"}</p>
          <p className="mt-0.5 text-[13.5px] text-neutral-600">
            {cuando(compra.fecha)} · ${Math.round(compra.total).toLocaleString("es-AR")}
            {compra.instagram ? ` · @${compra.instagram}` : ""}
            {formato ? ` · compartió «${formato}»` : ""}
          </p>

          {compra.aprobada ? (
            <p className="mt-4 rounded-xl bg-neutral-100 px-4 py-3 text-[14px] font-semibold text-neutral-700">
              Ya estaba aprobada{compra.aprobada.por ? ` por ${compra.aprobada.por}` : ""} el {cuando(compra.aprobada.at)}.
            </p>
          ) : (
            <>
              {!compra.cliente && (
                <label className="mt-4 block text-[13.5px] font-semibold text-neutral-700">
                  DNI del cliente (que te lo mande por mensaje)
                  <input
                    value={dni}
                    onChange={(e) => setDni(e.target.value)}
                    inputMode="numeric"
                    placeholder="Sin puntos, ej. 30123456"
                    className="mt-1 h-11 w-full rounded-xl border border-neutral-300 px-3 text-[15px]"
                  />
                </label>
              )}
              {compra.yaCobroEsteMes && (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-900">
                  Este cliente ya cobró una historia este mes. Podés anotarla igual, pero no suma puntos.
                </p>
              )}
              {!compra.cliente?.email && compra.cliente && <p className="mt-3 text-[12.5px] text-neutral-500">No tiene mail cargado: se suman los puntos pero no le llega el aviso.</p>}
              <button
                type="button"
                onClick={() => aprobar(compra.idVenta, dni)}
                disabled={ocupado !== null || (!compra.cliente && dni.replace(/\D/g, "").length < 7)}
                className="mt-4 h-12 w-full rounded-xl bg-neutral-900 text-[15.5px] font-extrabold text-white disabled:opacity-50"
              >
                ✓ Se subió{compra.yaCobroEsteMes ? " (sin puntos)" : ` · +${PUNTOS_POR_HISTORIA} puntos`}
              </button>
            </>
          )}
        </div>
      )}

      <h2 className="mt-8 text-[15px] font-extrabold text-neutral-900">Últimas aprobadas</h2>
      {filas.length === 0 ? (
        <p className="mt-2 text-[14px] text-neutral-500">Todavía ninguna.</p>
      ) : (
        <ul className="mt-2 divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
          {filas.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
              <span className="min-w-0">
                <b className="text-neutral-900">{f.cliente}</b>
                <span className="block text-[12.5px] text-neutral-500">
                  N.º {f.numero} · {cuando(f.at)}
                  {f.formato ? ` · ${f.formato}` : ""}
                  {f.por ? ` · ${f.por}` : ""}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${f.puntos ? "bg-emerald-50 text-emerald-800" : "bg-neutral-100 text-neutral-500"}`}>
                {f.puntos ? `+${f.puntos}` : "sin puntos"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
