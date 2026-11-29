// La pantalla de «cargando» de todo el sistema (Gonzalo, 29/11: «la tablet a los
// operativos necesito que les sea mucho más ágil para pasar de un dato al otro»).
//
// Al tocar otra pantalla, el menú y los avisos quedan (no se vuelven a armar) y en
// el lugar del contenido aparece esto al instante, mientras el servidor arma la
// pantalla nueva. Antes no había nada que mostrar y la tablet se quedaba en la
// pantalla vieja hasta tener la nueva completa: parecía que el toque no entraba.
// Next la tiene lista de antemano para los links que se ven (prefetch), por eso
// el cambio es inmediato. Liviana a propósito: unos bloques grises, sin datos.
export default function Cargando() {
  return (
    <div className="animate-pulse" role="status" aria-label="Cargando la pantalla">
      <div className="h-7 w-56 max-w-[70%] rounded-lg bg-neutral-200" />
      <div className="mt-2 h-4 w-80 max-w-[90%] rounded bg-neutral-200/80" />
      <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-28 rounded-2xl border border-neutral-200 bg-white" />
        ))}
      </div>
      <span className="sr-only">Cargando…</span>
    </div>
  );
}
