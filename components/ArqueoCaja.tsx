"use client";

import { useEffect, useState } from "react";
import { cerrarTurno, resumenTurnoAbierto } from "@/app/(app)/turnos/actions";
import { marcarTransferenciaEnviada } from "@/app/(app)/ventas/actions";
import PadFirma from "@/components/PadFirma";

// El arqueo de cierre de caja: todo el turno, el conteo por billete, los dos
// sobres (cambio para el que sigue y recaudación), la foto de la plata
// contada y la firma. Se usa al fichar la salida y en Operaciones → Turnos.

// 23/12 (Gonzalo): también los de 100, 50, 20 y 10, contados por cantidad como los demás.
// Antes el de 100 iba junto con las monedas en pesos y los chicos ponían la cantidad
// de billetes: no les cuadraba y no podían cerrar.
const BILLETES = [20000, 10000, 2000, 1000, 500, 200, 100, 50, 20, 10];

type Resumen = Awaited<ReturnType<typeof resumenTurnoAbierto>>;

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const numero = (s: string) => Number(s.replace(/[^\d]/g, "")) || 0;

/** Achica la foto de la cámara (pueden ser varios MB) a 1280 px en JPEG. */
async function achicarFoto(archivo: File): Promise<string> {
  const bitmap = await createImageBitmap(archivo);
  const escala = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.75);
}

