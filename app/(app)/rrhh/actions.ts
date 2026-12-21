"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionConPermisos, tienePermiso, PERMISOS } from "@/lib/permisos";
import { fechaHoraArgentina, minutosDeHora } from "@/lib/horarios";
import { puedeCerrarseAguinaldo } from "@/lib/aguinaldo";
import { devueltoParcialPorVenta, devueltoPorDetalle, netearRenglon } from "@/lib/devueltoPorDetalle";
import { armarTramos, horasDeTramos, quedoSinSalida, type MarcaDia } from "@/lib/tramos";
import { equipoDeHoy, type EquipoHoy } from "@/lib/equipoHoy";
import { presentismoDesde, rigePresentismo } from "@/lib/presentismoDesde";
import { mesAnterior } from "@/lib/mesVencido";

async function requireAcceso() {
  const sesion = await obtenerSesionConPermisos();
  if (!tienePermiso(sesion, PERMISOS.GESTIONAR_NOMINA)) return "No tenés permiso para hacer esto.";
  return null;
}

const PARAMETROS_PRESENTISMO = [
  "PRESENTISMO_MAX_TARDANZAS",
  "PRESENTISMO_MAX_FALTAS",
  "PRESENTISMO_MAX_SALIDAS_ANTICIPADAS",
  "PRESENTISMO_TARDANZAS_PARA_PARCIAL",
  "PRESENTISMO_PORCENTAJE_INCENTIVO",
] as const;

export type ParametrosPresentismo = Record<(typeof PARAMETROS_PRESENTISMO)[number], number>;

export async function obtenerParametrosPresentismo(): Promise<ParametrosPresentismo> {
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("configuracion").select("parametro, valor").in("parametro", [...PARAMETROS_PRESENTISMO]);
  const mapa = new Map((data ?? []).map((r) => [r.parametro as string, Number(r.valor)]));
  return {
    PRESENTISMO_MAX_TARDANZAS: mapa.get("PRESENTISMO_MAX_TARDANZAS") ?? 2,
    PRESENTISMO_MAX_FALTAS: mapa.get("PRESENTISMO_MAX_FALTAS") ?? 1,
    PRESENTISMO_MAX_SALIDAS_ANTICIPADAS: mapa.get("PRESENTISMO_MAX_SALIDAS_ANTICIPADAS") ?? 1,
    PRESENTISMO_TARDANZAS_PARA_PARCIAL: mapa.get("PRESENTISMO_TARDANZAS_PARA_PARCIAL") ?? 1,
    PRESENTISMO_PORCENTAJE_INCENTIVO: mapa.get("PRESENTISMO_PORCENTAJE_INCENTIVO") ?? 10,
  };
}

export async function actualizarParametrosPresentismo(formData: FormData): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  try {
    const supabase = getSupabaseServerClient();
    for (const parametro of PARAMETROS_PRESENTISMO) {
      const valor = formData.get(parametro);
      if (valor === null) continue;
      const { data: existente } = await supabase.from("configuracion").select("parametro").eq("parametro", parametro).maybeSingle();
      const { error } = existente
        ? await supabase.from("configuracion").update({ valor: String(valor) }).eq("parametro", parametro)
        : await supabase.from("configuracion").insert({ parametro, valor: String(valor) });
      if (error) return { error: friendlyDbError(error) };
    }
    revalidatePath("/rrhh");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo guardar" };
  }
}

export type PresentismoFila = {
  idPersona: string;
  nombre: string;
  tardanzas: number;
  faltas: number;
  salidasAnticipadas: number;
  licenciaParticularSinGoce: boolean;
  resultado: "COMPLETO" | "PARCIAL" | "PERDIDO";
};

function diasDelPeriodo(periodo: string) {
  const [anio, mes] = periodo.split("-").map(Number);
  const desde = new Date(anio, mes - 1, 1);
  const hastaReal = new Date(anio, mes, 0);
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const hasta = hastaReal < hoy ? hastaReal : hoy;
  return { desde, hasta };
}

// Devuelve, por persona, el set de fechas (YYYY-MM-DD) cubiertas por
// cualquier licencia que se superponga con el período — esos días no
// cuentan como falta, estén o no con goce de sueldo.
async function diasConLicenciaPorPersona(supabase: ReturnType<typeof getSupabaseServerClient>, idsPersona: string[], desdeStr: string, hastaStr: string) {
  const { data: licencias } = await supabase
    .from("licencias")
    .select("id_persona, tipo, fecha_desde, fecha_hasta, con_goce_sueldo")
    .in("id_persona", idsPersona.length > 0 ? idsPersona : ["00000000-0000-0000-0000-000000000000"])
    .lte("fecha_desde", hastaStr)
    .gte("fecha_hasta", desdeStr);

  const diasPorPersona = new Map<string, Set<string>>();
  const sinGocePorPersona = new Map<string, boolean>();
  for (const l of licencias ?? []) {
    const desdeClamp = (l.fecha_desde as string) < desdeStr ? desdeStr : (l.fecha_desde as string);
    const hastaClamp = (l.fecha_hasta as string) > hastaStr ? hastaStr : (l.fecha_hasta as string);
    const set = diasPorPersona.get(l.id_persona as string) ?? new Set<string>();
    const cursor = new Date(`${desdeClamp}T00:00:00`);
    const fin = new Date(`${hastaClamp}T00:00:00`);
    while (cursor <= fin) {
      set.add(cursor.toISOString().slice(0, 10));
      cursor.setDate(cursor.getDate() + 1);
    }
    diasPorPersona.set(l.id_persona as string, set);
    if (l.tipo === "PARTICULAR" && l.con_goce_sueldo === false) sinGocePorPersona.set(l.id_persona as string, true);
  }
  return { diasPorPersona, sinGocePorPersona };
}

