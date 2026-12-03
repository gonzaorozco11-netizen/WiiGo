import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import { recibosDePersona } from "@/lib/misRecibos";
import { EMISOR } from "@/lib/emisor";
import { planillaDeRecibo, type PlanillaPersona } from "@/app/(app)/rrhh/asistencia-actions";
import MisRecibosApp from "@/components/MisRecibosApp";

export const dynamic = "force-dynamic";

// Mis recibos: el sueldo para firmar al cobrar, con la planilla del mes (la
// misma que ve administración) y la cuenta. Cada uno ve solo lo suyo, y una vez
// firmado deja de aparecerle: queda guardado para administración (Gonzalo, 3/12).
export default async function MisRecibosPage() {
  const cookieStore = await cookies();
  const sesion = await readSessionToken(cookieStore.get(SESSION_COOKIE)?.value, process.env.AUTH_SECRET ?? "");
  if (!sesion) redirect("/login");

  const supabase = getSupabaseServerClient();
  const { data: usuario } = await supabase.from("usuarios").select("id_persona, valor_hora").eq("id_usuario", sesion.sub).maybeSingle();
  const idPersona = (usuario?.id_persona as string | null) ?? null;
  const { recibos, faltaSql } = idPersona ? await recibosDePersona(supabase, idPersona) : { recibos: [], faltaSql: false };
  const pendientes = faltaSql ? [] : recibos.filter((r) => !r.firmado);

  const planillas: Record<string, PlanillaPersona | null> = {};
  for (const r of pendientes) planillas[r.idCierre] = await planillaDeRecibo(r.idCierre).catch(() => null);

  return (
    <MisRecibosApp
      pendientes={pendientes}
      planillas={planillas}
      valorHora={Number(usuario?.valor_hora ?? 0) || null}
      faltaSql={faltaSql}
      sinPersona={!idPersona}
      empresa={EMISOR.razonSocial}
    />
  );
}
