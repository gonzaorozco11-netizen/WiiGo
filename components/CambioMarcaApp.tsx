"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PadFirma from "@/components/PadFirma";
import { registrarCambio } from "@/app/(app)/vencimientos/cambio/actions";
import type { ItemCambio, MarcaCambio } from "@/lib/cambiosMarca";

// La marca vino a llevarse lo que está por vencer (30/12). Cuatro pasos: qué marca,
// qué se lleva y qué dejó, firman los dos, listo. Maqueta aprobada por Gonzalo.

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

type Lote = { cantidad: number; dia: string; mes: string; anio: string };
type Elegido = { lleva: number; modo: "cambio" | "fue" | null; lotes: Lote[] };
type Paso = "marca" | "productos" | "firma" | "listo";

const lote = (cantidad: number): Lote => ({ cantidad, dia: "", mes: "", anio: "" });
const deja = (e: Elegido) => (e.modo === "cambio" ? e.lotes.reduce((a, l) => a + l.cantidad, 0) : 0);
const completo = (e: Elegido) => e.modo === "fue" || (e.modo === "cambio" && e.lotes.every((l) => l.mes && l.anio));
const textoLote = (l: Lote) => `${l.dia ? `${l.dia} ` : ""}${MESES[Number(l.mes) - 1]?.toLowerCase()} ${l.anio}`;
const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

const TARJETA = "rounded-2xl border bg-white";
const BOTON = "min-h-14 w-full rounded-2xl bg-neutral-900 px-4 text-lg font-bold text-white disabled:bg-neutral-300";

