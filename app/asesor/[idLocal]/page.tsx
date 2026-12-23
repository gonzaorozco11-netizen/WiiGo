import { notFound } from "next/navigation";
import {
  getSupabaseServerClient,
  type Local,
  type Producto,
  type Subcategoria,
  type ProfesionalPublico,
  type ConsultorioEnFicha,
  type FormacionProfesional,
  type TrayectoriaProfesional,
  type ConocemeSlide,
  type ProductoPublico,
  type VarianteProductoPublica,
  COLUMNAS_PRODUCTO_PUBLICO,
  COLUMNAS_VARIANTE_PUBLICA,
  COLUMNAS_PROFESIONAL_PUBLICO,
  traerMarcasPublicas,
} from "@/lib/supabase";
import QRCode from "qrcode";
import { fetchContenidoAsesor } from "@/lib/contenidoAsesor";
import { destacadasDelMes } from "@/lib/puntosProfesionales";
import { REDES, leerRedes, textoDeRed } from "@/lib/redesProfesional";
import AsesorApp, { type RedEnFicha } from "@/components/AsesorApp";
import { cargarGondola, soloLoPuesto } from "@/lib/gondola";
import { traerCombos } from "@/lib/combosServidor";
import type { OpinionPaciente } from "@/components/PerfilProfesional";
import { cargarMarcasFabrica, nombresConMarca } from "@/lib/marcaFabrica";
import { deportistasParaAsesor } from "@/lib/deportistas";

export const dynamic = "force-dynamic";

