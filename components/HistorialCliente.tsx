"use client";

import { useEffect, useMemo, useState } from "react";
import type { Cliente } from "@/lib/supabase";
import { historialCliente, type CompraHistorial } from "@/app/(app)/clientes/actions";
import { ESTADOS, RIESGO_DIAS, diaAR, pesos, type EstadoCliente } from "@/components/MejoresClientes";

// Historial del cliente (Gonzalo, 16/12): sus compras con el ticket completo (precio de
// ese momento), sus productos de siempre y, si hace rato que no viene, WhatsApp.
const DIA = 86400000;
const CANAL: Record<string, string> = { SELF_CHECKOUT: "tótem", POS: "local", ONLINE: "tienda online" };
const fechaLarga = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Mendoza" });
const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Mendoza" });

export default function HistorialCliente({ cliente, onClose }: { cliente: Cliente; onClose: () => void }) {
  const [compras, setCompras] = useState<CompraHistorial[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    historialCliente(cliente.id_cliente).then((r) => {
      if (!vivo) return;
      if (r.error) setError(r.error);
      else {
        setCompras(r.compras ?? []);
        setAbierta(r.compras?.[0]?.id ?? null);
      }
    });
    return () => {
      vivo = false;
    };
  }, [cliente.id_cliente]);

  const nombre = `${cliente.nombre} ${cliente.apellido ?? ""}`.trim();
  // Lo del mismo día es una sola compra (pagó una parte de una forma y otra de otra).
  const lista = useMemo(() => {
    const por = new Map<string, CompraHistorial[]>();
    for (const c of compras ?? []) por.set(diaAR(c.fecha), [...(por.get(diaAR(c.fecha)) ?? []), c]);
    return [...por.values()].map((ts) => ({
      id: ts[0].id,
      fecha: ts[0].fecha,
      total: ts.reduce((a, t) => a + t.total, 0),
      tickets: ts,
      items: ts.flatMap((t) => t.items),
    }));
  }, [compras]);
  const gasto = lista.reduce((a, c) => a + c.total, 0);
  const ultima = lista[0]?.fecha;
  const primera = lista[lista.length - 1]?.fecha;
  const cada = lista.length > 1 ? Math.max(1, Math.round((new Date(ultima!).getTime() - new Date(primera!).getTime()) / DIA / (lista.length - 1))) : null;
  const sinVenir = ultima ? Math.floor((Date.now() - new Date(ultima).getTime()) / DIA) : 0;
  const estado: EstadoCliente | null = !ultima ? null : sinVenir > RIESGO_DIAS ? "RIESGO" : lista.length === 1 ? "NUEVO" : "FIEL";

  // Sus productos de siempre: lo que llevó en 2 o más compras, y cada cuánto.
  const porProd = new Map<string, { nombre: string; fechas: string[] }>();
  for (const c of lista)
    for (const it of c.items) {
      const k = it.idVariante ?? it.nombre;
      const p = porProd.get(k) ?? { nombre: it.nombre, fechas: [] };
      if (!p.fechas.includes(c.fecha)) p.fechas.push(c.fecha);
      porProd.set(k, p);
    }
  const siempre = [...porProd.values()]
    .filter((p) => p.fechas.length >= 2)
    .map((p) => {
      const fs = p.fechas.slice().sort();
      const cadaP = Math.max(1, Math.round((new Date(fs[fs.length - 1]).getTime() - new Date(fs[0]).getTime()) / DIA / (fs.length - 1)));
      const desde = Math.floor((Date.now() - new Date(fs[fs.length - 1]).getTime()) / DIA);
      return { nombre: p.nombre, veces: fs.length, cada: cadaP, atrasado: desde - cadaP };
    })
    .sort((a, b) => b.veces - a.veces)
    .slice(0, 6);

  const tel = (cliente.telefono ?? "").replace(/\D/g, "");
  const wa = tel
    ? `https://wa.me/${tel.startsWith("54") ? tel : "549" + tel.replace(/^0/, "")}?text=${encodeURIComponent(
        `¡Hola ${cliente.nombre}! Te extrañamos en WiiGo 🌿 ${siempre[0] ? `¿Te reservamos ${siempre[0].nombre}?` : "¡Pasá cuando quieras!"}`
      )}`
    : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <div className="flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto bg-white p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#eef0e8] text-lg font-extrabold text-[#2f4724]">
            {(cliente.nombre[0] ?? "") + (cliente.apellido?.[0] ?? "")}
          </span>
          <div className="flex-1">
            <b className="block text-lg leading-tight">{nombre}</b>
            {estado && (
              <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${ESTADOS[estado].cls}`}>
                {estado === "RIESGO" ? `⚠️ Hace ${sinVenir} días que no viene` : ESTADOS[estado].txt("")}
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="px-2 text-2xl text-neutral-500">×</button>
        </div>

        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!compras && !error && <p className="py-10 text-center text-sm text-neutral-500">Cargando…</p>}
        {compras && lista.length === 0 && <p className="py-10 text-center text-sm text-neutral-500">Todavía no tiene compras con su nombre.</p>}

        {lista.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2 tabular-nums">
              {[
                [pesos(gasto), "gastó en total"],
                [String(lista.length), lista.length === 1 ? "compra" : "compras"],
                [cada ? `cada ${cada} días` : "—", "vuelve"],
                [fechaCorta(ultima!), "última compra"],
              ].map(([n, t]) => (
                <div key={t} className="rounded-xl bg-neutral-50 p-3">
                  <b className="block text-lg">{n}</b>
                  <span className="text-xs text-neutral-500">{t}</span>
                </div>
              ))}
            </div>

            {siempre.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="font-extrabold">Sus productos de siempre</h2>
                {siempre.map((p) => (
                  <div key={p.nombre} className="flex items-center gap-2 rounded-xl border border-neutral-200 px-3 py-2 text-sm">
                    <span className="flex-1">
                      {p.nombre}
                      <small className="block text-xs text-neutral-500">{p.veces} veces · cada {p.cada} días</small>
                    </span>
                    {p.atrasado > 0 ? (
                      <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">le tocaba hace {p.atrasado} días</span>
                    ) : (
                      <span className="whitespace-nowrap rounded-full bg-[#eef0e8] px-2 py-0.5 text-xs font-bold text-[#2f4724]">al día</span>
                    )}
                  </div>
                ))}
              </section>
            )}

            {estado === "RIESGO" && wa && (
              <a href={wa} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-neutral-900 py-3 text-center font-bold text-white">
                Mandarle WhatsApp
              </a>
            )}

            <section className="flex flex-col gap-2">
              <h2 className="font-extrabold">Sus compras</h2>
              {lista.map((c) => {
                const open = abierta === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setAbierta(open ? null : c.id)}
                    className={`flex flex-col gap-1 rounded-xl border border-neutral-200 p-3 text-left text-sm tabular-nums ${open ? "bg-white" : "bg-neutral-50"}`}
                  >
                    <span className="flex justify-between gap-2 font-bold">
                      <span className="first-letter:uppercase">
                        {open ? fechaLarga(c.fecha) : `${fechaCorta(c.fecha)} · ${c.tickets.length > 1 ? `${c.tickets.length} pagos` : CANAL[c.tickets[0].canal] ?? c.tickets[0].canal}`}
                      </span>
                      <span>{pesos(c.total)}{open ? "" : " ›"}</span>
                    </span>
                    {open ? (
                      c.tickets.map((t) => (
                        <span key={t.id} className="flex flex-col gap-1">
                          <small className="pt-1 text-neutral-500">
                            {t.numero ? `Venta N.º ${String(t.numero).padStart(4, "0")} · ` : ""}
                            {CANAL[t.canal] ?? t.canal}
                            {t.medio ? ` · ${t.medio.toLowerCase().replace(/_/g, " ")}` : ""}
                            {t.quien ? ` · atendió ${t.quien}` : ""}
                            {c.tickets.length > 1 ? ` · ${pesos(t.total)}` : ""}
                          </small>
                          {t.items.map((it, k) => (
                            <span key={k} className="flex justify-between gap-2 border-t border-dashed border-neutral-200 pt-1">
                              <span>{it.cantidad} × {it.nombre}</span>
                              <span>{pesos(it.subtotal || it.precio * it.cantidad)}</span>
                            </span>
                          ))}
                          {t.puntosCanje > 0 && (
                            <span className="flex justify-between text-xs text-neutral-500">
                              <span>Canjeó {t.puntosCanje} puntos</span>
                              <span>−{pesos(t.descPuntos)}</span>
                            </span>
                          )}
                          {t.puntosSuma > 0 && <span className="text-xs text-neutral-500">Sumó {t.puntosSuma} puntos</span>}
                        </span>
                      ))
                    ) : (
                      <small className="truncate text-neutral-500">{c.items.map((it) => (it.cantidad > 1 ? `${it.nombre} ×${it.cantidad}` : it.nombre)).join(" · ")}</small>
                    )}
                  </button>
                );
              })}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
