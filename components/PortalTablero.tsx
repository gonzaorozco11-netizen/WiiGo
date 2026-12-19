"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  beneficiosHasta,
  loQueNoTiene,
  planesPorEncima,
  ETIQUETA_PLAN,
  INICIAL_PLAN,
  PITCH_PLAN,
  SUMA_EL_PLAN,
  type PlanMarca,
} from "@/lib/planesMarca";
import { pedirCambioDePlan } from "@/app/portal/cambios/actions";
import {
  lineasVentaPortal,
  type ResumenPortal,
  type VentaDelDia,
  type OrdenPortal,
  type PagoPortal,
  type CanonPendiente,
  type LiquidacionPortal,
  type AnalisisPortal,
  type GoldPortal,
  type GananciaRealPortal,
  type DetalleMesPortal,
  type LineaVentaMarca,
} from "@/app/portal/actions";
import { finalDelRenglon } from "@/lib/recepcionDiferencias";
import PortalDetalleLiquidacion from "@/components/PortalDetalleLiquidacion";
import { ETIQUETA_RETENCION, ETIQUETA_RETENCION_CORTA } from "@/lib/margenMarca";

// Tablero del portal de marcas.
//
// Es un componente de cliente por dos razones: las animaciones de entrada, y
// el explorador de ventas con filtro de fecha (pide datos nuevos al servidor
// según lo que la marca elija). El resto de los datos ya viene calculado del
// servidor — acá no se decide qué puede ver la marca, eso se resolvió antes.

/**
 * En qué quedó un renglón, en una sola etiqueta.
 *
 * Misma función que Reponer → Mis envíos (`finalDelRenglon`), vocabulario de
 * pill en vez de chip. Acá va sin la explicación de abajo a propósito: esto es
 * el resumen del último envío y tiene el link al detalle justo debajo. Lo que
 * NO puede pasar es que las dos pantallas digan cosas distintas del mismo
 * renglón — antes el Tablero decía «Faltan 6» mientras Mis envíos explicaba
 * que habían vuelto dañadas con su repartidor.
 */
function FinalCorto({
  l,
}: {
  l: { solicitada: number; recibida: number; diferencia: number; resolucion: string | null };
}) {
  const final = finalDelRenglon({
    solicitada: l.solicitada,
    recibida: l.recibida,
    resolucion: l.resolucion,
  });
  if (final === "COMPLETO") return <span className="pill ok">Completo</span>;
  if (final === "FALTO")
    return <span className="pill critico">Faltaron {l.solicitada - l.recibida}</span>;
  if (final === "SOBRO_SE_QUEDA")
    return <span className="pill ok">Sobraron {l.diferencia}, se quedaron</span>;
  if (final === "SOBRO_A_DEVOLVER")
    return <span className="pill aviso">Sobraron {l.diferencia}, a devolver</span>;
  return <span className="pill aviso">Sobraron {l.diferencia}</span>;
}

