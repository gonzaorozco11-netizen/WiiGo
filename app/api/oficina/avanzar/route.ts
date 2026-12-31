import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { avanzarTarea } from "@/lib/oficina";

// El paso que sigue de una carpeta de la oficina. Es una ruta y no una acción de servidor
// porque tarda unos segundos: las acciones van en fila y trabarían aprobar o cambiar de pantalla.
export const maxDuration = 120;

export async function POST(pedido: Request) {
  const s = await obtenerSesionConPantallas();
  if (s?.rol !== "admin") return NextResponse.json({ error: "La oficina es solo para el Dueño.", tarea: null }, { status: 403 });
  const { id } = (await pedido.json().catch(() => ({}))) as { id?: unknown };
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Falta la tarea.", tarea: null }, { status: 400 });
  return NextResponse.json(await avanzarTarea(getSupabaseServerClient(), id));
}
