"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { friendlyDbError } from "@/lib/errors";
import { mesSiguiente } from "@/lib/abonoMarcas";
import { PARAM_MONTO_FIJO } from "@/lib/cuentasMes";
import { resolveSubcategoria } from "@/app/(app)/gastos/actions";
import { cargarGastoRapido, crearPagosAgenda } from "@/app/(app)/agenda/actions";
import { pagarHonorario } from "@/app/(app)/rrhh/pagos-actions";
import { crearIngreso } from "@/app/(app)/gastos-ingresos/actions";

// Cuentas del mes (Gonzalo, 23/12): anotar un gasto o un ingreso diciendo a qué mes
// se imputa y si ya se pagó, cambiar el monto de este mes de un gasto fijo (la luz,
// que varía) y pagar un gasto fijo. Reusa las acciones de siempre; nunca tira.

type Resultado = { error: string | null };

async function sesionCuentas() {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "agenda")) return null;
  return sesion;
}

const esPeriodo = (p: unknown): p is string => typeof p === "string" && /^\d{4}-\d{2}$/.test(p);
const esFecha = (f: unknown): f is string => typeof f === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f);
const hoyAr = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const quitarTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** El monto de este mes de un gasto fijo que varía (la luz, el wifi), antes de pagarlo. */
export async function guardarMontoFijo(idRecurrente: string, periodo: string, monto: number): Promise<Resultado> {
  const sesion = await sesionCuentas();
  if (!sesion) return { error: "No tenés permiso para Cuentas del mes." };
  if (!/^[0-9a-f-]{36}$/i.test(idRecurrente) || !esPeriodo(periodo)) return { error: "No se encontró ese gasto." };
  if (!(Number(monto) > 0)) return { error: "Poné el monto." };
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("configuracion").upsert(
    {
      parametro: PARAM_MONTO_FIJO(idRecurrente, periodo),
      valor: String(Math.round(Number(monto) * 100) / 100),
      descripcion: `Monto de ${periodo} de un gasto fijo (Cuentas del mes)`,
      fecha_actualizacion: new Date().toISOString(),
    },
    { onConflict: "parametro" }
  );
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/agenda");
  return { error: null };
}

/**
 * Pagar el gasto fijo de un mes. Si es el honorario de alguien del equipo, va por
 * Pagos del equipo (mes vencido, con su nombre); si no, queda como gasto de ese mes.
 */