export default function CambioMarcaApp({ marcas }: { marcas: MarcaCambio[] }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [paso, setPaso] = useState<Paso>("marca");
  const [idCambio, setIdCambio] = useState("");
  const [idMarca, setIdMarca] = useState<string | null>(null);
  const [elegidos, setElegidos] = useState<Record<string, Elegido>>({});
  const [todas, setTodas] = useState(false);
  const [vino, setVino] = useState("");
  const [firmaMarca, setFirmaMarca] = useState<string | null>(null);
  const [firmaLocal, setFirmaLocal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Al terminar se refrescan los datos: el resumen de «listo» se guarda aparte.
  const [hecho, setHecho] = useState<{ marca: string; lineas: { nombre: string; texto: string }[] } | null>(null);

  const marca = marcas.find((m) => m.idMarca === idMarca) ?? null;

  function ir(p: Paso) {
    setError(null);
    setPaso(p);
    window.scrollTo(0, 0);
  }
  function empezar(id: string) {
    setIdMarca(id);
    setElegidos({});
    setVino("");
    setFirmaMarca(null);
    setFirmaLocal(null);
    // Sin randomUUID en WebViews viejos ni fuera de https.
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    setIdCambio(`${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`);
    setTodas(!marcas.find((m) => m.idMarca === id)?.items.some((i) => i.urge));
    ir("productos");
  }
  const cambiar = (clave: string, x: Partial<Elegido>) => setElegidos((e) => ({ ...e, [clave]: { ...e[clave], ...x } }));

  const lista = marca ? marca.items.filter((i) => elegidos[i.clave]) : [];
  const incompletos = lista.filter((i) => !completo(elegidos[i.clave])).length;
  const lineas = lista.map((i) => {
    const e = elegidos[i.clave];
    return {
      nombre: i.nombre,
      texto:
        e.modo === "cambio"
          ? `Se lleva ${e.lleva} y deja ${deja(e)}: ${e.lotes.map((l) => `${l.cantidad} ${l.cantidad === 1 ? "vence" : "vencen"} ${textoLote(l)}`).join(", ")}`
          : `Se lleva ${e.lleva} y no deja nada`,
    };
  });

  function confirmar() {
    if (!marca) return;
    setError(null);
    start(async () => {
      try {
        const r = await registrarCambio({
          id: idCambio,
          idMarca: marca.idMarca,
          vino,
          firmaMarca,
          firmaLocal,
          items: lista.map((i) => {
            const e = elegidos[i.clave];
            return {
              clave: i.clave,
              lleva: e.lleva,
              deja: e.modo === "cambio" ? e.lotes.map((l) => ({ dia: Number(l.dia) || null, mes: Number(l.mes), anio: Number(l.anio), cantidad: l.cantidad })) : [],
            };
          }),
        });
        if (r.error) return setError(r.error);
        setHecho({ marca: marca.nombre, lineas });
        ir("listo");
        router.refresh();
      } catch {
        // Si llegó a guardarse, volver a tocar no lo repite: va con el mismo id.
        setError("No hubo conexión. Tocá Confirmar de nuevo: no se carga dos veces.");
      }
    });
  }

  return (
    <div className="mx-auto max-w-2xl pb-10 tabular-nums">
      {paso === "marca" && <ElegirMarca marcas={marcas} elegir={empezar} />}

      {paso === "productos" && marca && (
        <>
          <Volver onClick={() => ir("marca")}>Otra marca</Volver>
          <h1 className="text-2xl font-extrabold">¿Qué se lleva {marca.nombre}?</h1>
          <p className="text-neutral-600">Tocá cada producto que se lleva.</p>
          <div className="mt-4 flex flex-col gap-3">
            {marca.items
              .filter((i) => todas || i.urge || elegidos[i.clave])
              .map((i) => (
                <Producto
                  key={i.clave}
                  i={i}
                  e={elegidos[i.clave]}
                  alternar={() =>
                    setElegidos((x) => {
                      const n = i.porVencer || i.hay;
                      if (!x[i.clave]) return { ...x, [i.clave]: { lleva: n, modo: null, lotes: [lote(n)] } };
                      const y = { ...x };
                      delete y[i.clave];
                      return y;
                    })
                  }
                  cambiar={(x) => cambiar(i.clave, x)}
                />
              ))}
          </div>
          {!todas && marca.items.some((i) => !i.urge) && (
            <button onClick={() => setTodas(true)} className="mt-4 min-h-12 w-full rounded-xl border border-dashed border-neutral-400 font-semibold text-neutral-700">
              Se lleva otro que no está acá
            </button>
          )}
          <div className="sticky bottom-3 mt-5">
            <button onClick={() => ir("firma")} disabled={!lista.length || incompletos > 0} className={`${BOTON} shadow-lg`}>
              {!lista.length
                ? "Elegí al menos un producto"
                : incompletos
                  ? `Completá ${cuantos(incompletos, "producto", "productos")}`
                  : `Seguir con ${cuantos(lista.length, "producto", "productos")}`}
            </button>
          </div>
        </>
      )}

      {paso === "firma" && marca && (
        <>
          <Volver onClick={() => ir("productos")}>Corregir</Volver>
          <h1 className="text-2xl font-extrabold">Revisen juntos y firmen</h1>
          <Resumen lineas={lineas} />
          <div className="flex flex-col gap-5">
            <label className="font-semibold">
              ¿Quién vino de {marca.nombre}?
              <input
                value={vino}
                onChange={(e) => setVino(e.target.value)}
                placeholder="Nombre y apellido"
                autoComplete="off"
                maxLength={80}
                className="mt-1 h-12 w-full rounded-xl border border-neutral-300 bg-white px-3 text-base font-normal"
              />
            </label>
            <div>
              <p className="mb-1 font-semibold">Firma de {marca.nombre}</p>
              <PadFirma onCambio={setFirmaMarca} />
            </div>
            <div>
              <p className="mb-1 font-semibold">Tu firma</p>
              <PadFirma onCambio={setFirmaLocal} />
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 font-semibold text-red-800">
              {error}
            </p>
          )}
          <button onClick={confirmar} disabled={pend || vino.trim().length < 3 || !firmaMarca || !firmaLocal} className={`${BOTON} mt-5`}>
            {pend ? "Guardando…" : vino.trim().length < 3 ? "Falta el nombre" : !firmaMarca || !firmaLocal ? "Faltan las firmas" : "Confirmar el cambio"}
          </button>
        </>
      )}

      {paso === "listo" && hecho && (
        <div className="pt-8 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#4c6b3c] text-3xl text-white">✓</span>
          <h1 className="mt-3 text-2xl font-extrabold">Cambio registrado</h1>
          <p className="text-neutral-600">El stock y las fechas ya quedaron al día. {hecho.marca} lo ve en su portal.</p>
          <div className="text-left">
            <Resumen lineas={hecho.lineas} />
          </div>
          <p className="mb-5 text-neutral-600">En la góndola, adelante va lo que vence antes y los nuevos van atrás.</p>
          <Link href="/" className={`${BOTON} grid place-items-center`}>
            Terminar
          </Link>
        </div>
      )}
    </div>
  );
}

function Volver({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="min-h-11 pr-4 font-semibold text-[#4c6b3c]">
      ← {children}
    </button>
  );
}

function Resumen({ lineas }: { lineas: { nombre: string; texto: string }[] }) {
  return (
    <div className={`${TARJETA} my-4 divide-y divide-neutral-200 border-neutral-200 px-4`}>
      {lineas.map((l, k) => (
        <p key={k} className="py-3">
          <b className="block">{l.nombre}</b>
          <span className="text-neutral-600">{l.texto}</span>
        </p>
      ))}
    </div>
  );
}

