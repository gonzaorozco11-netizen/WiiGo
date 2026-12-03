"use client";

import type { Liquidacion } from "@/lib/supabase";
import type { LineaRendicion } from "@/app/(app)/liquidaciones/actions";
import { ETIQUETA_RETENCION, ETIQUETA_RETENCION_CORTA } from "@/lib/margenMarca";
import { etiquetaPago } from "@/lib/formasPago";

// El comprobante de la liquidación, el papel que se le manda a la marca
// (rediseño Gonzalo, 3/12: «que se vea todo bien, ajustado y claro, con el
// detalle de cada ítem»). Arriba el resumen; abajo las ventas separadas en
// efectivo y QR/posnet —lo mismo que se le entrega y se le transfiere—, cada
// producto con todo lo que se le resta. CSS propio (no Tailwind) para que la
// hoja salga igual en pantalla y en PDF, A4 vertical.

type MarcaInfo = { nombre: string; cuit: string | null; contacto: string | null; email: string | null; telefono: string | null };
type Resumen = {
  ventaBruta: number;
  comisionWiigo: number;
  ivaComision: number;
  impCreditos: number;
  feeMp: number;
  sircreb: number;
  impDebitos: number;
  programaProfesionales: number;
  netoARendir: number;
  netoEfectivo: number;
  netoTransferencia: number;
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const plata = (v: number) => `$${v.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const resta = (v: number) => (v > 0.004 ? `−${plata(v)}` : "—");

function fechaLarga(fechaISO: string) {
  const fecha = fechaISO.includes("T") ? new Date(fechaISO) : new Date(`${fechaISO}T12:00:00`);
  return fecha.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
}
function fechaCorta(fechaISO: string) {
  const fecha = fechaISO.includes("T") ? new Date(fechaISO) : new Date(`${fechaISO}T12:00:00`);
  return fecha.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
}

const sumar = (ls: LineaRendicion[], k: keyof LineaRendicion) => ls.reduce((a, l) => a + (Number(l[k]) || 0), 0);

export default function ComprobanteLiquidacion({
  liquidacion,
  marca,
  lineas,
  resumen,
  previa = false,
}: {
  liquidacion: Liquidacion;
  marca: MarcaInfo;
  lineas: LineaRendicion[];
  resumen: Resumen;
  /**
   * Para mandarle a la marca antes de pagarle (Gonzalo, 3/12): la misma cuenta,
   * con el mes, «para revisar» y sin firmas. Se arma con la liquidación sin cerrar.
   */
  previa?: boolean;
}) {
  const hasta = liquidacion.fecha_hasta ?? liquidacion.fecha_generacion;
  const mes = `${MESES[Number(hasta.slice(5, 7)) - 1] ?? ""} ${hasta.slice(0, 4)}`;
  // Ya cerrada con «Lo pagué» (1/12): lo que de verdad se le pagó.
  const efectivo = !previa && liquidacion.pagado_efectivo != null ? liquidacion.pagado_efectivo : resumen.netoEfectivo;
  const transferencia = !previa && liquidacion.pagado_transferencia != null ? liquidacion.pagado_transferencia : resumen.netoTransferencia;
  const pctComision = resumen.ventaBruta > 0 ? Math.round((resumen.comisionWiigo / resumen.ventaBruta) * 1000) / 10 : 0;

  // Las columnas que este mes dan cero no se muestran: así entra en la hoja.
  const conRetenciones = resumen.sircreb > 0.004;
  const conImpDebitos = resumen.impDebitos > 0.004;
  const conProfesionales = resumen.programaProfesionales > 0.004;
  const conCreditos = resumen.impCreditos > 0.004;
  const conCobro = resumen.feeMp > 0.004;

  const ordenadas = [...lineas].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.numeroVenta - b.numeroVenta));
  const grupos = [
    // Antes de pagar, «a entregar / a transferir»; ya pagada, lo que se hizo (Gonzalo, 3/12).
    { titulo: "Ventas en efectivo", pie: previa ? "A entregar en efectivo" : "Entregado en efectivo", ls: ordenadas.filter((l) => l.medioPago === "EFECTIVO") },
    { titulo: "Ventas por QR y posnet", pie: previa ? "A transferir" : "Transferido", ls: ordenadas.filter((l) => l.medioPago !== "EFECTIVO") },
  ].filter((g) => g.ls.length > 0);

  const pasos: { texto: string; valor: number; signo: "+" | "-" }[] = [
    { texto: "Vendido", valor: resumen.ventaBruta, signo: "+" },
    { texto: `Comisión WiiGo (${pctComision.toLocaleString("es-AR")} %)`, valor: resumen.comisionWiigo, signo: "-" },
    { texto: "IVA de la comisión (solo ventas por QR y posnet)", valor: resumen.ivaComision, signo: "-" },
    { texto: "Costo de cobro de Mercado Pago y posnet (con IVA)", valor: resumen.feeMp, signo: "-" },
    { texto: "Impuesto a los créditos (banco)", valor: resumen.impCreditos, signo: "-" },
    { texto: ETIQUETA_RETENCION, valor: resumen.sircreb, signo: "-" },
    { texto: "Impuesto a los débitos (banco)", valor: resumen.impDebitos, signo: "-" },
    { texto: "Programa de profesionales", valor: resumen.programaProfesionales, signo: "-" },
  ];

  const columnasPlata = 3 + (conCobro ? 1 : 0) + (conCreditos ? 1 : 0) + (conRetenciones ? 1 : 0) + (conImpDebitos ? 1 : 0) + (conProfesionales ? 1 : 0);

  return (
    <div className="liq-pantalla">
      <style>{`
        .liq-pantalla { max-width: 820px; margin: 0 auto; }
        .liq-acciones { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px; }
        .liq-boton { background: #2d2d2d; color: #fff; border: 0; border-radius: 10px; padding: 10px 16px; font: 600 14px/1.2 system-ui, sans-serif; cursor: pointer; }
        .liq-hoja { background: #fff; color: #1d1d1b; border: 1px solid #e5e5e5; border-radius: 12px; padding: 28px 30px; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
        .liq-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 14px; border-bottom: 2px solid #1d1d1b; }
        .liq-cab img { height: 26px; width: auto; display: block; }
        .liq-cab .sub { margin-top: 4px; font-size: 11px; color: #6b6b66; letter-spacing: .04em; text-transform: uppercase; }
        .liq-titulo { text-align: right; }
        .liq-titulo h1 { margin: 0; font-size: 19px; font-weight: 800; }
        .liq-titulo p { margin: 2px 0 0; color: #6b6b66; font-size: 11.5px; }
        .liq-sello { display: inline-block; margin-top: 6px; padding: 3px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 700; letter-spacing: .03em; }
        .liq-sello.previa { background: #fff4d6; color: #7a5200; }
        .liq-sello.pagada { background: #e3f3e8; color: #1c6b3a; }
        .liq-marca { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 14px 0 16px; }
        .liq-marca b { font-size: 15px; }
        .liq-marca span { color: #6b6b66; }
        .liq-resumen { display: grid; grid-template-columns: 1.25fr 1fr; gap: 14px; margin-bottom: 18px; }
        .liq-cuenta { border: 1px solid #e2e2dc; border-radius: 10px; padding: 10px 14px; }
        .liq-cuenta h2, .liq-tabla h2 { margin: 0 0 6px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #6b6b66; }
        .liq-fila { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; font-variant-numeric: tabular-nums; }
        .liq-fila span:last-child { white-space: nowrap; }
        .liq-fila.menos span:last-child { color: #a1281e; }
        .liq-fila.total { margin-top: 4px; padding-top: 6px; border-top: 1px solid #1d1d1b; font-weight: 800; font-size: 13px; }
        .liq-pago { background: #f3f4ef; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; justify-content: center; gap: 8px; }
        .liq-pago .grande { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .liq-pago .chico { font-size: 11px; color: #6b6b66; }
        .liq-pago .linea { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; font-weight: 700; font-size: 13px; }
        .liq-tabla { margin-bottom: 16px; }
        .liq-tabla table { width: 100%; border-collapse: collapse; font-size: 10.5px; font-variant-numeric: tabular-nums; }
        .liq-tabla th { text-align: right; font-weight: 700; color: #6b6b66; font-size: 9.5px; padding: 5px 4px; border-bottom: 1px solid #1d1d1b; white-space: nowrap; }
        .liq-tabla th.izq, .liq-tabla td.izq { text-align: left; }
        .liq-tabla td { text-align: right; padding: 4px 4px; border-bottom: 1px solid #ecece8; white-space: nowrap; vertical-align: top; }
        .liq-tabla td.prod { white-space: normal; }
        .liq-tabla td.prod small { display: block; color: #8a8a84; font-size: 9.5px; }
        .liq-tabla td.menos { color: #a1281e; }
        .liq-tabla td.neto { font-weight: 700; }
        .liq-tabla tr:nth-child(even) td { background: #fafaf7; }
        .liq-tabla tfoot td { font-weight: 800; border-top: 1px solid #1d1d1b; border-bottom: 0; background: #f3f4ef !important; padding: 6px 4px; }
        .liq-nota { margin: 6px 0 0; color: #6b6b66; font-size: 10.5px; }
        .liq-firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 46px; text-align: center; font-size: 11px; }
        .liq-firmas div { border-top: 1px solid #8a8a84; padding-top: 6px; }
        .liq-pie { margin-top: 18px; padding-top: 10px; border-top: 1px solid #e2e2dc; color: #8a8a84; font-size: 10px; display: flex; justify-content: space-between; gap: 10px; }
        @page { size: A4 portrait; margin: 12mm; }
        @media print {
          body * { visibility: hidden !important; }
          .liq-hoja, .liq-hoja * { visibility: visible !important; }
          .liq-hoja { position: absolute; left: 0; top: 0; width: 100%; border: 0; border-radius: 0; padding: 0; }
          .liq-acciones { display: none !important; }
          .liq-tabla tr { break-inside: avoid; }
          .liq-tabla thead { display: table-header-group; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
        @media (max-width: 640px) { .liq-resumen { grid-template-columns: 1fr; } .liq-hoja { padding: 18px 14px; } }
      `}</style>

      <div className="liq-acciones">
        <button type="button" className="liq-boton" onClick={() => window.print()}>
          🖨️ Guardar como PDF
        </button>
      </div>

      <div className="liq-hoja">
        <div className="liq-cab">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/wiigo-logo-negro.png" alt="WiiGo" />
            <div className="sub">Estaciones de Bienestar</div>
          </div>
          <div className="liq-titulo">
            <h1>Liquidación de {mes}</h1>
            <p>
              Ventas del {fechaLarga(liquidacion.fecha_desde ?? liquidacion.fecha_generacion)} al {fechaLarga(hasta)}
            </p>
            {previa ? (
              <span className="liq-sello previa">PARA REVISAR · TODAVÍA SIN PAGAR</span>
            ) : (
              <span className="liq-sello pagada">
                PAGADA{liquidacion.fecha_pago ? ` EL ${fechaLarga(liquidacion.fecha_pago)}` : ""}
              </span>
            )}
          </div>
        </div>

        <div className="liq-marca">
          <b>{marca.nombre}</b>
          {marca.cuit && <span>CUIT {marca.cuit}</span>}
          {marca.contacto && <span>{marca.contacto}</span>}
          {marca.email && <span>{marca.email}</span>}
          {marca.telefono && <span>{marca.telefono}</span>}
        </div>

        <div className="liq-resumen">
          <div className="liq-cuenta">
            <h2>Cómo se calcula</h2>
            {pasos
              .filter((p) => p.signo === "+" || p.valor > 0.004)
              .map((p) => (
                <div key={p.texto} className={`liq-fila ${p.signo === "-" ? "menos" : ""}`}>
                  <span>{p.texto}</span>
                  <span>{p.signo === "-" ? resta(p.valor) : plata(p.valor)}</span>
                </div>
              ))}
            <div className="liq-fila total">
              <span>{previa ? "Te corresponde" : "Te liquidamos"}</span>
              <span>{plata(resumen.netoARendir)}</span>
            </div>
          </div>
          <div className="liq-pago">
            <div>
              <div className="chico">{previa ? "Total a pagarte" : "Total pagado"}</div>
              <div className="grande">{plata(efectivo + transferencia)}</div>
            </div>
            <div className="linea">
              <span>💵 {previa ? "A entregar en efectivo" : "Entregado en efectivo"}</span>
              <span>{plata(efectivo)}</span>
            </div>
            <div className="linea">
              <span>🏦 {previa ? "A transferir" : "Transferido"}</span>
              <span>{plata(transferencia)}</span>
            </div>
            <div className="chico">
              {(() => {
                const u = lineas.reduce((a, l) => a + l.cantidad, 0);
                const v = new Set(lineas.map((l) => l.numeroVenta)).size;
                return `${u} ${u === 1 ? "unidad" : "unidades"} en ${v} ${v === 1 ? "venta" : "ventas"}`;
              })()}
            </div>
          </div>
        </div>

        {grupos.map((g) => {
          const tot = {
            bruta: sumar(g.ls, "ventaBruta"),
            com: sumar(g.ls, "comisionWiigo"),
            iva: sumar(g.ls, "ivaComision"),
            cobro: sumar(g.ls, "feeMp"),
            cred: sumar(g.ls, "impCreditos"),
            ret: sumar(g.ls, "sircreb"),
            deb: sumar(g.ls, "impDebitos"),
            prof: sumar(g.ls, "programaProfesionales"),
            neto: sumar(g.ls, "netoARendir"),
          };
          return (
            <div key={g.titulo} className="liq-tabla">
              <h2>
                {g.titulo} · {g.ls.length}
              </h2>
              <table>
                <thead>
                  <tr>
                    <th className="izq">Fecha · N.º</th>
                    <th className="izq">Producto</th>
                    <th>Cant.</th>
                    <th>Vendido</th>
                    <th>Comisión</th>
                    <th>IVA com.</th>
                    {conCobro && <th>Cobro</th>}
                    {conCreditos && <th>Imp. créd.</th>}
                    {conRetenciones && <th>{ETIQUETA_RETENCION_CORTA}</th>}
                    {conImpDebitos && <th>Imp. déb.</th>}
                    {conProfesionales && <th>Prog. prof.</th>}
                    <th>Neto</th>
                  </tr>
                </thead>
                <tbody>
                  {g.ls.map((l) => (
                    <tr key={l.idDetalle}>
                      <td className="izq">
                        {fechaCorta(l.fecha)} · #{l.numeroVenta}
                      </td>
                      <td className="izq prod">
                        {l.producto}
                        {l.medioPago !== "EFECTIVO" && <small>{etiquetaPago(l.medioPago, l.formaPagoMp)}</small>}
                      </td>
                      <td>{l.cantidad}</td>
                      <td>{plata(l.ventaBruta)}</td>
                      <td className="menos">{resta(l.comisionWiigo)}</td>
                      <td className="menos">{resta(l.ivaComision)}</td>
                      {conCobro && <td className="menos">{resta(l.feeMp)}</td>}
                      {conCreditos && <td className="menos">{resta(l.impCreditos)}</td>}
                      {conRetenciones && <td className="menos">{resta(l.sircreb)}</td>}
                      {conImpDebitos && <td className="menos">{resta(l.impDebitos)}</td>}
                      {conProfesionales && <td className="menos">{resta(l.programaProfesionales)}</td>}
                      <td className="neto">{plata(l.netoARendir)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="izq" colSpan={2}>
                      {g.pie}
                    </td>
                    <td>{g.ls.reduce((a, l) => a + l.cantidad, 0)}</td>
                    <td>{plata(tot.bruta)}</td>
                    <td>{resta(tot.com)}</td>
                    <td>{resta(tot.iva)}</td>
                    {conCobro && <td>{resta(tot.cobro)}</td>}
                    {conCreditos && <td>{resta(tot.cred)}</td>}
                    {conRetenciones && <td>{resta(tot.ret)}</td>}
                    {conImpDebitos && <td>{resta(tot.deb)}</td>}
                    {conProfesionales && <td>{resta(tot.prof)}</td>}
                    <td>{plata(tot.neto)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          );
        })}
        {columnasPlata > 0 && (
          <p className="liq-nota">
            Comisión: el % acordado sobre lo vendido. El IVA de la comisión y lo de Mercado Pago, posnet y banco se aplican solo a lo cobrado por QR o posnet; lo
            cobrado en efectivo no los lleva.
          </p>
        )}

        {previa ? (
          <p className="liq-nota" style={{ marginTop: 14, fontSize: 11.5, color: "#1d1d1b" }}>
            Revisala y avisanos si ves algo raro. Si está todo bien, te pagamos estos montos y te llega el comprobante final.
          </p>
        ) : (
          <div className="liq-firmas">
            <div>Entregado por (WiiGo)</div>
            <div>Recibido por ({marca.nombre})</div>
          </div>
        )}

        <div className="liq-pie">
          <span>WiiGo · Estaciones de Bienestar</span>
          <span>Armada el {fechaLarga(liquidacion.fecha_generacion)}</span>
        </div>
      </div>
    </div>
  );
}
