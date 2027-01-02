import type { SupabaseClient } from "@supabase/supabase-js";
import { fechaHoraArgentina } from "@/lib/horarios";
import { idsMalContados } from "@/lib/objetivosDatos";
import { DIAS_SIN_SALIR, pesos, type ClaveObj, type DatosMes, type Persona } from "@/lib/objetivosMes";
import { nombreLindo, productosParaOfrecer } from "@/lib/objetivosProductos";

// Lo que hay detrás de cada objetivo (Gonzalo, 31/12: «que les muestre los que han vendido…
// en todos una explicación, mostrando los números o las imágenes»). Se trae al tocarlo.
// Cada uno ve solo lo suyo; nunca un total de facturación ni lo que deja un producto.

export type FilaDetalle = { id: string; foto?: string | null; titulo: string; sub?: string; valor?: string; tono?: "ok" | "mal" };
export type SeccionDetalle = { titulo: string; nota?: string; tarjetas?: boolean; buscar?: boolean; filas: FilaDetalle[]; vacio?: string };
export type DetalleObjetivo = { resumen: string[]; secciones: SeccionDetalle[] };

type Linea = {
  cantidad: number;
  id_combo: string | null;
  id_marca: string | null;
  variantes_producto: { nombre: string | null; productos: { id_producto: string; nombre: string; imagen: string | null } | null } | null;
};
type Venta = { id_venta: string; fecha: string; total: number; detalle_ventas: Linea[] };

const dia = (iso: string) => {
  const f = fechaHoraArgentina(iso).fecha;
  return `${Number(f.slice(8))}/${Number(f.slice(5, 7))}`;
};
const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

async function susVentas(supabase: SupabaseClient, d: DatosMes, idUsuario: string): Promise<Venta[]> {
  const { desde, hasta } = limites(d.mes);
  const { data: turnos } = await supabase
    .from("turnos")
    .select("id_turno")
    .eq("id_usuario_apertura", idUsuario)
    .gte("fecha_apertura", new Date(new Date(desde).getTime() - 3 * 86400000).toISOString())
    .lt("fecha_apertura", hasta);
  const ids = (turnos ?? []).map((t) => t.id_turno as string);
  if (!ids.length) return [];
  const { data } = await supabase
    .from("ventas")
    .select("id_venta, fecha, total, detalle_ventas(cantidad, id_combo, id_marca, variantes_producto(nombre, productos(id_producto, nombre, imagen)))")
    .eq("estado", "PAGADA")
    .in("id_turno", ids)
    .gte("fecha", desde)
    .lt("fecha", hasta)
    .order("fecha", { ascending: false })
    .limit(1000);
  return (data ?? []) as unknown as Venta[];
}

function limites(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  const sigue = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
  return { desde: new Date(`${mes}-01T00:00:00-03:00`).toISOString(), hasta: new Date(`${sigue}-01T00:00:00-03:00`).toISOString() };
}

