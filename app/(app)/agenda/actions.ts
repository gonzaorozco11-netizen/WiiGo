"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { friendlyDbError } from "@/lib/errors";
import { crearGasto } from "@/app/(app)/gastos/actions";
import { estaPeriodoCerrado } from "@/app/(app)/resultado-mes/actions";
import { FALTA_SQL_AGENDA, sumarDiasAgenda } from "@/lib/agenda";
import { ATAJOS, parametroAtajos } from "@/lib/atajos";
import { cuentaDeMarca } from "@/lib/abonoMarcas";
import { registrarMovimientoComercial } from "@/lib/cuentaComercialMarca";

// Pagos y cobros con fecha + carga rápida de gastos (Gonzalo, 17/12).
// Nunca tira: devuelve { error } (Next 16 tapa los mensajes de los throw).

type Resultado = { error: string | null };

async function sesionAgenda() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "agenda")) return null;
  return sesion;
}

const BUCKET = "comprobantes-gasto";
const MEDIOS = ["ECHEQ", "TRANSFERENCIA", "EFECTIVO", "DEBITO", "OTRO"];

function faltaSql(msg: string | undefined) {
  return /agenda_pagos|tipo_factura|pago_path|schema cache|does not exist/i.test(msg ?? "");
}

function mesesDespues(iso: string, n: number) {
  const [a, m, d] = iso.split("-").map(Number);
  const total = m - 1 + n;
  const anio = a + Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(anio, mes, 0).getDate();
  return `${anio}-${String(mes).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

export type NuevoPago = {
  tipo: "PAGO" | "COBRO";
  titulo: string;
  aQuien?: string;
  /** Monto de cada uno. */
  monto?: number | null;
  /** Primera fecha, YYYY-MM-DD. */
  fecha: string;
  medio?: string;
  numero?: string;
  /** Cuántos (los 5 echeq de una). */
  cuantos?: number;
  /** Cada cuántos días; 0 = una vez por mes. */
  cadaDias?: number;
  idCategoria?: string | null;
  idSubcategoria?: string | null;
  nota?: string;
  /** A qué mes se imputa (Cuentas del mes, 23/12). Sin sql/cuentas-mes.sql se guarda sin esto. */
  periodo?: string;
  /** Ya está hecho (un cobro que ya entró). */
  hecho?: boolean;
};

/** Carga uno o varios (echeq en serie) pagos o cobros con fecha. */
export async function crearPagosAgenda(p: NuevoPago): Promise<Resultado & { creados?: number }> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const titulo = (p.titulo ?? "").trim();
  if (!titulo) return { error: "Poné qué es (por ejemplo: Echeq a Alifrut)." };
  if (p.tipo !== "PAGO" && p.tipo !== "COBRO") return { error: "Elegí si es un pago o un cobro." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fecha ?? "")) return { error: "Elegí la fecha." };
  const monto = p.monto == null || p.monto === 0 ? null : Number(p.monto);
  if (monto != null && (!Number.isFinite(monto) || monto < 0)) return { error: "El monto no es válido." };
  const cuantos = Math.max(1, Math.min(60, Math.floor(Number(p.cuantos) || 1)));
  const cadaDias = Math.max(0, Math.min(365, Math.floor(Number(p.cadaDias) || 0)));
  const medio = p.medio && MEDIOS.includes(p.medio) ? p.medio : null;
  if (p.idSubcategoria && !p.idCategoria) return { error: "Elegí la categoría del gasto." };
  if (p.idCategoria && !p.idSubcategoria) return { error: "Elegí también la subcategoría del gasto." };

  const grupo = cuantos > 1 ? crypto.randomUUID() : null;
  const numeroBase = (p.numero ?? "").trim();
  const filas = Array.from({ length: cuantos }, (_, i) => ({
    tipo: p.tipo,
    titulo: cuantos > 1 ? `${titulo} ${i + 1}/${cuantos}` : titulo,
    a_quien: (p.aQuien ?? "").trim() || null,
    monto,
    fecha: i === 0 ? p.fecha : cadaDias > 0 ? sumarDiasAgenda(p.fecha, cadaDias * i) : mesesDespues(p.fecha, i),
    medio,
    // N.º de echeq: si es un número, los siguientes van correlativos.
    numero: numeroBase ? (/^\d+$/.test(numeroBase) && cuantos > 1 ? String(Number(numeroBase) + i).padStart(numeroBase.length, "0") : numeroBase) : null,
    id_categoria: p.tipo === "PAGO" ? p.idCategoria || null : null,
    id_subcategoria: p.tipo === "PAGO" ? p.idSubcategoria || null : null,
    grupo,
    cuota: cuantos > 1 ? i + 1 : null,
    cuotas: cuantos > 1 ? cuantos : null,
    nota: (p.nota ?? "").trim() || null,
    creado_por: sesion.nombre,
    ...(p.hecho ? { estado: "HECHO", hecho_el: `${p.fecha}T15:00:00.000Z`, hecho_por: sesion.nombre } : {}),
  }));
  const supabase = getSupabaseServerClient();
  const periodo = p.periodo && /^\d{4}-\d{2}$/.test(p.periodo) ? p.periodo : null;
  let { error } = await supabase.from("agenda_pagos").insert(periodo ? filas.map((f) => ({ ...f, periodo })) : filas);
  // Sin sql/cuentas-mes.sql no está la columna del mes: se guarda igual, cuenta por la fecha.
  if (error && periodo && /periodo/.test(error.message)) ({ error } = await supabase.from("agenda_pagos").insert(filas));
  if (error) return { error: faltaSql(error.message) ? FALTA_SQL_AGENDA : friendlyDbError(error) };
  revalidatePath("/agenda");
  revalidatePath("/");
  return { error: null, creados: filas.length };
}

async function subirFoto(file: File, nombre: string): Promise<string | null> {
  if (!file || file.size === 0) return null;
  if (file.size > 10 * 1024 * 1024) return null;
  const ext = (file.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${nombre}.${ext}`;
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type || undefined });
  return error ? null : path;
}

