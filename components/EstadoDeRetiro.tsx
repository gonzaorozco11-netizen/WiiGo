import type { Retiro } from "@/lib/retiros";

/** En qué anda un retiro sin cobrar, dicho igual para la marca y para Gonzalo. */
export default function EstadoDeRetiro({ r }: { r: Retiro }) {
  const [texto, color] =
    r.estado === "ENTREGADO"
      ? r.publico
        ? ["Ya publicó", "bg-[#2d2d2d] text-white"]
        : ["Ya retiró", "bg-[#dff0e2] text-[#1c6b3c]"]
      : r.estado === "DEVUELTO"
        ? ["Volvió a la góndola", "bg-neutral-100 text-neutral-700"]
        : r.estado === "CANCELADO"
          ? ["Cancelado", "bg-neutral-100 text-neutral-700"]
          : r.estado === "APARTADO"
            ? r.cancelado || r.vencido
              ? [r.cancelado ? "Cancelado, vuelve a la góndola" : "No vino, vuelve a la góndola", "bg-neutral-100 text-neutral-700"]
              : ["Apartado, esperando que venga", "bg-[#fdf0d2] text-[#7a4d00]"]
            : r.vencido
              ? ["No vino", "bg-neutral-100 text-neutral-700"]
              : ["Habilitado", "bg-[#fdf0d2] text-[#7a4d00]"];
  return <span className={`rounded-full px-3 py-1 text-sm font-bold ${color}`}>{texto}</span>;
}
