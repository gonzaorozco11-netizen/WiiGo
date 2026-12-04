import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// Mis recibos se sacó (Gonzalo, 2026-12-04: «no quiero que les figure»). El
// equipo ya no ve sus recibos en el sistema: el recibo se firma al pagar (con
// el dedo en la pantalla de administración) o en papel. Si alguien entra por
// un link viejo, va al inicio. La pantalla vieja quedó en
// components/MisRecibosApp.tsx por si se vuelve a usar.
export default function MisRecibosPage() {
  redirect("/");
}
