import type { SupabaseClient } from "@supabase/supabase-js";
import { construirLineas, type LineaRendicion } from "@/app/(app)/liquidaciones/actions";
import { tasasRentabilidad } from "@/lib/tasasRentabilidad";
import { devueltoPorDetalle, devueltoParcialPorVenta, netearRenglon } from "@/lib/devueltoPorDetalle";
import { costoDelRenglon } from "@/lib/costoAlVender";
import { descuentosRealesPorVenta } from "@/lib/cobrosDigitales";
import { entraPorCuenta, etiquetaPago } from "@/lib/formasPago";
import { fechaHoraArgentina } from "@/lib/horarios";
import { DESGLOSE_VACIO, sumarDesgloses, type Desglose, type FilaVentaDia, type ProductoVenta, type VentasDelDia } from "@/lib/desgloseVenta";

// «Ventas de hoy» en el Inicio del dueño (Gonzalo, 18/11, maqueta aprobada):
// cada venta en una fila con todo lo que se le descuenta, y lo que le queda a WiiGo.
//
// Con las mismas cuentas que las otras pantallas, para que los números den igual:
//   - lo de marcas en consignación sale de construirLineas (Liquidaciones): lo
//     que se le rinde a la marca, el IVA de la comisión de WiiGo y los costos de
//     cobro que se le trasladan (con lo REAL de Mercado Pago cuando ya llegó);
//   - lo de marca propia, como Rentabilidad: IVA, IIBB, costo de la mercadería y
//     costo de cobro según las reglas de Configuración; si Mercado Pago ya
//     informó el descuento real, se usa ese.
// «Te queda» = lo vendido menos todo eso.
//
// 1/12: también por período (Resumen de ventas, «todo noviembre»), y cada
// producto con su propio desglose. Lo que la venta entera tuvo de menos
// (puntos, código de profesional) se reparte entre sus productos según lo que
// vale cada uno, así la suma de los productos da justo la venta.

export type { Desglose, ProductoVenta, FilaVentaDia, VentasDelDia } from "@/lib/desgloseVenta";

const r2 = (n: number) => Math.round(n * 100) / 100;
const DONDE: Record<string, string> = { SELF_CHECKOUT: "Tótem", POS: "Caja", ONLINE: "Tienda online" };
const CAMPOS = ["mercaderia", "paraMarcas", "iva", "iibb", "cobro", "creditos", "retenciones"] as const;

// Postgrest manda los `.in()` en la URL: con un mes de ventas se pasa del largo.
const TANDA = 150;
async function enTandas<T>(ids: string[], leer: (parte: string[]) => PromiseLike<{ data: T[] | null; error?: { message: string } | null }>): Promise<T[]> {
  const salida: T[] = [];
  for (let i = 0; i < ids.length; i += TANDA) {
    const { data, error } = await leer(ids.slice(i, i + TANDA));
    if (error) throw new Error(error.message);
    salida.push(...(data ?? []));
  }
  return salida;
}

export async function ventasDelDia(supabase: SupabaseClient, fecha = fechaHoraArgentina().fecha): Promise<VentasDelDia> {
  return ventasDelPeriodo(supabase, fecha, fecha);
}

