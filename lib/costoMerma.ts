import { getSupabaseServerClient } from "@/lib/supabase";
import { simularConsumoFifo } from "@/lib/fifoProveedor";
import type { DuenioMerma } from "@/lib/mermas";

/**
 * Qué va a costar una merma antes de registrarla.
 *
 * Se calcula con el mismo FIFO que la liquidación, así el número que se
 * muestra en el modal es el que después se le va a pagar de verdad y no una
 * estimación parecida. Devuelve null si el producto no es de un proveedor
 * por liquidación: ahí la merma no le cuesta nada a nadie.
 */
export type CostoMerma = {
  costo: number;
  /** De quién era la mercadería: decide quién absorbe la pérdida. */
  duenio: DuenioMerma;
  deQuien: string;
  estimado: boolean;
};

/**
 * Cuánto cuesta una merma. **Sin control de permisos a propósito.**
 *
 * La usa `registrarMerma` para congelar el costo, que tiene que guardarse
 * siempre —lo cargue quien lo cargue—. El control vive en `costoDeMerma` (app/(app)/stock/actions.ts), que
 * es la que se expone al navegador.
 */
export async function calcularCostoMerma(idVariante: string, cantidad: number): Promise<CostoMerma | null> {
  if (cantidad <= 0) return null;
  const supabase = getSupabaseServerClient();

  const { data: variante } = await supabase
    .from("variantes_producto")
    .select("id_producto")
    .eq("id_variante", idVariante)
    .maybeSingle();
  if (!variante) return null;

  const { data: producto } = await supabase
    .from("productos")
    .select("id_marca, id_proveedor_liquidacion, costo_informado")
    .eq("id_producto", variante.id_producto)
    .maybeSingle();
  if (!producto) return null;

  const idProveedor = producto.id_proveedor_liquidacion as string | null;
  const costoInformado = (producto.costo_informado as number | null) ?? 0;

  // ---------- Alifrut: se le paga por FIFO ----------
  if (idProveedor) {
    const { data: proveedor } = await supabase
      .from("proveedores")
      .select("nombre")
      .eq("id_proveedor", idProveedor)
      .maybeSingle();

    const r = await simularConsumoFifo(supabase, idProveedor, idVariante, cantidad, costoInformado || null);
    return {
      costo: Math.round(r.costoTotal),
      duenio: "LIQUIDACION",
      deQuien: (proveedor?.nombre as string | null) ?? "el proveedor",
      estimado: r.estimado,
    };
  }

  const { data: marca } = producto.id_marca
    ? await supabase
        .from("marcas")
        .select("nombre, tipo_comercializacion")
        .eq("id_marca", producto.id_marca as string)
        .maybeSingle()
    : { data: null };

  const esPropia = (marca?.tipo_comercializacion as string | undefined) === "PROPIA";

  // ---------- Coca Cola y marcas de consignación ----------
  // No hay FIFO que consumir: el costo que se muestra —y se guarda— es el
  // informado del producto. En marca propia sirve para saber cuánto perdiste;
  // en consignación es apenas de referencia, porque no lo pagás vos.
  return {
    costo: Math.round(costoInformado * cantidad),
    duenio: esPropia ? "PROPIA" : "CONSIGNACION",
    deQuien: (marca?.nombre as string | null) ?? "—",
    estimado: costoInformado <= 0,
  };
}