export async function pagarFijoDelMes(formData: FormData): Promise<Resultado> {
  const sesion = await sesionCuentas();
  if (!sesion) return { error: "No tenés permiso para Cuentas del mes." };
  const idRec = String(formData.get("id_recurrente") ?? "");
  const periodo = String(formData.get("periodo") ?? "");
  const monto = Number(formData.get("monto"));
  const fecha = String(formData.get("fecha") ?? "") || hoyAr();
  const medio = String(formData.get("medio") ?? "");
  const foto = formData.get("foto") as File | null;
  if (!/^[0-9a-f-]{36}$/i.test(idRec) || !esPeriodo(periodo)) return { error: "No se encontró ese gasto." };
  if (!(monto > 0)) return { error: "Poné el monto." };
  if (!esFecha(fecha) || fecha > hoyAr()) return { error: "La fecha no puede ser después de hoy." };
  if (!["Transferencia", "Efectivo", "Mercado Pago"].includes(medio)) return { error: "Elegí cómo lo pagaste." };

  try {
    const supabase = getSupabaseServerClient();
    const { data: rec } = await supabase.from("gastos_recurrentes").select("*").eq("id_recurrente", idRec).maybeSingle();
    if (!rec) return { error: "No se encontró ese gasto." };

    const { data: equipo } = await supabase.from("pagos_equipo").select("id_persona").eq("id_recurrente", idRec).maybeSingle();
    if (equipo?.id_persona) {
      const fd = new FormData();
      fd.set("monto", String(monto));
      fd.set("medio", medio === "Efectivo" ? "EFECTIVO_ADMIN" : medio === "Mercado Pago" ? "MERCADO_PAGO" : "TRANSFERENCIA");
      fd.set("fecha", fecha);
      if (foto && foto.size > 0) fd.set("comprobante", foto);
      // Pagos del equipo recibe el mes en que se paga: el trabajo es el del mes anterior.
      const r = await pagarHonorario(equipo.id_persona as string, mesSiguiente(periodo), fd);
      if (r.error) return r;
    } else {
      const llevaIva = Boolean(rec.lleva_iva);
      const neto = llevaIva ? Math.round((monto / 1.21) * 100) / 100 : monto;
      const { data: cat } = await supabase.from("categorias_gasto").select("tipo_default").eq("id_categoria", rec.id_categoria).maybeSingle();
      const descripcion = `${rec.descripcion}${medio === "Mercado Pago" ? " (Mercado Pago)" : ""}`;
      const fechaIso = `${fecha}T15:00:00.000Z`;
      const fila = {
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
      };
      let { data: gasto, error } = await supabase.from("gastos").insert({ ...fila, periodo }).select("id_gasto").single();
      if (error && /periodo|column|schema cache/.test(error.message)) {
        ({ data: gasto, error } = await supabase.from("gastos").insert(fila).select("id_gasto").single());
      }
      if (error || !gasto) return { error: error ? friendlyDbError(error) : "No se pudo guardar." };
      if (foto && foto.size > 0 && foto.size <= 10 * 1024 * 1024) {
        const ext = (foto.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
        const path = `${gasto.id_gasto}-pago.${ext}`;
        const { error: e } = await supabase.storage.from("comprobantes-gasto").upload(path, foto, { upsert: true, contentType: foto.type || undefined });
        if (!e) await supabase.from("gastos").update({ pago_path: path }).eq("id_gasto", gasto.id_gasto);
      }
      if (medio === "Efectivo") {
        await supabase.from("movimientos_caja_admin").insert({ tipo: "EGRESO_GASTO", monto: -monto, id_gasto: gasto.id_gasto, descripcion, usuario: sesion.nombre ?? null, fecha: fechaIso });
      }
      // Gastos e Ingresos y la lista de pagos no lo vuelven a pedir ese mes.
      if (String(rec.ultimo_mes_cargado ?? "") < periodo) {
        await supabase.from("gastos_recurrentes").update({ ultimo_mes_cargado: periodo }).eq("id_recurrente", idRec);
      }
    }
    await supabase.from("configuracion").delete().eq("parametro", PARAM_MONTO_FIJO(idRec, periodo));
    revalidatePath("/agenda");
    revalidatePath("/gastos-ingresos");
    revalidatePath("/");
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}

export type AnotarGasto = {
  titulo: string;
  idCategoria: string;
  idSubcategoria: string | null;
  /** Subcategoría nueva (si no estaba). */
  nuevaSub: string | null;
  /** Total que se pagó o se va a pagar. */
  monto: number;
  /** A qué mes se imputa. */
  periodo: string;
  pagado: boolean;
  /** Cuándo se pagó, o cuándo se paga. */
  fecha: string;
  /** Fijo: se repite todos los meses. */
  fijo: boolean;
  medio: "EFECTIVO_ADMIN" | "TRANSFERENCIA";
  facturaA: boolean;
};

/**
 * Anotar un gasto. Si ya está pagado queda en Gastos (por crearGasto, con la caja y
 * todo); si no, queda pendiente con su fecha y avisa por mail. Si es fijo, además
 * queda como gasto de todos los meses (para que el mes que viene ya aparezca).
 */
export async function anotarGasto(p: AnotarGasto, archivos: FormData): Promise<Resultado> {
  const sesion = await sesionCuentas();
  if (!sesion) return { error: "No tenés permiso para Cuentas del mes." };
  const titulo = (p.titulo ?? "").trim();
  if (!titulo) return { error: "Poné qué es." };
  if (!/^[0-9a-f-]{36}$/i.test(p.idCategoria ?? "")) return { error: "Elegí la categoría." };
  if (!(Number(p.monto) > 0)) return { error: "Poné el monto." };
  if (!esPeriodo(p.periodo)) return { error: "Elegí a qué mes se imputa." };
  if (!esFecha(p.fecha)) return { error: "Poné la fecha." };
  if (p.pagado && p.fecha > hoyAr()) return { error: "Si ya está pagado, la fecha no puede ser después de hoy." };

  try {
    const supabase = getSupabaseServerClient();
    // La subcategoría: la elegida, o la que se escribió (si ya existe con ese nombre, esa).
    let idSub = p.idSubcategoria;
    if (!idSub) {
      const fd = new FormData();
      fd.set("nueva_subcategoria_gasto", (p.nuevaSub ?? titulo).trim());
      idSub = await resolveSubcategoria(supabase, fd, p.idCategoria);
    }
    if (!idSub) return { error: "Elegí qué cosa es." };
    const nombreSub = (await supabase.from("subcategorias_gasto").select("nombre").eq("id_subcategoria", idSub).maybeSingle()).data?.nombre as string | undefined;
    const descripcion = nombreSub && quitarTildes(nombreSub) === quitarTildes(titulo) ? null : titulo;

    if (p.fijo) {
      const { data: ya } = await supabase.from("gastos_recurrentes").select("id_recurrente").eq("activo", true).eq("id_subcategoria", idSub).maybeSingle();
      if (!ya) {
        const neto = p.facturaA ? Math.round((p.monto / 1.21) * 100) / 100 : p.monto;
        const { error } = await supabase.from("gastos_recurrentes").insert({
          id_categoria: p.idCategoria,
          id_subcategoria: idSub,
          descripcion: titulo,
          monto_estimado: neto,
          dia_mes: Math.min(Number(p.fecha.slice(8, 10)) || 1, 28),
          lleva_iva: p.facturaA,
          activo: true,
          // El de este mes se anota ahora mismo: que la lista de pagos no lo pida otra vez.
          ultimo_mes_cargado: p.pagado ? p.periodo : null,
        });
        if (error) return { error: friendlyDbError(error) };
      }
    }

    if (p.pagado) {
      const fd = new FormData();
      fd.set("total", String(p.monto));
      fd.set("id_categoria", p.idCategoria);
      fd.set("id_subcategoria", idSub);
      if (descripcion) fd.set("descripcion", descripcion);
      fd.set("medio_pago", p.medio === "EFECTIVO_ADMIN" ? "EFECTIVO_ADMIN" : "TRANSFERENCIA");
      fd.set("tipo_factura", p.facturaA ? "A_SOCIEDAD" : "SIN_FACTURA");
      fd.set("fecha", p.fecha);
      fd.set("periodo", p.periodo);
      const factura = archivos.get("factura") as File | null;
      if (factura && factura.size > 0) fd.set("factura", factura);
      const r = await cargarGastoRapido(fd);
      if (r.error) return r;
    } else {
      const r = await crearPagosAgenda({
        tipo: "PAGO",
        titulo,
        monto: p.monto,
        fecha: p.fecha,
        medio: p.medio === "EFECTIVO_ADMIN" ? "EFECTIVO" : "TRANSFERENCIA",
        idCategoria: p.idCategoria,
        idSubcategoria: idSub,
        periodo: p.periodo,
      });
      if (r.error) return r;
    }
    revalidatePath("/agenda");
    revalidatePath("/");
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}

export type AnotarIngreso = {
  titulo: string;
  monto: number;
  periodo: string;
  cobrado: boolean;
  fecha: string;
  efectivo: boolean;
};

/**
 * Anotar un ingreso. Cobrado: queda en Ingresos (categoría «Otros ingresos»). Si no,
 * queda como cobro con fecha y avisa por mail.
 */
export async function anotarIngreso(p: AnotarIngreso): Promise<Resultado> {
  const sesion = await sesionCuentas();
  if (!sesion) return { error: "No tenés permiso para Cuentas del mes." };
  const titulo = (p.titulo ?? "").trim();
  if (!titulo) return { error: "Poné qué es." };
  if (!(Number(p.monto) > 0)) return { error: "Poné el monto." };
  if (!esPeriodo(p.periodo)) return { error: "Elegí a qué mes se imputa." };
  if (!esFecha(p.fecha)) return { error: "Poné la fecha." };
  if (p.cobrado && p.fecha > hoyAr()) return { error: "Si ya lo cobraste, la fecha no puede ser después de hoy." };

  try {
    const supabase = getSupabaseServerClient();
    if (!p.cobrado) {
      const r = await crearPagosAgenda({ tipo: "COBRO", titulo, monto: p.monto, fecha: p.fecha, medio: p.efectivo ? "EFECTIVO" : "TRANSFERENCIA", periodo: p.periodo });
      if (r.error) return r;
    } else if (p.fecha.slice(0, 7) === p.periodo) {
      // Cobrado en el mismo mes: a Ingresos, como siempre (lo ve también el Estado de Resultados).
      const fd = new FormData();
      fd.set("nueva_categoria", "Otros ingresos");
      fd.set("monto", String(p.monto));
      fd.set("medio_pago", p.efectivo ? "EFECTIVO_ADMIN" : "TRANSFERENCIA");
      fd.set("descripcion", titulo);
      fd.set("fecha_override", `${p.fecha}T15:00:00.000Z`);
      const r = await crearIngreso(fd);
      if (r.error) return r;
    } else {
      // Cobrado en otro mes que al que se imputa: queda como cobro hecho de ese mes.
      const r = await crearPagosAgenda({ tipo: "COBRO", titulo, monto: p.monto, fecha: p.fecha, medio: p.efectivo ? "EFECTIVO" : "TRANSFERENCIA", periodo: p.periodo, hecho: true });
      if (r.error) return r;
      if (p.efectivo) {
        await supabase.from("movimientos_caja_admin").insert({
          tipo: "INGRESO_OTRO",
          monto: p.monto,
          id_gasto: null,
          descripcion: titulo,
          usuario: sesion.nombre ?? null,
          fecha: `${p.fecha}T15:00:00.000Z`,
        });
      }
    }
    revalidatePath("/agenda");
    revalidatePath("/");
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}
