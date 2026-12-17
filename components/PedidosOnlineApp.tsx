"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  aceptarPedidoOnline,
  cancelarPedidoOnline,
  confirmarTransferencia,
  entregarPedidoOnline,
  marcarFaltaOnline,
  marcarItemOnline,
  marcarListoOnline,
  verificarPalabraOnline,
  autorizarSinPalabra,
  entregarSinCajaDueno,
  historialPedidosOnline,
  guardarWhatsAppPedido,
  type FilaHistorial,
  type Historial,
  type ItemEquipo,
  type PedidoOnlineEquipo,
} from "@/app/(app)/pedidos-online/actions";
import { dispararAvisosDeVenta } from "@/lib/dispararAvisos";
import { linkWhatsApp } from "@/lib/pedidosProfesional";

// La pantalla del equipo para la tienda online (maqueta aprobada por Gonzalo
// el 2026-11-16, versión 6): «más simple, con no tanta letra»; las columnas
// son los pasos —1 Nuevos ámbar (llegó, atender), 2 Armando azul (lo están
// juntando), 3 Listos verde—. Las tarjetas son chiquitas: se tocan y se abre
// una ventana con todo lo de adentro.
// 28/11 (maqueta aprobada, «más profesional» con «los colores un poquito más
// marcados»): tarjetas blancas, cada columna con su línea y encabezado de
// color suave; el historial de todos los pedidos con buscador, y «Avisar por
// WhatsApp» en los listos que no vinieron a buscar.

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
const corto = (nombre: string) => {
  const p = nombre.trim().split(/\s+/);
  return p[0] + (p[1] ? ` ${p[1].charAt(0)}.` : "");
};
const hayDe = (i: ItemEquipo) => (i.hay == null ? i.cantidad : i.hay);

// Los colores de cada etapa. Con estilo en línea porque se arman por paso.
// fuerte: la línea, el número y el botón; suave: el encabezado; texto: las notas.
const ETAPA = {
  1: { titulo: "Nuevos", fuerte: "#d97706", suave: "#fef3c7", borde: "#fde68a", texto: "#92400e" },
  2: { titulo: "Armando", fuerte: "#2563eb", suave: "#dbeafe", borde: "#bfdbfe", texto: "#1e40af" },
  3: { titulo: "Listos para entregar", fuerte: "#16a34a", suave: "#dcfce7", borde: "#bbf7d0", texto: "#166534" },
} as const;

// «Avisar por WhatsApp» (28/11): a partir de estas horas sin retirar la tarjeta lo marca.
const HORAS_SIN_RETIRAR = 2;
const DIRECCION = "Arístides Villanueva 256";
const haceCuanto = (desde: string, ahora: number) => {
  const min = Math.max(0, Math.round((ahora - new Date(desde).getTime()) / 60000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "hace 1 día" : `hace ${d} días`;
};
/** El mensaje que se abre en WhatsApp (se puede cambiar antes de mandarlo). */
function mensajeListo(p: PedidoOnlineEquipo) {
  const nombre = p.nombre.trim().split(/\s+/)[0] ?? "";
  const nombreLindo = nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : "";
  const pago =
    p.pago === "AL_RETIRAR" ? `\n\nLo pagás al retirar: ${pesos(p.totalEfectivo)} en efectivo o ${pesos(p.totalLista)} con tarjeta o QR.` : "";
  return (
    `¡Hola${nombreLindo ? ` ${nombreLindo}` : ""}! 👋 Te escribimos de WiiGo. Tu pedido #${p.numero} ya está listo para retirar en ${DIRECCION}.` +
    pago +
    `\n\nTe esperamos de lunes a sábado de 9 a 13 y de 17 a 21. Al retirar decinos tu DNI y tu palabra secreta.\n\n¡Gracias! 🌿`
  );
}
const IconoWhatsApp = ({ apagado = false }: { apagado?: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill={apagado ? "#a8a29e" : "#16a34a"}>
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-3.3-.8-2.7-1.1-4.4-3.9-4.6-4.1-.1-.2-1.1-1.4-1.1-2.7s.7-1.9.9-2.2c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.1.3.7 1.1 1.4 1.8.9.8 1.7 1.1 2 1.2.2.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.4.2.5.3.1.2.1.7-.1 1.3Z" />
  </svg>
);
function BotonWhatsApp({ p, texto = "Avisar" }: { p: PedidoOnlineEquipo; texto?: string }) {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);
  const [numero, setNumero] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardado, setGuardado] = useState<string | null>(null);
  const telefono = p.telefono ?? guardado;
  // Sin WhatsApp (28/11): se puede cargar a mano y queda en la ficha del cliente.
  if (!telefono) {
    if (!cargando)
      return (
        <button
          type="button"
          onClick={() => setCargando(true)}
          title="No dejó su WhatsApp en la tienda: cargalo y queda guardado"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-stone-300 px-2.5 py-1.5 text-[13px] font-semibold text-stone-500 hover:border-stone-500 hover:text-stone-800"
        >
          <IconoWhatsApp apagado />
          Cargar WhatsApp
        </button>
      );
    return (
      <form
        className="inline-flex shrink-0 flex-wrap items-center gap-1.5"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const r = await guardarWhatsAppPedido(p.idPedido, numero);
          if (r.error) return setError(r.error);
          setGuardado(r.telefono ?? null);
          setCargando(false);
          router.refresh();
        }}
      >
        <input
          autoFocus
          value={numero}
          onChange={(e) => setNumero(e.target.value)}
          inputMode="tel"
          placeholder="261 555-1234"
          aria-label="WhatsApp del cliente"
          className="h-8 w-32 rounded-lg border border-stone-300 px-2 text-[13px]"
        />
        <button className="h-8 rounded-lg bg-stone-900 px-2.5 text-[12.5px] font-semibold text-white">Guardar</button>
        <button type="button" onClick={() => setCargando(false)} className="h-8 px-1 text-[12.5px] text-stone-500">
          Cancelar
        </button>
        {error && <span className="w-full text-[12px] text-red-700">{error}</span>}
      </form>
    );
  }
  return (
    <a
      href={linkWhatsApp(telefono, mensajeListo(p))}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-stone-800 hover:border-stone-500"
    >
      <IconoWhatsApp />
      {texto}
    </a>
  );
}
const pasoDe = (p: PedidoOnlineEquipo): 1 | 2 | 3 => (p.estado === "NUEVO" ? 1 : p.estado === "ARMANDO" ? 2 : 3);

