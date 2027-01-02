"use server";

import { revalidatePath } from "next/cache";
import { avisarSolicitudResuelta } from "@/lib/avisosEnviar";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionConPermisos, tienePermiso, PERMISOS } from "@/lib/permisos";
import { exigirGestionInterna } from "@/lib/marcaSesion";
import { esRolInterno } from "@/lib/rolesInternos";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { fechaHoraArgentina } from "@/lib/horarios";
import { aplicarPreciosDeCarteles, aplicarPreciosPropiosDelTurno, insertarTareasEtiqueta, type FilaTareaEtiqueta } from "@/lib/tareasEtiqueta";
import { generarSkuVariante, generarCodigoBarrasVariante } from "@/lib/codigosVariante";
import { PLANES, type PlanMarca } from "@/lib/planesMarca";
import { guardarCosto } from "@/lib/costosMarca";
import { aplicarSolicitudCombo } from "@/lib/combosGestion";
import {
  obtenerPolitica,
  proximaVigencia,
  ETIQUETA_TIPO,
  GRUPO_DE_TIPO,
  COLUMNA_RANURA,
  esRanuraFoto,
  type RanuraFoto,
  type TipoSolicitud,
  type GrupoBandeja,
} from "@/lib/solicitudesMarca";

// Bandeja de aprobaciones — el lado de WiiGo.
//
// Todo lo que resuelve administración pasa por acá. Las marcas nunca llegan a
// estas funciones: el guard de arriba las bloquea aunque conozcan el endpoint.

export type SolicitudBandeja = {
  idSolicitud: string;
  tipo: TipoSolicitud;
  tipoEtiqueta: string;
  grupo: GrupoBandeja;
  marca: string;
  producto: string | null;
  estado: string;
  datos: Record<string, unknown>;
  datosAnteriores: Record<string, unknown>;
  alertas: Record<string, unknown>;
  solicitadaEl: string;
  vigenciaDesde: string | null;
  /** true si la política dice que esto lo tiene que ver el dueño. */
  escalaADuenio: boolean;
};

/** Lo pendiente, lo más viejo primero: lo que lleva más esperando se resuelve antes. */
export async function listarPendientes(): Promise<SolicitudBandeja[]> {
  await exigirGestionInterna();
  const supabase = getSupabaseServerClient();

  const { data } = await supabase
    .from("solicitudes_marca")
    .select("*")
    .eq("estado", "PENDIENTE")
    .order("solicitada_el", { ascending: true })
    .limit(100);

  if (!data || data.length === 0) return [];

  const idsMarca = [...new Set(data.map((s) => s.id_marca as string))];
  const idsProducto = [...new Set(data.map((s) => s.id_producto as string).filter(Boolean))];

  const [{ data: marcas }, { data: productos }] = await Promise.all([
    supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca),
    idsProducto.length
      ? supabase.from("productos").select("id_producto, nombre").in("id_producto", idsProducto)
      : Promise.resolve({ data: [] }),
  ]);

  const nombreMarca = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
  const nombreProducto = new Map((productos ?? []).map((p) => [p.id_producto as string, p.nombre as string]));

  return data.map((s) => {
    const alertas = (s.alertas as Record<string, unknown>) ?? {};
    return {
      idSolicitud: s.id_solicitud as string,
      tipo: s.tipo as TipoSolicitud,
      tipoEtiqueta: ETIQUETA_TIPO[s.tipo as TipoSolicitud] ?? (s.tipo as string),
      grupo: GRUPO_DE_TIPO[s.tipo as TipoSolicitud] ?? "CONTENIDO",
      marca: nombreMarca.get(s.id_marca as string) ?? "—",
      producto: s.id_producto ? nombreProducto.get(s.id_producto as string) ?? "—" : null,
      estado: s.estado as string,
      datos: (s.datos as Record<string, unknown>) ?? {},
      datosAnteriores: (s.datos_anteriores as Record<string, unknown>) ?? {},
      alertas,
      solicitadaEl: s.solicitada_el as string,
      vigenciaDesde: (s.vigencia_desde as string) ?? null,
      escalaADuenio: alertas.escalaADuenio === true,
    };
  });
}

async function usuarioActual() {
  const sesion = await obtenerSesionConPermisos();
  return sesion;
}

