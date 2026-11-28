// Historias de Instagram con la compra (Gonzalo, 2026-11-28).
//
// Al pagar, el comprobante del celular (app/comprobante/[idVenta]) trae una
// historia armada con lo que se llevó: 8 formatos con humor que van rotando
// (components/HistoriaCompraApp.tsx los dibuja). Si la sube y etiqueta a
// @wiigo.arg, a WiiGo le llega la mención; en la pantalla «Historias» se busca
// el número de compra que se lee en la foto y se toca «Se subió»: 200 puntos,
// una vez por mes por cliente, y un mail felicitándolo.
//
// Acá: qué productos salen (los de esa compra, hasta 3, con foto), las frases
// de la receta y aprobar la historia.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica } from "@/lib/urlPublica";
import { FORMATOS_HISTORIA, PUNTOS_POR_HISTORIA, type DatosHistoria } from "@/lib/historiasFormatos";

export { FORMATOS_HISTORIA, PUNTOS_POR_HISTORIA };

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "CREATINA 300gr LIMÓN (SOBRE) - STAR NUTRITION" → "Creatina 300gr limón". */
export function nombreCorto(nombre: string) {
  let s = nombre.split(" - ")[0].replace(/\([^)]*\)/g, " ");
  s = s.replace(/\bx\s?\d+[\d.,]*\s?(gr|g|kg|ml|l|cc|lbs?|u|un)?\b.*$/i, "");
  const palabras = s
    .trim()
    .split(/\s+/)
    .filter((p) => !/^\d/.test(p) && !/^(g|gr|grs|kg|ml|cc|l|lt|lbs?|un|u)$/i.test(p))
    .slice(0, 3);
  while (palabras.length > 1 && /^(de|del|con|sin|sabor|y|a|en|la|el|para)$/i.test(palabras[palabras.length - 1])) palabras.pop();
  const min = palabras.join(" ").toLowerCase();
  return min.charAt(0).toUpperCase() + min.slice(1);
}

// Una frase graciosa por tipo de producto, para «La receta» (Gonzalo: humor de
// lo cotidiano, nada de frases motivacionales). Gana la primera que coincide.
const FRASES: { re: RegExp; etiqueta: string; frase: string }[] = [
  { re: /creatina/, etiqueta: "Creatina", frase: "todos los días, aunque hoy no vayas al gimnasio." },
  { re: /pre ?entreno/, etiqueta: "Pre entreno", frase: "30 minutos antes. Avisale a los vecinos." },
  { re: /whey|proteina|protein/, etiqueta: "Proteína", frase: "un scoop después de entrenar. O de ver una serie." },
  { re: /membrillo/, etiqueta: "Membrillo", frase: "antes de entrenar o a las 3 de la mañana. No juzgamos." },
  { re: /barrita|barra /, etiqueta: "Barrita", frase: "una en la mochila para emergencias. Las emergencias son diarias." },
  { re: /granola/, etiqueta: "Granola", frase: "con yogur, no a puñados del frasco (bueno, también)." },
  { re: /avena/, etiqueta: "Avena", frase: "a la mañana. La paciencia se vende aparte." },
  { re: /leche|bebida (de )?(almendra|coco|avena)/, etiqueta: "Leche vegetal", frase: "con el café o directo de la caja si nadie mira." },
  { re: /yerba/, etiqueta: "Yerba", frase: "según necesidad. La necesidad es siempre." },
  { re: /pasta de mani|mantequilla de mani/, etiqueta: "Pasta de maní", frase: "una cucharada. Dos si fue un día largo." },
  { re: /mani|almendra|nuez|nueces|castana|frutos secos|mix/, etiqueta: "Frutos secos", frase: "un puñado. El tamaño del puñado queda a tu criterio." },
  { re: /galleti|cookie/, etiqueta: "Galletitas", frase: "de a una. Mentira, de a varias." },
  { re: /mermelada|dulce de/, etiqueta: "Dulce", frase: "sobre tostadas, sin culpa y sin cuchillo limpio." },
  { re: /cafe/, etiqueta: "Café", frase: "el necesario para ser persona." },
  { re: /\bte\b|infusion/, etiqueta: "Té", frase: "a la tarde, con charla incluida." },
  { re: /miel/, etiqueta: "Miel", frase: "una cucharadita. Las abejas trabajaron mucho." },
  { re: /harina/, etiqueta: "Harina", frase: "para esa receta que viste en Instagram." },
  { re: /colageno|magnesio|vitamina|omega/, etiqueta: "Suplemento", frase: "uno por día. Ponete una alarma, que te conocemos." },
];

