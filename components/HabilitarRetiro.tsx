"use client";

// El formulario para habilitar un retiro sin cobrar (31/12). Lo usan la marca en su
// Tablero y Gonzalo en /retiros con lo de WiiGo: es el mismo, cambia quién lo paga.
import { useMemo, useState, useTransition } from "react";
import { PLAZOS_RETIRO, type PedidoRetiro } from "@/lib/retiros";
import type { ProductoMarca } from "@/lib/ofertasMuestras";

const sinTildes = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function HabilitarRetiro({
  productos,
  nota,
  habilitar,
  onListo,
  onCerrar,
}: {
  productos: ProductoMarca[];
  nota: string;
  habilitar: (p: PedidoRetiro) => Promise<{ error: string | null }>;
  onListo: (nombre: string) => void;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState("");
  const [instagram, setInstagram] = useState("");
  const [dias, setDias] = useState(7);
  const [busca, setBusca] = useState("");
  const [lleva, setLleva] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();

  const opciones = useMemo(
    () =>
      productos.flatMap((p) =>
        p.variantes.filter((v) => v.stock > 0).map((v) => ({ id: v.id, stock: v.stock, nombre: v.nombre && v.nombre !== "Único" ? `${p.nombre} — ${v.nombre}` : p.nombre }))
      ),
    [productos]
  );
  const total = Object.values(lleva).reduce((a, n) => a + n, 0);
  const visibles = opciones.filter((o) => lleva[o.id] || sinTildes(o.nombre).includes(sinTildes(busca.trim())));
  const cambiar = (id: string, n: number) => setLleva((x) => ({ ...x, [id]: n }));

  const campo = "mt-1 h-12 w-full rounded-xl border border-neutral-400 bg-white px-3 text-base font-normal";
  const boton = "h-11 w-11 rounded-xl border border-neutral-400 bg-white text-2xl font-bold leading-none disabled:opacity-35";

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-neutral-200 bg-[#f3f3ef] p-4 text-[#2d2d2d]">
      <h3 className="text-lg font-bold">¿Quién va a retirar?</h3>
      <label className="font-semibold">
        Nombre y apellido
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} autoComplete="off" className={campo} />
      </label>
      <label className="font-semibold">
        Instagram (si tiene)
        <input value={instagram} onChange={(e) => setInstagram(e.target.value)} maxLength={80} autoComplete="off" autoCapitalize="none" placeholder="@usuario" className={campo} />
      </label>

      <div>
        <p className="font-semibold">¿Qué se lleva?</p>
        {opciones.length > 8 && (
          <input value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar un producto" placeholder="Buscar un producto" className={campo} />
        )}
        <ul className="mt-2 max-h-96 divide-y divide-neutral-200 overflow-y-auto rounded-xl border border-neutral-200 bg-white px-3">
          {visibles.map((o) => {
            const n = lleva[o.id] ?? 0;
            return (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <b className="block text-[15px] leading-snug">{o.nombre}</b>
                  <span className="text-sm text-neutral-600">{o.stock === 1 ? "Hay 1" : `Hay ${o.stock}`} en el local</span>
                </span>
                <button type="button" onClick={() => cambiar(o.id, n - 1)} disabled={n === 0} aria-label={`Uno menos de ${o.nombre}`} className={boton}>
                  −
                </button>
                <output className="min-w-6 text-center text-xl font-bold tabular-nums">{n}</output>
                <button type="button" onClick={() => cambiar(o.id, n + 1)} disabled={n >= o.stock} aria-label={`Uno más de ${o.nombre}`} className={boton}>
                  +
                </button>
              </li>
            );
          })}
          {!visibles.length && <li className="py-3 text-neutral-600">{opciones.length ? "No hay ninguno con ese nombre." : "No hay productos con stock en el local."}</li>}
        </ul>
      </div>

      <div>
        <p className="font-semibold">¿Hasta cuándo puede venir?</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {PLAZOS_RETIRO.map((p) => (
            <button
              key={p.dias}
              type="button"
              aria-pressed={dias === p.dias}
              onClick={() => setDias(p.dias)}
              className={`rounded-full border-2 px-4 py-2 font-semibold ${dias === p.dias ? "border-[#2d2d2d] bg-[#2d2d2d] text-white" : "border-neutral-300 bg-white"}`}
            >
              {p.texto}
            </button>
          ))}
        </div>
      </div>

      <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{nota}</p>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 font-semibold text-red-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCerrar} className="flex-1 rounded-xl border border-neutral-400 bg-white px-3 py-3 font-bold">
          Cancelar
        </button>
        <button
          type="button"
          disabled={pend || nombre.trim().length < 3 || !total}
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                const r = await habilitar({
                  nombre,
                  instagram,
                  dias,
                  items: Object.entries(lleva).filter(([, n]) => n > 0).map(([idVariante, cantidad]) => ({ idVariante, cantidad })),
                });
                if (r.error) setError(r.error);
                else onListo(nombre.trim());
              } catch {
                setError("No hubo conexión. Antes de repetirlo, fijate si ya aparece en la lista.");
              }
            })
          }
          className="flex-[2] rounded-xl bg-[#b6bca2] px-3 py-3 font-bold disabled:opacity-50"
        >
          {pend ? "Guardando…" : total ? `Habilitar ${total} ${total === 1 ? "producto" : "productos"}` : "Habilitar"}
        </button>
      </div>
    </div>
  );
}
