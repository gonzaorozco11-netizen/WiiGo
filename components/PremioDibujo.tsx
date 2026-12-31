import { useId } from "react";

// Los premios dibujados y en movimiento (Gonzalo, 31/12): la etiqueta se hamaca, el mix salta
// de la bolsa, la hamburguesa se arma y el trago burbujea. Las animaciones están en
// components/objetivos.css y se apagan solas si el aparato pide menos movimiento.

export type TipoPremio = "descuento" | "mix" | "burger" | "trago";

export default function PremioDibujo({ tipo, texto }: { tipo: TipoPremio; texto?: string }) {
  const id = useId();
  if (tipo === "descuento")
    return (
      <svg viewBox="0 0 96 96" className="pdj" aria-hidden="true">
        <g className="hamaca">
          <path d="M48 3v12" stroke="#ffd047" strokeWidth="3" strokeLinecap="round" />
          <path d="M44 13.500a6 6 0 0 1 8 0l22 19a8 8 0 0 1 2.700 6V80a8 8 0 0 1-8 8H27.300a8 8 0 0 1-8-8V38.500a8 8 0 0 1 2.700-6z" fill="#1b8a4a" />
          <path d="M44 13.500a6 6 0 0 1 8 0l22 19a8 8 0 0 1 2.700 6v7L19.300 62V38.500a8 8 0 0 1 2.700-6z" fill="#fff" opacity=".12" />
          <circle cx="48" cy="27" r="4.500" fill="#fff" />
          <text x="48" y="61" textAnchor="middle" fill="#fff" style={{ fontSize: 25, fontWeight: 800, letterSpacing: -1 }}>
            {texto}
          </text>
          <text x="48" y="77" textAnchor="middle" fill="#fff" style={{ fontSize: 13, fontWeight: 700, letterSpacing: 1 }}>
            OFF
          </text>
        </g>
      </svg>
    );
  if (tipo === "mix")
    return (
      <svg viewBox="0 0 96 96" className="pdj" aria-hidden="true">
        <ellipse className="salta s1" cx="35" cy="27" rx="8" ry="5" fill="#b5713a" transform="rotate(-24 35 27)" />
        <circle className="salta s2" cx="51" cy="22" r="6.500" fill="#ffd047" stroke="#e8a92a" strokeWidth="2" />
        <ellipse className="salta s3" cx="64" cy="28" rx="6" ry="4.500" fill="#6b3f74" />
        <path d="M22 34h52l5 47a8 8 0 0 1-8 9H25a8 8 0 0 1-8-9z" fill="#d9a566" />
        <path d="M22 34h52l1.300 9H20.700z" fill="#b98345" />
        <circle cx="48" cy="66" r="15" fill="#fff" />
        <text x="48" y="71" textAnchor="middle" fill="#14703a" style={{ fontSize: 14, fontWeight: 800 }}>
          MIX
        </text>
      </svg>
    );
  if (tipo === "burger")
    return (
      <svg viewBox="0 0 96 96" className="pdj" aria-hidden="true">
        <path d="M13 74h70v3.500A10.500 10.500 0 0 1 72.500 88h-49A10.500 10.500 0 0 1 13 77.500z" fill="#e39a3b" />
        <g className="capa c1">
          <rect x="11" y="60" width="74" height="13" rx="6.500" fill="#6d3b22" />
          <path d="M20 65h14M44 64h10M64 65h12" stroke="#8a5133" strokeWidth="2.500" strokeLinecap="round" />
        </g>
        <path className="capa c2" d="M12 54h72l-13 11-11-9z" fill="#ffd047" />
        <path className="capa c3" d="M11 51c6.200 0 6.200 6 12.300 6s6.200-6 12.400-6 6.100 6 12.300 6 6.200-6 12.300-6 6.200 6 12.400 6 6.100-6 12.300-6" fill="none" stroke="#5cb648" strokeWidth="7" strokeLinecap="round" />
        <g className="capa c4">
          <path d="M13 46c0-19 15.600-30 35-30s35 11 35 30a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2z" fill="#eda945" />
          <path d="M19 38c2.500-10 12-16.500 24-17.500" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".45" />
          <g fill="#fff3d6">
            <ellipse cx="37" cy="29" rx="3" ry="1.900" transform="rotate(-20 37 29)" />
            <ellipse cx="51" cy="25" rx="3" ry="1.900" />
            <ellipse cx="64" cy="31" rx="3" ry="1.900" transform="rotate(24 64 31)" />
            <ellipse cx="49" cy="36" rx="3" ry="1.900" transform="rotate(10 49 36)" />
          </g>
        </g>
      </svg>
    );
  const copa = "M25 25h44l-5.500 58a6 6 0 0 1-6 5.400h-21a6 6 0 0 1-6-5.400z";
  return (
    <svg viewBox="0 0 96 96" className="pdj" aria-hidden="true">
      <defs>
        <clipPath id={id}>
          <path d={copa} />
        </clipPath>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb52e" />
          <stop offset="1" stopColor="#ee3f3f" />
        </linearGradient>
      </defs>
      <g className="brinda">
        <path d="M60 6 48 74" stroke="#8df0b4" strokeWidth="4" strokeLinecap="round" />
        <g clipPath={`url(#${id})`}>
          <path d={copa} fill="#fff" opacity=".16" />
          <path className="ola" d="M-30 38q8-5 16 0t16 0 16 0 16 0 16 0 16 0 16 0 16 0V96H-30z" fill={`url(#${id}g)`} />
          <rect className="hielo" x="35" y="42" width="13" height="13" rx="3" fill="#fff" opacity=".55" transform="rotate(-14 41 48)" />
          <rect className="hielo h2" x="49" y="48" width="12" height="12" rx="3" fill="#fff" opacity=".45" transform="rotate(18 55 54)" />
          <circle className="burb b1" cx="39" cy="80" r="2.200" fill="#fff" />
          <circle className="burb b2" cx="48" cy="82" r="1.700" fill="#fff" />
          <circle className="burb b3" cx="56" cy="79" r="2" fill="#fff" />
        </g>
        <path d={copa} fill="none" stroke="#dfe6e2" strokeWidth="3" strokeLinejoin="round" />
        <g>
          <circle cx="71" cy="25" r="12.500" fill="#ff9d2e" />
          <circle cx="71" cy="25" r="9.500" fill="#ffe3a8" />
          <path d="M71 16v18M62 25h18M64.700 18.700l12.600 12.600M77.300 18.700 64.700 31.300" stroke="#ff9d2e" strokeWidth="1.700" />
        </g>
      </g>
    </svg>
  );
}
