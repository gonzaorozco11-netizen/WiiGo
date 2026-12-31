"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { fechaHoraArgentina } from "@/lib/horarios";
import { METAS, cumplidos, objetivosDe, pesos } from "@/lib/objetivosMes";
import { FALTA_SQL_OBJETIVOS, PARAM_OBJETIVOS_VISIBLE, datosDelMes, datosMesAnterior, mesDeObjetivos, visibleDesde } from "@/lib/objetivosDatos";
import { fraseDelDia } from "@/lib/objetivosFrases";
import { telefonoWhatsapp } from "@/lib/telefonoWhatsapp";

type R = Promise<{ error: string | null }>;

/** Quien tiene metas este mes, y solo si Gonzalo ya lo publicó. */
async function participante() {
  const sesion = await obtenerSesionConPantallas();
  const mes = mesDeObjetivos();
  if (!sesion || !mes) return null;
  const indice = METAS[mes.mes].personas.findIndex((p) => p.idUsuario === sesion.idUsuario);
  if (indice < 0) return null;
  const supabase = getSupabaseServerClient();
  const visible = await visibleDesde(supabase);
  return visible ? { sesion, supabase, mes: mes.mes, cerrado: mes.cerrado, indice, visible } : null;
}

export type Saludo = { nombre: string; frase: [string, string, string]; pie: string };

/** La frase de hoy: una sola vez por día y recién cuando fichó la entrada. */
export async function saludoDelDia(): Promise<Saludo | null> {
  try {
    const p = await participante();
    if (!p) return null;
    const { supabase, sesion } = p;
    const hoy = fechaHoraArgentina().fecha;
    const { data: u } = await supabase.from("usuarios").select("id_persona").eq("id_usuario", sesion.idUsuario).maybeSingle();
    if (!u?.id_persona) return null;
    const { data: f } = await supabase.from("fichajes").select("tipo").eq("id_persona", u.id_persona).gte("fecha_hora", `${hoy}T00:00:00-03:00`).order("fecha_hora", { ascending: false }).limit(1);
    if (f?.[0]?.tipo !== "ENTRADA") return null;
    // El único por día lo cuida la base: si ya la vio, el insert choca y no se muestra.
    const { error } = await supabase.from("objetivos_eventos").insert({ id_usuario: sesion.idUsuario, tipo: "FRASE", clave: hoy });
    if (error) return null;
    const nombre = sesion.nombre.split(" ")[0];
    const datos = await datosDelMes(supabase, p.visible).catch(() => null);
    const yo = datos?.personas.find((x) => x.idUsuario === sesion.idUsuario);
    let pie = "";
    if (datos && yo && !datos.cerrado) {
      const n = cumplidos(objetivosDe(yo, datos));
      const falta = yo.ticket == null ? null : yo.meta.ticket[1] - yo.ticket;
      pie = falta == null ? "Arranca el mes. A sumar desde la primera venta." : falta > 0 ? `Hoy estás a ${pesos(falta)} de tu meta de ticket.` : `Ya pasaste tu meta de ticket. Cumplís ${n} de 7.`;
    }
    return { nombre, frase: fraseDelDia(hoy, p.indice, nombre), pie };
  } catch {
    return null;
  }
}

export async function marcarFestejado(claves: string[]): R {
  const p = await participante();
  if (!p) return { error: null };
  const suyas = (Array.isArray(claves) ? claves : []).filter((c) => typeof c === "string" && /^\d{4}-\d{2}:[a-z:]{2,20}$/.test(c)).slice(0, 12);
  if (suyas.length) await p.supabase.from("objetivos_eventos").upsert(suyas.map((clave) => ({ id_usuario: p.sesion.idUsuario, tipo: "LOGRO", clave })), { onConflict: "id_usuario,tipo,clave", ignoreDuplicates: true });
  return { error: null };
}

/** Una felicitación por día al compañero. */
export async function felicitar(): R {
  const p = await participante();
  if (!p) return { error: mesDeObjetivos() ? "No se pudo mandar." : "Arranca el 1" };
  const otro = METAS[p.mes].personas.find((x) => x.idUsuario !== p.sesion.idUsuario);
  if (!otro) return { error: "No se pudo mandar." };
  const { error } = await p.supabase.from("objetivos_eventos").insert({ id_usuario: p.sesion.idUsuario, tipo: "FELICITO", clave: fechaHoraArgentina().fecha, para: otro.idUsuario });
  if (error && error.code !== "23505") return { error: "No se pudo mandar. Probá de nuevo." };
  revalidatePath("/mis-objetivos");
  return { error: null };
}

