// Los 10 diseños de la historia de Instagram de una oferta (Gonzalo, 19/12; maqueta
// «Historias de ofertas»). Con el estilo de las historias de WiiGo: fondos con textura
// (salvia, carbón, cemento), carteles redondeados, sticker con el logo de la marca, la
// «w» siempre presente y los precios grandes en Barlow Condensed. Van rotando para que
// el feed no se vea siempre igual.
//
// Se dibuja en el servidor con next/og (app/api/historia-oferta/[id]/route.tsx). Reglas
// de next/og: todo en flex, sin ::after, las imágenes con ancho y alto. Este archivo no
// importa nada del proyecto, así se puede probar suelto.
import type { CSSProperties, ReactNode } from "react";

export const CANTIDAD_DISENOS = 10;

export type Imagen = { src: string; w: number; h: number };
/** oferta: con el % (19/12). nuevo / volvio: producto que entró o que volvió a la góndola (19/12). */
export type TipoHistoria = "oferta" | "nuevo" | "volvio";
export type DatosHistoriaOferta = {
  tipo?: TipoHistoria;
  nombre: string;
  marca: string;
  lista: number;
  oferta: number;
  /** Lo que sale pagando en efectivo (ya con la oferta). Si no es más barato, no se muestra. */
  efectivo?: number | null;
  porcentaje: number;
  foto: Imagen | null;
  logo: Imagen | null;
};
export type Recursos = {
  fondo: { salvia: string; carbon: string; cemento: string };
  w: { claro: string; oscuro: string; salvia: string };
  logoNegro: Imagen;
};

const CARBON = "#2b2b29";
const SALVIA = "#b9bea6";
const CREMA = "#f3f1e7";
const GRIS = "#55554f";
const C = "Barlow Condensed";
const SERIF = "Instrument Serif";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

/** «CHIA PUDDINGS OMEGA3 x280GR - GRANGER» → «Chia puddings omega3 x280gr», cortado para que entre en 2 líneas. */
export function nombreCorto(nombre: string, max = 44) {
  const base = nombre.split(" - ")[0].trim();
  const may = (base.match(/[A-ZÁÉÍÓÚÑ]/g) ?? []).length;
  const letras = (base.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ]/g) ?? []).length;
  let t = may > letras * 0.7 ? base.toLowerCase() : base;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (t.length > max) t = t.slice(0, max).replace(/\s+\S*$/, "");
  return t;
}

const fila = (s: CSSProperties = {}): CSSProperties => ({ display: "flex", alignItems: "center", ...s });
const col = (s: CSSProperties = {}): CSSProperties => ({ display: "flex", flexDirection: "column", alignItems: "center", ...s });

function Pill({ children, s }: { children: ReactNode; s?: CSSProperties }) {
  return <div style={fila({ justifyContent: "center", borderRadius: 999, lineHeight: 1, whiteSpace: "nowrap", ...s })}>{children}</div>;
}

/** Precio tachado con la raya inclinada (como en las historias de la marca). */
function Tach({ texto, grosor = 7 }: { texto: string; grosor?: number }) {
  return (
    <div style={{ display: "flex", position: "relative" }}>
      {texto}
      <div style={{ position: "absolute", left: "-4%", width: "108%", top: "50%", height: grosor, background: "currentColor", borderRadius: 4, transform: "rotate(-6deg)" }} />
    </div>
  );
}

/** La foto metida en una caja (ancho × alto), sin deformar. */
function Foto({ f, w, h, max, apretado }: { f: Imagen | null; w: number; h: number; max?: number; apretado?: boolean }) {
  if (!f) return null;
  // 19/12: lo alto y finito (botellas, frascos) se veía chico porque lo limita la altura:
  // se le da más alto, que de ancho le sobra (hasta «max» en los diseños más apretados).
  // «apretado»: oferta con precio tachado + efectivo, no hay lugar para agrandar.
  const flaco = f.h / f.w;
  const alto = apretado ? h * 0.88 : Math.min(flaco > 2.5 ? h * 1.35 : flaco > 1.5 ? h * 1.2 : h, max ?? Infinity);
  const k = Math.min(w / f.w, alto / f.h);
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={f.src} width={Math.round(f.w * k)} height={Math.round(f.h * k)} />;
}

