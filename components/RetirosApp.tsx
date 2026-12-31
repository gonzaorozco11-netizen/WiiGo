"use client";

// Retiros sin cobrar en la tablet (31/12): lista → apartar → entregar con firma, o volver
// a la góndola si no vino. Debajo, solo para Gonzalo, habilitar lo de WiiGo y el registro.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import PadFirma from "@/components/PadFirma";
import HabilitarRetiro from "@/components/HabilitarRetiro";
import EstadoDeRetiro from "@/components/EstadoDeRetiro";
import { apartarRetiro, cancelarRetiroPropio, devolverRetiro, entregarRetiro, firmaDeRetiro, habilitarRetiroPropio } from "@/app/(app)/retiros/actions";
import { fechaCorta, textoItems, unidades, type ItemRetiro, type Retiro } from "@/lib/retiros";
import type { ProductoMarca } from "@/lib/ofertasMuestras";

type Duenio = { registro: Retiro[]; propias: { idMarca: string; nombre: string; productos: ProductoMarca[] }[]; costoMes: number };

const BOTON = "min-h-14 w-full rounded-2xl bg-neutral-900 px-4 text-lg font-bold text-white disabled:bg-neutral-300 disabled:text-neutral-600";
const SECUNDARIO = "min-h-12 w-full rounded-2xl border border-neutral-400 bg-white px-4 font-bold";
const prod = (n: number) => `${n} ${n === 1 ? "producto" : "productos"}`;
const diaDe = (iso: string) => fechaCorta(new Date(new Date(iso).getTime() - 3 * 3600000).toISOString());

export default function RetirosApp({ pendientes, duenio }: { pendientes: Retiro[]; duenio: Duenio | null }) {
  const router = useRouter();
  const [id, setId] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ titulo: string; texto: string } | null>(null);
  const r = pendientes.find((x) => x.id === id) ?? null;
  const ir = (x: string | null) => {
    setId(x);
    setHecho(null);
    window.scrollTo({ top: 0 });
  };

  if (hecho)
    return (
      <div className="mx-auto max-w-2xl pt-8 text-center" role="status">
        <span aria-hidden className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#1c6b3c] text-3xl text-white">
          ✓
        </span>
        <h1 className="mt-3 text-2xl font-extrabold">{hecho.titulo}</h1>
        <p className="mx-auto mb-5 mt-1 max-w-md text-neutral-700">{hecho.texto}</p>
        <button type="button" onClick={() => ir(null)} className={BOTON}>
          Volver a la lista
        </button>
      </div>
    );

  if (r)
    return (
      // La clave incluye el estado: si la marca lo cancela mientras tanto, la pantalla arranca de nuevo.
      <Detalle
        key={`${r.id}-${r.estado}-${r.cancelado}`}
        r={r}
        volver={() => ir(null)}
        refrescar={() => router.refresh()}
        terminar={(titulo, texto) => {
          setHecho({ titulo, texto });
          window.scrollTo({ top: 0 });
          router.refresh();
        }}
      />
    );

  return (
    <div className="mx-auto max-w-2xl pb-10">
      <h1 className="text-2xl font-extrabold">Retiros sin cobrar</h1>
      <p className="text-neutral-600">Personas que vienen a llevarse productos sin pagar.</p>
      <div className="mt-4 flex flex-col gap-3">
        {pendientes.map((x) => (
          <Tarjeta key={x.id} r={x} abrir={() => ir(x.id)} />
        ))}
        {!pendientes.length && <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-neutral-700">No hay ningún retiro habilitado.</p>}
      </div>
      <details className="mt-4 rounded-2xl border border-neutral-200 bg-white p-4">
        <summary className="cursor-pointer font-semibold">Vino alguien y no figura acá</summary>
        <p className="mt-2">
          <b>No le entregues nada todavía.</b> Pedile que le escriba a la marca: apenas la habilite, aparece en esta lista. Si es algo de WiiGo Dietética, lo habilita Gonzalo.
        </p>
      </details>
      {duenio && <ParaGonzalo {...duenio} />}
    </div>
  );
}

