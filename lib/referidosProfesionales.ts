// Lógica compartida por POS y Self Checkout para códigos de profesionales.
// El código solo identifica al profesional — el % de beneficio al cliente y
// de recompensa al profesional los define cada MARCA (config_profesionales_marca),
// no el código, para que un mismo código sirva igual en todas las marcas.
// El cálculo es producto por producto según la marca de cada línea, nunca
// sobre el total de la venta — así una venta con productos de varias marcas
// reparte bien el beneficio.
import type { SupabaseClient } from "@supabase/supabase-js";
import { vinculoActivo, registrarPaciente, marcarBienvenidaUsada, type VinculoActivo } from "@/lib/pacientesProfesional";

export type ItemParaReferido = {
  idVariante?: string | null;
  idDetalleVenta?: string | null;
  idProducto: string | null;
  idMarca: string | null;
  cantidad: number;
  precioUnitario: number;
  importe: number;
};

type ConfigMarca = {
  porcentaje_cliente: number;
  porcentaje_profesional: number;
  tipo_beneficio_cliente: string;
};

type LineaCalculada = {
  idMarca: string;
  idProducto: string | null;
  idVariante: string | null;
  idDetalleVenta: string | null;
  cantidad: number;
  precioUnitario: number;
  importe: number;
  porcentajeCliente: number;
  beneficioCliente: number;
  tipoBeneficioCliente: string;
  porcentajeProfesional: number;
  recompensaProfesional: number;
};

export type ResultadoCalculoReferido = {
  lineas: LineaCalculada[];
  descuentoTotal: number; // líneas con tipo_beneficio_cliente = DESCUENTO — se resta del total de la venta
  puntosExtraMonto: number; // líneas con tipo_beneficio_cliente = PUNTOS — se convierte a puntos extra después
  recompensaProfesionalTotal: number;
};