export async function calcularPresentismoMes(periodo: string): Promise<PresentismoFila[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const params = await obtenerParametrosPresentismo();

  const { data: personas } = await supabase
    .from("personas")
    .select("id_persona, nombre, apellido, id_horario, fecha_ingreso")
    .eq("estado", "ACTIVO")
    .not("id_horario", "is", null);

  const idsHorario = [...new Set((personas ?? []).map((p) => p.id_horario as string))];
  const { data: horarios } = await supabase
    .from("horarios_trabajo")
    .select("id_horario, dias_semana")
    .in("id_horario", idsHorario.length > 0 ? idsHorario : ["00000000-0000-0000-0000-000000000000"]);
  const horarioPorId = new Map((horarios ?? []).map((h) => [h.id_horario as string, h.dias_semana as number[]]));

  const { desde, hasta } = diasDelPeriodo(periodo);
  const desdeStr = desde.toISOString().slice(0, 10);
  const hastaStr = hasta.toISOString().slice(0, 10);

  // Se pide un día de margen a cada lado y se filtra por fecha-Argentina en
  // JS después — el rango en la consulta es solo para no traer de más, no
  // hace falta que sea exacto (fecha_hora guarda el instante en UTC).
  const idsPersona = (personas ?? []).map((p) => p.id_persona as string);
  const { data: fichajesCrudos } = await supabase
    .from("fichajes")
    .select("id_persona, tipo, fecha_hora, estado, justificado")
    .in("id_persona", idsPersona.length > 0 ? idsPersona : ["00000000-0000-0000-0000-000000000000"])
    .gte("fecha_hora", `${desdeStr}T00:00:00Z`)
    .lte("fecha_hora", `${hastaStr}T23:59:59Z`);

  const fichajes = (fichajesCrudos ?? [])
    .map((f) => ({ ...f, fechaArg: fechaHoraArgentina(f.fecha_hora as string).fecha }))
    .filter((f) => f.fechaArg >= desdeStr && f.fechaArg <= hastaStr);

  const { diasPorPersona: diasConLicencia, sinGocePorPersona } = await diasConLicenciaPorPersona(supabase, idsPersona, desdeStr, hastaStr);
  // Un feriado no es una falta: ese día no se esperaba a nadie.
  const { data: feriadosData } = await supabase.from("feriados").select("fecha").gte("fecha", desdeStr).lte("fecha", hastaStr);
  const feriados = new Set((feriadosData ?? []).map((f) => f.fecha as string));
  const hoyArgentina = fechaHoraArgentina().fecha;

  const resultado: PresentismoFila[] = [];
  for (const p of personas ?? []) {
    const diasSemana = horarioPorId.get(p.id_horario as string);
    if (!diasSemana) continue;
    const fichajesPersona = fichajes.filter((f) => f.id_persona === p.id_persona);
    const diasLicenciaPersona = diasConLicencia.get(p.id_persona as string) ?? new Set<string>();

    const tardanzas = fichajesPersona.filter((f) => f.tipo === "ENTRADA" && f.estado === "TARDE" && !f.justificado).length;
    const salidasAnticipadas = fichajesPersona.filter((f) => f.tipo === "SALIDA" && f.estado === "ANTICIPADA" && !f.justificado).length;

    const diasEsperados: string[] = [];
    // Antes de su fecha de ingreso no trabajaba: esos días no son faltas.
    const ingreso = (p.fecha_ingreso as string | null) ?? "";
    const cursor = new Date(desde);
    while (cursor <= hasta) {
      const isoDow = cursor.getDay() === 0 ? 7 : cursor.getDay();
      const fechaCursor = cursor.toISOString().slice(0, 10);
      // Hoy tampoco cuenta todavía: puede estar por fichar (mismo criterio que la grilla de Asistencia).
      if (diasSemana.includes(isoDow) && !diasLicenciaPersona.has(fechaCursor) && !feriados.has(fechaCursor) && fechaCursor < hoyArgentina && fechaCursor >= ingreso) {
        diasEsperados.push(fechaCursor);
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    const diasConEntrada = new Set(fichajesPersona.filter((f) => f.tipo === "ENTRADA").map((f) => f.fechaArg));
    const faltas = diasEsperados.filter((d) => !diasConEntrada.has(d)).length;
    const licenciaParticularSinGoce = sinGocePorPersona.get(p.id_persona as string) ?? false;

    let resultadoPresentismo: PresentismoFila["resultado"] = "COMPLETO";
    if (faltas >= params.PRESENTISMO_MAX_FALTAS || tardanzas > params.PRESENTISMO_MAX_TARDANZAS || salidasAnticipadas > params.PRESENTISMO_MAX_SALIDAS_ANTICIPADAS) {
      resultadoPresentismo = "PERDIDO";
    } else if (tardanzas >= params.PRESENTISMO_TARDANZAS_PARA_PARCIAL || licenciaParticularSinGoce) {
      resultadoPresentismo = "PARCIAL";
    }

    resultado.push({
      idPersona: p.id_persona as string,
      nombre: `${p.nombre as string} ${(p.apellido as string | null) ?? ""}`.trim(),
      tardanzas,
      faltas,
      salidasAnticipadas,
      licenciaParticularSinGoce,
      resultado: resultadoPresentismo,
    });
  }
  return resultado.sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export type FilaPlanilla = {
  fecha: string;
  horaEntrada: string | null;
  horaSalida: string | null;
  horasTrabajadas: number | null;
  tardanza: boolean;
  salidaAnticipada: boolean;
};

// Detalle día por día de un empleado en el mes — a diferencia de
// calcularPresentismoMes (que solo cuenta), esto muestra la hora concreta
// de entrada/salida y las horas trabajadas por día.
export async function listarPlanillaHoraria(idPersona: string, periodo: string): Promise<FilaPlanilla[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const [anio, mes] = periodo.split("-").map(Number);
  const desdeStr = `${periodo}-01`;
  const ultimoDia = new Date(anio, mes, 0).getDate();
  const hastaStr = `${periodo}-${String(ultimoDia).padStart(2, "0")}`;

  const [{ data: fichajes }, { data: horarios }] = await Promise.all([
    supabase
      .from("fichajes")
      .select("tipo, fecha_hora, estado, id_horario")
      .eq("id_persona", idPersona)
      .gte("fecha_hora", `${desdeStr}T00:00:00Z`)
      .lte("fecha_hora", `${hastaStr}T23:59:59Z`)
      .order("fecha_hora", { ascending: true }),
    supabase.from("horarios_trabajo").select("id_horario, hora_entrada"),
  ]);
  const inicioDe = new Map((horarios ?? []).map((h) => [h.id_horario as string, h.hora_entrada as string]));

  // Las marcas de cada día, en orden. Las horas se suman por tramo (cada
  // entrada con su salida): con dos turnos el mismo día no se cuentan las
  // horas del medio. Llegar antes del turno no suma. Ver lib/tramos.ts.
  const porDia = new Map<string, MarcaDia<string>[]>();
  for (const f of fichajes ?? []) {
    const enArgentina = fechaHoraArgentina(f.fecha_hora as string);
    const fecha = enArgentina.fecha;
    if (fecha < desdeStr || fecha > hastaStr) continue;
    const marcas = porDia.get(fecha) ?? [];
    marcas.push({
      tipo: f.tipo as string,
      hora: enArgentina.hora,
      dato: (f.estado as string) ?? "",
      cuentaDesde: f.tipo === "ENTRADA" && f.id_horario ? inicioDe.get(f.id_horario as string) ?? null : null,
    });
    porDia.set(fecha, marcas);
  }

  return [...porDia.entries()]
    .map(([fecha, marcas]) => {
      const tramos = armarTramos(marcas);
      const entradas = tramos.filter((t) => t.entrada);
      const salidas = tramos.filter((t) => t.salida);
      return {
        fecha,
        horaEntrada: entradas[0]?.entrada?.hora ?? null,
        horaSalida: salidas[salidas.length - 1]?.salida?.hora ?? null,
        horasTrabajadas: horasDeTramos(tramos),
        tardanza: entradas.some((t) => t.entrada?.dato === "TARDE"),
        salidaAnticipada: salidas.some((t) => t.salida?.dato === "ANTICIPADA"),
      };
    })
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export type FichajePendiente = {
  idPersona: string;
  nombre: string;
  fecha: string;
  horaEntrada: string;
};

// Días de los últimos 30 en los que hay ENTRADA pero nunca se fichó la
// SALIDA — el día de hoy queda afuera a propósito porque todavía puede
// ficharla más tarde.
export async function listarFichajesPendientesSalida(): Promise<FichajePendiente[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const desde = new Date();
  desde.setDate(desde.getDate() - 30);

  const { data: fichajes } = await supabase
    .from("fichajes")
    .select("id_persona, tipo, fecha_hora")
    .gte("fecha_hora", desde.toISOString())
    .order("fecha_hora", { ascending: true });

  // Pendiente: el día terminó con una entrada sin su salida (con dos turnos,
  // la del segundo tramo).
  const porPersonaDia = new Map<string, MarcaDia<null>[]>();
  for (const f of fichajes ?? []) {
    const enArgentina = fechaHoraArgentina(f.fecha_hora as string);
    const clave = `${f.id_persona}|${enArgentina.fecha}`;
    const marcas = porPersonaDia.get(clave) ?? [];
    marcas.push({ tipo: f.tipo as string, hora: enArgentina.hora, dato: null });
    porPersonaDia.set(clave, marcas);
  }

  const hoy = fechaHoraArgentina().fecha;
  const pendientes: { idPersona: string; fecha: string; horaEntrada: string }[] = [];
  for (const [clave, marcas] of porPersonaDia) {
    const [idPersona, fecha] = clave.split("|");
    const tramos = armarTramos(marcas);
    if (fecha !== hoy && quedoSinSalida(tramos)) pendientes.push({ idPersona, fecha, horaEntrada: tramos[tramos.length - 1].entrada!.hora });
  }
  if (pendientes.length === 0) return [];

  const idsPersona = [...new Set(pendientes.map((p) => p.idPersona))];
  const { data: personas } = await supabase.from("personas").select("id_persona, nombre, apellido").in("id_persona", idsPersona);
  const nombrePorId = new Map((personas ?? []).map((p) => [p.id_persona as string, `${p.nombre as string} ${(p.apellido as string | null) ?? ""}`.trim()]));

  return pendientes
    .map((p) => ({ idPersona: p.idPersona, nombre: nombrePorId.get(p.idPersona) ?? "—", fecha: p.fecha, horaEntrada: p.horaEntrada }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
}

// Carga a mano la salida real de un día que quedó sin fichar — queda
// marcada como "justificado" y con quién la completó, para que se note en
// una auditoría que no fue un fichaje automático de la tablet.
export async function completarSalidaManual(idPersona: string, fecha: string, horaSalida: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: persona } = await supabase.from("personas").select("id_horario").eq("id_persona", idPersona).maybeSingle();
    let estado = "SIN_HORARIO";
    if (persona?.id_horario) {
      const { data: horario } = await supabase
        .from("horarios_trabajo")
        .select("hora_salida, tolerancia_minutos")
        .eq("id_horario", persona.id_horario as string)
        .maybeSingle();
      if (horario?.hora_salida) {
        const diffMin = minutosDeHora(horaSalida) - minutosDeHora(horario.hora_salida as string);
        estado = diffMin < -(horario.tolerancia_minutos as number) ? "ANTICIPADA" : "A_TIEMPO";
      }
    }

    // Se guarda como si fuera las horaSalida:00 en Argentina — como acá no
    // se puede usar Intl para "armar" una fecha (solo para leerla), se resta
    // el offset fijo de Argentina (UTC-3) a mano para obtener el instante UTC correcto.
    const fechaHoraUTC = new Date(`${fecha}T${horaSalida}:00.000-03:00`);

    const { error } = await supabase.from("fichajes").insert({
      id_persona: idPersona,
      tipo: "SALIDA",
      fecha_hora: fechaHoraUTC.toISOString(),
      estado,
      justificado: true,
      usuario: `${sesion?.nombre ?? "Admin"} (completado manual)`,
    });
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/rrhh");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo completar el fichaje" };
  }
}

// ===================== VACACIONES Y LICENCIAS (RR.HH. — Fase 3) =====================
// Vos (RR.HH.) las cargás directamente ya "aprobadas" — no hay pantalla de
// solicitud para el empleado ni bandeja de aprobación todavía (no existe el
// rol "Encargado" para eso); si hace falta más adelante, se suma aparte.

// Mínimo legal según antigüedad (Art. 150/151 LCT) — no contempla días
// extra que algún convenio colectivo específico pudiera sumar por encima
// del mínimo, porque esos términos varían por convenio y no están cargados
// en el sistema. Ajustá a mano si tu convenio da más días que el legal.
function calcularDiasVacacionesLegales(fechaIngresoStr: string, anio: number): number {
  const fechaIngreso = new Date(`${fechaIngresoStr}T00:00:00`);
  const inicioAnio = new Date(anio, 0, 1);
  const finAnio = new Date(anio, 11, 31);
  if (fechaIngreso > finAnio) return 0;

  const desde = fechaIngreso > inicioAnio ? fechaIngreso : inicioAnio;
  const diasTrabajadosEnAnio = Math.floor((finAnio.getTime() - desde.getTime()) / 86400000) + 1;

  // Si no llegó a trabajar al menos medio año, la licencia es proporcional:
  // 1 día cada 20 trabajados (Art. 153 LCT) — típico en el año de ingreso.
  if (diasTrabajadosEnAnio < 183) return Math.floor(diasTrabajadosEnAnio / 20);

  let antiguedad = anio - fechaIngreso.getFullYear();
  const aniversarioEsteAnio = new Date(anio, fechaIngreso.getMonth(), fechaIngreso.getDate());
  if (aniversarioEsteAnio > finAnio) antiguedad -= 1;

  if (antiguedad <= 5) return 14;
  if (antiguedad <= 10) return 21;
  if (antiguedad <= 20) return 28;
  return 35;
}

function diasEntre(desdeStr: string, hastaStr: string) {
  const desde = new Date(`${desdeStr}T00:00:00`);
  const hasta = new Date(`${hastaStr}T00:00:00`);
  return Math.max(0, Math.floor((hasta.getTime() - desde.getTime()) / 86400000) + 1);
}

// ===================== PERSONAL =====================
//
// La gente, agrupada por sucursal, con lo que falta de cada uno.
//
// Existe aparte de `listarPersonas` (que es de Organización) porque RR.HH.
// necesita algo que ahí no se mira: si esa persona puede cobrar. El sueldo
// vive en `usuarios` y el legajo en `personas`, y se puede tener un legajo
// perfecto sin el vínculo entre los dos — esa persona no aparece nunca en la
// nómina y nadie se entera hasta que se cierra el mes.

export type PersonaDeRrhh = {
  idPersona: string;
  nombre: string;
  idLocal: string | null;
  local: string;
  puesto: string | null;
  fechaIngreso: string | null;
  /** Null si no tiene usuario vinculado: sin esto no puede cobrar. */
  idUsuario: string | null;
  sueldoBase: number | null;
  valorHora: number | null;
  /** Lo que le falta al legajo, en orden de importancia. */
  faltantes: string[];
  /** El más grave de los faltantes, o null si está completo. */
  problema: "NO_COBRA" | "SIN_SUELDO" | "SIN_INGRESO" | "INCOMPLETO" | null;
  /** EMPLEADO, EXTERNO (tercerizado) o SOCIO, como está en Organización. */
  tipo: string;
  /** "Turno mañana · 9 a 15 h", o null sin horario asignado. */
  horario: string | null;
  tieneDni: boolean;
  tieneCuil: boolean;
  /** Vencimiento del seguro de accidentes personales (null sin cargar o sin el SQL nuevo). */
  seguroVence: string | null;
};

export async function listarPersonalRrhh(): Promise<PersonaDeRrhh[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const [personasRes, usuariosRes, localesRes, asignacionesRes, puestosRes, horariosRes, segurosRes, librePorPersonaRes] = await Promise.all([
    supabase
      .from("personas")
      .select("id_persona, nombre, apellido, id_local, fecha_ingreso, dni, cuil, tipo, id_horario")
      .eq("estado", "ACTIVO")
      .order("nombre", { ascending: true }),
    supabase.from("usuarios").select("id_usuario, id_persona, sueldo_base, valor_hora").eq("estado", "ACTIVO"),
    supabase.from("locales").select("id_local, nombre"),
    supabase.from("persona_puestos").select("id_persona, id_puesto, es_principal"),
    supabase.from("puestos").select("id_puesto, nombre"),
    supabase.from("horarios_trabajo").select("id_horario, nombre, hora_entrada, hora_salida"),
    // Columna nueva (sql/personas-ficha.sql): si todavía no existe, esta
    // consulta falla sola y la lista sigue sin el dato del seguro.
    supabase.from("personas").select("id_persona, seguro_ap_vence").eq("estado", "ACTIVO"),
    // Ídem con sql/personas-horario-libre.sql.
    supabase.from("personas").select("id_persona").eq("estado", "ACTIVO").eq("horario_libre", true),
  ]);
  const libres = new Set(librePorPersonaRes.error ? [] : (librePorPersonaRes.data ?? []).map((x) => x.id_persona as string));
  const hhmm = (t: string | null) => (t ?? "").slice(0, 5).replace(/^0/, "");
  const horarioPorId = new Map(
    (horariosRes.data ?? []).map((h) => [h.id_horario as string, `${h.nombre} · ${hhmm(h.hora_entrada as string)} a ${hhmm(h.hora_salida as string)} h`])
  );
  const seguroPorPersona = new Map(
    segurosRes.error ? [] : (segurosRes.data ?? []).map((s) => [s.id_persona as string, (s.seguro_ap_vence as string | null) ?? null])
  );

  const usuarioPorPersona = new Map(
    (usuariosRes.data ?? []).filter((u) => u.id_persona).map((u) => [u.id_persona as string, u])
  );
  const localPorId = new Map((localesRes.data ?? []).map((l) => [l.id_local as string, l.nombre as string]));
  const nombrePuesto = new Map((puestosRes.data ?? []).map((p) => [p.id_puesto as string, p.nombre as string]));
  const puestoPorPersona = new Map<string, string>();
  for (const a of asignacionesRes.data ?? []) {
    const nombre = nombrePuesto.get(a.id_puesto as string);
    if (!nombre) continue;
    // El principal gana; si no hay ninguno marcado, queda el primero.
    if (a.es_principal || !puestoPorPersona.has(a.id_persona as string)) {
      puestoPorPersona.set(a.id_persona as string, nombre);
    }
  }

  return (personasRes.data ?? []).map((p) => {
    const idPersona = p.id_persona as string;
    const usuario = usuarioPorPersona.get(idPersona);
    const sueldoBase = (usuario?.sueldo_base as number | null) ?? null;
    const valorHora = (usuario?.valor_hora as number | null) ?? null;
    const cobra = Boolean(usuario) && ((sueldoBase ?? 0) > 0 || (valorHora ?? 0) > 0);

    const faltantes: string[] = [];
    if (!usuario) faltantes.push("usuario vinculado");
    else if (!cobra) faltantes.push("sueldo o valor hora");
    if (!p.fecha_ingreso) faltantes.push("fecha de ingreso");
    if (!p.cuil) faltantes.push("CUIL");
    if (!p.dni) faltantes.push("DNI");

    // El orden importa: el primero es el que se muestra en la chapita, y los
    // dos de arriba significan que esa persona no cobra.
    const problema: PersonaDeRrhh["problema"] = !usuario
      ? "NO_COBRA"
      : !cobra
        ? "SIN_SUELDO"
        : !p.fecha_ingreso
          ? "SIN_INGRESO"
          : faltantes.length > 0
            ? "INCOMPLETO"
            : null;

    return {
      idPersona,
      nombre: [p.nombre, p.apellido].filter(Boolean).join(" "),
      idLocal: (p.id_local as string | null) ?? null,
      local: p.id_local ? localPorId.get(p.id_local as string) ?? "Sucursal" : "Sin sucursal asignada",
      puesto: puestoPorPersona.get(idPersona) ?? null,
      fechaIngreso: (p.fecha_ingreso as string | null) ?? null,
      idUsuario: (usuario?.id_usuario as string | null) ?? null,
      sueldoBase,
      valorHora,
      faltantes,
      problema,
      tipo: (p.tipo as string) ?? "EMPLEADO",
      horario: p.id_horario ? horarioPorId.get(p.id_horario as string) ?? null : libres.has(idPersona) ? "Horario libre" : null,
      tieneDni: Boolean(p.dni),
      tieneCuil: Boolean(p.cuil),
      seguroVence: seguroPorPersona.get(idPersona) ?? null,
    };
  });
}

// ===================== DASHBOARD =====================
//
// El pantallazo del mes. Contesta, en este orden:
//   1. Cuánto cuesta el equipo y qué parte de las ventas se lleva.
//   2. Cómo se reparte: el local (los que cobran por hora), la administración
//      (sueldo fijo) y los servicios tercerizados (honorarios).
//   3. Cuánto cuesta y cuánto vende cada turno del local.
//   4. Quién está hoy y qué está trabado.
// Sin gráficos de evolución a propósito: con cinco empleados una línea de
// tendencia dibuja una historia que no existe.

export type EstadoSueldo = "PAGADO" | "CERRADO" | "ESTIMADO" | "SIN_CERRAR";

export type DashboardRrhh = {
  periodo: string;
  esMesActual: boolean;
  costoTotal: number;
  /** Lo facturado en el mes (con IVA, todas las marcas). Solo de referencia. */
  facturado: number;
  /** Lo que gana WiiGo, sin IVA: comisión + venta propia + fees de marcas. */
  ingresos: {
    comision: number;
    ventaPropia: number;
    /** De la venta propia, lo que quedó con IVA porque la regla de Rentabilidad
     *  no lo saca (efectivo sin factura). Se avisa en pantalla. */
    ventaPropiaConIva: number;
    fees: number;
    total: number;
  };
  /** El indicador: lo que cuesta el equipo sobre los ingresos netos, en %. */
  porcentajeIngresos: number | null;
  /** Lo mismo sobre lo facturado, para comparar. */
  porcentajeFacturado: number | null;
  /** Cuánto habría que ingresar para que el equipo sea el META_COSTO_LABORAL %. */
  ingresoParaMeta: number;
  /** Y cuánto habría que facturar para eso, con la mezcla de este mes. */
  facturadoParaMeta: number | null;
  grupos: {
    clave: "LOCAL" | "ADMINISTRACION" | "TERCERIZADOS";
    nombre: string;
    detalle: string;
    total: number;
    gente: {
      nombre: string;
      detalle: string;
      monto: number;
      /** El sueldo de un por hora todavía sin cerrar se proyecta a fin de mes. */
      proyectado: boolean;
      /** Para los proyectados que cobran por hora: lo real hasta hoy. */
      hastaHoy: { monto: number; horas: number | null } | null;
      estado: { texto: string; tono: "bien" | "ojo" | "mal" | "gris" };
    }[];
  }[];
  turnos: {
    nombre: string;
    horario: string;
    quien: string[];
    /** Horas del mes (proyectadas a fin de mes si el mes está en curso). */
    horas: number | null;
    /** Las fichadas de verdad hasta hoy; distinto de `horas` solo si se proyectó. */
    horasHastaHoy: number | null;
    cuesta: number;
    vende: number;
    /** Lo que le queda a WiiGo de lo que vendió el turno (ingreso neto). */
    ingreso: number;
    rinde: number | null;
  }[];
  ventasFueraDeTurno: number;
  /** Lo que conviene apartar por mes para el aguinaldo de los empleados. */
  aguinaldoPorMes: number;
  hoy: {
    turnoActual: string | null;
    trabajando: { nombre: string; desde: string }[];
    deLicencia: { nombre: string; tipo: string }[];
    sinFichar: string[];
  } | null;
  avisos: { clave: string; titulo: string; detalle: string; n: number; href: string }[];
  /** Lo que ya se gastó en el mes: los sueldos hasta ahora y los honorarios ya pagados. */
  llevasGastado: { total: number; sueldos: number; honorarios: number };
  /** Lo que van a costar al cierre, separado (el total es costoTotal). */
  alCierre: { sueldos: number; honorarios: number };
  /** El mes de cada empleado, para el tablero simple (Gonzalo, 2026-11-12). */
  mesDeCadaUno: {
    idPersona: string;
    nombre: string;
    detalle: string;
    porHora: boolean;
    horas: number | null;
    horasEnCurso: number;
    lleva: number;
    presentismoMonto: number;
    presentismo: { texto: string; tono: "bien" | "ojo" | "mal" | "gris" };
    tardanzas: number | null;
    faltas: number | null;
    adelantos: number;
    alCierre: number;
    proyectado: boolean;
    conPlanilla: boolean;
    sueldo: { texto: string; tono: "bien" | "ojo" | "mal" | "gris" };
  }[];
  /** Quién está trabajando ahora (solo el mes en curso). */
  ahora: EquipoHoy | null;
};

// El costo laboral sano para un negocio que vive de comisiones: hasta el 35%
// de los ingresos netos. Mismo número que el semáforo de PantallazoRrhh.
const META_COSTO_LABORAL = 35;

const quitarTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export async function armarDashboardRrhh(periodoPedido?: string): Promise<DashboardRrhh> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const ahora = fechaHoraArgentina();
  const hoy = ahora.fecha;
  const periodoActual = hoy.slice(0, 7);
  const periodo = periodoPedido && /^\d{4}-\d{2}$/.test(periodoPedido) ? periodoPedido : periodoActual;
  const esMesActual = periodo === periodoActual;
  const [anio, mes] = periodo.split("-").map(Number);
  const diasDelMes = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const diaDeHoy = Number(hoy.slice(8, 10));
  const desdeMes = `${periodo}-01T00:00:00-03:00`;
  const hastaMes = `${periodo}-${String(diasDelMes).padStart(2, "0")}T23:59:59-03:00`;

  const [novedades, gente, pendientes, licenciasRes, fichajesRes, personasRes, horariosRes, categoriasRes, presentismoMes, feriadosRes, equipo, paramsPresentismo] = await Promise.all([
    obtenerNovedadesMes(periodo),
    listarPersonalRrhh(),
    listarFichajesPendientesSalida(),
    supabase
      .from("licencias")
      .select("id_persona, tipo, fecha_desde, fecha_hasta")
      .lte("fecha_desde", hoy)
      .gte("fecha_hasta", hoy),
    supabase
      .from("fichajes")
      .select("id_persona, tipo, fecha_hora")
      .gte("fecha_hora", `${hoy}T00:00:00-03:00`)
      .lte("fecha_hora", `${hoy}T23:59:59-03:00`)
      .order("fecha_hora", { ascending: true }),
    supabase.from("personas").select("id_persona, nombre, apellido, tipo, id_horario, fecha_ingreso").eq("estado", "ACTIVO"),
    supabase.from("horarios_trabajo").select("id_horario, nombre, hora_entrada, hora_salida, dias_semana").eq("estado", "ACTIVO"),
    supabase.from("categorias_gasto").select("id_categoria, nombre").eq("estado", "ACTIVA"),
    calcularPresentismoMes(periodo),
    supabase.from("feriados").select("fecha").gte("fecha", `${periodo}-01`).lte("fecha", `${periodo}-${String(diasDelMes).padStart(2, "0")}`),
    // Quién está trabajando ahora y cuánto lleva el turno abierto (lib/equipoHoy.ts).
    esMesActual ? equipoDeHoy(supabase) : Promise.resolve(null),
    obtenerParametrosPresentismo(),
  ]);

  const nombrePorPersona = new Map(gente.map((p) => [p.idPersona, p.nombre]));
  const personas = personasRes.data ?? [];
  // Solo los empleados fichan: los externos (tercerizados) y los socios no.
  const empleados = new Set(personas.filter((p) => p.tipo === "EMPLEADO").map((p) => p.id_persona as string));

  // Quién está adentro: último fichaje del día es una ENTRADA.
  const ultimoDelDia = new Map<string, { tipo: string; hora: string }>();
  for (const f of fichajesRes.data ?? []) {
    ultimoDelDia.set(f.id_persona as string, {
      tipo: f.tipo as string,
      hora: new Date(f.fecha_hora as string).toLocaleTimeString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
  }
  const trabajando = [...ultimoDelDia.entries()]
    .filter(([, f]) => f.tipo === "ENTRADA")
    .map(([idPersona, f]) => ({
      idPersona,
      nombre: nombrePorPersona.get(idPersona) ?? "—",
      desde: f.hora,
    }));

  const deLicencia = (licenciasRes.data ?? []).map((l) => ({
    idPersona: l.id_persona as string,
    nombre: nombrePorPersona.get(l.id_persona as string) ?? "—",
    tipo: (l.tipo as string) ?? "OTRO",
    hasta: l.fecha_hasta as string,
  }));
  const idsLicencia = new Set(deLicencia.map((l) => l.idPersona));

  // No fichó = no aparece en los fichajes de hoy y no está de licencia. No se
  // mira si le tocaba trabajar: el horario dice los días de la semana, pero
  // un franco puntual no está en ningún lado, así que esto es un aviso para
  // mirar, no una falta.
  const sinFichar = gente
    .filter((p) => empleados.has(p.idPersona) && !ultimoDelDia.has(p.idPersona) && !idsLicencia.has(p.idPersona))
    .map((p) => p.nombre);

  // ---------- Lo que le falta a cada uno del mes, según su horario ----------
  // «Lo que vas a gastar en base al cálculo» (Gonzalo, 2026-11-12): a lo que
  // ya hizo se le suman los días que le tocan de mañana a fin de mes (según su
  // horario, desde su ingreso, sin feriados) por las horas de su turno. Antes
  // se estiraba el ritmo de los días pasados a los 30 del mes, y con alguien
  // que entró el 12 eso daba cualquier número.
  const horarioPorId = new Map((horariosRes.data ?? []).map((h) => [h.id_horario as string, h]));
  const personaPorId = new Map(personas.map((p) => [p.id_persona as string, p]));
  const feriadosMes = new Set((feriadosRes.data ?? []).map((f) => f.fecha as string));
  // El turno que sigue abierto ahora: lo que lleva ya cuenta (como en Asistencia).
  const enCursoPorPersona = new Map((equipo?.personas ?? []).filter((p) => p.adentro).map((p) => [p.idPersona, p.horasTramo]));
  const fechaDelMes = (d: number) => `${periodo}-${String(d).padStart(2, "0")}`;
  /** Horas que le tocan de mañana a fin de mes; null si no tiene horario fijo. */
  const horasQueFaltan = (idPersona: string): number | null => {
    const p = personaPorId.get(idPersona);
    const h = p?.id_horario ? horarioPorId.get(p.id_horario as string) : undefined;
    if (!h) return null;
    const horasTurno = Math.max(0, minutosDeHora(h.hora_salida as string) - minutosDeHora(h.hora_entrada as string)) / 60;
    const dias = (h.dias_semana as number[] | null) ?? [];
    const ingreso = (p?.fecha_ingreso as string | null) ?? "";
    let n = 0;
    for (let d = diaDeHoy + 1; d <= diasDelMes; d++) {
      const dow = new Date(Date.UTC(anio, mes - 1, d)).getUTCDay() || 7;
      if (dias.includes(dow) && !feriadosMes.has(fechaDelMes(d)) && fechaDelMes(d) >= ingreso) n += 1;
    }
    return n * horasTurno;
  };
  const pctPresentismo = paramsPresentismo.PRESENTISMO_PORCENTAJE_INCENTIVO / 100;
  const presentismoPorPersona = new Map(presentismoMes.map((p) => [p.idPersona, p]));

  // ---------- Empleados: lo que cuesta cada uno este mes ----------
  // Cerrado: lo que dice el cierre (sueldo + presentismo + extras + premios,
  // más las contribuciones patronales si está en blanco). Sin cerrar: lo que
  // lleva (horas fichadas, con el turno abierto de ahora, y el presentismo
  // que viene ganando) y, si cobra por hora y el mes está en curso, lo que va
  // a costar al cierre con las horas que le faltan según su horario.
  type FilaEmpleado = {
    idPersona: string; nombre: string; porHora: boolean; horas: number | null; valorHora: number | null; costo: number; sinCargas: number;
    proyectado: boolean; hastaHoy: { monto: number; horas: number | null } | null; estado: EstadoSueldo;
    /** Lo que lleva hasta ahora (para «llevás gastado»). */
    lleva: number;
    horasHastaAhora: number | null;
    horasEnCurso: number;
    presentismoMonto: number;
    adelantos: number;
  };
  const filasEmpleado: FilaEmpleado[] = novedades.map((f) => {
    const c = f.cierre;
    const porHora = f.modalidad === "POR_HORA";
    if (c) {
      const sinCargas = (c.sueldo_base ?? 0) + (c.incentivo_presentismo ?? 0) + (c.horas_extra_monto ?? 0) + (c.premios_monto ?? 0);
      const cargas = c.es_formal ? (c.contribuciones_patronales ?? 0) : 0;
      return {
        idPersona: f.idPersona, nombre: f.nombre, porHora, horas: f.horasTrabajadasMes, valorHora: f.valorHora,
        costo: redondear2(sinCargas + cargas), sinCargas: redondear2(sinCargas), proyectado: false, hastaHoy: null,
        estado: c.es_estimado ? "ESTIMADO" : c.estado === "PAGADO" ? "PAGADO" : "CERRADO",
        lleva: redondear2(sinCargas + cargas), horasHastaAhora: f.horasTrabajadasMes, horasEnCurso: 0,
        presentismoMonto: c.incentivo_presentismo ?? 0, adelantos: c.adelantos ?? f.adelantos,
      };
    }
    const factorPresentismo = !f.cobraPresentismo ? 0 : f.presentismoResultado === "COMPLETO" ? 1 : f.presentismoResultado === "PARCIAL" ? 0.5 : 0;
    const valorHora = f.valorHora ?? 0;
    const enCurso = porHora ? enCursoPorPersona.get(f.idPersona) ?? 0 : 0;
    const baseHastaAhora = f.montoBase + enCurso * valorHora;
    const horasHastaAhora = f.horasTrabajadasMes === null ? null : f.horasTrabajadasMes + enCurso;
    const lleva = baseHastaAhora * (1 + pctPresentismo * factorPresentismo);

    // Lo que falta del mes (solo los por hora, y solo en el mes en curso).
    let horasFaltan = 0;
    if (porHora && esMesActual && diaDeHoy < diasDelMes) {
      const segunHorario = horasQueFaltan(f.idPersona);
      if (segunHorario !== null) horasFaltan = segunHorario;
      else if (horasHastaAhora && horasHastaAhora > 0) {
        // Sin horario fijo: se estira el ritmo que trae desde que entró.
        const ingreso = (personaPorId.get(f.idPersona)?.fecha_ingreso as string | null) ?? "";
        const inicio = ingreso.startsWith(periodo) ? Number(ingreso.slice(8, 10)) : 1;
        const transcurridos = Math.max(1, diaDeHoy - inicio + 1);
        horasFaltan = (horasHastaAhora / transcurridos) * (diasDelMes - diaDeHoy);
      }
    }
    const proyectar = horasFaltan > 0;
    const baseAlCierre = baseHastaAhora + horasFaltan * valorHora;
    const alCierre = baseAlCierre * (1 + pctPresentismo * factorPresentismo);
    return {
      idPersona: f.idPersona, nombre: f.nombre, porHora,
      horas: horasHastaAhora === null ? null : Math.round((horasHastaAhora + horasFaltan) * 10) / 10,
      valorHora: f.valorHora, costo: redondear2(alCierre), sinCargas: redondear2(alCierre), proyectado: proyectar,
      hastaHoy: proyectar ? { monto: Math.round(lleva), horas: horasHastaAhora === null ? null : Math.round(horasHastaAhora * 10) / 10 } : null,
      estado: "SIN_CERRAR",
      lleva: redondear2(lleva), horasHastaAhora: horasHastaAhora === null ? null : Math.round(horasHastaAhora * 10) / 10,
      horasEnCurso: Math.round(enCurso * 10) / 10,
      presentismoMonto: redondear2(baseHastaAhora * pctPresentismo * factorPresentismo),
      adelantos: f.adelantos,
    };
  });
  const costoPorPersona = new Map(filasEmpleado.map((f) => [f.idPersona, f]));
  const textoEstado: Record<EstadoSueldo, { texto: string; tono: "bien" | "ojo" | "mal" | "gris" }> = {
    PAGADO: { texto: "Pagado", tono: "bien" },
    CERRADO: { texto: "Cerrado, sin pagar", tono: "ojo" },
    ESTIMADO: { texto: "Estimado", tono: "ojo" },
    SIN_CERRAR: { texto: "Sin cerrar", tono: "mal" },
  };
  const hhmm = (t: string | null) => (t ?? "").slice(0, 5).replace(/^0/, "");
  const filaGente = (f: FilaEmpleado) => {
    const horario = horarioPorId.get((personaPorId.get(f.idPersona)?.id_horario as string) ?? "");
    const turno = horario ? `${horario.nombre} · ${hhmm(horario.hora_entrada as string)} a ${hhmm(horario.hora_salida as string)} h` : null;
    const valor = f.valorHora ? `$${Math.round(f.valorHora).toLocaleString("es-AR")}` : null;
    // Proyectado: las horas reales van aparte ("Lleva…"), acá solo el valor
    // hora. Cerrado o mes terminado: las horas reales × el valor hora.
    const pago = !f.porHora || !valor ? null : f.proyectado || f.horas === null ? `${valor} la hora` : `${f.horas} h × ${valor}`;
    return {
      nombre: f.nombre,
      detalle: [turno, pago].filter(Boolean).join(" · ") || (f.porHora ? "Por hora" : "Sueldo fijo"),
      monto: Math.round(f.costo),
      proyectado: f.proyectado,
      hastaHoy: f.hastaHoy,
      estado: textoEstado[f.estado],
    };
  };
  // El local son los que cobran por hora; la administración, los de sueldo fijo.
  const delLocal = filasEmpleado.filter((f) => f.porHora);
  const deAdministracion = filasEmpleado.filter((f) => !f.porHora);

  // ---------- Servicios tercerizados ----------
  // Las personas "Externo" de Organización. Sus honorarios salen de los gastos
  // en la categoría de honorarios: el gasto del mes (pagado) o, si todavía no
  // se cargó, el recurrente con su monto estimado (falta pagar). Se reconoce
  // de quién es cada uno porque la descripción lleva su nombre.
  const idsHonorarios = (categoriasRes.data ?? [])
    .filter((c) => quitarTildes(c.nombre as string).startsWith("honorario"))
    .map((c) => c.id_categoria as string);
  // Desde Pagos del equipo (sql/pagos-equipo.sql) cada pago sabe de quién es y
  // qué mes paga, y cada persona tiene su gasto fijo: se usa eso primero, y el
  // nombre en la descripción para lo de antes.
  type GastoHon = { id_gasto?: string; descripcion: string | null; monto: number; neto: number | null; id_persona?: string | null; periodo?: string | null };
  type RecurrenteHon = { id_recurrente?: string; descripcion: string | null; monto_estimado: number | null };
  const [gastosHon, recurrentesHon, gastosDelPeriodo, configsPago] = idsHonorarios.length
    ? await Promise.all([
        supabase.from("gastos").select("*").in("id_categoria", idsHonorarios).eq("anulado", false).gte("fecha", desdeMes).lte("fecha", hastaMes),
        supabase.from("gastos_recurrentes").select("*").in("id_categoria", idsHonorarios).eq("activo", true),
        // Mes vencido (21/12): en diciembre se paga el trabajo de noviembre.
        supabase.from("gastos").select("*").in("id_categoria", idsHonorarios).eq("anulado", false).eq("periodo", mesAnterior(periodo)),
        supabase.from("pagos_equipo").select("id_persona, empezo, id_recurrente"),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const deOtroMes = (g: GastoHon) => Boolean(g.periodo) && g.periodo !== mesAnterior(periodo);
  const gastosLibres: GastoHon[] = [
    ...((gastosHon.data ?? []) as GastoHon[]).filter((g) => !deOtroMes(g)),
    // Pagado en otro mes, pero es de este (por ejemplo, octubre pagado el 2 de noviembre).
    ...((gastosDelPeriodo.data ?? []) as GastoHon[]).filter((g) => !((gastosHon.data ?? []) as GastoHon[]).some((x) => x.id_gasto === g.id_gasto)),
  ];
  const recurrentesLibres: RecurrenteHon[] = [...((recurrentesHon.data ?? []) as RecurrenteHon[])];
  const configPagoPor = new Map(((configsPago.data ?? []) as { id_persona: string; empezo: boolean | null; id_recurrente: string | null }[]).map((c) => [c.id_persona, c]));
  const tomar = <T extends { descripcion: string | null }>(lista: T[], claves: string[], porId?: (x: T) => boolean) => {
    let i = porId ? lista.findIndex(porId) : -1;
    if (i < 0) i = lista.findIndex((g) => claves.some((k) => k && quitarTildes(g.descripcion ?? "").includes(k)));
    return i >= 0 ? lista.splice(i, 1)[0] : null;
  };
  // Los que todavía no empezaron (Pagos del equipo) no cuestan nada este mes.
  const externos = personas.filter((p) => p.tipo === "EXTERNO" && configPagoPor.get(p.id_persona as string)?.empezo !== false);
  const genteTerc: DashboardRrhh["grupos"][number]["gente"] = externos.map((p) => {
    const nombreCompleto = [p.nombre, p.apellido].filter(Boolean).join(" ");
    const claves = [quitarTildes(nombreCompleto), quitarTildes((p.apellido as string) ?? "")].filter((k) => k.length >= 3);
    const idRec = configPagoPor.get(p.id_persona as string)?.id_recurrente ?? null;
    const recurrente = tomar(recurrentesLibres, claves, idRec ? (r) => r.id_recurrente === idRec : undefined);
    // También el pago que se llama igual que su gasto fijo («Community (Martina)», 21/12: salía dos veces).
    const gasto = tomar(gastosLibres, claves, (g) => g.id_persona === p.id_persona || Boolean(!g.id_persona && recurrente?.descripcion && g.descripcion === recurrente.descripcion));
    if (gasto) {
      return { nombre: nombreCompleto, detalle: gasto.descripcion ?? "Honorarios", monto: Math.round(gasto.neto ?? gasto.monto), proyectado: false, hastaHoy: null, estado: { texto: "Pagado", tono: "bien" as const } };
    }
    if (recurrente) {
      const monto = Math.round(recurrente.monto_estimado ?? 0);
      return { nombre: nombreCompleto, detalle: recurrente.descripcion ?? "Honorarios", monto, proyectado: monto > 0, hastaHoy: null, estado: { texto: "Falta pagar", tono: "ojo" as const } };
    }
    return { nombre: nombreCompleto, detalle: "Cargá su honorario como gasto recurrente", monto: 0, proyectado: false, hastaHoy: null, estado: { texto: "Sin honorario cargado", tono: "gris" as const } };
  });
  // Honorarios que no son de ninguna persona cargada (por ejemplo, un estudio).
  for (const g of gastosLibres) genteTerc.push({ nombre: g.descripcion ?? "Honorarios", detalle: "Honorarios", monto: Math.round(g.neto ?? g.monto), proyectado: false, hastaHoy: null, estado: { texto: "Pagado", tono: "bien" } });
  for (const r of recurrentesLibres) {
    const monto = Math.round(r.monto_estimado ?? 0);
    genteTerc.push({ nombre: r.descripcion ?? "Honorarios", detalle: "Honorarios", monto, proyectado: monto > 0, hastaHoy: null, estado: { texto: "Falta pagar", tono: "ojo" } });
  }

  // ---------- Lo que ya se gastó y el mes de cada uno ----------
  const sueldosLleva = filasEmpleado.reduce((a, f) => a + f.lleva, 0);
  const honorariosPagados = genteTerc.filter((g) => g.estado.texto === "Pagado").reduce((a, g) => a + g.monto, 0);
  const mesDeCadaUno: DashboardRrhh["mesDeCadaUno"] = filasEmpleado.map((f) => {
    const nov = novedades.find((n) => n.idPersona === f.idPersona);
    const pres = presentismoPorPersona.get(f.idPersona);
    const p = personaPorId.get(f.idPersona);
    const horario = p?.id_horario ? horarioPorId.get(p.id_horario as string) : undefined;
    const valor = f.valorHora ? `$${Math.round(f.valorHora).toLocaleString("es-AR")} la hora` : "sueldo fijo";
    const presentismo: DashboardRrhh["mesDeCadaUno"][number]["presentismo"] = !nov?.cobraPresentismo
      ? { texto: "No cobra", tono: "gris" }
      : nov.presentismoResultado === "COMPLETO"
        ? { texto: "Completo", tono: "bien" }
        : nov.presentismoResultado === "PARCIAL"
          ? { texto: "Parcial", tono: "ojo" }
          : { texto: "Perdido", tono: "mal" };
    return {
      idPersona: f.idPersona,
      nombre: f.nombre,
      detalle: [horario?.nombre as string | undefined, valor].filter(Boolean).join(" · "),
      porHora: f.porHora,
      horas: f.horasHastaAhora,
      horasEnCurso: f.horasEnCurso,
      lleva: Math.round(f.lleva),
      presentismoMonto: Math.round(f.presentismoMonto),
      presentismo,
      tardanzas: pres ? pres.tardanzas : null,
      faltas: pres ? pres.faltas : null,
      adelantos: Math.round(f.adelantos),
      alCierre: Math.round(f.costo),
      proyectado: f.proyectado,
      conPlanilla: Boolean(horario),
      sueldo: textoEstado[f.estado],
    };
  });

  const suma = (xs: { monto: number }[]) => xs.reduce((a, x) => a + x.monto, 0);
  const grupos: DashboardRrhh["grupos"] = [
    { clave: "LOCAL" as const, nombre: "Local", detalle: `${delLocal.length} ${delLocal.length === 1 ? "persona" : "personas"} por hora`, gente: delLocal.map(filaGente) },
    { clave: "ADMINISTRACION" as const, nombre: "Administración", detalle: "sueldo fijo", gente: deAdministracion.map(filaGente) },
    { clave: "TERCERIZADOS" as const, nombre: "Servicios tercerizados", detalle: "honorarios", gente: genteTerc },
  ].map((g) => ({ ...g, total: suma(g.gente) }));
  const costoTotal = grupos.reduce((a, g) => a + g.total, 0);

  // ---------- Ingresos netos de WiiGo, del mes y por turno ----------
  // El costo del equipo se mide contra lo que gana WiiGo, no contra lo
  // facturado: de una marca en consignación la venta es de la marca, y a
  // WiiGo le corresponde solo la comisión. Es la presentación de la norma
  // contable (intermediario: la comisión; dueño del producto: la venta).
  // Todo sin IVA, que se cobra por cuenta de ARCA:
  //   - Consignación: la comisión (royalty) sobre el renglón, sin el IVA que
  //     se le traslada a la marca.
  //   - Marca propia (y todo lo que no es consignación): la venta del
  //     renglón sin IVA. El IVA se saca si la venta tiene factura, o si la
  //     regla de Configuración → Rentabilidad lo indica para ese medio de
  //     pago (la misma regla que usa Rentabilidad, para no dar otro número).
  //   - Fee de ingreso y gasto fijo mensual cobrados a las marcas.
  const ventasMes: { id_venta: string; fecha: string; total: number | null; medio_pago: string | null; cae: string | null }[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data } = await supabase
      .from("ventas")
      .select("id_venta, fecha, total, medio_pago, cae")
      .eq("estado", "PAGADA")
      .gte("fecha", desdeMes)
      .lte("fecha", hastaMes)
      .order("fecha", { ascending: true })
      .range(desde, desde + 999);
    ventasMes.push(...((data ?? []) as typeof ventasMes));
    if ((data ?? []).length < 1000) break;
  }
  const idsVentaMes = ventasMes.map((v) => v.id_venta);
  type RenglonMes = { id_detalle: string; id_venta: string; id_marca: string | null; cantidad: number | null; subtotal: number | null };
  const renglonesMes: RenglonMes[] = [];
  for (let i = 0; i < idsVentaMes.length; i += 500) {
    const tanda = idsVentaMes.slice(i, i + 500);
    for (let desde = 0; ; desde += 1000) {
      const { data } = await supabase
        .from("detalle_ventas")
        .select("id_detalle, id_venta, id_marca, cantidad, subtotal")
        .in("id_venta", tanda)
        .order("id_detalle", { ascending: true })
        .range(desde, desde + 999);
      renglonesMes.push(...((data ?? []) as RenglonMes[]));
      if ((data ?? []).length < 1000) break;
    }
  }
  const [devuelto, devueltoRenglon, marcasRes, configRes, feesRes] = await Promise.all([
    devueltoParcialPorVenta(supabase, idsVentaMes),
    devueltoPorDetalle(supabase, renglonesMes.map((r) => r.id_detalle)),
    supabase.from("marcas").select("id_marca, tipo_comercializacion, royalty_porcentaje"),
    supabase.from("configuracion").select("parametro, valor").in("parametro", ["IVA_GENERAL_PORCENTAJE", "RENT_EFECTIVO_IVA", "RENT_MP_IVA"]),
    supabase
      .from("movimientos_cuenta_comercial_marca")
      .select("importe")
      .in("tipo_cargo", ["FEE_INGRESO", "GASTO_FIJO_MENSUAL"])
      .eq("anulado", false)
      .gte("fecha", desdeMes)
      .lte("fecha", hastaMes),
  ]);
  const cfg = new Map((configRes.data ?? []).map((c) => [c.parametro as string, c.valor as string]));
  const ivaGeneral = Number(cfg.get("IVA_GENERAL_PORCENTAJE") ?? 21);
  const sacaIvaEfectivo = (cfg.get("RENT_EFECTIVO_IVA") ?? "false") === "true";
  const sacaIvaMp = (cfg.get("RENT_MP_IVA") ?? "true") === "true";
  const marcaPorId = new Map((marcasRes.data ?? []).map((m) => [m.id_marca as string, m]));
  const ventaPorId = new Map(ventasMes.map((v) => [v.id_venta, v]));
  const ingresoPorVenta = new Map<string, number>();
  let comision = 0;
  let ventaPropia = 0;
  let ventaPropiaConIva = 0; // la parte a la que no se le sacó IVA (efectivo sin factura, según la regla)
  for (const r of renglonesMes) {
    const venta = ventaPorId.get(r.id_venta);
    if (!venta) continue;
    const neto = netearRenglon(r.cantidad, r.subtotal, devueltoRenglon.get(r.id_detalle)).subtotal;
    const marca = r.id_marca ? marcaPorId.get(r.id_marca) : undefined;
    let ingreso: number;
    if (marca?.tipo_comercializacion === "CONSIGNACION") {
      ingreso = neto * (((marca.royalty_porcentaje as number) ?? 0) / 100);
      comision += ingreso;
    } else {
      const sacaIva = Boolean(venta.cae) || (venta.medio_pago === "EFECTIVO" ? sacaIvaEfectivo : sacaIvaMp);
      ingreso = sacaIva ? neto / (1 + ivaGeneral / 100) : neto;
      ventaPropia += ingreso;
      if (!sacaIva) ventaPropiaConIva += neto;
    }
    ingresoPorVenta.set(r.id_venta, (ingresoPorVenta.get(r.id_venta) ?? 0) + ingreso);
  }
  const fees = (feesRes.data ?? []).reduce((a, f) => a + ((f.importe as number) > 0 ? (f.importe as number) : 0), 0);
  const ingresosNetos = comision + ventaPropia + fees;

  const horarios = horariosRes.data ?? [];
  const ventasPorTurno = new Map<string, number>();
  const ingresoPorTurno = new Map<string, number>();
  let ventas = 0;
  let ventasFueraDeTurno = 0;
  for (const v of ventasMes) {
    const neto = Math.max((v.total ?? 0) - (devuelto.get(v.id_venta) ?? 0), 0);
    ventas += neto;
    const minutos = fechaHoraArgentina(v.fecha).minutosDelDia;
    const turno = horarios.find((h) => minutos >= minutosDeHora(h.hora_entrada as string) && minutos < minutosDeHora(h.hora_salida as string));
    if (turno) {
      const id = turno.id_horario as string;
      ventasPorTurno.set(id, (ventasPorTurno.get(id) ?? 0) + neto);
      ingresoPorTurno.set(id, (ingresoPorTurno.get(id) ?? 0) + (ingresoPorVenta.get(v.id_venta) ?? 0));
    } else ventasFueraDeTurno += neto;
  }
  const turnos = [...horarios]
    .sort((a, b) => minutosDeHora(a.hora_entrada as string) - minutosDeHora(b.hora_entrada as string))
    .map((h) => {
      const deEste = personas.filter((p) => p.id_horario === h.id_horario && empleados.has(p.id_persona as string));
      const filas = deEste.map((p) => costoPorPersona.get(p.id_persona as string)).filter((f): f is FilaEmpleado => !!f);
      const cuesta = filas.reduce((a, f) => a + f.costo, 0);
      const horasLista = filas.map((f) => f.horas).filter((x): x is number => x !== null);
      const horasHoyLista = filas.map((f) => (f.hastaHoy ? f.hastaHoy.horas : f.horas)).filter((x): x is number => x !== null);
      const vende = ventasPorTurno.get(h.id_horario as string) ?? 0;
      const ingreso = ingresoPorTurno.get(h.id_horario as string) ?? 0;
      return {
        nombre: h.nombre as string,
        horario: `${hhmm(h.hora_entrada as string)} a ${hhmm(h.hora_salida as string)} h`,
        quien: deEste.map((p) => [p.nombre, p.apellido].filter(Boolean).join(" ")),
        horas: horasLista.length ? horasLista.reduce((a, x) => a + x, 0) : null,
        horasHastaHoy: horasHoyLista.length ? horasHoyLista.reduce((a, x) => a + x, 0) : null,
        cuesta: Math.round(cuesta),
        vende: Math.round(vende),
        ingreso: Math.round(ingreso),
        // Lo que le queda a WiiGo por cada $1 de sueldo del turno. Menos de
        // $1: el turno no paga su propio sueldo.
        rinde: cuesta > 0 ? ingreso / cuesta : null,
      };
    });

  // ---------- Hoy ----------
  const turnoActual = esMesActual
    ? horarios.find(
        (h) =>
          ((h.dias_semana as number[] | null) ?? [1, 2, 3, 4, 5, 6, 7]).includes(ahora.diaSemanaISO) &&
          ahora.minutosDelDia >= minutosDeHora(h.hora_entrada as string) &&
          ahora.minutosDelDia < minutosDeHora(h.hora_salida as string)
      )
    : undefined;

  // ---------- Lo trabado ----------
  const sinCerrar = filasEmpleado.filter((f) => f.estado === "SIN_CERRAR" || f.estado === "ESTIMADO").length;
  const honorariosSinPagar = genteTerc.filter((g) => g.estado.texto === "Falta pagar").length;
  const avisos = [
    { clave: "fichajes", titulo: "Fichajes sin salida", detalle: "Esos días cuentan 0 horas", n: pendientes.length, href: `/rrhh/asistencia?mes=${periodo}` },
    { clave: "sueldos", titulo: "Sueldos sin cerrar", detalle: "Falta calcular el sueldo del mes", n: sinCerrar, href: `/rrhh/sueldos?mes=${periodo}` },
    { clave: "honorarios", titulo: "Honorarios sin pagar", detalle: "De servicios tercerizados: se pagan en Pagos del equipo", n: honorariosSinPagar, href: `/rrhh/sueldos?mes=${periodo}` },
    {
      clave: "cobrar",
      titulo: "No pueden cobrar",
      detalle: "Les falta usuario o sueldo",
      n: gente.filter((p) => empleados.has(p.idPersona) && (p.problema === "NO_COBRA" || p.problema === "SIN_SUELDO")).length,
      href: "/rrhh/legajos",
    },
    {
      clave: "legajos",
      titulo: "Legajos incompletos",
      detalle: "Falta algún dato, como la fecha de ingreso",
      n: gente.filter((p) => empleados.has(p.idPersona) && (p.problema === "SIN_INGRESO" || p.problema === "INCOMPLETO")).length,
      href: "/rrhh/legajos",
    },
  ];

  return {
    periodo,
    esMesActual,
    costoTotal: Math.round(costoTotal),
    facturado: Math.round(ventas),
    ingresos: {
      comision: Math.round(comision),
      ventaPropia: Math.round(ventaPropia),
      ventaPropiaConIva: Math.round(ventaPropiaConIva),
      fees: Math.round(fees),
      total: Math.round(ingresosNetos),
    },
    porcentajeIngresos: ingresosNetos > 0 ? (costoTotal / ingresosNetos) * 100 : null,
    porcentajeFacturado: ventas > 0 ? (costoTotal / ventas) * 100 : null,
    ingresoParaMeta: Math.round(costoTotal / (META_COSTO_LABORAL / 100)),
    // Con la misma mezcla de este mes entre comisión y venta propia: cuánto
    // habría que facturar para llegar a ese ingreso.
    facturadoParaMeta: ingresosNetos > 0 ? Math.round(ventas * (costoTotal / (META_COSTO_LABORAL / 100) / ingresosNetos)) : null,
    grupos,
    turnos,
    ventasFueraDeTurno: Math.round(ventasFueraDeTurno),
    // Medio sueldo por semestre = un doceavo de lo que se gana por mes. Sin
    // las contribuciones (no forman parte del aguinaldo) y sin tercerizados.
    aguinaldoPorMes: Math.round(filasEmpleado.reduce((a, f) => a + f.sinCargas, 0) / 12),
    hoy: esMesActual
      ? {
          turnoActual: turnoActual
            ? `${turnoActual.nombre} · ${hhmm(turnoActual.hora_entrada as string)} a ${hhmm(turnoActual.hora_salida as string)} h`
            : null,
          trabajando: trabajando.map(({ nombre, desde }) => ({ nombre, desde })),
          deLicencia: deLicencia.map(({ nombre, tipo }) => ({ nombre, tipo })),
          sinFichar,
        }
      : null,
    avisos,
    llevasGastado: {
      total: Math.round(sueldosLleva + honorariosPagados),
      sueldos: Math.round(sueldosLleva),
      honorarios: Math.round(honorariosPagados),
    },
    alCierre: {
      sueldos: Math.round(filasEmpleado.reduce((a, f) => a + f.costo, 0)),
      honorarios: Math.round(grupos.find((g) => g.clave === "TERCERIZADOS")?.total ?? 0),
    },
    mesDeCadaUno,
    ahora: equipo,
  };
}

// ===================== ADELANTOS =====================
//
// Un adelanto no tiene tabla propia: es una fila de `gastos` con
// `id_usuario_adelanto`. Y no es un gasto más — se excluye del Estado de
// Resultados a propósito (ver calcularTableroEnVivo), porque el sueldo entero
// ya se devenga al cerrar la nómina y contarlo dos veces fue un error viejo.
// El adelanto solo baja el neto a pagar.

export type AdelantoListado = {
  idGasto: string;
  idUsuario: string;
  nombre: string;
  monto: number;
  fecha: string;
  descripcion: string | null;
  medioPago: string | null;
  /** Ya entró en una nómina cerrada: esa plata ya se descontó. */
  descontado: boolean;
};

export async function listarAdelantos(periodo: string): Promise<AdelantoListado[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const [anio, mes] = periodo.split("-").map(Number);
  const ultimoDia = new Date(anio, mes, 0).getDate();

  const { data } = await supabase
    .from("gastos")
    .select("id_gasto, id_usuario_adelanto, monto, fecha, descripcion, medio_pago")
    .not("id_usuario_adelanto", "is", null)
    .eq("anulado", false)
    .gte("fecha", `${periodo}-01`)
    .lte("fecha", `${periodo}-${String(ultimoDia).padStart(2, "0")}T23:59:59`)
    .order("fecha", { ascending: false });

  const filas = data ?? [];
  if (filas.length === 0) return [];

  const idsUsuario = [...new Set(filas.map((g) => g.id_usuario_adelanto as string))];
  const [{ data: usuarios }, { data: cierres }] = await Promise.all([
    supabase.from("usuarios").select("id_usuario, nombre, id_persona").in("id_usuario", idsUsuario),
    supabase.from("nomina_cierres").select("id_persona").eq("periodo", periodo),
  ]);

  const usuarioPorId = new Map((usuarios ?? []).map((u) => [u.id_usuario as string, u]));
  const personasCerradas = new Set((cierres ?? []).map((c) => c.id_persona as string));

  return filas.map((g) => {
    const usuario = usuarioPorId.get(g.id_usuario_adelanto as string);
    const idPersona = (usuario?.id_persona as string | null) ?? null;
    return {
      idGasto: g.id_gasto as string,
      idUsuario: g.id_usuario_adelanto as string,
      nombre: (usuario?.nombre as string) ?? "—",
      monto: (g.monto as number) ?? 0,
      fecha: g.fecha as string,
      descripcion: (g.descripcion as string | null) ?? null,
      medioPago: (g.medio_pago as string | null) ?? null,
      descontado: Boolean(idPersona && personasCerradas.has(idPersona)),
    };
  });
}

/**
 * Registrar un adelanto desde RR.HH.
 *
 * Hasta ahora había que salir a Gastos e Ingresos para cargarlo. Es el mismo
 * insert, con la categoría de sueldos resuelta igual que en el cierre de
 * nómina para que caiga en el mismo lugar del Estado de Resultados.
 */
export async function registrarAdelanto(params: {
  idUsuario: string;
  monto: number;
  medioPago: string;
  descripcion: string;
  fecha: string;
}): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };
  if (!params.idUsuario) return { error: "Elegí a quién le das el adelanto." };
  if (!Number.isFinite(params.monto) || params.monto <= 0) return { error: "El monto tiene que ser mayor a cero." };
  if (!params.fecha) return { error: "Poné la fecha." };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: usuario } = await supabase
      .from("usuarios")
      .select("nombre")
      .eq("id_usuario", params.idUsuario)
      .maybeSingle();

    const idCategoria = await resolveCategoriaSueldos(supabase);
    const idSubcategoria = await resolveSubcategoriaSueldos(supabase, idCategoria);

    const { data: gasto, error } = await supabase
      .from("gastos")
      .insert({
        id_categoria: idCategoria,
        id_subcategoria: idSubcategoria,
        tipo: "FIJO",
        medio_pago: params.medioPago,
        monto: params.monto,
        neto: params.monto,
        descripcion:
          params.descripcion.trim() || `Adelanto de sueldo — ${(usuario?.nombre as string) ?? ""}`.trim(),
        fecha: params.fecha,
        id_usuario_adelanto: params.idUsuario,
        usuario: sesion?.nombre ?? null,
      })
      .select("id_gasto")
      .single();
    if (error) return { error: friendlyDbError(error) };

    // Si sale de la caja chica, el egreso tiene que verse ahí también.
    if (params.medioPago === "EFECTIVO_ADMIN") {
      await supabase.from("movimientos_caja_admin").insert({
        tipo: "EGRESO_GASTO",
        monto: -params.monto,
        id_gasto: gasto.id_gasto,
        descripcion: `Adelanto de sueldo — ${(usuario?.nombre as string) ?? ""}`.trim(),
        usuario: sesion?.nombre ?? null,
      });
    }

    revalidatePath("/rrhh/sueldos");
    revalidatePath("/rrhh/sueldos");
    revalidatePath("/gastos-ingresos");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar el adelanto" };
  }
}

export async function anularAdelanto(idGasto: string, motivo: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const supabase = getSupabaseServerClient();
  const sesion = await obtenerSesionConPermisos();
  const { error } = await supabase
    .from("gastos")
    .update({
      anulado: true,
      motivo_anulacion: motivo.trim() || "Anulado desde RR.HH.",
      anulado_en: new Date().toISOString(),
    })
    .eq("id_gasto", idGasto)
    .eq("anulado", false);
  if (error) return { error: friendlyDbError(error) };

  void sesion;
  revalidatePath("/rrhh/sueldos");
  revalidatePath("/rrhh/sueldos");
  return { error: null };
}

export type SaldoVacaciones = {
  idPersona: string;
  nombre: string;
  fechaIngreso: string;
  diasLegales: number;
  diasTomados: number;
  diasDisponibles: number;
};

export async function listarSaldosVacaciones(anio: number): Promise<SaldoVacaciones[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const { data: personas } = await supabase
    .from("personas")
    .select("id_persona, nombre, apellido, fecha_ingreso")
    .eq("estado", "ACTIVO")
    .not("fecha_ingreso", "is", null);

  const idsPersona = (personas ?? []).map((p) => p.id_persona as string);
  const { data: licenciasVac } = await supabase
    .from("licencias")
    .select("id_persona, fecha_desde, fecha_hasta")
    .eq("tipo", "VACACIONES")
    .in("id_persona", idsPersona.length > 0 ? idsPersona : ["00000000-0000-0000-0000-000000000000"]);

  const inicioAnio = `${anio}-01-01`;
  const finAnio = `${anio}-12-31`;
  const tomadosPorPersona = new Map<string, number>();
  for (const l of licenciasVac ?? []) {
    const desdeClamp = (l.fecha_desde as string) < inicioAnio ? inicioAnio : (l.fecha_desde as string);
    const hastaClamp = (l.fecha_hasta as string) > finAnio ? finAnio : (l.fecha_hasta as string);
    if (desdeClamp > hastaClamp) continue;
    const dias = diasEntre(desdeClamp, hastaClamp);
    tomadosPorPersona.set(l.id_persona as string, (tomadosPorPersona.get(l.id_persona as string) ?? 0) + dias);
  }

  return (personas ?? [])
    .map((p) => {
      const diasLegales = calcularDiasVacacionesLegales(p.fecha_ingreso as string, anio);
      const diasTomados = tomadosPorPersona.get(p.id_persona as string) ?? 0;
      return {
        idPersona: p.id_persona as string,
        nombre: `${p.nombre as string} ${(p.apellido as string | null) ?? ""}`.trim(),
        fechaIngreso: p.fecha_ingreso as string,
        diasLegales,
        diasTomados,
        diasDisponibles: diasLegales - diasTomados,
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export type Licencia = {
  id_licencia: string;
  id_persona: string;
  tipo: string;
  fecha_desde: string;
  fecha_hasta: string;
  con_goce_sueldo: boolean;
  motivo: string | null;
  usuario: string | null;
  fecha_carga: string;
};

export async function listarLicencias(idPersona: string): Promise<Licencia[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase.from("licencias").select("*").eq("id_persona", idPersona).order("fecha_desde", { ascending: false });
  if (error) throw new Error(friendlyDbError(error));
  return (data ?? []) as Licencia[];
}

export async function crearLicencia(formData: FormData): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const idPersona = String(formData.get("id_persona") ?? "");
  const tipo = String(formData.get("tipo") ?? "");
  const fechaDesde = String(formData.get("fecha_desde") ?? "");
  const fechaHasta = String(formData.get("fecha_hasta") ?? "");
  if (!idPersona || !tipo || !fechaDesde || !fechaHasta) return { error: "Completá todos los campos obligatorios" };
  if (fechaHasta < fechaDesde) return { error: "La fecha hasta no puede ser anterior a la fecha desde" };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();
    const { error } = await supabase.from("licencias").insert({
      id_persona: idPersona,
      tipo,
      fecha_desde: fechaDesde,
      fecha_hasta: fechaHasta,
      con_goce_sueldo: formData.get("con_goce_sueldo") === "on",
      motivo: String(formData.get("motivo") ?? "").trim() || null,
      usuario: sesion?.nombre ?? null,
    });
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/rrhh");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cargar la licencia" };
  }
}

export async function eliminarLicencia(idLicencia: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("licencias").delete().eq("id_licencia", idLicencia);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/rrhh");
  return { error: null };
}

// ===================== CIERRE DE NÓMINA (RR.HH. — Fase 5) =====================
// Devengado: al cerrar, el gasto entra al Estado de Resultados en el
// momento del cierre (no cuando se paga) — mismo criterio que el resto del
// sistema. El pasivo "pendiente de pago" es simplemente el cierre en estado
// PENDIENTE_PAGO; no hace falta una tabla de pasivos genérica aparte.

function redondear2(valor: number) {
  return Math.round(valor * 100) / 100;
}

function rangoDelPeriodoStr(periodo: string) {
  const [anio, mes] = periodo.split("-").map(Number);
  const desde = `${periodo}-01`;
  const ultimoDia = new Date(anio, mes, 0).getDate();
  const hasta = `${periodo}-${String(ultimoDia).padStart(2, "0")}`;
  return { desde, hasta };
}

function normalizarNombreCategoria(s: string) {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

// A qué categoría de gasto van los sueldos que genera el cierre de nómina.
//
// Busca entre las categorías ACTIVAS la que empiece con "sueldo", así
// respeta cómo la haya llamado cada uno ("Sueldos", "Sueldos y cargas
// sociales", etc.) y no rompe si se desactiva una y se deja otra. Antes
// buscaba el nombre exacto "Sueldos" e ignoraba si estaba desactivada: los
// gastos terminaban cayendo en una categoría que ya no se usaba.
async function resolveCategoriaSueldos(supabase: ReturnType<typeof getSupabaseServerClient>) {
  const { data: categorias } = await supabase
    .from("categorias_gasto")
    .select("id_categoria, nombre")
    .eq("estado", "ACTIVA");

  const activas = categorias ?? [];
  // Preferencia: el nombre exacto "sueldos"; si no, cualquiera que arranque
  // con "sueldo" (la más corta, para no agarrar una subcategoría rara).
  const exacta = activas.find((c) => normalizarNombreCategoria(c.nombre as string) === "sueldos");
  if (exacta) return exacta.id_categoria as string;

  const parecidas = activas
    .filter((c) => normalizarNombreCategoria(c.nombre as string).startsWith("sueldo"))
    .sort((a, b) => (a.nombre as string).length - (b.nombre as string).length);
  if (parecidas.length > 0) return parecidas[0].id_categoria as string;

  const { data, error } = await supabase
    .from("categorias_gasto")
    .insert({ nombre: "Sueldos", tipo_default: "FIJO", estado: "ACTIVA" })
    .select("id_categoria")
    .single();
  if (error) throw new Error(friendlyDbError(error));
  return data.id_categoria as string;
}

// id_subcategoria es obligatorio en "gastos" — cada categoría auto-generada
// necesita al menos una subcategoría "General" para poder insertar.
async function resolveSubcategoriaSueldos(supabase: ReturnType<typeof getSupabaseServerClient>, idCategoria: string) {
  const { data: subcategorias } = await supabase.from("subcategorias_gasto").select("id_subcategoria, nombre").eq("id_categoria", idCategoria);
  const existente = (subcategorias ?? []).find((s) => normalizarNombreCategoria(s.nombre as string) === "general");
  if (existente) return existente.id_subcategoria as string;
  const { data, error } = await supabase
    .from("subcategorias_gasto")
    .insert({ id_categoria: idCategoria, nombre: "General", estado: "ACTIVA" })
    .select("id_subcategoria")
    .single();
  if (error) throw new Error(friendlyDbError(error));
  return data.id_subcategoria as string;
}

export type CierreNomina = {
  id_cierre: string;
  id_persona: string;
  periodo: string;
  sueldo_base: number;
  presentismo_resultado: "COMPLETO" | "PARCIAL" | "PERDIDO";
  incentivo_presentismo: number;
  horas_extra_monto: number;
  horas_extra_detalle: string | null;
  premios_monto: number;
  premios_detalle: string | null;
  adelantos: number;
  neto_a_pagar: number;
  id_gasto: string | null;
  estado: "PENDIENTE_PAGO" | "PAGADO";
  es_estimado: boolean;
  es_formal: boolean;
  aportes_empleado: number;
  contribuciones_patronales: number;
  fecha_cierre: string;
  usuario_cierre: string | null;
  fecha_pago: string | null;
  cuenta_pago: string | null;
  comprobante_path: string | null;
  usuario_pago: string | null;
  /** El recibo firmado con el dedo (sql/pagos-equipo.sql); sin firmar, null. */
  firma?: string | null;
  firmado_en?: string | null;
};

export type NovedadNomina = {
  idPersona: string;
  idUsuario: string;
  nombre: string;
  modalidad: "FIJO" | "POR_HORA";
  sueldoBase: number;
  valorHora: number | null;
  horasTrabajadasMes: number | null;
  horasFeriadoMes: number | null;
  montoBase: number;
  presentismoResultado: "COMPLETO" | "PARCIAL" | "PERDIDO";
  /** false: a esta persona no le corresponde el incentivo (se configura en Sueldos). */
  cobraPresentismo: boolean;
  incentivoPresentismoPreview: number;
  adelantos: number;
  cierre: CierreNomina | null;
};

/**
 * Quién cobra el incentivo de presentismo.
 *
 * Por defecto todos, como siempre. Se puede apagar por persona (por ejemplo
 * a la administrativa) desde Sueldos. Si la columna todavía no existe (falta
 * correr sql/usuarios-cobra-presentismo.sql), todos siguen cobrando: nadie
 * pierde el incentivo por un SQL sin correr.
 */
async function cobraPresentismoPorUsuario(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  idsUsuario: string[]
): Promise<Map<string, boolean>> {
  if (idsUsuario.length === 0) return new Map();
  const { data, error } = await supabase.from("usuarios").select("id_usuario, cobra_presentismo").in("id_usuario", idsUsuario);
  if (error) return new Map();
  return new Map((data ?? []).map((u) => [u.id_usuario as string, u.cobra_presentismo !== false]));
}

export type Feriado = { fecha: string; nombre: string };

export async function listarFeriados(): Promise<Feriado[]> {
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.from("feriados").select("fecha, nombre").order("fecha");
  return (data ?? []) as Feriado[];
}

export async function crearFeriado(fecha: string, nombre: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };
  if (!fecha || !nombre.trim()) return { error: "Completá la fecha y el nombre" };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("feriados").upsert({ fecha, nombre: nombre.trim() });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/rrhh");
  return { error: null };
}

export async function eliminarFeriado(fecha: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("feriados").delete().eq("fecha", fecha);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/rrhh");
  return { error: null };
}

// Para los que cobran por hora: si trabajaron un día que está en la lista
// de feriados, esas horas se pagan doble (Art. 166 LCT). Solo cuenta si
// hay horas fichadas ese día — un feriado no trabajado no genera pago para
// alguien por hora (no tiene sueldo garantizado sin trabajar).
/** Lo que lleva ganado en el mes una persona que cobra por hora (para la ficha). */
export async function pagoPorHoraDelMes(idPersona: string, periodo: string, valorHora: number) {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);
  return calcularPagoPorHoraMes(idPersona, periodo, valorHora);
}

async function calcularPagoPorHoraMes(idPersona: string, periodo: string, valorHora: number) {
  const supabase = getSupabaseServerClient();
  const [filas, { data: feriadosData }] = await Promise.all([
    listarPlanillaHoraria(idPersona, periodo),
    supabase.from("feriados").select("fecha"),
  ]);
  const feriadosSet = new Set((feriadosData ?? []).map((f) => f.fecha as string));

  let horasTotales = 0;
  let horasFeriado = 0;
  let montoBase = 0;
  for (const f of filas) {
    const horas = f.horasTrabajadas ?? 0;
    if (horas <= 0) continue;
    horasTotales += horas;
    const esFeriado = feriadosSet.has(f.fecha);
    if (esFeriado) horasFeriado += horas;
    montoBase += horas * valorHora * (esFeriado ? 2 : 1);
  }
  return { horasTotales: redondear2(horasTotales), horasFeriado: redondear2(horasFeriado), montoBase: redondear2(montoBase) };
}

// Consolida, por cada persona con sueldo cargado (fijo o por hora), lo
// necesario para cerrar su nómina del mes: monto base, resultado de
// presentismo (ya calculado), adelantos del período, y si ya tiene un
// cierre (y en qué estado).
//
// Quien todavía no empezó no entra (Gonzalo, 2026-11-12, con Agostina): o lo
// marcó así en Pagos del equipo (pagos_equipo.empezo = false), o su fecha de
// ingreso es posterior a este mes. Pagos del equipo los pide igual, para
// mostrarlos aparte (incluirSinEmpezar).
export async function obtenerNovedadesMes(periodo: string, opciones?: { incluirSinEmpezar?: boolean }): Promise<NovedadNomina[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const params = await obtenerParametrosPresentismo();

  const { data: todosConSueldo } = await supabase
    .from("usuarios")
    .select("id_usuario, nombre, sueldo_base, valor_hora, id_persona")
    .eq("estado", "ACTIVO")
    .not("id_persona", "is", null)
    .or("sueldo_base.gt.0,valor_hora.gt.0");
  if (!todosConSueldo || todosConSueldo.length === 0) return [];
  let usuariosConSueldo = todosConSueldo;
  if (!opciones?.incluirSinEmpezar) {
    const ids = todosConSueldo.map((u) => u.id_persona as string);
    const [{ data: ingresos }, { data: configs }] = await Promise.all([
      supabase.from("personas").select("id_persona, fecha_ingreso").in("id_persona", ids),
      // Sin sql/pagos-equipo.sql esto da error y no filtra nada.
      supabase.from("pagos_equipo").select("id_persona, empezo").in("id_persona", ids),
    ]);
    const finPeriodo = rangoDelPeriodoStr(periodo).hasta;
    const noEmpezo = new Set([
      ...(ingresos ?? []).filter((p) => p.fecha_ingreso && (p.fecha_ingreso as string) > finPeriodo).map((p) => p.id_persona as string),
      ...(configs ?? []).filter((c) => c.empezo === false).map((c) => c.id_persona as string),
    ]);
    usuariosConSueldo = todosConSueldo.filter((u) => !noEmpezo.has(u.id_persona as string));
    if (usuariosConSueldo.length === 0) return [];
  }

  const presentismoFilas = await calcularPresentismoMes(periodo);
  const presentismoPorPersona = new Map(presentismoFilas.map((f) => [f.idPersona, f.resultado]));

  const { desde, hasta } = rangoDelPeriodoStr(periodo);
  const idsUsuario = usuariosConSueldo.map((u) => u.id_usuario as string);
  const { data: adelantosData } = await supabase
    .from("gastos")
    .select("id_usuario_adelanto, monto")
    .eq("anulado", false)
    .in("id_usuario_adelanto", idsUsuario)
    .gte("fecha", `${desde}T00:00:00`)
    .lte("fecha", `${hasta}T23:59:59`);
  const adelantoPorUsuario = new Map<string, number>();
  for (const a of adelantosData ?? []) {
    const id = a.id_usuario_adelanto as string;
    adelantoPorUsuario.set(id, redondear2((adelantoPorUsuario.get(id) ?? 0) + ((a.monto as number) ?? 0)));
  }

  const idsPersona = usuariosConSueldo.map((u) => u.id_persona as string);
  const { data: cierresExistentes } = await supabase.from("nomina_cierres").select("*").eq("periodo", periodo).in("id_persona", idsPersona);
  const cierrePorPersona = new Map((cierresExistentes ?? []).map((c) => [c.id_persona as string, c as CierreNomina]));
  const cobraPorUsuario = await cobraPresentismoPorUsuario(supabase, idsUsuario);
  // Antes del mes en que arranca el presentismo, nadie lo cobra (3/12).
  const rige = rigePresentismo(periodo, await presentismoDesde(supabase));

  const filas = await Promise.all(
    usuariosConSueldo.map(async (u) => {
      const idPersona = u.id_persona as string;
      const valorHora = (u.valor_hora as number) || null;
      const esPorHora = !!valorHora && valorHora > 0;
      const sueldoBase = (u.sueldo_base as number) || 0;
      const pagoPorHora = esPorHora ? await calcularPagoPorHoraMes(idPersona, periodo, valorHora as number) : null;
      const horasTrabajadasMes = pagoPorHora?.horasTotales ?? null;
      const horasFeriadoMes = pagoPorHora?.horasFeriado ?? null;
      const montoBase = esPorHora ? (pagoPorHora?.montoBase ?? 0) : sueldoBase;
      const presentismoResultado = presentismoPorPersona.get(idPersona) ?? "COMPLETO";
      const factor = presentismoResultado === "COMPLETO" ? 1 : presentismoResultado === "PARCIAL" ? 0.5 : 0;
      const cobraPresentismo = rige && (cobraPorUsuario.get(u.id_usuario as string) ?? true);
      return {
        idPersona,
        idUsuario: u.id_usuario as string,
        nombre: u.nombre as string,
        modalidad: esPorHora ? ("POR_HORA" as const) : ("FIJO" as const),
        sueldoBase,
        valorHora,
        horasTrabajadasMes,
        horasFeriadoMes,
        montoBase,
        presentismoResultado,
        cobraPresentismo,
        incentivoPresentismoPreview: cobraPresentismo
          ? redondear2(montoBase * (params.PRESENTISMO_PORCENTAJE_INCENTIVO / 100) * factor)
          : 0,
        adelantos: adelantoPorUsuario.get(u.id_usuario as string) ?? 0,
        cierre: cierrePorPersona.get(idPersona) ?? null,
      };
    })
  );

  return filas.sort((a, b) => a.nombre.localeCompare(b.nombre));
}

// Cierra la nómina de una persona para el período: calcula el incentivo de
// presentismo, suma horas extra/premios cargados a mano, resta los
// adelantos ya pagados, y genera el gasto "Sueldos" en el Estado de
// Resultados (devengado, en el momento del cierre) — reemplaza la carga
// manual que se venía haciendo antes.
export async function cerrarNomina(idPersona: string, idUsuario: string, periodo: string, formData: FormData): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    // Si lo único que hay cargado es un estimado (ver estimarNomina), el
    // cierre real lo reemplaza automáticamente: anula el gasto estimado y
    // sigue de largo con el cálculo real — no hace falta que el usuario
    // borre nada a mano.
    const { data: existente } = await supabase
      .from("nomina_cierres")
      .select("id_cierre, id_gasto, es_estimado")
      .eq("id_persona", idPersona)
      .eq("periodo", periodo)
      .maybeSingle();
    if (existente) {
      if (!existente.es_estimado) return { error: "Ya cerraste la nómina de esta persona en este período." };
      if (existente.id_gasto) {
        await supabase
          .from("gastos")
          .update({ anulado: true, motivo_anulacion: "Reemplazado por cierre real de nómina", anulado_en: new Date().toISOString() })
          .eq("id_gasto", existente.id_gasto as string);
      }
      await supabase.from("nomina_cierres").delete().eq("id_cierre", existente.id_cierre as string);
    }

    const { data: usuario } = await supabase.from("usuarios").select("sueldo_base, valor_hora, nombre").eq("id_usuario", idUsuario).maybeSingle();
    const valorHora = (usuario?.valor_hora as number) || 0;
    const esPorHora = valorHora > 0;
    if (!usuario || (!usuario.sueldo_base && !esPorHora)) return { error: "Esta persona no tiene sueldo base ni valor hora cargado." };
    // El monto real siempre sale de horas fichadas hasta hoy × valor hora
    // (doble en feriados trabajados) — no se puede tipear a mano acá (para
    // eso está "Estimar").
    const montoBase = esPorHora ? (await calcularPagoPorHoraMes(idPersona, periodo, valorHora)).montoBase : (usuario.sueldo_base as number);

    const params = await obtenerParametrosPresentismo();
    const presentismoFilas = await calcularPresentismoMes(periodo);
    const presentismoResultado = presentismoFilas.find((f) => f.idPersona === idPersona)?.resultado ?? "COMPLETO";
    const factor = presentismoResultado === "COMPLETO" ? 1 : presentismoResultado === "PARCIAL" ? 0.5 : 0;
    // Se puede sacar el incentivo puntualmente en este cierre (tilde en el
    // modal) aunque lo haya ganado por presentismo — queda a criterio de
    // quien cierra, cierre a cierre.
    // A quien no le corresponde presentismo no se le suma nunca, aunque el
    // tilde llegue marcado.
    const cobra = rigePresentismo(periodo, await presentismoDesde(supabase)) && ((await cobraPresentismoPorUsuario(supabase, [idUsuario])).get(idUsuario) ?? true);
    const incluirIncentivo = cobra && formData.get("incluir_incentivo") === "on";
    const incentivoPresentismo = incluirIncentivo ? redondear2(montoBase * (params.PRESENTISMO_PORCENTAJE_INCENTIVO / 100) * factor) : 0;

    const { desde, hasta } = rangoDelPeriodoStr(periodo);
    const { data: adelantosData } = await supabase
      .from("gastos")
      .select("monto")
      .eq("anulado", false)
      .eq("id_usuario_adelanto", idUsuario)
      .gte("fecha", `${desde}T00:00:00`)
      .lte("fecha", `${hasta}T23:59:59`);
    const adelantos = redondear2((adelantosData ?? []).reduce((acc, a) => acc + ((a.monto as number) ?? 0), 0));

    const horasExtraMonto = redondear2(Number(formData.get("horas_extra_monto") ?? 0) || 0);
    const horasExtraDetalle = String(formData.get("horas_extra_detalle") ?? "").trim() || null;
    const premiosMonto = redondear2(Number(formData.get("premios_monto") ?? 0) || 0);
    const premiosDetalle = String(formData.get("premios_detalle") ?? "").trim() || null;

    // Empleo formal: los aportes del empleado se descuentan del neto que
    // recibe, las contribuciones patronales no se le descuentan a él pero sí
    // son costo real de la empresa (van al gasto devengado). Los % son un
    // punto de partida editable a mano — varían según convenio/categoría,
    // por eso no se calculan fijos ni se valida contra nada.
    const esFormal = formData.get("es_formal") === "on";
    const aportesEmpleado = esFormal ? redondear2(Number(formData.get("aportes_empleado") ?? 0) || 0) : 0;
    const contribucionesPatronales = esFormal ? redondear2(Number(formData.get("contribuciones_patronales") ?? 0) || 0) : 0;

    const brutoDevengado = redondear2(montoBase + incentivoPresentismo + horasExtraMonto + premiosMonto);
    const gastoDevengado = redondear2(brutoDevengado + contribucionesPatronales);
    const netoAPagar = redondear2(brutoDevengado - aportesEmpleado - adelantos);

    const idCategoriaSueldos = await resolveCategoriaSueldos(supabase);
    const idSubcategoriaSueldos = await resolveSubcategoriaSueldos(supabase, idCategoriaSueldos);
    const { data: gastoCreado, error: errorGasto } = await supabase
      .from("gastos")
      .insert({
        id_categoria: idCategoriaSueldos,
        id_subcategoria: idSubcategoriaSueldos,
        tipo: "FIJO",
        medio_pago: "TRANSFERENCIA",
        monto: gastoDevengado,
        neto: gastoDevengado,
        descripcion: `Sueldo devengado — ${usuario.nombre} — ${periodo}`,
        usuario: sesion?.nombre ?? null,
      })
      .select("id_gasto")
      .single();
    if (errorGasto) return { error: friendlyDbError(errorGasto) };

    const { error } = await supabase.from("nomina_cierres").insert({
      id_persona: idPersona,
      periodo,
      sueldo_base: montoBase,
      presentismo_resultado: presentismoResultado,
      incentivo_presentismo: incentivoPresentismo,
      horas_extra_monto: horasExtraMonto,
      horas_extra_detalle: horasExtraDetalle,
      premios_monto: premiosMonto,
      premios_detalle: premiosDetalle,
      adelantos,
      neto_a_pagar: netoAPagar,
      id_gasto: gastoCreado.id_gasto,
      es_estimado: false,
      es_formal: esFormal,
      aportes_empleado: aportesEmpleado,
      contribuciones_patronales: contribucionesPatronales,
      usuario_cierre: sesion?.nombre ?? null,
    });
    if (error) return { error: friendlyDbError(error) };

    revalidatePath("/rrhh");
    revalidatePath("/resultado-mes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cerrar la nómina" };
  }
}