/**
 * «Pagado» / «Cobrado», con la foto del comprobante (opcional). Si es un gasto del
 * local (tiene categoría), queda anotado en Gastos con esa foto.
 */
export async function marcarHechoAgenda(formData: FormData): Promise<Resultado & { gasto?: boolean }> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const id = String(formData.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "No se encontró el pago." };
  const supabase = getSupabaseServerClient();
  const { data: item, error } = await supabase.from("agenda_pagos").select("*").eq("id_item", id).maybeSingle();
  if (error) return { error: faltaSql(error.message) ? FALTA_SQL_AGENDA : friendlyDbError(error) };
  if (!item) return { error: "No se encontró el pago." };
  if (item.estado === "HECHO") return { error: "Ya estaba marcado." };

  const montoReal = Number(formData.get("monto"));
  const monto = Number.isFinite(montoReal) && montoReal > 0 ? montoReal : item.monto == null ? null : Number(item.monto);
  const foto = formData.get("foto") as File | null;
  const path = foto ? await subirFoto(foto, `agenda-${id}`) : null;
  if (foto && foto.size > 0 && !path) return { error: "No se pudo subir la foto. Probá de nuevo (máximo 10 MB)." };

  let idGasto: string | null = null;
  if (item.tipo === "PAGO" && item.id_categoria) {
    if (!monto) return { error: "Poné el monto que se pagó." };
    const fd = new FormData();
    fd.set("id_categoria", item.id_categoria as string);
    if (item.id_subcategoria) fd.set("id_subcategoria", item.id_subcategoria as string);
    fd.set("monto", String(monto));
    fd.set("medio_pago", item.medio === "EFECTIVO" ? "EFECTIVO_ADMIN" : "TRANSFERENCIA");
    fd.set("descripcion", [item.titulo, item.numero ? `n.º ${item.numero}` : ""].filter(Boolean).join(" · "));
    const r = await crearGasto(fd);
    if (r.error) return { error: `No se pudo anotar el gasto: ${r.error}` };
    idGasto = r.idGasto ?? null;
    if (idGasto && path) await supabase.from("gastos").update({ pago_path: path }).eq("id_gasto", idGasto);
    // El mes al que se imputa (Cuentas del mes): el gasto cuenta ahí, aunque se pague después.
    if (idGasto && typeof item.periodo === "string" && /^\d{4}-\d{2}$/.test(item.periodo)) {
      await supabase.from("gastos").update({ periodo: item.periodo }).eq("id_gasto", idGasto);
    }
  }

  const { error: e2 } = await supabase
    .from("agenda_pagos")
    .update({ estado: "HECHO", hecho_el: new Date().toISOString(), hecho_por: sesion.nombre, comprobante_path: path, id_gasto: idGasto, monto })
    .eq("id_item", id);
  if (e2) return { error: friendlyDbError(e2) };
  revalidatePath("/agenda");
  revalidatePath("/");
  return { error: null, gasto: Boolean(idGasto) };
}

const MEDIOS_SALDAR = ["Transferencia", "Efectivo", "Mercado Pago"];