function ElegirMarca({ marcas, elegir }: { marcas: MarcaCambio[]; elegir: (id: string) => void }) {
  const [ver, setVer] = useState(false);
  const conAlgo = marcas.filter((m) => m.items.some((i) => i.urge));
  const lista = ver || !conAlgo.length ? marcas : conAlgo;
  return (
    <>
      <h1 className="text-2xl font-extrabold">¿Qué marca vino?</h1>
      <p className="text-neutral-600">{conAlgo.length ? "Primero, las que tienen algo vencido o por vencer." : "Hoy no hay nada por vencer. Elegí la marca igual si vino a cambiar algo."}</p>
      <div className="mt-4 flex flex-col gap-3">
        {lista.map((m) => {
          const u = m.items.filter((i) => i.urge);
          return (
            <button key={m.idMarca} onClick={() => elegir(m.idMarca)} className={`${TARJETA} flex items-center justify-between gap-3 border-neutral-200 p-4 text-left`}>
              <span>
                <b className="block text-lg">{m.nombre}</b>
                <span className="text-neutral-600">
                  {u.length ? `${cuantos(u.length, "producto", "productos")} por vencer, ${cuantos(u.reduce((a, i) => a + i.porVencer, 0), "unidad", "unidades")}` : "Nada por vencer"}
                </span>
              </span>
              <span aria-hidden>→</span>
            </button>
          );
        })}
      </div>
      {!ver && conAlgo.length > 0 && conAlgo.length < marcas.length && (
        <button onClick={() => setVer(true)} className="mt-4 min-h-12 w-full rounded-xl border border-dashed border-neutral-400 font-semibold text-neutral-700">
          Vino otra marca
        </button>
      )}
    </>
  );
}