// Carga un monto estimado (a mano) para verlo reflejado ya en el Estado de
// Resultados durante el mes, antes de tener el real — pensado sobre todo
// para empleados por hora, donde las horas fichadas todavía no están
// completas. cerrarNomina() lo reemplaza solo por el cálculo real cuando
// corresponda; también se puede reemplazar por otro estimado (re-estimar)
// o deshacer con eliminarCierreNomina.
export async function estimarNomina(idPersona: string, idUsuario: string, periodo: string, montoEstimado: number): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };
  if (!montoEstimado || montoEstimado <= 0) return { error: "Ingresá un monto estimado mayor a 0" };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: existente } = await supabase
      .from("nomina_cierres")
      .select("id_cierre, id_gasto, es_estimado")
      .eq("id_persona", idPersona)
      .eq("periodo", periodo)
      .maybeSingle();
    if (existente && !existente.es_estimado) return { error: "Esta nómina ya está cerrada de forma definitiva." };
    if (existente) {
      if (existente.id_gasto) {
        await supabase
          .from("gastos")
          .update({ anulado: true, motivo_anulacion: "Estimado de nómina reemplazado", anulado_en: new Date().toISOString() })
          .eq("id_gasto", existente.id_gasto as string);
      }
      await supabase.from("nomina_cierres").delete().eq("id_cierre", existente.id_cierre as string);
    }

    const { data: usuario } = await supabase.from("usuarios").select("nombre").eq("id_usuario", idUsuario).maybeSingle();

    const { desde, hasta } = rangoDelPeriodoStr(periodo);
    const { data: adelantosData } = await supabase
      .from("gastos")
      .select("monto")
      .eq("anulado", false)
      .eq("id_usuario_adelanto", idUsuario)
      .gte("fecha", `${desde}T00:00:00`)
      .lte("fecha", `${hasta}T23:59:59`);
    const adelantos = redondear2((adelantosData ?? []).reduce((acc, a) => acc + ((a.monto as number) ?? 0), 0));

    const montoEstimadoRedondeado = redondear2(montoEstimado);
    const idCategoriaSueldos = await resolveCategoriaSueldos(supabase);
    const idSubcategoriaSueldos = await resolveSubcategoriaSueldos(supabase, idCategoriaSueldos);
    const { data: gastoCreado, error: errorGasto } = await supabase
      .from("gastos")
      .insert({
        id_categoria: idCategoriaSueldos,
        id_subcategoria: idSubcategoriaSueldos,
        tipo: "FIJO",
        medio_pago: "TRANSFERENCIA",
        monto: montoEstimadoRedondeado,
        neto: montoEstimadoRedondeado,
        descripcion: `Sueldo estimado — ${usuario?.nombre ?? ""} — ${periodo}`,
        usuario: sesion?.nombre ?? null,
      })
      .select("id_gasto")
      .single();
    if (errorGasto) return { error: friendlyDbError(errorGasto) };

    const { error } = await supabase.from("nomina_cierres").insert({
      id_persona: idPersona,
      periodo,
      sueldo_base: montoEstimadoRedondeado,
      presentismo_resultado: "COMPLETO",
      incentivo_presentismo: 0,
      horas_extra_monto: 0,
      premios_monto: 0,
      adelantos,
      neto_a_pagar: redondear2(montoEstimadoRedondeado - adelantos),
      id_gasto: gastoCreado.id_gasto,
      estado: "PENDIENTE_PAGO",
      es_estimado: true,
      usuario_cierre: sesion?.nombre ?? null,
    });
    if (error) return { error: friendlyDbError(error) };

    revalidatePath("/rrhh");
    revalidatePath("/resultado-mes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cargar el estimado" };
  }
}

