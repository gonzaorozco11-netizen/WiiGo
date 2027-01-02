import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { fechaHoraArgentina } from "@/lib/horarios";
import { ESTADOS_ABIERTOS } from "@/lib/estadosOrden";
import { armarInicioOperativo, faltanContar, type InicioOperativo } from "@/lib/inicioOperativo";
import { armarInicioDueno, type InicioDueno } from "@/lib/inicioDueno";
import { avisosCajaYLlamados } from "@/lib/avisosCaja";
import { cargarPreciosPrestados } from "@/lib/preciosPrestados";
import { cuantosParaPedir, pedidosEsperando, proveedorDelPedido } from "@/lib/pedidoProveedor";
import { localDeSesion } from "@/lib/fraccionado";
import { equipoDeHoy, type EquipoHoy } from "@/lib/equipoHoy";
import { ventasDelDia, type VentasDelDia } from "@/lib/ventasDelDia";
import { vueltosSinDevolver } from "@/lib/vueltoEmpleado";

// Tablero de inicio.
//
// Dos reglas lo sostienen:
//
// 1. **Nada se carga a mano.** Cada tarjeta sale de algo que el sistema ya
//    sabe que está pendiente. Si el problema se resuelve, la tarjeta
//    desaparece sola: nadie tiene que marcarla como hecha, y por eso el
//    tablero no puede quedar mintiendo.
//
// 2. **Cada tarjeta depende de la pantalla, no de un rol.** El sistema no
//    tiene roles más allá de admin (ver lib/roles.ts): el acceso se define
//    por Áreas, que se traducen en pantallas. Así que si alguien no ve
//    Proveedores, tampoco recibe sus tarjetas — y el día que se le habilite,
//    le aparecen solas. No hay ninguna lista de "qué ve cada rol" que
//    mantener sincronizada.
//
// Las consultas de las pantallas que la persona NO puede ver ni se lanzan:
// además de no mostrarlas, no se gasta el viaje a la base.

export type ItemTablero = {
  color: "rojo" | "ambar" | "azul";
  titulo: string;
  detalle: string;
  valor: string;
  href: string;
};

export type KpiTablero = {
  etiqueta: string;
  valor: string;
  pie: string;
  tono?: "rojo" | "verde";
};

export type Tablero = {
  /** El negocio de un vistazo. Solo para el Dueño; null para el resto. */
  dueno: InicioDueno | null;
  errorDueno: string | null;
  /** «Ventas de hoy» con sus descuentos, abajo del Inicio del Dueño (18/11). null si falló. */
  ventasHoy: VentasDelDia | null;
  /** Quién está trabajando ahora y quién trabajó hoy. Solo para el Dueño. */
  equipo: EquipoHoy | null;
  /** El inicio del local (botón grande + accesos rápidos). Para el equipo, no para el Dueño. */
  operativo: InicioOperativo | null;
  /** Es el Dueño: su tablero del negocio se arma aparte con armarDueno (rapidez, 17/12). */
  esAdmin: boolean;
  nombre: string;
  fecha: string;
  urgentes: ItemTablero[];
  seguimiento: ItemTablero[];
  kpis: KpiTablero[];
};

function pesos(v: number) {
  return `$${Math.round(v).toLocaleString("es-AR")}`;
}

function plural(n: number, singular: string, plural_: string) {
  return `${n} ${n === 1 ? singular : plural_}`;
}

/** Cuenta sin traer las filas: para un contador no hace falta el contenido. */
type Contador = { count: number | null };
const CERO: Contador = { count: 0 };

/**
 * Lo pesado del Inicio del Dueño (el mes, el equipo y las ventas de hoy), para
 * armarlo aparte y que la pantalla aparezca antes (17/12: «necesito que sea ágil»).
 */
export async function armarDueno(): Promise<{ dueno: InicioDueno | null; equipo: EquipoHoy | null; error: string | null }> {
  const supabase = getSupabaseServerClient();
  try {
    const [dueno, equipo] = await Promise.all([armarInicioDueno(supabase), equipoDeHoy(supabase).catch(() => null)]);
    return { dueno, equipo, error: null };
  } catch (e) {
    return { dueno: null, equipo: null, error: e instanceof Error ? e.message : "No se pudieron calcular las ventas." };
  }
}

