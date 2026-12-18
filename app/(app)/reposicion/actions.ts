"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getSupabaseServerClient } from "@/lib/supabase";
import { friendlyDbError } from "@/lib/errors";
import { SESSION_COOKIE, readSessionToken } from "@/lib/session";
import {
  estaAbierta,
  estadoSegunRecibido,
  PENDIENTE,
  PROPUESTA,
  RECHAZADA,
  RECIBIDA,
  type OrigenOrden,
} from "@/lib/estadosOrden";
import {
  guardarRemito,
  subirFotoDiferencia as subirFoto,
  BUCKET_COMPROBANTES,
} from "@/lib/remitoRecepcion";
import {
  coberturaDeMarca,
  sugerirReposicion,
  SEMANAS_COBERTURA,
  type SugerenciaVariante,
} from "@/lib/reposicionSugerida";
import { esMotivoValido, esResolucionValida } from "@/lib/recepcionDiferencias";

async function usuarioActual() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token, process.env.AUTH_SECRET ?? "");
  return session?.nombre ?? null;
}

// ===================== MERCADERÍA A DEVOLVER A LA MARCA =====================
//
// Lo que un cliente devolvió fallado, vencido o abierto no vuelve a la
// góndola (ver registrarDevolucion en ventas/actions.ts): queda apartado en
// el local. Sin una lista, esa pila crece en el depósito y nadie se acuerda
// de qué había que devolverle a quién — y esa merma la termina comiendo
// WiiGo cuando en realidad es de la marca.
//
// Son DOS pilas y una sola lista. La otra es lo que llegó de más y
// administración decidió que la marca retire. Es el mismo momento y la misma
// persona —viene el repartidor, recibís lo nuevo y le entregás lo que se
// vuelve— así que separarlas en dos pantallas garantiza que una de las dos se
// olvide. Lo único que cambia es por qué se devuelve, y eso se dice en la fila.

export type MercaderiaADevolver = {
  idDetalleDev: string;
  idMarca: string | null;
  marca: string;
  producto: string;
  cantidad: number;
  fecha: string;
  motivo: string;
  numeroVenta: number | null;
  /**
   * De dónde sale. Decide qué tabla se marca al entregarla, y el prefijo del
   * id la lleva consigo para que la pantalla no tenga que acordarse.
   */
  origen: "DEVOLUCION_CLIENTE" | "EXCEDENTE" | "VENCIDO";
};

/** Prefijos de `idDetalleDev` según de qué tabla salió la fila. */
const PREFIJO_DEVOLUCION = "dev:";
const PREFIJO_EXCEDENTE = "exc:";
const PREFIJO_VENCIDO = "ven:";
/** Lo pone darDeBajaVencido en el detalle de la merma: así se sabe que la marca lo retira. */
const MARCA_RETIRA = "para que la marca lo retire";

export async function mercaderiaParaDevolverAMarca(): Promise<MercaderiaADevolver[]> {
  const [deClientes, excedentes, vencidos] = await Promise.all([
    devolucionesDeClientes(),
    excedentesADevolver(),
    mermasVencidasADevolver(),
  ]);
  // Lo más viejo primero: es lo que lleva más tiempo ocupando depósito.
  return [...deClientes, ...excedentes, ...vencidos].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/**
 * Lo vencido que se dio de baja desde «Por vencer» y es de una marca (18/12).
 * Ya no está en el stock, pero está apartado hasta que la marca se lo lleve.
 * Sin sql/mermas-devolver-marca.sql todavía no aparece (no rompe la pantalla).
 */
async function mermasVencidasADevolver(): Promise<MercaderiaADevolver[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("mermas")
    .select("id_merma, id_variante, cantidad, fecha, detalle, variantes_producto(nombre, productos(nombre, id_marca, marcas(nombre)))")
    .eq("motivo", "VENCIMIENTO")
    .ilike("detalle", `%${MARCA_RETIRA}%`)
    .is("devuelto_a_marca_el", null)
    .limit(300);
  if (error || !data) return [];
  type V = { nombre: string | null; productos: { nombre: string; id_marca: string | null; marcas: { nombre: string } | null } | null } | null;
  return data
    .map((m) => {
      const v = m.variantes_producto as unknown as V;
      const prod = v?.productos;
      const marca = prod?.marcas?.nombre ?? "Sin marca";
      const sabor = v?.nombre && v.nombre !== "Único" ? ` — ${v.nombre}` : "";
      return {
        idDetalleDev: `${PREFIJO_VENCIDO}${m.id_merma as string}`,
        idMarca: prod?.id_marca ?? null,
        marca,
        producto: `${prod?.nombre ?? "Producto"}${sabor}`,
        cantidad: Number(m.cantidad) || 0,
        fecha: (m.fecha as string) ?? "",
        motivo: ((m.detalle as string) ?? "Vencido").replace(` — ${MARCA_RETIRA}`, ""),
        numeroVenta: null,
        origen: "VENCIDO" as const,
      };
    })
    // Lo de WiiGo se tira: no hay a quién devolvérselo.
    .filter((x) => !/wiigo/i.test(x.marca));
}

async function devolucionesDeClientes(): Promise<MercaderiaADevolver[]> {
  const supabase = getSupabaseServerClient();

  const { data: devoluciones } = await supabase
    .from("devoluciones")
    .select("id_devolucion, fecha, motivo, id_venta")
    .eq("destino", "NO_VUELVE")
    .order("fecha", { ascending: true })
    .limit(300);
  if (!devoluciones || devoluciones.length === 0) return [];

  const { data: renglones } = await supabase
    .from("detalle_devoluciones")
    .select("id_detalle_dev, id_devolucion, id_variante, id_marca, cantidad")
    .in(
      "id_devolucion",
      devoluciones.map((d) => d.id_devolucion as string)
    )
    .is("devuelto_a_marca_el", null);
  if (!renglones || renglones.length === 0) return [];

  const devPorId = new Map(devoluciones.map((d) => [d.id_devolucion as string, d]));

  const idsVariante = [...new Set(renglones.map((r) => r.id_variante as string))];
  const { data: variantes } = await supabase
    .from("variantes_producto")
    .select("id_variante, id_producto, nombre")
    .in("id_variante", idsVariante);
  const varPorId = new Map((variantes ?? []).map((v) => [v.id_variante as string, v]));
  const idsProducto = [...new Set((variantes ?? []).map((v) => v.id_producto as string))];
  const { data: productos } = idsProducto.length
    ? await supabase.from("productos").select("id_producto, nombre").in("id_producto", idsProducto)
    : { data: [] };
  const prodPorId = new Map((productos ?? []).map((p) => [p.id_producto as string, p.nombre as string]));

  const idsMarca = [...new Set(renglones.map((r) => r.id_marca as string).filter(Boolean))];
  const { data: marcas } = idsMarca.length
    ? await supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca)
    : { data: [] };
  const marcaPorId = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));

  const idsVenta = [...new Set(devoluciones.map((d) => d.id_venta as string))];
  const { data: ventas } = await supabase.from("ventas").select("id_venta, numero").in("id_venta", idsVenta);
  const numeroPorVenta = new Map((ventas ?? []).map((v) => [v.id_venta as string, v.numero as number]));

  return renglones.map((r) => {
    const dev = devPorId.get(r.id_devolucion as string);
    const v = varPorId.get(r.id_variante as string);
    const nombreProd = v ? prodPorId.get(v.id_producto as string) ?? "Producto" : "Producto";
    const nombreVar = v && v.nombre !== "Único" ? ` — ${v.nombre}` : "";
    return {
      idDetalleDev: `${PREFIJO_DEVOLUCION}${r.id_detalle_dev as string}`,
      idMarca: (r.id_marca as string | null) ?? null,
      marca: r.id_marca ? marcaPorId.get(r.id_marca as string) ?? "Sin marca" : "Sin marca",
      producto: `${nombreProd}${nombreVar}`,
      cantidad: (r.cantidad as number) ?? 0,
      fecha: (dev?.fecha as string) ?? "",
      motivo: (dev?.motivo as string) ?? "",
      numeroVenta: dev ? numeroPorVenta.get(dev.id_venta as string) ?? null : null,
      origen: "DEVOLUCION_CLIENTE",
    };
  });
}