// Deshace un cierre que todavía no se pagó (por si se cargó algo mal) —
// anula el gasto que había generado, para no dejarlo suelto en el Estado
// de Resultados.
export async function eliminarCierreNomina(idCierre: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const supabase = getSupabaseServerClient();
  const { data: cierre } = await supabase.from("nomina_cierres").select("estado, id_gasto").eq("id_cierre", idCierre).maybeSingle();
  if (!cierre) return { error: "No se encontró el cierre" };
  if (cierre.estado === "PAGADO") return { error: "Este sueldo ya está pagado — no se puede deshacer el cierre." };

  if (cierre.id_gasto) {
    await supabase
      .from("gastos")
      .update({ anulado: true, motivo_anulacion: "Cierre de nómina deshecho", anulado_en: new Date().toISOString() })
      .eq("id_gasto", cierre.id_gasto as string);
  }
  const { error } = await supabase.from("nomina_cierres").delete().eq("id_cierre", idCierre);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/rrhh");
  revalidatePath("/resultado-mes");
  return { error: null };
}

// Al pagar: si sale de Caja Administración, además descuenta el efectivo
// real; si es Transferencia, solo queda registrado como pagado (no hay
// cuentas bancarias con saldo propio en el sistema todavía).
//
// El recibo (Gonzalo, 2026-11-12): o lo firma ahí mismo con el dedo (`firma`),
// o le llega a su usuario para firmarlo (Mis recibos). Por eso el
// comprobante dejó de ser obligatorio: con la firma digital alcanza, y la
// captura de la transferencia es opcional. Sin ninguna de las dos se pide algo.
export async function pagarNomina(idCierre: string, formData: FormData): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const cuentaPago = String(formData.get("cuenta_pago") ?? "");
  if (!["CAJA_ADMIN", "TRANSFERENCIA"].includes(cuentaPago)) return { error: "Elegí de dónde sale la plata" };
  const archivo = formData.get("comprobante") as File | null;
  const hayArchivo = Boolean(archivo && archivo.size > 0);
  const firmaTexto = String(formData.get("firma") ?? "");
  const firma = firmaTexto && firmaTexto.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(firmaTexto) ? firmaTexto : null;
  const firmaDespues = formData.get("firma_despues") === "1";
  if (!hayArchivo && !firma && !firmaDespues) return { error: "Subí el comprobante, o que firme el recibo." };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: cierre } = await supabase.from("nomina_cierres").select("*").eq("id_cierre", idCierre).maybeSingle();
    if (!cierre) return { error: "No se encontró el cierre" };
    if (cierre.estado === "PAGADO") return { error: "Este sueldo ya está pagado." };

    let path: string | null = null;
    if (archivo && hayArchivo) {
      const extension = archivo.name.split(".").pop() ?? "pdf";
      path = `${idCierre}.${extension}`;
      const { error: errorUpload } = await supabase.storage
        .from("recibos-sueldo")
        .upload(path, archivo, { upsert: true, contentType: archivo.type || undefined });
      if (errorUpload) return { error: errorUpload.message };
    }

    if (cuentaPago === "CAJA_ADMIN") {
      await supabase.from("movimientos_caja_admin").insert({
        tipo: "EGRESO_GASTO",
        monto: -(cierre.neto_a_pagar as number),
        id_gasto: cierre.id_gasto,
        descripcion: `Pago de sueldo — período ${cierre.periodo as string}`,
        usuario: sesion?.nombre ?? null,
      });
    }

    const { error } = await supabase
      .from("nomina_cierres")
      .update({
        estado: "PAGADO",
        fecha_pago: new Date().toISOString(),
        cuenta_pago: cuentaPago,
        comprobante_path: path,
        usuario_pago: sesion?.nombre ?? null,
      })
      .eq("id_cierre", idCierre);
    if (error) return { error: friendlyDbError(error) };
    // La firma va aparte: sin sql/pagos-equipo.sql la columna no está, y el pago tiene que quedar igual.
    if (firma) {
      const { error: errorFirma } = await supabase.from("nomina_cierres").update({ firma, firmado_en: new Date().toISOString() }).eq("id_cierre", idCierre);
      if (errorFirma) return { error: "El pago quedó registrado, pero la firma no se guardó: falta correr sql/pagos-equipo.sql en Supabase." };
    }

    revalidatePath("/rrhh");
    revalidatePath("/tesoreria");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar el pago" };
  }
}

