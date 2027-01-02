// La oficina de agentes (Gonzalo, 31/12): quién es cada uno. Sin nada de servidor: lo usan
// la pantalla y lib/oficina.ts, que les arma las instrucciones.

export type IdAgente = "ven" | "num" | "ten" | "dis" | "fin" | "cta" | "rrh" | "con";

export type Agente = { id: IdAgente; nombre: string; area: string; hace: string; mide: string; reglas: string[] };

/** En este orden pasa la carpeta. Control va siempre último, antes de Gonzalo. */
export const AGENTES: Agente[] = [
  { id: "ven", nombre: "Facu", area: "Ventas", hace: "Elige qué conviene vender, con stock y ventas reales.", mide: "Si se vende lo que propuso.",
    reglas: ["Solo productos con stock y que no estén por vencer.", "Que vendan todas las marcas, no solo Animalfit."] },
  { id: "num", nombre: "Teo", area: "Números", hace: "Mira los datos y dice a qué apuntar.", mide: "Si lo que recomienda después funciona.",
    reglas: ["Nunca inventar un número: si falta, decir que falta."] },
  { id: "ten", nombre: "Lola", area: "Tendencias", hace: "Mira en Google qué se hizo viral en el rubro y propone la idea.", mide: "Cuántas de sus ideas aprobás.",
    reglas: ["Nada tonto ni motivacional.", "Que sorprenda y se entienda en dos segundos.", "Copiar el formato, nunca el video de otro."] },
  { id: "dis", nombre: "Nina", area: "Diseño", hace: "Arma la pieza: título, texto y foto.", mide: "Cuántas piezas aprobás sin pedir cambios.",
    reglas: ["Textos cortos y simples.", "La foto siempre es la real del producto."] },
  { id: "fin", nombre: "Bruno", area: "Finanzas", hace: "Hace la cuenta: si conviene y cuánto deja.", mide: "Si la cuenta le dio bien.",
    reglas: ["Ningún descuento que deje a WiiGo perdiendo plata."] },
  { id: "cta", nombre: "Inés", area: "Contable", hace: "Revisa impuestos, facturas y que la promo sea clara.", mide: "Problemas pasados por alto: la meta es cero.",
    reglas: ["Las dudas de impuestos las cierra Agustín."] },
  { id: "rrh", nombre: "Carmen", area: "Recursos humanos", hace: "Dice qué tiene que hacer el equipo y quién.", mide: "Cuántas tareas del equipo se hacen.",
    reglas: ["No sacar al operativo del salón.", "El equipo no ve la facturación ni cuánto deja cada producto."] },
  { id: "con", nombre: "Olivia", area: "Control", hace: "Revisa todo, corrige y te lo deja listo.", mide: "Errores que se le escaparon: la meta es cero.",
    reglas: ["Nada sale sin la aprobación de Gonzalo.", "Nunca prometer nada de salud.", "Precio, stock y ortografía, siempre."] },
];

export const RUTA: IdAgente[] = AGENTES.map((a) => a.id);
export const agenteDe = (id: string) => AGENTES.find((a) => a.id === id);

export type Pieza = { titulo: string; texto: string; formato: string; cuando: string | null; idProducto: string | null; producto: string | null; precio: number | null; foto: string | null; /** Las tomas de un reel, en orden. */ guion?: string[]; /** La línea en cursiva debajo del título. */ bajada?: string; /** «¿sabías qué?», «encuesta»… */ etiqueta?: string; /** Fotos del local (lib/oficinaFotos.ts). */ fondos?: string[]; /** La opción que eligió Gonzalo. */ diseno?: number };
export type Paso = { orden: number; agente: IdAgente; aporte: string; ojo: string | null };
export type TareaEquipo = { titulo: string; para: string; cuando: string | null };
export type Tarea = {
  id: string;
  pedido: string;
  estado: "EN_CAMINO" | "PARA_APROBAR" | "APROBADA" | "NO_VA";
  ruta: IdAgente[];
  paso: number;
  pieza: Pieza | null;
  equipo: TareaEquipo[];
  cambios: number;
  error: string | null;
  creado: string;
  pasos: Paso[];
};
export type Leccion = { id: string; agente: IdAgente; texto: string };
export type Oficina = { tareas: Tarea[]; lecciones: Leccion[]; faltaSql: boolean; sinClave: boolean };