/**
 * Lo que llegó de más y administración decidió que la marca retire.
 *
 * Es la otra mitad de la misma pila. Sin esto, "que las retire" era una
 * decisión sin consecuencia: quedaba anotada en la base y nadie en el
 * mostrador se enteraba nunca de que había algo para entregar.
 */
async function excedentesADevolver(): Promise<MercaderiaADevolver[]> {
  const supabase = getSupabaseServerClient();

  const { data, error } = await supabase
    .from("detalle_recepciones")
    .select("id_detalle_recepcion, id_recepcion, id_variante, diferencia")
    .eq("resolucion_excedente", "A_DEVOLVER")
    .is("devuelto_el", null)
    .limit(300);
  // Sin las columnas creadas todavía no hay excedentes que devolver: la lista
  // sale con lo de clientes nada más, en vez de romper la pantalla entera.
  if (error || !data || data.length === 0) return [];

  const idsRecepcion = [...new Set(data.map((d) => d.id_recepcion as string))];
  const idsVariante = [...new Set(data.map((d) => d.id_variante as string))];

  const [{ data: recepciones }, { data: variantes }] = await Promise.all([
    supabase.from("recepciones").select("id_recepcion, fecha, id_marca").in("id_recepcion", idsRecepcion),
    supabase
      .from("variantes_producto")
      .select("id_variante, nombre, productos(nombre)")
      .in("id_variante", idsVariante),
  ]);

  const idsMarca = [...new Set((recepciones ?? []).map((r) => r.id_marca as string).filter(Boolean))];
  const { data: marcas } = idsMarca.length
    ? await supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca)
    : { data: [] as Record<string, unknown>[] };

  const marcaPorId = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
  const recepcionPorId = new Map((recepciones ?? []).map((r) => [r.id_recepcion as string, r]));
  const nombrePorVariante = new Map(
    (variantes ?? []).map((v) => {
      const prod = ((v.productos as { nombre?: string } | null)?.nombre as string) ?? "Producto";
      const vari = (v.nombre as string) ?? "";
      return [v.id_variante as string, vari && vari !== "Único" ? `${prod} — ${vari}` : prod];
    })
  );

  return data.map((d) => {
    const r = recepcionPorId.get(d.id_recepcion as string);
    const idMarca = (r?.id_marca as string | null) ?? null;
    return {
      idDetalleDev: `${PREFIJO_EXCEDENTE}${d.id_detalle_recepcion as string}`,
      idMarca,
      marca: idMarca ? marcaPorId.get(idMarca) ?? "Sin marca" : "Sin marca",
      producto: nombrePorVariante.get(d.id_variante as string) ?? "Producto",
      cantidad: (d.diferencia as number) ?? 0,
      fecha: (r?.fecha as string) ?? "",
      motivo: "Llegó de más en un envío",
      numeroVenta: null,
      origen: "EXCEDENTE",
    };
  });
}

/**
 * Se le entregó a la marca. Queda quién y cuándo, como todo lo demás.
 *
 * Los ids vienen prefijados porque la lista junta dos tablas: `dev:` son
 * devoluciones de clientes y `exc:` excedentes de una recepción. Se reparten
 * acá en vez de pedirle a la pantalla que lleve la cuenta.
 */
export async function marcarDevueltaAMarca(ids: string[]): Promise<{ error: string | null }> {
  if (ids.length === 0) return { error: "No hay nada seleccionado." };
  try {
    const supabase = getSupabaseServerClient();
    const usuario = await usuarioActual();
    const ahora = new Date().toISOString();

    const deClientes = ids
      .filter((i) => i.startsWith(PREFIJO_DEVOLUCION))
      .map((i) => i.slice(PREFIJO_DEVOLUCION.length));
    const excedentes = ids
      .filter((i) => i.startsWith(PREFIJO_EXCEDENTE))
      .map((i) => i.slice(PREFIJO_EXCEDENTE.length));

    if (deClientes.length > 0) {
      const { error } = await supabase
        .from("detalle_devoluciones")
        .update({ devuelto_a_marca_el: ahora, devuelto_a_marca_por: usuario })
        .in("id_detalle_dev", deClientes)
        // Que siga pendiente: si dos personas la entregan a la vez, no se
        // pisa la firma de quien lo hizo primero.
        .is("devuelto_a_marca_el", null);
      if (error) return { error: friendlyDbError(error) };
    }

    if (excedentes.length > 0) {
      const { error } = await supabase
        .from("detalle_recepciones")
        .update({ devuelto_el: ahora, devuelto_por: usuario })
        .in("id_detalle_recepcion", excedentes)
        .is("devuelto_el", null);
      if (error) return { error: friendlyDbError(error) };
    }

    const vencidos = ids
      .filter((i) => i.startsWith(PREFIJO_VENCIDO))
      .map((i) => i.slice(PREFIJO_VENCIDO.length));
    if (vencidos.length > 0) {
      const { error } = await supabase
        .from("mermas")
        .update({ devuelto_a_marca_el: ahora, devuelto_a_marca_por: usuario })
        .in("id_merma", vencidos)
        .is("devuelto_a_marca_el", null);
      if (error) return { error: friendlyDbError(error) };
    }

    // Estas acciones se llaman desde Compras: /reposicion ya solo redirige.
    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    // La marca lo ve en Mis envíos: pasa de "a devolver" a "ya lo retiraste".
    revalidatePath("/portal/reponer");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar la entrega" };
  }
}