export async function obtenerUrlReciboSueldo(path: string): Promise<string> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase.storage.from("recibos-sueldo").createSignedUrl(path, 60 * 10);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

// ===================== AGUINALDO (SAC) =====================
// Art. 121/122 LCT: medio sueldo por semestre, tomando la MEJOR remuneración
// mensual del semestre (no el promedio ni el último). Si la persona no
// trabajó el semestre completo, se paga en proporción a los días trabajados
// sobre 180.
//
// Decisión tomada con Gonzalo (2026-09-01): el gasto entra COMPLETO en el mes
// en que se cierra (junio y diciembre), no provisionado mes a mes. Es más
// fácil de seguir, a costa de que esos dos meses muestren un resultado peor
// que el real y los otros diez, mejor.

export type CierreAguinaldo = {
  id_cierre: string;
  id_persona: string;
  semestre: string;
  mejor_remuneracion: number;
  dias_trabajados: number;
  monto: number;
  id_gasto: string | null;
  estado: "PENDIENTE_PAGO" | "PAGADO";
  fecha_cierre: string;
  usuario_cierre: string | null;
  fecha_pago: string | null;
  cuenta_pago: string | null;
  comprobante_path: string | null;
  usuario_pago: string | null;
};

export type PagoAguinaldo = {
  id_pago: string;
  monto: number;
  cuenta_pago: string;
  comprobante_path: string | null;
  fecha_pago: string;
  usuario: string | null;
};

