"use client";

// Tablero de la marca: «Retiros sin cobrar» (Gonzalo, 31/12). La marca habilita a una
// persona y ve ahí mismo en qué anda: si lo apartaron, si vino y si ya publicó.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import HabilitarRetiro from "@/components/HabilitarRetiro";
import EstadoDeRetiro from "@/components/EstadoDeRetiro";
import { cancelarRetiro, habilitarRetiro, marcarPublico } from "@/app/portal/retiros/actions";
import { fechaCorta, textoItems, type Retiro } from "@/lib/retiros";
import type { ProductoMarca } from "@/lib/ofertasMuestras";

export default function PortalRetiros({ retiros, productos }: { retiros: Retiro[]; productos: ProductoMarca[] }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [todos, setTodos] = useState(false);
  const [pend, start] = useTransition();
  const lista = todos ? retiros : retiros.slice(0, 5);

  const hacer = (f: () => Promise<{ error: string | null }>) =>
    start(async () => {
      setError(null);
      setAviso(null);
      try {
        const r = await f();
        if (r.error) setError(r.error);
        else router.refresh();
      } catch {
        setError("No hubo conexión. Probá de nuevo.");
      }
    });

  return (
    <section className="modulo">
      <div className="modulo-cab">
        <h2>Retiros sin cobrar</h2>
        <p className="desc">Para influencers o a quien quieras regalarle tu producto</p>
      </div>
      {aviso && (
        <p role="status" className="mb-3 rounded-xl bg-[#eef0e8] px-3 py-2 text-sm font-semibold text-[#2f4724]">
          {aviso}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
          {error}
        </p>
      )}

      {abierto ? (
        <HabilitarRetiro
          productos={productos}
          nota="Lo regalás vos: el local lo aparta, se descuenta de tu stock y no entra en tu liquidación. Si la persona no viene, vuelve a la góndola y se te suma de nuevo."
          habilitar={habilitarRetiro}
          onCerrar={() => setAbierto(false)}
          onListo={(nombre) => {
            setAbierto(false);
            setAviso(`Listo: el local ya ve en la tablet que viene ${nombre}.`);
            router.refresh();
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setAviso(null);
            setAbierto(true);
          }}
          className="w-full rounded-xl bg-[#b6bca2] px-4 py-3 font-bold text-[#2d2d2d]"
        >
          Habilitar a una persona
        </button>
      )}

      <ul className="mt-3 flex flex-col divide-y divide-neutral-200">
        {lista.map((r) => {
          const vigente = !r.cancelado && !r.vencido && (r.estado === "HABILITADO" || r.estado === "APARTADO");
          return (
            <li key={r.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0">
                  <b className="block">{r.nombre}</b>
                  {r.instagram && <span className="text-sm text-neutral-600">{r.instagram}</span>}
                </span>
                <EstadoDeRetiro r={r} />
              </div>
              <p className="mt-1 text-sm">{textoItems(r.items)}</p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
                <span>
                  {r.estado === "ENTREGADO" && r.cerradoEn
                    ? `Lo retiró el ${fechaCorta(new Date(new Date(r.cerradoEn).getTime() - 3 * 3600000).toISOString())}. Entregó ${r.cerradoPor ?? "el local"}.`
                    : vigente
                      ? `Puede venir hasta el ${fechaCorta(r.hasta)}`
                      : ""}
                </span>
                {vigente && (
                  <button type="button" disabled={pend} onClick={() => hacer(() => cancelarRetiro(r.id))} className="min-h-10 font-semibold text-[#2d2d2d] underline disabled:opacity-50">
                    Cancelar retiro
                  </button>
                )}
                {r.estado === "ENTREGADO" && (
                  <button type="button" disabled={pend} onClick={() => hacer(() => marcarPublico(r.id, !r.publico))} className="min-h-10 font-semibold text-[#2d2d2d] underline disabled:opacity-50">
                    {r.publico ? "Todavía no publicó" : "Marcar que ya publicó"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {retiros.length > 5 && (
        <button type="button" onClick={() => setTodos((x) => !x)} className="min-h-10 text-sm font-semibold underline">
          {todos ? "Ver menos" : `Ver los ${retiros.length}`}
        </button>
      )}
    </section>
  );
}
