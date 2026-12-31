"use server";

import { telefonoWhatsapp } from "@/lib/telefonoWhatsapp";
import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import { friendlyDbError } from "@/lib/errors";

// Sumar un cliente a WiiGo Club en 20 segundos, desde la caja o desde el
// acceso directo del Inicio (Gonzalo, 2026-11-12: «que tengan un acceso
// directo para agregar a un cliente rápido, así ya acumula puntos»).
//
// Con el DNI ya suma puntos desde esa misma compra: no espera ninguna
// confirmación. El mail es opcional; cuando esté la confirmación por mail
// (parte 2 de la tienda online), le llega la bienvenida para confirmarlo y
// elegir si quiere novedades. Sin confirmar acumula igual, pero no recibe promociones.
//
// Lo puede usar quien vende (POS) o quien maneja Clientes.

export type ClienteClub = { dni: string; nombre: string; apellido: string | null; puntos: number };

const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** «lucía fernández» → «Lucía Fernández»: el operativo escribe rápido. */
function conMayuscula(s: string) {
  return s
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, letra: string) => sep + letra.toUpperCase());
}

/**
 * Buscar a alguien del Club por DNI (Gonzalo, 21/11): nombre, desde cuándo está y
 * cuántos puntos tiene. Sin mail ni teléfono: el operativo no los necesita para esto.
 */
export type FichaClub = { dni: string; nombre: string; apellido: string | null; puntos: number; desde: string | null; ultimaCompra: string | null; compras: number };

export async function consultarClienteClub(dniTexto: string): Promise<{ error: string | null; cliente: FichaClub | null }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "club-sumar") || puedeVerPantalla(sesion, "pos") || puedeVerPantalla(sesion, "clientes"))) {
    return { error: "No tenés permiso para ver clientes.", cliente: null };
  }
  const dni = (dniTexto ?? "").replace(/\D/g, "");
  if (!/^\d{7,9}$/.test(dni)) return { error: "El DNI tiene que tener 7 u 8 números (sin puntos).", cliente: null };
  const supabase = getSupabaseServerClient();
  const { data: c } = await supabase.from("clientes").select("id_cliente, dni, nombre, apellido, puntos, fecha_alta").eq("dni", dni).maybeSingle();
  if (!c) return { error: null, cliente: null };
  const { data: ventas, count } = await supabase
    .from("ventas")
    .select("fecha", { count: "exact" })
    .eq("id_cliente", c.id_cliente as string)
    .eq("estado", "PAGADA")
    .order("fecha", { ascending: false })
    .limit(1);
  return {
    error: null,
    cliente: {
      dni,
      nombre: c.nombre as string,
      apellido: (c.apellido as string | null) ?? null,
      puntos: Number(c.puntos ?? 0),
      desde: (c.fecha_alta as string | null) ?? null,
      ultimaCompra: (ventas?.[0]?.fecha as string | undefined) ?? null,
      compras: count ?? 0,
    },
  };
}

/** Para comparar nombres sin tildes ni mayúsculas: «González» → «gonzalez». */
const plano = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export type ResultadoClub = { dni: string; nombre: string; apellido: string | null; puntos: number };

/**
 * Buscar por nombre y apellido (Gonzalo, 28/11: «los chicos piden buscar por nombre
 * y apellido también»). Cada palabra tiene que estar en el nombre o el apellido:
 * «maria gonz» encuentra a María González. Sin importar tildes ni mayúsculas.
 * Hasta 15 resultados; con el DNI de uno se abre su ficha (consultarClienteClub).
 */