// Con centavos en todo el Tablero (Gonzalo, 17/11): la marca ve lo mismo, al
// centavo, que en el detalle de la liquidación.
function pesos(v: number) {
  return v.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pesosOGuion(v: number) {
  return v > 0 ? `-$${pesos(v)}` : "—";
}

// Con dos decimales, igual que la pantalla de Liquidaciones: son montos que
// salen de aplicar un porcentaje, y redondeados a pesos enteros dos números
// que deberían coincidir centavo a centavo pueden diferir en $1.
function pesosDec(v: number) {
  return v.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pesosDecOGuion(v: number) {
  return v > 0 ? `-$${pesosDec(v)}` : "—";
}

function inicioSemana(hoyISO: string) {
  const d = new Date(`${hoyISO}T12:00:00Z`);
  const diaSemana = d.getUTCDay(); // 0=domingo … 6=sábado
  const offset = diaSemana === 0 ? 6 : diaSemana - 1; // días desde el lunes
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

function inicioMesISO(hoyISO: string) {
  return `${hoyISO.slice(0, 7)}-01`;
}

function fechaCorta(iso: string | null) {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function nombreMes(iso: string) {
  return MESES[Number(iso.slice(5, 7)) - 1] ?? "";
}

/**
 * Gráfico de ventas del mes: área con la serie de este mes y una línea
 * punteada con la del anterior, de referencia.
 *
 * Se dibuja a mano en SVG en vez de traer una librería de gráficos: son dos
 * series y así el bundle no crece ni un kilobyte.
 */
function GraficoMes({ serie, serieAnterior }: { serie: number[]; serieAnterior: number[] }) {
  const ANCHO = 480;
  const ALTO = 150;
  const maximo = Math.max(1, ...serie, ...serieAnterior);

  function puntos(datos: number[]) {
    if (datos.length === 0) return "";
    // Acumulado: lo que importa es cómo viene creciendo el mes, no el ruido
    // diario. Es también lo que hace legible la comparación entre meses.
    let suma = 0;
    const acumulado = datos.map((d) => (suma += d));
    const tope = Math.max(1, acumulado[acumulado.length - 1], serieAnterior.reduce((a, b) => a + b, 0));
    const paso = datos.length > 1 ? ANCHO / (datos.length - 1) : ANCHO;
    return acumulado
      .map((v, i) => `${(i * paso).toFixed(1)},${(ALTO - 18 - (v / tope) * (ALTO - 34)).toFixed(1)}`)
      .join(" L");
  }

  const camino = puntos(serie);
  const caminoPrevio = puntos(serieAnterior);
  if (!camino) return <p className="vacio">Todavía no hay ventas este mes.</p>;

  const ultimo = camino.split(" L").pop()!.split(",");

  return (
    <>
      <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} width="100%" height={ALTO} role="img" aria-label="Ventas acumuladas del mes">
        <defs>
          <linearGradient id="g-area-portal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a8b49a" stopOpacity=".55" />
            <stop offset="100%" stopColor="#a8b49a" stopOpacity="0" />
          </linearGradient>
        </defs>
        {caminoPrevio && (
          <path d={`M${caminoPrevio}`} fill="none" stroke="#d2d9c8" strokeWidth="1.5" strokeDasharray="3 4" />
        )}
        <path className="area-mes" d={`M${camino} L${ANCHO},${ALTO} L0,${ALTO} Z`} fill="url(#g-area-portal)" />
        <path
          className="linea-mes"
          d={`M${camino}`}
          fill="none"
          stroke="#6d8058"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle className="punta-mes" cx={ultimo[0]} cy={ultimo[1]} r="4.5" fill="#6d8058" />
        <circle className="punta-mes" cx={ultimo[0]} cy={ultimo[1]} r="9.5" fill="#6d8058" opacity=".18" />
      </svg>
      <div className="leyenda">
        <span><i className="llave" style={{ background: "#6d8058" }} /> Este mes</span>
        <span><i className="llave" style={{ background: "#d2d9c8" }} /> Mes anterior</span>
      </div>
    </>
  );
}


/** Barras de unidades por hora. La hora pico va en ocre. */
function GraficoHoras({ datos, pico }: { datos: { hora: number; unidades: number }[]; pico: number | null }) {
  const ANCHO = 480;
  const ALTO = 160;
  const maximo = Math.max(1, ...datos.map((d) => d.unidades));
  const ancho = Math.max(8, Math.min(30, ANCHO / datos.length - 8));
  const paso = ANCHO / datos.length;

  return (
    <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} width="100%" height={ALTO} role="img" aria-label="Ventas por hora">
      <g>
        {datos.map((d) => {
          const alto = Math.max(3, (d.unidades / maximo) * (ALTO - 46));
          return (
            <rect
              key={d.hora}
              className="barra-hora"
              x={d.hora * 0 + datos.indexOf(d) * paso + (paso - ancho) / 2}
              y={ALTO - 28 - alto}
              width={ancho}
              height={alto}
              rx="5"
              fill={d.hora === pico ? "#bd8f3e" : "#a8b49a"}
            />
          );
        })}
      </g>
      <g fill="#8d9587" fontSize="10">
        {datos.map((d, i) =>
          i === 0 || i === datos.length - 1 || d.hora === pico ? (
            <text key={d.hora} x={i * paso + paso / 2} y={ALTO - 10} textAnchor="middle">
              {d.hora}
            </text>
          ) : null
        )}
      </g>
    </svg>
  );
}

/** En el gráfico va abreviado por el ancho; en una frase se lee entero. */
const DIA_ENTERO: Record<string, string> = {
  Lun: "lunes",
  Mar: "martes",
  Mié: "miércoles",
  Jue: "jueves",
  Vie: "viernes",
  Sáb: "sábado",
  Dom: "domingo",
};

/**
 * Las ventas por día de la semana.
 *
 * Siete barras fijas y no solo los días con ventas: un domingo en cero es un
 * dato —el local no abre, o nadie viene— y si la barra desapareciera se leería
 * como que la semana tiene seis días.
 */
function GraficoDias({ datos, pico }: { datos: { dia: string; unidades: number }[]; pico: string | null }) {
  const ANCHO = 480;
  const ALTO = 160;
  const maximo = Math.max(1, ...datos.map((d) => d.unidades));
  const paso = ANCHO / Math.max(1, datos.length);
  const ancho = Math.min(42, paso - 12);

  return (
    <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} width="100%" height={ALTO} role="img" aria-label="Ventas por día de la semana">
      <g>
        {datos.map((d, i) => {
          const alto = Math.max(3, (d.unidades / maximo) * (ALTO - 56));
          return (
            <g key={d.dia}>
              {d.unidades > 0 && (
                <text
                  x={i * paso + paso / 2}
                  y={ALTO - 34 - alto}
                  textAnchor="middle"
                  fill={d.dia === pico ? "#2a2f26" : "#8d9587"}
                  fontSize="10.5"
                  fontWeight={d.dia === pico ? 700 : 400}
                >
                  {d.unidades}
                </text>
              )}
              <rect
                x={i * paso + (paso - ancho) / 2}
                y={ALTO - 28 - alto}
                width={ancho}
                height={alto}
                rx="5"
                fill={d.dia === pico ? "#bd8f3e" : "#a8b49a"}
              />
            </g>
          );
        })}
      </g>
      <g fontSize="10">
        {datos.map((d, i) => (
          <text
            key={d.dia}
            x={i * paso + paso / 2}
            y={ALTO - 10}
            textAnchor="middle"
            fill={d.dia === pico ? "#2a2f26" : "#8d9587"}
            fontWeight={d.dia === pico ? 700 : 400}
          >
            {d.dia}
          </text>
        ))}
      </g>
    </svg>
  );
}

function Donut({ porcentaje }: { porcentaje: number }) {
  const CIRC = 301; // 2·π·48
  const trozo = Math.max(0, Math.min(100, porcentaje)) * (CIRC / 100);
  return (
    <svg viewBox="0 0 120 120" width="122" height="122" role="img" aria-label="Medios de pago">
      <circle cx="60" cy="60" r="48" fill="none" stroke="#eef1ea" strokeWidth="16" />
      <circle
        className="arco"
        cx="60" cy="60" r="48" fill="none" stroke="#6d8058" strokeWidth="16"
        strokeDasharray={`${trozo.toFixed(1)} ${CIRC}`}
        strokeLinecap="round" transform="rotate(-90 60 60)"
      />
      <text x="60" y="63" textAnchor="middle" fill="#2a2f26" fontSize="19" fontWeight="600">
        {Math.round(porcentaje)}%
      </text>
    </svg>
  );
}

export default function PortalTablero({
  resumen,
  ventasHoy,
  ordenes,
  pagos,
  liquidaciones,
  ganancia,
  detalle,
  analisis,
  gold,
  conGold,
  puedeVerMas,
  plan,
  ofertasMuestras,
}: {
  /** «Ofertas y muestras» con lo que está por vencer (19/12): va antes de las ventas de hoy. */
  ofertasMuestras?: React.ReactNode;
  resumen: ResumenPortal;
  ventasHoy: VentaDelDia[];
  ordenes: OrdenPortal[];
  pagos: { pagos: PagoPortal[]; total: number; canon: CanonPendiente | null };
  liquidaciones: LiquidacionPortal[];
  ganancia: GananciaRealPortal | null;
  /** Solo llega con plan Metal o superior; en Bronce viene vacío. */
  detalle: DetalleMesPortal;
  /** Solo llega con plan Metal o superior; en Bronce viene null. */
  analisis: AnalisisPortal | null;
  /** Llega desde Metal: la proyección del mes es de Silver. En Bronze, null. */
  gold: GoldPortal | null;
  /** Lo que de verdad es de Gold: el benchmark, las horas y las ideas. */
  conGold: boolean;
  puedeVerMas: boolean;
  /** Para el bloque "Tu plan": qué ve hoy y qué le falta. */
  plan: PlanMarca;
}) {
  const raiz = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // ===== Siempre actualizado =====
  // `router.refresh()` vuelve a correr la carga del servidor (page.tsx) y le
  // manda a este componente props frescas — hero, KPIs, "Ventas de hoy",
  // reposición, pagos, liquidaciones, alertas — sin recargar la página ni
  // perder lo que la marca esté mirando en "Tus ventas" (esa sección tiene
  // su propio estado, independiente de estas props).
  //
  // No es empuje en tiempo real (para eso haría falta Supabase Realtime, que
  // obliga a exponer una clave al navegador y a proteger la tabla con Row
  // Level Security): es una actualización automática cada 3 segundos, más un
  // refresco apenas la marca vuelve a la pestaña después de estar en otra.
  // A esa frecuencia se siente instantáneo sin tocar la seguridad de la base.
  //
  // Para que esto traiga datos frescos de verdad, el cliente de Supabase
  // pide `cache: "no-store"` en cada consulta (ver lib/supabase.ts). Sin
  // eso, Next servía la respuesta cacheada y el refresco devolvía siempre
  // lo mismo.
  // 21/11: era cada 3 segundos, también con la pestaña escondida. Con una marca con
  // el portal abierto todo el día eran más de mil recargas por hora de la página
  // entera, y la base pasó su tope de datos del mes en dos días (Supabase avisó que
  // corta el 13/12). Ahora cada 60 s y solo si la pestaña está a la vista; al volver
  // a la pestaña, se refresca en el momento.
  useEffect(() => {
    const intervalo = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    function alVolver() {
      if (document.visibilityState === "visible") router.refresh();
    }
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [router]);

  // ===== Aviso de venta nueva =====
  // "Ventas de hoy" no tiene número de venta (a propósito, ver el tipo
  // VentaDelDia): para saber qué renglón es nuevo entre un refresco y el
  // siguiente se arma una clave con lo que sí tiene cada uno. No hace falta
  // que sea un id real — alcanza con que dos ventas iguales en todo (hora,
  // producto, cantidad, importe) sean rarísimas el mismo día.
  const [avisoVenta, setAvisoVenta] = useState<{ cantidad: number; detalle: string; monto: number } | null>(null);
  const [kpiPulso, setKpiPulso] = useState(false);
  const ventasHoyPrevia = useRef(ventasHoy);
  const avisoTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const clave = (v: VentaDelDia) => `${v.hora}|${v.producto}|${v.cantidad}|${v.monto}`;
    const antes = new Set(ventasHoyPrevia.current.map(clave));
    // Las anuladas no se festejan.
    const nuevas = ventasHoy.filter((v) => !v.anulada && !antes.has(clave(v)));
    ventasHoyPrevia.current = ventasHoy;
    if (nuevas.length === 0) return;

    avisoTimers.current.forEach(clearTimeout);
    avisoTimers.current = [];

    const monto = nuevas.reduce((a, v) => a + v.monto, 0);
    setAvisoVenta({
      cantidad: nuevas.length,
      detalle: nuevas.length === 1 ? nuevas[0].producto : `${nuevas.length} productos`,
      monto,
    });
    setKpiPulso(true);
    avisoTimers.current.push(
      setTimeout(() => setAvisoVenta(null), 5000),
      setTimeout(() => setKpiPulso(false), 1200)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ventasHoy]);

  useEffect(() => () => avisoTimers.current.forEach(clearTimeout), []);

  // ===== Explorador de ventas: Hoy / Semana / Mes / rango a medida =====
  // Local a esta sección — el resto del tablero ("Lo que te queda",
  // "Cuánto te queda por producto") sigue fijo al mes en curso, calculado ya
  // en el servidor. Acá se pide un rango nuevo recién cuando la marca lo
  // elige, para no gastar una consulta de más en cada carga de la página.
  const hoyISO = resumen.hastaISO;
  const [preset, setPreset] = useState<"HOY" | "SEMANA" | "MES" | "PERSONALIZADO">("MES");
  const [desdeVentas, setDesdeVentas] = useState(inicioMesISO(hoyISO));
  const [hastaVentas, setHastaVentas] = useState(hoyISO);
  const [busquedaVentas, setBusquedaVentas] = useState("");
  const [medioVentas, setMedioVentas] = useState("TODOS");
  // La liquidación abierta en el detalle (id null = el mes en curso).
  const [liqAbierta, setLiqAbierta] = useState<{ id: string | null } | null>(null);
  const [lineasVentas, setLineasVentas] = useState<LineaVentaMarca[]>(detalle.porVenta);
  const [totalLineasVentas, setTotalLineasVentas] = useState(detalle.totalLineas);
  const [cargandoVentas, setCargandoVentas] = useState(false);
  const pedidoVentas = useRef(0);

  function elegirPreset(p: "HOY" | "SEMANA" | "MES") {
    setPreset(p);
    const desde = p === "HOY" ? hoyISO : p === "SEMANA" ? inicioSemana(hoyISO) : inicioMesISO(hoyISO);
    setDesdeVentas(desde);
    setHastaVentas(hoyISO);
  }

  useEffect(() => {
    function pedir(mostrarCargando: boolean) {
      const idPedido = ++pedidoVentas.current;
      if (mostrarCargando) setCargandoVentas(true);
      lineasVentaPortal(desdeVentas, hastaVentas)
        .then((r) => {
          if (idPedido !== pedidoVentas.current) return; // llegó una respuesta vieja, se descarta
          setLineasVentas(r.lineas);
          setTotalLineasVentas(r.total);
        })
        .catch(() => {
          if (idPedido !== pedidoVentas.current) return;
          setLineasVentas([]);
          setTotalLineasVentas(0);
        })
        .finally(() => {
          if (idPedido === pedidoVentas.current) setCargandoVentas(false);
        });
    }

    // El primer valor (mes en curso) ya vino calculado del servidor — no
    // hace falta volver a pedirlo apenas se monta el componente. Si la marca
    // cambió el filtro, sí se pide de una y se muestra "Cargando...".
    const esElValorInicial = preset === "MES" && desdeVentas === inicioMesISO(hoyISO) && hastaVentas === hoyISO;
    if (!esElValorInicial) pedir(true);

    // Se actualiza sola cada 60 segundos (era 3: ver arriba, 21/11), para el
    // período que esté elegido y solo con la pestaña a la vista — sin mostrar
    // "Cargando..." para no interrumpir a quien está mirando la tabla.
    const intervalo = setInterval(() => {
      if (document.visibilityState === "visible") pedir(false);
    }, 60_000);
    return () => clearInterval(intervalo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desdeVentas, hastaVentas]);

  const lineasVentasFiltradas = useMemo(() => {
    const texto = busquedaVentas.trim().toLowerCase();
    return lineasVentas.filter((l) => {
      // La etiqueta es "QR · Débito", "Posnet · Crédito"…: se filtra por dónde pagó.
      if (medioVentas !== "TODOS" && !(l.medioPago === medioVentas || l.medioPago.startsWith(`${medioVentas} ·`) || (medioVentas === "QR" && l.medioPago === "Mercado Pago"))) return false;
      if (texto && !l.producto.toLowerCase().includes(texto)) return false;
      return true;
    });
  }, [lineasVentas, busquedaVentas, medioVentas]);

  // Cada bloque arranca su animación cuando entra en pantalla, no todos al
  // cargar: así, mientras se baja, siempre hay algo construyéndose.
  useEffect(() => {
    const nodo = raiz.current;
    if (!nodo) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    nodo.classList.add("js-anim");

    const linea = nodo.querySelector<SVGPathElement>(".linea-mes");
    let largo = 0;
    if (linea && typeof linea.getTotalLength === "function") {
      largo = linea.getTotalLength();
      linea.style.strokeDasharray = String(largo);
      linea.style.strokeDashoffset = String(largo);
    }

    const arcos = Array.from(nodo.querySelectorAll<SVGCircleElement>(".arco"));
    const dashFinal = new Map<SVGCircleElement, string>();
    arcos.forEach((c) => {
      const d = c.getAttribute("stroke-dasharray") ?? "";
      dashFinal.set(c, d);
      c.setAttribute("stroke-dasharray", `0 ${d.split(" ")[1] ?? "301"}`);
    });

    const HIJOS =
      ".nov, .venta, .pago, .orden, .liq li, .accion, .alertas li, .rank li, .idea, .suc-item, .tabla-producto tbody tr, .linea-venta";
    const obs = new IntersectionObserver(
      (entradas) => {
        entradas.forEach((e) => {
          if (!e.isIntersecting) return;
          const b = e.target as HTMLElement;
          b.classList.add("en-vista");

          // Tope al desfasaje: con una lista larga (hasta 150 líneas de
          // venta), escalonar cada una demoraría minutos en terminar. Las
          // primeras 15 entran una tras otra; el resto, todas juntas apenas
          // después — se sigue viendo "construido", sin la espera absurda.
          b.querySelectorAll<HTMLElement>(HIJOS).forEach((h, i) => {
            h.style.transitionDelay = `${Math.min(i, 15) * 70}ms`;
          });
          const l = b.querySelector<SVGPathElement>(".linea-mes");
          if (l) l.style.strokeDashoffset = "0";
          b.querySelectorAll<SVGCircleElement>(".arco").forEach((c, i) => {
            setTimeout(() => c.setAttribute("stroke-dasharray", dashFinal.get(c) ?? ""), 120 + i * 260);
          });

          obs.unobserve(b);
        });
      },
      { threshold: 0.18, rootMargin: "0px 0px -40px 0px" }
    );

    nodo.querySelectorAll(".novedades, .hero, .kpi, .modulo, .upsell").forEach((b) => obs.observe(b));
    return () => obs.disconnect();
  }, []);

  const variacion =
    resumen.mesAnteriorBruto > 0
      ? ((resumen.mes.bruto - resumen.mesAnteriorBruto) / resumen.mesAnteriorBruto) * 100
      : null;
  const principal = resumen.porMedioPago[0];
  const totalHoy = ventasHoy.filter((v) => !v.anulada).reduce((a, v) => a + v.monto, 0);

  const porProducto = detalle.porProducto;

  return (
    <div className="portal-lienzo" ref={raiz}>
      {avisoVenta && (
        <div className="aviso-venta" role="status">
          <span className="ico">🎉</span>
          <span>
            <span className="t">
              {avisoVenta.cantidad === 1 ? "¡Tenés una venta nueva!" : `¡Tenés ${avisoVenta.cantidad} ventas nuevas!`}
            </span>
            <span className="d">
              {avisoVenta.detalle} — <span className="m mono">${pesos(avisoVenta.monto)}</span>
            </span>
          </span>
        </div>
      )}

      {/* ===== EL CANON A PAGAR (20/11) =====
          Desde que se carga (el 25) hasta que Gonzalo registra el pago. Lo de
          noviembre se paga del 1 al 5 de diciembre, lo de diciembre en enero… */}
      {pagos.canon && (
        <div className={`aviso-canon${pagos.canon.vencido ? " vencido" : ""}`} role="status">
          <span className="ico" aria-hidden="true">🗓️</span>
          <span>
            <span className="t">
              {pagos.canon.concepto.replace(/ \(.*\)$/, "")}: <span className="mono">${pesos(pagos.canon.debe)}</span> (IVA incluido)
            </span>
            <span className="d">{pagos.canon.texto} Pedile a Gonzalo los datos para transferir.</span>
          </span>
        </div>
      )}

      {/* ===== HERO ===== */}
      <section className="hero">
        <div>
          <p className="rotulo">Vendido en {nombreMes(resumen.hastaISO)}</p>
          <p className="cifra-xl mono">${pesos(resumen.mes.bruto)}</p>
          {variacion !== null && (
            <span className={`delta ${variacion >= 0 ? "sube" : "baja"}`}>
              {variacion >= 0 ? "↑" : "↓"} {Math.abs(variacion).toFixed(1)}% vs. el mes pasado
            </span>
          )}
          {gold?.proyeccion ? (
            <p className="pie">
              Al ritmo actual cerrás el mes en <b>${pesos(Math.round(gold.proyeccion))}</b>.
            </p>
          ) : null}
          <p className="pie" style={{ color: "var(--texto-3)" }}>
            {resumen.mes.unidades} unidades · {resumen.mes.operaciones} pedidos
          </p>
          <p className="pie" style={{ fontSize: 12, color: "var(--texto-3)" }}>
            “Vendido” es el precio final que pagó el cliente, con IVA incluido — la base sobre la que se calcula
            la comisión.
          </p>
        </div>
        <div>
          <GraficoMes serie={resumen.serieMes} serieAnterior={resumen.serieMesAnterior} />
        </div>
      </section>

      {/* ===== KPIs ===== */}
      <section className="kpis">
        <div className="kpi destacado">
          <p className="et">Te queda a cobrar</p>
          <p className="cifra mono">${pesos(resumen.mes.neto)}</p>
          <p className="sub">Después de ${pesos(resumen.mes.royalty)} de comisión</p>
        </div>
        <div className={`kpi${kpiPulso ? " pulso" : ""}`}>
          <p className="et">Vendido hoy</p>
          <p className="cifra mono">${pesos(resumen.hoy.bruto)}</p>
          <p className="sub">
            {resumen.hoy.operaciones} pedido{resumen.hoy.operaciones === 1 ? "" : "s"} · {resumen.hoy.unidades} unidades
          </p>
        </div>
        <div className="kpi">
          <p className="et">Ticket promedio</p>
          <p className="cifra mono">${pesos(resumen.ticketPromedio)}</p>
          <p className="sub">{resumen.mes.operaciones} pedidos en el mes</p>
        </div>
        <div className="kpi">
          <p className="et">Unidades vendidas</p>
          <p className="cifra mono">{resumen.mes.unidades}</p>
          <p className="sub">en el mes</p>
        </div>
      </section>

      {/* ===== LO QUE TE QUEDA ===== */}
      {ganancia && (
        <section className="modulo">
          <div className="modulo-cab">
            <h2>Lo que te queda este mes</h2>
            <p className="desc">Cada deducción por separado — nada mezclado en un solo número</p>
          </div>
          <ul className="cuenta">
            <li>
              <span className="k">Vendido este mes</span>
              <span className="v mono">${pesos(ganancia.bruto)}</span>
            </li>
            <li>
              <span className="k">Comisión WiiGo</span>
              <span className="v resta mono">-${pesos(ganancia.comisionWiigo)}</span>
            </li>
            {ganancia.ivaComision > 0 && (
              <li>
                <span className="k">IVA sobre comisión</span>
                <span className="v resta mono">-${pesos(ganancia.ivaComision)}</span>
              </li>
            )}
            {ganancia.comisionMp > 0 && (
              <li>
                <span className="k">Comisión Mercado Pago</span>
                <span className="v resta mono">-${pesos(ganancia.comisionMp)}</span>
              </li>
            )}
            {ganancia.sircreb > 0 && (
              <li>
                <span className="k">{ETIQUETA_RETENCION}</span>
                <span className="v resta mono">-${pesos(ganancia.sircreb)}</span>
              </li>
            )}
            {ganancia.impCreditos > 0 && (
              <li>
                <span className="k">Impuesto a los Créditos y Débitos</span>
                <span className="v resta mono">-${pesos(ganancia.impCreditos)}</span>
              </li>
            )}
            {ganancia.impDebitos > 0 && (
              <li>
                <span className="k">Impuesto a los Débitos</span>
                <span className="v resta mono">-${pesos(ganancia.impDebitos)}</span>
              </li>
            )}
            {ganancia.programaProfesionales > 0 && (
              <li>
                <span className="k">Programa de profesionales (descuento al paciente + profesional)</span>
                <span className="v resta mono">-${pesos(ganancia.programaProfesionales)}</span>
              </li>
            )}
            <li>
              <span className="k">Neto a cobrar</span>
              <span className="v mono">${pesos(ganancia.netoTrasComision)}</span>
            </li>
            {/* El canon y los cargos no se restan acá (Gonzalo, 18/12): se pagan aparte
                y se ven en Mi situación. Acá solo lo que sale de sus ventas. */}
            <li className="final">
              <span className="k">Te queda en el bolsillo</span>
              <span className="v mono">${pesos(ganancia.netoTrasComision)}</span>
            </li>
          </ul>
          <p className="desc" style={{ marginTop: 12 }}>
            No incluye tus propios costos (fabricación, compra, envíos) ni tu canon, que se paga aparte y lo ves en Mi situación.
          </p>
        </section>
      )}

      {ofertasMuestras}

      {/* ===== VENTAS DE HOY ===== */}
      <section className="modulo">
        <div className="ventas-cab">
          <div>
            <h2>Ventas de hoy</h2>
            <p className="desc">Se actualiza sola con cada venta</p>
          </div>
          <span className="ventas-total">
            {ventasHoy.filter((v) => !v.anulada).length} movimientos · <b className="mono">${pesos(totalHoy)}</b>
          </span>
        </div>

        {ventasHoy.length === 0 ? (
          <p className="vacio">Todavía no se vendió nada tuyo hoy.</p>
        ) : (
          <>
            {ventasHoy.map((v, i) => (
              <div key={i} className={`venta${v.anulada ? " anulada" : ""}`} style={i === 0 ? { borderTop: 0, paddingTop: 0 } : undefined}>
                <span className="hora mono">{v.hora}</span>
                <span>
                  <span className="prod">{v.producto}</span>
                  <span className="cant">
                    {" "}· {v.cantidad} × ${pesos(v.precioUnitario)}
                    {v.anulada ? " — anulada" : ""}
                  </span>
                </span>
                <span className="medio">{v.medio}</span>
                <span className="imp mono">${pesos(v.monto)}</span>
              </div>
            ))}
            <p className="aviso-privacidad">
              Se muestran solo tus productos. Si el cliente se llevó además algo de otra marca, eso no aparece acá.
              Las ventas anuladas quedan a la vista, tachadas, y no suman al total.
            </p>
          </>
        )}
      </section>

      {/* «Cómo rendís frente al resto» (comparación con las otras marcas) se
          sacó del Tablero el 17/11: lo pidió Gonzalo. El cálculo sigue en
          gold.benchmark por si se quiere volver a mostrar. */}

      {/* ===== POR HORA + POR DÍA (Gold) =====
          Juntos y no en pantallas distintas: son la misma pregunta partida en
          dos. La hora dice a qué rato conviene estar, el día dice cuál, y una
          promo se decide con las dos a la vez. */}
      {conGold && gold && gold.porHora.length > 0 && (
        <div className="fila-2">
          <section className="modulo">
            <div className="modulo-cab">
              <h2>A qué hora se vende lo tuyo</h2>
              <p className="desc">Unidades por hora, últimas 8 semanas</p>
            </div>
            <GraficoHoras datos={gold.porHora} pico={gold.horaPico} />
            {gold.horaPico !== null && (
              <p className="desc" style={{ marginTop: 8 }}>
                Tu pico es a las <b style={{ color: "var(--ocre)" }}>{gold.horaPico} h</b>.
              </p>
            )}
          </section>

          <section className="modulo">
            <div className="modulo-cab">
              <h2>Qué día se vende lo tuyo</h2>
              <p className="desc">Unidades por día de la semana, últimas 8 semanas</p>
            </div>
            <GraficoDias datos={gold.porDia} pico={gold.diaPico} />
            {gold.diaPico && (
              <p className="desc" style={{ marginTop: 8 }}>
                Tu mejor día es el <b style={{ color: "var(--ocre)" }}>{DIA_ENTERO[gold.diaPico] ?? gold.diaPico}</b>.
                Si vas a hacer una promo o una degustación, es ese.
              </p>
            )}
          </section>
        </div>
      )}

      {/* ===== SUCURSALES (Gold) ===== */}
      {conGold && gold && (
        <div className="fila-2">
          {gold.porSucursal.length > 1 && (
            <section className="modulo">
              <div className="modulo-cab">
                <h2>Por sucursal</h2>
                <p className="desc">Dónde se mueve tu marca este mes</p>
              </div>
              <div className="suc">
                {gold.porSucursal.map((s) => (
                  <div key={s.local} className="suc-item">
                    <span>
                      <span className="n">{s.local}</span>
                      <span className="p">
                        {s.porcentaje.toFixed(0)}% de tus ventas · {s.unidades} unidades
                      </span>
                    </span>
                    <span className="v mono">${pesos(s.monto)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ===== PARA HACER (Metal) ===== */}
      {analisis && analisis.acciones.length > 0 && (
        <section className="modulo">
          <div className="modulo-cab">
            <h2>Para hacer esta semana</h2>
            <p className="desc">Ordenado por lo que más te cuesta si no lo hacés</p>
          </div>
          <ul className="acciones">
            {analisis.acciones.map((a, i) => (
              <li
                key={i}
                className={`accion ${a.nivel === "URGENTE" ? "urgente" : a.nivel === "MEDIA" ? "media" : "buena"}`}
              >
                <span className="marca-ico">{a.icono}</span>
                <span>
                  <span className="t">{a.titulo}</span>
                  <span className="d">{a.detalle}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ===== TUS VENTAS, CON DEDUCCIONES — explorador (Metal) ===== */}
      {porProducto.length > 0 && (
        <section className="modulo">
          <div className="modulo-cab">
            <h2>Tus ventas</h2>
            <p className="desc">
              Cada fila es un producto tuyo real dentro de una venta real, con la misma deducción que calcula la
              liquidación. Sin el número de venta: con la fecha y la hora alcanza para identificarla si hace falta
              un reclamo.
            </p>
          </div>

          <div className="filtro-barra">
            <div className="filtro-botones">
              {(["HOY", "SEMANA", "MES"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`filtro-boton${preset === p ? " activo" : ""}`}
                  onClick={() => elegirPreset(p)}
                >
                  {p === "HOY" ? "Hoy" : p === "SEMANA" ? "Esta semana" : "Este mes"}
                </button>
              ))}
            </div>

            <div className="filtro-fechas">
              <label>
                Desde
                <input
                  type="date"
                  value={desdeVentas}
                  max={hastaVentas}
                  onChange={(e) => {
                    setPreset("PERSONALIZADO");
                    setDesdeVentas(e.target.value);
                  }}
                />
              </label>
              <label>
                Hasta
                <input
                  type="date"
                  value={hastaVentas}
                  min={desdeVentas}
                  max={hoyISO}
                  onChange={(e) => {
                    setPreset("PERSONALIZADO");
                    setHastaVentas(e.target.value);
                  }}
                />
              </label>
            </div>

            <input
              type="search"
              className="filtro-busqueda"
              placeholder="Buscar por producto…"
              value={busquedaVentas}
              onChange={(e) => setBusquedaVentas(e.target.value)}
            />

            <select className="filtro-select" value={medioVentas} onChange={(e) => setMedioVentas(e.target.value)}>
              <option value="TODOS">Todos los pagos</option>
              <option value="Efectivo">Efectivo</option>
              <option value="QR">QR de Mercado Pago</option>
              <option value="Posnet">Posnet</option>
              <option value="Transferencia">Transferencia</option>
            </select>
          </div>

          {cargandoVentas ? (
            <p className="vacio">Cargando…</p>
          ) : lineasVentasFiltradas.length === 0 ? (
            <p className="vacio">
              {lineasVentas.length === 0 ? "No hubo ventas tuyas en ese período." : "Ninguna venta coincide con el filtro."}
            </p>
          ) : (
            <div className="tabla-scroll">
              <table className="tabla-producto">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Hora</th>
                    <th>Producto</th>
                    <th>Cant.</th>
                    <th>Pago</th>
                    <th>Venta Bruta</th>
                    <th>Comisión WiiGo</th>
                    <th>IVA s/comisión</th>
                    <th>Imp. créd.</th>
                    <th>Fee MP</th>
                    {/* Corta porque es un encabezado de columna. Mismo
                        concepto que ETIQUETA_RETENCION — ver margenMarca.ts. */}
                    <th>{ETIQUETA_RETENCION_CORTA}</th>
                    <th>Imp. déb.</th>
                    <th title="Descuento al paciente + lo que sumó la profesional">Prog. prof.</th>
                    <th>Neto a rendir</th>
                    <th>%</th>
                  </tr>
                </thead>
                <tbody>
                  {lineasVentasFiltradas.map((l, i) => {
                    const porcentaje = l.bruto > 0 ? (l.neto / l.bruto) * 100 : 0;
                    return (
                      <tr key={i}>
                        <td className="mono">{fechaCorta(l.fecha)}</td>
                        <td className="mono">{l.hora}</td>
                        <td>{l.producto}</td>
                        <td className="mono">{l.cantidad}</td>
                        <td>{l.medioPago}</td>
                        <td className="mono">${pesosDec(l.bruto)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.comisionWiigo)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.ivaComision)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.impCreditos)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.comisionMp)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.sircreb)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.impDebitos)}</td>
                        <td className="mono resta">{pesosDecOGuion(l.programaProfesionales)}</td>
                        <td className="mono">${pesosDec(l.neto)}</td>
                        <td>
                          <span className={`pct${porcentaje < 70 ? " bajo" : ""}`}>{porcentaje.toFixed(0)}%</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalLineasVentas > lineasVentas.length && (
            <p className="desc" style={{ marginTop: 12 }}>
              Mostrando las últimas {lineasVentas.length} de {totalLineasVentas} líneas de ese período.
            </p>
          )}
        </section>
      )}

      {/* ===== RANKING + ALERTAS (Metal) ===== */}
      {analisis && (
        <div className="fila-2">
          <section className="modulo">
            <div className="modulo-cab">
              <h2>Tus productos que más facturan</h2>
              <p className="desc">Por monto vendido en el mes</p>
            </div>
            {analisis.ranking.length === 0 ? (
              <p className="vacio">Todavía no hay ventas este mes.</p>
            ) : (
              <ul className="rank">
                {analisis.ranking.map((p, i) => (
                  <li key={i}>
                    <span className="pos mono">{String(i + 1).padStart(2, "0")}</span>
                    <span>
                      <span className="nom">{p.producto}</span>
                      <span className="barra">
                        <i
                          style={
                            {
                              width: `${(p.monto / analisis.ranking[0].monto) * 100}%`,
                              "--w": `${(p.monto / analisis.ranking[0].monto) * 100}%`,
                            } as React.CSSProperties
                          }
                        />
                      </span>
                    </span>
                    <span className="val mono">
                      ${pesos(p.monto)}
                      <span className="u">{p.unidades} u.</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="modulo">
            <div className="modulo-cab">
              <h2>Requiere tu atención</h2>
              <p className="desc">Stock por agotarse y productos frenados</p>
            </div>
            {analisis.alertas.length === 0 ? (
              <p className="vacio">Todo en orden: no hay stock crítico ni productos frenados.</p>
            ) : (
              <ul className="alertas">
                {analisis.alertas.map((a, i) => (
                  <li key={i}>
                    <span>
                      <span className="nom">{a.producto}</span>
                      <span className="det">
                        {a.nivel === "FRENADO"
                          ? `${a.diasSinVender ? `Sin vender hace ${a.diasSinVender} días` : "Sin ventas registradas"} · ${a.stock} en stock` +
                            (a.inmovilizado > 0 ? ` · $${pesos(a.inmovilizado)} parados` : "")
                          : `Quedan ${a.stock} unidades · se venden ${a.porSemana} por semana · para ${a.diasCobertura} días`}
                      </span>
                    </span>
                    <span className={`pill ${a.nivel === "CRITICO" ? "critico" : a.nivel === "AVISO" ? "aviso" : "quieto"}`}>
                      {a.nivel === "CRITICO" ? "Repone ya" : a.nivel === "AVISO" ? "Se acaba" : "Frenado"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <div className="fila-2">
        {/* ===== MEDIOS DE PAGO ===== */}
        <section className="modulo">
          <div className="modulo-cab">
            <h2>Cómo te pagan</h2>
            <p className="desc">Sobre lo vendido este mes</p>
          </div>
          {resumen.porMedioPago.length === 0 ? (
            <p className="vacio">Todavía no hay ventas este mes.</p>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap" }}>
              <Donut porcentaje={principal?.porcentaje ?? 0} />
              <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 12, flex: 1, minWidth: 160 }}>
                {resumen.porMedioPago.map((m, i) => (
                  <li key={m.medio} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <i className="llave" style={{ background: i === 0 ? "#6d8058" : i === 1 ? "#a8b49a" : "#eef1ea" }} />
                      {m.medio}
                    </span>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      ${pesos(m.monto)} · {m.porcentaje.toFixed(0)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* ===== PAGOS A WIIGO ===== */}
        <section className="modulo">
          <div className="modulo-cab">
            <h2>Tus pagos a WiiGo</h2>
            <p className="desc">Tu canon mensual y otros cargos · se pagan aparte de la liquidación</p>
          </div>
          {/* El canon y lo ya pagado se ven en Mi situación (Gonzalo, 18/12): acá solo el puntero. */}
          <p className="vacio">
            {pagos.total > 0 ? `Tenés $${pesos(pagos.total)} para pagar. ` : "Estás al día. "}
            El detalle está en <a href="/portal/situacion" style={{ textDecoration: "underline" }}>Mi situación</a>.
          </p>
          {false && (pagos.pagos.length === 0 ? (
            <p className="vacio">No tenés pagos pendientes.</p>
          ) : (
            <>
              <ul className="pagos">
                {pagos.pagos.map((p, i) => (
                  <li key={i} className={`pago${p.vencido ? " vencido" : ""}${p.estado === "PAGADO" ? " pagado" : ""}`}>
                    <span className="fecha">
                      <span className="d">{p.fecha ? p.fecha.slice(8, 10) : "—"}</span>
                      <span className="m">{p.fecha ? nombreMes(p.fecha) : ""}</span>
                    </span>
                    <span>
                      <span className="t">{p.concepto}</span>
                      <span className="d2">
                        {p.estado === "PAGADO" ? "✓ Pagado" : p.vencido ? "Vencido" : "A pagar hasta esta fecha"}
                        {p.detalle ? ` · ${p.detalle}` : ""}
                      </span>
                    </span>
                    <span className="imp mono">${pesos(p.importe)}</span>
                  </li>
                ))}
              </ul>
              <div className="total-pagos">
                <span className="l">{pagos.total > 0 ? "Total a pagar" : "Estás al día"}</span>
                <span className="v mono">${pesos(pagos.total)}</span>
              </div>
            </>
          ))}
        </section>
      </div>

      {/* ===== REPOSICIÓN =====
          El detalle se mudó a Reponer → Mis envíos: mandar el envío y
          controlar qué llegó son las dos mitades de la misma conversación, y
          estaban en pantallas distintas. Acá queda el puntero y el último
          movimiento, para el que lo venía buscando en el Tablero. */}
      <section className="modulo">
        <div className="modulo-cab">
          <h2>Reposición y recepciones</h2>
          <p className="desc">Lo que mandaste y lo que entró a la góndola</p>
        </div>
        {ordenes.length === 0 ? (
          <p className="vacio">Todavía no hay órdenes de reposición.</p>
        ) : (
          <ul className="ordenes">
            {ordenes.slice(0, 1).map((o) => (
              <li key={o.idOrden} className="orden">
                <div className="orden-cab">
                  <span>
                    <span className="n">
                      {o.origen === "MARCA" ? "Propuesta tuya" : "Orden"} del {fechaCorta(o.fecha)} ·{" "}
                      {o.local}
                    </span>
                    <span className="d">
                      {o.totalUnidades} unidades
                      {o.recibidaEl ? ` · recibida el ${fechaCorta(o.recibidaEl)}` : ""}
                      {o.recibidaPor ? ` por ${o.recibidaPor}` : ""}
                    </span>
                  </span>
                  {/* Esperando y rechazada van antes que lo recibido: son los
                      dos estados en los que la marca tiene que hacer algo, y
                      antes caían los dos en "Pendiente de envío". */}
                  {o.estado === "PROPUESTA" ? (
                    <span className="pill aviso">Esperando que WiiGo la apruebe</span>
                  ) : o.estado === "RECHAZADA" ? (
                    <span className="pill critico">No aprobada</span>
                  ) : o.recibidaEl ? (
                    <span className={`pill ${o.hayDiferencias ? "critico" : "ok"}`}>
                      {o.hayDiferencias ? "Llegó con diferencias" : "Llegó completa"}
                    </span>
                  ) : (
                    <span className="pill aviso">Pendiente de envío</span>
                  )}
                </div>

                {o.estado === "PROPUESTA" && (
                  <p className="aviso-orden esperando">
                    No la mandes todavía. Te avisamos cuando esté aprobada.
                  </p>
                )}
                {o.estado === "RECHAZADA" && (
                  <p className="aviso-orden rechazada">
                    {o.motivoRechazo
                      ? <><b>WiiGo no la aprobó:</b> {o.motivoRechazo}</>
                      : "WiiGo no la aprobó. Escribinos si querés saber por qué."}
                  </p>
                )}
                {o.lineas.length > 0 && (
                  <div className="orden-detalle">
                    <div className="encabezado-item">
                      <span>Producto</span><span>Pedido</span><span>Recibido</span><span>Estado</span>
                    </div>
                    {o.lineas.map((l, i) => (
                      <div key={i} className="linea-item">
                        <span className="p">{l.producto}</span>
                        <span className="c mono">{l.solicitada}</span>
                        <span className="c mono">{l.recibida}</span>
                        <span className="r">
                          <FinalCorto l={l} />
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="rep-vermas">
          <a href="/portal/reponer">Ver todos tus envíos y lo que se recibió →</a>
        </p>
      </section>

      {/* ===== LIQUIDACIONES ===== */}
      <section className="modulo">
        <div className="modulo-cab">
          <h2>Tus liquidaciones</h2>
          <p className="desc">Lo cobrado y lo que viene</p>
        </div>
        <ul className="liq">
          <li>
            <span className="dot pend" />
            <span>
              <span className="t">Mes en curso</span>
              <span className="d">Provisorio: cambia con cada venta hasta que se cierre</span>
              <button type="button" className="ver-detalle" onClick={() => setLiqAbierta({ id: null })}>
                Ver cómo va →
              </button>
            </span>
            <span className="m mono" style={{ color: "var(--ocre)" }}>${pesos(resumen.mes.neto)}</span>
          </li>
          {/* Se liquida lo cobrado (19/11): lo ya entrado va en la próxima; lo en camino, cuando entre. */}
          {resumen.porLiquidar && (
            <li>
              <span className="dot pend" />
              <span>
                <span className="t">Para tu próxima liquidación</span>
                <span className="d">Lo vendido que ya cobramos: se liquida a fin de mes</span>
              </span>
              <span className="m mono">${pesos(resumen.porLiquidar.cobrado)}</span>
            </li>
          )}
          {resumen.porLiquidar && resumen.porLiquidar.enCamino > 0 && (
            <li>
              <span className="dot pend" />
              <span>
                <span className="t">En camino</span>
                <span className="d">
                  Ventas con tarjeta de crédito o que Mercado Pago todavía no liberó: entran en la liquidación del mes en que nos llega la plata.
                </span>
                <span className="d" style={{ display: "block", marginTop: 4 }}>
                  {resumen.porLiquidar.enCaminoDetalle.slice(0, 6).map((e, i) => (
                    <span key={i} style={{ display: "block" }}>
                      {fechaCorta(e.dia)} · {e.medio} · {e.entra ? `entra el ${fechaCorta(e.entra)}` : "esperando"} · ${pesos(e.bruto)}
                    </span>
                  ))}
                  {resumen.porLiquidar.enCaminoDetalle.length > 6 && <span style={{ display: "block" }}>y {resumen.porLiquidar.enCaminoDetalle.length - 6} más</span>}
                </span>
              </span>
              <span className="m mono">${pesos(resumen.porLiquidar.enCamino)}</span>
            </li>
          )}
          {liquidaciones.map((l, i) => (
            <li key={i}>
              <span className={`dot ${l.estado === "PAGADA" ? "ok" : "pend"}`} />
              <span>
                <span className="t">{fechaCorta(l.periodo.split(" al ")[0])} al {fechaCorta(l.periodo.split(" al ")[1])}</span>
                <span className="d">
                  {l.estado === "PAGADA" ? `Pagada el ${fechaCorta(l.fechaPago)}` : "Cerrada, pendiente de pago"}
                </span>
                <button type="button" className="ver-detalle" onClick={() => setLiqAbierta({ id: l.idLiquidacion })}>
                  Ver detalle →
                </button>
              </span>
              <span className="m mono">${pesos(l.neto)}</span>
            </li>
          ))}
        </ul>
      </section>
      {liqAbierta && <PortalDetalleLiquidacion idLiquidacion={liqAbierta.id} onCerrar={() => setLiqAbierta(null)} />}

      {/* ===== CÓMO VENDER MÁS (Gold) ===== */}
      {conGold && gold && gold.ideas.length > 0 && (
        <section className="modulo crecer">
          <div className="modulo-cab">
            <h2>Cómo vender más</h2>
            <p className="desc">Cada idea sale de tus propios números — el dato que la respalda está abajo</p>
          </div>
          <ul className="ideas">
            {gold.ideas.map((idea, i) => (
              <li key={i} className="idea">
                <p className="et">{idea.rotulo}</p>
                <p className="t">{idea.titulo}</p>
                <p className="d">{idea.detalle}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ===== TU PLAN =====
          Lo que tiene y lo que le falta, juntos y de la misma lista.
          Separados se contradecían: el cartel de "ves más" aparecía solo para
          Bronce —así que la marca Metal no se enteraba nunca de qué le faltaba
          de Gold— y lo que SÍ tenía no lo decía nadie. El chip de la cabecera
          dice el nombre del plan y nada más. */}
      {/* Plan único desde el 18/12: todas las marcas tienen todo, no se muestra plan. */}
      {false && <TuPlan plan={plan} />}
    </div>
  );
}

function TuPlan({ plan }: { plan: PlanMarca }) {
  const tiene = beneficiosHasta(plan);
  const falta = loQueNoTiene(plan);
  const arriba = planesPorEncima(plan);

  return (
    <>
      <section className="plan-actual">
        <div className="plan-cab">
          <span className={`medalla medalla-${plan}`}>{INICIAL_PLAN[plan]}</span>
          <span className="plan-tit">
            <h2>Plan {ETIQUETA_PLAN[plan]}</h2>
            <span className="sub">
              {tiene.length} cosas que ves en tu tablero
            </span>
          </span>
          <span className="sello-tuyo">Tu plan</span>
        </div>
        <div className="plan-cuerpo">
          <p className="et">Lo que ves hoy</p>
          <ul className="plan-lista">
            {tiene.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>

          {/* Lo que falta, en la misma lista y no solo en las tarjetas de
              abajo: ahí está dicho como oferta, y una oferta se saltea. Acá,
              al lado de lo suyo, el hueco se ve. */}
          {falta.length > 0 && (
            <>
              <p className="et falta">Lo que no incluye tu plan</p>
              <ul className="plan-lista sin">
                {falta.map((b) => (
                  <li key={b.texto}>
                    <span>{b.texto}</span>
                    <span className={`en-plan en-plan-${b.plan}`}>{ETIQUETA_PLAN[b.plan]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>

      {arriba.length > 0 ? (
        <>
          <div className="plan-gancho">
            <h3>{arriba.length > 1 ? "Podés ver mucho más" : "Te falta un escalón"}</h3>
            <p>Lo de abajo no lo ves con tu plan de hoy.</p>
          </div>
          <div className={`plan-cards${arriba.length > 1 ? " dos" : ""}`}>
            {arriba.map((p, i) => (
              <TarjetaPlan key={p} plan={p} esElProximo={i === 0} />
            ))}
          </div>
        </>
      ) : (
        // A quien ya paga todo no se le vende nada.
        <section className="plan-tope">
          <div className="corona">👑</div>
          <h3>Tenés todo lo que WiiGo puede mostrarte</h3>
          <p>No hay un plan más arriba. Si se nos ocurre algo nuevo, lo vas a tener primero.</p>
        </section>
      )}
    </>
  );
}

/** Un plan de arriba, con el gancho y el botón que deja el pedido hecho. */
function TarjetaPlan({ plan, esElProximo }: { plan: PlanMarca; esElProximo: boolean }) {
  const router = useRouter();
  const [pidiendo, empezar] = useTransition();
  const [listo, setListo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <article className={`plan-card plan-card-${plan}`}>
      <div className="card-cab">
        <h4>{ETIQUETA_PLAN[plan]}</h4>
        <span className="salto">{esElProximo ? "El próximo paso" : "Todo lo de WiiGo"}</span>
      </div>
      <p className="pitch">{PITCH_PLAN[plan]}</p>
      <ul>
        {SUMA_EL_PLAN[plan].map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>

      {listo ? (
        <p className="card-ok">
          Pedido mandado. Te vamos a escribir para arreglarlo.
        </p>
      ) : (
        <>
          {error && <p className="card-error">{error}</p>}
          <button
            className="card-boton"
            disabled={pidiendo}
            onClick={() => {
              setError(null);
              empezar(async () => {
                const r = await pedirCambioDePlan(plan);
                if (r.error) setError(r.error);
                else {
                  setListo(true);
                  router.refresh();
                }
              });
            }}
          >
            {pidiendo ? "Mandando…" : `Quiero pasarme a ${ETIQUETA_PLAN[plan]}`}
          </button>
        </>
      )}
    </article>
  );
}
