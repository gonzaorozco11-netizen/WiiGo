import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina, minutosDeHora } from "@/lib/horarios";
import { POR_TURNO, adentroEnLocal, personaDeUsuario } from "@/lib/conteoStock";
import { SELLOS_POR_TURNO } from "@/lib/sellos";
import { sellosDelTurno } from "@/lib/sellosTurno";
import { estadoVencimientos, grupoDe } from "@/lib/vencimientos";
import { localDeSesion } from "@/lib/fraccionado";
import { contarCartelesUrgentes } from "@/lib/tareasEtiqueta";
import { cartelesNuevosPendientes, stickersPorPegar } from "@/lib/entradas";
import { cobrosEsperando, NADIE_ESPERANDO } from "@/lib/cobrosEsperando";
import { datosFraccionar, fraccionadosEnCurso } from "@/lib/fraccionado";
import { PASO_PARA_ETIQUETAR, conLoYaFraccionado, loQueFalta, paraEtiquetar, paraFraccionar } from "@/lib/fraccionarSugerido";
import { comentariosPendientes } from "@/lib/opinionesProducto";
import { muestrasRecientes } from "@/lib/ofertasMuestras";
import { TOTAL, cumplidos, objetivosDe } from "@/lib/objetivosMes";
import { datosDelMes, eventosDe, festejosDe, visibleDesde } from "@/lib/objetivosDatos";
import { textoFestejo } from "@/lib/objetivosTextos";
import { correccionesAbiertas } from "@/lib/correccionesVencimiento";
import { fechaCorta, leerRetiros, paraLaTablet, unidades } from "@/lib/retiros";

// El Inicio del operativo en la tablet del local (pedido de Gonzalo,
// 2026-10-22): arriba un botón grande con lo que toca hacer AHORA, y abajo
// los accesos de todos los días con un número cuando hay algo pendiente.
//
//   Botón grande, según el momento:
//     no fichó (o ya fichó la salida)  → Fichar entrada
//     fichó y la caja está cerrada     → Abrir caja
//     pasó su hora de salida           → Cerrar caja y fichar salida (o Fichar salida)
//     trabajando                       → Vender
//
//   Cada acceso aparece solo si la persona tiene esa pantalla habilitada.
//   Sin montos: el operativo ve cuántas ventas hubo, no cuánta plata entró.

export type AccesoRapido = {
  clave: string;
  titulo: string;
  detalle: string;
  href: string;
  icono: string;
  /** Algo pendiente: el número va en rojo. */
  badge: number | null;
  badgeTono: "rojo" | "ambar";
  /** Sin caja abierta no se puede cobrar. */
  deshabilitado: boolean;
  /** Hay alguien esperando: el acceso entero va en rojo (un cliente para cobrar). */
  alerta?: boolean;
};

export type InicioOperativo = {
  principal: { titulo: string; detalle: string; href: string; icono: string; tono: "verde" | "azul" | "naranja" | "rojo" };
  estado: { texto: string; tono: "ok" | "ojo" }[];
  accesos: AccesoRapido[];
  ventasHoy: number;
  productosHoy: number;
  /** Mis objetivos (31/12): el botón de arriba. null si todavía no se publicó o no tiene metas. */
  objetivos: { cumplidos: number; total: number; texto: string; festejos: ReturnType<typeof textoFestejo>[] } | null;
};

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

/**
 * Cuántos productos le faltan contar de su tanda abierta. Si todavía no tiene
 * tanda hoy y está adentro, le van a tocar los del turno: se cuenta la parte
 * que le corresponde (se arma recién al entrar a la pantalla).
 */
export async function faltanContar(supabase: SupabaseClient, idUsuario: string): Promise<number> {
  try {
    const persona = await personaDeUsuario(supabase, idUsuario);
    if (!persona?.id_local) return 0;
    const { data: suyos, error } = await supabase
      .from("conteos_stock")
      .select("id_conteo, estado, fecha")
      .eq("id_persona", persona.id_persona)
      .order("creado_en", { ascending: false })
      .limit(5);
    if (error) return 0;
    const abierto = (suyos ?? []).find((c) => c.estado === "ABIERTO");
    if (abierto) {
      const { count } = await supabase
        .from("conteos_stock_items")
        .select("id_item", { count: "exact", head: true })
        .eq("id_conteo", abierto.id_conteo as string)
        .is("contado_en", null);
      return count ?? 0;
    }
    if ((suyos ?? []).some((c) => c.fecha === fechaHoraArgentina().fecha)) return 0;
    const adentro = await adentroEnLocal(supabase, persona.id_local);
    if (!adentro.some((p) => p.id_persona === persona.id_persona)) return 0;
    return Math.ceil(POR_TURNO / Math.max(1, adentro.length));
  } catch {
    return 0;
  }
}

