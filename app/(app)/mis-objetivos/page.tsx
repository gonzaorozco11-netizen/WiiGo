import { redirect } from "next/navigation";
import { getSupabaseServerClient } from "@/lib/supabase";
import { obtenerSesionConPantallas } from "@/lib/roles";
import { fechaHoraArgentina } from "@/lib/horarios";
import { FALTA_SQL_OBJETIVOS, datosDelMes, eventosDe, festejosDe, tareasDeHoy, visibleDesde } from "@/lib/objetivosDatos";
import { elegirRecos, productosParaOfrecer } from "@/lib/objetivosProductos";
import { textoFestejo } from "@/lib/objetivosTextos";
import type { Recos } from "@/lib/objetivosMes";
import MisObjetivosApp, { type Contacto } from "@/components/MisObjetivosApp";
import PantallaBloqueada from "@/components/PantallaBloqueada";

// Mis objetivos del mes (Gonzalo, 31/12). Los chicos ven lo suyo cuando Gonzalo lo publica;
// él los ve siempre, a los dos. Las metas y las reglas: lib/objetivosMes.ts.
export const dynamic = "force-dynamic";

export default async function MisObjetivosPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sesion = await obtenerSesionConPantallas();
  if (!sesion) redirect("/login");
  const supabase = getSupabaseServerClient();
  const admin = sesion.rol === "admin";
  const visible = await visibleDesde(supabase);
  if (!admin && !visible) return <PantallaBloqueada />;

  const { mes, whatsapp, resena } = await searchParams;
  const [datos, productos] = await Promise.all([datosDelMes(supabase, visible, typeof mes === "string" ? mes : undefined), productosParaOfrecer(supabase).catch(() => [])]);
  if (!datos) return <p className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">Todavía no hay objetivos cargados.</p>;
  const yo = datos.personas.find((p) => p.idUsuario === sesion.idUsuario) ?? null;
  if (!admin && !yo) return <PantallaBloqueada />;

  const ven = admin ? datos.personas : [yo!];
  const { data: nombres } = await supabase.from("usuarios").select("id_usuario, nombre").in("id_usuario", ven.map((p) => p.idUsuario));
  const recos: Record<string, Recos> = {};
  if (productos.length) datos.personas.forEach((p, i) => ven.includes(p) && (recos[p.idUsuario] = elegirRecos(productos, p, i)));
  const tareas = Object.fromEntries(
    await Promise.all(ven.map(async (p) => [p.idUsuario, await tareasDeHoy(supabase, p.idUsuario, (nombres ?? []).find((n) => n.id_usuario === p.idUsuario)?.nombre ?? "").catch(() => [])] as const))
  );

  const eventos = yo ? await eventosDe(supabase, yo.idUsuario, datos.mes) : null;
  // Sin la tabla no se puede anotar qué se festejó: se repetiría cada vez.
  const festejos = yo && eventos && !eventos.faltaSql && !datos.sinPremios ? festejosDe(yo, datos, eventos.logros).map((f) => textoFestejo(f, yo, datos)) : [];

  let duenio = null;
  if (admin) {
    const { data, error } = await supabase.from("contactos_whatsapp").select("id_contacto, nombre, telefono, interes, usuario, acepto_en").is("baja_en", null).order("acepto_en", { ascending: false }).limit(500);
    const contactos: Contacto[] = (data ?? []).map((c) => ({ id: c.id_contacto, nombre: c.nombre, telefono: c.telefono, interes: c.interes, usuario: c.usuario, fecha: fechaHoraArgentina(c.acepto_en).fecha.split("-").reverse().slice(0, 2).join("/") }));
    duenio = { visible: !!visible, faltaSql: error ? FALTA_SQL_OBJETIVOS : null, contactos };
  }
  return (
    <MisObjetivosApp
      datos={datos}
      yo={yo?.idUsuario ?? null}
      recos={recos}
      tareas={tareas}
      festejos={festejos}
      felicitoHoy={eventos?.felicitoHoy ?? false}
      meFelicito={!!eventos?.meFelicito}
      duenio={duenio}
      abrirWhatsapp={!!yo && whatsapp === "1"}
      abrirResena={!!yo && resena === "1"}
    />
  );
}