/**
 * «Cobrado» / «Pagado» desde las listas de Pagos y cobros (Gonzalo, 17/12): cómo fue,
 * cuándo, cuánto y el comprobante. Sirve para los tres orígenes:
 *   - canon-<marca>-<mes>: va a la cuenta de la marca (efectivo → caja del Dueño);
 *   - fijo-<gasto fijo>-<mes>: se anota el gasto de ese mes (efectivo → sale de la caja del Dueño);
 *   - lo cargado en la agenda (echeq, cobros con fecha).
 */
export async function saldarAgenda(formData: FormData): Promise<Resultado> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const id = String(formData.get("id") ?? "");
  const medio = String(formData.get("medio") ?? "");
  const monto = Number(formData.get("monto"));
  const fecha = String(formData.get("fecha") ?? "");
  const foto = formData.get("foto") as File | null;
  if (!MEDIOS_SALDAR.includes(medio)) return { error: "Elegí cómo fue." };
  if (!(monto > 0)) return { error: "Poné el monto." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: "Poné la fecha." };
  // El mediodía de Argentina de ese día, para que no se corra de fecha.
  const fechaIso = `${fecha}T15:00:00.000Z`;
  const supabase = getSupabaseServerClient();

  try {
    if (id.startsWith("canon-")) {
      if (sesion.rol !== "admin") return { error: "Solo el Dueño registra cobros de canon." };
      const m = /^canon-([0-9a-f-]{36})-(\d{4}-\d{2})$/.exec(id);
      if (!m) return { error: "No se encontró ese canon." };
      const [, idMarca, periodo] = m;
      const hoy = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
      const { cargos } = await cuentaDeMarca(supabase, idMarca, hoy);
      const cargo = cargos.find((c) => c.esAbono && c.periodo === periodo);
      if (!cargo) return { error: "No se encontró ese canon." };
      const debe = Math.round((cargo.importe - cargo.pagado) * 100) / 100;
      // El monto se escribe sin centavos: si es lo que debía (±$1), se salda justo.
      const importe = Math.abs(monto - debe) <= 1 ? debe : monto;
      const path = foto && foto.size > 0 ? await subirFoto(foto, `canon-${idMarca}-${periodo}-${Date.now()}`) : null;
      if (foto && foto.size > 0 && !path) return { error: "No se pudo subir el comprobante (máximo 10 MB)." };
      const { data: marca } = await supabase.from("marcas").select("nombre").eq("id_marca", idMarca).maybeSingle();
      await registrarMovimientoComercial(supabase, {
        idMarca,
        tipoCargo: "PAGO",
        importe: -importe,
        periodo,
        usuario: sesion.nombre ?? null,
        fecha: fechaIso,
        observaciones: `Pago del ${cargo.concepto.charAt(0).toLowerCase()}${cargo.concepto.slice(1)} — ${medio}${path ? ` · comprobante: ${path}` : ""}`,
      });
      if (medio === "Efectivo") {
        await supabase.from("movimientos_caja_admin").insert({
          tipo: "DEPOSITO_MANUAL",
          monto: importe,
          descripcion: `Canon de ${marca?.nombre ?? "marca"} cobrado en efectivo (${cargo.concepto})`,
          usuario: sesion.nombre ?? null,
          fecha: fechaIso,
        });
      }
    } else if (id.startsWith("fijo-")) {
      const m = /^fijo-([0-9a-f-]{36})-(\d{4}-\d{2})$/.exec(id);
      if (!m) return { error: "No se encontró ese gasto." };
      const [, idRec, periodo] = m;
      const { data: rec } = await supabase.from("gastos_recurrentes").select("*").eq("id_recurrente", idRec).maybeSingle();
      if (!rec) return { error: "No se encontró ese gasto." };
      if (String(rec.ultimo_mes_cargado ?? "") >= periodo) return { error: "Ya estaba anotado ese mes." };
      const llevaIva = Boolean(rec.lleva_iva);
      const neto = llevaIva ? Math.round((monto / 1.21) * 100) / 100 : monto;
      const { data: cat } = await supabase.from("categorias_gasto").select("tipo_default").eq("id_categoria", rec.id_categoria).maybeSingle();
      const descripcion = `${rec.descripcion}${medio === "Mercado Pago" ? " (Mercado Pago)" : ""}`;
      const { data: gasto, error } = await supabase
        .from("gastos")
        .insert({
          id_local: rec.id_local,
          id_categoria: rec.id_categoria,
          id_subcategoria: rec.id_subcategoria,
          tipo: (cat?.tipo_default as string | undefined) ?? "FIJO",
          medio_pago: medio === "Efectivo" ? "EFECTIVO_ADMIN" : "TRANSFERENCIA",
          monto,
          neto,
          iva: Math.round((monto - neto) * 100) / 100,
          descripcion,
          usuario: sesion.nombre ?? null,
          fecha: fechaIso,
        })
        .select("id_gasto")
        .single();
      if (error) return { error: friendlyDbError(error) };
      if (foto && foto.size > 0) {
        const path = await subirFoto(foto, `${gasto.id_gasto}-pago`);
        if (path) await supabase.from("gastos").update({ pago_path: path }).eq("id_gasto", gasto.id_gasto);
      }
      if (medio === "Efectivo") {
        await supabase.from("movimientos_caja_admin").insert({
          tipo: "EGRESO_GASTO",
          monto: -monto,
          id_gasto: gasto.id_gasto,
          descripcion,
          usuario: sesion.nombre ?? null,
          fecha: fechaIso,
        });
      }
      await supabase.from("gastos_recurrentes").update({ ultimo_mes_cargado: periodo }).eq("id_recurrente", idRec);
      revalidatePath("/gastos-ingresos");
    } else {
      // Lo cargado en la agenda: el medio elegido y la fecha, y sigue el «Pagado» de siempre.
      const medioAgenda = medio === "Efectivo" ? "EFECTIVO" : medio === "Mercado Pago" ? "OTRO" : "TRANSFERENCIA";
      const { data: item } = await supabase.from("agenda_pagos").select("medio").eq("id_item", id).maybeSingle();
      // El echeq sigue siendo echeq; lo demás toma el medio elegido.
      if (item && item.medio !== "ECHEQ") await supabase.from("agenda_pagos").update({ medio: medioAgenda }).eq("id_item", id);
      const fd = new FormData();
      fd.set("id", id);
      fd.set("monto", String(monto));
      if (foto && foto.size > 0) fd.set("foto", foto);
      const r = await marcarHechoAgenda(fd);
      if (r.error) return { error: r.error };
      await supabase.from("agenda_pagos").update({ hecho_el: fechaIso }).eq("id_item", id);
    }
    revalidatePath("/agenda");
    revalidatePath("/situacion-marca");
    revalidatePath("/");
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}