// Next.js redacta en producción el mensaje de un Error tirado desde una
// Server Action (queda solo un digest genérico en el navegador) — por eso
// estas funciones no throwean para errores esperables: devuelven { error }.
/**
 * Qué pedirle a una marca, según lo que de verdad se vendió.
 *
 * La cuenta vive en lib/reposicionSugerida.ts. Esto solo la expone a la
 * pantalla que arma la orden: lo que devuelve precarga los renglones y
 * administración los revisa antes de mandar nada.
 */
export async function sugerenciaDeReposicion(
  idMarca: string,
  idLocal: string
): Promise<{ filas: SugerenciaVariante[]; semanasCobertura: number }> {
  if (!idMarca || !idLocal) return { filas: [], semanasCobertura: SEMANAS_COBERTURA };
  const supabase = getSupabaseServerClient();
  // La cobertura viaja con el resultado para que la pantalla diga la de ESTA
  // marca y no un número fijo que puede no ser el que se uso.
  const semanasCobertura = await coberturaDeMarca(supabase, idMarca);
  const mapa = await sugerirReposicion(supabase, { idMarca, idLocal, semanasCobertura });
  return { filas: [...mapa.values()], semanasCobertura };
}

/**
 * Mete la orden y su detalle. Lo comparten las tres puertas por las que puede
 * nacer: la que arma administración, la que propone la marca y la que se
 * abre cuando llega mercadería sin pedido.
 *
 * `origen` se intenta y si la columna no existe se reintenta sin ella, igual
 * que con `marcas.orden`: así la pantalla anda aunque todavía no se haya
 * corrido sql/reposicion-propuesta.sql, nada más que sin distinguir de dónde
 * salió cada orden.
 */
async function insertarOrden(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  datos: {
    idMarca: string;
    idLocal: string;
    estado: string;
    origen: OrigenOrden;
    items: { idVariante: string; cantidad: number }[];
    observaciones: string;
  }
): Promise<{ error: string | null; idOrden?: string }> {
  const totalUnidades = datos.items.reduce((acc, i) => acc + i.cantidad, 0);
  const base = {
    id_marca: datos.idMarca,
    id_local: datos.idLocal,
    estado: datos.estado,
    total_unidades: totalUnidades,
    observaciones: datos.observaciones || null,
  };

  let orden: { id_orden: string } | null = null;
  const conOrigen = await supabase
    .from("ordenes_reposicion")
    .insert({ ...base, origen: datos.origen })
    .select("id_orden")
    .single();

  if (conOrigen.error) {
    if (!esColumnaQueFalta(conOrigen.error)) return { error: friendlyDbError(conOrigen.error) };
    const sinOrigen = await supabase
      .from("ordenes_reposicion")
      .insert(base)
      .select("id_orden")
      .single();
    if (sinOrigen.error) return { error: friendlyDbError(sinOrigen.error) };
    orden = sinOrigen.data as { id_orden: string };
  } else {
    orden = conOrigen.data as { id_orden: string };
  }

  const filas = datos.items.map((i) => ({
    id_orden: orden.id_orden,
    id_variante: i.idVariante,
    cantidad_solicitada: i.cantidad,
    cantidad_recibida: 0,
  }));
  const { error: errorDetalle } = await supabase.from("detalle_reposicion").insert(filas);
  if (errorDetalle) return { error: friendlyDbError(errorDetalle) };

  return { error: null, idOrden: orden.id_orden };
}

/** La columna no existe todavía: falta correr el SQL. */
function esColumnaQueFalta(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" || error.code === "PGRST204";
}

export async function crearOrden(
  idMarca: string,
  idLocal: string,
  items: { idVariante: string; cantidad: number }[],
  observaciones: string
): Promise<{ error: string | null }> {
  const validos = items.filter((i) => i.cantidad > 0);
  if (validos.length === 0) return { error: "Agregá al menos un producto con cantidad mayor a 0" };

  try {
    const supabase = getSupabaseServerClient();
    const r = await insertarOrden(supabase, {
      idMarca,
      idLocal,
      estado: PENDIENTE,
      origen: "WIIGO",
      items: validos,
      observaciones,
    });
    if (r.error) return { error: r.error };

    // Estas acciones se llaman desde Compras: /reposicion ya solo redirige.
    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo crear la orden" };
  }
}

export type PropuestaPendiente = {
  idOrden: string;
  origen: OrigenOrden;
  marca: string;
  local: string;
  fecha: string;
  observaciones: string | null;
  items: {
    idDetalle: string;
    idVariante: string;
    producto: string;
    cantidad: number;
    /** Lo que hay hoy en ese local, para decidir con la góndola adelante. */
    stock: number;
  }[];
};

/**
 * Lo que espera que administración decida.
 *
 * Devuelve lista vacía —y no un error— si la columna `origen` todavía no
 * existe: antes de correr sql/reposicion-propuesta.sql no hay ninguna
 * propuesta posible, así que no hay nada que mostrar.
 */
