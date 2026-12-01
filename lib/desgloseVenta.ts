// Los tipos y la suma del desglose de una venta (lib/ventasDelDia.ts), aparte
// para poder usarlos en pantallas del navegador (Resumen de ventas) sin
// arrastrar las consultas a la base.

/** Lo que se le saca a lo vendido, y lo que queda. */
export type Desglose = {
  vendido: number;
  mercaderia: number;
  paraMarcas: number;
  iva: number;
  iibb: number;
  cobro: number;
  creditos: number;
  retenciones: number;
  queda: number;
};

export type ProductoVenta = Desglose & {
  idVariante: string;
  nombre: string;
  marca: string;
  /** Marca propia (WiiGo Dietética, Alifrut): la mercadería es de WiiGo. */
  propia: boolean;
  cantidad: number;
  /** El renglón a precio de lista, ya sin lo devuelto. */
  subtotal: number;
};

export type FilaVentaDia = Desglose & {
  id: string;
  numero: number;
  /** «30/11». */
  dia: string;
  hora: string;
  donde: string;
  pago: string;
  /** EFECTIVO / MERCADO_PAGO / POSNET, para filtrar. */
  medio: string;
  dato: "REAL" | "ESTIMADO" | "SIN_COSTO";
  productos: ProductoVenta[];
  /** Pagó con más plata (efectivo): para el «vuelto». */
  pagoCon: number | null;
};

export type VentasDelDia = { fecha: string; hasta: string; filas: FilaVentaDia[]; total: Desglose };

export const DESGLOSE_VACIO: Desglose = { vendido: 0, mercaderia: 0, paraMarcas: 0, iva: 0, iibb: 0, cobro: 0, creditos: 0, retenciones: 0, queda: 0 };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Suma desgloses (filas, productos), a 2 decimales. */
export function sumarDesgloses(lista: Desglose[]): Desglose {
  const t = { ...DESGLOSE_VACIO };
  for (const x of lista) for (const k of Object.keys(t) as (keyof Desglose)[]) t[k] += x[k];
  for (const k of Object.keys(t) as (keyof Desglose)[]) t[k] = r2(t[k]);
  return t;
}
