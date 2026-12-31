// Catálogo de pantallas asignables a un rol — la clave coincide con el
// segmento de ruta (ej. "gastos" → /gastos), así se puede usar tanto para
// filtrar el menú (AppNav) como para bloquear la página directamente.
// Configuración, Usuarios/Roles y Auditoría quedan afuera a propósito: son
// siempre solo-admin, nunca delegables (ver project-wiigo-permisos).
// Caja Administración y Nómina tampoco están acá — se controlan por los
// permisos puntuales VER_CAJA_ADMIN/GESTIONAR_NOMINA, no por este catálogo.
// Ojo: "Gastos e Ingresos" vive en el grupo Tesorería del menú pero SÍ es
// una pantalla común, así que se asigna desde acá como cualquier otra.
export type PantallaDisponible = { clave: string; label: string; grupo: string };

export const PANTALLAS_DISPONIBLES: PantallaDisponible[] = [
  { clave: "productos", label: "Productos", grupo: "Catálogo" },
  // La operativa necesita esta pantalla para recibir mercadería nueva sin tener
  // que entrar a editar cada producto, así que se puede dar sola.
  { clave: "codigos", label: "Códigos de barras", grupo: "Catálogo" },
  // Muestra precios de venta, no costos: la puede tener el local sin ver la
  // rentabilidad de nada.
  { clave: "carteles", label: "Carteles de góndola", grupo: "Catálogo" },
  // Muestra costos y márgenes de lo que compra WiiGo, y cambia precios: no es
  // para el local.
  { clave: "precios", label: "Precios (costos y márgenes)", grupo: "Catálogo" },
  { clave: "objetivos", label: "Objetivos del asesor", grupo: "Catálogo" },
  { clave: "catalogo-asesor", label: "Catálogo asesor", grupo: "Catálogo" },
  // El equipo revisa cada paquete y toca sus sellos (Sin TACC, Vegano…): llena
  // las preferencias de la pantalla asesora (Gonzalo, 16/12).
  { clave: "sellos", label: "Revisar productos (sellos y vencimientos)", grupo: "Catálogo" },
  // Estudiar los productos (lo aprobado) y, aparte, revisar/aprobar lo que
  // escribe la IA (eso es del Dueño, se puede delegar).
  { clave: "aprender", label: "Aprender (estudiar los productos)", grupo: "Catálogo" },
  { clave: "aprender-revisar", label: "Aprender: revisar y aprobar explicaciones", grupo: "Catálogo" },
  // Compras está partido en tres a propósito: cada etapa la hace una persona
  // distinta (administración pide, el local recibe, administración costea).
  // Separarlas permite darle a cada una solo su pantalla — y que la operativa
  // del local no vea costos, que con las marcas es información sensible.
  // El pedido a Alifrut que arma el equipo del local con lo que llegó al
  // mínimo. Cargarlo en la web del proveedor es de quien tiene «compras».
  { clave: "compras-pedir", label: "Armar pedido a Alifrut", grupo: "Compras" },
  { clave: "compras", label: "Órdenes de compra", grupo: "Compras" },
  { clave: "compras-recepcion", label: "Recepción de mercadería", grupo: "Compras" },
  { clave: "compras-costeo", label: "Costeo de recibidos", grupo: "Compras" },
  // La cuarta etapa. Aparte del costeo porque acá se mueve plata: cargar una
  // nota de crédito baja la cuenta corriente y el crédito fiscal.
  { clave: "compras-reclamos", label: "Reclamos", grupo: "Compras" },
  { clave: "stock", label: "Stock", grupo: "Stock" },
  // Solo para mirar precio y cuánto hay, sin poder ajustar nada: es la que
  // se le da al equipo del local (Stock permite ajustar cantidades).
  { clave: "stock-consulta", label: "Precio y stock (solo consulta)", grupo: "Stock" },
  // La góndola desde el celular: cuánto hay de cada producto y dónde va, y
  // escanear para encontrarlo. Solo mirar: acomodar es en Precios → Góndola.
  { clave: "gondola", label: "Góndola (cuánto hay y dónde va)", grupo: "Stock" },
  // El conteo del turno: cada operativo cuenta sus productos sin ver el
  // número y firma. Es del equipo del local (Operaciones).
  { clave: "conteo", label: "Contar stock en el turno", grupo: "Stock" },
  // Lo vencido y lo que vence en 1, 2 y 3 meses, para decidir ofertas (Gonzalo, 16/12).
  { clave: "vencimientos", label: "Por vencer", grupo: "Stock" },
  // Influencers y otros que se llevan algo sin pagar (31/12). Quien tiene POS o Recepción ya entra.
  { clave: "retiros", label: "Retiros sin cobrar", grupo: "Stock" },
  // Pasar el granel de Alifrut (en kilos, en el depósito) a bolsitas: suma a la
  // góndola y deja los stickers para imprimir. Del equipo del local.
  { clave: "fraccionar", label: "Fraccionar (granel → bolsitas)", grupo: "Stock" },
  // El inventario general (todo el local, por módulo). También entra quien
  // tiene «conteo»: es el mismo equipo que cuenta todos los días.
  { clave: "inventario", label: "Inventario general del local", grupo: "Stock" },
  // Las diferencias de esos conteos y quién contó qué: para quien controla.
  { clave: "stock-conteos", label: "Conteos y diferencias de stock", grupo: "Stock" },
  // Define cuánto se repone de cada producto, así que toca la relación con la
  // marca: por eso es asignable pero no se da sola con "Stock".
  { clave: "stock-objetivos", label: "Mínimos y objetivos", grupo: "Stock" },
  // "reposicion" (Abastecimiento de marcas) se retiró: era la misma pantalla
  // que Compras por otra puerta — montaba los mismos modales y llamaba a las
  // mismas funciones. Quien la tenía asignada ahora necesita
  // "compras-recepcion", que es donde quedó lo suyo.
  //
  // La clave puede seguir guardada en áreas viejas de la base: ahí queda
  // inerte, no rompe nada y desaparece la próxima vez que se edite el área.
  { clave: "pos", label: "POS", grupo: "Operaciones" },
  // El alta rápida de WiiGo Club (DNI, nombre y apellido). Quien tiene POS o
  // Clientes ya entra sin tildarla; esta es para darla sola.
  { clave: "club-sumar", label: "Club WiiGo", grupo: "Operaciones" },
  // Los pedidos que arman las profesionales para sus pacientes: se arman,
  // se avisa al paciente y se cobran. Va suelto arriba en el menú, con el
  // número en rojo, como Mis Tareas.
  { clave: "pedidos", label: "Pedidos de profesionales", grupo: "Operaciones" },
  // Los pedidos de la tienda online: se aceptan, se arman y se entregan en
  // tres columnas. Quien tiene «Pedidos de profesionales» también la ve (es
  // el mismo trabajo de armar y entregar); esta es para darla sola.
  { clave: "pedidos-online", label: "Pedidos online (tienda)", grupo: "Operaciones" },
  // Lo que escriben los clientes sobre lo que compraron: se publica cuando un
  // operativo lo aprueba (Gonzalo, 18/11). Borrar, solo el Dueño.
  { clave: "comentarios", label: "Comentarios de clientes", grupo: "Operaciones" },
  // Las historias de Instagram con la compra (28/11): quien maneja el Instagram
  // ve la mención y acredita los 200 puntos.
  { clave: "historias", label: "Historias de Instagram", grupo: "Operaciones" },
  { clave: "ficha-asistencia", label: "Ficha Asistencia", grupo: "Operaciones" },
  { clave: "ventas", label: "Ventas", grupo: "Operaciones" },
  { clave: "cobros-efectivo", label: "Cobros en efectivo", grupo: "Operaciones" },
  { clave: "turnos", label: "Turnos", grupo: "Operaciones" },
  { clave: "gastos-ingresos", label: "Gastos e Ingresos", grupo: "Tesorería" },
  // Echeq, pagos y cobros con fecha, calendario y resultado del mes (17/12).
  { clave: "agenda", label: "Cuentas del mes", grupo: "Tesorería" },
  { clave: "clientes", label: "Clientes", grupo: "Base de Datos" },
  { clave: "profesionales", label: "Profesionales", grupo: "Base de Datos" },
  // Los deportistas amateurs de la pantalla asesora (4/12): datos, carreras y lo que usan.
  { clave: "deportistas", label: "Deportistas", grupo: "Base de Datos" },
  // Suelta y adelante en el menú, no adentro de un grupo: es una bandeja de
  // entrada con contador, y además junta solicitudes de marca con etiquetas
  // vencidas — no es solo cosa de marcas.
  { clave: "aprobaciones", label: "Aprobaciones", grupo: "Aprobaciones" },
  // Primero del grupo: es la vista de arriba de las otras cuatro. Pantalla
  // propia y no un bloque adentro de Proveedores porque la mitad de lo que
  // muestra es de marcas.
  { clave: "panel-proveedores", label: "Panel", grupo: "Marcas y Proveedores" },
  { clave: "proveedores", label: "Proveedores", grupo: "Marcas y Proveedores" },
  // Vivía en Catálogo, que es para lo que vendés. Una marca no es un
  // producto: es con quién trabajás. La clave no cambia, así que nadie pierde
  // el acceso — solo cambia bajo qué título se lista.
  { clave: "marcas", label: "Marcas", grupo: "Marcas y Proveedores" },
  // Los combos de las marcas (16/11): precio, pausar, armar nuevos. Cambia
  // precios de venta, así que es para quien maneja la relación con las marcas.
  { clave: "combos", label: "Combos", grupo: "Marcas y Proveedores" },
  { clave: "situacion-marca", label: "Situación de marca", grupo: "Marcas y Proveedores" },
  { clave: "liquidaciones", label: "Liquidaciones", grupo: "Marcas y Proveedores" },
  { clave: "dashboard", label: "Dashboard", grupo: "Finanzas" },
  { clave: "resumen-ventas", label: "Resumen de ventas", grupo: "Finanzas" },
  { clave: "resultado-mes", label: "Estado de Resultados", grupo: "Finanzas" },
  { clave: "rentabilidad", label: "Rentabilidad", grupo: "Finanzas" },
  // Cada pago sin efectivo con lo que el medio de pago descontó de verdad (17/11).
  { clave: "cobros-digitales", label: "Cobros digitales", grupo: "Finanzas" },
  { clave: "iva-a-pagar", label: "IVA a pagar", grupo: "Contabilidad" },
  { clave: "locales", label: "Locales", grupo: "Local" },
  { clave: "pantallas", label: "Pantallas", grupo: "Local" },
  // Faltaba, y el agujero era silencioso: la pantalla existía y estaba en el
  // menú, pero como no estaba acá nadie con áreas asignadas la veía nunca, y
  // encima no se podía tildar desde Organización para arreglarlo. El Dueño no
  // se daba cuenta porque su lista es `null` y ve todo igual — el mismo modo
  // de falla que tuvieron las tres pantallas de Compras con sub-ruta.
  { clave: "calendario", label: "Calendario", grupo: "Local" },
  // Ver el calendario lo puede cualquiera con "calendario"; cargar, aprobar y
  // repartir lugares, el Dueño o quien tenga esta.
  { clave: "calendario-editar", label: "Calendario: cargar y aprobar eventos", grupo: "Local" },
  { clave: "organizacion", label: "Organización", grupo: "Equipo" },
];