export async function propuestasPendientes(): Promise<PropuestaPendiente[]> {
  const supabase = getSupabaseServerClient();

  const { data: ordenes, error } = await supabase
    .from("ordenes_reposicion")
    .select("id_orden, id_marca, id_local, fecha, observaciones, origen")
    .eq("estado", PROPUESTA)
    .order("fecha", { ascending: true });
  if (error || !ordenes || ordenes.length === 0) return [];

  const idsOrden = ordenes.map((o) => o.id_orden as string);
  const idsMarca = [...new Set(ordenes.map((o) => o.id_marca as string).filter(Boolean))];
  const idsLocal = [...new Set(ordenes.map((o) => o.id_local as string).filter(Boolean))];

  const [{ data: detalles }, { data: marcas }, { data: locales }] = await Promise.all([
    supabase
      .from("detalle_reposicion")
      .select("id_detalle, id_orden, id_variante, cantidad_solicitada")
      .in("id_orden", idsOrden),
    idsMarca.length
      ? supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca)
      : Promise.resolve({ data: [] }),
    idsLocal.length
      ? supabase.from("locales").select("id_local, nombre").in("id_local", idsLocal)
      : Promise.resolve({ data: [] }),
  ]);

  const idsVariante = [...new Set((detalles ?? []).map((d) => d.id_variante as string))];
  const [{ data: variantes }, { data: stock }] = await Promise.all([
    idsVariante.length
      ? supabase
          .from("variantes_producto")
          .select("id_variante, id_producto, nombre")
          .in("id_variante", idsVariante)
      : Promise.resolve({ data: [] }),
    idsVariante.length
      ? supabase.from("stock").select("id_variante, id_local, cantidad").in("id_variante", idsVariante)
      : Promise.resolve({ data: [] }),
  ]);

  const idsProducto = [...new Set((variantes ?? []).map((v) => v.id_producto as string))];
  const { data: productos } = idsProducto.length
    ? await supabase.from("productos").select("id_producto, nombre").in("id_producto", idsProducto)
    : { data: [] };

  const nombreProducto = new Map((productos ?? []).map((p) => [p.id_producto as string, p.nombre as string]));
  const infoVariante = new Map(
    (variantes ?? []).map((v) => [
      v.id_variante as string,
      {
        producto: nombreProducto.get(v.id_producto as string) ?? "Producto",
        variante: (v.nombre as string) ?? "",
      },
    ])
  );
  const nombreMarca = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
  const nombreLocal = new Map((locales ?? []).map((l) => [l.id_local as string, l.nombre as string]));
  const stockPorClave = new Map(
    (stock ?? []).map((s) => [`${s.id_variante}_${s.id_local}`, (s.cantidad as number) ?? 0])
  );

  return ordenes.map((o) => {
    const idOrden = o.id_orden as string;
    const idLocal = o.id_local as string;
    return {
      idOrden,
      origen: ((o.origen as OrigenOrden) ?? "MARCA") as OrigenOrden,
      marca: nombreMarca.get(o.id_marca as string) ?? "Marca",
      local: nombreLocal.get(idLocal) ?? "Local",
      fecha: (o.fecha as string) ?? "",
      observaciones: (o.observaciones as string) ?? null,
      items: (detalles ?? [])
        .filter((d) => d.id_orden === idOrden)
        .map((d) => {
          const idVariante = d.id_variante as string;
          const info = infoVariante.get(idVariante);
          const nombre = info
            ? info.variante && info.variante !== "Único"
              ? `${info.producto} — ${info.variante}`
              : info.producto
            : "Producto";
          return {
            idDetalle: d.id_detalle as string,
            idVariante,
            producto: nombre,
            cantidad: (d.cantidad_solicitada as number) ?? 0,
            stock: stockPorClave.get(`${idVariante}_${idLocal}`) ?? 0,
          };
        }),
    };
  });
}

/**
 * Llegó mercadería que nadie pidió.
 *
 * El operativo la tiene adelante: no sirve decirle "no la recibas". Lo que
 * hace falta es que quede registrada —qué, cuánto, de quién, con el remito—
 * y que NO entre a la venta hasta que administración la acepte.
 *
 * Por eso abre una orden en PROPUESTA y no toca el stock. La mercadería está
 * físicamente en el depósito pero no en la góndola, que es exactamente donde
 * tiene que estar mientras se decide. Al aprobarla pasa a PENDIENTE y se
 * recepciona por el circuito de siempre.
 */
export async function registrarLlegadaSinOrden(
  idMarca: string,
  idLocal: string,
  items: { idVariante: string; cantidad: number }[],
  observaciones: string,
  /** El remito que trajo el flete. Es el único papel que va a existir. */
  comprobante?: File | null
): Promise<{ error: string | null; aviso?: string }> {
  const validos = items.filter((i) => i.cantidad > 0);
  if (validos.length === 0) return { error: "Cargá al menos un producto con cantidad mayor a 0" };
  if (!idMarca || !idLocal) return { error: "Elegí de qué marca es y a qué local llegó" };

  try {
    const supabase = getSupabaseServerClient();
    const usuario = await usuarioActual();
    const nota = [`Llegó sin pedido. Lo recibió ${usuario ?? "el local"}.`, observaciones]
      .filter(Boolean)
      .join(" ");

    const r = await insertarOrden(supabase, {
      idMarca,
      idLocal,
      estado: PROPUESTA,
      origen: "SIN_PEDIDO",
      items: validos,
      observaciones: nota,
    });
    if (r.error) return { error: r.error };

    // Al final y sin frenar nada: si el remito no se puede guardar, la llegada
    // igual quedó registrada. Lo contrario —perder el registro de un bulto
    // porque falló una subida— es mucho peor.
    const aviso = r.idOrden
      ? await guardarRemito(supabase, "ordenes_reposicion", r.idOrden, comprobante)
      : undefined;

    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    return { error: null, aviso };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar la llegada" };
  }
}

/**
 * Administración acepta una propuesta. Hace dos cosas distintas según de
 * dónde salió, porque son dos situaciones distintas:
 *
 *   SIN_PEDIDO — la mercadería YA está en el depósito y el operativo ya la
 *     contó al cargarla. Entra al stock de una. Mandarla de vuelta a
 *     Recepción sería contar dos veces lo mismo.
 *
 *   MARCA — todavía no salió de la marca. Pasa a PENDIENTE y queda en
 *     Recepción esperando la entrega, como cualquier orden.
 *
 * Las cantidades se pueden ajustar antes: si la marca mandó 20 y se le
 * aceptan 12, se aprueba por 12 y las otras 8 vuelven.
 */