function Tarjeta({ r, abrir }: { r: Retiro; abrir: () => void }) {
  const volver = r.estado === "APARTADO" && (r.vencido || r.cancelado);
  const n = prod(unidades(r.items));
  const [titulo, detalle, accion] = volver
    ? [`Volvé a la góndola lo de ${r.nombre}`, r.cancelado ? `${r.marca} lo canceló` : `Podía venir hasta el ${fechaCorta(r.hasta)} y no vino`, "Volver"]
    : r.estado === "HABILITADO"
      ? [`Apartá ${n} para ${r.nombre}`, `Lo habilitó ${r.marca}. No paga nada. Viene hasta el ${fechaCorta(r.hasta)}`, "Apartar"]
      : [`${r.nombre} viene a retirar ${n}`, `Ya está apartado. No paga nada. Viene hasta el ${fechaCorta(r.hasta)}`, "Vino, entregar"];
  return (
    <button type="button" onClick={abrir} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-neutral-900 p-5 text-left text-white">
      <span className="min-w-0 flex-[1_1_16rem]">
        <b className="block text-xl leading-snug">{titulo}</b>
        <span className="text-neutral-300">{detalle}</span>
      </span>
      <span className="rounded-xl bg-[#b6bca2] px-5 py-3 font-bold text-neutral-900">{accion}</span>
    </button>
  );
}