export type FilaAguinaldo = {
  idPersona: string;
  idUsuario: string;
  nombre: string;
  mejorRemuneracion: number;
  mesesConCierre: number;
  diasTrabajados: number;
  sinFechaIngreso: boolean;
  montoSugerido: number;
  cierre: CierreAguinaldo | null;
  pagos: PagoAguinaldo[];
  totalPagado: number;
  saldo: number;
};


function rangoSemestre(semestre: string) {
  const [anioStr, nro] = semestre.split("-");
  const anio = Number(anioStr);
  const esPrimero = nro === "1";
  const meses = (esPrimero ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12]).map(
    (m) => `${anio}-${String(m).padStart(2, "0")}`
  );
  return {
    desde: esPrimero ? `${anio}-01-01` : `${anio}-07-01`,
    hasta: esPrimero ? `${anio}-06-30` : `${anio}-12-31`,
    meses,
  };
}

export async function obtenerAguinaldos(semestre: string): Promise<FilaAguinaldo[]> {
  const permisoError = await requireAcceso();
  if (permisoError) throw new Error(permisoError);

  const supabase = getSupabaseServerClient();
  const { desde, hasta, meses } = rangoSemestre(semestre);

  const { data: usuarios } = await supabase
    .from("usuarios")
    .select("id_usuario, nombre, id_persona")
    .eq("estado", "ACTIVO")
    .not("id_persona", "is", null);
  if (!usuarios || usuarios.length === 0) return [];

  const idsPersona = usuarios.map((u) => u.id_persona as string);

  const [{ data: cierresNomina }, { data: personas }, { data: cierresAguinaldo }, { data: pagosTodos }] = await Promise.all([
    supabase
      .from("nomina_cierres")
      .select("id_persona, periodo, sueldo_base, incentivo_presentismo, horas_extra_monto, premios_monto, es_estimado")
      .in("periodo", meses)
      .in("id_persona", idsPersona),
    supabase.from("personas").select("id_persona, fecha_ingreso").in("id_persona", idsPersona),
    supabase.from("aguinaldo_cierres").select("*").eq("semestre", semestre).in("id_persona", idsPersona),
    supabase.from("aguinaldo_pagos").select("*").order("fecha_pago", { ascending: true }),
  ]);

  const pagosPorCierre = new Map<string, PagoAguinaldo[]>();
  for (const p of pagosTodos ?? []) {
    const id = p.id_cierre as string;
    pagosPorCierre.set(id, [...(pagosPorCierre.get(id) ?? []), p as PagoAguinaldo]);
  }

  const ingresoPorPersona = new Map((personas ?? []).map((p) => [p.id_persona as string, p.fecha_ingreso as string | null]));
  const cierrePorPersona = new Map((cierresAguinaldo ?? []).map((c) => [c.id_persona as string, c as CierreAguinaldo]));

  // Mejor remuneración BRUTA del semestre: sueldo + presentismo + extras.
  // Los estimados no cuentan — no son un sueldo realmente devengado.
  const mejorPorPersona = new Map<string, number>();
  const mesesPorPersona = new Map<string, number>();
  for (const c of cierresNomina ?? []) {
    if (c.es_estimado) continue;
    const id = c.id_persona as string;
    const bruto = redondear2(
      ((c.sueldo_base as number) ?? 0) +
        ((c.incentivo_presentismo as number) ?? 0) +
        ((c.horas_extra_monto as number) ?? 0) +
        ((c.premios_monto as number) ?? 0)
    );
    if (bruto > (mejorPorPersona.get(id) ?? 0)) mejorPorPersona.set(id, bruto);
    mesesPorPersona.set(id, (mesesPorPersona.get(id) ?? 0) + 1);
  }

  const inicioSemestre = new Date(`${desde}T12:00:00Z`);
  // El corte es HOY, no el fin del semestre: si el aguinaldo se cierra antes
  // de que el semestre termine, hay que pagar solo los días efectivamente
  // trabajados. Contar hasta el 31/12 estando en septiembre sería pagar días
  // que todavía no ocurrieron. Para un semestre ya terminado, "hoy" es
  // posterior y el corte pasa a ser el fin del semestre, como corresponde.
  const hoyArgentina = new Date(`${fechaHoraArgentina().fecha}T12:00:00Z`);
  const finSemestre = new Date(`${hasta}T12:00:00Z`);
  const corte = hoyArgentina < finSemestre ? hoyArgentina : finSemestre;

  return usuarios
    .map((u) => {
      const idPersona = u.id_persona as string;
      const mejorRemuneracion = mejorPorPersona.get(idPersona) ?? 0;

      // Días trabajados dentro del semestre, según la fecha de ingreso del
      // legajo. Si esa fecha falta, se asume el semestre completo — que es
      // lo más caro — por eso se marca con `sinFechaIngreso` y la pantalla
      // avisa: para alguien que entró empezado el semestre, pagar 180/180
      // es pagarle de más.
      const ingresoStr = ingresoPorPersona.get(idPersona);
      const ingreso = ingresoStr ? new Date(`${ingresoStr}T12:00:00Z`) : null;
      const arranque = ingreso && ingreso > inicioSemestre ? ingreso : inicioSemestre;
      const dias =
        arranque > corte ? 0 : Math.min(180, Math.round((corte.getTime() - arranque.getTime()) / 86400000) + 1);

      const cierre = cierrePorPersona.get(idPersona) ?? null;
      const pagos = cierre ? (pagosPorCierre.get(cierre.id_cierre) ?? []) : [];
      const totalPagado = redondear2(pagos.reduce((acc, p) => acc + (p.monto ?? 0), 0));

      return {
        sinFechaIngreso: !ingresoStr,
        idPersona,
        idUsuario: u.id_usuario as string,
        nombre: u.nombre as string,
        mejorRemuneracion,
        mesesConCierre: mesesPorPersona.get(idPersona) ?? 0,
        diasTrabajados: dias,
        montoSugerido: redondear2((mejorRemuneracion / 2) * (dias / 180)),
        cierre,
        pagos,
        totalPagado,
        saldo: cierre ? redondear2((cierre.monto as number) - totalPagado) : 0,
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export async function cerrarAguinaldo(
  idPersona: string,
  idUsuario: string,
  semestre: string,
  monto: number
): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };
  if (!monto || monto <= 0) return { error: "El monto tiene que ser mayor a 0" };
  if (!puedeCerrarseAguinaldo(semestre)) {
    const esPrimero = semestre.endsWith("-1");
    return {
      error: `Todavía no se puede cerrar: el aguinaldo del ${esPrimero ? "1er" : "2do"} semestre se cierra recién en ${
        esPrimero ? "junio" : "diciembre"
      }, cuando termina el período.`,
    };
  }

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: existente } = await supabase
      .from("aguinaldo_cierres")
      .select("id_cierre")
      .eq("id_persona", idPersona)
      .eq("semestre", semestre)
      .maybeSingle();
    if (existente) return { error: "Ya cerraste el aguinaldo de esta persona en este semestre." };

    const filas = await obtenerAguinaldos(semestre);
    const fila = filas.find((f) => f.idPersona === idPersona);
    if (!fila) return { error: "No se encontró la persona" };

    const { data: usuario } = await supabase.from("usuarios").select("nombre").eq("id_usuario", idUsuario).maybeSingle();

    const montoFinal = redondear2(monto);
    const idCategoria = await resolveCategoriaSueldos(supabase);
    const idSubcategoria = await resolveSubcategoriaSueldos(supabase, idCategoria);
    const { data: gasto, error: errorGasto } = await supabase
      .from("gastos")
      .insert({
        id_categoria: idCategoria,
        id_subcategoria: idSubcategoria,
        tipo: "FIJO",
        medio_pago: "TRANSFERENCIA",
        monto: montoFinal,
        neto: montoFinal,
        descripcion: `Aguinaldo (SAC) — ${usuario?.nombre ?? ""} — ${semestre}`,
        usuario: sesion?.nombre ?? null,
      })
      .select("id_gasto")
      .single();
    if (errorGasto) return { error: friendlyDbError(errorGasto) };

    const { error } = await supabase.from("aguinaldo_cierres").insert({
      id_persona: idPersona,
      semestre,
      mejor_remuneracion: fila.mejorRemuneracion,
      dias_trabajados: fila.diasTrabajados,
      monto: montoFinal,
      id_gasto: gasto.id_gasto,
      usuario_cierre: sesion?.nombre ?? null,
    });
    if (error) return { error: friendlyDbError(error) };

    revalidatePath("/rrhh");
    revalidatePath("/resultado-mes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo cerrar el aguinaldo" };
  }
}

