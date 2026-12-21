import { notFound } from "next/navigation";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas, puedeVerPantalla } from "@/lib/roles";
import PantallaBloqueada from "@/components/PantallaBloqueada";
import BotonImprimirRecibo from "@/components/BotonImprimirRecibo";
import { EMISOR } from "@/lib/emisor";
import { CLAVE_PRIMER_PEDIDO } from "@/lib/primerPedidoProveedor";

// Un pedido recibido del proveedor (Alifrut), en papel para mandarlo por PDF
// (Gonzalo, 21/12): lo que llegó, cantidad, costo de cada uno y total. El costo es
// el que quedó guardado en la recepción (el de la lista ese día), no el de hoy.
export const dynamic = "force-dynamic";

const monto = (v: number) => v.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fechaLarga = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" }) : "—");

type Linea = { producto: string; cantidad: number; costo: number; subtotal: number };

export default async function PedidoRecibidoPage({ params }: { params: Promise<{ id: string }> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion || !puedeVerPantalla(sesion, "compras")) return <PantallaBloqueada />;
  const { id } = await params;
  const supabase = getSupabaseServerClient();

  const { data: orden } = await supabase.from("ordenes_compra_proveedor").select("id_orden, id_proveedor, fecha_alta, estado").eq("id_orden", id).maybeSingle();
  if (!orden) notFound();
  const [provRes, ordenesRes, recepRes, ivaRes, primerRes] = await Promise.all([
    supabase.from("proveedores").select("nombre, cuit").eq("id_proveedor", orden.id_proveedor).maybeSingle(),
    supabase.from("ordenes_compra_proveedor").select("id_orden, estado").eq("id_proveedor", orden.id_proveedor).order("fecha_alta", { ascending: true }),
    supabase.from("recepciones_proveedor").select("id_recepcion, fecha").eq("id_orden", id).order("fecha", { ascending: true }),
    supabase.from("configuracion").select("valor").eq("parametro", "IVA_GENERAL_PORCENTAJE").maybeSingle(),
    supabase.from("configuracion").select("valor").eq("parametro", CLAVE_PRIMER_PEDIDO).maybeSingle(),
  ]);
  // El mismo número que en el historial: el orden entre los pedidos no cancelados.
  const numero = (ordenesRes.data ?? []).filter((o) => o.estado !== "CANCELADA").findIndex((o) => o.id_orden === id) + 1;
  const recepciones = recepRes.data ?? [];
  const ivaPorcentaje = Number(ivaRes.data?.valor ?? 21) || 21;

  // Lo que llegó, sumado por producto (varias recepciones o lotes del mismo, una línea por costo).
  const lineas: Linea[] = [];
  if (recepciones.length) {
    const { data: det } = await supabase
      .from("detalle_recepcion_proveedor")
      .select("id_variante, cantidad_recibida, costo_unitario, variantes_producto(nombre, productos(nombre))")
      .in("id_recepcion", recepciones.map((r) => r.id_recepcion as string));
    const porClave = new Map<string, Linea>();
    for (const d of (det ?? []) as unknown as { id_variante: string; cantidad_recibida: number | null; costo_unitario: number | null; variantes_producto: { nombre?: string | null; productos?: { nombre?: string | null } | null } | null }[]) {
      const cant = Number(d.cantidad_recibida ?? 0);
      if (cant <= 0) continue;
      const costo = Number(d.costo_unitario ?? 0);
      const prod = d.variantes_producto?.productos?.nombre ?? "Producto";
      const vari = d.variantes_producto?.nombre ?? "";
      const nombre = vari && vari !== "Único" ? `${prod} — ${vari}` : prod;
      const clave = `${d.id_variante}|${costo}`;
      const l = porClave.get(clave) ?? { producto: nombre, cantidad: 0, costo, subtotal: 0 };
      l.cantidad += cant;
      l.subtotal += cant * costo;
      porClave.set(clave, l);
    }
    lineas.push(...[...porClave.values()].sort((a, b) => a.producto.localeCompare(b.producto)));
  }
  // Lo del primer pedido que no tiene producto cargado (como en el historial).
  try {
    const p = primerRes.data?.valor ? (JSON.parse(primerRes.data.valor as string) as { idOrden?: string; extras?: { nombre?: string; cantidad?: number; neto: number }[] }) : null;
    if (p?.idOrden === id) {
      for (const e of p.extras ?? []) {
        const neto = Number(e.neto || 0);
        if (neto <= 0) continue;
        const cant = Number(e.cantidad ?? 0) || 1;
        lineas.push({ producto: e.nombre || "Otros del remito", cantidad: cant, costo: neto / cant, subtotal: neto });
      }
    }
  } catch {
    // config mal escrita: sin extras
  }

  const unidades = lineas.reduce((a, l) => a + l.cantidad, 0);
  const neto = Math.round(lineas.reduce((a, l) => a + l.subtotal, 0) * 100) / 100;
  const iva = Math.round(neto * ivaPorcentaje) / 100;
  const total = neto + iva;
  const fechaRecibido = (recepciones[recepciones.length - 1]?.fecha as string | undefined) ?? null;
  const proveedor = provRes.data;

  return (
    <div className="ped-pagina">
      <style>{`
        .ped-pagina { background: #f5f6f8; padding: 20px 16px 60px; min-height: 100vh; }
        .ped-barra { max-width: 800px; margin: 0 auto 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
        .ped-hoja { max-width: 800px; margin: 0 auto; background: #fff; color: #16191f; border: 1px solid #ddd; padding: 32px 34px; font-family: Arial, Helvetica, sans-serif; font-size: 13px; line-height: 1.5; }
        .ped-top { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; padding-bottom: 16px; border-bottom: 2px solid #16191f; }
        .ped-logo { height: 40px; width: auto; display: block; }
        .ped-gris { font-size: 12px; color: #6b7488; margin-top: 6px; }
        .ped-doc { text-align: right; }
        .ped-tipo { font-size: 12.5px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
        .ped-nro { font-family: ui-monospace, Consolas, monospace; font-size: 18px; font-weight: 700; }
        .ped-partes { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin: 18px 0 14px; }
        .ped-et { font-size: 9.5px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: #6b7488; margin-bottom: 4px; }
        .ped-nom { font-weight: 700; font-size: 15px; }
        .ped-hoja table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
        .ped-hoja th { text-align: left; font-size: 9.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #6b7488; padding: 6px 8px; border-bottom: 1px solid #d8dde6; }
        .ped-hoja td { padding: 7px 8px; border-bottom: 1px solid #eef1f5; }
        .ped-hoja .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .ped-tot { margin-top: 18px; padding-top: 12px; border-top: 2px solid #16191f; }
        .ped-r { display: flex; justify-content: space-between; gap: 16px; padding: 2px 0; }
        .ped-r .lbl { color: #6b7488; }
        .ped-r.grande { font-size: 17px; font-weight: 700; margin-top: 7px; padding-top: 9px; border-top: 1px solid #d8dde6; }
        .ped-r.grande .lbl { color: #16191f; }
        .ped-pie { margin-top: 20px; padding-top: 12px; border-top: 1px solid #d8dde6; font-size: 10.5px; color: #6b7488; }
        @media print {
          .ped-pagina { background: #fff; padding: 0; }
          .ped-barra { display: none !important; }
          .ped-hoja { border: 0; margin: 0; max-width: none; padding: 16mm 14mm; }
        }
      `}</style>

      <div className="ped-barra">
        <BotonImprimirRecibo />
        <p style={{ fontSize: 13, color: "#555", margin: 0 }}>En la ventana de imprimir elegí «Guardar como PDF» y mandalo.</p>
      </div>

      <div className="ped-hoja">
        <div className="ped-top">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/wiigo-logo.png" alt="WiiGo" className="ped-logo" />
            <div className="ped-gris">
              {EMISOR.razonSocial} · CUIT {EMISOR.cuit}
            </div>
          </div>
          <div className="ped-doc">
            <div className="ped-tipo">Pedido recibido</div>
            <div className="ped-nro">#{numero}</div>
            <div className="ped-gris">Pedido el {fechaLarga(orden.fecha_alta as string)}</div>
          </div>
        </div>

        <div className="ped-partes">
          <div>
            <div className="ped-et">Proveedor</div>
            <div className="ped-nom">{proveedor?.nombre ?? "Proveedor"}</div>
            {proveedor?.cuit && <div className="ped-gris">CUIT {proveedor.cuit}</div>}
          </div>
          <div>
            <div className="ped-et">Recibido</div>
            <div className="ped-nom">{fechaRecibido ? fechaLarga(fechaRecibido) : "Todavía no se recibió"}</div>
            <div className="ped-gris">
              {unidades} {unidades === 1 ? "unidad" : "unidades"} · {lineas.length} {lineas.length === 1 ? "producto" : "productos"}
            </div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th className="num">Cant.</th>
              <th className="num">Costo c/u</th>
              <th className="num">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {lineas.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ color: "#6b7488" }}>
                  Este pedido todavía no se recibió: no hay nada que mostrar.
                </td>
              </tr>
            ) : (
              lineas.map((l, i) => (
                <tr key={i}>
                  <td>{l.producto}</td>
                  <td className="num">{l.cantidad}</td>
                  <td className="num">${monto(l.costo)}</td>
                  <td className="num">${monto(l.subtotal)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="ped-tot">
          <div className="ped-r">
            <span className="lbl">Neto</span>
            <span>${monto(neto)}</span>
          </div>
          <div className="ped-r">
            <span className="lbl">IVA {ivaPorcentaje} %</span>
            <span>${monto(iva)}</span>
          </div>
          <div className="ped-r grande">
            <span className="lbl">Total</span>
            <span>${monto(total)}</span>
          </div>
        </div>

        <div className="ped-pie">El costo de cada producto es el de la lista el día que se recibió. No es una factura.</div>
      </div>
    </div>
  );
}
