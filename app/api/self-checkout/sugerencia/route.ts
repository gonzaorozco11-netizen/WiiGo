import { NextRequest } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { adentroEnLocal } from "@/lib/conteoStock";

export const dynamic = "force-dynamic";

// Sugerencias del tótem (lib/sugerenciasTotem.ts). URL fija y no Server
// Action, como cielo y estado-pedido: el tótem queda abierto días.
//   GET  ?local=…  → el nombre de quien está fichado («Florencia te lo alcanza»).
//                    Solo el primer nombre: es una pantalla pública.
//   POST           → anota la sugerencia que se mostró y si la aceptaron
//                    (sql/sugerencias-totem.sql; sin la tabla no pasa nada).

export async function GET(request: NextRequest) {
  const idLocal = request.nextUrl.searchParams.get("local");
  if (!idLocal || !/^[0-9a-f-]{36}$/i.test(idLocal)) return Response.json({ nombre: null }, { status: 400 });
  try {
    const adentro = await adentroEnLocal(getSupabaseServerClient(), idLocal);
    const nombre = adentro[0]?.nombre?.trim().split(/\s+/)[0] ?? null;
    return Response.json({ nombre }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ nombre: null }, { headers: { "Cache-Control": "no-store" } });
  }
}

const TIPOS = ["COMBO", "COMPLEMENTO", "JUNTOS", "IMPULSO"];

export async function POST(request: NextRequest) {
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const idLocal = typeof b.local === "string" && /^[0-9a-f-]{36}$/i.test(b.local) ? b.local : null;
  const idProducto = typeof b.producto === "string" && /^[0-9a-f-]{36}$/i.test(b.producto) ? b.producto : null;
  const tipo = typeof b.tipo === "string" && TIPOS.includes(b.tipo) ? b.tipo : null;
  if (!idLocal || !idProducto || !tipo) return Response.json({ ok: false }, { status: 400 });
  const { error } = await getSupabaseServerClient()
    .from("sugerencias_totem")
    .insert({ id_local: idLocal, tipo, id_producto: idProducto, aceptada: b.aceptada === true, total_carrito: Math.max(0, Math.round(Number(b.total) || 0)) });
  return Response.json({ ok: !error }, { headers: { "Cache-Control": "no-store" } });
}
