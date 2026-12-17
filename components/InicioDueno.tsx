import Link from "next/link";
import type { InicioDueno as Datos } from "@/lib/inicioDueno";
import type { KpiTablero } from "@/lib/tablero";
import type { EquipoHoy } from "@/lib/equipoHoy";
import type { VentasDelDia } from "@/lib/ventasDelDia";
import VentasDeHoy from "@/components/VentasDeHoy";
import OjoMontos, { Monto } from "@/components/OjoMontos";

// El negocio de un vistazo en el inicio del Dueño. Misma lectura que el
// portal de cada marca, pero del local entero: el mes con su proyección, los
// números del día, las ventas por día, por hora y por día de la semana, las
// marcas y los productos que más facturan.
//
// Los gráficos son SVG armados en el servidor: no hay nada que tocar, y así
// no suman JavaScript al navegador.

const AZUL = "#2563eb";
const GRIS = "#9aa0ab";
const LINEA = "#e5e7eb";
// Un color por marca, en el orden de la tabla (la que más vende, primero).
const COLORES = ["#2563eb", "#8f9a6e", "#e08a2c", "#b0478f", "#1f9a8a", "#6b7280", "#c2410c", "#4f46e5"];
const INICIAL_DIA = ["", "L", "M", "M", "J", "V", "S", "D"];
const NOMBRE_DIA = ["", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

const pesos = (v: number) => `$${Math.round(v).toLocaleString("es-AR")}`;
function corto(v: number) {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
  if (v >= 1000) return `$${Math.round(v / 1000)}k`;
  return pesos(v);
}
/** Un paso de eje "redondo" (100k, 200k, 500k, 1M...) para unas 4 líneas. */
function pasoEje(max: number) {
  const crudo = max / 4;
  const pot = 10 ** Math.floor(Math.log10(Math.max(crudo, 1)));
  return [1, 2, 2.5, 5, 10].map((f) => f * pot).find((p) => p >= crudo) ?? pot * 10;
}

const tarjeta = "bg-white border border-neutral-200 rounded-xl";
const eyebrow = "text-[10.5px] font-bold uppercase tracking-wider text-neutral-400";

const horasTexto = (h: number) => {
  const totalMin = Math.round(h * 60);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return hh ? `${hh} h${mm ? ` ${mm} min` : ""}` : `${mm} min`;
};

/**
 * El cuadrito «Turno de caja», con quién está trabajando (Gonzalo, 2026-11-12:
 * «ponelo directamente en el cuadradito del turno de caja»). Si hay alguien
 * fichado y ninguna caja abierta, en rojo: no se puede cobrar y los pagos con
 * QR del tótem no se confirman.
 */
function TurnoCaja({ turno, equipo }: { turno: KpiTablero; equipo: EquipoHoy | null }) {
  const adentro = (equipo?.personas ?? []).filter((p) => p.adentro);
  const sinCaja = adentro.length > 0 && (equipo?.cajasAbiertas ?? 0) === 0;
  return (
    <Link href="/rrhh/asistencia" className={`${tarjeta} p-3.5 block hover:border-neutral-300 ${sinCaja ? "border-red-200 bg-red-50/40" : ""}`}>
      <p className={eyebrow}>{turno.etiqueta}</p>
      <p className={`text-xl font-bold mt-0.5 tabular-nums ${turno.tono === "rojo" ? "text-red-600" : turno.tono === "verde" ? "text-emerald-700" : "text-neutral-900"}`}>
        {turno.valor}
      </p>
      {adentro.length === 0 ? (
        <p className="text-[11.5px] text-neutral-400">No hay nadie fichado ahora</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-0.5">
          {adentro.map((p) => (
            <li key={p.nombre} className="text-[11.5px] text-neutral-600 leading-snug">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1 align-middle" aria-hidden="true" />
              <b className="text-neutral-900">{p.nombre.split(" ")[0]}</b> · entró {p.entro}
              {p.tarde && <span className="text-red-600"> ({p.minutosTarde} min tarde)</span>}
              {p.arrancaA ? <> · cuenta desde {p.arrancaA}</> : <> · lleva {horasTexto(p.horasTramo)}</>}
              {p.minutosDeMas > 0 && <span className="text-amber-700 font-semibold"> · {horasTexto(p.minutosDeMas / 60)} de más</span>}
              {!p.cajaAbierta && <span className="text-neutral-400"> · sin caja</span>}
            </li>
          ))}
        </ul>
      )}
      {sinCaja && <p className="mt-1 text-[11.5px] font-semibold text-red-700">Nadie abrió la caja: no se puede cobrar ni confirmar el QR.</p>}
    </Link>
  );
}

export default function InicioDueno({
  datos,
  turno,
  equipo,
  ventasHoy,
  ventasSlot,
}: {
  datos: Datos;
  turno: KpiTablero | undefined;
  equipo: EquipoHoy | null;
  ventasHoy?: VentasDelDia | null;
  /** «Ventas de hoy» llegando aparte, en streaming (rapidez, 17/12). */
  ventasSlot?: React.ReactNode;
}) {
  const colorDe = new Map(datos.marcas.map((m, i) => [m.idMarca, COLORES[i % COLORES.length]]));
  const variacionMes =
    datos.vendidoMesAnteriorTramo > 0 ? Math.round((datos.vendidoMes / datos.vendidoMesAnteriorTramo - 1) * 100) : null;

  return (
    <div className="space-y-4">

      {/* ---------- El mes ---------- */}
      <section className={`${tarjeta} p-5 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-end`}>
        <div>
          <p className={eyebrow}>Vendido en {datos.mesNombre}</p>
          <div className="flex items-center gap-2 mt-2 mb-3">
            <p className="tipo-titulo text-4xl md:text-[44px] font-bold tabular-nums leading-none text-neutral-900">
              <Monto texto={pesos(datos.vendidoMes)} />
            </p>
            <OjoMontos />
          </div>
          {datos.proyeccion !== null ? (
            <p className="text-sm text-neutral-500">
              Al ritmo actual cerrás el mes en{" "}
              <b className="text-neutral-900 tabular-nums">
                <Monto texto={pesos(datos.proyeccion)} />
              </b>
            </p>
          ) : (
            <p className="text-sm text-neutral-500">La proyección del mes aparece a partir del día 5.</p>
          )}
          {variacionMes !== null && (
            <p className="text-sm text-neutral-500 mt-1">
              <span
                className={`inline-block text-xs font-bold rounded-full px-2 py-0.5 mr-1 ${
                  variacionMes >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                }`}
              >
                {variacionMes >= 0 ? "+" : ""}
                {variacionMes}%
              </span>
              contra los primeros {datos.diaDeHoy} días de {datos.mesAnteriorNombre}
            </p>
          )}
          <div className="flex gap-4 text-xs text-neutral-500 mt-2">
            <span className="flex items-center gap-1.5">
              <i className="inline-block w-2.5 h-[3px] rounded" style={{ background: AZUL }} />
              {cap(datos.mesNombre)}
            </span>
            <span className="flex items-center gap-1.5">
              <i className="inline-block w-2.5 h-[3px] rounded" style={{ background: GRIS }} />
              {cap(datos.mesAnteriorNombre)}
            </span>
          </div>
        </div>
        <CurvaMes datos={datos} />
      </section>

      {/* ---------- Números ---------- */}
      <section className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
        <Kpi
          etiqueta="Vendido hoy"
          valor={pesos(datos.hoy.vendido)}
          privado
          pie={`${datos.hoy.tickets} ${datos.hoy.tickets === 1 ? "ticket" : "tickets"} · ver cada venta ↓`}
          href={ventasHoy || ventasSlot ? "#ventas-de-hoy" : undefined}
        />
        <Kpi etiqueta="Ticket promedio" valor={datos.ticketsMes ? pesos(datos.ticketPromedio) : "—"} pie={`en ${datos.mesNombre}`} />
        <Kpi etiqueta="Unidades" valor={datos.unidadesMes.toLocaleString("es-AR")} pie={`vendidas en ${datos.mesNombre}`} />
        <Kpi etiqueta="Comisión de marcas" valor={pesos(datos.comisionMarcas)} pie="lo que gana WiiGo en el mes" />
        <div className={`${tarjeta} p-3.5`}>
          <p className={eyebrow}>Cómo pagan</p>
          <p className="text-xl font-bold mt-0.5 tabular-nums text-neutral-900">
            {datos.parteEfectivo === null ? "—" : `${Math.round(datos.parteEfectivo * 100)}%`}
          </p>
          <p className="text-[11.5px] text-neutral-400">en efectivo, el resto QR</p>
          {datos.parteEfectivo !== null && (
            <div className="flex h-1.5 rounded-full overflow-hidden mt-2 bg-neutral-100">
              <span style={{ width: `${datos.parteEfectivo * 100}%`, background: "#0f7a4a" }} />
              <span style={{ width: `${(1 - datos.parteEfectivo) * 100}%`, background: AZUL }} />
            </div>
          )}
        </div>
        {turno ? (
          <TurnoCaja turno={turno} equipo={equipo} />
        ) : (
          <Kpi etiqueta="Tickets" valor={String(datos.ticketsMes)} pie={`en ${datos.mesNombre}`} />
        )}
        {/* Clientes nuevos y ventas por turno (Gonzalo, 21/11, maqueta aprobada). */}
        <ClientesNuevos datos={datos} />
        <VentasPorTurno datos={datos} />
      </section>

      {/* ---------- Ventas por día ---------- */}
      <section className={`${tarjeta} p-5`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <div>
            <h2 className="font-semibold text-neutral-900">Ventas por día</h2>
            <p className="text-xs text-neutral-500">
              {cap(datos.mesNombre)}, día por día.{datos.promedioDiario !== null && " La línea punteada es el promedio diario."}
            </p>
          </div>
          {datos.mejorDia && (
            <p className="text-xs text-neutral-500">
              Mejor día:{" "}
              <b className="text-neutral-900 tabular-nums">
                {NOMBRE_DIA[datos.mejorDia.diaSemana]} {datos.mejorDia.dia}, {pesos(datos.mejorDia.vendido)}
              </b>
            </p>
          )}
        </div>
        <BarrasDias datos={datos} />
      </section>

      {/* ---------- Horas y días de la semana ---------- */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className={`${tarjeta} p-5`}>
          <h2 className="font-semibold text-neutral-900">A qué hora se vende</h2>
          <p className="text-xs text-neutral-500 mb-3">Ventas por hora, últimas 8 semanas</p>
          <Barras
            datos={datos.porHora.map((h) => ({ etiqueta: String(h.hora), valor: h.vendido }))}
            resaltar={datos.horaPico === null ? null : String(datos.horaPico)}
            nombre="Ventas por hora del día"
          />
          <p className="text-xs text-neutral-500 mt-2">
            {datos.horaPico === null ? (
              "Todavía no hay ventas para mostrar."
            ) : (
              <>
                Tu pico es a las <b className="text-neutral-900">{datos.horaPico} h</b>. Antes de esa hora conviene
                tener la góndola repuesta y la caja con cambio.
              </>
            )}
          </p>
        </div>
        <div className={`${tarjeta} p-5`}>
          <h2 className="font-semibold text-neutral-900">Qué día se vende</h2>
          <p className="text-xs text-neutral-500 mb-3">Ventas por día de la semana, últimas 8 semanas</p>
          <Barras
            datos={datos.porDiaSemana.map((d) => ({ etiqueta: d.etiqueta, valor: d.vendido }))}
            resaltar={datos.diaSemanaPico}
            nombre="Ventas por día de la semana"
          />
          <p className="text-xs text-neutral-500 mt-2">
            {datos.diaSemanaPico === null ? (
              "Todavía no hay ventas para mostrar."
            ) : (
              <>
                Tu mejor día es el <b className="text-neutral-900">{nombreCompleto(datos.diaSemanaPico)}</b>.
              </>
            )}
          </p>
        </div>
      </section>

      {/* ---------- Ventas por marca ---------- */}
      <section className={`${tarjeta} p-5`}>
        <h2 className="font-semibold text-neutral-900">Ventas por marca</h2>
        <p className="text-xs text-neutral-500 mb-3">
          {cap(datos.mesNombre)} hasta hoy. Tocá &ldquo;Ver&rdquo; para abrir la situación de la marca.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10.5px] font-bold uppercase tracking-wider text-neutral-400 border-b border-neutral-200">
                <th className="text-left font-bold pb-2 pr-3">Marca</th>
                <th className="text-right font-bold pb-2 px-2">Hoy</th>
                <th className="text-right font-bold pb-2 px-2">En el mes</th>
                <th className="text-left font-bold pb-2 px-2">Del total</th>
                <th className="text-right font-bold pb-2 px-2">Unidades</th>
                <th className="text-right font-bold pb-2 px-2">Ticket prom.</th>
                <th className="text-right font-bold pb-2 px-2 whitespace-nowrap">vs {datos.mesAnteriorNombre.slice(0, 4)}.</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {datos.marcas.map((m) => {
                const color = colorDe.get(m.idMarca) ?? GRIS;
                const href = m.propia ? "/rentabilidad" : `/situacion-marca?marca=${m.idMarca}`;
                if (m.vendido === 0) {
                  return (
                    <tr key={m.idMarca} className="border-b border-neutral-100 last:border-0 text-neutral-400">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className="flex items-center gap-2.5">
                          <span className="w-2.5 h-2.5 rounded-[3px] shrink-0 opacity-40" style={{ background: color }} />
                          {m.nombre}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums">$0</td>
                      <td className="py-2.5 px-2 text-right tabular-nums">$0</td>
                      <td className="py-2.5 px-2" colSpan={4}>
                        {m.sinProductos ? "Todavía sin productos cargados" : "Sin ventas este mes"}
                      </td>
                      <td className="py-2.5 text-right">
                        <Link href={href} className="text-xs font-semibold text-accent hover:underline">
                          Ver
                        </Link>
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={m.idMarca} className="border-b border-neutral-100 last:border-0">
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ background: color }} />
                        <span className="font-medium text-neutral-900">{m.nombre}</span>
                        {m.propia && (
                          <span className="text-[10.5px] font-bold text-[#7d8a5c] border border-[#a9b498] rounded-full px-1.5">
                            propia
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">{pesos(m.hoy)}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums font-semibold text-neutral-900">{pesos(m.vendido)}</td>
                    <td className="py-2.5 px-2">
                      <span className="flex items-center gap-2 min-w-[120px]">
                        <span className="flex-1 h-1.5 rounded-full bg-neutral-100 overflow-hidden">
                          <span className="block h-full rounded-full" style={{ width: `${m.parte * 100}%`, background: color }} />
                        </span>
                        <span className="w-9 text-right text-xs text-neutral-500 tabular-nums">{Math.round(m.parte * 100)}%</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">{m.unidades}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums">{m.ticketPromedio === null ? "—" : pesos(m.ticketPromedio)}</td>
                    <td
                      className={`py-2.5 px-2 text-right tabular-nums ${
                        m.variacion === null ? "text-neutral-400" : m.variacion >= 0 ? "text-emerald-700" : "text-red-600"
                      }`}
                    >
                      {m.variacion === null ? "—" : `${m.variacion >= 0 ? "+" : ""}${m.variacion}%`}
                    </td>
                    <td className="py-2.5 text-right">
                      <Link href={href} className="text-xs font-semibold text-accent hover:underline">
                        Ver
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------- Productos que más facturan ---------- */}
      <section className={`${tarjeta} p-5`}>
        <h2 className="font-semibold text-neutral-900">Productos que más facturan</h2>
        <p className="text-xs text-neutral-500 mb-2">{cap(datos.mesNombre)} hasta hoy, de todas las marcas</p>
        {datos.productos.length === 0 ? (
          <p className="text-sm text-neutral-400 py-4">Todavía no hay ventas este mes.</p>
        ) : (
          <ol>
            {datos.productos.map((p, i) => {
              const color = colorDe.get(p.idMarca) ?? GRIS;
              return (
                <li key={`${p.nombre}-${i}`} className="grid grid-cols-[28px_minmax(0,1fr)_auto] gap-x-3 gap-y-1 items-center py-2.5 border-b border-neutral-100 last:border-0">
                  <span className="text-xs text-neutral-400 tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                  <span className="text-sm font-medium text-neutral-900 truncate" title={p.nombre}>
                    {p.nombre}
                  </span>
                  <span className="row-span-2 text-right">
                    <b className="block text-sm tabular-nums text-neutral-900">{pesos(p.vendido)}</b>
                    <span className="text-xs text-neutral-500 tabular-nums">{p.unidades} u.</span>
                  </span>
                  <span className="col-start-2 flex items-center gap-2 text-xs text-neutral-500">
                    <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ background: color }} />
                    {p.marca}
                    <span className="flex-1 max-w-[220px] h-1 rounded-full bg-neutral-100 overflow-hidden">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${(p.vendido / datos.productos[0].vendido) * 100}%`, background: color }}
                      />
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* ---------- Ventas de hoy, cada una con sus descuentos (18/11) ---------- */}
      {ventasSlot ?? (ventasHoy && <VentasDeHoy datos={ventasHoy} />)}
    </div>
  );
}

/** Los que se sumaron al Club hoy y en el mes, local contra tienda online. */
function ClientesNuevos({ datos }: { datos: Datos }) {
  const c = datos.clientesNuevos;
  const hoyLocal = c.hoy.filter((x) => x.origen !== "ONLINE");
  const hoyOnline = c.hoy.filter((x) => x.origen === "ONLINE");
  return (
    <div className={`${tarjeta} p-3.5`}>
      <p className={eyebrow}>Clientes nuevos</p>
      <p className="text-xl font-bold mt-0.5 tabular-nums text-neutral-900">
        {c.hoy.length} <span className="text-sm font-semibold text-neutral-500">hoy</span>
      </p>
      <p className="text-[11.5px] text-neutral-400">se sumaron al Club WiiGo</p>
      <div className="mt-2 text-[13px] divide-y divide-neutral-100">
        {c.conOrigen && (
          <>
            <p className="flex justify-between py-1">
              <span className="text-neutral-500">🏪 En el local</span>
              <b className="tabular-nums">{hoyLocal.length}</b>
            </p>
            <p className="flex justify-between py-1">
              <span className="text-neutral-500">💻 Tienda online</span>
              <b className="tabular-nums">{hoyOnline.length}</b>
            </p>
          </>
        )}
        <p className="flex justify-between py-1">
          <span className="text-neutral-500">En {datos.mesNombre}</span>
          <b className="tabular-nums">
            {c.mesTotal}
            {c.conOrigen && (
              <span className="font-medium text-neutral-500">
                {" "}
                ({c.mesLocal} local · {c.mesOnline} online)
              </span>
            )}
          </b>
        </p>
      </div>
      {c.hoy.length > 0 && (
        <p className="text-[12px] text-neutral-500 mt-1.5">
          Hoy: {hoyLocal.map((x) => x.nombre).join(", ")}
          {hoyOnline.length > 0 && `${hoyLocal.length ? " · " : ""}online: ${hoyOnline.map((x) => x.nombre).join(", ")}`}
        </p>
      )}
    </div>
  );
}

/** Lo vendido hoy en cada turno del local y en la tienda online, y el mes local contra online. */
function VentasPorTurno({ datos }: { datos: Datos }) {
  const t = datos.turnosHoy;
  const total = t.manana.vendido + t.tarde.vendido + t.online.vendido;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const totalMes = datos.mesLocal + datos.mesOnline;
  const pctMes = (n: number) => (totalMes > 0 ? Math.round((n / totalMes) * 100) : 0);
  const caja = (titulo: string, vendido: number, pie: string, enCurso?: boolean) => (
    <div className="rounded-lg bg-neutral-50 px-3 py-2">
      <p className="text-[12px] font-bold text-neutral-500">{titulo}</p>
      <p className="text-lg font-bold tabular-nums text-neutral-900">
        <Monto texto={pesos(vendido)} />
      </p>
      <p className="text-[11.5px] text-neutral-400">
        {pie}
        {enCurso && <span className="ml-1 rounded-full bg-emerald-50 text-emerald-700 px-1.5 font-bold">ahora</span>}
      </p>
    </div>
  );
  const quien = (q: string[]) => (q.length ? ` · ${q.join(", ")}` : "");
  return (
    <div className={`${tarjeta} p-3.5 col-span-2`}>
      <p className={eyebrow}>Ventas por turno · hoy</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
        {caja("☀️ Local · 9 a 13", t.manana.vendido, `${t.manana.tickets} tickets${quien(t.manana.quien)}`, t.manana.enCurso)}
        {caja("🌙 Local · 17 a 21", t.tarde.vendido, `${t.tarde.tickets} tickets${quien(t.tarde.quien)}`, t.tarde.enCurso)}
        {caja("💻 Tienda online", t.online.vendido, `${t.online.tickets} ${t.online.tickets === 1 ? "pedido" : "pedidos"} · a cualquier hora`)}
      </div>
      {total > 0 && (
        <>
          <div className="flex h-2 rounded-full overflow-hidden mt-2.5 bg-neutral-100" aria-hidden="true">
            <span style={{ width: `${pct(t.manana.vendido)}%`, background: "#e0a13a" }} />
            <span style={{ width: `${pct(t.tarde.vendido)}%`, background: AZUL }} />
            <span style={{ width: `${pct(t.online.vendido)}%`, background: "#8b5cf6" }} />
          </div>
          <p className="text-[11.5px] text-neutral-500 mt-1">
            Mañana {pct(t.manana.vendido)} % · tarde {pct(t.tarde.vendido)} % · online {pct(t.online.vendido)} %
          </p>
        </>
      )}
      <p className="text-[12px] text-neutral-500 mt-1.5">
        En {datos.mesNombre}: local{" "}
        <b className="text-neutral-900 tabular-nums">
          <Monto texto={pesos(datos.mesLocal)} />
        </b>{" "}
        ({pctMes(datos.mesLocal)} %) · tienda online{" "}
        <b className="text-neutral-900 tabular-nums">
          <Monto texto={pesos(datos.mesOnline)} />
        </b> ({pctMes(datos.mesOnline)} %)
      </p>
    </div>
  );
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function nombreCompleto(etiqueta: string) {
  const i = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].indexOf(etiqueta);
  return i >= 0 ? NOMBRE_DIA[i + 1] : etiqueta;
}

function Kpi({
  etiqueta,
  valor,
  pie,
  tono,
  href,
  privado,
}: {
  etiqueta: string;
  valor: string;
  pie: string;
  tono?: "rojo" | "verde";
  href?: string;
  /** Tapado hasta tocar el 👁 (OjoMontos). */
  privado?: boolean;
}) {
  const adentro = (
    <>
      <p className={eyebrow}>{etiqueta}</p>
      <p
        className={`text-xl font-bold mt-0.5 tabular-nums ${
          tono === "rojo" ? "text-red-600" : tono === "verde" ? "text-emerald-700" : "text-neutral-900"
        }`}
      >
        {privado ? <Monto texto={valor} /> : valor}
      </p>
      <p className="text-[11.5px] text-neutral-400">{pie}</p>
    </>
  );
  // Con destino (Vendido hoy → la tabla de abajo): toda la tarjeta se toca.
  return href ? (
    <a href={href} className={`${tarjeta} p-3.5 block hover:border-neutral-300`}>
      {adentro}
    </a>
  ) : (
    <div className={`${tarjeta} p-3.5`}>{adentro}</div>
  );
}

/** La venta acumulada del mes contra la del mes anterior, con la proyección. */
function CurvaMes({ datos }: { datos: Datos }) {
  const W = 420, H = 150, L = 6, R = 6, T = 10, B = 22;
  const dias = datos.diasDelMes;
  const actual = datos.acumuladoMes;
  const anterior = datos.acumuladoMesAnterior;
  const max = Math.max(anterior[anterior.length - 1] ?? 0, datos.proyeccion ?? 0, actual[actual.length - 1] ?? 0, 1) * 1.05;
  const X = (d: number) => L + ((d - 1) / Math.max(dias - 1, 1)) * (W - L - R);
  const Y = (v: number) => T + (1 - v / max) * (H - T - B);
  const puntos = (xs: number[]) => xs.map((v, i) => `${X(i + 1)},${Y(v)}`).join(" ");
  const ultimo = actual[actual.length - 1] ?? 0;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Venta acumulada del mes contra el mes anterior">
      <line x1={L} x2={W - R} y1={Y(max / 2)} y2={Y(max / 2)} stroke={LINEA} />
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke={LINEA} />
      {anterior.length > 1 && <polyline points={puntos(anterior)} fill="none" stroke={GRIS} strokeWidth={2} strokeDasharray="4 4" />}
      {actual.length > 0 && (
        <>
          <path
            d={`M${X(1)},${Y(0)} ${actual.map((v, i) => `L${X(i + 1)},${Y(v)}`).join(" ")} L${X(actual.length)},${Y(0)} Z`}
            fill={AZUL}
            fillOpacity={0.1}
          />
          <polyline points={puntos(actual)} fill="none" stroke={AZUL} strokeWidth={2.5} />
          {datos.proyeccion !== null && (
            <line x1={X(actual.length)} y1={Y(ultimo)} x2={X(dias)} y2={Y(datos.proyeccion)} stroke={AZUL} strokeWidth={1.5} strokeDasharray="2 4" />
          )}
          <circle cx={X(actual.length)} cy={Y(ultimo)} r={5} fill={AZUL} stroke="#fff" strokeWidth={2} />
        </>
      )}
      <text x={L} y={H - 6} fontSize={11} fill={GRIS}>1</text>
      <text x={X(actual.length)} y={H - 6} fontSize={11} fill={GRIS} textAnchor="middle">hoy</text>
      <text x={W - R} y={H - 6} fontSize={11} fill={GRIS} textAnchor="end">{dias}</text>
    </svg>
  );
}

/** Una barra por cada día del mes, con número e inicial del día. */
function BarrasDias({ datos }: { datos: Datos }) {
  const W = 860, H = 236, L = 52, R = 8, T = 14, B = 42;
  const valores = datos.porDia.map((d) => d.vendido ?? 0);
  const paso = pasoEje(Math.max(...valores, 1) * 1.08);
  const max = Math.ceil((Math.max(...valores, 1) * 1.08) / paso) * paso;
  const ancho = (W - L - R) / datos.porDia.length;
  const barra = ancho * 0.62;
  const Y = (v: number) => T + (1 - v / max) * (H - T - B);
  const lineas: number[] = [];
  for (let v = 0; v <= max; v += paso) lineas.push(v);
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto min-w-[560px]" role="img" aria-label="Ventas de cada día del mes">
        {lineas.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={LINEA} />
            <text x={L - 8} y={Y(v) + 4} fontSize={11} fill={GRIS} textAnchor="end">
              {v === 0 ? "0" : corto(v)}
            </text>
          </g>
        ))}
        {datos.porDia.map((d) => {
          const x = L + (d.dia - 1) * ancho + (ancho - barra) / 2;
          const esHoy = d.dia === datos.diaDeHoy;
          const apagado = d.vendido === null || d.diaSemana === 7;
          const estilo = esHoy ? { fill: AZUL, fontWeight: 700 } : apagado ? { fill: GRIS, opacity: 0.6 } : { fill: GRIS };
          return (
            <g key={d.dia}>
              {d.vendido !== null && d.vendido > 0 ? (
                <rect
                  x={x}
                  y={Y(d.vendido)}
                  width={barra}
                  height={Y(0) - Y(d.vendido)}
                  rx={2.5}
                  fill={AZUL}
                  fillOpacity={esHoy ? 1 : d.diaSemana === 6 ? 0.75 : 0.45}
                >
                  <title>{`${d.dia}: ${pesos(d.vendido)}`}</title>
                </rect>
              ) : (
                <rect x={x} y={Y(0) - 2} width={barra} height={2} rx={1} fill={LINEA} />
              )}
              <text x={x + barra / 2} y={H - 22} fontSize={11} textAnchor="middle" style={estilo}>
                {d.dia}
              </text>
              <text x={x + barra / 2} y={H - 7} fontSize={9} textAnchor="middle" style={estilo}>
                {INICIAL_DIA[d.diaSemana]}
              </text>
            </g>
          );
        })}
        {datos.promedioDiario !== null && (
          <>
            <line x1={L} x2={W - R} y1={Y(datos.promedioDiario)} y2={Y(datos.promedioDiario)} stroke="#15181f" strokeOpacity={0.45} strokeDasharray="5 4" />
            <text x={W - R} y={Y(datos.promedioDiario) - 6} fontSize={11} fill={GRIS} textAnchor="end">
              promedio {pesos(datos.promedioDiario)}
            </text>
          </>
        )}
      </svg>
    </div>
  );
}

/** Barras simples con etiqueta abajo y el valor arriba de la más alta. */
function Barras({ datos, resaltar, nombre }: { datos: { etiqueta: string; valor: number }[]; resaltar: string | null; nombre: string }) {
  const W = 420, H = 200, L = 4, R = 4, T = 22, B = 24;
  const max = Math.max(...datos.map((d) => d.valor), 1);
  const ancho = (W - L - R) / Math.max(datos.length, 1);
  const barra = ancho * 0.62;
  const Y = (v: number) => T + (1 - v / max) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={nombre}>
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke={LINEA} />
      {datos.map((d, i) => {
        const x = L + i * ancho + (ancho - barra) / 2;
        const top = d.etiqueta === resaltar;
        return (
          <g key={d.etiqueta}>
            {d.valor > 0 && (
              <rect x={x} y={Y(d.valor)} width={barra} height={Y(0) - Y(d.valor)} rx={3} fill={AZUL} fillOpacity={top ? 1 : 0.35}>
                <title>{`${d.etiqueta}: ${pesos(d.valor)}`}</title>
              </rect>
            )}
            <text
              x={x + barra / 2}
              y={H - 7}
              fontSize={11}
              textAnchor="middle"
              style={top ? { fill: AZUL, fontWeight: 700 } : { fill: GRIS, opacity: d.valor === 0 ? 0.5 : 1 }}
            >
              {d.etiqueta}
            </text>
            {top && (
              <text x={x + barra / 2} y={Y(d.valor) - 6} fontSize={11} textAnchor="middle" style={{ fill: "#15181f", fontWeight: 700 }}>
                {corto(d.valor)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