function Off({ pct, palabra, fondo, tinta, s, borde }: { pct: number; palabra?: string | null; fondo: string; tinta: string; s?: CSSProperties; borde?: boolean }) {
  if (palabra)
    return (
      <div
        style={col({
          position: "absolute",
          justifyContent: "center",
          width: 290,
          height: 290,
          borderRadius: 999,
          background: fondo,
          color: tinta,
          transform: "rotate(-8deg)",
          boxShadow: "6px 14px 24px rgba(0,0,0,0.28)",
          ...(borde ? { border: `12px solid ${CREMA}` } : {}),
          ...s,
        })}
      >
        <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: palabra.length > 5 ? 74 : 86, letterSpacing: 2 }}>{palabra}</div>
      </div>
    );
  return (
    <div
      style={col({
        position: "absolute",
        justifyContent: "center",
        width: 290,
        height: 290,
        borderRadius: 999,
        background: fondo,
        color: tinta,
        transform: "rotate(-8deg)",
        boxShadow: "6px 14px 24px rgba(0,0,0,0.28)",
        // next/og no acepta valores undefined en el estilo.
        ...(borde ? { border: `12px solid ${CREMA}` } : {}),
        ...s,
      })}
    >
      <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 140, lineHeight: 0.85 }}>{`${pct}%`}</div>
      <div style={{ display: "flex", fontFamily: C, fontWeight: 700, fontSize: 54, letterSpacing: 5 }}>OFF</div>
    </div>
  );
}

function Sticker({ logo, tam = 210, s }: { logo: Imagen | null; tam?: number; s?: CSSProperties }) {
  if (!logo) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img
      src={logo.src}
      width={tam}
      height={tam}
      style={{ position: "absolute", borderRadius: 30, border: `12px solid ${CREMA}`, boxShadow: "8px 16px 26px rgba(0,0,0,0.35)", objectFit: "cover", ...s }}
    />
  );
}

function W({ src, alto = 78, s }: { src: string; alto?: number; s?: CSSProperties }) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={src} height={alto} width={Math.round(alto * (288 / 220))} style={s} />;
}

/** Precio viejo y nuevo encimados: el nuevo apoyado sobre el borde del viejo, sin taparle los números. */
/** Sin descuento (producto nuevo o que volvió): un solo precio, grande. */
function PrecioSolo({ precio, fondo, tinta }: { precio: number; fondo: string; tinta: string }) {
  return (
    <Pill s={{ background: fondo, color: tinta, fontFamily: C, fontWeight: 800, fontSize: 150, padding: "22px 70px 28px", transform: "rotate(-3deg)", boxShadow: "6px 14px 24px rgba(0,0,0,0.25)" }}>
      {pesos(precio)}
    </Pill>
  );
}

function Encimados({ antes, ahora, fondoAntes, tintaAntes, fondoAhora, tintaAhora }: { antes: number; ahora: number; fondoAntes: string; tintaAntes: string; fondoAhora: string; tintaAhora: string }) {
  if (antes <= ahora) return <PrecioSolo precio={ahora} fondo={fondoAhora} tinta={tintaAhora} />;
  return (
    <div style={col()}>
      <Pill s={{ background: fondoAntes, color: tintaAntes, fontFamily: C, fontWeight: 700, fontSize: 84, padding: "18px 50px 52px", transform: "translateX(-60px) rotate(-2deg)" }}>
        <Tach texto={pesos(antes)} />
      </Pill>
      <Pill
        s={{
          background: fondoAhora,
          color: tintaAhora,
          fontFamily: C,
          fontWeight: 800,
          fontSize: 150,
          padding: "22px 70px 28px",
          marginTop: -38,
          transform: "translateX(40px) rotate(-3deg)",
          boxShadow: "6px 14px 24px rgba(0,0,0,0.25)",
        }}
      >
        {pesos(ahora)}
      </Pill>
    </div>
  );
}