function Detalle({ r, volver, refrescar, terminar }: { r: Retiro; volver: () => void; refrescar: () => void; terminar: (titulo: string, texto: string) => void }) {
  const [listos, setListos] = useState<Record<string, boolean>>({});
  const [menos, setMenos] = useState<Record<string, number>>({});
  const [firma, setFirma] = useState<string | null>(null);
  const [seguro, setSeguro] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  const nombrePila = r.nombre.split(" ")[0];
  const cuantos = (i: ItemRetiro) => i.apartado ?? menos[i.idVariante] ?? i.cantidad;
  const total = r.items.reduce((a, i) => a + cuantos(i), 0);
  const faltan = r.items.filter((i) => cuantos(i) > 0 && !listos[i.idVariante]).length;
  const hayQueVolver = r.estado === "APARTADO" && (r.vencido || r.cancelado);

  const hacer = (f: () => Promise<{ error: string | null }>, ok: () => void) =>
    start(async () => {
      setError(null);
      try {
        const x = await f();
        if (x.error) {
          setError(x.error);
          refrescar();
        } else ok();
      } catch {
        setError("No hubo conexión. Volvé a la lista y fijate cómo quedó antes de repetirlo.");
      }
    });
  const devolver = () =>
    hacer(
      () => devolverRetiro(r.id),
      () => terminar("Volvieron a la góndola", `${textoItems(r.items)}. Ya se sumaron al stock.`)
    );

  return (
    <div className="mx-auto max-w-2xl pb-10">
      <button type="button" onClick={volver} className="min-h-11 pr-4 font-semibold text-[#4c6b3c]">
        ← Volver a la lista
      </button>
      <h1 className="text-2xl font-extrabold">
        {hayQueVolver ? `Volvé a la góndola lo de ${r.nombre}` : r.estado === "HABILITADO" ? `Apartá esto para ${r.nombre}` : `${r.nombre} retira ${prod(total)}`}
      </h1>
      <p className="text-neutral-700">
        {hayQueVolver
          ? r.cancelado
            ? `${r.marca} canceló el retiro.`
            : `Podía venir hasta el ${fechaCorta(r.hasta)}. Si viene ahora, que la marca lo habilite de nuevo.`
          : r.estado === "HABILITADO"
            ? `Sacalo de la góndola y guardalo aparte, con el nombre. Al confirmar se descuenta del stock. Viene hasta el ${fechaCorta(r.hasta)}.`
            : `No paga nada. ${r.instagram ? `Pedile que te muestre su Instagram: tiene que ser ${r.instagram}.` : "Pedile el nombre completo."}`}
      </p>

      <ul className="mt-4 flex flex-col gap-3">
        {r.items
          .filter((i) => r.estado === "HABILITADO" || cuantos(i) > 0)
          .map((i) => {
            const n = cuantos(i);
            const listo = !!listos[i.idVariante];
            return (
              <li key={i.idVariante} className={`rounded-2xl border-2 bg-white ${listo && n ? "border-[#1c6b3c]" : "border-neutral-200"}`}>
                <button
                  type="button"
                  disabled={r.estado !== "HABILITADO" || !n}
                  aria-pressed={r.estado === "HABILITADO" ? listo : undefined}
                  onClick={() => setListos((x) => ({ ...x, [i.idVariante]: !listo }))}
                  className="flex w-full items-center gap-4 p-3 text-left"
                >
                  {i.foto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={i.foto} alt="" width={80} height={80} className="h-20 w-20 flex-none rounded-xl object-contain" />
                  ) : (
                    <span aria-hidden className="h-20 w-20 flex-none rounded-xl bg-neutral-100" />
                  )}
                  <span className="min-w-0 flex-1">
                    <b className="block text-lg leading-snug">{i.nombre}</b>
                    {r.estado === "HABILITADO" && (
                      <span className={listo && n ? "font-bold text-[#1c6b3c]" : "text-neutral-600"}>{!n ? "No hay" : listo ? "✓ Apartado" : "Tocá cuando lo tengas"}</span>
                    )}
                  </span>
                  <b className="flex-none pr-2 text-3xl tabular-nums">{n}</b>
                </button>
                {r.estado === "HABILITADO" && (
                  <div className="flex items-center justify-end gap-4 border-t border-neutral-100 px-4">
                    {n < i.cantidad && (
                      <button type="button" onClick={() => setMenos((x) => ({ ...x, [i.idVariante]: i.cantidad }))} className="min-h-11 text-sm font-semibold underline">
                        Volver a {i.cantidad}
                      </button>
                    )}
                    {n > 0 && (
                      <button type="button" onClick={() => setMenos((x) => ({ ...x, [i.idVariante]: n - 1 }))} className="min-h-11 text-sm font-semibold underline">
                        No alcanza, hay menos
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
      </ul>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 font-semibold text-red-800">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-3">
        {hayQueVolver ? (
          <button type="button" disabled={pend} onClick={devolver} className={BOTON}>
            {pend ? "Guardando…" : "Ya los volví a la góndola"}
          </button>
        ) : r.estado === "HABILITADO" ? (
          <button
            type="button"
            disabled={pend || !total || faltan > 0}
            onClick={() =>
              hacer(
                () => apartarRetiro(r.id, Object.fromEntries(r.items.map((i) => [i.idVariante, cuantos(i)]))),
                () => terminar("Quedó apartado", `Guardalo con el nombre de ${r.nombre}. Ya se descontó del stock. Cuando venga, tocá su nombre en la lista y que firme.`)
              )
            }
            className={BOTON}
          >
            {pend ? "Guardando…" : !total ? "No hay nada para apartar" : faltan ? `Falta marcar ${prod(faltan)}` : "Ya los aparté"}
          </button>
        ) : (
          <>
            <div>
              <p className="mb-1 font-semibold">Firma de {nombrePila}</p>
              <PadFirma onCambio={setFirma} />
            </div>
            <button
              type="button"
              disabled={pend || !firma}
              onClick={() =>
                hacer(
                  () => entregarRetiro(r.id, firma),
                  () => terminar(`Listo, entregale todo a ${nombrePila}`, `${textoItems(r.items)}. No pasa por la caja. ${r.marca} ya puede verlo.`)
                )
              }
              className={BOTON}
            >
              {pend ? "Guardando…" : firma ? "Ya le entregué todo" : "Falta la firma"}
            </button>
            {seguro ? (
              <div className="rounded-2xl border border-neutral-300 bg-white p-4">
                <p className="font-semibold">¿Lo volvés a la góndola? Se suma al stock y {nombrePila} ya no lo puede retirar.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => setSeguro(false)} className={SECUNDARIO}>
                    No, dejarlo apartado
                  </button>
                  <button type="button" disabled={pend} onClick={devolver} className={SECUNDARIO}>
                    Sí, volverlo
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setSeguro(true)} className={SECUNDARIO}>
                No lo vino a buscar, volverlo a la góndola
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ParaGonzalo({ registro, propias, costoMes }: Duenio) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [idMarca, setIdMarca] = useState(propias[0]?.idMarca ?? "");
  const [firmas, setFirmas] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();
  const marca = propias.find((m) => m.idMarca === idMarca);
  const propia = new Set(propias.map((m) => m.idMarca));

  return (
    <>
      <section className="mt-8">
        <h2 className="text-xl font-extrabold">Regalar algo de WiiGo</h2>
        <p className="text-neutral-600">
          Lo de las marcas lo habilita cada marca. Esto lo paga WiiGo: este mes van <b>${Math.round(costoMes).toLocaleString("es-AR")}</b> al costo.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          {abierto && marca ? (
            <>
              {propias.length > 1 && (
                <label className="font-semibold">
                  Marca
                  <select value={idMarca} onChange={(e) => setIdMarca(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-neutral-400 bg-white px-3 font-normal">
                    {propias.map((m) => (
                      <option key={m.idMarca} value={m.idMarca}>
                        {m.nombre}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <HabilitarRetiro
                key={idMarca}
                productos={marca.productos}
                nota="Lo paga WiiGo. Se descuenta cuando los chicos lo apartan; si la persona no viene, vuelve a la góndola y se suma de nuevo."
                habilitar={(p) => habilitarRetiroPropio(idMarca, p)}
                onCerrar={() => setAbierto(false)}
                onListo={() => {
                  setAbierto(false);
                  router.refresh();
                }}
              />
            </>
          ) : (
            <button type="button" onClick={() => setAbierto(true)} disabled={!marca} className={SECUNDARIO}>
              Habilitar a una persona
            </button>
          )}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-extrabold">Quién se llevó qué</h2>
        {error && (
          <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 font-semibold text-red-800">
            {error}
          </p>
        )}
        <ul className="mt-3 divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white px-4">
          {registro.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0">
                  <b className="block">{r.nombre}</b>
                  <span className="text-sm text-neutral-600">
                    {r.instagram ? `${r.instagram} · ` : ""}
                    {r.marca}, {diaDe(r.habilitadoEn)}
                  </span>
                </span>
                <EstadoDeRetiro r={r} />
              </div>
              <p className="mt-1 text-sm">{textoItems(r.items)}</p>
              {r.error && <p className="mt-1 text-sm font-semibold text-red-800">Para corregir: {r.error}</p>}
              {r.cerradoEn && (
                <p className="text-sm text-neutral-600">
                  {r.estado === "ENTREGADO" ? "Entregó" : "Lo volvió"} {r.cerradoPor ?? "el local"} el {diaDe(r.cerradoEn)}
                  {r.costo ? ` · costó $${Math.round(r.costo).toLocaleString("es-AR")}` : ""}
                </p>
              )}
              {r.estado === "ENTREGADO" &&
                (firmas[r.id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={firmas[r.id]!} alt={`Firma de ${r.nombre}`} className="mt-2 h-16 rounded border border-neutral-200" />
                ) : (
                  <button
                    type="button"
                    disabled={pend}
                    onClick={() =>
                      start(async () => {
                        const f = await firmaDeRetiro(r.id).catch(() => ({ firma: null }));
                        setFirmas((x) => ({ ...x, [r.id]: f.firma }));
                      })
                    }
                    className="min-h-10 text-sm font-semibold underline"
                  >
                    Ver la firma
                  </button>
                ))}
              {propia.has(r.idMarca) && !r.cancelado && !r.vencido && (r.estado === "HABILITADO" || r.estado === "APARTADO") && (
                <button
                  type="button"
                  disabled={pend}
                  onClick={() =>
                    start(async () => {
                      const x = await cancelarRetiroPropio(r.idMarca, r.id).catch(() => ({ error: "No hubo conexión. Probá de nuevo." }));
                      setError(x.error);
                      router.refresh();
                    })
                  }
                  className="min-h-10 text-sm font-semibold underline"
                >
                  Cancelar retiro
                </button>
              )}
            </li>
          ))}
          {!registro.length && <li className="py-4 text-neutral-600">Todavía no hubo ninguno.</li>}
        </ul>
      </section>
    </>
  );
}