async function configVigente(supabase: SupabaseClient, idMarca: string, fecha: string): Promise<ConfigMarca | null> {
  const { data } = await supabase
    .from("config_profesionales_marca")
    .select("porcentaje_cliente, porcentaje_profesional, tipo_beneficio_cliente")
    .eq("id_marca", idMarca)
    .eq("estado", "ACTIVA")
    .eq("participa", true)
    .lte("fecha_desde", fecha)
    .or(`fecha_hasta.is.null,fecha_hasta.gte.${fecha}`)
    .order("fecha_desde", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

// ===================== BIENVENIDA DEL PACIENTE (Gonzalo, 2026-12-03) =====================
//
// - Una sola bienvenida por persona en toda la vida de WiiGo: es la primera
//   compra con su DNI. Si ya compró antes (con cualquier código o sin código),
//   no hay otra, aunque diga el código de otra profesional.
// - El código dicho en la caja o el tótem solo vale para clientes NUEVOS (que
//   nunca compraron con su DNI). Un cliente de siempre no se vuelve paciente por
//   un código que vio en Instagram; si de verdad lo atiende una nutri, ella lo
//   suma desde su espacio («Sumar paciente») y suma su %, pero sin descuento.
// - La bienvenida tiene tope en pesos (configuracion PROFESIONAL_TOPE_BIENVENIDA,
//   $5.000 al empezar): pasado el tope, el descuento se reparte entre los
//   renglones en la misma proporción.

export const PARAM_TOPE_BIENVENIDA = "PROFESIONAL_TOPE_BIENVENIDA";
export const TOPE_BIENVENIDA_DEFECTO = 5000;

async function topeBienvenida(supabase: SupabaseClient): Promise<number> {
  const { data } = await supabase.from("configuracion").select("valor").eq("parametro", PARAM_TOPE_BIENVENIDA).maybeSingle();
  const n = Number(data?.valor);
  // 0 o vacío = sin tope cargado: se usa el de siempre.
  return Number.isFinite(n) && n > 0 ? n : TOPE_BIENVENIDA_DEFECTO;
}

/** Si el cliente ya tiene alguna compra pagada en WiiGo (sin contar la que se está cobrando). */
export async function clienteYaCompro(supabase: SupabaseClient, idCliente: string | null, idVentaActual?: string | null): Promise<boolean> {
  if (!idCliente) return false;
  let q = supabase.from("ventas").select("id_venta").eq("id_cliente", idCliente).eq("estado", "PAGADA").limit(1);
  if (idVentaActual) q = q.neq("id_venta", idVentaActual);
  const { data } = await q;
  return (data?.length ?? 0) > 0;
}

// Se llama ANTES de crear la venta, para saber si hay que restarle un
// descuento al total (tipo_beneficio_cliente = DESCUENTO).
//
// `conBeneficioCliente` en false: la profesional suma igual, pero el paciente
// no recibe nada (el beneficio del paciente es solo en su primera compra,
// ver lib/pacientesProfesional.ts).
export async function calcularBeneficioReferido(
  supabase: SupabaseClient,
  items: ItemParaReferido[],
  opciones: { conBeneficioCliente?: boolean } = {}
): Promise<ResultadoCalculoReferido> {
  const conBeneficioCliente = opciones.conBeneficioCliente ?? true;
  const hoy = new Date().toISOString().slice(0, 10);
  const lineas: LineaCalculada[] = [];
  let descuentoTotal = 0;
  let puntosExtraMonto = 0;
  let recompensaProfesionalTotal = 0;
  const cacheConfig = new Map<string, ConfigMarca | null>();

  for (const item of items) {
    if (!item.idMarca) continue;
    let config = cacheConfig.get(item.idMarca);
    if (config === undefined) {
      config = await configVigente(supabase, item.idMarca, hoy);
      cacheConfig.set(item.idMarca, config);
    }
    if (!config) continue; // la marca no participa del programa, o no tiene config vigente

    const porcentajeCliente = conBeneficioCliente ? config.porcentaje_cliente : 0;
    const beneficioCliente = Math.round(item.importe * (porcentajeCliente / 100));
    const recompensaProfesional = Math.round(item.importe * (config.porcentaje_profesional / 100));

    lineas.push({
      idMarca: item.idMarca,
      idProducto: item.idProducto,
      idVariante: item.idVariante ?? null,
      idDetalleVenta: item.idDetalleVenta ?? null,
      cantidad: item.cantidad,
      precioUnitario: item.precioUnitario,
      importe: item.importe,
      porcentajeCliente,
      beneficioCliente,
      tipoBeneficioCliente: config.tipo_beneficio_cliente,
      porcentajeProfesional: config.porcentaje_profesional,
      recompensaProfesional,
    });

    recompensaProfesionalTotal += recompensaProfesional;
  }

  // Tope de la bienvenida: si el beneficio pasa el tope, cada renglón baja en
  // la misma proporción (y lo que sobra del redondeo va a los primeros), así la
  // liquidación de cada marca descuenta solo su parte.
  const beneficioTotal = lineas.reduce((s, l) => s + l.beneficioCliente, 0);
  if (beneficioTotal > 0) {
    const tope = await topeBienvenida(supabase);
    if (beneficioTotal > tope) {
      const factor = tope / beneficioTotal;
      let repartido = 0;
      for (const l of lineas) {
        l.beneficioCliente = Math.floor(l.beneficioCliente * factor);
        repartido += l.beneficioCliente;
      }
      for (const l of lineas) {
        if (repartido >= tope) break;
        if (l.porcentajeCliente > 0) { l.beneficioCliente += 1; repartido += 1; }
      }
    }
  }
  for (const l of lineas) {
    if (l.tipoBeneficioCliente === "DESCUENTO") descuentoTotal += l.beneficioCliente;
    else puntosExtraMonto += l.beneficioCliente;
  }

  return { lineas, descuentoTotal, puntosExtraMonto, recompensaProfesionalTotal };
}

// El cálculo del beneficio se hace ANTES de crear la venta (hace falta para
// saber el total a cobrar), pero detalle_ventas recién se inserta después —
// esto enlaza cada línea ya calculada con el id_detalle real, por variante.
export function enlazarDetalleVenta(
  resultado: ResultadoCalculoReferido,
  mapaVarianteADetalle: Map<string, string>
): ResultadoCalculoReferido {
  return {
    ...resultado,
    lineas: resultado.lineas.map((l) => ({
      ...l,
      idDetalleVenta: l.idVariante ? (mapaVarianteADetalle.get(l.idVariante) ?? l.idDetalleVenta) : l.idDetalleVenta,
    })),
  };
}

export async function resolverCodigoProfesional(
  supabase: SupabaseClient,
  codigoTexto: string
): Promise<{ error: string | null; idCodigo: string | null; idProfesional: string | null; usosActuales: number }> {
  const codigoLimpio = codigoTexto.trim().toUpperCase();
  if (!codigoLimpio) return { error: null, idCodigo: null, idProfesional: null, usosActuales: 0 };

  const { data: codigo } = await supabase
    .from("codigos_profesionales")
    .select("id_codigo, id_profesional, estado, fecha_desde, fecha_hasta, limite_usos, usos")
    .eq("codigo", codigoLimpio)
    .maybeSingle();
  if (!codigo) return { error: "El código de profesional no existe.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  if (codigo.estado !== "ACTIVO") {
    return { error: "Este código de profesional no está activo.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  }

  const hoy = new Date().toISOString().slice(0, 10);
  if (codigo.fecha_desde && codigo.fecha_desde > hoy) {
    return { error: "Este código todavía no está vigente.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  }
  if (codigo.fecha_hasta && codigo.fecha_hasta < hoy) {
    return { error: "Este código ya venció.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  }
  if (codigo.limite_usos != null && codigo.usos >= codigo.limite_usos) {
    return { error: "Este código llegó a su límite de usos.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  }

  const { data: profesional } = await supabase
    .from("profesionales")
    .select("estado")
    .eq("id_profesional", codigo.id_profesional)
    .maybeSingle();
  if (!profesional || profesional.estado !== "ACTIVO") {
    return { error: "El profesional de este código no está activo.", idCodigo: null, idProfesional: null, usosActuales: 0 };
  }

  return { error: null, idCodigo: codigo.id_codigo, idProfesional: codigo.id_profesional, usosActuales: codigo.usos };
}

// Se llama DESPUÉS de crear la venta (recién ahí existe id_venta). No hace
// falta await del resultado desde quien la llama — si falla, no debe tirar
// abajo la venta, que ya está confirmada y cobrada.
export async function registrarReferido(
  supabase: SupabaseClient,
  params: {
    idVenta: string;
    idCliente: string | null;
    idCodigo: string;
    idProfesional: string;
    idLocal: string | null;
    usosActuales: number;
    totalVenta: number;
    resultado: ResultadoCalculoReferido;
    /** false cuando suma por ser su paciente sin que nadie haya dicho el código: no es un uso del código. */
    contarUso?: boolean;
  }
) {
  const { idVenta, idCliente, idCodigo, idProfesional, idLocal, usosActuales, totalVenta, resultado, contarUso = true } = params;
  if (resultado.lineas.length === 0) return;

  const { data: referido, error } = await supabase
    .from("referidos_profesionales")
    .insert({
      id_venta: idVenta,
      id_cliente: idCliente,
      id_profesional: idProfesional,
      id_codigo: idCodigo,
      total_venta: totalVenta,
      beneficio_cliente: resultado.descuentoTotal + resultado.puntosExtraMonto,
      recompensa_profesional: resultado.recompensaProfesionalTotal,
      estado: "PENDIENTE",
      id_local: idLocal,
    })
    .select("id_referido")
    .single();
  if (error || !referido) return;

  const filas = resultado.lineas.map((l) => ({
    id_referido: referido.id_referido,
    id_detalle_venta: l.idDetalleVenta,
    id_producto: l.idProducto,
    id_marca: l.idMarca,
    cantidad: l.cantidad,
    precio_unitario: l.precioUnitario,
    importe: l.importe,
    porcentaje_cliente_aplicado: l.porcentajeCliente,
    beneficio_cliente: l.beneficioCliente,
    porcentaje_profesional_aplicado: l.porcentajeProfesional,
    recompensa_profesional: l.recompensaProfesional,
  }));
  await supabase.from("detalle_referidos_profesionales").insert(filas);
  if (contarUso) await supabase.from("codigos_profesionales").update({ usos: usosActuales + 1 }).eq("id_codigo", idCodigo);
}

// ===================== PACIENTES DE CADA PROFESIONAL =====================
//
// A quién le suma una venta y si el paciente recibe su beneficio. Lo usan las
// tres puntas que cobran (POS, totem y la confirmación de cobro), así la
// regla es una sola. La regla está explicada en lib/pacientesProfesional.ts.

export type ReferidoVenta = {
  error: string | null;
  idProfesional: string | null;
  idCodigo: string | null;
  usosActuales: number;
  /** Alguien dijo el código (no es solo por ser su paciente). */
  contarUso: boolean;
  /** El paciente recibe el % que la marca pone para él: solo en su primera compra. */
  conBeneficioCliente: boolean;
  /** El vínculo que ya tenía con esta profesional. */
  idVinculo: string | null;
  /** Dijo el código de una profesional de la que todavía no es paciente: se registra al cobrar. */
  crearVinculo: boolean;
};

const SIN_REFERIDO: ReferidoVenta = {
  error: null,
  idProfesional: null,
  idCodigo: null,
  usosActuales: 0,
  contarUso: false,
  conBeneficioCliente: false,
  idVinculo: null,
  crearVinculo: false,
};

export async function resolverReferidoVenta(
  supabase: SupabaseClient,
  p: {
    codigo?: string;
    idCodigo?: string | null;
    idCliente: string | null;
    compradorEsProfesional: boolean;
    /** Para explicar bien qué falta si el código no se puede usar sin cliente. */
    dni?: string;
    donde?: "caja" | "totem";
    /** Al confirmar un cobro que ya existe: esa venta no cuenta como «compra anterior». */
    idVentaActual?: string | null;
  }
): Promise<ReferidoVenta> {
  if (p.compradorEsProfesional) return SIN_REFERIDO;

  const [vinculo, yaCompro] = await Promise.all([
    vinculoActivo(supabase, p.idCliente),
    clienteYaCompro(supabase, p.idCliente, p.idVentaActual),
  ]);

  // Nadie dijo el código, o dijo el de la profesional de la que ya es
  // paciente (la caja lo pone sola): suma para ella como su paciente. No es un
  // uso nuevo del código, así que no cuenta para su tope de usos.
  async function comoSuPaciente(v: VinculoActivo): Promise<ReferidoVenta> {
    const [{ data: prof }, { data: codigos }] = await Promise.all([
      supabase.from("profesionales").select("estado").eq("id_profesional", v.idProfesional).maybeSingle(),
      supabase.from("codigos_profesionales").select("id_codigo, usos").eq("id_profesional", v.idProfesional).eq("estado", "ACTIVO").limit(1),
    ]);
    const suyo = codigos?.[0];
    if (!prof || prof.estado !== "ACTIVO" || !suyo) return SIN_REFERIDO;
    return {
      error: null,
      idProfesional: v.idProfesional,
      idCodigo: suyo.id_codigo as string,
      usosActuales: Number(suyo.usos ?? 0),
      contarUso: false,
      // Una sola bienvenida por persona: solo si es su primera compra en WiiGo.
      conBeneficioCliente: !v.bienvenidaUsada && !yaCompro,
      idVinculo: v.idVinculo,
      crearVinculo: false,
    };
  }

  if (vinculo && vinculo !== "sin-tabla") {
    let deOtra = false;
    if (p.codigo?.trim()) {
      const { data: fila } = await supabase.from("codigos_profesionales").select("id_profesional").eq("codigo", p.codigo.trim().toUpperCase()).maybeSingle();
      deOtra = Boolean(fila) && fila?.id_profesional !== vinculo.idProfesional;
    } else if (p.idCodigo) {
      const { data: fila } = await supabase.from("codigos_profesionales").select("id_profesional").eq("id_codigo", p.idCodigo).maybeSingle();
      deOtra = Boolean(fila) && fila?.id_profesional !== vinculo.idProfesional;
    }
    if (!deOtra) return comoSuPaciente(vinculo);
  }

  let codigo: { idCodigo: string; idProfesional: string; usos: number } | null = null;
  if (p.codigo?.trim()) {
    const r = await resolverCodigoProfesional(supabase, p.codigo);
    if (r.error) return { ...SIN_REFERIDO, error: r.error };
    if (r.idCodigo && r.idProfesional) codigo = { idCodigo: r.idCodigo, idProfesional: r.idProfesional, usos: r.usosActuales };
  } else if (p.idCodigo) {
    const { data } = await supabase.from("codigos_profesionales").select("id_codigo, id_profesional, usos").eq("id_codigo", p.idCodigo).maybeSingle();
    if (data) codigo = { idCodigo: data.id_codigo as string, idProfesional: data.id_profesional as string, usos: Number(data.usos ?? 0) };
  }

  // Sin el SQL de pacientes todavía corrido: el código funciona como siempre.
  if (vinculo === "sin-tabla") {
    return codigo
      ? { ...SIN_REFERIDO, idProfesional: codigo.idProfesional, idCodigo: codigo.idCodigo, usosActuales: codigo.usos, contarUso: true, conBeneficioCliente: true }
      : SIN_REFERIDO;
  }

  if (codigo) {
    // El código sirve una vez por persona: para saber si ya lo usó hace falta
    // saber quién es.
    if (!p.idCliente) {
      const hayDni = Boolean(p.dni?.trim());
      const error =
        p.donde === "totem"
          ? hayDni
            ? "Para usar el código de una profesional tenés que estar registrado en WiiGo. Pedile al personal que te registre y lo usás."
            : "Para usar el código de una profesional cargá tu DNI."
          : hayDni
            ? "Ese DNI todavía no está en Clientes. Cargalo con su nombre y volvé a cobrar: así queda como paciente de la profesional."
            : "Para usar el código de una profesional hace falta el DNI del cliente: así queda como su paciente.";
      return { ...SIN_REFERIDO, error };
    }
    // El código es solo para clientes nuevos (Gonzalo, 2026-12-03).
    if (yaCompro) {
      const error =
        p.donde === "totem"
          ? "El código de una profesional es para tu primera compra en WiiGo, y vos ya compraste antes. Sacalo y seguí con tu compra."
          : "Este cliente ya compró antes en WiiGo: el código de una profesional es solo para clientes nuevos. Sacá el código y cobrá normal. Si es paciente de ella, ella lo suma desde su espacio.";
      return { ...SIN_REFERIDO, error };
    }
    // Cliente nuevo que dijo el código de una profesional de la que todavía no
    // es paciente: es su primera compra en WiiGo, tiene su bienvenida.
    return {
      error: null,
      idProfesional: codigo.idProfesional,
      idCodigo: codigo.idCodigo,
      usosActuales: codigo.usos,
      contarUso: true,
      conBeneficioCliente: true,
      idVinculo: null,
      crearVinculo: true,
    };
  }

  return SIN_REFERIDO;
}

/**
 * Después de cobrar: registra al paciente si dijo el código de una profesional
 * nueva, y da por usada su bienvenida si la recibió. La bienvenida solo se
 * gasta si de verdad le dio algo (si nada de lo que compró era de una marca que
 * participa, la conserva para la próxima).
 */
export async function cerrarReferidoVenta(
  supabase: SupabaseClient,
  ref: ReferidoVenta,
  idCliente: string | null,
  beneficioDado: number
) {
  if (!ref.idProfesional || !idCliente) return;
  const usoBienvenida = ref.conBeneficioCliente && beneficioDado > 0;
  if (ref.crearVinculo) {
    await registrarPaciente(supabase, { idProfesional: ref.idProfesional, idCliente, origen: "CAJA", bienvenidaUsada: usoBienvenida });
  } else if (ref.idVinculo && usoBienvenida) {
    await marcarBienvenidaUsada(supabase, ref.idVinculo);
  }
}

// Puntos extra financiados por las marcas, además de los puntos normales de
// WiiGo Club. `monto` son pesos que pone la marca: se pasan a puntos con lo
// que vale un punto al canjear (PUNTOS_VALOR_PESOS), así el cliente recibe
// exactamente esa plata. Antes se pasaba con la tasa de acumulación (5 cada
// $1.000), que convertía $150 de la marca en 0 puntos.
export async function puntosExtraPorMonto(supabase: SupabaseClient, monto: number) {
  if (monto <= 0) return 0;
  const { data } = await supabase
    .from("configuracion")
    .select("parametro, valor")
    .in("parametro", ["PUNTOS_CADA_MONTO", "PUNTOS_OTORGADOS", "PUNTOS_VALOR_PESOS"]);
  const config = Object.fromEntries((data ?? []).map((r) => [r.parametro, Number(r.valor ?? 0)]));
  if (config.PUNTOS_VALOR_PESOS > 0) return Math.floor(monto / config.PUNTOS_VALOR_PESOS);
  if (!config.PUNTOS_CADA_MONTO) return 0;
  return Math.floor((monto / config.PUNTOS_CADA_MONTO) * (config.PUNTOS_OTORGADOS ?? 0));
}