export async function detalleDeObjetivo(supabase: SupabaseClient, d: DatosMes, p: Persona, k: ClaveObj): Promise<DetalleObjetivo> {
  const { desde, hasta } = limites(d.mes);
  const id = p.idUsuario;

  if (k === "tk") {
    const v = await susVentas(supabase, d, id);
    const unidades = (x: Venta) => x.detalle_ventas.reduce((a, l) => a + Number(l.cantidad), 0);
    const solas = v.filter((x) => unidades(x) === 1).length;
    return {
      resumen: v.length
        ? [`Hiciste ${cuantos(v.length, "venta", "ventas")} y en promedio se llevaron ${pesos(p.ticket ?? 0)}.`, `En ${solas} de ${v.length} se llevaron un solo producto: ahí es donde más podés sumar.`]
        : ["Todavía no hay ventas en tu turno este mes."],
      secciones: [
        {
          titulo: "Tus últimas ventas",
          nota: `Una venta de más de ${pesos(d.metas.topeVenta)} cuenta como ${pesos(d.metas.topeVenta)}.`,
          filas: v.slice(0, 10).map((x) => ({
            id: x.id_venta,
            foto: x.detalle_ventas[0]?.variantes_producto?.productos?.imagen ?? null,
            titulo: x.detalle_ventas.map((l) => nombreLindo(l.variantes_producto?.productos?.nombre ?? "Producto")).slice(0, 3).join(", ") + (x.detalle_ventas.length > 3 ? ` y ${x.detalle_ventas.length - 3} más` : ""),
            sub: `${dia(x.fecha)} · ${cuantos(unidades(x), "producto", "productos")}`,
            valor: pesos(Number(x.total)),
            tono: Number(x.total) >= p.meta.ticket[1] ? "ok" : undefined,
          })),
          vacio: "Cuando vendas algo, aparece acá.",
        },
      ],
    };
  }

  if (k === "ma") {
    const [v, { data: marcas }] = await Promise.all([susVentas(supabase, d, id), supabase.from("marcas").select("id_marca, nombre")]);
    const nombre = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
    return {
      resumen: ["Cuenta cada venta en la que se llevaron algo de esa marca, no cuántos productos."],
      secciones: [...p.marcas]
        .sort((a, b) => Math.min(1, a.x / a.m) - Math.min(1, b.x / b.m))
        .map((m) => {
          const filas = v
            .map((x) => ({ x, suyos: x.detalle_ventas.filter((l) => nombre.get(l.id_marca ?? "") === m.nombre) }))
            .filter((y) => y.suyos.length)
            .map(({ x, suyos }) => ({
              id: `${m.nombre}${x.id_venta}`,
              foto: suyos[0].variantes_producto?.productos?.imagen ?? null,
              titulo: suyos.map((l) => nombreLindo(l.variantes_producto?.productos?.nombre ?? "Producto")).join(", "),
              sub: dia(x.fecha),
            }));
          return {
            titulo: `${m.nombre}: ${m.x} de ${m.m}${m.x >= m.m ? " ✓" : ""}`,
            nota: m.sinStock && m.x < m.m ? "Hoy no hay stock para vender: no cuenta." : filas.length > 6 ? `Las últimas 6 de ${filas.length}.` : undefined,
            tarjetas: true,
            filas: filas.slice(0, 6),
            vacio: "Todavía ninguna.",
          };
        }),
    };
  }

  if (k === "di") {
    const todos = await productosParaOfrecer(supabase);
    const porId = new Map(todos.map((x) => [x.id, x]));
    const limite = Date.now() - DIAS_SIN_SALIR * 86400000;
    const faltan = todos
      .filter((x) => /wiigo diet/i.test(x.marca) && x.stock > 0 && (x.venceEn == null || x.venceEn > 0) && (x.ultima == null || x.ultima < limite))
      .sort((a, b) => a.sub.localeCompare(b.sub, "es") || a.nombre.localeCompare(b.nombre, "es"));
    return {
      resumen: [
        p.noSale ? `Ya hiciste salir ${cuantos(p.noSale, "producto que no se había vendido", "productos que no se habían vendido")}.` : "Todavía no salió ninguno de tu turno.",
        `Quedan ${faltan.length} en la góndola que nadie compró. Cualquiera suma.`,
      ],
      secciones: [
        ...(p.noSaleProductos.length
          ? [{ titulo: "Los que hiciste salir", nota: p.noSaleProductos.length > 8 ? `Los últimos 8 de ${p.noSaleProductos.length}.` : undefined, tarjetas: true, filas: p.noSaleProductos.slice(0, 8).map((n) => ({ id: `ya${n.id}`, foto: porId.get(n.id)?.foto ?? null, titulo: nombreLindo(porId.get(n.id)?.nombre ?? "Producto"), sub: dia(n.fecha), tono: "ok" as const })) }]
          : []),
        { titulo: `Todos los que podés ofrecer (${faltan.length})`, tarjetas: true, buscar: true, filas: faltan.map((x) => ({ id: x.id, foto: x.foto, titulo: nombreLindo(x.nombre), sub: x.sub, valor: pesos(x.precio) })), vacio: "No queda ninguno: ya salieron todos." },
      ],
    };
  }

  if (k === "co") {
    const [v, { data: combos }] = await Promise.all([susVentas(supabase, d, id), supabase.from("combos").select("id_combo, nombre, marca, precio, precio_efectivo, imagen, estado, orden").order("orden")]);
    const porId = new Map((combos ?? []).map((c) => [c.id_combo as string, c]));
    const vendidos = v.flatMap((x) =>
      [...new Set(x.detalle_ventas.map((l) => l.id_combo).filter((c): c is string => !!c))].map((c) => {
        const combo = porId.get(c);
        return {
          id: x.id_venta + c,
          foto: (combo?.imagen as string | null) ?? x.detalle_ventas.find((l) => l.id_combo === c)?.variantes_producto?.productos?.imagen ?? null,
          titulo: (combo?.nombre as string) ?? "Combo",
          sub: `${dia(x.fecha)} · ${(combo?.marca as string) ?? ""}`,
          valor: combo ? pesos(Number(combo.precio)) : undefined,
          tono: "ok" as const,
        };
      })
    );
    const activos = (combos ?? []).filter((c) => c.estado === "ACTIVO");
    return {
      resumen: [vendidos.length ? `Vendiste ${cuantos(vendidos.length, "combo", "combos")}.` : "Todavía no vendiste ninguno.", "Cuenta cada combo que se vende en tu turno, por la caja o por el tótem."],
      secciones: [
        ...(vendidos.length ? [{ titulo: "Los que vendiste", tarjetas: true, filas: vendidos }] : []),
        {
          titulo: `Los que podés ofrecer (${activos.length})`,
          tarjetas: true,
          filas: activos.map((c) => ({ id: c.id_combo as string, foto: c.imagen as string | null, titulo: c.nombre as string, sub: c.precio_efectivo ? `${pesos(Number(c.precio_efectivo))} en efectivo` : ((c.marca as string) ?? ""), valor: pesos(Number(c.precio)) })),
          vacio: "Hoy no hay combos activos.",
        },
      ],
    };
  }

  if (k === "ws") {
    if (d.sinPremios) return { resumen: [`En ${d.nombreMes} todavía no se anotaba quién conseguía cada WhatsApp.`], secciones: [] };
    const { data } = await supabase.from("contactos_whatsapp").select("id_contacto, nombre, interes, acepto_en").eq("id_usuario", id).gte("acepto_en", desde).lt("acepto_en", hasta).order("acepto_en", { ascending: false });
    return {
      resumen: [(data ?? []).length ? `Conseguiste ${cuantos((data ?? []).length, "cliente", "clientes")} que quieren recibir ofertas.` : "Todavía no cargaste ninguno."],
      secciones: [{ titulo: "Los que conseguiste", filas: (data ?? []).map((c) => ({ id: c.id_contacto as string, titulo: c.nombre as string, sub: (c.interes as string | null) ?? "Sin anotar qué le interesa", valor: dia(c.acepto_en as string) })), vacio: "Cuando cargues uno, aparece acá." }],
    };
  }

  if (k === "st") {
    const { data } = await supabase
      .from("conteos_stock")
      .select("fecha, conteos_stock_items(id_item, primer_conteo, contado, contado_en, variantes_producto(nombre, productos(nombre, imagen)))")
      .eq("id_usuario", id)
      .gte("fecha", desde.slice(0, 10))
      .lt("fecha", hasta.slice(0, 10))
      .order("fecha", { ascending: false });
    type Item = { id_item: string; primer_conteo: number | null; contado: number | null; contado_en: string | null; variantes_producto: { nombre: string | null; productos: { nombre: string; imagen: string | null } | null } | null };
    const items = (data ?? []).flatMap((c) => c.conteos_stock_items as unknown as Item[]).filter((i) => i.contado_en);
    const malos = await idsMalContados(supabase, desde, hasta);
    items.sort((a, b) => b.contado_en!.localeCompare(a.contado_en!));
    const fallos = items.filter((i) => malos.has(i.id_item));
    // Se corrigió al contar de nuevo: no resta, pero le sirve saber dónde mirar mejor.
    const corregidos = items.filter((i) => i.primer_conteo != null && i.primer_conteo !== i.contado && !malos.has(i.id_item));
    const fila = (i: Item, valor: string) => ({
      id: i.id_item,
      foto: i.variantes_producto?.productos?.imagen ?? null,
      titulo: nombreLindo(i.variantes_producto?.productos?.nombre ?? "Producto") + (i.variantes_producto?.nombre && i.variantes_producto.nombre !== "Único" ? ` (${i.variantes_producto.nombre})` : ""),
      sub: dia(i.contado_en!),
      valor,
    });
    return {
      resumen: items.length ? [`Contaste ${items.length} productos y ${items.length - fallos.length} quedaron bien.`, corregidos.length ? `En ${corregidos.length} te corregiste al contar de nuevo: eso no resta.` : ""].filter(Boolean) : ["Todavía no contaste stock este mes."],
      secciones: [
        {
          titulo: "Los que quedaron mal contados",
          filas: fallos.slice(0, 12).map((i) => fila(i, `Pusiste ${i.contado}`)),
          vacio: "Ninguno. Perfecto.",
        },
        ...(corregidos.length
          ? [{
              titulo: "Los que corregiste (no restan)",
              nota: "Mirá si se repite alguno: suele quedar mercadería en el cajón o en el depósito.",
              filas: corregidos.slice(0, 12).map((i) => fila(i, `Primero ${i.primer_conteo}, después ${i.contado}`)),
              vacio: "",
            }]
          : []),
      ],
    };
  }

  const { data } = await supabase
    .from("turnos")
    .select("id_turno, fecha_cierre, diferencia_efectivo")
    .eq("id_usuario_apertura", id)
    .eq("estado", "CERRADO")
    .gte("fecha_cierre", desde)
    .lt("fecha_cierre", hasta)
    .order("fecha_cierre", { ascending: false });
  const cajas = (data ?? []).map((t) => ({ id: t.id_turno as string, f: t.fecha_cierre as string, dif: Number(t.diferencia_efectivo ?? 0) }));
  const mal = cajas.filter((c) => c.dif);
  return {
    resumen: cajas.length ? [`Cerraste ${cuantos(cajas.length, "caja", "cajas")} y ${cajas.length - mal.length} dieron justas.`] : ["Todavía no cerraste ninguna caja este mes."],
    secciones: [
      ...(mal.length ? [{ titulo: "Las que no dieron", filas: mal.map((c) => ({ id: c.id, titulo: c.dif < 0 ? `Faltaron ${pesos(-c.dif)}` : `Sobraron ${pesos(c.dif)}`, sub: dia(c.f), tono: "mal" as const })) }] : []),
      ...(cajas.length > mal.length ? [{ titulo: "Las justas", filas: [{ id: "justas", titulo: cajas.filter((c) => !c.dif).map((c) => dia(c.f)).join(", "), tono: "ok" as const }] }] : []),
    ],
  };
}