/**
 * Aprobar.
 *
 * Si la política marcó que escala al dueño, solo un admin puede resolverla —
 * administración ve la solicitud pero no puede firmarla. Es el límite que
 * hace que el dueño no tenga que mirar todo, pero sí lo que importa.
 *
 * `precioCorregido` es la contrapropuesta: en vez de rechazar y esperar que
 * la marca reenvíe, se aprueba con el precio que corresponde.
 */
export async function aprobarSolicitud(
  idSolicitud: string,
  opciones?: { precioCorregido?: number; motivo?: string }
): Promise<{ error: string | null }> {
  await exigirGestionInterna();
  const sesion = await usuarioActual();
  if (!sesion) return { error: "Sesión no válida" };

  const supabase = getSupabaseServerClient();
  const { data: solicitud } = await supabase
    .from("solicitudes_marca")
    .select("*")
    .eq("id_solicitud", idSolicitud)
    .maybeSingle();

  if (!solicitud) return { error: "No se encontró la solicitud" };
  if (solicitud.estado !== "PENDIENTE") return { error: "Esta solicitud ya fue resuelta." };

  const alertas = (solicitud.alertas as Record<string, unknown>) ?? {};
  if (alertas.escalaADuenio === true && sesion.rol !== "admin") {
    return {
      error:
        "Esta solicitud se sale de la política y la tiene que aprobar el dueño. " +
        String(alertas.motivoEscala ?? ""),
    };
  }

  const politica = await obtenerPolitica(supabase);
  const datos = { ...((solicitud.datos as Record<string, unknown>) ?? {}) };

  // Contrapropuesta: se guarda el precio que decidió administración, no el
  // que pidió la marca. Queda registrado que se cambió.
  if (opciones?.precioCorregido !== undefined && solicitud.tipo === "PRECIO") {
    if (!Number.isFinite(opciones.precioCorregido) || opciones.precioCorregido <= 0) {
      return { error: "El precio corregido tiene que ser mayor a cero." };
    }
    datos.precio = opciones.precioCorregido;
    datos.corregidoPorAdministracion = true;
  }

  // Los cambios que tocan el precio se programan con el local cerrado; el
  // resto (foto, descripción, alta) se aplican en el momento.
  const tocaPrecio = solicitud.tipo === "PRECIO" || solicitud.tipo === "DESCUENTO";
  const vigencia = tocaPrecio ? proximaVigencia(politica) : new Date();

  const { error } = await supabase
    .from("solicitudes_marca")
    .update({
      estado: "APROBADA",
      datos,
      vigencia_desde: vigencia.toISOString(),
      resuelta_por: sesion.idUsuario,
      resuelta_el: new Date().toISOString(),
      motivo: opciones?.motivo ?? null,
    })
    .eq("id_solicitud", idSolicitud)
    // Que siga PENDIENTE: si dos personas aprueban a la vez, solo una gana.
    .eq("estado", "PENDIENTE");

  if (error) return { error: friendlyDbError(error) };

  // Combos (16/11): no tienen cartel de góndola, así que entran en el momento.
  if (solicitud.tipo === "COMBO_PRECIO" || solicitud.tipo === "COMBO_NUEVO") {
    try {
      await aplicarSolicitudCombo(supabase, { tipo: solicitud.tipo as string, id_marca: solicitud.id_marca as string, datos });
      await supabase.from("solicitudes_marca").update({ estado: "APLICADA", aplicada_el: new Date().toISOString() }).eq("id_solicitud", idSolicitud);
    } catch (e) {
      // Queda APROBADA: el cron la vuelve a intentar (aplicarCambiosProgramados).
      console.error("[combo]", e);
    }
    revalidatePath("/aprobaciones");
    revalidatePath("/combos");
    await avisarSolicitudResuelta(idSolicitud);
    return { error: null };
  }

  await generarTareasEtiqueta(supabase, {
    tipo: solicitud.tipo as TipoSolicitud,
    idProducto: (solicitud.id_producto as string) ?? null,
    idSolicitud,
    datos,
    datosAnteriores: (solicitud.datos_anteriores as Record<string, unknown>) ?? {},
    vigencia,
  });

  revalidatePath("/aprobaciones");
  // Acá sí se espera, sin techo: es un mail solo y lo aprieta alguien de
  // adentro, no un cajero con gente en la fila. Un techo que corta es lo que
  // hacía que el aviso se perdiera en silencio (ver lib/avisosEnviar.ts).
  await avisarSolicitudResuelta(idSolicitud);
  return { error: null };
}

