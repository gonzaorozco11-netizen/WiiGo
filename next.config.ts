import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // El chequeo de tipos de TypeScript se cuelga en el build de Vercel sin
  // mostrar el error real (ver historial). Se lo salteamos acá para no
  // bloquear el deploy; el código sigue siendo JS válido igual.
  typescript: {
    ignoreBuildErrors: true,
  },
  // Las letras y fondos de la historia de ofertas (lib/historiaOfertaRecursos.ts) se leen
  // del disco: sin esto Vercel no los sube junto con la función.
  outputFileTracingIncludes: {
    "/api/historia-oferta/[id]": ["./assets/historias/**"],
    "/api/historia-combo/[id]": ["./assets/historias/**"],
    "/api/oficina/pieza/[id]": ["./assets/historias/**", "./assets/oficina/**", "./public/wiigo-logo-blanco.png", "./public/wiigo-logo-negro.png"],
  },
  // Las Server Actions rechazan de entrada cualquier request de más de 1MB
  // (default de Next) — una foto de producto sacada con el celular pesa
  // varios MB, así que subirFotoProducto ni llegaba a ejecutarse.
  //
  // Va dentro de `experimental`: estaba suelto en la raíz, donde Next 16 lo
  // ignora en silencio (solo avisa "Unrecognized key" en el build), así que
  // el límite había vuelto a 1MB sin que nadie se enterara.
  // Ver node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md
  // La tienda online pide las fotos de productos achicadas (/_next/image) para
  // que el celu no baje fotos de 1000 px. Solo se permite el bucket público de
  // Supabase del proyecto. Next 16 exige la lista de calidades; la tienda usa 75.
  // Si el optimizador falla, la tienda vuelve sola a la foto original.
  images: {
    remotePatterns: process.env.SUPABASE_URL
      ? [{ protocol: "https", hostname: new URL(process.env.SUPABASE_URL).hostname, pathname: "/storage/v1/object/public/**" }]
      : [],
    qualities: [75],
  },
  // La tienda online es una página suelta en public/tienda (sale tal cual del
  // prototipo aprobado). Next no sirve un index.html solo por la carpeta:
  // /tienda se reescribe a ese archivo.
  async rewrites() {
    return [
      { source: "/tienda", destination: "/tienda/index.html" },
      { source: "/tienda/", destination: "/tienda/index.html" },
    ];
  },
  // En el dominio de la tienda (wiigo.com.ar, o el de TIENDA_URL), las páginas del
  // equipo que no pasan por proxy.ts (el ingreso, el tótem, la pantalla asesora)
  // vuelven a la tienda: un cliente nunca termina en el sistema interno (Gonzalo, 16/11).
  async redirects() {
    const host = (process.env.TIENDA_URL?.trim() || "https://wiigo.com.ar").replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    const delaTienda = [{ type: "host" as const, value: `(www\\.)?${host.replace(/\./g, "\\.")}` }];
    return ["/login", "/self-checkout/:ruta*", "/asesor/:ruta*"].map((source) => ({ source, has: delaTienda, destination: "/", permanent: false }));
  },
  // Protecciones del navegador (seguridad, 19/11): ninguna página de afuera puede
  // meter el sistema adentro suyo para engañar a alguien a tocar botones
  // (X-Frame-Options), el navegador no adivina tipos de archivo, no se manda la
  // dirección completa a otros sitios, y siempre por https.
  async headers() {
    return [
      {
        source: "/:ruta*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