/** «Ventas de hoy» con sus descuentos: lo más lento del Inicio, va último y aparte. */
export async function armarVentasHoyDueno(): Promise<VentasDelDia | null> {
  return ventasDelDia(getSupabaseServerClient()).catch((e) => {
    console.error("Ventas de hoy:", e);
    return null;
  });
}

/**
 * `soloPendientes` (Mis tareas, 29/11: «se demora mucho en ir a mis tareas»): solo las
 * listas de pendientes, sin el número del Dueño ni el inicio del local, que esa
 * pantalla no muestra y eran lo más pesado (las ventas del día, el equipo…).
 * `sinDueno` (17/12): el Inicio arma lo del Dueño aparte (armarDueno), en streaming.
 */
export async function armarTablero(opciones: { soloPendientes?: boolean; sinDueno?: boolean } = {}): Promise<Tablero | null> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion) return null;

  const supabase = getSupabaseServerClient();
  const puede = (clave: string) => puedeVerPantalla(sesion, clave);
  const esAdmin = sesion.rol === "admin";
  const conInicio = !opciones.soloPendientes;
  // Los carteles los cambia el equipo del local, que tiene Carteles y no
  // Aprobaciones. Mismo criterio que el contador del menú (contarPendientes).
  const veCarteles = puede("aprobaciones") || puede("carteles");

  const ahora = fechaHoraArgentina();
  const hoyISO = ahora.fecha;
  const ahoraISO = new Date().toISOString();
  const inicioDeHoy = `${hoyISO}T00:00:00-03:00`;
  // Una semana: el corte a partir del cual no tener la factura del proveedor
  // ya es un olvido y no una espera razonable.
  const haceUnaSemana = new Date(Date.now() - 7 * 86400000).toISOString();

  // Rapidez (Gonzalo, 28/11: «el sistema anda muy lento»): las partes de abajo
  // (avisos de caja, profesionales, Alifrut, conteo, recibos, el número del
  // Dueño…) no dependen de los contadores ni entre sí, pero iban una atrás de
  // la otra: el Inicio hacía 30 tandas de consultas en fila. Ahora arrancan
  // todas acá, juntas, y más abajo solo se espera el resultado. Cada una cae a
  // su valor «nada» si falla, como antes.
  const contar = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
    const r = await q;
    return r.error ? 0 : (r.count ?? 0);
  };
  const pAvisosCaja = esAdmin
    ? avisosCajaYLlamados(supabase).catch((e) => {
        console.error("No se pudieron armar los avisos de caja:", e);
        return null;
      })
    : Promise.resolve(null);
  const pProfesionales = puede("aprobaciones")
    ? Promise.all([
        contar(supabase.from("cambios_profesional").select("id_cambio", { count: "exact", head: true }).eq("estado", "PENDIENTE")),
        contar(supabase.from("publicaciones_profesional").select("id_publicacion", { count: "exact", head: true }).eq("estado", "PENDIENTE")),
        contar(supabase.from("opiniones_profesional").select("id_opinion", { count: "exact", head: true }).eq("origen", "PACIENTE").eq("estado", "PENDIENTE")),
      ])
    : Promise.resolve([0, 0, 0] as const);
  const pFechasMal = esAdmin ? contar(supabase.from("correcciones_vencimiento").select("id_correccion", { count: "exact", head: true }).eq("estado", "PENDIENTE")) : Promise.resolve(0);
  const pPrestados = esAdmin ? cargarPreciosPrestados(supabase).catch(() => ({})) : Promise.resolve({});
  // Vuelto que alguien del equipo puso de su plata y hay que devolverle (4/12, lib/vueltoEmpleado.ts).
  const pVueltos = esAdmin ? vueltosSinDevolver(supabase).catch(() => []) : Promise.resolve([]);
  const pAlifrut = puede("compras")
    ? (async () => {
        const [proveedor, idLocal] = await Promise.all([proveedorDelPedido(supabase).catch(() => null), localDeSesion(supabase, sesion.idUsuario).catch(() => null)]);
        const paraPedir = proveedor && idLocal ? await cuantosParaPedir(supabase, proveedor.id, idLocal).catch(() => 0) : 0;
        return { proveedor, paraPedir };
      })()
    : Promise.resolve({ proveedor: null, paraPedir: 0 });
  const pEsperando = puede("compras") ? pedidosEsperando(supabase).catch(() => []) : Promise.resolve([]);
  const pFaltanContar = puede("conteo") ? faltanContar(supabase, sesion.idUsuario).catch(() => 0) : Promise.resolve(0);
  const pDiferencias = puede("stock-conteos")
    ? contar(supabase.from("diferencias_stock").select("id_diferencia", { count: "exact", head: true }).neq("estado", "RESUELTA"))
    : Promise.resolve(0);
  // El negocio entero, solo para el Dueño (lo más pesado: arranca primero que nada).
  const pDueno = esAdmin && conInicio && !opciones.sinDueno
    ? Promise.all([
        armarInicioDueno(supabase),
        equipoDeHoy(supabase).catch(() => null),
        ventasDelDia(supabase).catch((e) => {
          console.error("Ventas de hoy:", e);
          return null;
        }),
      ]).then(
        (r) => ({ r, error: null as string | null }),
        (e) => ({ r: null, error: e instanceof Error ? e.message : "No se pudieron calcular las ventas." })
      )
    : Promise.resolve({ r: null, error: null as string | null });

  // Todo junto: son independientes entre sí, y encadenarlas sumaría un viaje
  // a la base por cada una.
  const [
    solicitudes,
    escaladas,
    etiquetas,
    etiquetasVencidas,
    precioEstaNoche,
    ncVenta,
    ncDevolucion,
    aDevolver,
    ordenesPendientes,
    ordenesProveedor,
    sinCostear,
    conDiferencias,
    reclamosPendientes,
    turnosAbiertos,
    sinStock,
    ventasHoy,
    liquidacionesSinFactura,
    fichajesHoy,
  ] = await Promise.all([
    puede("aprobaciones")
      ? supabase.from("solicitudes_marca").select("id_solicitud", { count: "exact", head: true }).eq("estado", "PENDIENTE")
      : CERO,
    puede("aprobaciones") && esAdmin
      ? supabase
          .from("solicitudes_marca")
          .select("id_solicitud", { count: "exact", head: true })
          .eq("estado", "PENDIENTE")
          .filter("alertas->>escalaADuenio", "eq", "true")
      : CERO,
    // Solo de productos activos, como el contador del menú: el cartel de uno
    // dado de baja no está en la góndola.
    veCarteles
      ? supabase
          .from("tareas_etiqueta")
          .select("id_tarea, productos!inner(estado)", { count: "exact", head: true })
          .in("estado", ["PENDIENTE", "VENCIDA"])
          .eq("productos.estado", "ACTIVO")
      : CERO,
    veCarteles
      ? supabase
          .from("tareas_etiqueta")
          .select("id_tarea, productos!inner(estado)", { count: "exact", head: true })
          .in("estado", ["PENDIENTE", "VENCIDA"])
          .eq("productos.estado", "ACTIVO")
          .lt("vence_el", ahoraISO)
      : CERO,
    puede("aprobaciones")
      ? supabase
          .from("solicitudes_marca")
          .select("id_solicitud", { count: "exact", head: true })
          .eq("estado", "APROBADA")
          .gte("vigencia_desde", ahoraISO)
      : CERO,
    puede("ventas")
      ? supabase.from("ventas").select("id_venta", { count: "exact", head: true }).eq("nc_estado", "PENDIENTE")
      : CERO,
    puede("ventas")
      ? supabase.from("devoluciones").select("id_devolucion", { count: "exact", head: true }).eq("nc_estado", "PENDIENTE")
      : CERO,
    // La mercadería a devolver se entrega en Compras → Recepción desde que
    // se retiró "Abastecimiento (marcas)": el permiso que la habilita pasó a
    // ser el de esa pantalla.
    // Solo lo que NO volvió a la góndola (fallado, vencido, abierto): lo que
    // el cliente devolvió sano vuelve al stock y no hay nada que devolverle a
    // la marca. Mismo criterio que la lista de reposicion/actions.ts; antes
    // contaba todo y el local veía «mercadería para devolver» sin haber nada.
    puede("compras-recepcion")
      ? supabase
          .from("detalle_devoluciones")
          .select("id_detalle_dev, devoluciones!inner(destino)", { count: "exact", head: true })
          .eq("devoluciones.destino", "NO_VUELVE")
          .is("devuelto_a_marca_el", null)
      : CERO,
    // Abiertas = sin llegar + llegadas a medias. Un pedido a medias todavía
    // tiene mercadería en la calle, así que sigue contando como pendiente.
    // Solo las ya enviadas, igual que la pantalla de Recepción (lib/compras.ts):
    // un pedido armado y sin confirmar no llegó a nadie (Gonzalo, 19/11: el
    // Inicio decía 2 y en Recepción había 1).
    puede("compras-recepcion")
      ? supabase.from("ordenes_reposicion").select("id_orden", { count: "exact", head: true }).in("estado", ESTADOS_ABIERTOS).not("enviada_el", "is", null)
      : CERO,
    puede("compras-recepcion") || puede("proveedores")
      ? supabase
          .from("ordenes_compra_proveedor")
          .select("id_orden", { count: "exact", head: true })
          .in("estado", ESTADOS_ABIERTOS)
          .not("enviada_el", "is", null)
      : CERO,
    puede("compras-costeo") || puede("proveedores")
      ? supabase.from("recepciones_proveedor").select("id_recepcion", { count: "exact", head: true }).eq("facturada", false)
      : CERO,
    // Entregas que llegaron distinto de lo pedido y todavía no se costearon.
    // Es el momento para frenar la plata: si al proveedor le facturaron lo que
    // no entregó y nadie lo mira, esa factura entra como deuda y se paga.
    //
    // Se apaga sola al costear, sin que nadie la marque: el costeo ya obliga a
    // explicar por qué la factura no cuadra con lo que llegó, así que pasar
    // por ahí ES haberlo revisado.
    puede("compras-costeo") || puede("proveedores")
      ? supabase
          .from("recepciones_proveedor")
          .select("id_recepcion", { count: "exact", head: true })
          .eq("tiene_diferencias", true)
          .eq("facturada", false)
      : CERO,
    // Notas de crédito que el proveedor todavía no emitió. Hasta hoy vivían
    // solo en su pantalla: si nadie entraba a Reclamos, esa plata se perdía de
    // vista y la factura original se pagaba entera.
    //
    // Se apaga sola cuando llega la nota o cuando se descarta el reclamo.
    puede("compras-costeo") || puede("proveedores")
      ? supabase
          .from("reclamos_proveedor")
          .select("id_reclamo, total")
          .eq("estado", "PENDIENTE")
      : { data: [] as { id_reclamo: string; total: number | null }[] },
    puede("turnos")
      ? supabase.from("turnos").select("id_turno", { count: "exact", head: true }).eq("estado", "ABIERTO")
      : CERO,
    puede("stock")
      ? supabase.from("stock").select("id_stock", { count: "exact", head: true }).lte("cantidad", 0)
      : CERO,
    puede("ventas") || puede("pos")
      ? supabase.from("ventas").select("id_venta, total, medio_pago").eq("estado", "PAGADA").gte("fecha", inicioDeHoy)
      : { data: [] as { id_venta: string; total: number | null; medio_pago: string | null }[] },
    // Liquidaciones a proveedor que todavía no tienen su factura. Cada una es
    // crédito fiscal parado: hasta que no se carga, ese IVA no entra en IVA a
    // pagar. Se piden con más de una semana a propósito — el día que liquidás
    // el proveedor todavía no te mandó nada, y una tarea ahí sería ruido.
    puede("proveedores")
      ? supabase
          .from("liquidaciones_proveedor")
          .select("id_liquidacion, id_proveedor, monto_final, fecha_hasta")
          .is("factura_numero", null)
          .lte("fecha", haceUnaSemana)
          .order("fecha_hasta", { ascending: true })
          .limit(20)
      : { data: [] as { id_liquidacion: string; id_proveedor: string; monto_final: number | null; fecha_hasta: string }[] },
    // El fichaje se mira siempre que la persona tenga esa pantalla: es lo
    // primero que hay que hacer al llegar.
    puede("ficha-asistencia") ? fichajesDeHoy(supabase, sesion.idUsuario, hoyISO) : Promise.resolve(null),
  ]);

  const n = (c: { count: number | null }) => c.count ?? 0;

  const urgentes: ItemTablero[] = [];
  const seguimiento: ItemTablero[] = [];

  // ---------- Fichaje ----------
  // Va primero de todo: antes se redirigía a la pantalla de fichar para que
  // nadie se olvidara. Ahora se ve el día entero, pero esto queda arriba y en
  // rojo para que siga siendo lo primero.
  if (fichajesHoy?.faltaFichar) {
    urgentes.push({
      color: "rojo",
      titulo: "Fichá tu entrada",
      detalle: fichajesHoy.horario ? `Tu horario de hoy arranca ${fichajesHoy.horario}` : "Todavía no marcaste la entrada de hoy",
      valor: "→",
      href: "/ficha-asistencia",
    });
  }

  // ---------- Caja y llamados de atención (solo el Dueño) ----------
  {
    const avisos = await pAvisosCaja;
    if (avisos) {
      urgentes.push(...avisos.urgentes);
      seguimiento.push(...avisos.seguimiento);
    }
  }

  // ---------- Vuelto de su plata (solo el Dueño) ----------
  // Se apaga solo al tocar «Ya se lo transferí» en Turnos.
  for (const p of await pVueltos) {
    urgentes.push({
      color: "ambar",
      titulo: `Devolverle ${pesos(p.monto)} a ${p.nombre}`,
      detalle: `Dio vuelto de su plata porque no había cambio (${plural(p.ventas.length, "venta", "ventas")}: ${p.ventas.map((v) => `#${String(v.numero).padStart(4, "0")}`).join(", ")})`,
      valor: "→",
      href: "/turnos#vueltos",
    });
  }

  // ---------- Aprobaciones ----------
  if (n(etiquetasVencidas) > 0) {
    urgentes.push({
      color: "rojo",
      titulo: `${plural(n(etiquetasVencidas), "etiqueta vencida", "etiquetas vencidas")}`,
      detalle: "El precio nuevo ya está activo y el cartel de góndola dice el viejo",
      valor: String(n(etiquetasVencidas)),
      // A Carteles, que abre justo en los que cambiaron de precio (con el
      // precio de antes y el nuevo), y no a la bandeja entera.
      href: "/carteles",
    });
  }

  const etiquetasPorHacer = n(etiquetas) - n(etiquetasVencidas);
  if (etiquetasPorHacer > 0) {
    urgentes.push({
      color: "ambar",
      titulo: `Cambiar ${plural(etiquetasPorHacer, "etiqueta", "etiquetas")}`,
      detalle: "Precios nuevos que entran en el próximo cambio de turno",
      valor: String(etiquetasPorHacer),
      href: "/carteles",
    });
  }

  if (n(escaladas) > 0) {
    urgentes.push({
      color: "rojo",
      titulo: `${plural(n(escaladas), "solicitud se salió", "solicitudes se salieron")} de la política`,
      detalle: "Administración no las puede aprobar: las tenés que ver vos",
      valor: String(n(escaladas)),
      href: "/aprobaciones?ver=marcas",
    });
  }

  const solicitudesComunes = n(solicitudes) - n(escaladas);
  if (solicitudesComunes > 0) {
    urgentes.push({
      color: "ambar",
      titulo: `${plural(solicitudesComunes, "solicitud de marca esperando", "solicitudes de marcas esperando")}`,
      detalle: "Cambios de precio, promos y contenido que mandaron las marcas",
      valor: String(solicitudesComunes),
      href: "/aprobaciones?ver=marcas",
    });
  }

  // Fechas mal cargadas de lo fraccionado (2/1): las bolsitas esperan fuera de la góndola.
  const fechasMal = await pFechasMal;
  if (fechasMal > 0) {
    urgentes.push({
      color: "rojo",
      titulo: `${plural(fechasMal, "fecha mal cargada", "fechas mal cargadas")}`,
      detalle: "Mirá la foto de la bolsa grande y decidí: mientras tanto no se vende",
      valor: String(fechasMal),
      href: "/aprobaciones?ver=vencimientos",
    });
  }

  // Lo que mandaron las profesionales desde su espacio (datos, historias y
  // reels, opiniones de pacientes). El contador del menú ya los sumaba y acá no
  // aparecían: decía «2 pendientes» y Mis Tareas, nada (2026-11-12).
  if (puede("aprobaciones")) {
    const [cambios, publicaciones, opiniones] = await pProfesionales;
    const deProfesionales = cambios + publicaciones + opiniones;
    if (deProfesionales > 0) {
      const partes = [
        cambios > 0 ? plural(cambios, "cambio de datos", "cambios de datos") : "",
        publicaciones > 0 ? plural(publicaciones, "historia o reel", "historias o reels") : "",
        opiniones > 0 ? plural(opiniones, "opinión de paciente", "opiniones de pacientes") : "",
      ].filter(Boolean);
      urgentes.push({
        color: "ambar",
        titulo: `${plural(deProfesionales, "cosa de profesionales esperando", "cosas de profesionales esperando")}`,
        detalle: `${partes.join(" · ")}: lo mandaron desde su espacio y espera tu respuesta`,
        valor: String(deProfesionales),
        href: "/aprobaciones?ver=profesionales",
      });
    }
  }

  if (n(precioEstaNoche) > 0) {
    seguimiento.push({
      color: "azul",
      titulo: `${plural(n(precioEstaNoche), "cambio de precio programado", "cambios de precio programados")}`,
      detalle: "Entran al poner el cartel («Lo puse» en Carteles) o, si nadie lo pone, solos en el próximo cambio de turno",
      valor: String(n(precioEstaNoche)),
      href: "/carteles",
    });
  }

  // Productos con el costo de otro de la lista del proveedor (lib/preciosPrestados.ts):
  // quedan a la vista hasta que el proveedor los sume y se vinculen al suyo.
  if (esAdmin) {
    const conId = Object.entries(await pPrestados);
    const prestados = conId.map(([, p]) => p);
    if (prestados.length > 0) {
      seguimiento.push({
        color: "ambar",
        titulo: plural(prestados.length, "producto con costo prestado", "productos con costo prestado"),
        detalle: `${prestados.map((p) => `${p.producto} usa el de ${p.de}`).join(" · ")}. Cuando el proveedor lo sume a su lista, vinculalo al suyo`,
        valor: String(prestados.length),
        // Con uno solo, abre directo ese producto en Precios.
        href: conId.length === 1 ? `/precios?producto=${conId[0][0]}` : "/precios",
      });
    }
  }

  // ---------- Facturas de liquidación que no llegaron ----------
  // El número que se muestra es la PLATA, no la cantidad: "falta una factura"
  // no mueve a nadie, "$16.695 de IVA parado" sí. Es lo único que hace que
  // alguien levante el teléfono y se lo reclame al proveedor.
  const liqSinFactura = liquidacionesSinFactura.data ?? [];
  if (liqSinFactura.length > 0) {
    const total = liqSinFactura.reduce((a, l) => a + ((l.monto_final as number) ?? 0), 0);
    // El IVA sale del total con la alícuota general: es un orden de magnitud
    // para que se entienda qué está en juego, no el número de la declaración.
    const ivaAproximado = Math.round(total - total / 1.21);
    urgentes.push({
      color: "ambar",
      titulo: `${plural(liqSinFactura.length, "liquidación sin factura", "liquidaciones sin factura")}`,
      detalle: `Unos $${ivaAproximado.toLocaleString("es-AR")} de IVA que todavía no podés computar`,
      valor: String(liqSinFactura.length),
      href: "/proveedores",
    });
  }

  // ---------- Notas de crédito ----------
  const nc = n(ncVenta) + n(ncDevolucion);
  if (nc > 0) {
    urgentes.push({
      color: "rojo",
      titulo: `${plural(nc, "nota de crédito no salió", "notas de crédito no salieron")}`,
      detalle: "ARCA las rechazó: esas facturas siguen vivas hasta que se emitan",
      valor: String(nc),
      href: "/ventas",
    });
  }

  // ---------- Pedido a Alifrut ----------
  // Lo que se va juntando para el próximo pedido: Gonzalo pide cuando quiere
  // (2026-11-12), así que no es urgente, es un número que crece.
  if (puede("compras")) {
    const { proveedor, paraPedir } = await pAlifrut;
    if (proveedor && paraPedir > 0) {
      seguimiento.push({
        color: "azul",
        titulo: `${plural(paraPedir, "producto", "productos")} para pedir a ${proveedor.nombre}`,
        detalle: "Llegaron a su mínimo. Cuando quieras, armá el pedido y cargalo en su web",
        valor: String(paraPedir),
        href: "/compras/pedir",
      });
    }
  }
  // Un pedido que armó alguien del equipo espera que lo cargues en el proveedor.
  if (puede("compras")) {
    const esperando = await pEsperando;
    if (esperando.length > 0) {
      urgentes.push({
        color: "ambar",
        titulo: `${plural(esperando.length, "pedido para cargar", "pedidos para cargar")} en Alifrut`,
        detalle: `Lo armó ${[...new Set(esperando.map((p) => p.quien))].join(" y ")} con lo que llegó al mínimo. Cargalo y marcá lo que no tengan`,
        valor: String(esperando.reduce((a, p) => a + p.productos, 0)),
        href: esperando.length === 1 ? `/compras/pedir/${esperando[0].idOrden}` : "/compras/pedir",
      });
    }
  }

  // ---------- Abastecimiento ----------
  if (n(aDevolver) > 0) {
    seguimiento.push({
      color: "ambar",
      titulo: "Mercadería para devolverle a las marcas",
      detalle: "Productos que volvieron fallados o vencidos y están apartados",
      valor: String(n(aDevolver)),
      href: "/compras/recepcion",
    });
  }

  const porRecepcionar = n(ordenesPendientes) + n(ordenesProveedor);
  if (porRecepcionar > 0) {
    seguimiento.push({
      color: "azul",
      titulo: `${plural(porRecepcionar, "pedido por recepcionar", "pedidos por recepcionar")}`,
      detalle: "Mercadería que pediste y todavía no llegó o no se cargó",
      valor: String(porRecepcionar),
      href: "/compras/recepcion",
    });
  }

  // Costear es la etapa que más se olvida, porque en el momento no se rompe
  // nada: lo que se rompe es la liquidación del mes y el margen de todas las
  // pantallas. Por eso va en urgente y no en seguimiento.
  if (n(sinCostear) > 0) {
    urgentes.push({
      color: "ambar",
      titulo: `${plural(n(sinCostear), "recepción sin costear", "recepciones sin costear")}`,
      detalle: "Sin el costo cargado, la liquidación de ese proveedor sale mal",
      valor: String(n(sinCostear)),
      href: "/compras/costeo",
    });
  }

  // Va ARRIBA de la anterior y en rojo: entre costear tarde y pagar mercadería
  // que no llegó, lo segundo es plata que sale y no vuelve.
  if (n(conDiferencias) > 0) {
    urgentes.unshift({
      color: "rojo",
      titulo: `${plural(n(conDiferencias), "entrega llegó distinta", "entregas llegaron distintas")} de lo pedido`,
      detalle: "Miralo antes de cargar la factura: puede que te estén cobrando lo que no llegó",
      valor: String(n(conDiferencias)),
      href: "/compras/costeo",
    });
  }

  // Plata que el proveedor te debe. En pesos y no en cantidad: "2 reclamos" no
  // dice nada, "$43.560 por cobrar" sí.
  const reclamos = (reclamosPendientes.data ?? []) as { id_reclamo: string; total: number | null }[];
  if (reclamos.length > 0) {
    const totalReclamado = reclamos.reduce((acc, r) => acc + (r.total ?? 0), 0);
    urgentes.unshift({
      color: "rojo",
      titulo: `${plural(reclamos.length, "nota de crédito", "notas de crédito")} sin llegar`,
      detalle: `${pesos(totalReclamado)} que te facturaron de más y todavía no te acreditaron`,
      valor: String(reclamos.length),
      href: "/compras/reclamos",
    });
  }

  // ---------- Stock ----------
  if (n(sinStock) > 0) {
    seguimiento.push({
      color: "ambar",
      titulo: `${plural(n(sinStock), "producto en cero", "productos en cero")}`,
      detalle: "El tótem no los va a ofrecer hasta que entre mercadería",
      valor: String(n(sinStock)),
      href: "/stock?ver=cero",
    });
  }

  // ---------- Conteo de stock del turno ----------
  if (puede("conteo")) {
    const faltan = await pFaltanContar;
    if (faltan > 0) {
      urgentes.push({
        color: "ambar",
        titulo: `Contá ${plural(faltan, "producto", "productos")} del stock`,
        detalle: "El control de tu turno: contalos cuando no haya clientes y firmá",
        valor: String(faltan),
        href: "/conteo",
      });
    }
  }
  if (puede("stock-conteos")) {
    const count = await pDiferencias;
    if ((count ?? 0) > 0) {
      urgentes.push({
        color: "ambar",
        titulo: `${plural(count ?? 0, "diferencia de stock", "diferencias de stock")} por resolver`,
        detalle: "Lo que contó el equipo no coincidía con el sistema: decí qué pasó",
        valor: String(count),
        href: "/stock/conteos",
      });
    }
  }

  // ---------- Números ----------
  const kpis: KpiTablero[] = [];

  if (puede("turnos")) {
    kpis.push({
      etiqueta: "Turno de caja",
      valor: n(turnosAbiertos) > 0 ? "Abierto" : "Cerrado",
      pie: n(turnosAbiertos) > 0 ? "se puede vender" : "hay que abrirlo para cobrar",
      tono: n(turnosAbiertos) > 0 ? "verde" : "rojo",
    });
  }

  const filasVentas = ("data" in ventasHoy ? ventasHoy.data : []) ?? [];
  if ((puede("ventas") || puede("pos")) && !esAdmin) {
    // Sin montos para el equipo (pedido de Gonzalo): cuántas ventas, no
    // cuánta plata entró.
    kpis.push({ etiqueta: "Ventas de hoy", valor: String(filasVentas.length), pie: filasVentas.length === 1 ? "venta" : "ventas" });
  }

  if (puede("aprobaciones") && !esAdmin) {
    kpis.push({
      etiqueta: "Esperando respuesta",
      valor: String(n(solicitudes)),
      pie: "solicitudes de marcas",
      tono: n(solicitudes) > 0 ? "rojo" : undefined,
    });
  }

  // El negocio entero, solo para el Dueño. Si algo falla acá, el inicio sale
  // igual con sus pendientes: un error de cálculo no puede dejarlo sin inicio.
  let dueno: InicioDueno | null = null;
  let errorDueno: string | null = null;
  let equipo: EquipoHoy | null = null;
  let ventasDelDiaDueno: VentasDelDia | null = null;
  if (esAdmin && conInicio && !opciones.sinDueno) {
    const d = await pDueno;
    if (d.r) [dueno, equipo, ventasDelDiaDueno] = d.r;
    errorDueno = d.error;
  }

  // El inicio del local para el equipo: botón grande con lo que toca ahora y
  // los accesos de todos los días. Si falla, el inicio sale igual.
  let operativo: InicioOperativo | null = null;
  if (conInicio && !esAdmin && (puede("pos") || puede("ficha-asistencia"))) {
    try {
      operativo = await armarInicioOperativo(supabase, { idUsuario: sesion.idUsuario, nombre: sesion.nombre }, puede, {
        recibir: n(ordenesPendientes) + n(ordenesProveedor),
        etiquetas: n(etiquetas),
      });
    } catch (e) {
      console.error("No se pudo armar el inicio del local:", e);
    }
  }

  return {
    dueno,
    errorDueno,
    ventasHoy: ventasDelDiaDueno,
    equipo,
    operativo,
    esAdmin,
    nombre: sesion.nombre,
    fecha: new Date(`${hoyISO}T12:00:00-03:00`).toLocaleDateString("es-AR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    }),
    urgentes,
    seguimiento,
    kpis,
  };
}

/**
 * ¿Marcó la entrada de hoy?
 *
 * Solo aplica a quien está vinculado a una Persona en Organización: sin eso
 * no hay a quién asociarle la marcación (mismo criterio que
 * ficha-asistencia/actions.ts).
 */
async function fichajesDeHoy(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  idUsuario: string,
  hoyISO: string
): Promise<{ faltaFichar: boolean; horario: string | null } | null> {
  const { data: usuario } = await supabase
    .from("usuarios")
    .select("id_persona")
    .eq("id_usuario", idUsuario)
    .maybeSingle();
  if (!usuario?.id_persona) return null;

  const { count } = await supabase
    .from("fichajes")
    .select("id_fichaje", { count: "exact", head: true })
    .eq("id_persona", usuario.id_persona)
    .gte("fecha_hora", `${hoyISO}T00:00:00-03:00`);

  return { faltaFichar: (count ?? 0) === 0, horario: null };
}