export default async function AsesorPage({ params }: { params: Promise<{ idLocal: string }> }) {
  const { idLocal } = await params;
  const supabase = getSupabaseServerClient();

  const { data: local } = await supabase
    .from("locales")
    .select("*")
    .eq("id_local", idLocal)
    .eq("estado", "ACTIVO")
    .maybeSingle();

  if (!local) notFound();

  const [
    marcasRes,
    productosRes,
    variantesRes,
    subcategoriasRes,
    profesionalesRes,
    fortalezasRes,
    profFortalezasRes,
    profObjetivosRes,
    filminasRes,
    galeriaRes,
    videosRes,
    formacionRes,
    trayectoriaRes,
    contenido,
    miembrosRes,
    consultoriosRes,
    destacadas,
    redesRes,
    gondola,
    opinionesRes,
    marcasFabrica,
    stockRes,
  ] = await Promise.all([
    // Columnas explícitas: con "*" viajaban al navegador el royalty, el fee de
    // ingreso, el plan y el contacto de cada marca. Esta pantalla es pública.
    traerMarcasPublicas(supabase, { soloVisiblesEnAsesor: true }),
    // Sin precio todavía (lo pone la marca y lo aprueba WiiGo) no se muestra.
    // + alérgenos: se muestran abajo de los ingredientes en la ficha (16/11).
    supabase.from("productos").select(`${COLUMNAS_PRODUCTO_PUBLICO},alergenos`).eq("estado", "ACTIVO").eq("visible_asesor", true).gt("precio_venta", 0),
    supabase.from("variantes_producto").select(COLUMNAS_VARIANTE_PUBLICA).eq("estado", "ACTIVO"),
    supabase.from("subcategorias").select("*").eq("estado", "ACTIVA"),
    supabase.from("profesionales").select(COLUMNAS_PROFESIONAL_PUBLICO).eq("estado", "ACTIVO").eq("publicado", true).order("orden", { ascending: true }),
    supabase.from("fortalezas_profesional").select("*").eq("estado", "ACTIVA"),
    supabase.from("profesional_fortalezas").select("id_profesional, id_fortaleza, principal"),
    supabase.from("profesional_objetivos").select("id_profesional, id_objetivo"),
    supabase.from("filminas_profesional").select("*").eq("visible", true).order("orden", { ascending: true }),
    supabase.from("galeria_profesional").select("id_foto, id_profesional, url, publico, orden"),
    supabase.from("videos_profesional").select("id_video, id_profesional, url, titulo"),
    // Por el orden que dejó ella; la ficha después lo ordena por año (los que
    // no tienen año quedan arriba, en este orden).
    supabase.from("formacion_profesional").select("*").eq("publico", true).order("orden", { ascending: true }),
    supabase.from("trayectoria_profesional").select("*").eq("publico", true).order("orden", { ascending: true }),
    fetchContenidoAsesor(supabase),
    // Aparte de la lista: si todavía no se corrió sql/profesionales-consultorios.sql
    // estas dos fallan solas y la pantalla sigue andando como antes.
    supabase
      .from("profesionales")
      .select("id_profesional, id_consultorio")
      .eq("estado", "ACTIVO")
      .eq("publicado", true)
      .not("id_consultorio", "is", null),
    supabase.from("consultorios").select("id_consultorio, nombre, link_reserva, link_reserva_online").eq("estado", "ACTIVO"),
    // Las que llegaron a los pacientes del mes y las 3 primeras del ranking de puntos.
    destacadasDelMes(supabase).catch(() => new Set<string>()),
    // Aparte también: sin sql/profesionales-redes.sql falla sola.
    supabase.from("profesionales").select("id_profesional, redes").eq("estado", "ACTIVO").eq("publicado", true).not("redes", "is", null),
    // Dónde está cada producto en la góndola (sql/gondola.sql). Sin el SQL, no hay botón.
    // Solo lo puesto: lo planificado (lugar elegido, todavía no en la góndola) no se muestra al cliente.
    cargarGondola(supabase, idLocal)
      .then((g) => (g ? soloLoPuesto(g) : g))
      .catch(() => null),
    // Opiniones de pacientes ya aprobadas (sql/profesionales-opiniones.sql). Sin el SQL falla sola.
    supabase.from("opiniones_profesional").select("id_opinion, id_profesional, nombre, detalle, texto, origen").eq("publico", true).order("orden"),
    // «(Entre Nuts)» después del nombre de lo que viene envasado de fábrica (lib/marcaFabrica.ts).
    cargarMarcasFabrica(supabase).catch(() => new Map<string, string>()),
    // Lo que hay en este local: un producto en 0 dice «Sin stock» (Gonzalo, 2026-11-11).
    supabase.from("stock").select("id_variante, cantidad").eq("id_local", idLocal).range(0, 9999),
  ]);

  // Las fichas destacadas (las que más pacientes trajeron este mes y el podio de puntos) van
  // primero; entre ellas y entre las demás se respeta el orden de siempre.
  const profesionales = [...((profesionalesRes.data ?? []) as ProfesionalPublico[])].sort(
    (a, b) => Number(destacadas.has(b.id_profesional)) - Number(destacadas.has(a.id_profesional))
  );
  // Las que comparten consultorio usan su agenda: el botón de turno abre el
  // link del consultorio, y la ficha muestra con quién atiende.
  const consultorioPorProfesional: Record<string, ConsultorioEnFicha> = {};
  if (!miembrosRes.error && !consultoriosRes.error) {
    const miembros = (miembrosRes.data ?? []) as { id_profesional: string; id_consultorio: string }[];
    const consultorioPorId = new Map(
      ((consultoriosRes.data ?? []) as { id_consultorio: string; nombre: string; link_reserva: string | null; link_reserva_online: string | null }[]).map(
        (c) => [c.id_consultorio, c]
      )
    );
    const profesionalPorId = new Map(profesionales.map((p) => [p.id_profesional, p]));
    for (const m of miembros) {
      const consultorio = consultorioPorId.get(m.id_consultorio);
      const profesional = profesionalPorId.get(m.id_profesional);
      if (!consultorio || !profesional) continue;
      if (consultorio.link_reserva) profesional.link_reserva = consultorio.link_reserva;
      if (consultorio.link_reserva_online) profesional.link_reserva_online = consultorio.link_reserva_online;
      consultorioPorProfesional[m.id_profesional] = {
        nombre: consultorio.nombre,
        companeras: miembros
          .filter((o) => o.id_consultorio === m.id_consultorio && o.id_profesional !== m.id_profesional)
          .flatMap((o) => {
            const p = profesionalPorId.get(o.id_profesional);
            return p ? [{ id_profesional: p.id_profesional, nombre: `${p.nombre}${p.apellido ? ` ${p.apellido}` : ""}`, foto: p.foto }] : [];
          }),
      };
    }
  }

  const fortalezaPorId: Record<string, string> = {};
  (fortalezasRes.data ?? []).forEach((f: { id_fortaleza: string; nombre: string }) => {
    fortalezaPorId[f.id_fortaleza] = f.nombre;
  });

  const fortalezasPorProfesional: Record<string, { nombre: string; principal: boolean }[]> = {};
  (profFortalezasRes.data ?? []).forEach((row: { id_profesional: string; id_fortaleza: string; principal: boolean }) => {
    const nombre = fortalezaPorId[row.id_fortaleza];
    if (!nombre) return;
    (fortalezasPorProfesional[row.id_profesional] ??= []).push({ nombre, principal: row.principal });
  });

  const objetivosPorProfesional: Record<string, string[]> = {};
  (profObjetivosRes.data ?? []).forEach((row: { id_profesional: string; id_objetivo: string }) => {
    (objetivosPorProfesional[row.id_profesional] ??= []).push(row.id_objetivo);
  });

  const fotoUrlPorId: Record<string, string> = {};
  (galeriaRes.data ?? []).forEach((f: { id_foto: string; url: string }) => {
    fotoUrlPorId[f.id_foto] = f.url;
  });

  // La galería se ve en la ficha, no solo dentro de "Conóceme": antes una foto
  // subida que no estaba en ninguna filmina no aparecía en ningún lado.
  const idsPublicados = new Set(profesionales.map((p) => p.id_profesional));
  const fotosPorProfesional: Record<string, string[]> = {};
  ((galeriaRes.data ?? []) as { id_profesional: string; url: string; publico: boolean | null; orden: number | null }[])
    .filter((f) => f.publico !== false && idsPublicados.has(f.id_profesional))
    .sort((a, b) => (a.orden ?? 9999) - (b.orden ?? 9999))
    .forEach((f) => (fotosPorProfesional[f.id_profesional] ??= []).push(f.url));

  const videoPorId: Record<string, { url: string; titulo: string }> = {};
  (videosRes.data ?? []).forEach((v: { id_video: string; url: string; titulo: string }) => {
    videoPorId[v.id_video] = { url: v.url, titulo: v.titulo };
  });

  const conocemePorProfesional: Record<string, ConocemeSlide[]> = {};
  (filminasRes.data ?? []).forEach(
    (f: { id_filmina: string; id_profesional: string; tipo: string; titulo: string | null; texto: string | null; id_foto: string | null; id_video: string | null }) => {
      const video = f.id_video ? videoPorId[f.id_video] : null;
      (conocemePorProfesional[f.id_profesional] ??= []).push({
        id_filmina: f.id_filmina,
        tipo: f.tipo as ConocemeSlide["tipo"],
        titulo: f.titulo,
        texto: f.texto,
        fotoUrl: f.id_foto ? (fotoUrlPorId[f.id_foto] ?? null) : null,
        videoUrl: video?.url ?? null,
        videoTitulo: video?.titulo ?? null,
      });
    }
  );

  const formacionPorProfesional: Record<string, FormacionProfesional[]> = {};
  (formacionRes.data ?? []).forEach((f: FormacionProfesional) => {
    (formacionPorProfesional[f.id_profesional] ??= []).push(f);
  });

  // Los sabores/presentaciones que se muestran en la ficha. Se agrupan acá y
  // no en el cliente para no mandarle al tótem variantes de productos que ni
  // siquiera están visibles en el asesor.
  const idsVisibles = new Set((productosRes.data ?? []).map((p: ProductoPublico) => p.id_producto));
  const variantesPorProducto: Record<string, VarianteProductoPublica[]> = {};
  ((variantesRes.data ?? []) as VarianteProductoPublica[]).forEach((v) => {
    if (!idsVisibles.has(v.id_producto)) return;
    (variantesPorProducto[v.id_producto] ??= []).push(v);
  });
  Object.values(variantesPorProducto).forEach((lista) =>
    lista.sort((a, b) => (a.orden ?? 9999) - (b.orden ?? 9999) || a.nombre.localeCompare(b.nombre, "es"))
  );

  // Sin stock en este local: la suma de sus sabores en 0 (o sin fila de stock).
  // Si la consulta falla no se marca nada: mejor sin el aviso que con uno falso.
  let sinStock: string[] = [];
  const hay = new Map<string, number>();
  if (!stockRes.error) {
    const productoDeVariante = new Map(((variantesRes.data ?? []) as VarianteProductoPublica[]).map((v) => [v.id_variante, v.id_producto]));
    for (const s of (stockRes.data ?? []) as { id_variante: string; cantidad: number }[]) {
      const idP = productoDeVariante.get(s.id_variante);
      if (idP) hay.set(idP, (hay.get(idP) ?? 0) + Math.max(0, Number(s.cantidad) || 0));
    }
    sinStock = [...idsVisibles].filter((id) => !((hay.get(id) ?? 0) > 0));
  }

  const trayectoriaPorProfesional: Record<string, TrayectoriaProfesional[]> = {};
  (trayectoriaRes.data ?? []).forEach((t: TrayectoriaProfesional) => {
    (trayectoriaPorProfesional[t.id_profesional] ??= []).push(t);
  });

  // Desde la pantalla no se abren links (el cliente se iría de WiiGo): va el
  // usuario y un QR para escanear con el celular. El QR se arma acá, en SVG,
  // así la pantalla no carga nada más.
  const redesPorProfesional: Record<string, RedEnFicha[]> = {};
  if (!redesRes.error) {
    for (const fila of (redesRes.data ?? []) as { id_profesional: string; redes: unknown }[]) {
      const redes = leerRedes(fila.redes);
      const lista: RedEnFicha[] = [];
      for (const r of REDES) {
        const link = redes[r.clave];
        if (!link) continue;
        const qr = await QRCode.toString(link, { type: "svg", margin: 0, color: { dark: "#2d2d2d", light: "#0000" } }).catch(() => null);
        if (qr) lista.push({ clave: r.clave, nombre: r.nombre, texto: textoDeRed(r.clave, link), qr });
      }
      if (lista.length > 0) redesPorProfesional[fila.id_profesional] = lista;
    }
  }

  const opinionesPorProfesional: Record<string, OpinionPaciente[]> = {};
  if (!opinionesRes.error) {
    for (const o of (opinionesRes.data ?? []) as { id_opinion: string; id_profesional: string; nombre: string | null; detalle: string | null; texto: string; origen: string }[]) {
      // Las que escribió el propio paciente con su link van primero y con el sello.
      const lista = (opinionesPorProfesional[o.id_profesional] ??= []);
      const op = { id: o.id_opinion, nombre: o.nombre, detalle: o.detalle, texto: o.texto, verificada: o.origen === "PACIENTE" };
      if (op.verificada) lista.unshift(op);
      else lista.push(op);
    }
  }

  // Combos (lib/combos.ts): la pantalla los muestra; el descuento lo hace la caja sola.
  // 23/12 (Gonzalo): si a un combo le falta stock de algo, no se muestra (no se puede vender
  // incompleto). Si la consulta de stock falló, se muestran todos, como antes.
  const combos = (await traerCombos(supabase)).filter(
    (c) => stockRes.error || c.grupos.every((g) => g.productos.reduce((a, id) => a + (hay.get(id) ?? 0), 0) >= g.cantidad),
  );

  // Deportistas WiiGo (4/12): los publicados, con un QR a su Instagram armado acá.
  // Sin sql/deportistas.sql devuelve [] y el inicio queda como antes.
  const deportistas = await deportistasParaAsesor(supabase, idsVisibles).catch(() => []);
  const qrPorDeportista: Record<string, string> = {};
  for (const d of deportistas) {
    if (!d.instagram) continue;
    const qr = await QRCode.toString(`https://www.instagram.com/${d.instagram}/`, { type: "svg", margin: 0, color: { dark: "#22301f", light: "#0000" } }).catch(() => null);
    if (qr) qrPorDeportista[d.id_deportista] = qr;
  }

  return (
    <AsesorApp
      deportistas={deportistas}
      qrPorDeportista={qrPorDeportista}
      combos={combos}
      local={local as Local}
      opinionesPorProfesional={opinionesPorProfesional}
      marcas={marcasRes.marcas}
      productos={nombresConMarca((productosRes.data ?? []) as ProductoPublico[], marcasFabrica)}
      variantesPorProducto={variantesPorProducto}
      subcategorias={(subcategoriasRes.data ?? []) as Subcategoria[]}
      profesionales={profesionales}
      consultorioPorProfesional={consultorioPorProfesional}
      fotosPorProfesional={fotosPorProfesional}
      fortalezasPorProfesional={fortalezasPorProfesional}
      objetivosPorProfesional={objetivosPorProfesional}
      conocemePorProfesional={conocemePorProfesional}
      formacionPorProfesional={formacionPorProfesional}
      trayectoriaPorProfesional={trayectoriaPorProfesional}
      redesPorProfesional={redesPorProfesional}
      objetivos={contenido.objetivosGlobales}
      // Solo las preferencias que ya tienen algún producto (16/12: los sellos nuevos
      // —Vegano, Kosher…— aparecen recién cuando el equipo los marca en «Sellos»).
      filtros={contenido.filtrosGlobales.filter((f) => Object.values(contenido.filtrosPorProducto).some((l) => l.includes(f.id_filtro)))}
      fichaPorProducto={contenido.fichaPorProducto}
      objetivosPorProducto={contenido.objetivosPorProducto}
      filtrosPorProducto={contenido.filtrosPorProducto}
      gondola={gondola ?? []}
      sinStock={sinStock}
    />
  );
}
