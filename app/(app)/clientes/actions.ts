"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";

function text(formData: FormData, name: string) {
  const s = String(formData.get(name) ?? "").trim();
  return s.length ? s : null;
}

function clienteFromForm(formData: FormData) {
  return {
    nombre: text(formData, "nombre"),
    apellido: text(formData, "apellido"),
    dni: text(formData, "dni"),
    email: text(formData, "email"),
    telefono: text(formData, "telefono"),
    fecha_nacimiento: text(formData, "fecha_nacimiento"),
    estado: text(formData, "estado") ?? "ACTIVO",
  };
}

// Next.js redacta en producción el mensaje de un throw new Error() en una
// Server Action (queda solo un digest genérico) — por eso estas funciones
// devuelven { error } como dato en vez de tirar throw.
export async function createCliente(formData: FormData): Promise<{ error: string | null }> {
  try {
    const data = clienteFromForm(formData);
    if (!data.nombre) return { error: "El nombre es obligatorio" };

    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("clientes").insert({ ...data, puntos: 0 });
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/clientes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo crear el cliente" };
  }
}

export async function updateCliente(id: string, formData: FormData): Promise<{ error: string | null }> {
  try {
    const data = clienteFromForm(formData);
    if (!data.nombre) return { error: "El nombre es obligatorio" };

    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("clientes").update(data).eq("id_cliente", id);
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/clientes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo actualizar el cliente" };
  }
}

export async function deleteCliente(id: string): Promise<{ error: string | null }> {
  try {
    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("clientes").delete().eq("id_cliente", id);
    if (error) return { error: friendlyDbError(error) };
    revalidatePath("/clientes");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo eliminar el cliente" };
  }
}

// ── Historial del cliente (Gonzalo, 16/12, maqueta «Mejores clientes») ──

export type CompraHistorial = {
  id: string;
  numero: number | null;
  fecha: string;
  canal: string;
  medio: string | null;
  quien: string | null;
  total: number;
  puntosCanje: number;
  descPuntos: number;
  puntosSuma: number;
  items: { idVariante: string | null; nombre: string; cantidad: number; precio: number; subtotal: number }[];
};

/** Todas las compras pagadas del cliente, con el detalle y el precio de ese momento. */
export async function historialCliente(idCliente: string): Promise<{ error?: string; compras?: CompraHistorial[] }> {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "clientes")) return { error: "No tenés habilitada la pantalla Clientes." };
  const supabase = getSupabaseServerClient();
  const { data: ventas, error } = await supabase
    .from("ventas")
    .select("id_venta, numero, fecha, canal, medio_pago, usuario, total, puntos_canjeados, descuento_puntos, puntos_generados")
    .eq("id_cliente", idCliente)
    .eq("estado", "PAGADA")
    .order("fecha", { ascending: false })
    .limit(500);
  if (error) return { error: "No se pudo cargar el historial. Probá de nuevo." };
  const ids = (ventas ?? []).map((v) => v.id_venta as string);
  const detalle: { id_venta: string; id_variante: string | null; cantidad: number; precio_unitario: number; subtotal: number }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from("detalle_ventas").select("id_venta, id_variante, cantidad, precio_unitario, subtotal").in("id_venta", ids.slice(i, i + 200));
    detalle.push(...((data ?? []) as typeof detalle));
  }
  const idsVar = [...new Set(detalle.map((d) => d.id_variante).filter(Boolean))] as string[];
  const nombres = new Map<string, string>();
  for (let i = 0; i < idsVar.length; i += 200) {
    const { data } = await supabase
      .from("variantes_producto")
      .select("id_variante, nombre, productos(nombre)")
      .in("id_variante", idsVar.slice(i, i + 200))
      .returns<{ id_variante: string; nombre: string | null; productos: { nombre: string } | null }[]>();
    for (const v of data ?? []) {
      const p = v.productos?.nombre ?? "";
      const n = v.nombre && !/^(unica|única|default|-)$/i.test(v.nombre.trim()) && !p.toLowerCase().includes(v.nombre.toLowerCase()) ? `${p} ${v.nombre}` : p || v.nombre || "Producto";
      nombres.set(v.id_variante, n);
    }
  }
  return {
    compras: (ventas ?? []).map((v) => ({
      id: v.id_venta as string,
      numero: (v.numero as number | null) ?? null,
      fecha: v.fecha as string,
      canal: v.canal as string,
      medio: (v.medio_pago as string | null) ?? null,
      // En el tótem queda «CLIENTE»: ahí no atendió nadie.
      quien: v.usuario && v.usuario !== "CLIENTE" ? (v.usuario as string) : null,
      total: Number(v.total) || 0,
      puntosCanje: Number(v.puntos_canjeados) || 0,
      descPuntos: Number(v.descuento_puntos) || 0,
      puntosSuma: Number(v.puntos_generados) || 0,
      items: detalle
        .filter((d) => d.id_venta === v.id_venta)
        .map((d) => ({
          idVariante: d.id_variante,
          nombre: (d.id_variante && nombres.get(d.id_variante)) || "Producto",
          cantidad: Number(d.cantidad) || 0,
          precio: Number(d.precio_unitario) || 0,
          subtotal: Number(d.subtotal) || 0,
        })),
    })),
  };
}
