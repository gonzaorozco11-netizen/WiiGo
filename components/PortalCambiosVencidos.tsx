import { textoFecha } from "@/lib/vencimientos";
import type { CambioGuardado } from "@/lib/cambiosMarca";

// «Cambios por vencimiento» en Reponer del portal (30/12): qué se llevó la marca del
// local y qué dejó, tal como lo firmaron. Si nunca cambió nada, no se muestra.
export default function PortalCambiosVencidos({ cambios }: { cambios: CambioGuardado[] }) {
  if (!cambios.length) return null;
  const dia = (iso: string) => new Date(iso).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "long", year: "numeric" });
  return (
    <section style={{ marginTop: 28 }}>
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Cambios por vencimiento</h2>
      <p style={{ margin: "4px 0 12px", color: "#6a6e62" }}>Lo que te llevaste porque estaba por vencer y lo que dejaste. No cuenta como venta.</p>
      {cambios.map((c) => (
        <details key={c.id} style={{ background: "#fff", border: "1px solid #dcdbd1", borderRadius: 14, padding: "12px 16px", marginBottom: 10 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            {dia(c.fecha)} · {c.items.length} {c.items.length === 1 ? "producto" : "productos"}
          </summary>
          <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
            {c.items.map((i, k) => (
              <li key={k} style={{ borderTop: "1px solid #ecebe4", padding: "9px 0" }}>
                <b style={{ display: "block" }}>{i.nombre}</b>
                Te llevaste {i.lleva}
                {i.deja.length ? ` y dejaste ${i.deja.map((l) => `${l.cantidad} (${textoFecha(l)})`).join(", ")}` : " y no dejaste reemplazo"}
              </li>
            ))}
          </ul>
          <p style={{ margin: "8px 0 0", color: "#6a6e62", fontSize: 14 }}>
            Firmaron {c.vino} y {c.recibio ?? "WiiGo"}.
          </p>
        </details>
      ))}
    </section>
  );
}