const MOTIVOS = ["Sin stock", "El cliente lo pidió", "No llegó la transferencia", "Otro motivo"];

/** La nota de la tarjeta mientras se arma: cuánto llevan juntado. */
function notaDe(p: PedidoOnlineEquipo) {
  if (p.estado !== "ARMANDO" || !p.items.length) return null;
  const juntados = p.items.filter((i) => i.armado || i.hay != null).length;
  return `${juntados} de ${p.items.length} juntados`;
}

function PagoPill({ p }: { p: PedidoOnlineEquipo }) {
  const clase = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap";
  if (p.devolver > 0 && !p.devuelto) return <span className={`${clase} bg-amber-50 text-amber-800 border border-amber-200`}>Devolver {pesos(p.devolver)}</span>;
  if (p.pago === "TRANSFERENCIA" || p.pago === "TARJETA")
    return p.pagoOk ? (
      <span className={`${clase} bg-emerald-50 text-emerald-700`}>✓ Pagado{p.pago === "TARJETA" ? " con tarjeta" : ""}</span>
    ) : (
      <span className={`${clase} bg-amber-50 text-amber-800 border border-amber-200`}>{p.pago === "TARJETA" ? "Falta el pago con tarjeta" : "Falta la transferencia"}</span>
    );
  return <span className={`${clase} bg-neutral-100 text-neutral-700`}>Paga al retirar</span>;
}

type Modal = {
  tipo: "ver" | "entregar" | "cancelar";
  id: string;
  falta?: string | null;
  motivo?: string | null;
  devolvi?: boolean;
  /** Al entregar: la palabra secreta que dice el cliente y si el servidor dijo que es correcta. */
  palabra?: string;
  verificada?: boolean | null;
  intentos?: number;
} | null;