function AlLado({ antes, ahora, tinta, fondoAhora, tintaAhora, nuevoPrimero }: { antes: number; ahora: number; tinta: string; fondoAhora: string; tintaAhora: string; nuevoPrimero?: boolean }) {
  if (antes <= ahora) return <PrecioSolo precio={ahora} fondo={fondoAhora} tinta={tintaAhora} />;
  const viejo = (
    <div style={{ display: "flex", fontFamily: C, fontWeight: 700, fontSize: 80, color: tinta, opacity: 0.7 }}>
      <Tach texto={pesos(antes)} grosor={6} />
    </div>
  );
  const nuevo = <Pill s={{ background: fondoAhora, color: tintaAhora, fontFamily: C, fontWeight: 800, fontSize: 150, padding: "22px 70px 28px", boxShadow: "6px 14px 24px rgba(0,0,0,0.25)" }}>{pesos(ahora)}</Pill>;
  return nuevoPrimero ? (
    <div style={fila({ gap: 30 })}>
      {nuevo}
      {viejo}
    </div>
  ) : (
    <div style={fila({ gap: 30 })}>
      {viejo}
      {nuevo}
    </div>
  );
}

const Nom = ({ t, s }: { t: string; s?: CSSProperties }) => (
  <div style={{ display: "flex", justifyContent: "center", textAlign: "center", fontFamily: C, fontWeight: 700, fontSize: 72, lineHeight: 1.02, textTransform: "uppercase", maxWidth: 900, ...s }}>{t}</div>
);
const Sub = ({ t, s }: { t: string; s?: CSSProperties }) => (
  <div style={{ display: "flex", fontFamily: C, fontWeight: 600, fontSize: 44, letterSpacing: 6, textTransform: "uppercase", textAlign: "center", ...s }}>{t}</div>
);
const Ret = ({ children, s }: { children: ReactNode; s?: CSSProperties }) => (
  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", textAlign: "center", fontFamily: C, fontWeight: 600, fontSize: 46, lineHeight: 1.2, ...s }}>{children}</div>
);
const Cab = ({ t, s }: { t: string; s?: CSSProperties }) => <Pill s={{ fontFamily: SERIF, fontStyle: "italic", fontSize: 96, padding: "26px 70px 30px", ...s }}>{t}</Pill>;

function Lienzo({ fondo, tinta, children, s }: { fondo: string; tinta: string; children: ReactNode; s?: CSSProperties }) {
  return (
    <div
      style={col({
        width: 1080,
        height: 1920,
        backgroundImage: `url(${fondo})`,
        backgroundSize: "1080px 1920px",
        color: tinta,
        padding: "190px 80px 90px",
        gap: 34,
        ...s,
      })}
    >
      {children}
    </div>
  );
}

/** La escena del producto: ocupa lo que sobra; adentro, la foto centrada y lo que va encima. */
function Escena({ children, s }: { children: ReactNode; s?: CSSProperties }) {
  return <div style={fila({ position: "relative", flexGrow: 1, width: "100%", justifyContent: "center", ...s })}>{children}</div>;
}

const RETIRO = "Arístides Villanueva 256";
const STOCK_OFERTA = "Hasta acabar stock";

