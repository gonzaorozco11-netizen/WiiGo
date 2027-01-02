// Qué se está hablando y mirando en el rubro, para Lola (la oficina). Todo gratis: Gonzalo
// pidió que buscar no cueste aparte (31/12).
//
// - Google Noticias: notas de diarios sobre recetas, videos y formatos que se hicieron virales.
//   No necesita clave.
// - YouTube: los videos cortos más vistos del último mes, con sus vistas reales. Necesita una
//   clave gratuita de Google (YOUTUBE_API_KEY en Vercel); sin ella, solo van las noticias.
//   El cupo gratis son 10.000 puntos por día y cada tanda gasta unos 300.
//
// Instagram y TikTok no dejan leer sus videos ni sus vistas desde un programa.

export type Hallazgo = { c: string; titulo: string; url: string; de: string; cuando: string; vistas: number | null };

const NOTICIAS = [
  "viral (TikTok OR Instagram OR reel) (receta OR snack OR desayuno OR saludable) when:21d",
  '"se volvió viral" (receta OR alimento OR snack) when:21d',
  'tendencia alimentación saludable (snacks OR "frutos secos" OR proteína OR semillas) when:21d',
  "(reels OR TikTok) tendencias marcas comercios contenido when:30d",
];
const VIDEOS = ["receta saludable", "snack saludable", "tienda saludable"];
/** Seis horas guardado: varias tareas el mismo día no vuelven a pedir lo mismo. */
const GUARDAR = 6 * 3600;

const limpio = (t: string) =>
  t.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
const traer = (url: string) => fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: GUARDAR } });

/** Lee el listado de Google Noticias. Los títulos vienen «Título - Diario». */
export function leerNoticias(xml: string, cuantas: number) {
  return xml.split("<item>").slice(1).flatMap((i) => {
    const campo = (n: string) => limpio(i.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] ?? "");
    const titulo = campo("title"), url = campo("link"), fecha = new Date(campo("pubDate"));
    if (!titulo || !url.startsWith("https://") || Number.isNaN(fecha.getTime())) return [];
    const de = campo("source") || titulo.split(" - ").pop()!;
    return [{ titulo: titulo.endsWith(` - ${de}`) ? titulo.slice(0, -de.length - 3) : titulo, url, de, fecha }];
  }).sort((a, b) => b.fecha.getTime() - a.fecha.getTime()).slice(0, cuantas);
}

export async function traerNoticias(q: string): Promise<string> {
  const r = await traer(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=es-419&gl=AR&ceid=AR:es-419`);
  if (!r.ok) throw new Error(`Google Noticias ${r.status}`);
  return r.text();
}
const noticias = async (q: string) => leerNoticias(await traerNoticias(q), 9).map((n) => ({ ...n, vistas: null as number | null }));

async function videos(q: string, clave: string) {
  // Desde el comienzo del día: así el pedido es igual todo el día y sale de lo guardado.
  const desde = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) + "T00:00:00Z";
  const buscar = new URLSearchParams({ part: "snippet", type: "video", videoDuration: "short", order: "viewCount", publishedAfter: desde, regionCode: "AR", relevanceLanguage: "es", maxResults: "10", q, key: clave });
  const r = await traer(`https://www.googleapis.com/youtube/v3/search?${buscar}`);
  // El error no se copia tal cual: la dirección lleva la clave.
  if (!r.ok) throw new Error(`YouTube ${r.status}`);
  const items = ((await r.json()) as { items?: { id: { videoId: string }; snippet: { title: string; channelTitle: string; publishedAt: string } }[] }).items ?? [];
  if (!items.length) return [];
  const e = await traer(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "statistics", id: items.map((i) => i.id.videoId).join(","), key: clave })}`);
  const vistas = new Map((e.ok ? (((await e.json()) as { items?: { id: string; statistics: { viewCount?: string } }[] }).items ?? []) : []).map((v) => [v.id, Number(v.statistics.viewCount ?? 0)]));
  return items.map((i) => ({ titulo: limpio(i.snippet.title), url: `https://www.youtube.com/watch?v=${i.id.videoId}`, de: `YouTube, ${limpio(i.snippet.channelTitle)}`, fecha: new Date(i.snippet.publishedAt), vistas: vistas.get(i.id.videoId) ?? null }));
}

/** Nunca falla: si una fuente no contesta, siguen las otras. */
export async function buscarTendencias(): Promise<{ hallazgos: Hallazgo[]; conVideos: boolean }> {
  const clave = process.env.YOUTUBE_API_KEY?.trim();
  const listo = async <T>(p: Promise<T[]>) => p.catch((e: unknown) => { console.error(`[tendencias] ${e instanceof Error ? e.message : "no contestó"}`); return [] as T[]; });
  const [n, v] = await Promise.all([Promise.all(NOTICIAS.map((q) => listo(noticias(q)))), clave ? Promise.all(VIDEOS.map((q) => listo(videos(q, clave)))) : Promise.resolve([])]);
  const vistos = new Set<string>();
  const unicos = <T extends { titulo: string; url: string }>(l: T[]) => l.filter((x) => { const k = x.titulo.toLowerCase().slice(0, 60); return vistos.has(k) || vistos.has(x.url) ? false : (vistos.add(k), vistos.add(x.url), true); });
  const vid = unicos(v.flat()).sort((a, b) => (b.vistas ?? 0) - (a.vistas ?? 0)).slice(0, 18);
  const todo = [...vid, ...unicos(n.flat())];
  return { conVideos: vid.length > 0, hallazgos: todo.map((x, i) => ({ c: `L${i + 1}`, titulo: x.titulo.slice(0, 160), url: x.url, de: x.de.slice(0, 60), cuando: x.fecha.toISOString().slice(0, 10), vistas: x.vistas })) };
}

export const tendenciasEnTexto = (h: Hallazgo[]) => h.map((x) => `- ${x.c} · ${x.titulo} · ${x.de} · ${x.cuando}${x.vistas ? ` · ${x.vistas.toLocaleString("es-AR")} vistas` : ""}`).join("\n");