export async function eliminarCierreAguinaldo(idCierre: string): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const supabase = getSupabaseServerClient();
  const { data: cierre } = await supabase.from("aguinaldo_cierres").select("estado, id_gasto").eq("id_cierre", idCierre).maybeSingle();
  if (!cierre) return { error: "No se encontró el cierre" };
  if (cierre.estado === "PAGADO") return { error: "Este aguinaldo ya está pagado — no se puede deshacer." };

  // Con pagos parciales hechos tampoco se deshace: habría que devolver plata
  // ya entregada y anular movimientos de caja.
  const { data: pagos } = await supabase.from("aguinaldo_pagos").select("id_pago").eq("id_cierre", idCierre);
  if ((pagos ?? []).length > 0) {
    return { error: "Ya hay pagos registrados sobre este aguinaldo — no se puede deshacer el cierre." };
  }

  if (cierre.id_gasto) {
    await supabase
      .from("gastos")
      .update({ anulado: true, motivo_anulacion: "Cierre de aguinaldo deshecho", anulado_en: new Date().toISOString() })
      .eq("id_gasto", cierre.id_gasto as string);
  }
  const { error } = await supabase.from("aguinaldo_cierres").delete().eq("id_cierre", idCierre);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/rrhh");
  revalidatePath("/resultado-mes");
  return { error: null };
}