/**
 * Al aprobar un precio o una promo, se genera el trabajo del local: cambiar
 * el cartel de góndola.
 *
 * La tarea vence en el mismo momento en que el precio entra al sistema. No es
 * casual: si a esa hora la etiqueta no está cambiada, la tarea queda VENCIDA y
 * aparece en rojo, porque desde ahí el cartel y la caja dicen cosas distintas.
 *
 * Una promo genera DOS tareas: poner el cartel y sacarlo. La segunda es la
 * que más se olvida y la más cara — un cartel de oferta que sigue puesto
 * obliga a respetar ese precio aunque la promo haya terminado.
 */
async function generarTareasEtiqueta(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  s: {
    tipo: TipoSolicitud;
    idProducto: string | null;
    idSolicitud: string;
    datos: Record<string, unknown>;
    datosAnteriores: Record<string, unknown>;
    vigencia: Date;
  }
): Promise<void> {
  if (!s.idProducto) return;
  if (s.tipo !== "PRECIO" && s.tipo !== "DESCUENTO") return;

  const precioNuevo = typeof s.datos.precio === "number" ? (s.datos.precio as number) : null;
  const precioAnterior = typeof s.datosAnteriores.precio === "number" ? (s.datosAnteriores.precio as number) : null;
  const efectivoAnterior = typeof s.datosAnteriores.precio_efectivo === "number" ? (s.datosAnteriores.precio_efectivo as number) : null;

  // Una tarea por local: el cartel es físico y hay uno en cada góndola.
  const { data: locales } = await supabase.from("locales").select("id_local").eq("estado", "ACTIVO");
  const idsLocal = (locales ?? []).map((l) => l.id_local as string);
  if (idsLocal.length === 0) return;

  // «Lo pongo y entra» también para las marcas (Gonzalo, 16/11): si el operativo
  // tiene tiempo, pone el cartel y el precio entra en ese momento; si no, entra
  // igual al final del turno (vence_el). Solo el cambio de precio, no las promos.
  const efectivoNuevo =
    typeof s.datos.precio_efectivo === "number" ? (s.datos.precio_efectivo as number) : efectivoAnterior;
  const alPoner = s.tipo === "PRECIO" && precioNuevo != null;

  const filas: FilaTareaEtiqueta[] = idsLocal.map((idLocal) => ({
    id_solicitud: s.idSolicitud,
    id_producto: s.idProducto,
    id_local: idLocal,
    tipo: s.tipo === "DESCUENTO" ? "INICIO_PROMO" : "CAMBIO_PRECIO",
    estado: "PENDIENTE",
    precio_anterior: precioAnterior,
    efectivo_anterior: efectivoAnterior,
    precio_nuevo: precioNuevo,
    vence_el: s.vigencia.toISOString(),
    ...(alPoner ? { efectivo_nuevo: efectivoNuevo, aplicar_al_poner_si_nueva: true } : {}),
  }));

  // Fin de promo: vuelve el precio de lista el día que termina.
  if (s.tipo === "DESCUENTO" && typeof s.datos.hasta === "string") {
    const fin = new Date(`${s.datos.hasta}T23:59:00-03:00`);
    if (!Number.isNaN(fin.getTime())) {
      idsLocal.forEach((idLocal) => {
        filas.push({
          id_solicitud: s.idSolicitud,
          id_producto: s.idProducto,
          id_local: idLocal,
          tipo: "FIN_PROMO",
          estado: "PENDIENTE",
          precio_anterior: precioNuevo,
          precio_nuevo: precioAnterior,
          vence_el: fin.toISOString(),
        });
      });
    }
  }

  await insertarTareasEtiqueta(supabase, filas);
}

export async function rechazarSolicitud(idSolicitud: string, motivo: string): Promise<{ error: string | null }> {
  await exigirGestionInterna();
  const sesion = await usuarioActual();
  if (!sesion) return { error: "Sesión no válida" };

  // El motivo es obligatorio: un rechazo sin explicación termina en un
  // WhatsApp, que es justo lo que este canal viene a reemplazar.
  if (!motivo.trim()) return { error: "Escribí el motivo del rechazo: la marca lo va a leer." };

  const supabase = getSupabaseServerClient();
  const { error } = await supabase
    .from("solicitudes_marca")
    .update({
      estado: "RECHAZADA",
      resuelta_por: sesion.idUsuario,
      resuelta_el: new Date().toISOString(),
      motivo: motivo.trim(),
    })
    .eq("id_solicitud", idSolicitud)
    .eq("estado", "PENDIENTE");

  if (error) return { error: friendlyDbError(error) };

  revalidatePath("/aprobaciones");
  // El motivo del rechazo viaja adentro del mail: si la marca tiene que entrar
  // a buscarlo, no entra, y la semana que viene manda lo mismo.
  await avisarSolicitudResuelta(idSolicitud);
  return { error: null };
}

