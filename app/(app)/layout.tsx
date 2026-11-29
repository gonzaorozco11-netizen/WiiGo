import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import { esRolInterno, INICIO_ROL_EXTERNO } from "@/lib/rolesInternos";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { contarPedidosNuevosSinSesion } from "@/lib/pedidosNuevos";
import AvisoPedidos from "@/components/AvisoPedidos";
import AvisoCobros from "@/components/AvisoCobros";
import AvisoPedidosOnline from "@/components/AvisoPedidosOnline";
import ActualizarSolo from "@/components/ActualizarSolo";
import BarraNavegando from "@/components/BarraNavegando";
import { Suspense } from "react";
import { versionActual } from "@/lib/version";
import { obtenerSesionConPermisos, tienePermiso, PERMISOS } from "@/lib/permisos";
import { verificarAvisoSalida } from "@/app/(app)/ficha-asistencia/actions";
import { contarPendientes } from "@/app/(app)/aprobaciones/actions";
import AppNav, { MigaDePan } from "@/components/AppNav";
import AvisoSalidaBanner from "@/components/AvisoSalidaBanner";
import AvisoCartelesBanner from "@/components/AvisoCartelesBanner";
import { contarCartelesUrgentes } from "@/lib/tareasEtiqueta";
import { contarHistoriasPorAcreditar } from "@/lib/historias";
import GuiaWiigo from "@/components/GuiaWiigo";
import { getSupabaseServerClient } from "@/lib/supabase";
import { rolAtadoALaTablet } from "@/lib/aparatoLocal";
import { estadoAparato } from "@/lib/aparatoLocalServidor";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");

  // Los usuarios de marca no entran acá bajo ningún concepto: este árbol es
  // el sistema interno (caja, costos, sueldos, todas las marcas). Se los
  // manda a su portal. Es la contracara del control que hace el layout de
  // /portal, que sí exige rol "marca" — cada lado cierra su puerta. Las
  // profesionales, igual: a su espacio (proxy.ts ya las frena antes). Se
  // pregunta por los roles internos y no por los de afuera, así un rol nuevo
  // queda afuera hasta que alguien decida lo contrario.
  if (session && !esRolInterno(session.rol)) redirect(INICIO_ROL_EXTERNO[session.rol] ?? "/login");
  // Los operativos fuera de la tablet del local (lib/aparatoLocal.ts): el proxy
  // ya les deja solo la góndola, sus recibos y Aprender; acá el menú se achica
  // a eso y no se consultan los avisos (en la casa no tienen que sonar). Una
  // tablet dada de baja no abre nada.
  const atado = Boolean(session) && rolAtadoALaTablet(session?.rol);
  // Rapidez (28/11): el aviso de salida y los pendientes solo necesitan la sesión,
  // así que arrancan ya, a la par de leer el usuario (antes esperaban a eso).
  // Si después resulta que es un operativo fuera de la tablet, no se usan.
  const pAvisoSalida = session ? verificarAvisoSalida().catch(() => ({ debeRecordar: false, horaSalida: null })) : null;
  const pPendientes = session ? contarPendientes().catch(() => ({ solicitudes: 0, etiquetas: 0, etiquetasVencidas: 0 })) : null;
  const { estado: aparato } = atado ? await estadoAparato() : { estado: "local" as const };
  if (atado && aparato === "baja") redirect("/solo-tablet?baja=1");
  const soloCelular = atado && aparato !== "local";
  // Se busca fresco en la base (no en la cookie) para que un rol nuevo o
  // recién cambiado pegue al toque, sin esperar a que la persona reloguee.
  // Tesorería y RR.HH. no son "pantallas" del catálogo general — se
  // muestran según los mismos permisos puntuales que ya controlaban estas
  // pestañas dentro de Gastos (ver project-wiigo-permisos).
  // Las dos a la par (20/11, «está medio lento»): antes iba una atrás de la otra.
  const [sesionConPantallas, sesionPermisos] = await Promise.all([obtenerSesionConPantallas(), obtenerSesionConPermisos()]);
  const puedeVerCajaAdmin = tienePermiso(sesionPermisos, PERMISOS.VER_CAJA_ADMIN);
  const puedeGestionarNomina = tienePermiso(sesionPermisos, PERMISOS.GESTIONAR_NOMINA);
  // Misma regla que app/(app)/configuracion/page.tsx: si la pantalla no la
  // deja entrar, el menú no se la muestra.
  const puedeEditarConfiguracion = tienePermiso(sesionPermisos, PERMISOS.EDITAR_CONFIGURACION);
  // Los pedidos de las profesionales que nadie armó todavía: el número rojo
  // del menú. Después lo mantiene al día AvisoPedidos, sin recargar.
  const vePedidos = !soloCelular && puedeVerPantalla(sesionConPantallas, "pedidos");
  // Un cliente del tótem esperando para pagar en efectivo: franja roja y
  // timbre a quien está trabajando (lo decide la ruta que consulta el aviso).
  const veCobros = Boolean(session) && !soloCelular && puedeVerPantalla(sesionConPantallas, "cobros-efectivo");
  // Un pedido de la tienda online sin atender: cartel rojo con timbre (cada 30 s).
  const vePedidosOnline =
    Boolean(session) && !soloCelular && (puedeVerPantalla(sesionConPantallas, "pedidos-online") || puedeVerPantalla(sesionConPantallas, "pedidos"));
  // Carteles con el precio viejo mientras la caja ya cobra el nuevo: aviso rojo arriba de todo.
  const seAvisanCarteles = Boolean(session) && !soloCelular && puedeVerPantalla(sesionConPantallas, "carteles");
  // Historias de Instagram por acreditar (28/11): solo un número, sin timbre.
  const veHistorias = Boolean(session) && !soloCelular && puedeVerPantalla(sesionConPantallas, "historias");
  const supabase = getSupabaseServerClient();

  // Los avisos y contadores del menú, todos a la par (20/11): eran 6 consultas en fila
  // en cada pantalla que se abría. Cada uno sigue cayendo a su valor «nada» si no corresponde.
  const [avisoSalida, pendientes, pedidosNuevos, pedidosOnlineNuevos, cartelesUrgentes, preguntasGuia, historiasPorAcreditar] = await Promise.all([
    pAvisoSalida && !soloCelular ? pAvisoSalida : Promise.resolve({ debeRecordar: false, horaSalida: null }),
    // Contador del menú: lo que las marcas mandaron y las etiquetas vencidas.
    pPendientes && !soloCelular ? pPendientes : Promise.resolve({ solicitudes: 0, etiquetas: 0, etiquetasVencidas: 0 }),
    vePedidos ? contarPedidosNuevosSinSesion().catch(() => 0) : Promise.resolve(0),
    // Cuántos hay en «1 · Nuevos»: el número que late en el menú (sin la tabla, 0).
    vePedidosOnline
      ? Promise.resolve(supabase.from("pedidos_online").select("id_pedido", { count: "exact", head: true }).eq("estado", "NUEVO")).then((r) => r.count ?? 0)
      : Promise.resolve(0),
    seAvisanCarteles ? contarCartelesUrgentes(supabase) : Promise.resolve(0),
    // Las preguntas de la Guía que esperan respuesta: las responde el Dueño, el
    // número sale en su botón "¿Alguna duda?". Sin sql/guia-preguntas.sql da 0.
    session?.rol === "admin"
      ? Promise.resolve(supabase.from("preguntas_guia").select("id_pregunta", { count: "exact", head: true }).eq("estado", "PENDIENTE")).then((r) => r.count ?? 0)
      : Promise.resolve(0),
    veHistorias ? contarHistoriasPorAcreditar(supabase).catch(() => 0) : Promise.resolve(0),
  ]);

  return (
    // Menú a la izquierda y la pantalla a la derecha (en la computadora; en
    // la tablet y el celular el menú es un cajón). Al imprimir el menú no
    // existe (`print:hidden` adentro de AppNav): las páginas pensadas para
    // imprimir (el pedido al proveedor, el recibo) viven adentro de este
    // layout, y ese papel se lo mandás al proveedor.
    <div className="app-shell min-h-screen bg-fondo-app lg:flex print:block">
      <AppNav
        pantallas={sesionConPantallas?.pantallas ?? null}
        esAdmin={session?.rol === "admin"}
        puedeVerCajaAdmin={puedeVerCajaAdmin}
        puedeGestionarNomina={puedeGestionarNomina}
        puedeEditarConfiguracion={puedeEditarConfiguracion}
        pendientesAprobacion={pendientes.solicitudes}
        etiquetasVencidas={pendientes.etiquetasVencidas}
        pedidosNuevos={pedidosNuevos}
        nombre={sesionConPantallas?.nombre ?? session?.nombre ?? null}
        soloCelular={soloCelular}
        pedidosOnlineNuevos={pedidosOnlineNuevos}
        historiasPorAcreditar={historiasPorAcreditar}
      />
      <div className="flex-1 min-w-0">
        {/* Con un deploy nuevo, la tablet se recarga sola en un momento tranquilo. */}
        <ActualizarSolo version={versionActual()} />
        {/* La barrita de arriba mientras abre otra pantalla (29/11). */}
        <Suspense fallback={null}>
          <BarraNavegando />
        </Suspense>
        {veCobros && <AvisoCobros />}
        {vePedidos && <AvisoPedidos inicial={pedidosNuevos} />}
        {vePedidosOnline && <AvisoPedidosOnline />}
        {seAvisanCarteles && <AvisoCartelesBanner inicial={cartelesUrgentes} />}
        {/* Con la entrada abierta en un turno, el aviso decide solo cuándo
            aparecer (15 min antes del fin) y se actualiza sin recargar. */}
        {avisoSalida.horaSalida && (
          <div className="print:hidden">
            <AvisoSalidaBanner horaSalida={avisoSalida.horaSalida} />
          </div>
        )}
        {/* Sin márgenes ni ancho máximo al imprimir: la hoja define los suyos. */}
        <main className="max-w-6xl mx-auto px-4 lg:px-6 py-6 print:max-w-none print:p-0">
          <MigaDePan />
          {children}
        </main>
      </div>
      {session && <GuiaWiigo audiencia="interno" preguntasSinResponder={preguntasGuia} />}
    </div>
  );
}
