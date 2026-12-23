import type { SupabaseClient } from "@supabase/supabase-js";
import { abonoDelPeriodo, cuentaDeMarca, marcasCanonVencido, mesSiguiente, venceAbono } from "@/lib/abonoMarcas";
import type { ItemAgenda } from "@/lib/agenda";
import { construirLineas } from "@/app/(app)/liquidaciones/actions";
import { calcularRentabilidad } from "@/app/(app)/rentabilidad/actions";
import { obtenerNovedadesMes } from "@/app/(app)/rrhh/actions";

/**
 * Cuentas del mes (Gonzalo, 23/12): cómo cierra el mes y cómo va hoy, contando todo
 * en el mes al que corresponde («a qué mes se imputa»), aunque se cobre o se pague
 * en otro: el canon de diciembre que Animalfit paga el 5/1, el contador de diciembre
 * que se paga el 10/1, los sueldos que se pagan el 4.º día hábil.
 *
 * Todo sin IVA. Solo lee: lo que se anota o se paga va por las acciones de siempre
 * (crearGasto, saldarAgenda, crearPagosAgenda) más las de agenda/cuentas-actions.ts.
 *
 * El mes de un gasto: su `periodo` si lo tiene (honorarios a mes vencido y lo que se
 * anota acá), el del sueldo devengado («— 2026-11» al final), o el de su fecha.
 */

export type EstadoLinea = "COBRADO" | "PAGADO" | "PENDIENTE" | "AUTO";
export type GrupoLinea = "CANON" | "COMISION" | "DIETETICA" | "OTRO_INGRESO" | "SUELDO" | "FIJO" | "VARIABLE";

export type AccionLinea =
  | { tipo: "SALDAR"; item: ItemAgenda }
  | { tipo: "PAGAR_FIJO"; idRecurrente: string; titulo: string; monto: number }
  | { tipo: "LINK"; href: string; texto: string };

export type LineaCuenta = {
  id: string;
  grupo: GrupoLinea;
  entra: boolean;
  titulo: string;
  detalle: string;
  /** Lo que va a ser a fin de mes. */
  fin: number;
  /** Lo que lleva hoy. */
  hoy: number;
  estado: EstadoLinea;
  /** YYYY-MM-DD: cuándo se pagó o cobró, o cuándo vence. */
  fecha: string | null;
  /** Texto de cuándo, si no es una fecha («a principio de enero»). */
  cuando: string | null;
  estimado: boolean;
  /** Gasto fijo con el monto de este mes para tocar y cambiar. */
  idRecurrente: string | null;
  accion: AccionLinea | null;
  sub: { nombre: string; monto: number }[];
};

export type OpcionGasto = {
  /** Subcategoría (lo que se escribe: «Edemsa», «Limpieza»). */
  idSubcategoria: string;
  idCategoria: string;
  nombre: string;
  categoria: string;
  fijo: boolean;
  /** Si ya hay un gasto fijo de todos los meses con esa subcategoría. */
  idRecurrente: string | null;
};

