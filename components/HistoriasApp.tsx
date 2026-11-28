"use client";

// Historias de Instagram (Gonzalo, 28/11). Llega la mención a @wiigo.arg; en
// la foto se lee el número de compra («CASO N.º 1023», «TICKET N.º 1023»…).
// Se escribe acá, aparece de quién es y con «Se subió» se le suman los 200
// puntos (una vez por mes) y le llega un mail felicitándolo.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { buscarCompra, marcarSubida } from "@/app/(app)/historias/actions";
import type { CompraParaValidar } from "@/lib/historias";
import { FORMATOS_HISTORIA, PUNTOS_POR_HISTORIA } from "@/lib/historiasFormatos";

type Fila = { id: string; numero: number; cliente: string; puntos: number; por: string | null; at: string; formato: string | null };

const cuando = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "");

export default function HistoriasApp({ filas, sinTabla }: { filas: Fila[]; sinTabla: boolean }) {
  const router = useRouter();
  const [numero, setNumero] = useState("");
  const [compra, setCompra] = useState<CompraParaValidar | null>(null);
  const [dni, setDni] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const buscar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setListo(null);
    setCompra(null);
    setOcupado(true);
    const r = await buscarCompra(Number(numero.replace(/\D/g, "")));
    setOcupado(false);
    if (r.error) return setError(r.error);
    setCompra(r.compra ?? null);
  };

  const aprobar = async () => {
    if (!compra) return;
    setError(null);
    setOcupado(true);
    const r = await marcarSubida(compra.idVenta, dni);
    setOcupado(false);
    if (r.error) return setError(r.error);
    setListo(
      r.puntos
        ? `Listo: +${r.puntos} puntos${r.nombre ? ` a ${r.nombre}` : ""}.${r.mail ? " Le llegó el mail." : " No tiene mail cargado, así que no se le avisó."}`
        : "Quedó anotada, pero ya había cobrado una historia este mes: no se sumaron puntos."
    );
    setCompra(null);
    setNumero("");
    setDni("");
    router.refresh();
  };

  const formato = compra?.formato ? FORMATOS_HISTORIA.find((f) => f.clave === compra.formato)?.nombre : null;

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-extrabold text-neutral-900">Historias de Instagram</h1>
      <p className="mt-1 text-[14px] leading-relaxed text-neutral-600">
        Cuando un cliente sube su historia etiquetando a <b>@wiigo.arg</b>, te llega la mención en los mensajes de Instagram. Buscá acá el <b>número de compra</b> que se ve en la foto y
        tocá <b>Se subió</b>: se le suman {PUNTOS_POR_HISTORIA} puntos (uno por mes) y le llega un mail.
      </p>

      {sinTabla && (
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13.5px] text-amber-900">Falta correr <b>sql/historias-instagram.sql</b> en Supabase.</p>
      )}

      <form onSubmit={buscar} className="mt-5 flex gap-2">
        <input
          value={numero}
          onChange={(e) => setNumero(e.target.value)}
          inputMode="numeric"
          placeholder="N.º de compra (ej. 1023)"
          aria-label="Número de compra"
          className="h-12 min-w-0 flex-1 rounded-xl border border-neutral-300 bg-white px-4 text-[16px] font-semibold"
        />
        <button disabled={ocupado || !numero.trim()} className="h-12 rounded-xl bg-neutral-900 px-5 text-[15px] font-bold text-white disabled:opacity-50">
          Buscar
        </button>
      </form>

      {error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800">{error}</p>}
      {listo && <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[14px] font-semibold text-emerald-900">{listo}</p>}

      {compra && (
        <div className="mt-4 rounded-2xl border border-neutral-200 bg-white p-5">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-neutral-500">Compra N.º {compra.numero}</p>
          <p className="mt-1 text-[20px] font-extrabold text-neutral-900">{compra.cliente?.nombre ?? "Sin cliente (compró sin DNI)"}</p>
          <p className="mt-0.5 text-[13.5px] text-neutral-600">
            {cuando(compra.fecha)} · ${Math.round(compra.total).toLocaleString("es-AR")}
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
                onClick={aprobar}
                disabled={ocupado || (!compra.cliente && dni.replace(/\D/g, "").length < 7)}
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
