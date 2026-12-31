"use client";

// Las dos pantallas completas de «Mis objetivos» (31/12): la frase del día al fichar y el
// festejo cuando se cumple un objetivo. Se cierran solas, o antes si las tocan.
import { useEffect, useRef, useState } from "react";
import { marcarFestejado, saludoDelDia, type Saludo } from "@/app/(app)/mis-objetivos/actions";
import type { Festejo } from "@/lib/objetivosMes";
import "@/components/objetivos.css";

function useCierreSolo(ms: number, cerrar: () => void) {
  const [saliendo, setSaliendo] = useState(false);
  const fin = useRef(cerrar);
  useEffect(() => {
    fin.current = cerrar;
  });
  useEffect(() => {
    const t = setTimeout(() => setSaliendo(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  useEffect(() => {
    if (!saliendo) return;
    const t = setTimeout(() => fin.current(), 400);
    return () => clearTimeout(t);
  }, [saliendo]);
  return { saliendo, salir: () => setSaliendo(true) };
}

export function PantallaFrase({ saludo, onCerrar }: { saludo: Saludo; onCerrar: () => void }) {
  const { saliendo, salir } = useCierreSolo(10000, onCerrar);
  const [a, b, porque] = saludo.frase;
  const palabras = a.split(" ");
  return (
    <div className="obj-r">
      <button type="button" autoFocus className={`bv${saliendo ? " sale" : ""}`} onClick={salir} aria-label={`${a} ${b} ${porque} Tocá para empezar`}>
        <span className="hi">Hola, {saludo.nombre}</span>
        <span className="me">
          <span className="fz">
            {palabras.map((w, i) => (
              <Palabra key={`a${i}`} w={w} i={i} />
            ))}
            {b.split(" ").map((w, i) => (
              <Palabra key={`b${i}`} w={w} i={palabras.length + i} dos />
            ))}
          </span>
          <span className="pq">{porque}</span>
        </span>
        <span className="pie">
          <span>{saludo.pie}</span>
          <span className="em">
            <i />
            <b>Empezar</b>
          </span>
        </span>
      </button>
    </div>
  );
}

function Palabra({ w, i, dos }: { w: string; i: number; dos?: boolean }) {
  return (
    <>
      <span className={dos ? "b2" : undefined} style={{ "--i": i } as React.CSSProperties}>
        {w}
      </span>{" "}
    </>
  );
}

/** Pregunta al servidor si hoy ya vio la frase; si no, la muestra. */
export function FraseDelDia() {
  const [saludo, setSaludo] = useState<Saludo | null>(null);
  useEffect(() => {
    let vivo = true;
    saludoDelDia()
      .then((s) => vivo && setSaludo(s))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);
  return saludo ? <PantallaFrase saludo={saludo} onCerrar={() => setSaludo(null)} /> : null;
}

export type TextoFestejo = Festejo & { titulo: string; texto: string; pie: string };

export function Festejos({ lista, soloMirar }: { lista: TextoFestejo[]; soloMirar?: boolean }) {
  const [quedan, setQuedan] = useState(lista);
  const f = quedan[0];
  if (!f) return null;
  return (
    <UnFestejo
      key={f.clave}
      f={f}
      onCerrar={() => {
        if (!soloMirar) void marcarFestejado([f.clave]).catch(() => {});
        setQuedan((x) => x.slice(1));
      }}
    />
  );
}

function UnFestejo({ f, onCerrar }: { f: TextoFestejo; onCerrar: () => void }) {
  const { saliendo, salir } = useCierreSolo(8000, onCerrar);
  return (
    <div className="obj-r">
      <button type="button" autoFocus className={`bv fs${saliendo ? " sale" : ""}`} onClick={salir} aria-label={`${f.titulo} ${f.texto}. ${f.pie} Tocá para seguir`}>
        <svg viewBox="0 0 200 200" className="gr6" aria-hidden="true">
          <circle className="fo" cx="100" cy="100" r="84" />
          <circle className="gi" cx="100" cy="100" r="84" strokeDasharray="528" />
          <path className="gt" d="m66 102 24 24 46-52" pathLength={100} />
        </svg>
        <span className="fz">
          <span className="b2">{f.titulo}</span>
        </span>
        <span className="fq">{f.texto}</span>
        <span className="pq">{f.pie}</span>
        <span className="em">
          <i />
          <b>Seguir</b>
        </span>
      </button>
    </div>
  );
}