export default function ArqueoCaja({
  idTurno,
  fondo,
  exigirFotoYFirma,
  textoBoton,
  onCerrado,
  onCancelar,
}: {
  idTurno: string;
  /** El sobre de cambio que queda para el turno siguiente. */
  fondo: number;
  /** El operativo tiene que sacar la foto y firmar; administración puede cerrar sin eso. */
  exigirFotoYFirma: boolean;
  textoBoton: string;
  onCerrado: (firma: string | null) => void;
  onCancelar?: () => void;
}) {
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [otros, setOtros] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [foto, setFoto] = useState<string | null>(null);
  const [procesandoFoto, setProcesandoFoto] = useState(false);
  const [firma, setFirma] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cerrando, setCerrando] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);

  useEffect(() => {
    resumenTurnoAbierto(idTurno)
      .then(setResumen)
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cargar el turno."));
  }, [idTurno]);

  const contado = BILLETES.reduce((a, b) => a + b * numero(cantidades[b] ?? ""), 0) + numero(otros);
  const algoContado = contado > 0 || Object.values(cantidades).some((v) => v !== "") || otros !== "";
  const diferencia = resumen ? contado - resumen.efectivoEsperado : 0;
  const cambio = Math.min(fondo, contado);
  const recaudacion = contado - cambio;
  const pendientes = resumen?.transferenciasPendientes ?? [];
  const falta =
    pendientes.length > 0 ? "Primero mandá las transferencias pendientes" : !algoContado ? "Contá la plata" : diferencia !== 0 && !observaciones.trim() ? "Escribí qué pasó con la diferencia" : exigirFotoYFirma && !foto ? "Falta la foto" : exigirFotoYFirma && !firma ? "Falta tu firma" : null;

  async function elegirFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    setProcesandoFoto(true);
    try {
      setFoto(await achicarFoto(archivo));
    } catch {
      setError("No se pudo leer la foto. Probá sacarla de nuevo.");
    } finally {
      setProcesandoFoto(false);
    }
  }

  function cerrar() {
    if (falta || !resumen) return;
    setError(null);
    setCerrando(true);
    const billetes: Record<string, number> = { otros: numero(otros) };
    for (const b of BILLETES) billetes[String(b)] = numero(cantidades[b] ?? "");
    cerrarTurno(idTurno, contado, observaciones, { billetes, cambioDejado: cambio, foto, firma })
      .then((res) => {
        if (res.error) setError(res.error);
        else onCerrado(firma);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cerrar la caja."))
      .finally(() => setCerrando(false));
  }

  if (!resumen) return <p className="text-sm text-neutral-400 text-center py-6">{error ?? "Cargando tu turno..."}</p>;

  async function yaLaEnvie(idDevolucion: string) {
    setError(null);
    setEnviando(idDevolucion);
    try {
      const r = await marcarTransferenciaEnviada(idDevolucion);
      if (r.error) setError(r.error);
      else setResumen(await resumenTurnoAbierto(idTurno));
    } catch {
      setError("No se pudo guardar. Probá de nuevo.");
    } finally {
      setEnviando(null);
    }
  }

  const fila = "flex justify-between gap-3";
  return (
    <div className="space-y-3 text-left">
      {/* Devoluciones por transferencia sin mandar: la caja no cierra hasta marcarlas (Gonzalo, 16/11). */}
      {pendientes.length > 0 && (
        <section role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 p-4">
          <p className="text-sm font-bold text-red-800">Antes de cerrar: hay que devolver plata por transferencia</p>
          <p className="mt-0.5 text-xs text-red-700">Mandala desde la app de Mercado Pago a la cuenta del cliente y después tocá «Ya la envié».</p>
          <ul className="mt-3 space-y-2">
            {pendientes.map((p) => (
              <li key={p.idDevolucion} className="flex flex-wrap items-center gap-3 rounded-lg bg-white px-3 py-2.5">
                <span className="min-w-0 flex-1 text-sm">
                  <b className="tabular-nums">{pesos(p.monto)}</b>
                  {p.cliente ? ` a ${p.cliente}` : ""} <span className="text-neutral-500">· venta #{p.numeroVenta}</span>
                </span>
                <button
                  type="button"
                  disabled={enviando !== null}
                  onClick={() => yaLaEnvie(p.idDevolucion)}
                  className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {enviando === p.idDevolucion ? "Guardando…" : "Ya la envié"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="border border-neutral-200 rounded-xl p-4 bg-white">
        <p className="text-sm font-bold text-neutral-900 mb-2">Tu turno</p>
        <div className="space-y-1 text-[13px] tabular-nums">
          <div className={fila}>
            <span>Cambio con el que abriste</span>
            <b>{pesos(resumen.montoInicial)}</b>
          </div>
          <div className={fila}>
            <span>
              Ventas en efectivo <span className="text-neutral-400">({resumen.cantidadVentas} ventas en total)</span>
            </span>
            <b>+{pesos(resumen.totalEfectivo)}</b>
          </div>
          {(resumen.totalVueltoGuardado ?? 0) > 0 && (
            <div className={fila}>
              <span>
                Vuelto guardado en cuentas de clientes <span className="text-neutral-400">(se quedó en la caja)</span>
              </span>
              <b>+{pesos(resumen.totalVueltoGuardado ?? 0)}</b>
            </div>
          )}
          {(resumen.totalVueltoDejado ?? 0) > 0 && (
            <div className={fila}>
              <span>
                Vuelto que dejaron clientes <span className="text-neutral-400">(no había cambio y no lo quisieron)</span>
              </span>
              <b>+{pesos(resumen.totalVueltoDejado ?? 0)}</b>
            </div>
          )}
          {/* Vuelto de su plata (4/12): la plata del cliente quedó entera en el cajón. */}
          {resumen.totalVueltoEmpleado > 0 && (
            <div className={fila}>
              <span>
                Vuelto que pusieron de su plata{" "}
                <span className="text-neutral-400">
                  ({resumen.vueltosEmpleado.map((x) => `${x.nombre} · venta #${String(x.numero).padStart(4, "0")}`).join(", ")})
                </span>
              </span>
              <b>+{pesos(resumen.totalVueltoEmpleado)}</b>
            </div>
          )}
          {/* Redondeo (17/12): ya está descontado de «Ventas en efectivo»; acá solo se muestra. */}
          {(resumen.totalRedondeo ?? 0) > 0 && (
            <div className={`${fila} text-neutral-400`}>
              <span>Redondeos a favor del cliente (los pone WiiGo, ya descontados)</span>
              <span>{pesos(resumen.totalRedondeo)}</span>
            </div>
          )}
          <div className={`${fila} text-neutral-400`}>
            <span>Mercado Pago (no entra a la caja)</span>
            <span>{pesos(resumen.totalMercadoPago)}</span>
          </div>
          {resumen.totalPosnetDebito + resumen.totalPosnetCredito > 0 && (
            <div className={`${fila} text-neutral-400`}>
              <span>Posnet (no entra a la caja)</span>
              <span>{pesos(resumen.totalPosnetDebito + resumen.totalPosnetCredito)}</span>
            </div>
          )}
          {resumen.totalGastosEfectivo > 0 && (
            <div className={fila}>
              <span>Gastos en efectivo</span>
              <b className="text-red-600">−{pesos(resumen.totalGastosEfectivo)}</b>
            </div>
          )}
          {resumen.totalPagosProveedorEfectivo > 0 && (
            <div className={fila}>
              <span>Pagos a proveedores</span>
              <b className="text-red-600">−{pesos(resumen.totalPagosProveedorEfectivo)}</b>
            </div>
          )}
          {resumen.totalDevolucionesEfectivo > 0 && (
            <div className={fila}>
              <span>Devoluciones en efectivo</span>
              <b className="text-red-600">−{pesos(resumen.totalDevolucionesEfectivo)}</b>
            </div>
          )}
          <div className={`${fila} border-t border-neutral-200 pt-1.5 mt-1 text-[14px]`}>
            <b>Tendría que haber</b>
            <b>{pesos(resumen.efectivoEsperado)}</b>
          </div>
        </div>
      </section>

      {/* El posnet no está conectado al sistema: lo que marcó la cajera se
          compara con el cierre de lote del aparato, débito y crédito aparte. */}
      {resumen.cantidadPosnetDebito + resumen.cantidadPosnetCredito > 0 && (
        <section className="border border-orange-200 rounded-xl p-4 bg-orange-50">
          <p className="text-sm font-bold text-neutral-900 mb-2">💳 Posnet: controlalo con el cierre de lote</p>
          <div className="space-y-1 text-[13px] tabular-nums">
            <div className={fila}>
              <span>
                Débito <span className="text-neutral-500">({resumen.cantidadPosnetDebito})</span>
              </span>
              <b>{pesos(resumen.totalPosnetDebito)}</b>
            </div>
            <div className={fila}>
              <span>
                Crédito <span className="text-neutral-500">({resumen.cantidadPosnetCredito})</span>
              </span>
              <b>{pesos(resumen.totalPosnetCredito)}</b>
            </div>
          </div>
          <p className="text-xs text-orange-900 mt-2">
            Hacé el cierre de lote en el posnet de Nave: tiene que dar lo mismo. Si no da, avisá a administración.
          </p>
        </section>
      )}

      <section className="border border-neutral-200 rounded-xl p-4 bg-white">
        <p className="text-sm font-bold text-neutral-900 mb-2">Contá por billete</p>
        <div className="space-y-1.5">
          {BILLETES.map((b) => (
            <label key={b} className="flex items-center gap-2 text-[13px] tabular-nums">
              <span className="w-20 font-semibold">{pesos(b)}</span>
              <span className="text-neutral-400">×</span>
              <input
                inputMode="numeric"
                value={cantidades[b] ?? ""}
                onChange={(e) => setCantidades((c) => ({ ...c, [b]: e.target.value.replace(/[^\d]/g, "") }))}
                className="w-16 border border-neutral-300 rounded-lg px-2 py-1 text-right"
                aria-label={`Cantidad de billetes de ${b}`}
              />
              <span className="text-neutral-400 text-[11px]">billetes</span>
              <span className="ml-auto text-neutral-500">{pesos(b * numero(cantidades[b] ?? ""))}</span>
            </label>
          ))}
          <label className="flex items-center gap-2 text-[13px] tabular-nums">
            <span className="w-20 font-semibold leading-tight">Monedas</span>
            <span className="text-neutral-400">$</span>
            <input
              inputMode="numeric"
              value={otros}
              onChange={(e) => setOtros(e.target.value.replace(/[^\d]/g, ""))}
              className="w-24 border border-neutral-300 rounded-lg px-2 py-1 text-right"
              aria-label="Monedas, el total en pesos"
            />
            <span className="text-neutral-400 text-[11px]">en total</span>
            <span className="ml-auto text-neutral-500">{pesos(numero(otros))}</span>
          </label>
        </div>
        {algoContado && (
          <div
            className={`flex justify-between items-center rounded-lg px-3 py-2 mt-3 text-sm font-bold ${
              diferencia === 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
            }`}
          >
            <span>Contaste {pesos(contado)}</span>
            <span>{diferencia === 0 ? "Cuadra ✓" : diferencia > 0 ? `Sobran ${pesos(diferencia)}` : `Faltan ${pesos(-diferencia)}`}</span>
          </div>
        )}
        {algoContado && diferencia !== 0 && (
          <textarea
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            rows={2}
            placeholder="¿Qué pasó? Por ejemplo: di mal un vuelto"
            className="w-full border border-red-300 rounded-lg px-3 py-2 text-sm mt-2"
          />
        )}
      </section>

      {algoContado && (
        <section className="border border-neutral-200 rounded-xl p-4 bg-white">
          <p className="text-sm font-bold text-neutral-900 mb-2">Separá la plata en dos sobres</p>
          <div className="space-y-1 text-[13px] tabular-nums">
            <div className={fila}>
              <span>Sobre de cambio, para el que sigue (billetes chicos)</span>
              <b>{pesos(cambio)}</b>
            </div>
            <div className={`${fila} text-[14px]`}>
              <b>Sobre de recaudación de tu turno</b>
              <b>{pesos(recaudacion)}</b>
            </div>
          </div>
          <p className="text-xs text-neutral-400 mt-1.5">En el sobre de recaudación escribí tu nombre, la fecha y el monto, y cerralo.</p>
        </section>
      )}

      <section className="border border-neutral-200 rounded-xl p-4 bg-white">
        <p className="text-sm font-bold text-neutral-900 mb-1">Foto de la plata contada y los dos sobres{exigirFotoYFirma ? "" : " (opcional)"}</p>
        <div className="flex items-center gap-3">
          {foto && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={foto} alt="Foto del arqueo" className="w-24 h-16 object-cover rounded-lg border border-neutral-200" />
          )}
          <label className="inline-flex items-center rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-700 cursor-pointer hover:bg-neutral-50">
            {procesandoFoto ? "Procesando..." : foto ? "Sacar otra" : "📷 Sacar la foto"}
            <input type="file" accept="image/*" capture="environment" onChange={elegirFoto} className="hidden" />
          </label>
        </div>
      </section>

      <section className="border border-neutral-200 rounded-xl p-4 bg-white">
        <p className="text-sm font-bold text-neutral-900 mb-2">Firmo este arqueo{exigirFotoYFirma ? "" : " (opcional)"}</p>
        <PadFirma onCambio={setFirma} />
      </section>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="button"
        onClick={cerrar}
        disabled={Boolean(falta) || cerrando}
        className="w-full rounded-xl bg-accent hover:bg-accent-dark disabled:opacity-40 text-white font-bold py-3 text-sm"
      >
        {cerrando ? "Cerrando..." : falta ?? textoBoton}
      </button>
      {onCancelar && (
        <button type="button" onClick={onCancelar} className="block mx-auto text-xs font-semibold text-neutral-400 hover:text-neutral-600">
          Volver
        </button>
      )}
    </div>
  );
}
