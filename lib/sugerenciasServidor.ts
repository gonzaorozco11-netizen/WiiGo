import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConfigSugerencias } from "@/lib/sugerenciasTotem";

// La configuración de las sugerencias del tótem (lib/sugerenciasTotem.ts),
// armada en el servidor. La lista la eligió Claude con los márgenes y las
// ventas reales (Gonzalo, 28/11: «hacé vos la lista de impulso»).
// Las reglas usan el NOMBRE de la subcategoría (se busca su id acá), así no
// dependen de ids que cambian si se rehace una categoría.

// Impulso: barato, de WiiGo Dietética, buen margen o muy vendido. En orden.
const IMPULSO = [
  "0a761494-a33c-4db5-9c84-788cfc8e6e1c", // Bocaditos de membrillo $700 (46 %)
  "661bcdb9-5546-48d4-9b59-fa49f44ef70c", // Aritos de miel 100 g $1.100 (el más vendido)
  "bd252d6f-bfde-4cf2-b45c-83a4219a6b18", // Mini Cookies chocolate $1.100
  "ea0c0ac9-ef8e-400f-9752-e39999de1086", // Mini Cookies naranja
  "9b617e7b-177e-4df5-93e8-d85b112540ab", // Mini Cookies coco
  "ab5df983-920a-4009-a85d-e33b30a2440f", // Barritas proteicas choco maní $1.800
  "fc7e9ef5-f1c7-4400-ace8-79704e2201f1", // Barritas proteicas frutilla
  "608e3eca-9610-4540-9e9d-744995aea303", // Barritas proteicas chocolate y avellanas
  "829e37ac-5fa3-4398-a0d5-251c22efc2c7", // Maní con sal 250 g $2.000 (44 %)
  "671e839c-7d15-4816-bb90-519c85cc5162", // Bananitas chips 100 g $2.300
];
const MEMBRILLO = "0a761494-a33c-4db5-9c84-788cfc8e6e1c";
const BARRITAS = ["ab5df983-920a-4009-a85d-e33b30a2440f", "fc7e9ef5-f1c7-4400-ace8-79704e2201f1", "608e3eca-9610-4540-9e9d-744995aea303", "e1e3049d-b828-471c-941e-49eb0779ab01", "5d0cfce7-e3c8-4658-9b7d-fa9879b9bb50"];
const LECHES_ALMENDRAS = ["ed6c1b73-d7e1-4b78-9540-86eb9329c209", "36357ba9-2f9e-4a6d-9c24-e6a393f68ce7"];
// Creatina: de la más barata a la más cara (el tope por compra elige la que entra).
const CREATINAS = ["01ccaebb-9c2d-4792-93fd-8e2b28e6bea1", "96d71c5f-4acf-43a5-8fe2-29770f034c89", "bb0a7749-20c5-40b0-a841-5365c0f723ae", "34687e1a-21be-4989-8e1a-bbc8d205c832"];
const ALTA = "marca:37806d06-a91c-4ff3-b61e-298ad65d9163";