export function fraseReceta(nombre: string, subcategoria: string | null) {
  const texto = sinTildes(`${nombre} ${subcategoria ?? ""}`);
  const f = FRASES.find((x) => x.re.test(texto));
  if (f) return `${f.etiqueta}: ${f.frase}`;
  return `${nombreCorto(nombre)}: dosis libre. La indica el antojo.`;
}

/** Lo que necesita la historia de una compra. null si no existe o no está pagada. */
export async function datosHistoria(supabase: SupabaseClient, idVenta: string): Promise<DatosHistoria | null> {
  if (!/^[0-9a-f-]{36}$/i.test(idVenta)) return null;
  const { data: venta } = await supabase.from("ventas").select("id_venta, numero, fecha, estado, id_cliente").eq("id_venta", idVenta).maybeSingle();
  if (!venta || venta.estado !== "PAGADA") return null;

  const [{ data: detalle }, { data: cliente }] = await Promise.all([
    supabase.from("detalle_ventas").select("cantidad, subtotal, id_combo, variantes_producto(id_producto)").eq("id_venta", idVenta),
    venta.id_cliente ? supabase.from("clientes").select("nombre").eq("id_cliente", venta.id_cliente as string).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  type Fila = { cantidad: number; subtotal: number; id_combo: string | null; variantes_producto: { id_producto: string } | null };
  const filas = (detalle ?? []) as unknown as Fila[];

  // Por producto: cuántos, cuánto suma y si vino en un combo.
  const porProducto = new Map<string, { cantidad: number; subtotal: number; combo: string | null }>();
  for (const f of filas) {
    const id = f.variantes_producto?.id_producto;
    if (!id) continue;
    const a = porProducto.get(id) ?? { cantidad: 0, subtotal: 0, combo: null };
    a.cantidad += Number(f.cantidad) || 0;
    a.subtotal += Number(f.subtotal) || 0;
    a.combo = a.combo ?? f.id_combo;
    porProducto.set(id, a);
  }
  const ids = [...porProducto.keys()];
  const idsCombo = [...new Set(filas.map((f) => f.id_combo).filter(Boolean))] as string[];
  const [{ data: productos }, { data: combos }] = await Promise.all([
    ids.length ? supabase.from("productos").select("id_producto, nombre, imagen, id_subcategoria").in("id_producto", ids) : Promise.resolve({ data: [] }),
    idsCombo.length ? supabase.from("combos").select("id_combo, nombre").in("id_combo", idsCombo) : Promise.resolve({ data: [] }),
  ]);
  const idsSub = [...new Set((productos ?? []).map((p) => p.id_subcategoria).filter(Boolean))] as string[];
  const { data: subs } = idsSub.length ? await supabase.from("subcategorias").select("id_subcategoria, nombre").in("id_subcategoria", idsSub) : { data: [] };
  const subPorId = new Map((subs ?? []).map((s) => [s.id_subcategoria as string, s.nombre as string]));

  // Primero lo del combo, después lo que más pesó en la compra; uno por producto, solo con foto.
  const ordenados = (productos ?? [])
    .map((p) => ({ p, d: porProducto.get(p.id_producto as string)! }))
    .sort((a, b) => Number(!!b.d.combo) - Number(!!a.d.combo) || b.d.subtotal - a.d.subtotal);
  const conFoto = ordenados.filter((x) => typeof x.p.imagen === "string" && /^https?:\/\//.test(x.p.imagen as string));

  const a = fechaHoraArgentina(venta.fecha as string);
  const [anio, mes, dia] = a.fecha.split("-");
  const nombre = ((cliente?.nombre as string | null) ?? "").trim().split(/\s+/)[0] || null;

  return {
    idVenta,
    numero: Number(venta.numero) || 0,
    fecha: `${dia}/${mes}/${anio}`,
    hora: new Date(venta.fecha as string).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }),
    nombre: nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : null,
    productos: conFoto.slice(0, 3).map(({ p }) => ({
      foto: p.imagen as string,
      corto: nombreCorto(p.nombre as string),
      frase: fraseReceta(p.nombre as string, subPorId.get(p.id_subcategoria as string) ?? null),
    })),
    lineas: ordenados.map(({ p, d }) => ({ cantidad: d.cantidad, corto: nombreCorto(p.nombre as string) })),
    combo: ((combos ?? [])[0]?.nombre as string | undefined) ?? null,
  };
}

/** Desde cuándo cuenta «este mes» (1.º del mes, 00:00 de Argentina). */
function inicioDelMes() {
  const [anio, mes] = fechaHoraArgentina().fecha.split("-");
  return new Date(`${anio}-${mes}-01T00:00:00-03:00`).toISOString();
}

export type CompraParaValidar = {
  idVenta: string;
  numero: number;
  fecha: string;
  total: number;
  cliente: { id: string; nombre: string; dni: string | null; email: string | null } | null;
  /** Ya se aprobó la historia de esta compra. */
  aprobada: { por: string | null; at: string } | null;
  /** El cliente ya cobró una historia este mes (otra compra). */
  yaCobroEsteMes: boolean;
  /** El último formato que compartió desde el celular, si lo hizo. */
  formato: string | null;
};

export async function buscarCompraParaHistoria(supabase: SupabaseClient, numero: number): Promise<CompraParaValidar | null> {
  const { data: venta } = await supabase
    .from("ventas")
    .select("id_venta, numero, fecha, total, estado, id_cliente")
    .eq("numero", numero)
    .eq("estado", "PAGADA")
    .order("fecha", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!venta) return null;
  const idVenta = venta.id_venta as string;
  const [{ data: cliente }, { data: aprobada }, { data: evento }] = await Promise.all([
    venta.id_cliente ? supabase.from("clientes").select("id_cliente, nombre, apellido, dni, email").eq("id_cliente", venta.id_cliente as string).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("historias_instagram").select("aprobado_por, aprobado_at").eq("id_venta", idVenta).maybeSingle(),
    supabase.from("historias_eventos").select("formato").eq("id_venta", idVenta).eq("accion", "COMPARTIR").order("creado", { ascending: false }).limit(1).maybeSingle(),
  ]);
  let yaCobroEsteMes = false;
  if (cliente && !aprobada) {
    const { count } = await supabase.from("historias_instagram").select("id_historia", { count: "exact", head: true }).eq("id_cliente", cliente.id_cliente as string).gte("aprobado_at", inicioDelMes());
    yaCobroEsteMes = (count ?? 0) > 0;
  }
  return {
    idVenta,
    numero: Number(venta.numero),
    fecha: venta.fecha as string,
    total: Number(venta.total) || 0,
    cliente: cliente
      ? { id: cliente.id_cliente as string, nombre: `${cliente.nombre ?? ""} ${cliente.apellido ?? ""}`.trim() || "Cliente", dni: (cliente.dni as string | null) ?? null, email: (cliente.email as string | null) ?? null }
      : null,
    aprobada: aprobada ? { por: (aprobada.aprobado_por as string | null) ?? null, at: aprobada.aprobado_at as string } : null,
    yaCobroEsteMes,
    formato: (evento?.formato as string | undefined) ?? null,
  };
}

/**
 * «Se subió»: guarda la historia, suma los puntos (si no cobró otra este mes) y
 * le manda el mail. Si la compra fue sin DNI, `dni` dice de quién es.
 */
export async function aprobarHistoria(
  supabase: SupabaseClient,
  idVenta: string,
  quien: string | null,
  dni?: string | null
): Promise<{ error?: string; puntos?: number; mail?: boolean; nombre?: string }> {
  const { data: venta } = await supabase.from("ventas").select("id_venta, numero, estado, id_cliente").eq("id_venta", idVenta).maybeSingle();
  if (!venta || venta.estado !== "PAGADA") return { error: "No se encontró esa compra." };

  let idCliente = (venta.id_cliente as string | null) ?? null;
  if (!idCliente) {
    const d = String(dni ?? "").replace(/\D/g, "");
    if (d.length < 7 || d.length > 8) return { error: "Esa compra se hizo sin DNI: escribí el DNI del cliente para darle los puntos." };
    const { data: c } = await supabase.from("clientes").select("id_cliente").eq("dni", d).maybeSingle();
    if (!c) return { error: "Ese DNI no es del WiiGo Club. Que se sume en la tienda o en la caja y volvé a probar." };
    idCliente = c.id_cliente as string;
  }

  const { count } = await supabase.from("historias_instagram").select("id_historia", { count: "exact", head: true }).eq("id_cliente", idCliente).gte("aprobado_at", inicioDelMes());
  const puntos = (count ?? 0) > 0 ? 0 : PUNTOS_POR_HISTORIA;

  const { data: evento } = await supabase.from("historias_eventos").select("formato").eq("id_venta", idVenta).eq("accion", "COMPARTIR").order("creado", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("historias_instagram").insert({ id_venta: idVenta, id_cliente: idCliente, puntos, aprobado_por: quien, formato: (evento?.formato as string | undefined) ?? null });
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return { error: "Esa historia ya estaba aprobada." };
    if (/historias_instagram/.test(error.message)) return { error: "Falta correr sql/historias-instagram.sql en Supabase." };
    return { error: "No se pudo guardar. Probá de nuevo." };
  }

  const { data: c } = await supabase.from("clientes").select("nombre, email, puntos").eq("id_cliente", idCliente).maybeSingle();
  const nombre = ((c?.nombre as string | null) ?? "").trim().split(/\s+/)[0] || "";
  if (puntos > 0) {
    const saldo = Number(c?.puntos ?? 0);
    await supabase.from("clientes").update({ puntos: saldo + puntos }).eq("id_cliente", idCliente);
    await supabase
      .from("movimientos_puntos")
      .insert({ id_cliente: idCliente, id_venta: idVenta, tipo: "HISTORIA", puntos, saldo_anterior: saldo, saldo_nuevo: saldo + puntos, motivo: "Subió una historia etiquetando a @wiigo.arg" })
      .then(
        () => undefined,
        () => undefined
      );
  }

  // El mail, solo si sumó: «¡te sumamos 200 puntos!» (Gonzalo: «le llega un mail felicitándolo»).
  let mail = false;
  const email = ((c?.email as string | null) ?? "").trim();
  if (puntos > 0 && /^\S+@\S+\.\S+$/.test(email)) {
    const base = baseUrlPublica("https://app.wiigo.com.ar");
    const saldoNuevo = Number(c?.puntos ?? 0) + puntos;
    const r = await enviarMail({
      para: [email],
      asunto: `¡Te sumamos ${puntos} puntos por tu historia! 📸`,
      html: plantilla({
        titulo: nombre ? `¡Gracias por la historia, ${nombre}!` : "¡Gracias por la historia!",
        emoji: "📸",
        bajada: "La vimos en Instagram y nos encantó.",
        destacado: `+${puntos} puntos`,
        detalle: [`Ahora tenés <strong>${saldoNuevo.toLocaleString("es-AR")} puntos</strong> en WiiGo Club.`, "Cada punto vale $1 en productos WiiGo Dietética."],
        nota: "Podés sumar otros 200 el mes que viene con otra historia.",
        pie: "WiiGo · Estaciones de Bienestar · Arístides Villanueva 256, Mendoza · @wiigo.arg",
        base,
      }),
      texto: `${nombre ? `¡Gracias por la historia, ${nombre}!` : "¡Gracias por la historia!"} Te sumamos ${puntos} puntos en WiiGo Club. Ahora tenés ${saldoNuevo} puntos. @wiigo.arg`,
    });
    mail = r.ok;
  }
  return { puntos, mail, nombre };
}

/** Las últimas aprobadas, para la lista de la pantalla. */
export async function historiasRecientes(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("historias_instagram")
    .select("id_historia, puntos, aprobado_por, aprobado_at, formato, ventas(numero), clientes(nombre, apellido)")
    .order("aprobado_at", { ascending: false })
    .limit(30);
  if (error) return { filas: [], sinTabla: true };
  type F = { id_historia: string; puntos: number; aprobado_por: string | null; aprobado_at: string; formato: string | null; ventas: { numero: number } | null; clientes: { nombre: string | null; apellido: string | null } | null };
  return {
    sinTabla: false,
    filas: ((data ?? []) as unknown as F[]).map((f) => ({
      id: f.id_historia,
      numero: f.ventas?.numero ?? 0,
      cliente: `${f.clientes?.nombre ?? ""} ${f.clientes?.apellido ?? ""}`.trim() || "Cliente",
      puntos: f.puntos,
      por: f.aprobado_por,
      at: f.aprobado_at,
      formato: FORMATOS_HISTORIA.find((x) => x.clave === f.formato)?.nombre ?? null,
    })),
  };
}