export type TareaEtiquetaPendiente = {
  idTarea: string;
  producto: string;
  precioAnterior: number | null;
  precioNuevo: number | null;
  tipo: string;
  venceEl: string;
  vencida: boolean;
  /** Precio de una marca que todavía no entró: hasta esa hora el cartel nuevo no se puede poner. */
  entraMasTarde: boolean;
};

/** Las etiquetas que el local tiene que cambiar. */
export async function listarTareasEtiqueta(idLocal?: string): Promise<TareaEtiquetaPendiente[]> {
  await exigirGestionInterna();
  const supabase = getSupabaseServerClient();

  let consulta = supabase
    .from("tareas_etiqueta")
    .select("id_tarea, id_producto, precio_anterior, precio_nuevo, tipo, vence_el, estado, aplicar_al_poner")
    .in("estado", ["PENDIENTE", "VENCIDA"])
    .order("vence_el", { ascending: true })
    .limit(100);
  if (idLocal) consulta = consulta.eq("id_local", idLocal);

  const { data } = await consulta;
  if (!data || data.length === 0) return [];

  const ids = [...new Set(data.map((t) => t.id_producto as string))];
  const { data: productos } = await supabase.from("productos").select("id_producto, nombre").in("id_producto", ids);
  const nombre = new Map((productos ?? []).map((p) => [p.id_producto as string, p.nombre as string]));

  const ahora = Date.now();
  return data.map((t) => ({
    idTarea: t.id_tarea as string,
    producto: nombre.get(t.id_producto as string) ?? "Producto",
    precioAnterior: (t.precio_anterior as number) ?? null,
    precioNuevo: (t.precio_nuevo as number) ?? null,
    tipo: t.tipo as string,
    venceEl: t.vence_el as string,
    // Vencida = el precio ya cambió y la etiqueta no. Acá sí hay riesgo real.
    // No cuenta lo nuevo (no hay cartel viejo a la vista) ni lo de WiiGo que
    // todavía espera el cartel (la caja sigue con el precio viejo).
    vencida: new Date(t.vence_el as string).getTime() < ahora && t.precio_anterior != null && !t.aplicar_al_poner,
    entraMasTarde: !t.aplicar_al_poner && new Date(t.vence_el as string).getTime() > ahora,
  }));
}

/** El local marca que ya cambió la etiqueta. Queda quién y cuándo. */
export async function marcarEtiquetaHecha(idTarea: string): Promise<{ error: string | null }> {
  await exigirGestionInterna();
  const sesion = await usuarioActual();
  if (!sesion) return { error: "Sesión no válida" };

  const supabase = getSupabaseServerClient();
  const ahora = new Date().toISOString();
  // El precio nuevo de una marca que todavía no entró no se puede dar por
  // puesto: el cartel saldría con el viejo y a la hora del cambio nadie se
  // enteraría (pasó con Fruppi el 2026-11-10).
  const { data: hecha, error } = await supabase
    .from("tareas_etiqueta")
    .update({ estado: "HECHA", hecha_por: sesion.idUsuario, hecha_el: ahora })
    .eq("id_tarea", idTarea)
    .in("estado", ["PENDIENTE", "VENCIDA"])
    .or(`aplicar_al_poner.eq.true,vence_el.lte.${ahora}`)
    .select("id_tarea");

  if (error) return { error: friendlyDbError(error) };
  if (!hecha?.length) return { error: "Este precio todavía no entró: cambiá el cartel cuando entre." };

  // Igual que «Lo puse» en Carteles: si era un precio de WiiGo que esperaba el
  // cartel, entra ahora en la caja (antes, desde acá quedaba sin aplicar).
  await aplicarPreciosDeCarteles(supabase, [idTarea], sesion.idUsuario);

  revalidatePath("/aprobaciones");
  revalidatePath("/carteles");
  return { error: null };
}

/**
 * Cuántas cosas hay esperando — para el contador del menú.
 *
 * Solo lo que la persona puede ver y resolver, con las mismas pantallas que
 * arman Mis Tareas (lib/tablero.ts). Antes contaba todo: a Florencia y a Tomás
 * les decía «2 pendientes» por dos cambios de profesionales que solo aprueba
 * el Dueño, y al abrir Mis Tareas no tenían nada (2026-11-12).
 */