// «si» y «ofrece» aceptan «sub:<nombre de subcategoría>», «marca:<id>», «nombre:<texto>» o un idProducto.
const COMPLEMENTOS: ConfigSugerencias["complementos"] = [
  { si: ["sub:Proteínas y ganadores de masa"], ofrece: CREATINAS, titulo: "¿Le sumás creatina?", frase: "Va perfecto con tu proteína" },
  { si: ["sub:Creatinas", "sub:Proteínas y ganadores de masa", "sub:Pre Entrenos y Rendimiento", "sub:Aminoácidos y Recuperación"], ofrece: [MEMBRILLO], titulo: "¿Sumás bocaditos de membrillo?", frase: "Energía rápida antes de entrenar" },
  { si: ["sub:Creatinas", "sub:Pre Entrenos y Rendimiento"], ofrece: BARRITAS, titulo: "¿Le sumás una barrita proteica?", frase: "Para después de entrenar" },
  { si: ["sub:Granolas", "sub:Avenas y derivados"], ofrece: LECHES_ALMENDRAS, titulo: "¿Le sumás leche de almendras?", frase: "Para tu desayuno" },
  { si: ["sub:Pastas de mani"], ofrece: ["dc49daf0-7732-47fe-a637-7ccc4099641c"], titulo: "¿Le sumás tostadas de arroz?", frase: "Para untarlas con tu pasta de maní" },
  { si: ["sub:Yerbas"], ofrece: ["ce01bbf3-c32e-4da5-b861-b115cf4470fb"], titulo: "¿Le sumás bizcochos salados?", frase: "Para el mate" },
  { si: ["nombre:cervecero"], ofrece: ["829e37ac-5fa3-4398-a0d5-251c22efc2c7"], titulo: "¿Le sumás maní con sal?", frase: "Para la previa" },
  { si: ["sub:Frutos Secos Nacionales e importados", "sub:Mix de Frutos Secos"], ofrece: ["671e839c-7d15-4816-bb90-519c85cc5162"], titulo: "¿Le sumás bananitas?", frase: "Algo crocante para picar" },
  { si: [ALTA], ofrece: [MEMBRILLO], titulo: "¿Sumás bocaditos de membrillo?", frase: "Algo dulce para el postre" },
];

/** Las reglas con los nombres de subcategoría pasados a ids. */
async function resolverReglas(supabase: SupabaseClient) {
  const { data } = await supabase.from("subcategorias").select("id_subcategoria, nombre");
  const porNombre = new Map(((data ?? []) as { id_subcategoria: string; nombre: string }[]).map((s) => [s.nombre.trim().toLowerCase(), s.id_subcategoria]));
  const pasar = (claves: string[]) =>
    claves
      .map((c) => (c.indexOf("sub:") === 0 ? (porNombre.get(c.slice(4).trim().toLowerCase()) ? `sub:${porNombre.get(c.slice(4).trim().toLowerCase())}` : null) : c))
      .filter((c): c is string => !!c);
  return COMPLEMENTOS.map((r) => ({ ...r, si: pasar(r.si), ofrece: pasar(r.ofrece) })).filter((r) => r.si.length && r.ofrece.length);
}

/** Lo que se compró junto en los últimos 120 días: por producto, los que más lo acompañaron (2 veces o más). */
async function calcularJuntos(supabase: SupabaseClient): Promise<Record<string, string[]>> {
  const desde = new Date(Date.now() - 120 * 86400000).toISOString();
  const { data: ventas } = await supabase.from("ventas").select("id_venta").eq("estado", "PAGADA").gte("fecha", desde).limit(5000);
  const ids = ((ventas ?? []) as { id_venta: string }[]).map((v) => v.id_venta);
  const porVenta = new Map<string, Set<string>>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabase.from("detalle_ventas").select("id_venta, variantes_producto(id_producto)").in("id_venta", ids.slice(i, i + 300));
    for (const d of (data ?? []) as unknown as { id_venta: string; variantes_producto: { id_producto: string } | null }[]) {
      const p = d.variantes_producto?.id_producto;
      if (p) porVenta.set(d.id_venta, (porVenta.get(d.id_venta) ?? new Set()).add(p));
    }
  }
  const pares = new Map<string, Map<string, number>>();
  for (const set of porVenta.values()) {
    const lista = [...set];
    if (lista.length < 2 || lista.length > 15) continue;
    for (const a of lista)
      for (const b of lista) {
        if (a === b) continue;
        const m = pares.get(a) ?? new Map<string, number>();
        m.set(b, (m.get(b) ?? 0) + 1);
        pares.set(a, m);
      }
  }
  const salida: Record<string, string[]> = {};
  for (const [a, m] of pares) {
    const top = [...m.entries()].filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([b]) => b);
    if (top.length) salida[a] = top;
  }
  return salida;
}

export async function cargarSugerenciasTotem(supabase: SupabaseClient): Promise<ConfigSugerencias | null> {
  try {
    const [complementos, juntos] = await Promise.all([resolverReglas(supabase), calcularJuntos(supabase)]);
    return { impulso: IMPULSO, complementos, juntos };
  } catch {
    return null;
  }
}