/** Las ventas de `desde` a `hasta` (días de Argentina, «YYYY-MM-DD», los dos incluidos). */
export async function ventasDelPeriodo(supabase: SupabaseClient, fecha: string, hastaDia: string): Promise<VentasDelDia> {
  const desde = new Date(`${fecha}T00:00:00-03:00`);
  const hasta = new Date(new Date(`${hastaDia}T00:00:00-03:00`).getTime() + 86400000);
  type Venta = { id_venta: string; numero: number; fecha: string; canal: string | null; total: number | null; total_cobrado: number | null; medio_pago: string | null; id_pago: string | null };
  const lista: Venta[] = [];
  // De a 1000 (el tope de cada consulta).
  for (let desdeFila = 0; ; desdeFila += 1000) {
    const { data, error } = await supabase
      .from("ventas")
      .select("id_venta, numero, fecha, canal, total, total_cobrado, medio_pago, id_pago")
      .eq("estado", "PAGADA")
      .gte("fecha", desde.toISOString())
      .lt("fecha", hasta.toISOString())
      .order("fecha", { ascending: true })
      .range(desdeFila, desdeFila + 999);
    if (error) throw new Error(error.message);
    lista.push(...((data ?? []) as Venta[]));
    if ((data ?? []).length < 1000) break;
  }
  if (lista.length === 0) return { fecha, hasta: hastaDia, filas: [], total: { ...DESGLOSE_VACIO } };

  const idsVenta = lista.map((v) => v.id_venta);
  type Renglon = { id_detalle: string; id_venta: string; id_marca: string | null; id_variante: string | null; cantidad: number; subtotal: number; costo_unitario: number | null };
  const renglones = await enTandas<Renglon>(idsVenta, (parte) =>
    supabase.from("detalle_ventas").select("id_detalle, id_venta, id_marca, id_variante, cantidad, subtotal, costo_unitario").in("id_venta", parte)
  );
  const idsVariante = [...new Set(renglones.map((d) => d.id_variante as string).filter(Boolean))];
  const idsMarca = [...new Set(renglones.map((d) => d.id_marca as string).filter(Boolean))];
  const idsPago = [...new Set(lista.map((v) => v.id_pago).filter((x): x is string => Boolean(x)))];

  const [variantes, marcas, pagos, devueltos, devPorVenta, tasas] = await Promise.all([
    enTandas<Record<string, unknown>>(idsVariante, (parte) =>
      supabase.from("variantes_producto").select("id_variante, nombre, productos(nombre, costo_informado)").in("id_variante", parte)
    ),
    enTandas<Record<string, unknown>>(idsMarca, (parte) => supabase.from("marcas").select("id_marca, nombre, tipo_comercializacion").in("id_marca", parte)),
    enTandas<Record<string, unknown>>(idsPago, (parte) => supabase.from("pagos").select("id_pago, forma_pago_cliente").in("id_pago", parte)),
    devueltoPorDetalle(supabase, renglones.map((d) => d.id_detalle as string)),
    devueltoParcialPorVenta(supabase, idsVenta),
    tasasRentabilidad(supabase),
  ]);
  const varPorId = new Map((variantes ?? []).map((v) => [v.id_variante as string, v as { nombre: string; productos: { nombre: string; costo_informado: number | null } | null }]));
  const marcaPorId = new Map((marcas ?? []).map((m) => [m.id_marca as string, m as { nombre: string; tipo_comercializacion: string }]));
  const formaPorPago = new Map((pagos ?? []).map((p) => [p.id_pago as string, (p.forma_pago_cliente as string | null) ?? null]));
  const esPropia = (idMarca: string) => marcaPorId.get(idMarca)?.tipo_comercializacion === "PROPIA";

  // Consignación: el motor de Liquidaciones, marca por marca (solo las de hoy).
  const lineaConsig = new Map<string, LineaRendicion>();
  const ventasMin = lista.map((v) => ({ id_venta: v.id_venta as string, numero: v.numero as number, fecha: v.fecha as string, medio_pago: v.medio_pago as string | null, id_pago: v.id_pago as string | null }));
  // Todas las marcas a la par, y a la par lo real de Mercado Pago o Nave (28/11, rapidez:
  // antes iba marca por marca, cada una con sus consultas en fila).
  const [porMarca, reales] = await Promise.all([
    Promise.all(
      idsMarca
        .filter((m) => !esPropia(m))
        .map((idMarca) => {
          const deLaMarca = ventasMin.filter((v) => renglones.some((d) => d.id_venta === v.id_venta && d.id_marca === idMarca));
          // Si una marca no se puede calcular, sus renglones quedan sin descuentos (no rompe el Inicio).
          return construirLineas(supabase, idMarca, deLaMarca).then(
            (r) => r.lineas,
            () => []
          );
        })
    ),
    // Marca propia: lo real de Mercado Pago o Nave, si ya llegó.
    descuentosRealesPorVenta(
      supabase,
      lista.filter((v) => v.medio_pago === "MERCADO_PAGO" || v.medio_pago === "POSNET").map((v) => v.id_venta as string)
    ).catch(() => new Map()),
  ]);
  for (const lineas of porMarca) for (const l of lineas) lineaConsig.set(l.idDetalle, l);

  const filas: FilaVentaDia[] = lista.map((v) => {
    const id = v.id_venta as string;
    const efectivo = v.medio_pago === "EFECTIVO";
    const reglas = efectivo ? tasas.efectivo : tasas.mercadoPago;
    const forma = v.id_pago ? formaPorPago.get(v.id_pago as string) ?? null : null;
    const real = efectivo ? undefined : reales.get(id);
    // Cada producto con lo suyo (sin redondear todavía).
    const crudos: (Omit<ProductoVenta, keyof Desglose> & Omit<Desglose, "vendido" | "queda">)[] = [];
    let todoReal = !efectivo;
    for (const d of renglones.filter((x) => x.id_venta === id)) {
      const neto = netearRenglon(d.cantidad as number, d.subtotal as number, devueltos.get(d.id_detalle as string));
      if (neto.cantidad <= 0 && neto.subtotal <= 0) continue;
      const va = varPorId.get(d.id_variante as string);
      const marca = marcaPorId.get(d.id_marca as string);
      const propia = !d.id_marca || esPropia(d.id_marca as string);
      const p = {
        idVariante: (d.id_variante as string) ?? "",
        nombre: `${va?.productos?.nombre ?? "Producto"}${va?.nombre && va.nombre !== "Único" ? ` — ${va.nombre}` : ""}`,
        marca: marca?.nombre ?? "",
        propia,
        cantidad: neto.cantidad,
        subtotal: neto.subtotal,
        mercaderia: 0,
        paraMarcas: 0,
        iva: 0,
        iibb: 0,
        cobro: 0,
        creditos: 0,
        retenciones: 0,
      };
      crudos.push(p);
      if (!propia) {
        const l = lineaConsig.get(d.id_detalle as string);
        if (!l) continue;
        // Lo que se va de la venta: lo que se le rinde a la marca (con lo del programa de profesionales).
        p.paraMarcas = l.netoARendir + l.programaProfesionales;
        p.iva = l.ivaComision;
        p.cobro = l.feeMp;
        p.creditos = l.impCreditos + l.impDebitos;
        p.retenciones = l.sircreb;
        if (l.dato !== "REAL") todoReal = false;
        continue;
      }
      // Propia (como Rentabilidad).
      const bruto = neto.subtotal;
      const netoSinIva = reglas.iva ? bruto / (1 + tasas.ivaGeneral / 100) : bruto;
      p.iva = bruto - netoSinIva;
      p.iibb = reglas.iibb ? netoSinIva * (tasas.iibb / 100) : 0;
      p.mercaderia = costoDelRenglon(d.costo_unitario, va?.productos?.costo_informado) * neto.cantidad;
      if (real && real.pagoCliente > 0) {
        const parte = bruto / real.pagoCliente;
        p.cobro = real.comision * parte;
        // Nave no informa el impuesto a los créditos (lo cobra el banco): ese sigue estimado.
        p.creditos = real.impCreditos != null ? real.impCreditos * parte : reglas.impCreditos ? bruto * (tasas.impCreditos / 100) : 0;
        p.retenciones = real.retenciones * parte;
      } else {
        if (!efectivo) todoReal = false;
        const tasa = forma ? tasas.mpComisionPorFormaPago[forma] ?? 0 : 0;
        p.cobro = entraPorCuenta(v.medio_pago as string) && reglas.comision ? bruto * ((tasa * (1 + tasas.ivaGeneral / 100)) / 100) : 0;
        p.creditos = reglas.impCreditos ? bruto * (tasas.impCreditos / 100) : 0;
      }
    }
    const vendido = r2(Math.max(Number(v.total ?? 0) - (devPorVenta.get(id) ?? 0), 0));
    const f = Object.fromEntries(CAMPOS.map((k) => [k, r2(crudos.reduce((a, p) => a + p[k], 0))])) as Record<(typeof CAMPOS)[number], number>;
    const queda = r2(vendido - CAMPOS.reduce((a, k) => a + f[k], 0));

    // Lo que la venta tuvo de menos (o de más) contra sus renglones, repartido por lo que vale cada uno.
    const sumaRenglones = crudos.reduce((a, p) => a + p.subtotal, 0);
    let vendidoRepartido = 0;
    const productos: ProductoVenta[] = crudos.map((p, i) => {
      const ultimo = i === crudos.length - 1;
      const vend = ultimo ? r2(vendido - vendidoRepartido) : r2(sumaRenglones > 0 ? (vendido * p.subtotal) / sumaRenglones : 0);
      vendidoRepartido += vend;
      const redondo = Object.fromEntries(CAMPOS.map((k) => [k, r2(p[k])])) as Record<(typeof CAMPOS)[number], number>;
      return {
        ...p,
        subtotal: r2(p.subtotal),
        ...redondo,
        vendido: vend,
        queda: r2(vend - CAMPOS.reduce((a, k) => a + redondo[k], 0)),
      };
    });

    const cobrado = Number(v.total_cobrado ?? 0);
    const cuando = fechaHoraArgentina(v.fecha);
    return {
      id,
      numero: v.numero,
      dia: `${cuando.fecha.slice(8, 10)}/${cuando.fecha.slice(5, 7)}`,
      hora: cuando.hora.slice(0, 5),
      donde: DONDE[v.canal as string] ?? "Caja",
      pago: etiquetaPago(v.medio_pago as string, forma),
      medio: v.medio_pago ?? "",
      dato: efectivo ? "SIN_COSTO" : todoReal ? "REAL" : "ESTIMADO",
      vendido,
      ...f,
      queda,
      productos,
      pagoCon: efectivo && cobrado > vendido ? cobrado : null,
    };
  });

  return { fecha, hasta: hastaDia, filas, total: sumarDesgloses(filas) };
}