/** Volver a «pendiente» (si se tocó sin querer). Si ya anotó un gasto, hay que anularlo en Gastos. */
export async function deshacerAgenda(id: string): Promise<Resultado> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const supabase = getSupabaseServerClient();
  const { data: item } = await supabase.from("agenda_pagos").select("id_gasto").eq("id_item", id).maybeSingle();
  if (!item) return { error: "No se encontró el pago." };
  if (item.id_gasto) return { error: "Ya quedó anotado como gasto: anulalo en Gastos e Ingresos y después volvé a cargarlo acá." };
  const { error } = await supabase.from("agenda_pagos").update({ estado: "PENDIENTE", hecho_el: null, hecho_por: null }).eq("id_item", id);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/agenda");
  revalidatePath("/");
  return { error: null };
}

/** Borrar uno que se cargó mal (o todos los de su serie). */
export async function anularAgenda(id: string, todaLaSerie: boolean): Promise<Resultado> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const supabase = getSupabaseServerClient();
  const { data: item } = await supabase.from("agenda_pagos").select("grupo").eq("id_item", id).maybeSingle();
  if (!item) return { error: "No se encontró el pago." };
  let q = supabase.from("agenda_pagos").update({ estado: "ANULADO" }).eq("estado", "PENDIENTE");
  q = todaLaSerie && item.grupo ? q.eq("grupo", item.grupo) : q.eq("id_item", id);
  const { error } = await q;
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/agenda");
  revalidatePath("/");
  return { error: null };
}

/** Cambiar la fecha o el monto de uno pendiente. */
export async function editarAgenda(id: string, cambios: { fecha?: string; monto?: number | null; titulo?: string }): Promise<Resultado> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para Pagos y cobros." };
  const upd: Record<string, unknown> = {};
  if (cambios.fecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cambios.fecha)) return { error: "La fecha no es válida." };
    upd.fecha = cambios.fecha;
  }
  if (cambios.monto !== undefined) upd.monto = cambios.monto && cambios.monto > 0 ? cambios.monto : null;
  if (cambios.titulo?.trim()) upd.titulo = cambios.titulo.trim();
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("agenda_pagos").update(upd).eq("id_item", id).eq("estado", "PENDIENTE");
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/agenda");
  return { error: null };
}

/** Link para ver una foto (factura, ticket o comprobante de pago), válido 10 minutos. */
export async function verFotoAgenda(path: string): Promise<{ url: string | null }> {
  const sesion = await sesionAgenda();
  if (!sesion || !path || path.includes("..")) return { url: null };
  const supabase = getSupabaseServerClient();
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  return { url: data?.signedUrl ?? null };
}