export async function contarPendientes(): Promise<{ solicitudes: number; etiquetas: number; etiquetasVencidas: number }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !esRolInterno(sesion.rol)) return { solicitudes: 0, etiquetas: 0, etiquetasVencidas: 0 };
  const veAprobaciones = puedeVerPantalla(sesion, "aprobaciones");
  const veCarteles = veAprobaciones || puedeVerPantalla(sesion, "carteles");
  if (!veCarteles) return { solicitudes: 0, etiquetas: 0, etiquetasVencidas: 0 };

  const supabase = getSupabaseServerClient();
  const ahora = new Date().toISOString();
  const cero = Promise.resolve({ count: 0, error: null });

  const [sol, etq, venc, prof, redes, opiniones, fechas] = await Promise.all([
    veAprobaciones ? supabase.from("solicitudes_marca").select("id_solicitud", { count: "exact", head: true }).eq("estado", "PENDIENTE") : cero,
    // Solo de productos activos: el cartel de uno inactivo no está en la góndola
    // ni en Carteles, y contarlo dejaba un número que nadie podía bajar
    // (las 4 Mermeladas con Azúcar, 2026-11-12).
    supabase
      .from("tareas_etiqueta")
      .select("id_tarea, productos!inner(estado)", { count: "exact", head: true })
      .in("estado", ["PENDIENTE", "VENCIDA"])
      .eq("productos.estado", "ACTIVO"),
    supabase
      .from("tareas_etiqueta")
      .select("id_tarea, productos!inner(estado)", { count: "exact", head: true })
      .in("estado", ["PENDIENTE", "VENCIDA"])
      .eq("productos.estado", "ACTIVO")
      .lt("vence_el", ahora),
    // Lo que mandaron las profesionales desde su espacio. Sin el SQL corrido
    // la tabla no existe y el conteo da error: cuenta como cero.
    veAprobaciones ? supabase.from("cambios_profesional").select("id_cambio", { count: "exact", head: true }).eq("estado", "PENDIENTE") : cero,
    // Historias y reels que avisaron y esperan que los verifiques (sql/profesionales-objetivos-redes.sql).
    veAprobaciones ? supabase.from("publicaciones_profesional").select("id_publicacion", { count: "exact", head: true }).eq("estado", "PENDIENTE") : cero,
    // Opiniones que escribieron los pacientes con su link (sql/profesionales-opiniones-pacientes.sql).
    veAprobaciones
      ? supabase.from("opiniones_profesional").select("id_opinion", { count: "exact", head: true }).eq("origen", "PACIENTE").eq("estado", "PENDIENTE")
      : cero,
    // Fechas mal cargadas de lo fraccionado (sql/correcciones-vencimiento.sql).
    veAprobaciones ? supabase.from("correcciones_vencimiento").select("id_correccion", { count: "exact", head: true }).eq("estado", "PENDIENTE") : cero,
  ]);

  return {
    solicitudes: (sol.count ?? 0) + (prof.error ? 0 : prof.count ?? 0) + (redes.error ? 0 : redes.count ?? 0) + (opiniones.error ? 0 : opiniones.count ?? 0) + (fechas.error ? 0 : fechas.count ?? 0),
    etiquetas: etq.count ?? 0,
    etiquetasVencidas: venc.count ?? 0,
  };
}

/**
 * Aplica los cambios que ya llegaron a su hora de vigencia.
 *
 * Lo llama el cron (ver app/api/cron). Es lo que hace que un precio aprobado
 * a las 15:00 entre recién a las 23:00, con el local cerrado.
 *
 * Idempotente a propósito: si el cron corre dos veces, la segunda no hace
 * nada porque la solicitud ya quedó APLICADA.
 */