export type CuentasMes = {
  periodo: string;
  hoy: string;
  esActual: boolean;
  diaHoy: number;
  diasMes: number;
  lineas: LineaCuenta[];
  opciones: OpcionGasto[];
  categorias: { id: string; nombre: string }[];
  avisos: string[];
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const r2 = (v: number) => Math.round(v * 100) / 100;
const quitarTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const PARAM_MONTO_FIJO = (idRecurrente: string, periodo: string) => `CUENTAS_FIJO_${idRecurrente}_${periodo}`;

function diasDe(periodo: string) {
  const [a, m] = periodo.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/** El mes al que se imputa un gasto. */
export function mesDelGasto(g: { periodo?: unknown; descripcion?: unknown; fecha?: unknown }): string {
  if (typeof g.periodo === "string" && /^\d{4}-\d{2}$/.test(g.periodo)) return g.periodo;
  const m = /— (\d{4}-\d{2})$/.exec(String(g.descripcion ?? ""));
  if (m && /^sueldo devengado/i.test(String(g.descripcion ?? ""))) return m[1];
  // La fecha se guarda en UTC: las 0 a 3 h de Argentina son el día anterior.
  const f = new Date(String(g.fecha ?? ""));
  if (Number.isNaN(f.getTime())) return String(g.fecha ?? "").slice(0, 7);
  return new Date(f.getTime() - 3 * 3600000).toISOString().slice(0, 7);
}

function fechaAr(iso: unknown): string | null {
  const f = new Date(String(iso ?? ""));
  if (Number.isNaN(f.getTime())) return null;
  return new Date(f.getTime() - 3 * 3600000).toISOString().slice(0, 10);
}

function mesAnteriorDe(periodo: string) {
  const [a, m] = periodo.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

export async function calcularCuentasMes(supabase: SupabaseClient, periodo: string, hoy: string): Promise<CuentasMes> {
  const diasMes = diasDe(periodo);
  const esActual = hoy.slice(0, 7) === periodo;
  const diaHoy = esActual ? Number(hoy.slice(8, 10)) : hoy.slice(0, 7) > periodo ? diasMes : 0;
  // Lo que se vende (dietética y comisiones) se proyecta al ritmo de lo que va del mes.
  const factor = esActual && diaHoy > 0 ? diasMes / diaHoy : 1;
  const desde = `${periodo}-01`;
  const hasta = `${periodo}-${String(diasMes).padStart(2, "0")}`;
  const avisos: string[] = [];
  const lineas: LineaCuenta[] = [];
  const base: Pick<LineaCuenta, "estimado" | "idRecurrente" | "accion" | "sub" | "cuando" | "fecha"> = {
    estimado: false,
    idRecurrente: null,
    accion: null,
    sub: [],
    cuando: null,
    fecha: null,
  };

  // Los gastos se traen de dos meses antes a uno después: los de mes vencido se pagan después.
  const [catsRes, subsRes, recRes, gastosRes, canonRes, agendaRes, ingresosRes, configEquipoRes, marcasRes] = await Promise.all([
    supabase.from("categorias_gasto").select("id_categoria, nombre, tipo_default, es_impuestos, estado"),
    supabase.from("subcategorias_gasto").select("id_subcategoria, id_categoria, nombre, estado"),
    supabase.from("gastos_recurrentes").select("*").eq("activo", true),
    supabase
      .from("gastos")
      .select("id_gasto, fecha, monto, neto, tipo, id_categoria, id_subcategoria, descripcion, periodo, id_persona, id_usuario_adelanto")
      .eq("anulado", false)
      .gte("fecha", `${mesAnteriorDe(periodo)}-01T00:00:00-03:00`)
      .lte("fecha", `${mesSiguiente(mesSiguiente(periodo))}-01T00:00:00-03:00`)
      .limit(3000),
    supabase.from("cargos_recurrentes_marca").select("id_marca, monto_estimado, desde, recurrencia, activo").eq("activo", true),
    supabase.from("agenda_pagos").select("*").neq("estado", "ANULADO").gte("fecha", `${mesAnteriorDe(periodo)}-01`).lte("fecha", `${mesSiguiente(mesSiguiente(periodo))}-01`),
    supabase.from("ingresos").select("id_ingreso, fecha, monto, neto, iva, descripcion, id_categoria").eq("anulado", false).gte("fecha", `${desde}T00:00:00-03:00`).lte("fecha", `${hasta}T23:59:59-03:00`),
    supabase.from("pagos_equipo").select("id_persona, id_recurrente"),
    supabase.from("marcas").select("id_marca, nombre, tipo_comercializacion"),
  ]);

  const cats = (catsRes.data ?? []) as { id_categoria: string; nombre: string; tipo_default: string | null; es_impuestos: boolean | null; estado: string | null }[];
  const subs = (subsRes.data ?? []) as { id_subcategoria: string; id_categoria: string; nombre: string; estado: string | null }[];
  const nombreCat = new Map(cats.map((c) => [c.id_categoria, c.nombre]));
  const nombreSub = new Map(subs.map((s) => [s.id_subcategoria, s.nombre]));
  const catPorId = new Map(cats.map((c) => [c.id_categoria, c]));
  const esSueldos = (idCat: unknown) => quitarTildes(nombreCat.get(String(idCat)) ?? "").startsWith("sueldo");
  const esHonorarios = (idCat: unknown) => quitarTildes(nombreCat.get(String(idCat)) ?? "").startsWith("honorario");
  const marcas = (marcasRes.data ?? []) as { id_marca: string; nombre: string; tipo_comercializacion: string }[];
  const nombreMarca = new Map(marcas.map((m) => [m.id_marca, m.nombre]));

  // ---------- Ingresos: el canon de cada marca ----------
  const vencidas = await marcasCanonVencido(supabase);
  const canonFilas = ((canonRes.data ?? []) as { id_marca: string; monto_estimado: number; desde: string | null; recurrencia: string }[]).filter((c) => c.recurrencia === "MENSUAL");
  const cuentas = await Promise.all(canonFilas.map((c) => cuentaDeMarca(supabase, c.id_marca, hoy, vencidas).then((cuenta) => ({ c, cuenta }))));
  for (const { c, cuenta } of cuentas) {
    const nombre = nombreMarca.get(c.id_marca) ?? "Marca";
    const vencido = vencidas.has(c.id_marca);
    const cargo = cuenta.cargos.find((x) => x.esAbono && x.periodo === periodo);
    const detalle = vencido ? "Se cobra a mes vencido" : "Se cobra por adelantado";
    if (cargo) {
      const neto = cargo.neto ?? r2(cargo.importe / 1.21);
      const debe = r2(cargo.importe - cargo.pagado);
      lineas.push({
        ...base,
        id: `canon-${c.id_marca}`,
        grupo: "CANON",
        entra: true,
        titulo: `Canon ${nombre}`,
        detalle: cargo.concepto && cargo.concepto !== `Canon de ${MESES[Number(periodo.slice(5, 7)) - 1]}` ? `${detalle} · ${cargo.concepto}` : detalle,
        fin: neto,
        hoy: neto,
        estado: cargo.estado === "PAGADO" ? "COBRADO" : "PENDIENTE",
        fecha: cargo.estado === "PAGADO" ? null : cargo.vence,
        accion:
          cargo.estado === "PAGADO"
            ? null
            : {
                tipo: "SALDAR",
                item: {
                  id: `canon-${c.id_marca}-${periodo}`,
                  origen: "CANON",
                  tipo: "COBRO",
                  titulo: `Canon ${nombre}`,
                  aQuien: nombre,
                  monto: debe,
                  fecha: cargo.vence,
                  hecho: false,
                  medio: null,
                  numero: null,
                  cuota: null,
                  cuotas: null,
                  esGasto: false,
                  comprobantePath: null,
                  nota: cargo.concepto,
                  href: "/marcas",
                },
              },
      });
    } else {
      const est = abonoDelPeriodo(Number(c.monto_estimado) || 0, periodo, c.desde);
      if (!est || !est.neto) continue;
      lineas.push({
        ...base,
        id: `canon-${c.id_marca}`,
        grupo: "CANON",
        entra: true,
        titulo: `Canon ${nombre}`,
        detalle: `${detalle} · se carga solo el 25`,
        fin: est.neto,
        hoy: est.neto,
        estado: "PENDIENTE",
        fecha: venceAbono(periodo, !vencido),
      });
    }
  }

  // ---------- Ingresos: comisiones de las marcas y lo que deja la dietética ----------
  const consignacion = marcas.filter((m) => m.tipo_comercializacion === "CONSIGNACION");
  const propias = marcas.filter((m) => m.tipo_comercializacion === "PROPIA");
  const [comisiones, rentas] = await Promise.all([
    Promise.all(
      consignacion.map(async (m) => {
        try {
          const { data: det } = await supabase.from("detalle_ventas").select("id_venta").eq("id_marca", m.id_marca);
          const ids = [...new Set((det ?? []).map((d) => d.id_venta as string))];
          if (!ids.length) return { nombre: m.nombre, monto: 0 };
          const { data: ventas } = await supabase
            .from("ventas")
            .select("id_venta, numero, fecha, medio_pago, id_pago")
            .in("id_venta", ids)
            .eq("estado", "PAGADA")
            .gte("fecha", `${desde}T00:00:00`)
            .lte("fecha", `${hasta}T23:59:59`);
          if (!ventas?.length) return { nombre: m.nombre, monto: 0 };
          const { resumen } = await construirLineas(supabase, m.id_marca, ventas);
          return { nombre: m.nombre, monto: Number(resumen.comisionWiigo) || 0 };
        } catch {
          return { nombre: m.nombre, monto: 0 };
        }
      })
    ),
    Promise.all(
      propias.map((m) =>
        calcularRentabilidad(m.id_marca, desde, hasta)
          .then((r) => r.resumen)
          .catch(() => null)
      )
    ),
  ]);
  const comHoy = r2(comisiones.reduce((a, c) => a + c.monto, 0));
  if (comHoy > 0 || esActual) {
    lineas.push({
      ...base,
      id: "comisiones",
      grupo: "COMISION",
      entra: true,
      titulo: "Comisiones de las marcas",
      detalle: "Lo que te queda de lo que venden",
      fin: r2(comHoy * factor),
      hoy: comHoy,
      estado: "AUTO",
      estimado: factor > 1,
      sub: comisiones.filter((c) => c.monto > 0).sort((a, b) => b.monto - a.monto).map((c) => ({ nombre: c.nombre, monto: r2(c.monto * factor) })),
    });
  }
  const rs = rentas.filter(Boolean) as NonNullable<(typeof rentas)[number]>[];
  if (rs.length) {
    const fact = rs.reduce((a, r) => a + r.facturacionNeta, 0);
    const cmv = rs.reduce((a, r) => a + r.cmv, 0);
    const merma = rs.reduce((a, r) => a + r.merma, 0);
    const queda = rs.reduce((a, r) => a + r.contribucionNeta, 0);
    const impuestos = fact - cmv - merma - queda;
    lineas.push({
      ...base,
      id: "dietetica",
      grupo: "DIETETICA",
      entra: true,
      titulo: "Dietética",
      detalle: fact > 0 ? `Lo que deja: ${Math.round((queda / fact) * 100)} % de lo vendido` : "Lo que deja lo que se vende",
      fin: r2(queda * factor),
      hoy: r2(queda),
      estado: "AUTO",
      estimado: factor > 1,
      sub: [
        { nombre: factor > 1 ? "Lo que vas a vender (sin IVA)" : "Lo vendido (sin IVA)", monto: r2(fact * factor) },
        { nombre: "Mercadería", monto: -r2(cmv * factor) },
        ...(merma ? [{ nombre: "Merma", monto: -r2(merma * factor) }] : []),
        { nombre: "IIBB, impuesto al cheque y cobro con tarjeta", monto: -r2(impuestos * factor) },
      ],
    });
  } else if (propias.length) avisos.push("No se pudo calcular lo que deja la dietética.");

  // ---------- Ingresos: otros (los cargados y los cobros con fecha) ----------
  for (const i of (ingresosRes.data ?? []) as Record<string, unknown>[]) {
    const neto = Number(i.neto ?? Number(i.monto) - Number(i.iva ?? 0)) || 0;
    lineas.push({
      ...base,
      id: `ingreso-${i.id_ingreso}`,
      grupo: "OTRO_INGRESO",
      entra: true,
      titulo: String(i.descripcion || "Otro ingreso"),
      detalle: "Cargado",
      fin: neto,
      hoy: neto,
      estado: "COBRADO",
      fecha: fechaAr(i.fecha),
    });
  }

  const agenda = agendaRes.error ? [] : ((agendaRes.data ?? []) as Record<string, unknown>[]);
  const mesAgenda = (a: Record<string, unknown>) => (typeof a.periodo === "string" && /^\d{4}-\d{2}$/.test(a.periodo) ? a.periodo : String(a.fecha).slice(0, 7));
  const itemAgenda = (a: Record<string, unknown>): ItemAgenda => ({
    id: a.id_item as string,
    origen: "AGENDA",
    tipo: a.tipo as "PAGO" | "COBRO",
    titulo: a.titulo as string,
    aQuien: (a.a_quien as string | null) ?? null,
    monto: a.monto == null ? null : Number(a.monto),
    fecha: String(a.fecha).slice(0, 10),
    hecho: a.estado === "HECHO",
    medio: (a.medio as string | null) ?? null,
    numero: (a.numero as string | null) ?? null,
    cuota: (a.cuota as number | null) ?? null,
    cuotas: (a.cuotas as number | null) ?? null,
    esGasto: Boolean(a.id_categoria),
    comprobantePath: (a.comprobante_path as string | null) ?? null,
    nota: (a.nota as string | null) ?? null,
    href: null,
  });
  for (const a of agenda) {
    if (a.tipo !== "COBRO" || mesAgenda(a) !== periodo) continue;
    const m = Number(a.monto) || 0;
    lineas.push({
      ...base,
      id: `agenda-${a.id_item}`,
      grupo: "OTRO_INGRESO",
      entra: true,
      titulo: String(a.titulo),
      detalle: a.a_quien ? `De ${a.a_quien}` : "Cobro con fecha",
      fin: m,
      hoy: m,
      estado: a.estado === "HECHO" ? "COBRADO" : "PENDIENTE",
      fecha: a.estado === "HECHO" ? fechaAr(a.hecho_el) : String(a.fecha).slice(0, 10),
      accion: a.estado === "HECHO" ? null : { tipo: "SALDAR", item: itemAgenda(a) },
    });
  }

  // ---------- Gastos: sueldos ----------
  try {
    const novedades = await obtenerNovedadesMes(periodo);
    const sig = MESES[Number(mesSiguiente(periodo).slice(5, 7)) - 1];
    for (const n of novedades) {
      const c = n.cierre && !n.cierre.es_estimado ? n.cierre : null;
      const lleva = r2(n.montoBase + n.incentivoPresentismoPreview);
      const costo = c ? r2(Number(c.sueldo_base ?? 0) + Number(c.incentivo_presentismo ?? 0) + Number(c.horas_extra_monto ?? 0) + Number(c.premios_monto ?? 0)) : null;
      const porHora = n.modalidad === "POR_HORA";
      const fin = costo ?? (porHora ? r2(lleva * factor) : lleva);
      const pagado = c?.estado === "PAGADO";
      lineas.push({
        ...base,
        id: `sueldo-${n.idPersona}`,
        grupo: "SUELDO",
        entra: false,
        titulo: `Sueldo ${n.nombre}`,
        detalle: porHora ? "Por horas fichadas" : "Sueldo fijo",
        fin,
        hoy: costo ?? lleva,
        estado: pagado ? "PAGADO" : "PENDIENTE",
        fecha: pagado && c?.fecha_pago ? fechaAr(c.fecha_pago) : null,
        cuando: pagado ? null : `Se paga a principio de ${sig}`,
        estimado: !costo && porHora && factor > 1,
        accion: pagado ? null : { tipo: "LINK", href: "/rrhh/sueldos", texto: c ? "Pagar" : "Ir a sueldos" },
      });
    }
  } catch {
    avisos.push("No se pudieron calcular los sueldos (hace falta el permiso de sueldos).");
  }

  // ---------- Gastos: fijos de todos los meses ----------
  const gastos = ((gastosRes.data ?? []) as Record<string, unknown>[]).filter((g) => mesDelGasto(g) === periodo);
  const usados = new Set<string>();
  const personaDeRec = new Map(
    (configEquipoRes.error ? [] : ((configEquipoRes.data ?? []) as { id_persona: string; id_recurrente: string | null }[]))
      .filter((c) => c.id_recurrente)
      .map((c) => [c.id_recurrente as string, c.id_persona])
  );
  const recurrentes = (recRes.data ?? []) as Record<string, unknown>[];
  const idsRec = recurrentes.map((r) => r.id_recurrente as string);
  const { data: overrides } = idsRec.length
    ? await supabase.from("configuracion").select("parametro, valor").in("parametro", idsRec.map((id) => PARAM_MONTO_FIJO(id, periodo)))
    : { data: [] as { parametro: string; valor: string }[] };
  const override = new Map((overrides ?? []).map((o) => [o.parametro as string, o.valor as string]));

  for (const rec of recurrentes) {
    const idRec = rec.id_recurrente as string;
    const desc = String(rec.descripcion ?? "Gasto fijo");
    const idPersona = personaDeRec.get(idRec) ?? null;
    const honorario = esHonorarios(rec.id_categoria);
    const delMes = gastos.filter(
      (g) =>
        !usados.has(g.id_gasto as string) &&
        !g.id_usuario_adelanto &&
        ((idPersona && g.id_persona === idPersona) ||
          (rec.id_subcategoria && g.id_subcategoria === rec.id_subcategoria && g.id_categoria === rec.id_categoria) ||
          String(g.descripcion ?? "").startsWith(desc))
    );
    delMes.forEach((g) => usados.add(g.id_gasto as string));
    const dia = Math.min(Number(rec.dia_mes) || 1, 28);
    const mesPago = honorario ? mesSiguiente(periodo) : periodo;
    const vence = `${mesPago}-${String(dia).padStart(2, "0")}`;
    const estimadoNeto = Number(rec.monto_estimado) || 0;
    const ov = override.get(PARAM_MONTO_FIJO(idRec, periodo));
    const montoOv = ov != null && Number(ov) > 0 ? Number(ov) : null;
    const sub = rec.id_subcategoria ? nombreSub.get(rec.id_subcategoria as string) : null;
    const detalle = [nombreCat.get(rec.id_categoria as string), sub && sub !== desc ? sub : null, honorario ? "mes vencido" : null].filter(Boolean).join(" · ");
    if (delMes.length) {
      const pagado = r2(delMes.reduce((a, g) => a + (Number(g.neto ?? g.monto) || 0), 0));
      const ultimo = delMes.map((g) => fechaAr(g.fecha)).filter(Boolean).sort().pop() ?? null;
      lineas.push({ ...base, id: `fijo-${idRec}`, grupo: "FIJO", entra: false, titulo: desc, detalle, fin: pagado, hoy: pagado, estado: "PAGADO", fecha: ultimo });
      continue;
    }
    const monto = montoOv ?? estimadoNeto;
    lineas.push({
      ...base,
      id: `fijo-${idRec}`,
      grupo: "FIJO",
      entra: false,
      titulo: desc,
      detalle,
      fin: monto,
      hoy: monto,
      estado: "PENDIENTE",
      fecha: vence,
      estimado: montoOv == null,
      idRecurrente: idRec,
      accion: { tipo: "PAGAR_FIJO", idRecurrente: idRec, titulo: desc, monto },
    });
  }

  // ---------- Gastos: lo demás que se anotó para este mes ----------
  for (const g of gastos) {
    if (usados.has(g.id_gasto as string)) continue;
    if (g.id_usuario_adelanto) continue; // parte del sueldo, ya está en Sueldos
    if (esSueldos(g.id_categoria)) continue; // el sueldo devengado sale de RR.HH.
    if (catPorId.get(g.id_categoria as string)?.es_impuestos) continue;
    const sub = g.id_subcategoria ? nombreSub.get(g.id_subcategoria as string) : null;
    const cat = nombreCat.get(g.id_categoria as string) ?? "Gasto";
    const neto = Number(g.neto ?? g.monto) || 0;
    const titulo = String(g.descripcion || sub || cat);
    lineas.push({
      ...base,
      id: `gasto-${g.id_gasto}`,
      grupo: g.tipo === "FIJO" ? "FIJO" : "VARIABLE",
      entra: false,
      titulo,
      detalle: [cat, sub && sub !== titulo ? sub : null].filter(Boolean).join(" · "),
      fin: neto,
      hoy: neto,
      estado: "PAGADO",
      fecha: fechaAr(g.fecha),
    });
  }
  // Gastos con fecha que todavía no se pagaron (los de mercadería no: no son gasto).
  for (const a of agenda) {
    if (a.tipo !== "PAGO" || !a.id_categoria || a.estado === "HECHO" || mesAgenda(a) !== periodo) continue;
    const m = Number(a.monto) || 0;
    const cat = catPorId.get(a.id_categoria as string);
    const sub = a.id_subcategoria ? nombreSub.get(a.id_subcategoria as string) : null;
    lineas.push({
      ...base,
      id: `agenda-${a.id_item}`,
      grupo: cat?.tipo_default === "FIJO" ? "FIJO" : "VARIABLE",
      entra: false,
      titulo: String(a.titulo),
      detalle: [cat?.nombre, sub && sub !== a.titulo ? sub : null].filter(Boolean).join(" · "),
      fin: m,
      hoy: m,
      estado: "PENDIENTE",
      fecha: String(a.fecha).slice(0, 10),
      accion: { tipo: "SALDAR", item: itemAgenda(a) },
    });
  }

  // ---------- Para anotar sin repetir: cada subcategoría con su categoría ----------
  const recPorSub = new Map(recurrentes.filter((r) => r.id_subcategoria).map((r) => [r.id_subcategoria as string, r.id_recurrente as string]));
  const catsActivas = cats.filter((c) => c.estado !== "INACTIVA" && !c.es_impuestos && !esSueldos(c.id_categoria));
  const idsActivas = new Set(catsActivas.map((c) => c.id_categoria));
  const opciones: OpcionGasto[] = subs
    .filter((s) => s.estado !== "INACTIVA" && idsActivas.has(s.id_categoria))
    .map((s) => ({
      idSubcategoria: s.id_subcategoria,
      idCategoria: s.id_categoria,
      nombre: s.nombre,
      categoria: nombreCat.get(s.id_categoria) ?? "",
      fijo: recPorSub.has(s.id_subcategoria) || catPorId.get(s.id_categoria)?.tipo_default === "FIJO",
      idRecurrente: recPorSub.get(s.id_subcategoria) ?? null,
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));

  const orden: Record<GrupoLinea, number> = { CANON: 0, COMISION: 1, DIETETICA: 2, OTRO_INGRESO: 3, SUELDO: 4, FIJO: 5, VARIABLE: 6 };
  lineas.sort((a, b) => orden[a.grupo] - orden[b.grupo] || (a.estado === "PENDIENTE" ? 0 : 1) - (b.estado === "PENDIENTE" ? 0 : 1) || b.fin - a.fin);

  return {
    periodo,
    hoy,
    esActual,
    diaHoy,
    diasMes,
    lineas,
    opciones,
    categorias: catsActivas.map((c) => ({ id: c.id_categoria, nombre: c.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    avisos,
  };
}
