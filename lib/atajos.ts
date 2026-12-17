// Mis atajos del Inicio del Dueño (Gonzalo, 17/12): «un acceso directo para las
// cosas del día a día, y no tener que estar buscando». Cada uno lleva su dato del
// momento cuando lo hay. Él elige cuáles y en qué orden (configuracion ATAJOS_INICIO_<id>).

export type Atajo = {
  clave: string;
  titulo: string;
  href: string;
  icono: string;
  /** Lo que dice abajo cuando no hay un dato del momento. */
  detalle: string;
};

export const ATAJOS: Atajo[] = [
  { clave: "gasto", titulo: "Cargar gasto", href: "/agenda?nuevo=gasto", icono: "➕", detalle: "En 10 segundos, con la foto" },
  { clave: "como-venimos", titulo: "¿Cómo venimos?", href: "#como-venimos", icono: "📈", detalle: "Lo vendido hoy y en el mes" },
  { clave: "agenda", titulo: "Calendario y resultado", href: "/agenda", icono: "📆", detalle: "Echeq, pagos, cobros y ganancia del mes" },
  { clave: "arqueos", titulo: "Controlar arqueos", href: "/turnos/arqueos", icono: "🧮", detalle: "Las cajas de cada turno" },
  { clave: "pedir", titulo: "Qué falta pedir", href: "/compras/pedir", icono: "📦", detalle: "El pedido a Alifrut" },
  { clave: "stock", titulo: "Stock y precios", href: "/stock/consulta", icono: "🔎", detalle: "Como lo ven los chicos" },
  { clave: "precios", titulo: "Precios Alifrut", href: "/precios", icono: "🏷️", detalle: "Si Alifrut cambió algo, te avisa" },
  { clave: "marcas", titulo: "Marcas", href: "/marcas", icono: "🤝", detalle: "Canon, entregas y liquidaciones" },
  { clave: "vencimientos", titulo: "Vencimientos", href: "/vencimientos", icono: "⏳", detalle: "Lo que vence en la góndola" },
  { clave: "pedidos-online", titulo: "Pedidos online", href: "/pedidos-online", icono: "🛍️", detalle: "Los de la tienda" },
  { clave: "equipo", titulo: "Equipo hoy", href: "/rrhh/asistencia", icono: "👥", detalle: "Quién vino y a qué hora" },
  // Para sumar desde «Elegir mis atajos».
  { clave: "ventas", titulo: "Ventas", href: "/ventas", icono: "🧾", detalle: "Una por una" },
  { clave: "resultado", titulo: "Estado de Resultados", href: "/resultado-mes", icono: "📊", detalle: "El mes completo" },
  { clave: "gastos", titulo: "Gastos e Ingresos", href: "/gastos-ingresos", icono: "💸", detalle: "Todo lo cargado" },
  { clave: "caja-admin", titulo: "Caja Administración", href: "/tesoreria", icono: "🏦", detalle: "La plata de los sobres" },
  { clave: "rentabilidad", titulo: "Rentabilidad", href: "/rentabilidad", icono: "💹", detalle: "Qué deja cada producto" },
  { clave: "liquidaciones", titulo: "Liquidaciones", href: "/liquidaciones", icono: "📑", detalle: "Lo que se paga a las marcas" },
  { clave: "recepcion", titulo: "Recepción", href: "/compras/recepcion", icono: "🚚", detalle: "Lo que llega" },
  { clave: "pos", titulo: "Vender", href: "/pos", icono: "💳", detalle: "La caja" },
];

/** Los que aparecen si todavía no eligió. */
export const ATAJOS_POR_DEFECTO = ATAJOS.slice(0, 11).map((a) => a.clave);

export const parametroAtajos = (idUsuario: string) => `ATAJOS_INICIO_${idUsuario}`;

export function leerAtajos(valor: string | null | undefined): string[] {
  try {
    const v = JSON.parse(valor ?? "");
    if (Array.isArray(v)) {
      const validas = v.filter((c) => typeof c === "string" && ATAJOS.some((a) => a.clave === c));
      if (validas.length) return validas;
    }
  } catch {
    /* sin elegir todavía */
  }
  return ATAJOS_POR_DEFECTO;
}