/** Arma el diseño `n` (0 a 9). */
export function disenoHistoriaOferta(n: number, d: DatosHistoriaOferta, r: Recursos) {
  const nom = nombreCorto(d.nombre);
  const p = d.porcentaje;
  const tipo = d.tipo ?? "oferta";
  // Lo que cambia entre una oferta y un producto nuevo / que volvió.
  const sello = tipo === "nuevo" ? "NUEVO" : tipo === "volvio" ? "VOLVIÓ" : null;
  const titulo = tipo === "nuevo" ? "Nuevo en la Estación" : tipo === "volvio" ? "Volvió a la Estación" : "Oferta de la Estación";
  const STOCK = tipo === "nuevo" ? "Ya está en el local" : tipo === "volvio" ? "De vuelta en la góndola" : STOCK_OFERTA;
  const frase = tipo === "nuevo" ? "llegó algo nuevo" : tipo === "volvio" ? "volvió lo que buscabas" : "tu antojo está en oferta";
  // 19/12: abajo del precio, el de efectivo (si es más barato).
  const ef = (tinta: string, s?: CSSProperties) =>
    d.efectivo && d.efectivo < d.oferta - 1 ? (
      <Pill s={{ border: `4px solid ${tinta}`, color: tinta, fontFamily: C, fontWeight: 700, fontSize: 54, padding: "8px 40px 12px", ...s }}>{`En efectivo ${pesos(d.efectivo)}`}</Pill>
    ) : null;
  const apretado = tipo === "oferta" && !!d.efectivo && d.efectivo < d.oferta - 1;
  switch (((n % CANTIDAD_DISENOS) + CANTIDAD_DISENOS) % CANTIDAD_DISENOS) {
    case 0: // Salvia, precios encimados
      return (
        <Lienzo fondo={r.fondo.salvia} tinta={CARBON}>
          <Cab t={titulo} s={{ border: `5px solid ${CARBON}` }} />
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={700} h={480} />
            <Off pct={p} palabra={sello} fondo={CARBON} tinta={CREMA} s={{ top: 0, right: 10 }} />
          </Escena>
          <Nom t={nom} />
          <Sub t={`${d.marca} · ${STOCK}`} />
          <Encimados antes={d.lista} ahora={d.oferta} fondoAntes={CARBON} tintaAntes={CREMA} fondoAhora={CREMA} tintaAhora={CARBON} />
          {ef(CARBON)}
          <Pill s={{ background: CARBON, color: CREMA, fontFamily: C, fontWeight: 600, fontSize: 46, padding: "24px 54px 28px" }}>{`Retiralo en ${RETIRO} · WiiGo`}</Pill>
          <W src={r.w.oscuro} />
        </Lienzo>
      );
    case 1: // Carbón, precios al lado
      return (
        <Lienzo fondo={r.fondo.carbon} tinta={CREMA}>
          <Cab t={titulo} s={{ border: `5px solid ${CREMA}` }} />
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={640} h={560} />
            <Sticker logo={d.logo} s={{ top: 0, left: 40, transform: "rotate(-6deg)" }} />
            <Off pct={p} palabra={sello} fondo={SALVIA} tinta={CARBON} s={{ top: 0, right: 10 }} />
          </Escena>
          <Nom t={nom} />
          <AlLado antes={d.lista} ahora={d.oferta} tinta={CREMA} fondoAhora={SALVIA} tintaAhora={CARBON} />
          {ef(CREMA)}
          <div style={col({ fontFamily: C, fontWeight: 600, fontSize: 46, lineHeight: 1.2, color: "#d8d7cd" })}>
            <div style={{ display: "flex" }}>{STOCK}</div>
            <div style={{ display: "flex" }}>{`Retiralo en ${RETIRO}, en WiiGo`}</div>
          </div>
          <W src={r.w.salvia} />
        </Lienzo>
      );
    case 2: // Cemento, nombre arriba
      return (
        <Lienzo fondo={r.fondo.cemento} tinta={CREMA}>
          <Pill s={{ background: CARBON, fontFamily: C, fontWeight: 700, fontSize: 76, padding: "30px 60px 34px", maxWidth: 920 }}>{nombreCorto(d.nombre, 26)}</Pill>
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={700} h={640} />
            <Off pct={p} palabra={sello} fondo={SALVIA} tinta={CARBON} borde s={{ top: 0, right: 10, transform: "rotate(10deg)" }} />
            <Sticker logo={d.logo} tam={200} s={{ bottom: 10, left: 30, transform: "rotate(-7deg)" }} />
          </Escena>
          <Encimados antes={d.lista} ahora={d.oferta} fondoAntes={CARBON} tintaAntes={CREMA} fondoAhora={SALVIA} tintaAhora={CARBON} />
          {ef(CREMA)}
          <Sub t={STOCK} />
          <Ret>{`Retiralo en ${RETIRO}, en WiiGo`}</Ret>
          <W src={r.w.claro} />
        </Lienzo>
      );
    case 3: // El % manda (como la de Crislo)
      return (
        <Lienzo fondo={r.fondo.salvia} tinta={CARBON} s={{ gap: 40 }}>
          <Cab t="Tenemos una sorpresa" s={{ border: `5px solid ${CARBON}` }} />
          {sello ? (
            <div style={fila({ background: CARBON, color: CREMA, borderRadius: 46, padding: "34px 70px 30px", transform: "rotate(-3deg)", boxShadow: "8px 18px 28px rgba(0,0,0,0.3)", fontFamily: C, fontWeight: 800, fontSize: 180, lineHeight: 0.85 })}>
              {sello}
            </div>
          ) : (
            <div style={fila({ alignItems: "flex-start", gap: 16, background: CARBON, color: CREMA, borderRadius: 46, padding: "40px 70px 30px", transform: "rotate(-3deg)", boxShadow: "8px 18px 28px rgba(0,0,0,0.3)" })}>
              <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 300, lineHeight: 0.8 }}>{String(p)}</div>
              <div style={col({ fontFamily: C, fontWeight: 800, fontSize: 130, lineHeight: 0.85 })}>
                <div style={{ display: "flex" }}>%</div>
                <div style={{ display: "flex", fontSize: 90, fontWeight: 700 }}>off</div>
              </div>
            </div>
          )}
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={560} h={420} max={480} />
            <Sticker logo={d.logo} s={{ top: 20, left: 40, transform: "rotate(-6deg)" }} />
          </Escena>
          <Nom t={nom} s={{ fontSize: 64 }} />
          <AlLado antes={d.lista} ahora={d.oferta} tinta={CARBON} fondoAhora={CARBON} tintaAhora={CREMA} />
          {ef(CARBON)}
          <Pill s={{ background: CARBON, color: CREMA, fontFamily: C, fontWeight: 600, fontSize: 42, padding: "24px 54px 28px" }}>{`${STOCK} · ${RETIRO}`}</Pill>
          <W src={r.w.oscuro} />
        </Lienzo>
      );
    case 4: // Marcas de la Estación
      return (
        <Lienzo fondo={r.fondo.carbon} tinta={CREMA}>
          <Cab t="Marcas de la Estación" s={{ border: `5px solid ${CREMA}` }} />
          {d.logo ? (
            // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
            <img src={d.logo.src} width={280} height={280} style={{ borderRadius: 30, border: `12px solid ${CREMA}`, objectFit: "cover", transform: "rotate(-4deg)", boxShadow: "8px 16px 26px rgba(0,0,0,0.35)" }} />
          ) : (
            <Sub t={d.marca} s={{ fontSize: 60 }} />
          )}
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={660} h={380} />
            <Off pct={p} palabra={sello} fondo={SALVIA} tinta={CARBON} s={{ bottom: 0, right: 10 }} />
          </Escena>
          <Nom t={nom} s={{ fontSize: 66 }} />
          <Encimados antes={d.lista} ahora={d.oferta} fondoAntes={GRIS} tintaAntes={CREMA} fondoAhora={SALVIA} tintaAhora={CARBON} />
          {ef(CREMA)}
          <Ret s={{ fontWeight: 500 }}>{`${STOCK} · Retiralo en ${RETIRO}`}</Ret>
          <W src={r.w.salvia} />
        </Lienzo>
      );
    case 5: // Número gigante
      return (
        <Lienzo fondo={r.fondo.cemento} tinta={CREMA} s={{ alignItems: "stretch" }}>
          <div style={fila({ justifyContent: "space-between" })}>
            <W src={r.w.claro} alto={80} />
            <Sub t={STOCK} s={{ fontSize: 42 }} />
          </div>
          <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: sello ? 300 : 420, lineHeight: 0.8, letterSpacing: sello ? 0 : -6 }}>{sello ?? `−${p}%`}</div>
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={680} h={520} />
            <Sticker logo={d.logo} s={{ left: -10, top: 10, transform: "rotate(-6deg)" }} />
          </Escena>
          <Nom t={nom} s={{ justifyContent: "flex-start", textAlign: "left" }} />
          <div style={fila()}>
            <AlLado antes={d.lista} ahora={d.oferta} tinta={CREMA} fondoAhora={CARBON} tintaAhora={CREMA} nuevoPrimero />
          </div>
          {ef(CREMA, { alignSelf: "flex-start" })}
          <Ret s={{ justifyContent: "flex-start", textAlign: "left" }}>{`Retiralo en ${RETIRO}, en WiiGo`}</Ret>
        </Lienzo>
      );
    case 6: // La previa (con frase)
      return (
        <Lienzo fondo={r.fondo.carbon} tinta={CREMA} s={{ gap: 26 }}>
          {/* 23/12 (Gonzalo: «¿tiene sentido "Recién llegado / Y en la Estación / llegó algo nuevo"?»):
              para nuevo y volvió decía «nuevo» tres veces y el producto iba en letra chica abajo.
              Ahora: la frase, el NOMBRE grande y una línea corta. La oferta queda como estaba. */}
          {/* next/og no acomoda bien un <></>: va en un bloque en columna. */}
          {tipo === "oferta" ? (
            <div style={col({ gap: 26 })}>
              <Cab t="Ya se siente el finde" s={{ background: SALVIA, color: CARBON, fontSize: 100 }} />
              <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 130, lineHeight: 0.95, textTransform: "uppercase" }}>Y en la Estación</div>
              <Cab t={frase} s={{ border: `5px solid ${CREMA}`, fontSize: 80, padding: "24px 56px 28px" }} />
            </div>
          ) : (
            <div style={col({ gap: 30 })}>
              <Cab t={tipo === "nuevo" ? "Recién llegado" : "Lo pidieron y volvió"} s={{ background: SALVIA, color: CARBON, fontSize: 100 }} />
              <div style={{ display: "flex", justifyContent: "center", fontFamily: C, fontWeight: 800, fontSize: nom.length > 22 ? 96 : 118, lineHeight: 0.95, textTransform: "uppercase", textAlign: "center", maxWidth: 940 }}>
                {nombreCorto(d.nombre, 34)}
              </div>
            </div>
          )}
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={640} h={tipo === "oferta" ? 460 : 560} />
            <Off pct={p} palabra={sello} fondo={SALVIA} tinta={CARBON} s={{ top: 0, left: 20 }} />
          </Escena>
          <Encimados antes={d.lista} ahora={d.oferta} fondoAntes={GRIS} tintaAntes={CREMA} fondoAhora={CREMA} tintaAhora={CARBON} />
          {ef(CREMA)}
          <Ret s={{ fontWeight: 500 }}>{tipo === "oferta" ? `${nombreCorto(d.nombre, 30)} · ${STOCK}` : `Retiralo en ${RETIRO}, en WiiGo`}</Ret>
          <W src={r.w.salvia} />
        </Lienzo>
      );
    case 7: // Antes y ahora
      return (
        <Lienzo fondo={r.fondo.salvia} tinta={CARBON}>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={r.logoNegro.src} height={90} width={Math.round((90 * r.logoNegro.w) / r.logoNegro.h)} />
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={680} h={620} />
            <Sticker logo={d.logo} s={{ left: 30, bottom: 30, transform: "rotate(-6deg)" }} />
          </Escena>
          <Nom t={nom} />
          {sello ? (
            <div style={col({ background: CARBON, color: CREMA, borderRadius: 40, padding: "26px 70px", gap: 6, transform: "rotate(-3deg)" })}>
              <Sub t={tipo === "nuevo" ? "Nuevo en WiiGo" : "Volvió"} s={{ fontSize: 40, fontWeight: 700, letterSpacing: 5, color: SALVIA }} />
              <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 130 }}>{pesos(d.oferta)}</div>
            </div>
          ) : (
          <div style={fila({ gap: 26 })}>
            <div style={col({ background: CREMA, borderRadius: 40, padding: "26px 50px", gap: 6 })}>
              <Sub t="Antes" s={{ fontSize: 40, fontWeight: 700, letterSpacing: 5 }} />
              <div style={{ display: "flex", fontFamily: C, fontWeight: 700, fontSize: 96 }}>
                <Tach texto={pesos(d.lista)} grosor={6} />
              </div>
            </div>
            <div style={col({ background: CARBON, color: CREMA, borderRadius: 40, padding: "26px 50px", gap: 6, transform: "rotate(-3deg)" })}>
              <Sub t={`Ahora −${p}%`} s={{ fontSize: 40, fontWeight: 700, letterSpacing: 5, color: SALVIA }} />
              <div style={{ display: "flex", fontFamily: C, fontWeight: 800, fontSize: 120 }}>{pesos(d.oferta)}</div>
            </div>
          </div>
          )}
          {ef(CARBON)}
          <Pill s={{ background: CARBON, color: CREMA, fontFamily: C, fontWeight: 600, fontSize: 46, padding: "24px 54px 28px" }}>{`${STOCK} · ${RETIRO}`}</Pill>
        </Lienzo>
      );
    case 8: // Se van rápido
      return (
        <Lienzo fondo={r.fondo.cemento} tinta={CREMA}>
          <Cab t="Se van rápido" s={{ background: CARBON }} />
          <Escena>
            <Foto apretado={apretado} f={d.foto} w={660} h={600} max={640} />
            <Sticker logo={d.logo} s={{ top: 10, left: 30, transform: "rotate(-8deg)" }} />
            <Off pct={p} palabra={sello} fondo={SALVIA} tinta={CARBON} borde s={{ top: 0, right: 10, transform: "rotate(8deg)" }} />
          </Escena>
          <Nom t={nom} />
          <Encimados antes={d.lista} ahora={d.oferta} fondoAntes={CARBON} tintaAntes={CREMA} fondoAhora={CREMA} tintaAhora={CARBON} />
          {ef(CREMA)}
          <Pill s={{ background: CARBON, color: CREMA, fontFamily: C, fontWeight: 600, fontSize: 46, padding: "24px 54px 28px" }}>{`${STOCK} · ${RETIRO}`}</Pill>
          <W src={r.w.claro} />
        </Lienzo>
      );
    default: // Tarjeta clara
      return (
        <Lienzo fondo={r.fondo.salvia} tinta={CARBON} s={{ gap: 30 }}>
          <Cab t={titulo} s={{ border: `5px solid ${CARBON}` }} />
          <Escena s={{ background: CREMA, borderRadius: 60, boxShadow: "8px 18px 30px rgba(0,0,0,0.18)" }}>
            <Foto apretado={apretado} f={d.foto} w={720} h={720} />
            <Sticker logo={d.logo} s={{ top: -40, left: -20, transform: "rotate(-6deg)" }} />
            <Off pct={p} palabra={sello} fondo={CARBON} tinta={CREMA} s={{ top: -40, right: -20 }} />
          </Escena>
          <Nom t={nom} />
          <AlLado antes={d.lista} ahora={d.oferta} tinta={CARBON} fondoAhora={CARBON} tintaAhora={CREMA} />
          {ef(CARBON)}
          <Sub t={`${STOCK} · ${RETIRO}`} s={{ fontSize: 38, letterSpacing: 3 }} />
          <W src={r.w.oscuro} />
        </Lienzo>
      );
  }
}