function Producto({ i, e, alternar, cambiar }: { i: ItemCambio; e: Elegido | undefined; alternar: () => void; cambiar: (x: Partial<Elegido>) => void }) {
  const vencido = i.dias !== null && i.dias < 0;
  const queda = e ? (i.apartado ? 0 : i.hay - e.lleva) + deja(e) : 0;
  const antes = i.apartado ? 0 : i.hay;
  const varias = (e?.lotes.length ?? 0) > 1;
  const setLote = (k: number, x: Partial<Lote>) => cambiar({ lotes: e!.lotes.map((l, j) => (j === k ? { ...l, ...x } : l)) });

  function setLleva(n: number) {
    // Mientras no toque los nuevos, se supone que deja la misma cantidad.
    const iguales = e!.lotes.length === 1 && e!.lotes[0].cantidad === e!.lleva;
    cambiar({ lleva: n, ...(iguales ? { lotes: [{ ...e!.lotes[0], cantidad: n }] } : {}) });
  }
  function otraFecha() {
    // Arranca con 1 y se lo descuenta a la que más tiene: el total no cambia solo.
    const mayor = e!.lotes.reduce((a, l, k) => (l.cantidad > e!.lotes[a].cantidad ? k : a), 0);
    cambiar({ lotes: [...e!.lotes.map((l, k) => (k === mayor && l.cantidad > 1 ? { ...l, cantidad: l.cantidad - 1 } : l)), lote(1)] });
  }
  function quitar(k: number) {
    const suya = e!.lotes[k].cantidad;
    cambiar({ lotes: e!.lotes.filter((_, j) => j !== k).map((l, j) => (j === Math.max(0, k - 1) ? { ...l, cantidad: l.cantidad + suya } : l)) });
  }

  return (
    <div className={`${TARJETA} ${e ? "border-[#4c6b3c]" : "border-neutral-200"}`}>
      <button onClick={alternar} aria-pressed={!!e} className="flex w-full items-center gap-3 p-4 text-left">
        <span aria-hidden className={`grid h-8 w-8 flex-none place-items-center rounded-lg border-2 font-extrabold text-white ${e ? "border-[#4c6b3c] bg-[#4c6b3c]" : "border-neutral-300"}`}>
          ✓
        </span>
        <span className="flex-1">
          <b className="block leading-tight">{i.nombre}</b>
          <span className="text-neutral-600">{i.apartado ? `${i.hay} apartados, ya no están en el stock` : i.porVencer > 0 && i.porVencer < i.hay ? `Hay ${i.hay}, ${i.porVencer} por vencer` : `Hay ${i.hay}`}</span>
        </span>
        <span className={`flex-none text-right text-sm font-bold ${vencido ? "text-red-700" : ""}`}>
          {i.vence ?? "sin fecha"}
          {i.vence && !i.apartado && <small className="block font-medium text-neutral-500">{vencido ? "vencido" : "vence"}</small>}
        </span>
      </button>

      {e && (
        <div className="flex flex-col gap-4 border-t border-neutral-200 p-4">
          {!i.apartado && (
            <Fila texto="Se lleva">
              <Cantidad n={e.lleva} max={i.hay} cambiar={setLleva} que="se lleva" />
            </Fila>
          )}
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["cambio", "Lo cambió por otro igual"],
                ["fue", "Se lo llevó y no dejó nada"],
              ] as const
            ).map(([modo, texto]) => (
              <button
                key={modo}
                onClick={() => cambiar({ modo })}
                aria-pressed={e.modo === modo}
                className={`min-h-14 rounded-xl border px-2 font-semibold leading-tight ${e.modo === modo ? "border-[#4c6b3c] bg-[#4c6b3c] text-white" : "border-neutral-300 bg-white"}`}
              >
                {texto}
              </button>
            ))}
          </div>

          {e.modo === "cambio" && (
            <>
              <p className="font-semibold">{varias ? `Los nuevos: ${deja(e)} en total` : "Los nuevos"}</p>
              {e.lotes.map((l, k) => (
                <div key={k} className="flex flex-col gap-3 rounded-xl border border-neutral-200 p-3">
                  <Fila texto={varias ? "Con esta fecha" : "Cuántos dejó"}>
                    <Cantidad n={l.cantidad} max={999} cambiar={(cantidad) => setLote(k, { cantidad })} que="nuevos" />
                  </Fila>
                  <div className="grid grid-cols-3 gap-2">
                    <Elegir texto="Día, si figura" vacio="—" valor={l.dia} cambiar={(dia) => setLote(k, { dia })} opciones={Array.from({ length: 31 }, (_, x) => [String(x + 1), String(x + 1)])} />
                    <Elegir texto="Mes" vacio="Elegí" valor={l.mes} cambiar={(mes) => setLote(k, { mes })} opciones={MESES.map((m, x) => [String(x + 1), m])} />
                    <Elegir texto="Año" vacio="Elegí" valor={l.anio} cambiar={(anio) => setLote(k, { anio })} opciones={anios()} />
                  </div>
                  {varias && (
                    <button onClick={() => quitar(k)} className="min-h-10 self-start text-sm font-semibold text-red-700">
                      Quitar esta fecha
                    </button>
                  )}
                </div>
              ))}
              <button onClick={otraFecha} className="min-h-12 rounded-xl border border-dashed border-[#4c6b3c] font-bold text-[#4c6b3c]">
                + Otros vencen en otra fecha
              </button>
            </>
          )}
          {e.modo && (
            <p className={`rounded-lg px-3 py-2 text-sm ${queda < antes ? "bg-red-50 text-red-900" : "bg-[#eef0e8] text-[#2f4724]"}`}>
              {queda === antes ? `El stock sigue en ${queda}.` : i.apartado ? `Se suman ${queda} al stock.` : `El stock pasa de ${antes} a ${queda}.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function anios(): [string, string][] {
  const y = new Date().getFullYear();
  return Array.from({ length: 6 }, (_, k) => [String(y + k), String(y + k)]);
}

function Fila({ texto, children }: { texto: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="font-semibold">{texto}</span>
      {children}
    </div>
  );
}

function Cantidad({ n, max, cambiar, que }: { n: number; max: number; cambiar: (n: number) => void; que: string }) {
  const b = "h-12 w-12 rounded-xl border border-neutral-300 bg-neutral-50 text-2xl font-bold disabled:opacity-40";
  return (
    <span className="flex items-center gap-1">
      <button onClick={() => cambiar(n - 1)} disabled={n <= 1} aria-label={`Uno menos, ${que}`} className={b}>
        −
      </button>
      <output className="min-w-11 text-center text-xl font-bold">{n}</output>
      <button onClick={() => cambiar(n + 1)} disabled={n >= max} aria-label={`Uno más, ${que}`} className={b}>
        +
      </button>
    </span>
  );
}

function Elegir({ texto, vacio, valor, cambiar, opciones }: { texto: string; vacio: string; valor: string; cambiar: (v: string) => void; opciones: string[][] }) {
  return (
    <label className="min-w-0 text-sm text-neutral-600">
      {texto}
      <select value={valor} onChange={(e) => cambiar(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-neutral-300 bg-white px-2 text-base text-neutral-900">
        <option value="">{vacio}</option>
        {opciones.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}