/** Un cliente que dijo que sí a que le escriban. Queda anotado quién lo consiguió. */
export async function cargarWhatsapp(d: { nombre: string; telefono: string; interes: string; acepta: boolean }): R {
  const p = await participante();
  if (!p) return { error: mesDeObjetivos() ? "No tenés habilitado esto." : "Se puede cargar cuando arranquen los objetivos, el 1." };
  if (d.acepta !== true) return { error: "Solo se carga si el cliente dijo que sí." };
  const nombre = String(d.nombre ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (nombre.length < 2) return { error: "Escribí el nombre del cliente." };
  const telefono = telefonoWhatsapp(String(d.telefono ?? ""));
  if (!telefono) return { error: "Revisá el número: va con código de área, por ejemplo 261 555 1234." };
  const { error } = await p.supabase
    .from("contactos_whatsapp")
    .insert({ nombre, telefono, interes: String(d.interes ?? "").trim().slice(0, 120) || null, id_usuario: p.sesion.idUsuario, usuario: p.sesion.nombre });
  if (error) return { error: error.code === "23505" ? "Ese número ya estaba cargado." : /contactos_whatsapp/.test(error.message) ? FALTA_SQL_OBJETIVOS : "No se pudo guardar. Probá de nuevo." };
  revalidatePath("/mis-objetivos");
  revalidatePath("/");
  return { error: null };
}

export type FilaAntes = { k: string; titulo: string; valor: string };
/** Cómo le fue el mes anterior (diciembre): para comparar, sin metas ni premios. Cada uno, lo suyo. */
export async function mesAnterior(idUsuario: string): Promise<{ mes: string; filas: FilaAntes[] } | null> {
  try {
    const sesion = await obtenerSesionConPantallas();
    if (!sesion) return null;
    const supabase = getSupabaseServerClient();
    if (sesion.rol !== "admin" && (sesion.idUsuario !== idUsuario || !(await visibleDesde(supabase)))) return null;
    const r = await datosMesAnterior(supabase);
    const p = r?.antes.personas.find((x) => x.idUsuario === idUsuario);
    if (!r || !p) return null;
    return {
      mes: r.antes.nombreMes,
      filas: [
        { k: "tk", titulo: "Mi ticket", valor: p.ticket == null ? "—" : pesos(p.ticket) },
        { k: "die", titulo: "WiiGo Dietética", valor: p.dietetica == null ? "—" : pesos(p.dietetica) },
        ...p.marcas.map((m) => ({ k: `m:${m.nombre}`, titulo: `Ventas con ${m.nombre}`, valor: String(m.x) })),
        { k: "di", titulo: "Lo que no sale", valor: String(p.noSale) },
        { k: "co", titulo: "Combos", valor: String(p.combos) },
        { k: "ws", titulo: "WhatsApp de clientes", valor: p.whatsapp ? String(p.whatsapp) : "No se medía" },
        { k: "st", titulo: "Stock bien contado", valor: p.stock == null ? "—" : `${p.stock} %` },
        { k: "ca", titulo: "Cajas justas", valor: `${p.cajas.cerradas - p.cajas.mal} de ${p.cajas.cerradas}` },
      ],
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Gonzalo

const duenio = async () => {
  const s = await obtenerSesionConPantallas();
  return s?.rol === "admin";
};

/** Hasta que Gonzalo no toca «Mostrárselo al equipo», los chicos no ven nada. */
export async function publicarObjetivos(mostrar: boolean): R {
  if (!(await duenio())) return { error: "Esto lo decide Gonzalo." };
  const supabase = getSupabaseServerClient();
  const prueba = await supabase.from("objetivos_eventos").select("id_evento").limit(1);
  if (prueba.error) return { error: FALTA_SQL_OBJETIVOS };
  const { error } = await supabase
    .from("configuracion")
    .upsert({ parametro: PARAM_OBJETIVOS_VISIBLE, valor: mostrar ? fechaHoraArgentina().fecha : "", descripcion: "Mis objetivos: desde qué día los ve el equipo. Vacío, solo Gonzalo." }, { onConflict: "parametro" });
  if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  revalidatePath("/mis-objetivos");
  revalidatePath("/");
  return { error: null };
}

/** El cliente pidió que no le escriban más. */
export async function darDeBajaWhatsapp(id: string): R {
  if (!(await duenio())) return { error: "Esto lo hace Gonzalo." };
  const { error } = await getSupabaseServerClient().from("contactos_whatsapp").update({ baja_en: new Date().toISOString() }).eq("id_contacto", String(id));
  if (error) return { error: "No se pudo guardar. Probá de nuevo." };
  revalidatePath("/mis-objetivos");
  return { error: null };
}
