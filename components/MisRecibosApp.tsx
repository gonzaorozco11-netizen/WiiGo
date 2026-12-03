"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PadFirma from "@/components/PadFirma";
import PlanillaTabla from "@/components/PlanillaTabla";
import { firmarMiRecibo } from "@/app/(app)/mis-recibos/actions";
import type { MiRecibo } from "@/lib/misRecibos";
import type { PlanillaPersona } from "@/app/(app)/rrhh/asistencia-actions";

// Mis recibos (Gonzalo, 3/12): al cobrar, cada uno revisa su planilla del mes
// —la misma que ve administración, con las llegadas tarde y las faltas
// marcadas— y la cuenta de lo que cobra, y firma con el dedo una sola vez:
// «estoy de acuerdo con mis horas y recibí $…». Firmado, le desaparece de acá;
// queda guardado para administración (Sueldos y el recibo en PDF).

const pesos = (v: number) => `$${Math.round(v).toLocaleString("es-AR")}`;
const horas = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });

export default function MisRecibosApp({
  pendientes,
  planillas,
  valorHora,
  faltaSql,
  sinPersona,
  empresa,
}: {
  pendientes: MiRecibo[];
  planillas: Record<string, PlanillaPersona | null>;
  valorHora: number | null;
  faltaSql: boolean;
  sinPersona: boolean;
  empresa: string;
}) {
  const router = useRouter();
  const [firmas, setFirmas] = useState<Record<string, string | null>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recienFirmado, setRecienFirmado] = useState(false);

  function confirmar(idCierre: string) {
    const firma = firmas[idCierre];
    if (!firma) return;
    setGuardando(idCierre);
    setError(null);
    firmarMiRecibo(idCierre, firma)
      .then((r) => {
        if (r.error) setError(r.error);
        else {
          setRecienFirmado(true);
          router.refresh();
        }
      })
      .finally(() => setGuardando(null));
  }

  return (
    <div className="max-w-4xl mx-auto">
      <h1 className="text-lg font-semibold text-neutral-900 mb-1">Mi sueldo para firmar</h1>
      <p className="text-sm text-neutral-500 mb-4">Revisá tus horas y lo que cobrás. Si está todo bien, firmá con el dedo. Si algo no te cierra, avisale a Gonzalo antes de firmar.</p>

      {sinPersona && <p className="text-sm text-neutral-500 bg-white border border-neutral-200 rounded-xl px-4 py-3">Tu usuario no tiene un legajo: no hay nada para firmar.</p>}
      {faltaSql && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">Para poder firmar falta un paso de administración (sql/pagos-equipo.sql).</p>
      )}
      {recienFirmado && pendientes.length === 0 && (
        <p className="text-base font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-4 mb-3">✓ Listo, firmado. Ya le llegó a Gonzalo.</p>
      )}
      {!sinPersona && !faltaSql && pendientes.length === 0 && !recienFirmado && (
        <p className="text-sm text-neutral-500 bg-white border border-neutral-200 rounded-xl px-4 py-3">No tenés nada para firmar.</p>
      )}

      <div className="space-y-5">
        {pendientes.map((r) => {
          const p = planillas[r.idCierre];
          const porHora = Boolean(valorHora) && p;
          return (
            <section key={r.idCierre} className="bg-white rounded-2xl border-2 border-amber-300 p-4 sm:p-5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-amber-700">Para firmar</p>
              <h2 className="text-xl font-extrabold text-neutral-900 mb-3">Tu sueldo de {r.etiqueta.toLowerCase()}</h2>

              <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1">Tu planilla</h3>
              {p ? (
                <div className="pl-grande mb-4 text-[13px] text-neutral-900">
                  {/* En la tablet, más grande que la hoja impresa. */}
                  <style>{`
                    .pl-grande .pl-tabla th { font-size: 11px; padding: 6px; }
                    .pl-grande .pl-tabla td { height: 32px; padding: 2px 6px; }
                    .pl-grande .pl-obs { font-size: 12.5px; }
                    .pl-grande .pl-firma { height: 26px; width: 72px; }
                    .pl-grande .pl-sinfirma { font-size: 10.5px; }
                    .pl-grande .pl-totales span { font-size: 10px; }
                    .pl-grande .pl-totales b { font-size: 17px; }
                  `}</style>
                  <PlanillaTabla p={p} conPresentismo={false} />
                  <p className="text-[11px] text-neutral-500 mt-1.5">
                    <span className="inline-block w-3 h-3 rounded-sm align-[-2px] mr-1" style={{ background: "#fff8e6", border: "1px solid #f0c36a" }} /> llegada tarde ·{" "}
                    <span className="inline-block w-3 h-3 rounded-sm align-[-2px] mr-1" style={{ background: "#fdeeee", border: "1px solid #ef9a9a" }} /> falta o salida sin fichar ·{" "}
                    <span className="inline-block w-3 h-3 rounded-sm align-[-2px] mr-1" style={{ background: "#f7f8fa", border: "1px solid #cfd4dc" }} /> no trabaja o feriado
                  </p>
                </div>
              ) : (
                <p className="text-sm text-neutral-500 mb-4">La planilla de este mes no está disponible.</p>
              )}

              <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1">Lo que cobrás</h3>
              <div className="rounded-xl bg-neutral-50 border border-neutral-200 px-4 py-3 mb-4 text-sm tabular-nums">
                <div className="flex justify-between py-0.5">
                  <span>{porHora ? `${horas(p!.totales.horas)} h × ${pesos(valorHora!)}` : "Sueldo"}</span>
                  <span>{pesos(r.base)}</span>
                </div>
                {r.presentismo > 0 && (
                  <div className="flex justify-between py-0.5">
                    <span>Presentismo</span>
                    <span>{pesos(r.presentismo)}</span>
                  </div>
                )}
                {r.extras > 0 && (
                  <div className="flex justify-between py-0.5">
                    <span>Horas extra y premios</span>
                    <span>{pesos(r.extras)}</span>
                  </div>
                )}
                {r.adelantos > 0 && (
                  <div className="flex justify-between py-0.5 text-red-700">
                    <span>Adelantos</span>
                    <span>−{pesos(r.adelantos)}</span>
                  </div>
                )}
                <div className="flex justify-between items-baseline border-t border-neutral-300 mt-1.5 pt-2">
                  <span className="font-bold">Cobrás</span>
                  <span className="text-2xl font-extrabold">{pesos(r.neto)}</span>
                </div>
              </div>

              <p className="text-base font-semibold text-neutral-900 mb-2">
                Estoy de acuerdo con mis horas de {r.etiqueta.toLowerCase()} y recibí de {empresa} {pesos(r.neto)} como pago de mi sueldo.
              </p>
              <PadFirma onCambio={(f) => setFirmas((x) => ({ ...x, [r.idCierre]: f }))} />
              {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
              <button
                type="button"
                disabled={!firmas[r.idCierre] || guardando === r.idCierre}
                onClick={() => confirmar(r.idCierre)}
                className="mt-3 w-full bg-neutral-900 hover:bg-neutral-800 disabled:opacity-40 text-white text-base font-bold rounded-xl px-4 py-3.5"
              >
                {guardando === r.idCierre ? "Guardando…" : "Firmar y listo"}
              </button>
              <p className="text-xs text-neutral-500 mt-2">Una vez firmado no se puede cambiar y deja de aparecerte acá.</p>
            </section>
          );
        })}
      </div>
    </div>
  );
}