export type TipoFactura = "A_SOCIEDAD" | "A_PERSONAL" | "CONSUMIDOR_FINAL" | "SIN_FACTURA";

/**
 * Cargar gasto en 10 segundos. Se escribe el TOTAL que se pagó; si es factura A a la
 * sociedad, el sistema separa neto e IVA (el único caso en que el IVA se descuenta).
 * Reusa crearGasto: caja administración, autorización y Estado de Resultados igual que siempre.
 */
export async function cargarGastoRapido(formData: FormData): Promise<Resultado> {
  const sesion = await sesionAgenda();
  if (!sesion) return { error: "No tenés permiso para cargar gastos desde acá." };
  const total = Number(formData.get("total"));
  if (!Number.isFinite(total) || total <= 0) return { error: "Poné cuánto pagaste." };
  const tipoFactura = String(formData.get("tipo_factura") ?? "") as TipoFactura;
  if (!["A_SOCIEDAD", "A_PERSONAL", "CONSUMIDOR_FINAL", "SIN_FACTURA"].includes(tipoFactura)) return { error: "Elegí qué factura te dieron." };
  const supabase = getSupabaseServerClient();

  // Antes de guardar nada: que las columnas nuevas existan.
  const prueba = await supabase.from("gastos").select("tipo_factura, pago_path").limit(1);
  if (prueba.error) return { error: FALTA_SQL_AGENDA };

  const { data: ivaCfg } = await supabase.from("configuracion").select("valor").eq("parametro", "IVA_GENERAL_PORCENTAJE").maybeSingle();
  const iva = Number(ivaCfg?.valor ?? 21) || 21;
  const conIva = tipoFactura === "A_SOCIEDAD";
  const neto = conIva ? Math.round((total / (1 + iva / 100)) * 100) / 100 : total;

  // La fecha decide en qué mes del resultado cuenta (Gonzalo, 18/12): hoy, o una de antes.
  const fecha = String(formData.get("fecha") ?? "");
  const hoyAr = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: "La fecha no es válida." };
  if (fecha > hoyAr) return { error: "La fecha no puede ser después de hoy." };
  if (fecha && fecha !== hoyAr && (await estaPeriodoCerrado(fecha))) {
    return { error: "Ese mes ya está cerrado en Estado de Resultados. Reabrilo o elegí otra fecha." };
  }

  const fd = new FormData();
  if (fecha && fecha !== hoyAr) fd.set("fecha_override", `${fecha}T15:00:00.000Z`);
  for (const k of ["id_categoria", "id_subcategoria", "nueva_subcategoria_gasto", "descripcion", "medio_pago", "id_local"]) {
    const v = formData.get(k);
    if (v != null && String(v) !== "") fd.set(k, String(v));
  }
  fd.set("monto", String(neto));
  if (conIva) fd.set("lleva_iva", "on");
  const factura = formData.get("factura") as File | null;
  if (factura && factura.size > 0) fd.set("comprobante", factura);
  const r = await crearGasto(fd);
  if (r.error) return { error: r.error };

  const upd: Record<string, unknown> = { tipo_factura: tipoFactura };
  // A qué mes se imputa, si se dijo (Cuentas del mes, 23/12).
  const periodo = String(formData.get("periodo") ?? "");
  if (/^\d{4}-\d{2}$/.test(periodo)) upd.periodo = periodo;
  const pago = formData.get("pago") as File | null;
  if (r.idGasto && pago && pago.size > 0) {
    const path = await subirFoto(pago, `${r.idGasto}-pago`);
    if (path) upd.pago_path = path;
  }
  if (r.idGasto) await supabase.from("gastos").update(upd).eq("id_gasto", r.idGasto);
  revalidatePath("/agenda");
  revalidatePath("/");
  return { error: null };
}

// ---------- Mis atajos del Inicio ----------

export async function guardarAtajos(claves: string[]): Promise<Resultado> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion) return { error: "Volvé a entrar." };
  const limpias = [...new Set((claves ?? []).filter((c) => typeof c === "string" && ATAJOS.some((a) => a.clave === c)))].slice(0, 20);
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("configuracion").upsert(
    {
      parametro: parametroAtajos(sesion.idUsuario),
      valor: JSON.stringify(limpias),
      descripcion: `Atajos del Inicio de ${sesion.nombre}, en orden`,
      fecha_actualizacion: new Date().toISOString(),
    },
    { onConflict: "parametro" }
  );
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/");
  return { error: null };
}
