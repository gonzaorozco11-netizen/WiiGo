import type { DiaPlanilla, MarcaPlanilla, PlanillaPersona } from "@/app/(app)/rrhh/asistencia-actions";

// La planilla del mes día por día, con las firmas de cada fichaje y los totales.
// Una sola para administración (Asistencia → Planilla, el recibo) y para que
// cada uno la revise y la firme al cobrar en su usuario (Gonzalo, 3/12: «que
// les figure como a mí, la tardanza en amarillo o rojo»). CSS propio (pl-*).

const DIA = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const horas = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });

function Marca({ m }: { m: MarcaPlanilla | null }) {
  if (!m) return <span className="pl-vacio">—</span>;
  return (
    <span className="pl-marca">
      <span className="pl-hora">{m.hora}</span>
      {m.firma ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={m.firma} alt="Firma" className="pl-firma" />
      ) : (
        <span className="pl-sinfirma">{m.manual ? "adm." : "sin firma"}</span>
      )}
    </span>
  );
}

const CLASE_FILA: Partial<Record<DiaPlanilla["tipo"], string>> = {
  no_trabaja: "pl-gris",
  futuro: "pl-gris",
  antes_ingreso: "pl-gris",
  feriado: "pl-gris",
  lic: "pl-lic",
  tarde: "pl-tarde",
  falta: "pl-falta",
  sin_salida: "pl-falta",
};

export const ESTILO_PLANILLA = `
  table.pl-tabla { width: 100%; border-collapse: collapse; margin-top: 6px; }
  .pl-tabla th { text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: .07em; color: #5b6475; font-weight: 600; padding: 4px 5px; border-bottom: 1px solid #161b26; }
  .pl-tabla td { padding: 1px 5px; border-bottom: 1px solid #eceff3; height: 22px; vertical-align: middle; }
  .pl-tabla .pl-der { text-align: right; }
  .pl-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .pl-marca { display: inline-flex; align-items: center; gap: 6px; }
  .pl-hora { font-variant-numeric: tabular-nums; min-width: 34px; }
  .pl-firma { height: 20px; width: 60px; object-fit: contain; mix-blend-mode: multiply; }
  .pl-sinfirma { font-size: 8.5px; color: #8a93a3; font-style: italic; }
  .pl-vacio { color: #b4bac5; }
  .pl-obs { font-size: 10px; }
  tr.pl-gris td { color: #a0a7b4; background: #f7f8fa; }
  tr.pl-lic td { background: #f6f2fe; }
  tr.pl-lic .pl-obs { color: #5b2bb5; font-weight: 600; }
  tr.pl-tarde td { background: #fff8e6; }
  tr.pl-tarde .pl-obs { color: #9a4a00; font-weight: 600; }
  tr.pl-falta td { background: #fdeeee; }
  tr.pl-falta .pl-obs { color: #b91c1c; font-weight: 600; }
  .pl-totales { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin-top: 8px; border: 1px solid #161b26; }
  .pl-totales div { padding: 5px 8px; border-right: 1px solid #cfd4dc; }
  .pl-totales div:last-child { border-right: 0; }
  .pl-totales span { display: block; font-size: 8.5px; text-transform: uppercase; letter-spacing: .07em; color: #5b6475; }
  .pl-totales b { font-size: 13px; font-variant-numeric: tabular-nums; }
  .pl-totales .pl-alerta { color: #9a4a00; }
  .pl-totales .pl-mal { color: #b91c1c; }
  .pl-envoltura { overflow-x: auto; }
  @media print { tr.pl-gris td, tr.pl-lic td, tr.pl-tarde td, tr.pl-falta td { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
`;

export default function PlanillaTabla({ p, conPresentismo = true }: { p: PlanillaPersona; conPresentismo?: boolean }) {
  return (
    <>
      <style>{ESTILO_PLANILLA}</style>
      <div className="pl-envoltura">
        <table className="pl-tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Día</th>
              <th>Entrada y firma</th>
              <th>Salida y firma</th>
              <th className="pl-der">Horas</th>
              <th>Observaciones</th>
            </tr>
          </thead>
          <tbody>
            {p.filas.map((f) => {
              // Lo que todavía no pasó (o pasó antes de que entrara) va sin casilleros.
              const enBlanco = f.tipo === "futuro" || f.tipo === "antes_ingreso";
              return (
                <tr key={f.fecha} className={CLASE_FILA[f.tipo] ?? ""}>
                  <td className="pl-num">
                    {f.fecha.slice(8, 10)}/{f.fecha.slice(5, 7)}
                  </td>
                  <td>{DIA[f.diaSemana]}</td>
                  <td>
                    {enBlanco ? "" : f.tramos.length === 0 ? <Marca m={null} /> : f.tramos.map((t, i) => <div key={i}><Marca m={t.entrada} /></div>)}
                  </td>
                  <td>
                    {enBlanco ? "" : f.tramos.length === 0 ? <Marca m={null} /> : f.tramos.map((t, i) => <div key={i}><Marca m={t.salida} /></div>)}
                  </td>
                  <td className="pl-der pl-num">{f.horas !== null ? horas(f.horas) : enBlanco ? "" : "—"}</td>
                  <td className="pl-obs">{f.obs}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="pl-totales" style={conPresentismo ? undefined : { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        <div>
          <span>Horas del mes</span>
          <b>{horas(p.totales.horas)} h</b>
        </div>
        <div>
          <span>Días trabajados</span>
          <b>
            {p.totales.diasTrabajados} de {p.totales.diasEsperados}
          </b>
        </div>
        <div>
          <span>Llegadas tarde</span>
          <b className={p.totales.tardanzas > 0 ? "pl-alerta" : ""}>{p.totales.tardanzas}</b>
        </div>
        <div>
          <span>Faltas</span>
          <b className={p.totales.faltas > 0 ? "pl-mal" : ""}>{p.totales.faltas}</b>
        </div>
        {conPresentismo && (
          <div>
            <span>Presentismo</span>
            <b>{p.presentismo}</b>
          </div>
        )}
      </div>
    </>
  );
}
