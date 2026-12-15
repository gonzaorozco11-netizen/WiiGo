import { getSupabaseServerClient } from "@/lib/supabase";
import { enviarMail, plantilla } from "@/lib/mail";
import { baseUrlPublica } from "@/lib/urlPublica";
import { leerMailsResumen, PARAMETRO_MAILS_RESUMEN } from "@/lib/resumenTurno";
import { MARCA_ARMADO_EN_LOCAL, pedidosEsperando, proveedorDelPedido, sugerirPedidoProveedor } from "@/lib/pedidoProveedor";

/**
 * El pedido semanal a Alifrut lo arma el sistema solo (Gonzalo, 15/12: «que el mismo sistema me haga
 * los pedidos, yo los autorizo… que reponga 1 vez por semana»).
 *
 * Los lunes a la mañana arma la orden con todo lo que la cuenta tilda (sin stock, lo que no llega a la
 * semana, los más vendidos y el piso de 2) y le manda un mail a Gonzalo con el link. Ahí la revisa, cambia
 * lo que quiera, la carga en Alifrut y toca «Listo, ya lo pedí» (el mismo paso de siempre).
 * Lo que no se vendió en 60 días NO va (queda en la pantalla, sin tildar).
 * Si ya hay un pedido esperando que se cargue, no arma otro.
 */
export async function armarPedidoSemanal(): Promise<{ hecho: boolean; motivo: string; idOrden?: string; productos?: number }> {
  const supabase = getSupabaseServerClient();
  const proveedor = await proveedorDelPedido(supabase);
  if (!proveedor) return { hecho: false, motivo: "sin proveedor" };
  const { data: locales } = await supabase.from("locales").select("id_local").eq("estado", "ACTIVO").limit(1);
  const idLocal = locales?.[0]?.id_local as string | undefined;
  if (!idLocal) return { hecho: false, motivo: "sin local" };

  const esperando = (await pedidosEsperando(supabase)).filter((p) => p.idProveedor === proveedor.id);
  if (esperando.length > 0) return { hecho: false, motivo: "ya hay un pedido esperando" };

  const s = await sugerirPedidoProveedor(supabase, proveedor.id, idLocal);
  const lineas = [
    ...s.granel.filter((g) => g.pedirG > 0 && !g.sinVentas).map((g) => ({ idVariante: g.idVarianteGranel, cantidad: g.pedirG })),
    ...s.envasados.filter((e) => !e.sinVentas && e.pedir > 0).map((e) => ({ idVariante: e.idVariante, cantidad: e.pedir })),
  ].filter((l) => Number.isInteger(l.cantidad) && l.cantidad > 0);
  if (lineas.length === 0) return { hecho: false, motivo: "no hace falta pedir nada" };

  const { data: orden, error } = await supabase
    .from("ordenes_compra_proveedor")
    .insert({
      id_proveedor: proveedor.id,
      id_local: idLocal,
      estado: "PENDIENTE",
      total_unidades: lineas.reduce((a, l) => a + l.cantidad, 0),
      observaciones: `${MARCA_ARMADO_EN_LOCAL} por el sistema (pedido semanal)`,
      usuario: "el sistema",
    })
    .select("id_orden")
    .single();
  if (error || !orden) return { hecho: false, motivo: `no se pudo guardar: ${error?.message ?? "sin datos"}` };
  const idOrden = orden.id_orden as string;
  const { error: e2 } = await supabase
    .from("detalle_orden_compra")
    .insert(lineas.map((l) => ({ id_orden: idOrden, id_variante: l.idVariante, cantidad_solicitada: l.cantidad, cantidad_recibida: 0 })));
  if (e2) {
    await supabase.from("ordenes_compra_proveedor").delete().eq("id_orden", idOrden);
    return { hecho: false, motivo: `no se pudo guardar el detalle: ${e2.message}` };
  }

  // Cuántos por motivo, para el mail.
  const sinStock = s.envasados.filter((e) => !e.sinVentas && e.motivo === "SIN_STOCK").length + s.granel.filter((g) => !g.sinVentas && g.pedirG > 0 && g.bolsitas.some((b) => b.motivo === "SIN_STOCK")).length;
  const top = s.envasados.filter((e) => !e.sinVentas && e.motivo === "TOP").length + s.granel.filter((g) => !g.sinVentas && g.pedirG > 0 && g.bolsitas.some((b) => b.motivo === "TOP")).length;

  try {
    const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAMETRO_MAILS_RESUMEN).maybeSingle();
    const mails = leerMailsResumen(data?.valor as string | undefined);
    if (mails.length > 0) {
      const base = baseUrlPublica();
      const url = `${base}/compras/pedir/${idOrden}`;
      const asunto = `Pedido semanal a ${proveedor.nombre}: ${lineas.length} productos para autorizar`;
      await enviarMail({
        para: mails,
        asunto,
        html: plantilla({
          base,
          tono: "ambar",
          titulo: `El pedido de esta semana a ${proveedor.nombre} está listo`,
          bajada: "Lo armó el sistema con lo vendido: revisalo y autorizalo.",
          destacado: `${lineas.length} productos`,
          destacadoChico: true,
          cuerpo:
            `${sinStock ? `${sinStock} sin stock. ` : ""}${top ? `${top} de los más vendidos. ` : ""}` +
            "Abrilo, cambiá lo que quieras, cargalo en la web de Alifrut y tocá «Listo, ya lo pedí».",
          boton: { texto: "Revisar el pedido", url },
          pie: "Te llega porque tu mail está en Configuración → Ventas por mail. WiiGo, Mendoza",
        }),
        texto: `${asunto}. Revisalo acá: ${url}`,
      });
    }
  } catch {
    // El pedido igual queda esperando en Compras y en Mis Tareas.
  }
  return { hecho: true, motivo: "armado", idOrden, productos: lineas.length };
}