export async function aplicarCambiosProgramados(): Promise<{ aplicadas: number; errores: string[] }> {
  const supabase = getSupabaseServerClient();
  const ahora = new Date().toISOString();
  const errores: string[] = [];
  let aplicadas = 0;

  const { data: pendientes } = await supabase
    .from("solicitudes_marca")
    .select("*")
    .eq("estado", "APROBADA")
    .lte("vigencia_desde", ahora)
    .limit(200);

  for (const s of pendientes ?? []) {
    try {
      const datos = (s.datos as Record<string, unknown>) ?? {};
      const idProducto = s.id_producto as string | null;
      const ahoraIso = new Date().toISOString();

      if (s.tipo === "PRECIO") {
        const precio = Number(datos.precio);
        if (!Number.isFinite(precio) || precio <= 0) throw new Error("precio inválido");

        const { data: producto } = await supabase
          .from("productos")
          .select("precio_venta")
          .eq("id_producto", idProducto as string)
          .maybeSingle();
        const anterior = (producto?.precio_venta as number) ?? null;

        // Los dos precios entran juntos cuando la solicitud trae los dos.
        // Aplicar solo el de góndola dejaría el descuento del efectivo
        // desarmado, que es el problema que el formulario único vino a
        // resolver. Las solicitudes viejas traen solo `precio` y siguen
        // funcionando igual.
        const efectivo = Number(datos.precio_efectivo);
        const tieneEfectivo = Number.isFinite(efectivo) && efectivo > 0;

        await supabase
          .from("productos")
          .update({
            precio_venta: precio,
            ...(tieneEfectivo ? { precio_efectivo: efectivo } : {}),
            fecha_actualizacion: ahoraIso,
          })
          .eq("id_producto", idProducto as string);

        await supabase.from("historial_precios").insert({
          id_producto: idProducto,
          precio_anterior: anterior,
          precio_nuevo: precio,
          id_solicitud: s.id_solicitud,
          cambiado_por: s.resuelta_por,
          motivo: s.motivo,
        });

        // Ya entró: su cartel deja de esperar («lo pongo y entra») y queda por
        // cambiar, en rojo, como cualquier cartel de marca con precio viejo.
        await supabase
          .from("tareas_etiqueta")
          .update({ aplicar_al_poner: false })
          .eq("id_solicitud", s.id_solicitud as string)
          .in("estado", ["PENDIENTE", "VENCIDA"]);
      } else if (s.tipo === "PRECIO_EFECTIVO") {
        // El precio de efectivo no va al historial de precios: ese historial es
        // del precio de lista, que es contra el que se mide la liquidación.
        const precio = Number(datos.precio_efectivo);
        if (!Number.isFinite(precio) || precio <= 0) throw new Error("precio de efectivo inválido");
        await supabase
          .from("productos")
          .update({ precio_efectivo: precio, fecha_actualizacion: ahoraIso })
          .eq("id_producto", idProducto as string);
      } else if (s.tipo === "DESCRIPCION") {
        const texto = String(datos.descripcion ?? "").trim();
        if (!texto) throw new Error("descripción vacía");
        await supabase
          .from("productos")
          .update({ descripcion: texto, fecha_actualizacion: ahoraIso })
          .eq("id_producto", idProducto as string);
      } else if (s.tipo === "NOMBRE") {
        const nombre = String(datos.nombre ?? "").trim();
        if (!nombre) throw new Error("nombre vacío");
        await supabase
          .from("productos")
          .update({ nombre, fecha_actualizacion: ahoraIso })
          .eq("id_producto", idProducto as string);
      } else if (s.tipo === "FICHA") {
        // Solo se pisan los campos que la marca mandó: si dejó en blanco los
        // micronutrientes, no se borran los que ya estaban cargados.
        const campos = [
          "kcal_100g",
          "proteinas",
          "carbohidratos",
          "grasas",
          "fibra",
          "sodio",
          "porcion",
          "ingredientes",
          "micronutrientes",
          "origen",
        ] as const;
        const cambio: Record<string, unknown> = {};
        for (const c of campos) if (datos[c] !== null && datos[c] !== undefined) cambio[c] = datos[c];
        if (Object.keys(cambio).length === 0) throw new Error("ficha vacía");

        // Todo producto tiene su fila de ficha, pero se usa upsert por si el
        // producto entró por un camino que no la creó.
        const { error: errorFicha } = await supabase
          .from("ficha_producto")
          .upsert({ id_producto: idProducto, ...cambio }, { onConflict: "id_producto" });
        if (errorFicha) throw new Error(errorFicha.message);
      } else if (s.tipo === "FOTO") {
        const url = String(datos.imagen ?? "").trim();
        if (!url) throw new Error("foto vacía");

        // Sin ranura es la principal: las solicitudes que ya estaban
        // esperando cuando esto se agregó no la traen.
        const ranura: RanuraFoto = esRanuraFoto(datos.ranura) ? datos.ranura : "principal";

        // La foto vive en la ficha, que es donde están las tres. La principal
        // se copia además a `productos.imagen`, que es la que leen el tótem,
        // el asesor y el POS — si solo se escribiera una de las dos, la
        // góndola y la ficha mostrarían fotos distintas del mismo producto.
        await supabase
          .from("ficha_producto")
          .upsert(
            { id_producto: idProducto as string, [COLUMNA_RANURA[ranura]]: url },
            { onConflict: "id_producto" }
          );

        if (ranura === "principal") {
          await supabase
            .from("productos")
            .update({ imagen: url, fecha_actualizacion: ahoraIso })
            .eq("id_producto", idProducto as string);
        }
      } else if (s.tipo === "DESCUENTO") {
        const porcentaje = Number(datos.porcentaje);
        if (!Number.isFinite(porcentaje) || porcentaje <= 0) throw new Error("porcentaje inválido");
        await supabase
          .from("productos")
          .update({ descuento_porcentaje: porcentaje, fecha_actualizacion: ahoraIso })
          .eq("id_producto", idProducto as string);
      } else if (s.tipo === "BAJA_PRODUCTO") {
        // Baja lógica: el producto sale de la góndola pero su historial de
        // ventas y su stock siguen existiendo para la liquidación.
        await supabase
          .from("productos")
          .update({ estado: "INACTIVO", fecha_actualizacion: ahoraIso })
          .eq("id_producto", idProducto as string);
      } else if (s.tipo === "COMBO_PRECIO" || s.tipo === "COMBO_NUEVO") {
        // Normalmente ya entró al aprobar; esto es el reintento si aquella vez falló.
        await aplicarSolicitudCombo(supabase, { tipo: s.tipo as string, id_marca: s.id_marca as string, datos });
      } else if (s.tipo === "PLAN") {
        // El plan nuevo. Solo cambia qué ve la marca en su portal: el royalty
        // y el abono no se tocan acá, se acuerdan aparte. Aprobar esto no es
        // "ya le cobramos más", es "ya lo puede ver".
        const plan = String(datos.plan ?? "");
        if (!PLANES.includes(plan as PlanMarca)) throw new Error("plan no válido");
        await supabase
          .from("marcas")
          .update({ plan })
          .eq("id_marca", s.id_marca as string);
      } else if (s.tipo === "PRODUCTO_NUEVO") {
        const nombre = String(datos.nombre ?? "").trim();
        if (!nombre) throw new Error("nombre vacío");

        // La marca puede proponer una subcategoría que no existe. Se crea acá
        // y no al pedirla: si la solicitud se rechaza, no tiene que quedar una
        // subcategoría vacía dando vueltas en el catálogo.
        let idSubcategoria = (datos.idSubcategoria as string | null) ?? null;
        const subNueva = String(datos.subcategoriaNueva ?? "").trim();
        if (!idSubcategoria && subNueva) {
          const { data: yaEsta } = await supabase
            .from("subcategorias")
            .select("id_subcategoria")
            .eq("id_marca", s.id_marca as string)
            .ilike("nombre", subNueva)
            .maybeSingle();
          if (yaEsta) {
            idSubcategoria = yaEsta.id_subcategoria as string;
          } else {
            const { data: creada } = await supabase
              .from("subcategorias")
              .insert({ id_marca: s.id_marca, nombre: subNueva, estado: "ACTIVA" })
              .select("id_subcategoria")
              .single();
            idSubcategoria = (creada?.id_subcategoria as string) ?? null;
          }
        }

        const { data: creado, error: errorAlta } = await supabase
          .from("productos")
          .insert({
            id_marca: s.id_marca,
            nombre,
            nombre_en: (datos.nombreEn as string | null) ?? null,
            nombre_pt: (datos.nombrePt as string | null) ?? null,
            id_subcategoria: idSubcategoria,
            precio_venta: Number(datos.precio) || null,
            precio_efectivo: Number(datos.precioEfectivo) || null,
            // Sin IVA informado se deja el de la base (la columna no acepta vacío):
            // mandando null, el alta fallaba y el producto nunca entraba (2026-11-07).
            ...(datos.iva != null && Number.isFinite(Number(datos.iva)) ? { iva_porcentaje: Number(datos.iva) } : {}),
            // El costo de la marca NO va en costo_informado (ese es de WiiGo, para
            // la marca propia): va a costos_marca, abajo, y solo si lo informó.
            descripcion: (datos.descripcion as string | null) ?? null,
            imagen: (datos.imagen as string | null) ?? null,
            estado: "ACTIVO",
            visible_asesor: true,
          })
          .select("id_producto")
          .single();
        if (errorAlta) throw new Error(errorAlta.message);

        // Su costo, si lo puso (es opcional desde 2026-11-07). El $1 que se
        // cargaba para poder mandar sin informarlo no cuenta como costo.
        const costoMarca = Number(datos.costo);
        if (Number.isFinite(costoMarca) && costoMarca > 1) {
          await guardarCosto(supabase, {
            idMarca: s.id_marca as string,
            idProducto: creado.id_producto as string,
            costo: costoMarca,
            vigenteDesde: fechaHoraArgentina(new Date()).fecha,
            idUsuario: (s.solicitada_por as string | null) ?? null,
          });
        }

        // La ficha del asesor, si la mandó. Es lo que el cliente lee en el
        // tótem: un producto con ficha se vende más que uno sin ficha, y el
        // dato está impreso en el envase de la marca — es suyo, no de WiiGo.
        //
        // Las fotos de más también viven en la ficha, así que si la marca
        // mandó fotos pero no cargó ningún dato nutricional, la fila se crea
        // igual: es el único lugar donde pueden colgarse.
        const ficha = datos.ficha as Record<string, unknown> | null;
        const extra = Array.isArray(datos.fotosExtra) ? (datos.fotosExtra as string[]) : [];
        const hayFicha = ficha && Object.values(ficha).some((v) => v !== null);

        if (hayFicha || extra.length > 0) {
          await supabase.from("ficha_producto").insert({
            id_producto: creado.id_producto,
            ...(ficha ?? {}),
            foto_extra_1: extra[0] ?? null,
            foto_extra_2: extra[1] ?? null,
            estado: "ACTIVA",
          });
        }

        // Todo producto necesita al menos una variante para tener stock. Sin
        // esto el producto entra pero no se puede recibir ni vender. El SKU y
        // el código salen del mismo generador que usa la pantalla de
        // Productos, para que no se repitan entre los dos caminos.
        //
        // Si la marca mandó sabores, se crea uno por cada uno; si no, la
        // variante "Único" de siempre. El código de barras es el que vino
        // impreso en el envase cuando lo hay: generarle uno nuevo a un
        // producto que ya trae el suyo obliga a pegarle un sticker encima al
        // pedo.
        const variantesPedidas = Array.isArray(datos.variantes)
          ? (datos.variantes as { nombre: string; codigoBarras: string | null; precio: number | null }[])
          : [];

        const aCrear = variantesPedidas.length
          ? variantesPedidas
          : [
              {
                nombre: "Único",
                codigoBarras: (datos.codigoBarras as string | null) ?? null,
                precio: null,
              },
            ];

        for (const [i, v] of aCrear.entries()) {
          await supabase.from("variantes_producto").insert({
            id_producto: creado.id_producto,
            nombre: v.nombre || "Único",
            sku: await generarSkuVariante(supabase, s.id_marca as string),
            codigo_barras: v.codigoBarras || (await generarCodigoBarrasVariante(supabase)),
            precio_venta: v.precio ?? null,
            stock_minimo: 0,
            stock_objetivo: 0,
            orden: i,
          });
        }

        await supabase
          .from("solicitudes_marca")
          .update({ id_producto: creado.id_producto })
          .eq("id_solicitud", s.id_solicitud);
      }

      await supabase
        .from("solicitudes_marca")
        .update({ estado: "APLICADA", aplicada_el: new Date().toISOString() })
        .eq("id_solicitud", s.id_solicitud)
        .eq("estado", "APROBADA");

      aplicadas++;
    } catch (err) {
      errores.push(`${s.id_solicitud}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // WiiGo: lo que pasó a la venta y nadie le puso el cartel entra ahora, al
  // cierre del turno, como lo de las marcas (lib/tareasEtiqueta.ts).
  try {
    const propios = await aplicarPreciosPropiosDelTurno(supabase);
    if (propios > 0) {
      aplicadas += propios;
      revalidatePath("/precios");
      revalidatePath("/carteles");
    }
  } catch (err) {
    errores.push(`precios WiiGo: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Las etiquetas que pasaron su hora sin hacerse quedan VENCIDAS: ahí el
  // sistema ya cobra el precio nuevo y el cartel dice el viejo.
  await supabase
    .from("tareas_etiqueta")
    .update({ estado: "VENCIDA" })
    .eq("estado", "PENDIENTE")
    .lt("vence_el", ahora);

  if (aplicadas > 0) {
    revalidatePath("/aprobaciones");
    revalidatePath("/productos");
  }
  return { aplicadas, errores };
}