export async function buscarClientesPorNombre(texto: string): Promise<{ error: string | null; clientes: ResultadoClub[] }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "club-sumar") || puedeVerPantalla(sesion, "pos") || puedeVerPantalla(sesion, "clientes"))) {
    return { error: "No tenés permiso para ver clientes.", clientes: [] };
  }
  const palabras = plano(texto ?? "")
    .replace(/[^a-zñ\s'-]/g, " ")
    .split(/\s+/)
    .filter((p) => p.length >= 2);
  if (palabras.length === 0 || palabras.join("").length < 3) return { error: "Escribí al menos 3 letras del nombre o del apellido.", clientes: [] };
  // La base compara con tildes: la palabra más larga va con comodín en vocales y eñes
  // («gonzalez» → «g_nz_l_z», que encuentra «González»), y el filtro fino se hace acá.
  const clave = [...palabras].sort((a, b) => b.length - a.length)[0];
  const patron = `%${clave.replace(/[aeiouñn]/g, "_")}%`;
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("clientes")
    .select("dni, nombre, apellido, puntos")
    .or(`nombre.ilike.${patron},apellido.ilike.${patron}`)
    .neq("estado", "INACTIVO")
    .limit(300);
  if (error) return { error: friendlyDbError(error), clientes: [] };
  const clientes = (data ?? [])
    .filter((c) => {
      const completo = plano(`${c.nombre ?? ""} ${c.apellido ?? ""}`);
      return palabras.every((p) => completo.includes(p));
    })
    .sort((a, b) => `${a.nombre} ${a.apellido}`.localeCompare(`${b.nombre} ${b.apellido}`, "es"))
    .slice(0, 15)
    .map((c) => ({ dni: c.dni as string, nombre: c.nombre as string, apellido: (c.apellido as string | null) ?? null, puntos: Number(c.puntos ?? 0) }));
  return { error: null, clientes };
}

export async function sumarClienteAlClub(datos: {
  dni: string;
  nombre: string;
  apellido: string;
  email?: string;
  telefono?: string;
  /** Dijo que sí a que le escriban por WhatsApp (31/12): cuenta para «Mis objetivos» de quien lo cargó. */
  whatsapp?: boolean;
}): Promise<{ error: string | null; cliente?: ClienteClub; yaEstaba?: boolean }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !(puedeVerPantalla(sesion, "club-sumar") || puedeVerPantalla(sesion, "pos") || puedeVerPantalla(sesion, "clientes"))) {
    return { error: "No tenés permiso para sumar clientes." };
  }

  const dni = (datos.dni ?? "").replace(/\D/g, "");
  if (!/^\d{7,9}$/.test(dni)) return { error: "El DNI tiene que tener 7 u 8 números (sin puntos)." };
  const nombre = conMayuscula(datos.nombre ?? "");
  const apellido = conMayuscula(datos.apellido ?? "");
  if (!nombre) return { error: "Falta el nombre." };
  if (!apellido) return { error: "Falta el apellido." };
  const email = (datos.email ?? "").trim().toLowerCase() || null;
  if (email && !MAIL.test(email)) return { error: "Ese mail no parece correcto: revisalo o dejalo vacío." };
  const telefono = (datos.telefono ?? "").trim() || null;
  const celular = telefono ? telefonoWhatsapp(telefono) : null;
  if (telefono && !celular) return { error: "Revisá el celular: va con código de área, por ejemplo 261 555 1234. O dejalo vacío." };
  if (datos.whatsapp && !celular) return { error: "Para avisarle por WhatsApp falta el celular." };

  try {
    const supabase = getSupabaseServerClient();
    // Sin su sí, el celular queda en su ficha pero no se le escribe. Si falla, el alta al Club sale igual.
    const anotarWhatsapp = async () => {
      if (!datos.whatsapp || !celular) return;
      await supabase
        .from("contactos_whatsapp")
        .upsert({ telefono: celular, nombre: `${nombre} ${apellido}`, interes: "Club WiiGo", id_usuario: sesion.idUsuario, usuario: sesion.nombre }, { onConflict: "telefono", ignoreDuplicates: true });
      revalidatePath("/mis-objetivos");
    };
    // Si ya estaba (otro lo cargó, o se escribió el DNI con puntos en la caja), se usa ese.
    const buscar = () => supabase.from("clientes").select("dni, nombre, apellido, puntos").eq("dni", dni).maybeSingle();
    const { data: existente } = await buscar();
    if (existente) {
      await anotarWhatsapp();
      return { error: null, yaEstaba: true, cliente: { dni, nombre: existente.nombre as string, apellido: (existente.apellido as string | null) ?? null, puntos: Number(existente.puntos ?? 0) } };
    }

    const { error } = await supabase.from("clientes").insert({ nombre, apellido, dni, email, telefono, puntos: 0, estado: "ACTIVO" });
    if (error) {
      // Dos cajas sumándolo a la vez: si ya quedó cargado, es el mismo cliente.
      const { data: otraVez } = await buscar();
      if (otraVez) return { error: null, yaEstaba: true, cliente: { dni, nombre: otraVez.nombre as string, apellido: (otraVez.apellido as string | null) ?? null, puntos: Number(otraVez.puntos ?? 0) } };
      return { error: friendlyDbError(error) };
    }
    await anotarWhatsapp();
    revalidatePath("/clientes");
    return { error: null, cliente: { dni, nombre, apellido, puntos: 0 } };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo sumar el cliente." };
  }
}
