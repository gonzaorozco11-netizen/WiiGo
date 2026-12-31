import { PREMIOS, TOTAL, cumplidos, objetivosDe, pesos, type DatosMes, type Festejo, type Persona } from "@/lib/objetivosMes";

/** Las palabras de cada festejo. Lo que puede bajar se festeja como «llegaste», no como ganado. */
export function textoFestejo(f: Festejo, p: Persona, d: DatosMes) {
  const n = cumplidos(objetivosDe(p, d));
  if (f.k === "TODO")
    return {
      ...f,
      titulo: `¡Felicitaciones, ${p.nombre}!`,
      texto: "Cumpliste los 7 objetivos",
      pie: d.cerrado ? "Ganaste el premio mayor. Pedíselo a Gonzalo." : "Mantené el ticket, el stock y las cajas hasta fin de mes y el premio mayor es tuyo.",
    };
  const movil = (f.k === "tk" || f.k === "st" || f.k === "ca") && !d.cerrado;
  const sigue = PREMIOS.find((x) => n < x.con);
  const texto = {
    tk: `Tu ticket promedio: ${pesos(p.ticket ?? 0)}`,
    ma: "Vendiste de todas las marcas",
    di: `${d.metas.noSale} productos que no salían, vendidos`,
    co: `${p.combos} combos vendidos`,
    ws: `${d.whatsappMeta} clientes nuevos por WhatsApp`,
    st: `Stock bien contado: ${p.stock ?? 0} %`,
    ca: "Cajas justas todo el mes",
  }[f.k];
  return {
    ...f,
    titulo: movil ? "¡Llegaste a tu meta!" : "¡Objetivo cumplido!",
    texto,
    pie: movil
      ? "Mantenelo hasta fin de mes y es tuyo."
      : `Llevás ${n} de ${TOTAL}.${sigue ? ` Con ${sigue.con - n} más, ganás ${sigue.con === PREMIOS[0].con ? "10 % de descuento y un mix" : "el premio mayor"}.` : ""}`,
  };
}

/** Lo que se va leyendo debajo del saludo, de a una. */
export function alientos(p: Persona, otro: Persona | undefined, d: DatosMes, meFelicito: boolean): string[] {
  const objs = objetivosDe(p, d);
  const n = cumplidos(objs);
  const L: string[] = [];
  if (meFelicito && otro) L.push(`${otro.nombre} te felicitó por tu trabajo.`);
  if (d.previa) return [`Los objetivos y los premios arrancan el 1 de ${d.nombreMes}.`];
  if (d.sinPremios) {
    const sigue = d.meses[d.meses.findIndex((x) => x.mes === d.mes) + 1]?.nombre ?? "el mes que viene";
    return [`Así ${d.cerrado ? "te fue" : "venís"} en ${d.nombreMes}. Es para comparar.`, `En ${d.nombreMes} no hay premios: arrancan en ${sigue}.`];
  }
  if (d.cerrado) {
    L.push(`En ${d.nombreMes} cumpliste ${n} de ${TOTAL} objetivos.`);
    if (p.ticket != null && p.ticket > p.meta.ticket[0]) L.push(`Subiste tu promedio ${pesos(p.ticket - p.meta.ticket[0])}.`);
    return L;
  }
  const quedan = d.diasMes - d.dia;
  if (!p.ventas) L.push("Empieza un mes nuevo. Hoy, una venta a la vez.");
  else {
    L.push(`Ya cumplís ${n} de ${TOTAL}. ${quedan === 0 ? "Hoy es el último día." : quedan === 1 ? "Queda 1 día." : `Quedan ${quedan} días.`}`);
    if (p.ticket != null && p.ticket > p.meta.ticket[0]) L.push(`Tu promedio subió ${pesos(p.ticket - p.meta.ticket[0])} desde diciembre. Se nota tu trabajo.`);
  }
  const cerca = objs.filter((o) => !o.ok && o.p > 0 && o.k !== "ca" && o.k !== "tk").sort((a, b) => b.p - a.p)[0];
  if (cerca) L.push(`${cerca.titulo}: ${cerca.estado.charAt(0).toLowerCase()}${cerca.estado.slice(1)}. Lo tenés cerca.`);
  if (d.local != null) {
    const f = d.metas.local[1] - d.local;
    L.push(f <= 0 ? "El local pasó la meta. Lo lograron entre los dos." : `Al local le faltan ${pesos(f)} para la meta de los dos.`);
  }
  if (otro) {
    const df = n - cumplidos(objetivosDe(otro, d));
    if (df < 0) L.push(`Estás a ${-df === 1 ? "1 objetivo" : `${-df} objetivos`} de alcanzar a ${otro.nombre}. Se puede.`);
    else if (df > 0) L.push("Vas primero en el equipo. Seguí así.");
  }
  return L;
}
