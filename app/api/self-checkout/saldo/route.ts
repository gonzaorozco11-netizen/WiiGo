// Saldo a favor en el tótem (Gonzalo, 2026-11-28): el vuelto que le guardamos
// en la caja se puede usar acá, pero el DNI no es secreto, así que hace falta
// un código que le llega al mail (el mismo de la tienda, lib/tiendaCuenta.ts).
//
// POST { accion: "codigo", dni }          → manda el código; responde a qué mail (tapado).
// POST { accion: "verificar", dni, codigo } → si está bien, un permiso firmado
//                                             que el tótem manda al confirmar el pedido.
//
// URL fija y no Server Action: el tótem queda abierto días entre deploys
// (ver app/api/self-checkout/estado-pedido/route.ts).
import { getSupabaseServerClient } from "@/lib/supabase";
import { firmarCliente, limpiarDni, MAIL_VALIDO, mandarCodigo, ocultarMail, verificarCodigo } from "@/lib/tiendaCuenta";
import { saldoDe } from "@/lib/saldoFavor";

const responder = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return responder({ error: "Pedido inválido." }, 400);
  }
  const dni = limpiarDni(b.dni);
  if (!dni) return responder({ error: "Revisá el DNI." }, 400);
  const supabase = getSupabaseServerClient();
  const { data: c } = await supabase.from("clientes").select("id_cliente, nombre, email, estado").eq("dni", dni).maybeSingle();
  if (!c || c.estado === "INACTIVO") return responder({ error: "No encontramos ese DNI en el Club." }, 404);
  const email = String(c.email ?? "").trim().toLowerCase();
  if (!MAIL_VALIDO.test(email)) return responder({ error: "No tenés mail cargado: usá tu saldo en la caja con tu DNI." }, 400);

  if (b.accion === "codigo") {
    if ((await saldoDe(supabase, c.id_cliente as string)) <= 0) return responder({ error: "No tenés saldo a favor." }, 400);
    const err = await mandarCodigo(supabase, dni, email, (c.nombre as string | null) ?? null, null);
    if (err) return responder({ error: err }, 429);
    return responder({ ok: true, mail: ocultarMail(email) });
  }

  if (b.accion === "verificar") {
    const codigo = String(b.codigo ?? "").replace(/\D/g, "");
    if (codigo.length !== 6) return responder({ error: "El código tiene 6 números." }, 400);
    const v = await verificarCodigo(supabase, dni, codigo);
    if (v.error !== null) return responder({ error: v.error }, 400);
    // El permiso: el mismo sello que la cuenta de la tienda. confirmarPedido lo
    // revisa (que sea de este cliente) antes de descontar el saldo.
    const { token } = await firmarCliente(c.id_cliente as string);
    return responder({ ok: true, permiso: token, saldo: await saldoDe(supabase, c.id_cliente as string) });
  }

  return responder({ error: "Acción desconocida." }, 400);
}