export default function PedidosOnlineApp({
  disponible,
  activos,
  historial,
  puedeCobrar,
  esDueno = false,
}: {
  disponible: boolean;
  activos: PedidoOnlineEquipo[];
  historial: Historial;
  puedeCobrar: boolean;
  /** El Dueño puede entregar sin la palabra secreta (21/11). */
  esDueno?: boolean;
}) {
  const router = useRouter();
  const [pedidos, setPedidos] = useState(activos);
  const [modal, setModal] = useState<Modal>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [recien, setRecien] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  // Para «Listo hace 2 h»: se actualiza cada minuto.
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Lo que viene del servidor manda (después de cada acción se recarga).
  const [delServidor, setDelServidor] = useState(activos);
  if (delServidor !== activos) {
    setDelServidor(activos);
    setPedidos(activos);
  }
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 2600);
    return () => clearTimeout(t);
  }, [aviso]);

  const abierto = modal ? pedidos.find((p) => p.idPedido === modal.id) ?? null : null;
  const nuevos = pedidos.filter((p) => p.estado === "NUEVO");
  const porPaso = useMemo(() => ({ 1: pedidos.filter((p) => pasoDe(p) === 1), 2: pedidos.filter((p) => pasoDe(p) === 2), 3: pedidos.filter((p) => pasoDe(p) === 3) }), [pedidos]);

  async function hacer(accion: () => Promise<{ error: string | null }>, ok: string, despues?: () => void) {
    setOcupado(true);
    try {
      const r = await accion();
      if (r.error) setAviso(r.error);
      else {
        setAviso(ok);
        despues?.();
      }
    } finally {
      setOcupado(false);
      router.refresh();
    }
  }

  // Cambios en un producto: se ven al toque y se guardan atrás.
  function cambiarItem(idPedido: string, idItem: string, cambio: Partial<ItemEquipo>) {
    setPedidos((lista) => lista.map((p) => (p.idPedido !== idPedido ? p : { ...p, items: p.items.map((i) => (i.idItem === idItem ? { ...i, ...cambio } : i)) })));
  }
  function tildar(p: PedidoOnlineEquipo, i: ItemEquipo) {
    const armado = !i.armado;
    cambiarItem(p.idPedido, i.idItem, { armado, hay: armado ? null : i.hay });
    setModal((m) => (m ? { ...m, falta: null } : m));
    marcarItemOnline(i.idItem, armado).then((r) => r.error && setAviso(r.error));
  }
  function faltan(p: PedidoOnlineEquipo, i: ItemEquipo, hay: number | null) {
    cambiarItem(p.idPedido, i.idItem, { hay, armado: false });
    setModal((m) => (m ? { ...m, falta: null } : m));
    marcarFaltaOnline(i.idItem, hay).then((r) => (r.error ? setAviso(r.error) : hay != null && setAviso("Anotado: el total bajó. Ese producto sale en el próximo conteo para contarlo.")));
  }

  // Viene a retirar: primero el DNI, después (en la ventana) la palabra secreta.
  function buscarDni(e: React.FormEvent) {
    e.preventDefault();
    const v = codigo.replace(/\D/g, "");
    if (v.length < 6) return setAviso("Escribí el DNI, sin puntos.");
    const suyos = pedidos.filter((x) => x.dni.replace(/\D/g, "") === v);
    const listo = suyos.find((x) => x.estado === "LISTO");
    if (!listo) return setAviso(suyos.length ? `El pedido #${suyos[0].numero} todavía no está listo.` : "No hay ningún pedido abierto con ese DNI.");
    setCodigo("");
    setModal({ tipo: "entregar", id: listo.idPedido });
  }

  if (!disponible) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-neutral-700 font-medium mb-1">Los pedidos online todavía no están habilitados</p>
        <p className="text-sm text-neutral-500">Falta correr sql/tienda-pedidos.sql en Supabase.</p>
      </div>
    );
  }

  const totalItems = (p: PedidoOnlineEquipo) => p.items.reduce((t, i) => t + hayDe(i), 0);

  return (
    <div className="max-w-6xl">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[26px] font-bold tracking-tight text-stone-900">Pedidos online</h1>
        <form onSubmit={buscarDni} className="flex items-center gap-2">
          <label htmlFor="codigo-retiro" className="sr-only">
            DNI de quien retira
          </label>
          <input
            id="codigo-retiro"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder="DNI de quien retira"
            inputMode="numeric"
            maxLength={11}
            autoComplete="off"
            className="h-10 w-52 rounded-lg border border-stone-300 bg-white px-3 text-[15px] font-semibold tracking-wide"
          />
          <button className="h-10 rounded-lg bg-stone-900 px-4 text-sm font-semibold text-white">Buscar</button>
        </form>
      </div>

      {nuevos.length > 0 && (
        <div role="alert" className="mb-3 flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-amber-600" />
          <b className="text-[15px] text-stone-900">
            {nuevos.length === 1 ? `1 pedido nuevo para aceptar: #${nuevos[0].numero}` : `${nuevos.length} pedidos nuevos para aceptar`}
          </b>
          <button type="button" onClick={() => setModal({ tipo: "ver", id: nuevos[0].idPedido })} className="ml-auto rounded-lg bg-stone-900 px-3.5 py-1.5 text-sm font-semibold text-white">
            Atender
          </button>
        </div>
      )}

      {/* Las columnas son los pasos: todo pedido nuevo entra en el 1 y con su botón pasa al 2 y al 3. */}
      <div className="grid items-start gap-3 lg:grid-cols-3">
        {([1, 2, 3] as const).map((paso) => {
          const e = ETAPA[paso];
          const lista = porPaso[paso];
          return (
            <section key={paso} className="overflow-hidden rounded-xl border border-stone-200 bg-white" style={{ borderTop: `4px solid ${e.fuerte}` }}>
              <h2
                className="flex items-center gap-2 border-b px-4 py-3 text-[13px] font-bold uppercase tracking-wider"
                style={{ background: e.suave, color: e.texto, borderColor: e.borde }}
              >
                <span className="grid h-6 w-6 place-items-center rounded-full text-[12px] text-white" style={{ background: e.fuerte }}>
                  {paso}
                </span>
                {e.titulo}
                <span className="ml-auto rounded-md px-2 py-0.5 tabular-nums text-white" style={{ background: e.fuerte }}>
                  {lista.length}
                </span>
              </h2>
              <div className="grid gap-2 p-2.5">
                {lista.length === 0 && <p className="py-5 text-center text-sm text-stone-400">Sin pedidos</p>}
                {lista.map((p) => {
                  const nota = notaDe(p);
                  const esperando = p.estado === "LISTO" && p.listoAt ? (ahora - new Date(p.listoAt).getTime()) / 3600_000 : null;
                  const sinRetirar = esperando != null && esperando >= HORAS_SIN_RETIRAR;
                  return (
                    <div
                      key={p.idPedido}
                      className={`rounded-lg border bg-white hover:border-stone-400 ${p.idPedido === recien ? "animate-pulse motion-reduce:animate-none" : ""}`}
                      style={{ borderColor: p.estado === "NUEVO" ? "#fbbf24" : undefined, boxShadow: p.estado === "NUEVO" ? "0 0 0 2px #fef3c7" : undefined }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setRecien(null);
                          setModal({ tipo: "ver", id: p.idPedido });
                        }}
                        className="grid w-full gap-1 px-3 py-2.5 text-left"
                      >
                        <span className="flex items-baseline gap-1.5 text-[15px]">
                          <b>#{p.numero}</b>
                          <span className="text-stone-700">{corto(p.nombre)}</span>
                          <b className="ml-auto tabular-nums">{pesos(p.totalLista)}</b>
                        </span>
                        <span className="flex items-center gap-2">
                          <PagoPill p={p} />
                          <span className="ml-auto text-[12.5px] text-stone-500">
                            {totalItems(p)} {totalItems(p) === 1 ? "producto" : "productos"} · {hora(p.creado)}
                          </span>
                        </span>
                        {nota && (
                          <span className="text-[12.5px] font-semibold" style={{ color: e.texto }}>
                            {nota}
                          </span>
                        )}
                      </button>
                      {esperando != null && p.listoAt && (
                        <div className="mx-3 flex items-center gap-2 border-t border-stone-100 py-2">
                          <span suppressHydrationWarning className={`text-[12.5px] font-semibold ${sinRetirar ? "text-amber-700" : "text-stone-500"}`}>
                            Listo {haceCuanto(p.listoAt, ahora)}
                            {sinRetirar ? " · sin retirar" : ""}
                          </span>
                          {sinRetirar && (
                            <span className="ml-auto">
                              <BotonWhatsApp p={p} />
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <HistorialPedidos inicial={historial} />

      {abierto && modal?.tipo === "ver" && (
        <Ventana
          p={abierto}
          falta={modal.falta ?? null}
          ocupado={ocupado}
          onCerrar={() => setModal(null)}
          onTildar={(i) => tildar(abierto, i)}
          onFalta={(i) => (i.cantidad === 1 ? faltan(abierto, i, 0) : setModal({ ...modal, falta: modal.falta === i.idItem ? null : i.idItem }))}
          onHay={(i, n) => faltan(abierto, i, n)}
          onDeshacer={(i) => faltan(abierto, i, null)}
          onTransferencia={() => hacer(() => confirmarTransferencia(abierto.idPedido), "Transferencia confirmada. Ya lo podés aceptar.")}
          onAceptar={() =>
            hacer(() => aceptarPedidoOnline(abierto.idPedido), "Pasó al paso 2: tildá los productos a medida que los juntás", () => setRecien(abierto.idPedido))
          }
          onListo={() =>
            hacer(() => marcarListoOnline(abierto.idPedido), "Pasó al paso 3: al cliente le llega el mail con su código", () => {
              setRecien(abierto.idPedido);
              setModal(null);
            })
          }
          onEntregar={() => setModal({ tipo: "entregar", id: abierto.idPedido })}
          onCancelar={(motivo) => setModal({ tipo: "cancelar", id: abierto.idPedido, motivo: motivo ?? null })}
        />
      )}

      {abierto && modal?.tipo === "entregar" && (
        <Fondo onCerrar={() => setModal(null)}>
          <h3 className="text-[21px] font-bold">Entregar #{abierto.numero}</h3>
          {/* Como Mercado Libre (Gonzalo, 16/11): DNI y palabra secreta. La tablet no la
              conoce: la escribe el operativo y el servidor dice si es correcta. */}
          {modal.verificada ? (
            <div className="grid gap-0.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
              <b className="text-[22px] text-emerald-700">✓ Palabra correcta</b>
              <span className="text-neutral-600">{abierto.nombre} · DNI {abierto.dni}</span>
            </div>
          ) : (
            <form
              className="grid gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!modal.palabra?.trim()) return;
                setOcupado(true);
                try {
                  const r = await verificarPalabraOnline(abierto.idPedido, modal.palabra);
                  if (r.error) setAviso(r.error);
                  else setModal({ ...modal, verificada: r.ok, intentos: (modal.intentos ?? 0) + 1 });
                } finally {
                  setOcupado(false);
                }
              }}
            >
              <label htmlFor="palabra-retiro" className="text-center text-xs font-extrabold uppercase tracking-widest text-amber-800">
                Pedile la palabra secreta
              </label>
              <span className="text-center text-sm text-neutral-600">{abierto.nombre} · DNI {abierto.dni}</span>
              <div className="flex gap-2">
                <input
                  id="palabra-retiro"
                  autoFocus
                  value={modal.palabra ?? ""}
                  onChange={(e) => setModal({ ...modal, palabra: e.target.value, verificada: null })}
                  autoComplete="off"
                  autoCapitalize="characters"
                  className="h-12 min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-center text-[20px] font-bold uppercase tracking-wider"
                />
                <button disabled={ocupado || !modal.palabra?.trim()} className="rounded-xl bg-neutral-900 px-4 font-extrabold text-white disabled:opacity-45">
                  Verificar
                </button>
              </div>
              {modal.verificada === false && (
                <p role="alert" className="text-center font-bold text-red-700">
                  ✗ No es esa palabra. {(modal.intentos ?? 0) >= 3 ? "Si no la sabe, que la busque en su mail o en «Mis pedidos» de la tienda." : "Pedile que la repita."}
                </p>
              )}
              {esDueno && (
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={async () => {
                    setOcupado(true);
                    try {
                      const r = await autorizarSinPalabra(abierto.idPedido);
                      if (r.error) setAviso(r.error);
                      else setModal({ ...modal, verificada: r.ok });
                    } finally {
                      setOcupado(false);
                    }
                  }}
                  className="text-sm font-semibold text-amber-900 underline disabled:opacity-45"
                >
                  Entregar sin la palabra (lo autorizo yo, Dueño)
                </button>
              )}
            </form>
          )}
          {modal.verificada && abierto.original > abierto.totalLista && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
              Faltó algo: el total quedó en <b>{pesos(abierto.totalLista)}</b>
              {abierto.pago !== "AL_RETIRAR" ? ` (pagó ${pesos(abierto.original)})` : ""}
            </div>
          )}
          {!modal.verificada ? (
            <div className="flex justify-end">
              <button type="button" onClick={() => setModal(null)} className="rounded-xl border-[1.5px] border-neutral-200 bg-white px-4 py-2.5 font-extrabold">
                Volver
              </button>
            </div>
          ) : abierto.pago === "AL_RETIRAR" ? (
            <>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl border border-neutral-200 p-2.5">
                  <small className="block text-xs text-neutral-500">En efectivo</small>
                  <b className="text-[19px]">{pesos(abierto.totalEfectivo)}</b>
                </div>
                <div className="rounded-xl border border-neutral-200 p-2.5">
                  <small className="block text-xs text-neutral-500">Tarjeta o QR</small>
                  <b className="text-[19px]">{pesos(abierto.totalLista)}</b>
                </div>
              </div>
              <p className="text-sm text-neutral-500">Se cobra en la caja: el pedido entra con los productos y el DNI ya puestos.</p>
              {/* El Dueño entrega sin abrir la caja del local (17/12): elige cómo le pagaron y confirma. */}
              {esDueno && (
                <EntregarSinCaja
                  efectivo={abierto.totalEfectivo}
                  lista={abierto.totalLista}
                  ocupado={ocupado}
                  onConfirmar={async (medio) => {
                    setOcupado(true);
                    try {
                      const r = await entregarSinCajaDueno(abierto.idPedido, medio);
                      if (r.error) setAviso(r.error);
                      else {
                        setModal(null);
                        setAviso(
                          medio === "EFECTIVO"
                            ? `Listo: ${abierto.codigo} entregado (${pesos(abierto.totalEfectivo)} en efectivo a la Caja Administración).`
                            : `Listo: ${abierto.codigo} entregado (${pesos(abierto.totalLista)} por transferencia o QR).`
                        );
                        router.refresh();
                      }
                    } finally {
                      setOcupado(false);
                    }
                  }}
                />
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setModal(null)} className="rounded-xl border-[1.5px] border-neutral-200 bg-white px-4 py-2.5 font-extrabold">
                  Volver
                </button>
                {puedeCobrar ? (
                  <Link href={`/pos?online=${abierto.idPedido}`} className="rounded-xl bg-neutral-900 px-4 py-2.5 font-extrabold text-white">
                    Cobrar en la caja →
                  </Link>
                ) : (
                  <span className="rounded-xl bg-neutral-100 px-4 py-2.5 text-sm font-bold text-neutral-500">Lo cobra quien tiene la caja</span>
                )}
              </div>
            </>
          ) : (
            <>
              {abierto.devolver > 0 && !abierto.devuelto ? (
                <button
                  type="button"
                  aria-pressed={!!modal.devolvi}
                  onClick={() => setModal({ ...modal, devolvi: !modal.devolvi })}
                  className={`w-full rounded-xl border-[1.5px] p-2.5 text-center font-bold ${modal.devolvi ? "border-neutral-900 shadow-[inset_0_0_0_1px_#171717]" : "border-neutral-200"}`}
                >
                  {modal.devolvi ? "✓ " : ""}Ya le devolví {pesos(abierto.devolver)} {abierto.pago === "TARJETA" ? "desde Nave, a su tarjeta" : "por transferencia"}
                </button>
              ) : (
                <span className="justify-self-start rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-700">✓ Pagado</span>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setModal(null)} className="rounded-xl border-[1.5px] border-neutral-200 bg-white px-4 py-2.5 font-extrabold">
                  Volver
                </button>
                <button
                  type="button"
                  disabled={ocupado || (abierto.devolver > 0 && !abierto.devuelto && !modal.devolvi)}
                  onClick={async () => {
                    setOcupado(true);
                    try {
                      const r = await entregarPedidoOnline(abierto.idPedido, !!modal.devolvi);
                      if (r.error) setAviso(r.error);
                      else {
                        if (r.idVenta) dispararAvisosDeVenta(r.idVenta);
                        setModal(null);
                        setAviso("Entregado. El cliente sumó sus puntos y le llegó el mail.");
                      }
                    } finally {
                      setOcupado(false);
                      router.refresh();
                    }
                  }}
                  className="rounded-xl bg-neutral-900 px-4 py-2.5 font-extrabold text-white disabled:opacity-45"
                >
                  {ocupado ? "Entregando…" : "Entregar"}
                </button>
              </div>
            </>
          )}
        </Fondo>
      )}

      {abierto && modal?.tipo === "cancelar" && (
        <Fondo onCerrar={() => setModal(null)}>
          <h3 className="text-[21px] font-bold">Cancelar #{abierto.numero}</h3>
          {(abierto.pago === "TRANSFERENCIA" || abierto.pago === "TARJETA") && abierto.pagoOk && (
            <span className="justify-self-start rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm font-bold text-amber-800">
              Ya pagó: hay que devolverle {pesos(abierto.original)}
              {abierto.pago === "TARJETA" ? " desde Nave (a su tarjeta)" : ""}
            </span>
          )}
          {MOTIVOS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={modal.motivo === m}
              onClick={() => setModal({ ...modal, motivo: m })}
              className={`w-full rounded-xl border-[1.5px] p-2.5 font-bold ${modal.motivo === m ? "border-neutral-900 shadow-[inset_0_0_0_1px_#171717]" : "border-neutral-200"}`}
            >
              {m}
            </button>
          ))}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModal({ tipo: "ver", id: abierto.idPedido })} className="rounded-xl border-[1.5px] border-neutral-200 bg-white px-4 py-2.5 font-extrabold">
              Volver
            </button>
            <button
              type="button"
              disabled={!modal.motivo || ocupado}
              onClick={() => hacer(() => cancelarPedidoOnline(abierto.idPedido, modal.motivo ?? ""), "Pedido cancelado: al cliente le llegó el mail", () => setModal(null))}
              className="rounded-xl bg-red-700 px-4 py-2.5 font-extrabold text-white disabled:opacity-45"
            >
              Cancelar pedido
            </button>
          </div>
        </Fondo>
      )}

      {aviso && (
        <div role="status" className="fixed bottom-6 left-1/2 z-[80] max-w-[90vw] -translate-x-1/2 rounded-xl bg-neutral-900 px-4 py-2.5 text-center font-bold text-white">
          {aviso}
        </div>
      )}
    </div>
  );
}

/* ---------- Historial (Gonzalo, 28/11, maqueta aprobada) ---------- */

const fechaCorta = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const f = d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
  return `${f} · ${hora(iso)}`;
};
/** El DNI tapado para el equipo (se busca igual escribiéndolo entero). */
const dniTapado = (dni: string) => {
  const d = dni.replace(/\D/g, "");
  return d.length < 4 ? d : `${d.charAt(0)}•••••${d.slice(-2)}`;
};
function pagoHistorial(f: FilaHistorial) {
  if (f.pago === "TARJETA") return "Tarjeta online";
  if (f.pago === "TRANSFERENCIA") return "Transferencia";
  const m = (f.medioVenta ?? "").toUpperCase();
  if (m === "EFECTIVO") return "Al retirar · efectivo";
  if (/POSNET|TARJETA|DEBITO|CREDITO/.test(m)) return "Al retirar · tarjeta";
  if (/QR|MERCADO/.test(m)) return "Al retirar · QR";
  return "Al retirar";
}
const POR_PAGINA = 10;
const MAS = 20;
const COLUMNAS_HIST = "md:grid-cols-[84px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_100px]";

function HistorialPedidos({ inicial }: { inicial: Historial }) {
  const [datos, setDatos] = useState(inicial);
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState<"ENTREGADO" | "CANCELADO">("ENTREGADO");
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState<FilaHistorial | null>(null);

  // Lo que viene del servidor (después de entregar uno) manda, si no está buscando nada.
  const [delServidor, setDelServidor] = useState(inicial);
  if (delServidor !== inicial) {
    setDelServidor(inicial);
    if (!q.trim() && estado === "ENTREGADO") setDatos(inicial);
  }

  // Busca mientras escribe (un instante después de la última letra).
  const [pedido, setPedido] = useState<{ q: string; estado: "ENTREGADO" | "CANCELADO" } | null>(null);
  useEffect(() => {
    if (!pedido) return;
    let vigente = true;
    const t = setTimeout(async () => {
      setCargando(true);
      const r = await historialPedidosOnline({ q: pedido.q, estado: pedido.estado, desde: 0, cantidad: POR_PAGINA });
      if (vigente) {
        setDatos(r);
        setCargando(false);
      }
    }, 280);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [pedido]);

  async function verMas() {
    setCargando(true);
    const r = await historialPedidosOnline({ q, estado, desde: datos.filas.length, cantidad: MAS });
    setDatos((d) => ({ ...r, filas: [...d.filas, ...r.filas.filter((f) => !d.filas.some((x) => x.idPedido === f.idPedido))] }));
    setCargando(false);
  }

  const { resumen } = datos;
  return (
    <section className="mt-6 rounded-xl border border-stone-200 bg-white">
      <div className="flex flex-wrap items-center gap-3 px-5 pb-4 pt-4">
        <div>
          <h2 className="text-[17px] font-bold text-stone-900">Historial</h2>
          <p className="text-[13px] text-stone-500">
            {resumen.clientes} {resumen.clientes === 1 ? "cliente" : "clientes"} · {resumen.pedidos} {resumen.pedidos === 1 ? "pedido entregado" : "pedidos entregados"} ·{" "}
            <span className="tabular-nums">{pesos(resumen.monto)}</span>
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex h-10 w-72 max-w-full items-center gap-2 rounded-lg border border-stone-300 px-3 text-stone-400 focus-within:border-stone-600">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <span className="sr-only">Buscar en el historial</span>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPedido({ q: e.target.value, estado });
              }}
              placeholder="Nombre, DNI o n.º de pedido"
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-stone-900 outline-none placeholder:text-stone-400"
            />
          </label>
          <div className="flex overflow-hidden rounded-lg border border-stone-300 text-sm font-medium" role="group" aria-label="Qué pedidos ver">
            {(["ENTREGADO", "CANCELADO"] as const).map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={estado === e}
                onClick={() => {
                  setEstado(e);
                  setPedido({ q, estado: e });
                }}
                className={`px-3.5 py-2 ${estado === e ? "bg-stone-900 text-white" : "text-stone-600 hover:bg-stone-50"}`}
              >
                {e === "ENTREGADO" ? "Entregados" : "Cancelados"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`hidden gap-3 border-y border-stone-200 bg-stone-50 px-5 py-2 text-[11.5px] font-semibold uppercase tracking-wider text-stone-500 md:grid ${COLUMNAS_HIST}`}>
        <span>Pedido</span>
        <span>Cliente</span>
        <span>Fecha</span>
        <span>Productos</span>
        <span>{estado === "ENTREGADO" ? "Pago" : "Motivo"}</span>
        <span className="text-right">Total</span>
      </div>

      <div className={cargando ? "opacity-60" : ""}>
        {datos.error && <p className="px-5 py-4 text-sm text-red-700">{datos.error}</p>}
        {!datos.error && datos.filas.length === 0 && (
          <p className="px-5 py-6 text-center text-sm text-stone-400">{q.trim() ? "No hay pedidos con esa búsqueda." : estado === "ENTREGADO" ? "Todavía no hay pedidos entregados." : "No hay pedidos cancelados."}</p>
        )}
        {datos.filas.map((f) => {
          const unidades = f.items.reduce((t, i) => t + (i.hay == null ? i.cantidad : i.hay), 0);
          return (
            <button
              key={f.idPedido}
              type="button"
              onClick={() => setAbierto(f)}
              className={`grid w-full grid-cols-2 items-center gap-x-3 gap-y-1 border-b border-stone-100 px-5 py-3 text-left text-[15px] last:border-b-0 hover:bg-stone-50 ${COLUMNAS_HIST}`}
            >
              <span className="font-semibold tabular-nums">#{f.numero}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-stone-900">{f.nombre}</span>
                <span className="block text-[12.5px] text-stone-500">
                  DNI {dniTapado(f.dni)}
                  {f.estado === "ENTREGADO" && f.compraN >= 2 ? ` · ${f.compraN}.ª compra` : ""}
                </span>
              </span>
              <span className="text-stone-700">{fechaCorta(f.estado === "ENTREGADO" ? f.entregadoAt : f.canceladoAt ?? f.creado)}</span>
              <span className="text-stone-700">
                {unidades} {unidades === 1 ? "producto" : "productos"}
              </span>
              <span className="truncate text-stone-700">{f.estado === "ENTREGADO" ? pagoHistorial(f) : f.motivo ?? "Cancelado"}</span>
              <span className="text-right font-semibold tabular-nums">{pesos(f.estado === "ENTREGADO" ? f.cobrado : f.original)}</span>
            </button>
          );
        })}
      </div>

      {datos.filas.length > 0 && (
        <div className="flex items-center justify-between border-t border-stone-200 px-5 py-3 text-[13px] text-stone-500">
          <span>
            Mostrando {datos.filas.length} de {datos.total}
          </span>
          {datos.filas.length < datos.total && (
            <button type="button" disabled={cargando} onClick={verMas} className="rounded-lg border border-stone-300 px-3.5 py-1.5 font-semibold text-stone-800 hover:border-stone-500 disabled:opacity-50">
              Ver {Math.min(MAS, datos.total - datos.filas.length)} más
            </button>
          )}
        </div>
      )}

      {abierto && <DetalleHistorial f={abierto} onCerrar={() => setAbierto(null)} />}
    </section>
  );
}

function DetalleHistorial({ f, onCerrar }: { f: FilaHistorial; onCerrar: () => void }) {
  const entregado = f.estado === "ENTREGADO";
  const total = entregado ? f.cobrado : f.original;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-stone-900/40 p-4" onClick={(ev) => ev.target === ev.currentTarget && onCerrar()}>
      <div role="dialog" aria-modal="true" aria-label={`Pedido #${f.numero}`} className="max-h-[88vh] w-full max-w-[500px] overflow-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start gap-3 border-b border-stone-100 px-6 py-5">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[12.5px] font-semibold uppercase tracking-wider text-stone-500">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${entregado ? "bg-green-600" : "bg-red-600"}`} />
              {entregado ? `Entregado · ${fechaCorta(f.entregadoAt)}` : `Cancelado · ${fechaCorta(f.canceladoAt ?? f.creado)}`}
            </p>
            <h3 className="mt-1.5 text-[21px] font-bold text-stone-900">Pedido #{f.numero}</h3>
            <p className="text-[14px] text-stone-600">
              {f.nombre} · DNI {dniTapado(f.dni)} · {entregado ? pagoHistorial(f) : f.motivo ?? "Cancelado"}
            </p>
          </div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-stone-200 text-stone-500 hover:text-stone-900">
            ✕
          </button>
        </div>
        <div className="px-6 py-4">
          <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-stone-500">{entregado ? "Se llevó" : "Había pedido"}</p>
          <div className="grid grid-cols-[minmax(0,1fr)_50px_90px] gap-2 border-b border-stone-200 pb-2 text-[12px] font-semibold uppercase tracking-wider text-stone-400">
            <span>Producto</span>
            <span className="text-right">Cant.</span>
            <span className="text-right">Importe</span>
          </div>
          {f.items.map((i) => {
            const cant = entregado ? (i.hay == null ? i.cantidad : i.hay) : i.cantidad;
            const noHabia = entregado && cant === 0;
            return (
              <div key={i.idItem} className="grid grid-cols-[minmax(0,1fr)_50px_90px] items-center gap-2 border-b border-stone-100 py-2.5 text-[15px] last:border-b-0">
                <span className="min-w-0">
                  <span className={`block font-medium ${noHabia ? "text-stone-400 line-through" : "text-stone-900"}`}>
                    {i.nombre}
                    {i.variante ? ` — ${i.variante}` : ""}
                  </span>
                  <span className="text-[12.5px] text-stone-500">
                    {pesos(i.precioLista)} c/u
                    {entregado && i.hay != null ? (i.hay === 0 ? " · no había" : ` · faltó ${i.cantidad - i.hay}`) : ""}
                  </span>
                </span>
                <span className="text-right tabular-nums">{cant}</span>
                <span className="text-right tabular-nums">{pesos(cant * i.precioLista)}</span>
              </div>
            );
          })}
          <div className="mt-1 flex items-center justify-between border-t border-stone-200 pt-3">
            <span className="font-semibold text-stone-900">{entregado ? "Total cobrado" : "Total del pedido"}</span>
            <b className="text-xl tabular-nums">{pesos(total)}</b>
          </div>
          {entregado && f.cobrado !== f.totalLista && f.cobrado > 0 && (
            <p className="mt-1.5 text-[12.5px] text-stone-500">Con el precio en efectivo o con combos, lo cobrado puede ser menos que la suma de la lista.</p>
          )}
          {!entregado && f.devolver > 0 && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-800">
              {f.devuelto ? `✓ Se le devolvieron ${pesos(f.devolver)}` : `Había que devolverle ${pesos(f.devolver)}`}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Fondo({ children, onCerrar }: { children: React.ReactNode; onCerrar: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/45 p-4" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
      <div role="dialog" aria-modal="true" className="grid w-full max-w-[520px] gap-3 rounded-[20px] bg-white p-5">
        {children}
      </div>
    </div>
  );
}

function Ventana({
  p,
  falta,
  ocupado,
  onCerrar,
  onTildar,
  onFalta,
  onHay,
  onDeshacer,
  onTransferencia,
  onAceptar,
  onListo,
  onEntregar,
  onCancelar,
}: {
  p: PedidoOnlineEquipo;
  falta: string | null;
  ocupado: boolean;
  onCerrar: () => void;
  onTildar: (i: ItemEquipo) => void;
  onFalta: (i: ItemEquipo) => void;
  onHay: (i: ItemEquipo, n: number) => void;
  onDeshacer: (i: ItemEquipo) => void;
  onTransferencia: () => void;
  onAceptar: () => void;
  onListo: () => void;
  onEntregar: () => void;
  onCancelar: (motivo?: string) => void;
}) {
  const paso = pasoDe(p);
  const e = ETAPA[paso];
  const marcable = p.estado === "ARMANDO";
  const total = p.items.reduce((t, i) => t + hayDe(i) * i.precioLista, 0);
  const efectivo = p.items.reduce((t, i) => t + hayDe(i) * i.precioEfectivo, 0);
  const original = p.items.reduce((t, i) => t + i.cantidad * i.precioLista, 0);
  const dif = original - total;
  const nada = p.items.every((i) => i.hay === 0);
  const faltanTildar = p.items.filter((i) => !i.armado && i.hay == null).length;
  const devolver = (p.pago === "TRANSFERENCIA" || p.pago === "TARJETA") && p.pagoOk ? dif : 0;

  let accion: React.ReactNode = null;
  const grande = "w-full rounded-xl px-4 py-3.5 text-base font-extrabold disabled:opacity-45";
  if (p.estado === "NUEVO")
    accion =
      p.pago === "TRANSFERENCIA" && !p.pagoOk ? (
        <button type="button" disabled={ocupado} onClick={onTransferencia} className={`${grande} bg-amber-500 text-[#2a1406]`}>
          Llegó la transferencia
        </button>
      ) : p.pago === "TARJETA" && !p.pagoOk ? (
        // Con tarjeta no se confirma a mano: Nave avisa solo cuando el pago entra.
        <p className="w-full rounded-xl bg-amber-50 px-4 py-3 text-center text-sm font-bold text-amber-800">Esperando el pago con tarjeta: se confirma solo</p>
      ) : (
        <button type="button" disabled={ocupado} onClick={onAceptar} className={`${grande} bg-amber-600 text-white`}>
          Aceptar
        </button>
      );
  if (marcable)
    accion = nada ? (
      <button type="button" onClick={() => onCancelar("Sin stock")} className={`${grande} bg-red-700 text-white`}>
        No hay nada: cancelar pedido
      </button>
    ) : (
      <button type="button" disabled={ocupado || faltanTildar > 0} onClick={onListo} className={`${grande} bg-emerald-700 text-white`}>
        {faltanTildar > 0 ? "Tildá los productos" : "Listo"}
      </button>
    );
  if (p.estado === "LISTO")
    accion = (
      <div className="grid gap-2">
        <button type="button" onClick={onEntregar} className={`${grande} bg-neutral-900 text-white`}>
          Entregar (DNI y palabra secreta)
        </button>
        {/* Si no lo vino a buscar (28/11): se le escribe con el mensaje ya armado. */}
        <div className="flex items-center justify-center gap-2 text-[13px] text-stone-500">
          ¿No lo vino a buscar?
          <BotonWhatsApp p={p} texto="Avisar por WhatsApp" />
        </div>
      </div>
    );

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/45 p-4" onClick={(ev) => ev.target === ev.currentTarget && onCerrar()}>
      <div role="dialog" aria-modal="true" aria-label={`Pedido #${p.numero}`} className="max-h-[88vh] w-full max-w-[560px] overflow-auto rounded-[20px] bg-white pb-3">
        <div
          className="flex items-center gap-2 border-b px-4 py-2.5 text-[13px] font-bold uppercase tracking-wider"
          style={{ background: e.suave, color: e.texto, borderColor: e.borde, borderTop: `4px solid ${e.fuerte}` }}
        >
          <span className="grid h-[22px] w-[22px] place-items-center rounded-full text-xs text-white" style={{ background: e.fuerte }}>
            {paso}
          </span>
          {e.titulo}
        </div>
        <div className="flex items-center gap-2 px-4 pb-1 pt-3">
          <span className="text-base">
            <b className="text-[19px]">#{p.numero}</b> {p.nombre}
          </span>
          <b className="ml-auto text-[19px] tabular-nums">{pesos(total)}</b>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-lg text-neutral-400 hover:bg-neutral-100 hover:text-red-700">
            ✕
          </button>
        </div>
        <div className="flex items-center gap-2 px-4 pb-2">
          <PagoPill p={{ ...p, devolver: p.estado === "LISTO" ? p.devolver : devolver }} />
          {p.pago === "AL_RETIRAR" && <span className="text-[12.5px] font-semibold text-neutral-500">efectivo {pesos(efectivo)}</span>}
          <span className="ml-auto text-[12.5px] font-bold text-neutral-400">{hora(p.creado)}</span>
        </div>

        <div className="grid gap-0.5 border-t border-neutral-100 px-4 py-1.5">
          {p.items.map((i) => {
            const falto = i.hay != null;
            const cant = !falto ? `${i.cantidad}×` : i.hay === 0 ? `${i.cantidad}×` : `${i.hay} de ${i.cantidad}`;
            const nombre = `${i.nombre}${i.variante ? ` — ${i.variante}` : ""}`;
            const texto = (
              <span className="block">
                <b className={falto ? "text-amber-800" : ""}>{cant}</b> {falto && i.hay === 0 ? <s className="text-neutral-400">{nombre}</s> : nombre}
                {falto && (
                  <span className="ml-1.5 inline-block rounded-full bg-amber-50 px-2 align-[1px] text-[11.5px] font-extrabold text-amber-800">
                    {i.hay === 0 ? "No había" : `Faltó ${i.cantidad - (i.hay ?? 0)}`}
                  </span>
                )}
                {i.ubicacion && <span className="mt-px block text-xs font-bold text-orange-600">{i.ubicacion}</span>}
              </span>
            );
            if (!marcable)
              return (
                <div key={i.idItem} className="grid grid-cols-[22px_minmax(0,1fr)] gap-2 py-1.5 text-[15px]">
                  <span />
                  {texto}
                </div>
              );
            return (
              <div key={i.idItem}>
                <div className="flex items-start gap-1.5">
                  <button
                    type="button"
                    onClick={() => (falto ? onDeshacer(i) : onTildar(i))}
                    className={`grid flex-1 grid-cols-[22px_minmax(0,1fr)] items-start gap-2 py-1.5 text-left text-[15px] ${i.armado && !falto ? "text-neutral-400 line-through" : ""}`}
                  >
                    <span
                      className={`mt-px grid h-5 w-5 place-items-center rounded-md border-2 text-[13px] font-extrabold ${
                        falto ? "border-amber-200 bg-amber-50 text-amber-800" : i.armado ? "border-emerald-700 bg-emerald-700 text-white" : "border-neutral-300"
                      }`}
                    >
                      {falto ? "!" : i.armado ? "✓" : ""}
                    </span>
                    {texto}
                  </button>
                  {(falto || !i.armado) && (
                    <button
                      type="button"
                      onClick={() => (falto ? onDeshacer(i) : onFalta(i))}
                      className="mt-1 shrink-0 rounded-full border-[1.5px] border-neutral-200 bg-white px-3 py-1 text-[12.5px] font-bold text-neutral-500 hover:border-amber-200 hover:text-amber-800"
                    >
                      {falto ? "Deshacer" : "Falta"}
                    </button>
                  )}
                </div>
                {falta === i.idItem && (
                  <div className="mb-1.5 ml-[30px] flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 text-[13px] font-bold text-amber-800">
                    <span className="w-full">¿Cuántos encontraste?</span>
                    {Array.from({ length: i.cantidad }, (_, k) => (
                      <button key={k} type="button" onClick={() => onHay(i, k)} className="rounded-xl border-[1.5px] border-neutral-200 bg-white px-3.5 py-1.5 text-[15px] font-extrabold text-neutral-900">
                        {k === 0 ? "Ninguno" : k}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {dif > 0 && !nada && (
          <div className="mx-4 mt-1 grid gap-0.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
            <div>
              Total nuevo <b>{pesos(total)}</b> <s className="ml-1 text-neutral-400">{pesos(original)}</s>
            </div>
            {devolver > 0 ? (
              p.devuelto ? (
                <div className="font-bold text-emerald-700">✓ Ya se le devolvieron {pesos(devolver)}</div>
              ) : (
                <div>
                  Ya pagó: hay que <b>devolverle {pesos(devolver)}</b> {p.pago === "TARJETA" ? "desde Nave, a su tarjeta" : "por transferencia"}
                </div>
              )
            ) : (
              <div>Al retirar se le cobra el total nuevo</div>
            )}
            <small className="text-xs text-neutral-500">Al cliente le llega un mail con lo que faltó{devolver > 0 ? " y la devolución" : " y el total nuevo"}.</small>
          </div>
        )}

        <div className="mt-2 border-t border-neutral-100 px-3 pt-2.5">{accion}</div>
        {!(nada && marcable) && (
          <button type="button" onClick={() => onCancelar()} className="mx-auto mt-1.5 block p-1 text-[13px] text-neutral-500 underline">
            Cancelar pedido
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * El Dueño entrega sin abrir la caja del local (17/12). Tres pasos a propósito
 * —abrir, elegir cómo pagó, confirmar— para que un toque sin querer no cierre nada.
 */
function EntregarSinCaja({
  efectivo,
  lista,
  ocupado,
  onConfirmar,
}: {
  efectivo: number;
  lista: number;
  ocupado: boolean;
  onConfirmar: (medio: "EFECTIVO" | "TRANSFERENCIA") => void;
}) {
  const [paso, setPaso] = useState<null | "elegir" | "EFECTIVO" | "TRANSFERENCIA">(null);
  const pesosAr = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
  if (paso === null)
    return (
      <button type="button" onClick={() => setPaso("elegir")} className="w-full rounded-xl border-[1.5px] border-neutral-200 bg-white px-3 py-2.5 text-left text-sm">
        <b className="block">Entregar sin abrir la caja</b>
        <span className="text-xs text-neutral-500">Si lo entregaste vos. Te pregunta cómo te pagó.</span>
      </button>
    );
  if (paso === "elegir")
    return (
      <div className="rounded-xl border-[1.5px] border-neutral-300 bg-white p-3 space-y-2">
        <b className="block text-sm">¿Cómo te pagó?</b>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setPaso("EFECTIVO")} className="rounded-xl border border-neutral-200 px-3 py-2 text-sm font-semibold">
            Efectivo · {pesosAr(efectivo)}
          </button>
          <button type="button" onClick={() => setPaso("TRANSFERENCIA")} className="rounded-xl border border-neutral-200 px-3 py-2 text-sm font-semibold">
            Transferencia o QR · {pesosAr(lista)}
          </button>
        </div>
        <button type="button" onClick={() => setPaso(null)} className="text-xs text-neutral-500 underline">
          Cancelar
        </button>
      </div>
    );
  const esEfectivo = paso === "EFECTIVO";
  return (
    <div className="rounded-xl border-[1.5px] border-amber-300 bg-amber-50 p-3 space-y-2">
      <b className="block text-sm text-amber-900">
        ¿Confirmás? Lo entregaste y te pagó {pesosAr(esEfectivo ? efectivo : lista)} {esEfectivo ? "en efectivo" : "por transferencia o QR"}.
      </b>
      <span className="block text-xs text-neutral-600">
        {esEfectivo ? "La plata se anota en la Caja Administración." : "No pasa por ninguna caja."} Queda la venta y el pedido como entregado.
      </span>
      <div className="flex gap-2">
        <button type="button" disabled={ocupado} onClick={() => onConfirmar(paso)} className="rounded-xl bg-neutral-900 px-4 py-2 text-sm font-extrabold text-white disabled:opacity-45">
          {ocupado ? "Guardando..." : "Sí, confirmar"}
        </button>
        <button type="button" onClick={() => setPaso("elegir")} className="rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold">
          Volver
        </button>
      </div>
    </div>
  );
}