export async function armarInicioOperativo(
  supabase: SupabaseClient,
  sesion: { idUsuario: string; nombre: string },
  puede: (clave: string) => boolean,
  pendientes: { recibir: number; etiquetas: number }
): Promise<InicioOperativo> {
  const ahora = fechaHoraArgentina();
  const inicioDeHoy = `${ahora.fecha}T00:00:00-03:00`;

  const { data: usuario } = await supabase.from("usuarios").select("id_persona").eq("id_usuario", sesion.idUsuario).maybeSingle();
  const idPersona = (usuario?.id_persona as string | null) ?? null;
  const [personaRes, fichajesRes, ventasRes, pedidosRes, cartelesRes, onlineRes] = await Promise.all([
    idPersona ? supabase.from("personas").select("id_local, id_horario").eq("id_persona", idPersona).maybeSingle() : Promise.resolve({ data: null }),
    idPersona
      ? supabase.from("fichajes").select("tipo, fecha_hora, id_horario").eq("id_persona", idPersona).gte("fecha_hora", inicioDeHoy).order("fecha_hora", { ascending: true })
      : Promise.resolve({ data: [] as { tipo: string; fecha_hora: string; id_horario: string | null }[] }),
    puede("pos") || puede("ventas")
      ? supabase.from("ventas").select("id_venta").eq("estado", "PAGADA").gte("fecha", inicioDeHoy)
      : Promise.resolve({ data: [] as { id_venta: string }[] }),
    // Los mismos que lista Cobros en efectivo (del tótem, en efectivo, de hoy).
    // Antes contaba cualquier venta sin cobrar, también un QR a medio pagar.
    puede("cobros-efectivo") ? cobrosEsperando(supabase) : Promise.resolve(NADIE_ESPERANDO),
    // Carteles con el precio viejo puesto: los que hay que cambiar en la góndola.
    // Solo de productos activos, como los muestra la pantalla de Carteles.
    puede("carteles")
      ? supabase
          .from("tareas_etiqueta")
          .select("id_tarea, productos!inner(estado)", { count: "exact", head: true })
          .in("estado", ["PENDIENTE", "VENCIDA"])
          .eq("productos.estado", "ACTIVO")
      : Promise.resolve({ count: 0 }),
    // Los pedidos de la tienda online sin entregar (sin la tabla, ninguno).
    puede("pedidos-online") || puede("pedidos")
      ? supabase.from("pedidos_online").select("numero, nombre, estado").in("estado", ["NUEVO", "ARMANDO", "LISTO"]).order("creado", { ascending: false })
      : Promise.resolve({ data: [] as { numero: number; nombre: string; estado: string }[] }),
  ]);
  const online = ((onlineRes.data ?? []) as { numero: number; nombre: string; estado: string }[]);
  const onlineNuevos = online.filter((p) => p.estado === "NUEVO");
  const cartelesPorCambiar = Math.max(("count" in cartelesRes ? cartelesRes.count ?? 0 : 0), pendientes.etiquetas);
  const persona = personaRes.data as { id_local: string | null; id_horario: string | null } | null;
  const fichajes = (fichajesRes.data ?? []) as { tipo: string; fecha_hora: string; id_horario: string | null }[];

  // La caja: la del local de la persona (si no tiene local, cualquiera abierta).
  let cajaQuery = supabase.from("turnos").select("*").eq("estado", "ABIERTO");
  if (persona?.id_local) cajaQuery = cajaQuery.eq("id_local", persona.id_local);
  const [{ data: cajas }, { data: local }] = await Promise.all([
    cajaQuery,
    persona?.id_local ? supabase.from("locales").select("*").eq("id_local", persona.id_local).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const caja = ((cajas ?? [])[0] as Record<string, unknown> | undefined) ?? null;
  const cajaAbierta = Boolean(caja);
  const cajaMia = Boolean(caja) && ((Boolean(caja!.id_usuario_apertura) && caja!.id_usuario_apertura === sesion.idUsuario) || caja!.usuario_apertura === sesion.nombre);
  const fondo = Number((local as Record<string, unknown> | null)?.fondo_cambio ?? 20000) || 0;

  // El fichaje de hoy.
  const ultimo = fichajes[fichajes.length - 1];
  const adentro = ultimo?.tipo === "ENTRADA";
  const entradaHoy = [...fichajes].reverse().find((f) => f.tipo === "ENTRADA");
  const idHorario = (adentro ? entradaHoy?.id_horario : null) ?? persona?.id_horario ?? null;
  const { data: horario } = idHorario
    ? await supabase.from("horarios_trabajo").select("nombre, hora_entrada, hora_salida, dias_semana").eq("id_horario", idHorario).maybeSingle()
    : { data: null };
  const horaEntrada = (horario?.hora_entrada as string | undefined)?.slice(0, 5) ?? null;
  const horaSalida = (horario?.hora_salida as string | undefined)?.slice(0, 5) ?? null;
  const yaEsHoraDeSalir = adentro && horaSalida !== null && ahora.minutosDelDia >= minutosDeHora(horaSalida);
  const trabajaHoy = ((horario?.dias_semana as number[] | null) ?? []).includes(ahora.diaSemanaISO);

  // Ventas de hoy: cantidad de ventas y de productos (sin montos).
  const idsVenta = ((ventasRes.data ?? []) as { id_venta: string }[]).map((v) => v.id_venta);
  let productosHoy = 0;
  for (let i = 0; i < idsVenta.length; i += 500) {
    const { data } = await supabase.from("detalle_ventas").select("cantidad").in("id_venta", idsVenta.slice(i, i + 500));
    productosHoy += (data ?? []).reduce((a, d) => a + Number(d.cantidad ?? 0), 0);
  }

  // ---------- El botón grande ----------
  const puedeFichar = puede("ficha-asistencia") && idPersona !== null;
  const esperando = pedidosRes.n;
  let principal: InicioOperativo["principal"];
  if (esperando > 0 && cajaAbierta && (adentro || !puedeFichar)) {
    // Un cliente esperando en la caja va antes que todo (Gonzalo, 2026-11-12).
    principal = {
      titulo: esperando === 1 ? "Cobrar: hay un cliente esperando" : `Cobrar: hay ${esperando} clientes esperando`,
      detalle: "Armó su pedido en el tótem y paga en efectivo",
      href: "/cobros-efectivo",
      icono: "🔔",
      tono: "rojo",
    };
  } else if (puedeFichar && !adentro) {
    principal = {
      titulo: "Fichar entrada",
      detalle: ultimo?.tipo === "SALIDA" ? "Si volvés por otro turno, fichá de nuevo" : horaEntrada && trabajaHoy ? `Tu turno empieza a las ${horaEntrada}` : "Marcá tu entrada al llegar",
      href: "/ficha-asistencia",
      icono: "🚪",
      tono: "verde",
    };
  } else if (yaEsHoraDeSalir && puedeFichar) {
    principal = cajaMia
      ? { titulo: "Cerrar caja y fichar salida", detalle: "Arqueo, sobres, foto y firma", href: "/ficha-asistencia", icono: "🔒", tono: "naranja" }
      : { titulo: "Fichar salida", detalle: `Tu turno terminó a las ${horaSalida}`, href: "/ficha-asistencia", icono: "🚶", tono: "naranja" };
  } else if (!cajaAbierta && puede("turnos")) {
    principal = { titulo: "Abrir caja", detalle: `Con el sobre de cambio de ${pesos(fondo)}`, href: "/turnos", icono: "💵", tono: "verde" };
  } else if (puede("pos")) {
    principal = { titulo: "Vender", detalle: "Abrí el punto de venta", href: "/pos", icono: "🛒", tono: "azul" };
  } else {
    principal = { titulo: "Mis tareas", detalle: "Lo que tenés pendiente hoy", href: "/mis-tareas", icono: "✅", tono: "azul" };
  }

  // ---------- Cómo viene ----------
  const estado: InicioOperativo["estado"] = [];
  if (puedeFichar) {
    if (adentro && entradaHoy) {
      const hora = fechaHoraArgentina(entradaHoy.fecha_hora).hora;
      estado.push({ texto: `✓ Fichaste ${hora}${horario?.nombre ? ` · ${horario.nombre}${horaSalida ? ` hasta ${horaSalida}` : ""}` : ""}`, tono: "ok" });
    } else estado.push({ texto: "Todavía no fichaste", tono: "ojo" });
  }
  // Muestras que mandó una marca (19/12): abrirlas para que la gente pruebe. Ya salieron del stock.
  try {
    for (const m of await muestrasRecientes(supabase, 24)) {
      estado.push({ texto: `🎁 Muestra de ${m.marca}: abrí ${m.texto} (${m.para.toLowerCase()})`, tono: "ojo" });
    }
  } catch {
    // Sin muestras no se muestra nada.
  }
  if (puede("turnos")) estado.push(cajaAbierta ? { texto: cajaMia ? "💵 Tu caja abierta" : `💵 Caja abierta por ${caja!.usuario_apertura ?? "otra persona"}`, tono: "ok" } : { texto: "💵 Caja cerrada", tono: "ojo" });

  // ---------- Los accesos ----------
  // Todo lo que consultan los accesos sale a la par, de entrada (20/11, «está medio
  // lento»): eran unas 12 consultas una atrás de la otra. Abajo solo se espera cada
  // resultado donde se usa. Si una falla, ese acceso sale sin número (como antes los .catch).
  const idLocalPersona = persona?.id_local ?? null;
  const pFraccLocal = puede("fraccionar") && idLocalPersona ? fraccionadosEnCurso(supabase, { idLocal: idLocalPersona }).catch(() => []) : Promise.resolve([]);
  const pFraccMios = puede("fraccionar") ? fraccionadosEnCurso(supabase, { idUsuario: sesion.idUsuario }).catch(() => []) : Promise.resolve([]);
  const pDatosFracc = puede("fraccionar") && adentro && idLocalPersona ? datosFraccionar(supabase, idLocalPersona).catch(() => null) : Promise.resolve(null);
  const pComentarios = puede("comentarios") ? comentariosPendientes(supabase).catch(() => 0) : Promise.resolve(0);
  const pStickers = puede("codigos") ? stickersPorPegar().catch(() => ({ productos: 0, unidades: 0 })) : Promise.resolve({ productos: 0, unidades: 0 });
  const pUrgentes = puede("carteles") ? contarCartelesUrgentes(supabase).catch(() => 0) : Promise.resolve(0);
  const pCartelesNuevos = puede("carteles") ? cartelesNuevosPendientes().catch(() => 0) : Promise.resolve(0);
  const pLocalInventario =
    puede("conteo") || puede("inventario") ? (idLocalPersona ? Promise.resolve(idLocalPersona) : localDeSesion(supabase, sesion.idUsuario).catch(() => null)) : Promise.resolve(null);
  const pInventario = pLocalInventario.then((idL) =>
    idL ? supabase.from("inventarios").select("id_inventario").eq("id_local", idL).eq("estado", "ABIERTO").limit(1).then((r) => !r.error && (r.data?.length ?? 0) > 0) : false
  );
  const pFaltan = puede("conteo") ? faltanContar(supabase, sesion.idUsuario).catch(() => 0) : Promise.resolve(0);

  const pObjetivos = resumenObjetivos(supabase, sesion.idUsuario).catch(() => null);

  const accesos: AccesoRapido[] = [];
  const agregar = (a: Omit<AccesoRapido, "badgeTono"> & { badgeTono?: AccesoRapido["badgeTono"] }) => accesos.push({ badgeTono: "rojo", ...a });
  // Retiros sin cobrar (31/12): alguien que viene a llevarse algo sin pagar. Primero lo que hay que
  // hacer ya (devolver a la góndola, después apartar). Sin timbre: se ve al volver al Inicio.
  const idLocalRetiros = puede("retiros") || puede("pos") || puede("compras-recepcion") ? (idLocalPersona ?? (await localDeSesion(supabase, sesion.idUsuario).catch(() => null))) : null;
  if (idLocalRetiros) {
    const retiros = paraLaTablet((await leerRetiros(supabase, { idLocal: idLocalRetiros, abiertos: true, tope: 100 }).catch(() => null)) ?? []);
    const r = retiros[0];
    if (r) {
      const n = `${unidades(r.items)} ${unidades(r.items) === 1 ? "producto" : "productos"}`;
      const volver = r.estado === "APARTADO" && (r.vencido || r.cancelado);
      agregar({
        clave: "retiros",
        titulo: volver ? `Volvé a la góndola lo de ${r.nombre}` : r.estado === "HABILITADO" ? `Apartá ${n} para ${r.nombre}` : `${r.nombre} viene a retirar ${n}`,
        detalle: volver
          ? r.cancelado
            ? `${r.marca} lo canceló`
            : "No lo vino a buscar"
          : `No paga nada. Lo habilitó ${r.marca}, viene hasta el ${fechaCorta(r.hasta)}${retiros.length > 1 ? `. Hay ${retiros.length} retiros` : ""}`,
        href: "/retiros",
        icono: "🎁",
        badge: retiros.length,
        badgeTono: "ambar",
        deshabilitado: false,
      });
    }
  }
  // Un fraccionado que quedó por la mitad: primero y en rojo, para que lo termine (Gonzalo, 16/11).
  if (puede("fraccionar")) {
    const delLocal = await pFraccLocal;
    const sinTerminar = (await pFraccMios).filter((e) => e.paso < PASO_PARA_ETIQUETAR);
    // Lo fraccionado que espera la etiqueta (de cualquiera del local): hay que imprimir, pegar y sumar al stock.
    const aEtiquetar = paraEtiquetar(delLocal);
    if (aEtiquetar.length > 0) {
      const n = aEtiquetar.reduce((a, e) => a + (e.bolsitas ?? 0), 0);
      // El aviso dice lo próximo que falta (19/11): imprimir → pegar → sumar al stock.
      const falta = loQueFalta(aEtiquetar);
      const bolsitas = `${n} ${n === 1 ? "bolsita" : "bolsitas"}`;
      if (falta === "SUMAR") {
        estado.push({ texto: `⚠️ ${bolsitas} con etiqueta que todavía no se ${n === 1 ? "puede" : "pueden"} vender: falta sumarlas al stock`, tono: "ojo" });
      }
      agregar({
        clave: "fraccionado-para-etiquetar",
        titulo:
          falta === "SUMAR" ? `Sumar al stock ${bolsitas}` : falta === "PEGAR" ? `Pegar etiquetas a ${bolsitas}` : `Imprimir etiquetas de ${bolsitas}`,
        detalle:
          falta === "SUMAR"
            ? "Ya tienen etiqueta: falta tocar «Sumar al stock» para poder venderlas"
            : falta === "PEGAR"
              ? "Ya están impresas: falta pegarlas y sumarlas al stock"
              : "Ya están fraccionadas: falta imprimir, pegar y sumarlas al stock",
        href: "/fraccionar?tanda=1",
        icono: falta === "SUMAR" ? "📦" : falta === "PEGAR" ? "🏷️" : "🖨️",
        badge: n,
        alerta: true,
        deshabilitado: false,
      });
    }
    if (sinTerminar.length > 0) {
      const e = sinTerminar[0];
      const { data: v } = await supabase.from("variantes_producto").select("productos(nombre)").eq("id_variante", e.idVarianteGranel).maybeSingle();
      const nombre = String((v?.productos as unknown as { nombre: string } | null)?.nombre ?? "un producto").replace(/\s*·\s*a granel$/i, "");
      agregar({
        clave: "fraccionado-sin-terminar",
        titulo: "Fraccionado sin terminar",
        detalle: `${nombre}${e.bolsitas ? `, ${e.bolsitas} bolsitas` : ""}: tocá para seguir`,
        href: `/fraccionar?seguir=${e.id}`,
        icono: "⚖️",
        badge: sinTerminar.length,
        alerta: true,
        deshabilitado: false,
      });
    }
    // «Para fraccionar»: TODO el turno, mientras esté fichado (Gonzalo, 18/11: «no les figura»; antes
    // salía solo en la última hora y no lo veían). Se sigue haciendo al final del turno: en la
    // última hora se pone en rojo, «Antes de cerrar», para que no se vayan sin hacerlo.
    const salidaMin = horaSalida ? minutosDeHora(horaSalida) : null;
    const ultimaHora = adentro && salidaMin !== null && ahora.minutosDelDia >= salidaMin - 60;
    if (adentro && persona?.id_local) {
      const datos = await pDatosFracc;
      const lista = datos ? paraFraccionar(conLoYaFraccionado(datos.graneles, aEtiquetar)).filter((s) => !s.sinGranel) : [];
      const bolsitas = lista.reduce((a, s) => a + s.hacer, 0);
      if (bolsitas > 0) {
        const cuantas = `${bolsitas} ${bolsitas === 1 ? "bolsita" : "bolsitas"}`;
        agregar({
          clave: "fraccionar-antes-de-cerrar",
          titulo: ultimaHora ? `Antes de cerrar: fraccionar ${cuantas}` : `Para fraccionar: ${cuantas}`,
          detalle: ultimaHora
            ? `${lista.length} ${lista.length === 1 ? "producto" : "productos"}: lo que se vendió y hay que reponer en el cajón`
            : `${lista.length} ${lista.length === 1 ? "producto" : "productos"} · se hace al final del turno`,
          href: "/fraccionar",
          icono: "⚖️",
          badge: bolsitas,
          alerta: ultimaHora,
          badgeTono: ultimaHora ? "rojo" : "ambar",
          deshabilitado: false,
        });
      }
    }
  }
  // Pedidos de la tienda online, primero (Gonzalo, 16/11): con uno nuevo, el
  // número late como un corazón (en vez del cartel grande en el medio).
  if (puede("pedidos-online") || puede("pedidos")) {
    const nuevo = onlineNuevos[0];
    const corto = (n: string) => {
      const p = n.trim().split(/\s+/);
      return p[0] + (p[1] ? ` ${p[1].charAt(0)}.` : "");
    };
    agregar({
      clave: "pedidos-online",
      titulo: "Pedidos online",
      detalle:
        onlineNuevos.length === 1
          ? `Llegó el #${nuevo.numero} · ${corto(nuevo.nombre)}`
          : onlineNuevos.length > 1
            ? `Llegaron ${onlineNuevos.length} pedidos nuevos`
            : online.length > 0
              ? `${online.length} en preparación o para entregar`
              : "Los pedidos de la tienda: armarlos y entregarlos",
      href: "/pedidos-online",
      icono: "🛍️",
      badge: onlineNuevos.length || online.length || null,
      badgeTono: onlineNuevos.length ? "rojo" : "ambar",
      alerta: onlineNuevos.length > 0,
      deshabilitado: false,
    });
  }
  // Comentarios de clientes esperando que alguien los publique u oculte (18/11).
  if (puede("comentarios")) {
    const n = await pComentarios;
    if (n > 0)
      agregar({
        clave: "comentarios",
        titulo: "Comentarios de clientes",
        detalle: n === 1 ? "Hay uno para revisar: publicalo u ocultalo" : `Hay ${n} para revisar: publicalos u ocultalos`,
        href: "/comentarios",
        icono: "💬",
        badge: n,
        badgeTono: "ambar",
        deshabilitado: false,
      });
  }
  if (puede("cobros-efectivo"))
    agregar({
      clave: "cobrar",
      titulo: "Cobrar pedidos",
      detalle: esperando
        ? `🔴 ${esperando === 1 ? "Un cliente está esperando" : `${esperando} clientes están esperando`} para pagar`
        : "Los que armaron en el tótem y pagan en caja",
      href: "/cobros-efectivo",
      icono: "📲",
      badge: esperando || null,
      // Con la caja cerrada igual se ve el número: alguien tiene que abrirla.
      alerta: esperando > 0,
      deshabilitado: !cajaAbierta,
    });
  // Sumar a alguien a WiiGo Club en 20 segundos: con su DNI ya suma puntos (Gonzalo, 2026-11-12).
  if (puede("club-sumar") || puede("pos") || puede("clientes"))
    agregar({ clave: "club", titulo: "Club WiiGo", detalle: "Buscá los puntos de un cliente por DNI o sumá uno nuevo", href: "/club/sumar", icono: "⭐", badge: null, deshabilitado: false });
  // A quién se le pidió la opinión en Google (Gonzalo, 31/12): se anota el nombre y él controla.
  if (puede("pos"))
    agregar({ clave: "resena", titulo: "Reseñas", detalle: "Anotá el nombre del cliente que dejó una", href: "/mis-objetivos?resena=1", icono: "💬", badge: null, deshabilitado: false });
  if (puede("compras-recepcion"))
    agregar({ clave: "recibir", titulo: "Recibir mercadería", detalle: "Cuando llega un pedido de una marca", href: "/compras/recepcion", icono: "📥", badge: pendientes.recibir || null, badgeTono: "ambar", deshabilitado: false });
  // La marca vino a llevarse lo que está por vencer y a dejar nuevo (Gonzalo, 30/12). Siempre a mano:
  // la marca pasa sin avisar. Lo hace quien recibe mercadería.
  if (puede("compras-recepcion") || puede("vencimientos"))
    agregar({
      clave: "cambio-marca",
      titulo: "Vino una marca a cambiar productos",
      detalle: "Se lleva lo que está por vencer y deja nuevos: anotalo y firman los dos",
      href: "/vencimientos/cambio",
      icono: "🔄",
      badge: null,
      deshabilitado: false,
    });
  // El pedido a Alifrut con lo que llegó al mínimo (Gonzalo, 2026-11-12).
  if (puede("compras-pedir"))
    agregar({ clave: "pedir", titulo: "Pedido a Alifrut", detalle: "Lo que llegó al mínimo: armalo y mandáselo a Gonzalo", href: "/compras/pedir", icono: "🛒", badge: null, deshabilitado: false });
  // Dos accesos, uno por pantalla (pedido de Gonzalo): las etiquetas de
  // código de barras y los carteles de precio de góndola. Las etiquetas por
  // cambiar (precios nuevos) son de los carteles.
  if (puede("codigos")) {
    // Lo que entró y lleva sticker (granolas, lo embolsado, Alta, Fruppi,
    // Crislo): en rojo hasta que se imprime, para que no vaya a la góndola sin código.
    const stickers = await pStickers;
    agregar({
      clave: "codigos",
      titulo: "Códigos de barras",
      detalle: stickers.productos
        ? `🔴 Entraron ${stickers.productos === 1 ? "1 producto" : `${stickers.productos} productos`} que llevan sticker: imprimilos antes de ponerlos en la góndola`
        : "Imprimir las etiquetas con el código de cada producto",
      href: "/codigos",
      icono: "🏷️",
      badge: stickers.unidades || null,
      badgeTono: "rojo",
      deshabilitado: false,
    });
  }
  if (puede("carteles")) {
    // En rojo si alguno quedó con el precio viejo y la caja ya cobra el nuevo.
    const urgentes = await pUrgentes;
    // Lo que entró nuevo sin su cartel (Gonzalo, 2026-11-11), como los stickers.
    const nuevos = urgentes ? 0 : await pCartelesNuevos;
    agregar({
      clave: "carteles",
      titulo: "Carteles de precios",
      detalle: urgentes
        ? `🔴 ${urgentes === 1 ? "1 tiene" : `${urgentes} tienen`} el precio viejo: cambialos ahora`
        : nuevos
          ? `Entraron ${nuevos === 1 ? "1 producto" : `${nuevos} productos`} sin cartel: imprimilos`
          : "Imprimir y actualizar los precios de góndola",
      href: "/carteles",
      icono: "💲",
      badge: urgentes || cartelesPorCambiar || nuevos || null,
      badgeTono: urgentes ? "rojo" : "ambar",
      deshabilitado: false,
    });
  }
  // El inventario general, mientras Gonzalo lo tenga abierto: arriba de todo.
  // Sin ficha de empleado todavía (le pasó a Tomás), el local sale igual que
  // en inventario/page.tsx: si hay un solo local, es ese.
  if (await pInventario) {
    {
      agregar({
        clave: "inventario",
        titulo: "Inventario del local",
        detalle: "Está abierto: elegí tu módulo y contá",
        href: "/inventario",
        icono: "🧮",
        badge: 1,
        badgeTono: "ambar",
        deshabilitado: false,
      });
    }
  }
  // Sellos (Gonzalo, 16/12): 15 envasados por turno, desde que fichó. Se va al llegar a 15
  // y vuelve el turno siguiente; si entra un producto nuevo, vuelve a aparecer.
  if (puede("sellos") && adentro && entradaHoy) {
    const s = await sellosDelTurno(supabase, sesion.nombre, entradaHoy.fecha_hora).catch(() => null);
    // Se vendió algo que tenía fechas distintas: que miren cuáles quedaron (16/12). No tiene tope por turno.
    if (s && s.controlar > 0) {
      agregar({
        clave: "controlar-fechas",
        titulo: `Controlar fechas: ${s.controlar} ${s.controlar === 1 ? "producto" : "productos"}`,
        detalle: "Se vendieron y tenían fechas distintas. Tocá y mirá cuáles quedaron.",
        href: "/sellos/fechas",
        icono: "📅",
        badge: s.controlar,
        badgeTono: "ambar",
        deshabilitado: false,
      });
    }
    if (s && s.faltan > 0 && s.hechos < SELLOS_POR_TURNO) {
      const tocan = Math.min(SELLOS_POR_TURNO, s.hechos + s.faltan);
      agregar({
        clave: "sellos",
        titulo: s.faltan < SELLOS_POR_TURNO && s.hechos === 0 ? `Revisar productos: ${s.faltan} ${s.faltan === 1 ? "producto" : "productos"}` : `Revisar productos: ${tocan} en este turno`,
        detalle: `Sellos y vencimientos · llevás ${s.hechos} de ${tocan} · en el salón, frente a la góndola`,
        href: "/sellos",
        icono: "🏷️",
        badge: tocan - s.hechos,
        badgeTono: "ambar",
        deshabilitado: false,
      });
    }
  }
  // Por vencer (16/12): lo vencido y lo que vence este mes, para quien decide ofertas.
  if (puede("vencimientos")) {
    // Fechas mal cargadas que Gonzalo aprobó (2/1): falta cambiarles la etiqueta. Un solo cuadro para
    // todas (Gonzalo, 2/1: «que esté todo en uno»); el detalle de cada una está arriba en Por vencer.
    const corregidas = (await correccionesAbiertas(supabase, "APROBADA").catch(() => null)) ?? [];
    if (corregidas.length > 0) {
      const una = corregidas.length === 1 ? corregidas[0] : null;
      agregar({
        clave: "fechas-corregidas",
        titulo: una ? `Cambiar etiquetas: ${una.nombre}` : `Cambiar etiquetas: ${corregidas.length} productos`,
        detalle: una ? "Gonzalo aprobó la fecha corregida" : corregidas.map((c) => c.nombre).join(" · "),
        href: una ? `/vencimientos/corregir?id=${una.id}` : "/vencimientos",
        icono: "🏷️",
        badge: corregidas.length,
        alerta: true,
        deshabilitado: false,
      });
    }
    const venc = await estadoVencimientos(supabase).catch(() => null);
    if (venc) {
      const vencidos = venc.filter((p) => grupoDe(p) === "VENCIDO").length;
      const mes = venc.filter((p) => grupoDe(p) === "MES").length;
      if (vencidos + mes > 0)
        agregar({
          clave: "por-vencer",
          titulo: vencidos ? `⚠️ ${vencidos} ${vencidos === 1 ? "producto vencido" : "productos vencidos"} en la góndola` : `⚠️ ${mes} ${mes === 1 ? "producto vence" : "productos vencen"} este mes`,
          detalle: vencidos && mes ? `Y ${mes} más vencen este mes` : puede("precios") ? "Mirá cuáles y decidí ofertas" : "Mirá cuáles son y ponelos adelante en la góndola",
          href: "/vencimientos",
          icono: "📅",
          badge: vencidos + mes,
          alerta: vencidos > 0,
          deshabilitado: false,
        });
    }
  }
  // El conteo de stock del turno, con cuántos le faltan contar.
  if (puede("conteo")) {
    const faltan = await pFaltan;
    agregar({
      clave: "conteo",
      titulo: "Contar stock",
      detalle: faltan ? `Te tocan ${faltan} productos este turno` : "El control de stock de tu turno",
      href: "/conteo",
      icono: "📋",
      badge: faltan || null,
      badgeTono: "ambar",
      deshabilitado: false,
    });
  }
  // «Stock y precios» (Gonzalo, 2026-11-16): en góndola (la consulta de solo
  // lectura) y a granel (Fraccionar), con pestañas arriba. Si no tiene la
  // consulta pero tiene Stock (que además permite ajustar), va a Stock.
  if (puede("stock-consulta") || puede("stock") || puede("fraccionar"))
    agregar({
      clave: "stock",
      titulo: "Stock y precios",
      detalle: puede("fraccionar") ? "En góndola y a granel: cuánto hay y fraccionar" : "Buscar un producto: cuánto sale y cuánto hay",
      href: puede("stock-consulta") ? "/stock/consulta" : puede("fraccionar") ? "/fraccionar" : "/stock",
      icono: "📦",
      badge: null,
      deshabilitado: false,
    });
  if (puede("ventas"))
    agregar({ clave: "devolucion", titulo: "Devolución o cambio", detalle: "Buscar la venta y devolver", href: "/ventas", icono: "↩️", badge: null, deshabilitado: false });
  if (puede("aprender"))
    agregar({ clave: "aprender", titulo: "Aprender", detalle: "Conocé los productos para asesorar mejor", href: "/aprender", icono: "🧠", badge: null, deshabilitado: false });
  if (puede("calendario"))
    agregar({ clave: "calendario", titulo: "Calendario", detalle: "Eventos, fechas y lo que hacen las marcas", href: "/calendario", icono: "📅", badge: null, deshabilitado: false });
  if (puede("turnos"))
    agregar({ clave: "caja", titulo: "Mi caja", detalle: "Ver tu turno de caja y sus ventas", href: "/turnos", icono: "💵", badge: null, deshabilitado: false });

  return { principal, estado, accesos, ventasHoy: idsVenta.length, productosHoy, objetivos: await pObjetivos };
}

/** Cuántos lleva, qué le conviene mirar y si hay algo para festejar. */
async function resumenObjetivos(supabase: SupabaseClient, idUsuario: string): Promise<InicioOperativo["objetivos"]> {
  const visible = await visibleDesde(supabase);
  if (!visible) return null;
  const datos = await datosDelMes(supabase, visible);
  const yo = datos?.personas.find((p) => p.idUsuario === idUsuario);
  if (!datos || !yo) return null;
  const objs = objetivosDe(yo, datos);
  const n = cumplidos(objs);
  const atras = objs.filter((o) => !o.ok && o.k !== "tk" && o.k !== "ca" && o.k !== "st").sort((a, b) => a.p - b.p)[0];
  const eventos = await eventosDe(supabase, idUsuario, datos.mes);
  return {
    cumplidos: n,
    total: TOTAL,
    texto: datos.sinPremios ? `Mirá cómo venís en ${datos.nombreMes}. Los premios arrancan el mes que viene` : n === TOTAL ? "¡Cumplís los 7! Mirá tu premio" : datos.cerrado ? `Así cerró ${datos.nombreMes}` : `Llevás ${n} de ${TOTAL}.${atras ? ` Hoy probá con ${atras.k === "di" ? "lo que no sale" : atras.k === "ma" ? "las marcas" : atras.k === "co" ? "un combo" : "un WhatsApp"}.` : ""}`,
    festejos: eventos.faltaSql || datos.sinPremios ? [] : festejosDe(yo, datos, eventos.logros).map((f) => textoFestejo(f, yo, datos)),
  };
}