export async function aprobarPropuesta(
  idOrden: string,
  ajustes?: { idDetalle: string; cantidad: number }[]
): Promise<{ error: string | null; aviso?: string }> {
  try {
    const supabase = getSupabaseServerClient();

    // `origen` puede no existir todavía: sin él se trata como propuesta de
    // marca, que es el camino conservador (no toca el stock).
    let origen: OrigenOrden = "MARCA";
    let orden: { estado?: unknown; id_local?: unknown; id_marca?: unknown } | null = null;

    const conOrigen = await supabase
      .from("ordenes_reposicion")
      .select("estado, id_local, id_marca, origen")
      .eq("id_orden", idOrden)
      .maybeSingle();
    if (conOrigen.error && !esColumnaQueFalta(conOrigen.error)) {
      return { error: friendlyDbError(conOrigen.error) };
    }
    if (conOrigen.error) {
      const sin = await supabase
        .from("ordenes_reposicion")
        .select("estado, id_local, id_marca")
        .eq("id_orden", idOrden)
        .maybeSingle();
      if (sin.error) return { error: friendlyDbError(sin.error) };
      orden = sin.data;
    } else {
      orden = conOrigen.data;
      origen = ((conOrigen.data?.origen as OrigenOrden) ?? "MARCA") as OrigenOrden;
    }

    if (!orden) return { error: "No se encontró la orden" };
    if (orden.estado !== PROPUESTA) return { error: "Esta orden ya fue resuelta." };

    for (const a of ajustes ?? []) {
      if (a.cantidad < 0) return { error: "No se puede aprobar una cantidad negativa." };
      const { error } = await supabase
        .from("detalle_reposicion")
        .update({ cantidad_solicitada: a.cantidad })
        .eq("id_detalle", a.idDetalle);
      if (error) return { error: friendlyDbError(error) };
    }

    // Los totales se releen de la base y no de lo que mandó la pantalla: si
    // se ajustaron cantidades, lo de la cabecera quedó viejo.
    const { data: renglones } = await supabase
      .from("detalle_reposicion")
      .select("id_detalle, id_variante, cantidad_solicitada")
      .eq("id_orden", idOrden);
    const lineas = renglones ?? [];
    const total = lineas.reduce((a, r) => a + ((r.cantidad_solicitada as number) ?? 0), 0);
    if (total <= 0) return { error: "No se puede aprobar sin unidades. Rechazala." };

    const usuario = await usuarioActual();
    const idLocal = orden.id_local as string;

    if (origen === "SIN_PEDIDO") {
      const r = await entrarAlStock(supabase, {
        idOrden,
        idMarca: orden.id_marca as string,
        idLocal,
        usuario,
        lineas: lineas.map((l) => ({
          idDetalle: l.id_detalle as string,
          idVariante: l.id_variante as string,
          cantidad: (l.cantidad_solicitada as number) ?? 0,
        })),
      });
      if (r.error) return { error: r.error };
    }

    const estadoFinal = origen === "SIN_PEDIDO" ? RECIBIDA : PENDIENTE;
    const ahora = new Date().toISOString();
    const cambios: Record<string, unknown> = { estado: estadoFinal, total_unidades: total };

    // Aprobar una propuesta de marca la deja EN RECEPCIÓN, no en Órdenes.
    //
    // `enviada_el` es lo único que separa las dos primeras etapas de Compras:
    // vacío = "falta emitirla", cargado = "esperando que llegue". Una orden
    // que armó WiiGo tiene que pasar por la primera porque alguien se la
    // manda al proveedor. Una que propuso la marca no: aprobarla ES el acto
    // que faltaba, y después la manda ella.
    //
    // Sin esto la orden aprobada caía en Órdenes de compra con un botón
    // "Enviar a la marca" para avisarle de un envío que ella misma propuso —
    // y el mensaje de la aprobación ya prometía "queda en Recepción".
    //
    // El nombre que queda es el de la marca y no el de quien aprueba, igual
    // que cuando entra sola desde el portal: lo mandó ella.
    let comoEnviada: Record<string, unknown> = {};
    if (origen === "MARCA") {
      const { data: m } = await supabase
        .from("marcas")
        .select("nombre")
        .eq("id_marca", orden.id_marca as string)
        .maybeSingle();
      comoEnviada = { enviada_el: ahora, enviada_por: (m?.nombre as string) ?? usuario };
    }

    const sello = { aprobada_por: usuario, aprobada_el: ahora };
    // De más completo a más pelado: si falta una columna opcional se cae al
    // intento siguiente en vez de dejar la propuesta sin resolver.
    const intentos = [
      { ...cambios, ...sello, ...comoEnviada },
      { ...cambios, ...comoEnviada },
      { ...cambios, ...sello },
      cambios,
    ];
    let guardado = false;
    for (const payload of intentos) {
      const { error } = await supabase
        .from("ordenes_reposicion")
        .update(payload)
        .eq("id_orden", idOrden);
      if (!error) {
        guardado = true;
        break;
      }
      if (!esColumnaQueFalta(error)) return { error: friendlyDbError(error) };
    }
    if (!guardado) return { error: "No se pudo guardar la aprobación." };

    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    revalidatePath("/stock");
    return {
      error: null,
      aviso:
        origen === "SIN_PEDIDO"
          ? `${total} unidades entraron al stock. Ya se pueden vender.`
          : `Aprobada por ${total} unidades. Queda en Recepción esperando la entrega.`,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo aprobar" };
  }
}

/**
 * Mete al stock lo que llegó sin pedido, con su recepción y sus movimientos.
 *
 * Deja el mismo rastro que una recepción normal —quién, cuándo, cuánto— para
 * que la mercadería no aparezca en el stock sin explicación. La diferencia es
 * que no hubo nada que comparar: lo solicitado ES lo que llegó, así que todos
 * los renglones cierran en COMPLETA.
 */
async function entrarAlStock(
  supabase: ReturnType<typeof getSupabaseServerClient>,
  datos: {
    idOrden: string;
    idMarca: string;
    idLocal: string;
    usuario: string | null;
    lineas: { idDetalle: string; idVariante: string; cantidad: number }[];
  }
): Promise<{ error: string | null }> {
  const { data: recepcion, error: errorRecepcion } = await supabase
    .from("recepciones")
    .insert({
      id_orden: datos.idOrden,
      id_marca: datos.idMarca,
      id_local: datos.idLocal,
      usuario: datos.usuario,
      observaciones: "Llegó sin pedido y se aceptó desde Compras.",
    })
    .select("id_recepcion")
    .single();
  if (errorRecepcion) return { error: friendlyDbError(errorRecepcion) };

  for (const l of datos.lineas) {
    if (l.cantidad <= 0) continue;

    const { error: e1 } = await supabase
      .from("detalle_reposicion")
      .update({ cantidad_recibida: l.cantidad })
      .eq("id_detalle", l.idDetalle);
    if (e1) return { error: friendlyDbError(e1) };

    const { error: e2 } = await supabase.from("detalle_recepciones").insert({
      id_recepcion: recepcion.id_recepcion,
      id_orden: datos.idOrden,
      id_variante: l.idVariante,
      cantidad_solicitada: l.cantidad,
      cantidad_recibida: l.cantidad,
      estado_control: "COMPLETA",
      diferencia: 0,
    });
    if (e2) return { error: friendlyDbError(e2) };

    const { data: actual } = await supabase
      .from("stock")
      .select("cantidad")
      .eq("id_variante", l.idVariante)
      .eq("id_local", datos.idLocal)
      .maybeSingle();

    const { error: e3 } = await supabase.from("stock").upsert(
      {
        id_variante: l.idVariante,
        id_local: datos.idLocal,
        cantidad: (actual?.cantidad ?? 0) + l.cantidad,
        fecha_actualizacion: new Date().toISOString(),
      },
      { onConflict: "id_variante,id_local" }
    );
    if (e3) return { error: friendlyDbError(e3) };

    const { error: e4 } = await supabase.from("movimientos_stock").insert({
      id_variante: l.idVariante,
      id_local: datos.idLocal,
      tipo: "RECEPCION",
      cantidad: l.cantidad,
      motivo: "Llegó sin pedido, aceptado por administración",
      id_referencia: datos.idOrden,
      usuario: datos.usuario,
    });
    if (e4) return { error: friendlyDbError(e4) };
  }

  return { error: null };
}

/** Administración no la quiere. La mercadería vuelve a la marca. */
export async function rechazarPropuesta(
  idOrden: string,
  motivo: string
): Promise<{ error: string | null }> {
  const texto = motivo.trim();
  // Sin motivo, la marca vuelve a mandar lo mismo la semana que viene.
  if (!texto) return { error: "Escribí por qué la rechazás: la marca lo va a ver." };

  try {
    const supabase = getSupabaseServerClient();
    const { data: orden } = await supabase
      .from("ordenes_reposicion")
      .select("estado")
      .eq("id_orden", idOrden)
      .maybeSingle();
    if (!orden) return { error: "No se encontró la orden" };
    if (orden.estado !== PROPUESTA) return { error: "Esta orden ya fue resuelta." };

    const conMotivo = await supabase
      .from("ordenes_reposicion")
      .update({ estado: RECHAZADA, motivo_rechazo: texto })
      .eq("id_orden", idOrden);
    if (conMotivo.error) {
      if (!esColumnaQueFalta(conMotivo.error)) return { error: friendlyDbError(conMotivo.error) };
      const { error } = await supabase
        .from("ordenes_reposicion")
        .update({ estado: RECHAZADA, observaciones: `Rechazada: ${texto}` })
        .eq("id_orden", idOrden);
      if (error) return { error: friendlyDbError(error) };
    }

    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo rechazar" };
  }
}

export type ExcedentePendiente = {
  idDetalleRecepcion: string;
  idOrden: string;
  marca: string;
  producto: string;
  anunciadas: number;
  llegaron: number;
  deMas: number;
  recibidaEl: string;
  recibidaPor: string | null;
};

/**
 * Lo que llegó de más y todavía nadie resolvió.
 *
 * Es tu bandeja, no la de la operativa: ella cuenta, vos decidís si se queda.
 * La mercadería ya está en la góndola —entró al stock al recibirla— así que
 * esto no es "aceptar o no": es si se queda o la marca la retira.
 */
export async function excedentesPendientes(): Promise<ExcedentePendiente[]> {
  try {
    const supabase = getSupabaseServerClient();

    const { data, error } = await supabase
      .from("detalle_recepciones")
      .select("id_detalle_recepcion, id_recepcion, id_orden, id_variante, cantidad_solicitada, cantidad_recibida, diferencia")
      .eq("resolucion_excedente", "PENDIENTE")
      .order("id_detalle_recepcion", { ascending: false })
      .limit(60);
    // Sin la columna todavía creada no hay nada que resolver: la bandeja sale
    // vacía en vez de romper la pantalla entera.
    if (error || !data || data.length === 0) return [];

    const idsRecepcion = [...new Set(data.map((d) => d.id_recepcion as string))];
    const idsVariante = [...new Set(data.map((d) => d.id_variante as string))];

    const [{ data: recepciones }, { data: variantes }] = await Promise.all([
      supabase.from("recepciones").select("id_recepcion, fecha, usuario, id_marca").in("id_recepcion", idsRecepcion),
      supabase.from("variantes_producto").select("id_variante, nombre, productos(nombre)").in("id_variante", idsVariante),
    ]);

    const idsMarca = [...new Set((recepciones ?? []).map((r) => r.id_marca as string).filter(Boolean))];
    const { data: marcas } = idsMarca.length
      ? await supabase.from("marcas").select("id_marca, nombre").in("id_marca", idsMarca)
      : { data: [] as Record<string, unknown>[] };

    const nombreMarca = new Map((marcas ?? []).map((m) => [m.id_marca as string, m.nombre as string]));
    const recepcionPorId = new Map((recepciones ?? []).map((r) => [r.id_recepcion as string, r]));
    const nombreVariante = new Map(
      (variantes ?? []).map((v) => {
        const prod = ((v.productos as { nombre?: string } | null)?.nombre as string) ?? "Producto";
        const vari = (v.nombre as string) ?? "";
        return [v.id_variante as string, vari && vari !== "Único" ? `${prod} — ${vari}` : prod];
      })
    );

    return data.map((d) => {
      const r = recepcionPorId.get(d.id_recepcion as string);
      return {
        idDetalleRecepcion: d.id_detalle_recepcion as string,
        idOrden: d.id_orden as string,
        marca: nombreMarca.get((r?.id_marca as string) ?? "") ?? "Marca",
        producto: nombreVariante.get(d.id_variante as string) ?? "Producto",
        anunciadas: (d.cantidad_solicitada as number) ?? 0,
        llegaron: (d.cantidad_recibida as number) ?? 0,
        deMas: (d.diferencia as number) ?? 0,
        recibidaEl: (r?.fecha as string) ?? "",
        recibidaPor: (r?.usuario as string) ?? null,
      };
    });
  } catch {
    return [];
  }
}

/**
 * La foto de un renglón que no cerró, sacada mientras se cuenta.
 *
 * Devuelve el path para que la pantalla lo mande junto con el conteo. No
 * frena nada: si falla, se recibe igual y la marca ve el motivo solo.
 */
export async function subirFotoDiferencia(
  formData: FormData
): Promise<{ path: string | null; error: string | null }> {
  try {
    const archivo = formData.get("archivo") as File | null;
    if (!archivo || archivo.size === 0) return { path: null, error: "Elegí una foto primero." };
    return await subirFoto(getSupabaseServerClient(), archivo);
  } catch (err) {
    return { path: null, error: err instanceof Error ? err.message : "No se pudo subir la foto" };
  }
}

/**
 * Ver la foto desde adentro de WiiGo. Link firmado y con vencimiento: el
 * bucket es privado y una URL guardada de antemano llegaría muerta.
 */
export async function urlFotoDiferencia(path: string): Promise<{ url: string | null; error: string | null }> {
  try {
    const { data, error } = await getSupabaseServerClient()
      .storage.from(BUCKET_COMPROBANTES)
      .createSignedUrl(path, 60 * 10);
    if (error) return { url: null, error: error.message };
    return { url: data.signedUrl, error: null };
  } catch (err) {
    return { url: null, error: err instanceof Error ? err.message : "No se pudo abrir la foto" };
  }
}

/**
 * Resolver un excedente: se queda, o la marca lo retira.
 *
 * NO toca el stock. La mercadería entró al recibirla y sigue ahí: si se
 * devuelve, la salida se carga cuando se entrega de verdad, igual que
 * cualquier otro movimiento. Descontarla acá dejaría el stock mintiendo
 * mientras la caja sigue en el depósito.
 */
export async function resolverExcedente(
  idDetalleRecepcion: string,
  resolucion: string
): Promise<{ error: string | null }> {
  if (!esResolucionValida(resolucion) || resolucion === "PENDIENTE") {
    return { error: "Elegí si se queda o si la marca la retira." };
  }
  try {
    const supabase = getSupabaseServerClient();
    const usuario = await usuarioActual();

    const { error } = await supabase
      .from("detalle_recepciones")
      .update({
        resolucion_excedente: resolucion,
        resuelto_el: new Date().toISOString(),
        resuelto_por: usuario,
      })
      .eq("id_detalle_recepcion", idDetalleRecepcion)
      // Que siga pendiente: si dos personas lo resuelven a la vez, queda la
      // primera y la segunda ve el resultado en vez de pisarlo.
      .eq("resolucion_excedente", "PENDIENTE");
    if (error) return { error: friendlyDbError(error) };

    revalidatePath("/compras");
    revalidatePath("/portal/reponer");
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo resolver" };
  }
}

export async function recepcionarOrden(
  idOrden: string,
  items: {
    idDetalle: string;
    idVariante: string;
    cantidadSolicitada: number;
    cantidadRecibida: number;
    /**
     * Por qué entró menos. Lo elige quien abre la caja y es lo único que
     * decide: sin esto la marca lee «faltan 6» como «no lo mandaste», cuando
     * en realidad llegó dañado y volvió con su repartidor.
     */
    motivoFaltante?: string | null;
    /**
     * La foto de lo que no cerró, ya subida por `subirFotoDiferencia`.
     *
     * Llega como path y no como archivo porque son hasta N fotos: mandarlas
     * dentro de esta acción obligaría a meter varios archivos en la misma
     * llamada que cuenta la mercadería, y un fallo de subida frenaría el
     * conteo. La pantalla sube cada una cuando se saca; acá solo se anota.
     */
    fotoPath?: string | null;
  }[],
  observaciones: string,
  /** El remito que trajo la marca. Opcional. */
  comprobante?: File | null,
  /** La foto de la mercadería que llegó (19/11). Opcional. */
  fotoMercaderia?: File | null,
  /**
   * Las dos firmas de la entrega (15/12): quien la trae de la marca y el
   * operativo que la recibe. La marca las ve en su portal, en «Mis entregas».
   */
  firmas?: { entregoNombre: string; entregoFirma: string; recibioFirma: string } | null
): Promise<{ error: string | null; aviso?: string }> {
  try {
    const supabase = getSupabaseServerClient();

    const { data: orden, error: errorOrdenGet } = await supabase
      .from("ordenes_reposicion")
      .select("id_marca, id_local, estado")
      .eq("id_orden", idOrden)
      .maybeSingle();
    if (errorOrdenGet) return { error: friendlyDbError(errorOrdenGet) };
    if (!orden) return { error: "No se encontró la orden" };
    if (!estaAbierta(orden.estado as string)) {
      return { error: "Este pedido ya está cerrado. No se le puede cargar otra entrega." };
    }

    // Lo que ya entró en entregas anteriores. Se lee de la base y no del
    // navegador, para que dos personas cargando a la vez sumen en vez de
    // pisarse.
    const { data: previos, error: errorPrevios } = await supabase
      .from("detalle_reposicion")
      .select("id_detalle, cantidad_recibida")
      .eq("id_orden", idOrden);
    if (errorPrevios) return { error: friendlyDbError(errorPrevios) };

    const yaRecibido = new Map(
      (previos ?? []).map((d) => [d.id_detalle as string, (d.cantidad_recibida as number) ?? 0])
    );

    if (items.every((i) => i.cantidadRecibida <= 0)) {
      return { error: "No cargaste ninguna unidad. Si no llegó nada, dejá el pedido como está." };
    }
    if (items.some((i) => i.cantidadRecibida < 0)) {
      return { error: "No se puede recibir una cantidad negativa." };
    }

    // Sin las dos firmas no se recibe: es lo que la marca mira si hay una diferencia.
    const firmaValida = (f: string | undefined) => typeof f === "string" && f.startsWith("data:image/png;base64,") && f.length < 300_000;
    const entregoNombre = (firmas?.entregoNombre ?? "").trim().slice(0, 80);
    if (!firmas || entregoNombre.length < 3 || !firmaValida(firmas.entregoFirma) || !firmaValida(firmas.recibioFirma)) {
      return { error: "Faltan las firmas: la de quien entrega (con su nombre y apellido) y la tuya." };
    }

    const usuario = await usuarioActual();

    const filaRecepcion = {
      id_orden: idOrden,
      id_marca: orden.id_marca,
      id_local: orden.id_local,
      usuario,
      observaciones: observaciones || null,
    };
    let insertada = await supabase
      .from("recepciones")
      .insert({ ...filaRecepcion, entrego_nombre: entregoNombre, entrego_firma: firmas.entregoFirma, recibio_firma: firmas.recibioFirma })
      .select("id_recepcion")
      .single();
    // Si todavía no se corrió sql/recepcion-firmas.sql, se recibe igual sin firmas:
    // la mercadería no puede quedar esperando por una columna.
    if (insertada.error && (insertada.error.code === "42703" || insertada.error.code === "PGRST204")) {
      insertada = await supabase.from("recepciones").insert(filaRecepcion).select("id_recepcion").single();
    }
    const { data: recepcion, error: errorRecepcion } = insertada;
    if (errorRecepcion || !recepcion) return { error: errorRecepcion ? friendlyDbError(errorRecepcion) : "No se pudo guardar la recepción." };

  for (const item of items) {
    const previo = yaRecibido.get(item.idDetalle) ?? 0;
    const acumulado = previo + item.cantidadRecibida;
    // La diferencia se mide contra el pedido entero, no contra esta entrega.
    const diferencia = acumulado - item.cantidadSolicitada;
    const estadoControl = diferencia === 0 ? "COMPLETA" : diferencia < 0 ? "FALTANTE" : "SOBRANTE";

    const { error: errorUpdateDetalle } = await supabase
      .from("detalle_reposicion")
      .update({ cantidad_recibida: acumulado })
      .eq("id_detalle", item.idDetalle);
    if (errorUpdateDetalle) return { error: friendlyDbError(errorUpdateDetalle) };

    // El renglón de la recepción guarda solo lo que llegó AHORA: es el
    // registro de esta entrega puntual, con su fecha y su remito.
    const base = {
      id_recepcion: recepcion.id_recepcion,
      id_orden: idOrden,
      id_variante: item.idVariante,
      cantidad_solicitada: item.cantidadSolicitada,
      cantidad_recibida: item.cantidadRecibida,
      estado_control: estadoControl,
      diferencia,
    };

    // El motivo solo cuando faltó, y la resolución solo cuando sobró: null es
    // "este renglón no tiene ese problema". Marcar todos como PENDIENTE
    // llenaría la bandeja de trabajo que no existe.
    const extras = {
      ...(diferencia < 0 && esMotivoValido(item.motivoFaltante)
        ? { motivo_faltante: item.motivoFaltante }
        : {}),
      ...(diferencia > 0 ? { resolucion_excedente: "PENDIENTE" } : {}),
      // Solo si el renglón no cerró: una foto colgada de un renglón completo
      // no prueba nada y le pondría a la marca un botón que no lleva a nada.
      ...(diferencia !== 0 && item.fotoPath ? { foto_path: item.fotoPath } : {}),
    };

    // Si todavía no se corrió sql/recepcion-diferencias.sql, la recepción se
    // guarda igual sin esas columnas: que no se pueda recibir mercadería por
    // una migración pendiente sería mucho peor que perder el detalle.
    let errorDetalleRecepcion = null;
    if (Object.keys(extras).length > 0) {
      const r = await supabase.from("detalle_recepciones").insert({ ...base, ...extras });
      if (r.error && (r.error.code === "42703" || r.error.code === "PGRST204")) {
        const r2 = await supabase.from("detalle_recepciones").insert(base);
        errorDetalleRecepcion = r2.error;
      } else {
        errorDetalleRecepcion = r.error;
      }
    } else {
      const r = await supabase.from("detalle_recepciones").insert(base);
      errorDetalleRecepcion = r.error;
    }
    if (errorDetalleRecepcion) return { error: friendlyDbError(errorDetalleRecepcion) };

    if (item.cantidadRecibida > 0) {
      const { data: stockActual } = await supabase
        .from("stock")
        .select("cantidad")
        .eq("id_variante", item.idVariante)
        .eq("id_local", orden.id_local)
        .maybeSingle();
      const nuevaCantidad = (stockActual?.cantidad ?? 0) + item.cantidadRecibida;

      const { error: errorStock } = await supabase
        .from("stock")
        .upsert(
          {
            id_variante: item.idVariante,
            id_local: orden.id_local,
            cantidad: nuevaCantidad,
            fecha_actualizacion: new Date().toISOString(),
          },
          { onConflict: "id_variante,id_local" }
        );
      if (errorStock) return { error: friendlyDbError(errorStock) };

      const { error: errorMov } = await supabase.from("movimientos_stock").insert({
        id_variante: item.idVariante,
        id_local: orden.id_local,
        tipo: "RECEPCION",
        cantidad: item.cantidadRecibida,
        motivo: "Recepción de orden de reposición",
        id_referencia: idOrden,
        usuario,
      });
      if (errorMov) return { error: friendlyDbError(errorMov) };
    }
  }

    // Si todavía falta algo, el pedido queda abierto y vuelve a aparecer en
    // Recepción esperando el resto. No lo decide quien recibe: sale de las
    // cantidades.
    const nuevoEstado = estadoSegunRecibido(
      items.map((i) => ({
        solicitada: i.cantidadSolicitada,
        recibidaAcumulada: (yaRecibido.get(i.idDetalle) ?? 0) + i.cantidadRecibida,
      }))
    );

    const { error: errorEstado } = await supabase
      .from("ordenes_reposicion")
      .update({ estado: nuevoEstado })
      .eq("id_orden", idOrden);
    if (errorEstado) return { error: friendlyDbError(errorEstado) };

    // Al final y sin frenar nada, igual que en la recepción a proveedor: acá
    // el remito es además el ÚNICO comprobante que va a existir, porque un
    // pedido a una marca no pasa por Costeo.
    const avisoRemito = await guardarRemito(supabase, "recepciones", recepcion.id_recepcion, comprobante);
    const avisoFoto = await guardarRemito(supabase, "recepciones", recepcion.id_recepcion, fotoMercaderia, "MERCADERIA");
    const aviso = [avisoRemito, avisoFoto].filter(Boolean).join(" ") || undefined;

    // Estas acciones se llaman desde Compras: /reposicion ya solo redirige.
    revalidatePath("/compras");
    revalidatePath("/compras/recepcion");
    revalidatePath("/stock");
    return { error: null, aviso };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "No se pudo registrar la recepción" };
  }
}