// El aguinaldo se puede pagar en una o varias veces (Gonzalo lo pidió así:
// "1 o 3 cuotas depende"). En vez de un plan de cuotas fijo, se registran los
// pagos a medida que se hacen y el sistema lleva el saldo. Cuando el saldo
// llega a cero, el cierre pasa a PAGADO solo.
export async function registrarPagoAguinaldo(idCierre: string, formData: FormData): Promise<{ error: string | null }> {
  const permisoError = await requireAcceso();
  if (permisoError) return { error: permisoError };

  const cuentaPago = String(formData.get("cuenta_pago") ?? "");
  if (!["CAJA_ADMIN", "TRANSFERENCIA"].includes(cuentaPago)) return { error: "Elegí de dónde sale la plata" };
  const monto = redondear2(Number(formData.get("monto") ?? 0) || 0);
  if (monto <= 0) return { error: "El monto tiene que ser mayor a 0" };
  const archivo = formData.get("comprobante") as File | null;
  if (!archivo || archivo.size === 0) return { error: "El comprobante es obligatorio para registrar el pago." };

  try {
    const supabase = getSupabaseServerClient();
    const sesion = await obtenerSesionConPermisos();

    const { data: cierre } = await supabase.from("aguinaldo_cierres").select("*").eq("id_cierre", idCierre).maybeSingle();
    if (!cierre) return { error: "No se encontró el cierre" };
    if (cierre.estado === "PAGADO") return { error: "Este aguinaldo ya está pagado por completo." };

    const { data: pagosPrevios } = await supabase.from("aguinaldo_pagos").select("monto").eq("id_cierre", idCierre);
    const yaPagado = redondear2((pagosPrevios ?? []).reduce((acc, p) => acc + ((p.monto as number) ?? 0), 0));
    const saldo = redondear2((cierre.monto as number) - yaPagado);
    if (monto > saldo) return { error: `El monto supera el saldo pendiente ($${saldo}).` };

    const extension = archivo.name.split(".").pop() ?? "pdf";
    const path = `aguinaldo-${idCierre}-${Date.now()}.${extension}`;
    const { error: errorUpload } = await supabase.storage
      .from("recibos-sueldo")
      .upload(path, archivo, { upsert: true, contentType: archivo.type || undefined });
    if (errorUpload) return { error: errorUpload.message };

    const { error: errorPago } = await supabase.from("aguinaldo_pagos").insert({
      id_cierre: idCierre,
      monto,
      cuenta_pago: cuentaPago,
      comprobante_path: path,
      usuario: sesion?.nombre ?? null,
    });
    if (errorPago) return { error: friendlyDbError(errorPago) };

    if (cuentaPago === "CAJA_ADMIN") {
      await supabase.from("movimientos_caja_admin").insert({
        tipo: "EGRESO_GASTO",
        monto: -monto,
        id_gasto: cierre.id_gasto,
        descripcion: `Pago de aguinaldo — ${cierre.semestre as string}`,
        usuario: sesion?.nombre ?? null,
      });
    }

    // Solo se marca PAGADO cuando no queda saldo.
    if (redondear2(yaPagado + monto) >= (cierre.monto as number)) {
      await supabase
        .from("aguinaldo_cierres")
        .update({ estado: "PAGADO", fecha_pago: new Date().toISOString(), usuario_pago: sesion?.nombre ?? null })
        .eq("id_cierre", idCierre);
    }

    revalidatePath("/rrhh");
    revalidatePath("/tesoreria");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar el pago" };
  }
}
