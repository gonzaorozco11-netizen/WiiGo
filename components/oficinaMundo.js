// El mundo 3D de la oficina (/oficina): el edificio, los agentes, el pizarrón y la carpeta que va
// de uno a otro. Solo dibuja y camina; los paneles y las tareas los maneja OficinaApp.tsx.
// Medidas en metros. El pasillo va de x=0 a x=28, con cuatro áreas de cada lado; el área de
// Gonzalo está al final (x>28). Usa three r128, que carga la pantalla.
export function crearMundo(T, { lienzo, carteles, palo: pal }, { abrirArea, alAcercarse }) {
  let R = null;
  try { R = new T.WebGLRenderer({ canvas: lienzo, antialias: true }); } catch {}
  if (!R) return null;
  const corte = new AbortController(), oir = (n, f) => addEventListener(n, f, { signal: corte.signal }); let vivo = true;
  const QUIETO = matchMedia("(prefers-reduced-motion:reduce)").matches;
  R.outputEncoding = T.sRGBEncoding; R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
  const E = new T.Scene(); E.background = col("#cfd9c4"); E.fog = new T.Fog(col("#cfd9c4"), 26, 52);
  const cam = new T.PerspectiveCamera(34, 1, 0.1, 90);
  E.add(new T.HemisphereLight(0xfff6e4, 0x8d957e, 0.5));
  const sol = new T.DirectionalLight(0xfff0d2, 0.58); sol.castShadow = true; sol.shadow.mapSize.set(2048, 2048);
  Object.assign(sol.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 45 }); sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.03; E.add(sol, sol.target);

  function col(h) { return new T.Color(h).convertSRGBToLinear(); }
  const mats = {}, mat = (h) => (mats[h] = mats[h] || new T.MeshStandardMaterial({ color: col(h), roughness: 0.86 }));
  const choques = [];
  function pon(g, h, x, y, z, padre, o) { const m = new T.Mesh(g, typeof h === "string" ? mat(h) : h); m.position.set(x, y, z); m.castShadow = !(o && o.sinS); m.receiveShadow = true; (padre || E).add(m); return m; }
  const caja = (w, h, d, c, x, y, z, padre, o) => pon(new T.BoxGeometry(w, h, d), c, x, y + h / 2, z, padre, o);
  const cil = (r1, r2, h, c, x, y, z, padre, n) => pon(new T.CylinderGeometry(r1, r2, h, n || 20), c, x, y + h / 2, z, padre);
  const bola = (r, c, x, y, z, padre) => pon(new T.SphereGeometry(r, 18, 14), c, x, y, z, padre);
  const choca = (x, z, w, d) => choques.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]);
  function mueble(w, h, d, c, x, y, z) { choca(x, z, w, d); return caja(w, h, d, c, x, y, z); }
  function pared(x1, z1, x2, z2, h, c) { const w = Math.abs(x2 - x1) || 0.18, d = Math.abs(z2 - z1) || 0.18, x = (x1 + x2) / 2, z = (z1 + z2) / 2; caja(w, h, d, c || "#f1ead9", x, 0, z); caja(w + 0.02, 0.07, d + 0.02, "#c58a4b", x, h, z, null, { sinS: true }); choca(x, z, w, d); }
  function planta(x, z, s) { cil(0.24 * s, 0.18 * s, 0.42 * s, "#f6f1e4", x, 0, z); for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283, m = bola(0.26 * s, i % 2 ? "#3f7d4d" : "#2f6a40", x + Math.cos(a) * 0.17 * s, (0.75 + (i % 3) * 0.17) * s, z + Math.sin(a) * 0.17 * s); m.scale.set(0.75, 1.35, 0.75); } choca(x, z, 0.45 * s, 0.45 * s); }
  function pantalla(w, h, dibuja, x, y, z, ry) { const k = document.createElement("canvas"); k.width = 640; k.height = Math.round((640 * h) / w); const g = k.getContext("2d"); dibuja(g, k.width, k.height); const tx = new T.CanvasTexture(k); tx.encoding = T.sRGBEncoding; tx.anisotropy = 4; const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tx })); const gr = new T.Group(); gr.add(m); caja(w + 0.14, h + 0.14, 0.08, "#24372c", 0, -h / 2 - 0.07, -0.06, gr); gr.position.set(x, y, z); gr.rotation.y = ry || 0; E.add(gr); }

  // ---------------------------------------------------------------- personas
  function persona(o) {
    const g = new T.Group(), p = {}; const pierna = (x) => { const q = new T.Group(); q.position.set(x, 0.7, 0); cil(0.095, 0.085, 0.6, o.panta || "#33433a", 0, -0.6, 0, q, 12); caja(0.17, 0.1, 0.28, "#2a211a", 0, -0.7, 0.04, q); g.add(q); return q; };
    p.pi = pierna(-0.12); p.pd = pierna(0.12);
    p.tor = new T.Group(); g.add(p.tor); cil(0.235, 0.27, 0.6, o.ropa, 0, 0.66, 0, p.tor); bola(0.235, o.ropa, 0, 1.25, 0, p.tor).scale.set(1, 0.55, 0.9);
    if (o.delantal) { const d = caja(0.36, 0.46, 0.05, o.delantal, 0, 0.7, 0.245, p.tor); d.rotation.x = -0.05; }
    const brazo = (x) => { const q = new T.Group(); q.position.set(x, 1.24, 0); cil(0.068, 0.06, 0.42, o.ropa, 0, -0.42, 0, q, 12); bola(0.075, o.piel, 0, -0.47, 0, q); q.rotation.z = x > 0 ? 0.12 : -0.12; p.tor.add(q); return q; };
    p.bi = brazo(-0.3); p.bd = brazo(0.3);
    p.cab = new T.Group(); p.cab.position.y = 1.56; p.tor.add(p.cab); bola(0.215, o.piel, 0, 0, 0, p.cab).scale.set(0.95, 1.05, 0.95);
    const pe = pon(new T.SphereGeometry(0.235, 20, 14, 0, 6.283, 0, 1.75), o.pelo, 0, 0.035, -0.03, p.cab); pe.rotation.x = -0.28;
    if (o.largo) { const l = bola(0.2, o.pelo, 0, -0.13, -0.12, p.cab); l.scale.set(1.1, 1.35, 0.6); } if (o.rodete) bola(0.11, o.pelo, 0, 0.22, -0.13, p.cab);
    for (const x of [-0.075, 0.075]) bola(0.024, "#22201c", x, 0.01, 0.198, p.cab); if (o.lentes) for (const x of [-0.08, 0.08]) { const a = pon(new T.TorusGeometry(0.055, 0.011, 8, 18), "#22201c", x, 0.01, 0.205, p.cab); a.castShadow = false; }
    if (o.barba) { const b = bola(0.15, o.pelo, 0, -0.105, 0.075, p.cab); b.scale.set(1.05, 0.7, 0.85); }
    g.userData = p; E.add(g); return g;
  }
  function camina(g, t, v) { const p = g.userData, a = Math.sin(t * 10) * 0.62 * v; p.pi.rotation.x = a; p.pd.rotation.x = -a; p.bi.rotation.x = -a * 0.8; p.bd.rotation.x = a * 0.8; p.tor.position.y = Math.abs(Math.sin(t * 10)) * 0.035 * v; }

  // ---------------------------------------------------------------- edificio
  const suelo = new T.Mesh(new T.PlaneGeometry(120, 90), mat("#b9c7ab")); suelo.rotation.x = -Math.PI / 2; suelo.position.set(18, -0.06, 0); suelo.receiveShadow = true; E.add(suelo);
  const piso = (x, z, w, d, c) => { const m = new T.Mesh(new T.BoxGeometry(w, 0.1, d), mat(c)); m.position.set(x, -0.05, z); m.receiveShadow = true; E.add(m); return m; };
  piso(14, 0, 28, 5, "#d9c8a6"); for (let i = 0; i < 28; i += 1.4) { const l = caja(0.02, 0.004, 5, "#c7b48f", i, 0.001, 0, null, { sinS: true }); l.receiveShadow = true; }
  caja(25, 0.012, 1.5, "#2c5a41", 14.3, 0.004, 0, null, { sinS: true }); caja(24.6, 0.014, 1.2, "#376b4e", 14.3, 0.005, 0, null, { sinS: true });
  pared(0, -9, 28, -9, 2.9); pared(0, -9, 0, -1.1, 1); pared(0, 1.1, 0, 9, 1); pared(0, 9, 28, 9, 0.5);
  for (let i = 1; i < 4; i++) { pared(i * 7, -9, i * 7, -2.5, 1); pared(i * 7, 2.5, i * 7, 9, 1); }
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { pared(i * 7, s * 2.5, i * 7 + 2.4, s * 2.5, 1); pared(i * 7 + 4.6, s * 2.5, i * 7 + 7, s * 2.5, 1); }
  choca(-0.3, 0, 0.3, 2.4);

  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.fill(); };
  const letra = (g, t, x, y, s, c, a) => { g.fillStyle = c; g.font = `700 ${s}px "Instrument Sans",sans-serif`; g.textAlign = a || "left"; g.fillText(t, x, y); }, fondo = (g, w, h, c) => { g.fillStyle = c; g.fillRect(0, 0, w, h); };
  const DIB = {
    ten(g, w, h) { fondo(g, w, h, "#2b2036"); [["#ff8a6b", 90], ["#ffd047", 250], ["#7ad0c0", 410]].forEach(([c, x], i) => { g.fillStyle = c; rr(g, x, 46, 130, h - 92, 18); g.fillStyle = "#fff"; g.beginPath(); g.moveTo(x + 48, h / 2 - 28); g.lineTo(x + 92, h / 2); g.lineTo(x + 48, h / 2 + 28); g.fill(); }); },
    dis(g, w, h) { fondo(g, w, h, "#f6f1e4"); [["#256b43", "#ffd047"], ["#c9573f", "#f6f1e4"], ["#2f8f86", "#ffd047"], ["#8a5a29", "#f6f1e4"]].forEach(([c, k], i) => { g.fillStyle = c; g.fillRect(40 + i * 145, 36, 125, h - 72); g.fillStyle = k; rr(g, 56 + i * 145, 60, 93, 16, 8); rr(g, 56 + i * 145, 86, 60, 10, 5); g.beginPath(); g.arc(102 + i * 145, h - 100, 34, 0, 7); g.fill(); }); },
    num(g, w, h) { fondo(g, w, h, "#12303a"); [60, 96, 84, 140, 128, 190].forEach((v, i) => { g.fillStyle = i === 5 ? "#ffd047" : "#4aa3a8"; rr(g, 70 + i * 86, h - 50 - v, 56, v, 8); }); letra(g, "¿Qué funcionó?", w / 2, 62, 34, "#fff", "center"); },
    con(g, w, h) { fondo(g, w, h, "#fbf6ea"); ["Stock", "Precio", "Texto", "Tu OK"].forEach((t, i) => { const y = 70 + i * 66; g.fillStyle = i < 3 ? "#256b43" : "#c77a12"; g.beginPath(); g.arc(90, y - 12, 20, 0, 7); g.fill(); letra(g, i < 3 ? "✓" : "!", 90, y, 28, "#fff", "center"); letra(g, t, 135, y, 38, "#20301f"); }); },
    ven(g, w, h) { fondo(g, w, h, "#fff4d6"); letra(g, "¿Qué se vende?", 36, 60, 40, "#5b3a00"); [400, 300, 210].forEach((v, i) => { g.fillStyle = i ? "#f0bd73" : "#e39a3b"; rr(g, 36, 96 + i * 66, v, 44, 10); }); },
    fin(g, w, h) { fondo(g, w, h, "#17324a"); letra(g, "Entra", 60, 80, 36, "#9fe0b0"); letra(g, "Sale", 60, 200, 36, "#ffb48a"); g.fillStyle = "#4fbf77"; rr(g, 200, 44, 370, 50, 14); g.fillStyle = "#ef8354"; rr(g, 200, 164, 300, 50, 14); },
    cta(g, w, h) { fondo(g, w, h, "#f3efe4"); g.fillStyle = "#7a3f3f"; g.fillRect(0, 0, w, 66); letra(g, "Vencimientos", 34, 46, 38, "#fff"); for (let i = 0; i < 21; i++) { g.fillStyle = i === 9 || i === 16 ? "#c4553f" : "#ddd5c1"; rr(g, 40 + (i % 7) * 82, 92 + Math.floor(i / 7) * 74, 66, 58, 8); } },
    rrh(g, w, h) { fondo(g, w, h, "#e4f0e2"); letra(g, "El equipo", 36, 62, 40, "#1c4a30"); ["#256b43", "#2a6f86", "#c9573f"].forEach((c, i) => { const x = 130 + i * 180; g.fillStyle = c; g.beginPath(); g.arc(x, 170, 38, 0, 7); g.fill(); rr(g, x - 62, 222, 124, 80, 34); }); },
  };
  const SALAS = {
    ten: { i: 0, s: -1, c: "#e9d7ea", p: { piel: "#e2b08c", pelo: "#5a2d1c", ropa: "#c9573f", largo: 1 } }, dis: { i: 1, s: -1, c: "#dfe7cc", p: { piel: "#f0c9a6", pelo: "#1f1a17", ropa: "#2f8f86", rodete: 1 } },
    num: { i: 2, s: -1, c: "#cfe2e4", p: { piel: "#b97f56", pelo: "#231a14", ropa: "#3a5f9c", lentes: 1 } }, con: { i: 3, s: -1, c: "#f0e2bd", p: { piel: "#f2cdb0", pelo: "#8a4a22", ropa: "#6a4b8f", largo: 1, lentes: 1 } },
    ven: { i: 0, s: 1, c: "#f5dfae", p: { piel: "#dba47c", pelo: "#3a2417", ropa: "#d98a1f", barba: 1 } }, fin: { i: 1, s: 1, c: "#c9d8e6", p: { piel: "#eec3a0", pelo: "#6b6660", ropa: "#2b4a6b", lentes: 1 } },
    cta: { i: 2, s: 1, c: "#ead1c9", p: { piel: "#e8b892", pelo: "#2a1a14", ropa: "#8a3f3f", rodete: 1, lentes: 1 } }, rrh: { i: 3, s: 1, c: "#d3e6cf", p: { piel: "#c98f66", pelo: "#a8a29a", ropa: "#3f8a55", largo: 1 } },
  };
  // Cada agente trabaja sentado: `b` es el lado del pasillo (-1 fondo, 1 adelante). Los del fondo
  // miran hacia nosotros, así que la compu va al costado para no taparles la cara.
  function puesto(cx, cz, b, c) {
    const z = cz + b * 1.2, a = -b; mueble(2.2, 0.08, 0.95, "#c58a4b", cx, 0.7, z);
    for (const x of [-0.95, 0.95]) for (const d of [-0.38, 0.38]) caja(0.07, 0.7, 0.07, "#8a5d2c", cx + x, 0, z + d);
    // La compu: pantalla girada hacia quien trabaja, teclado y mouse.
    const pc = new T.Group(); caja(0.7, 0.44, 0.05, "#22302a", 0, 0.14, 0, pc); caja(0.62, 0.36, 0.01, "#eaf4f0", 0, 0.18, 0.03, pc, { sinS: true }); caja(0.62, 0.07, 0.012, c, 0, 0.47, 0.031, pc, { sinS: true });
    [0.4, 0.5, 0.28].forEach((w, n) => caja(w, 0.025, 0.012, "#5f7a6c", -0.27 + w / 2, 0.39 - n * 0.07, 0.031, pc, { sinS: true })); caja(0.08, 0.14, 0.05, "#22302a", 0, 0, -0.02, pc); caja(0.26, 0.02, 0.18, "#22302a", 0, 0, 0, pc);
    pc.position.set(cx + (b < 0 ? 0.68 : 0.42), 0.78, z + a * (b < 0 ? 0.02 : 0.22)); pc.rotation.y = b < 0 ? Math.PI + 0.75 : -0.22; E.add(pc);
    caja(0.52, 0.025, 0.18, "#efe9da", cx, 0.78, z - a * 0.27); caja(0.07, 0.03, 0.11, "#efe9da", cx + 0.38, 0.78, z - a * 0.27);
    // Papeles: una pila, hojas sueltas escritas, una carpeta, lapicero y taza.
    for (let n = 0; n < 5; n++) { const h = caja(0.3, 0.018, 0.4, n % 2 ? "#fffdf7" : "#efe6d2", cx - 0.82, 0.78 + n * 0.019, z + a * 0.12); h.rotation.y = (n - 2) * 0.09; }
    [[-0.42, 0.14, 0.25], [-0.14, 0.2, -0.18]].forEach(([x, d, r]) => { const g = new T.Group(); caja(0.26, 0.008, 0.36, "#fffdf7", 0, 0, 0, g); for (let n = 0; n < 4; n++) caja(n === 3 ? 0.1 : 0.18, 0.004, 0.018, "#93a394", n === 3 ? -0.04 : 0, 0.008, -0.11 + n * 0.065, g, { sinS: true }); g.position.set(cx + x, 0.782, z + a * d); g.rotation.y = r; E.add(g); });
    caja(0.3, 0.03, 0.4, c, cx + (b < 0 ? 0.22 : -0.55), 0.78, z - a * (b < 0 ? -0.2 : 0.2)).rotation.y = -0.2;
    cil(0.05, 0.045, 0.12, "#256b43", cx - 0.55, 0.78, z - a * 0.32); cil(0.055, 0.05, 0.13, "#22302a", cx + 0.98, 0.78, z - a * 0.3); ["#c9573f", "#ffd047", "#3a5f9c"].forEach((k, n) => cil(0.009, 0.009, 0.2, k, cx + 0.96 + n * 0.022, 0.8, z - a * 0.3, null, 6));
    // La silla.
    const sz = cz + b * 2.05; caja(0.5, 0.08, 0.48, "#2c4a3a", cx, 0.4, sz); caja(0.48, 0.5, 0.07, "#2c4a3a", cx, 0.52, sz + b * 0.28); cil(0.04, 0.04, 0.4, "#22302a", cx, 0, sz); cil(0.26, 0.28, 0.05, "#22302a", cx, 0, sz);
    // Biblioteca con biblioratos.
    const lx = cx - 2.35, lz = cz + b * 2.7; mueble(1.3, 1.02, 0.4, "#a56f38", lx, 0, lz); for (let e = 0; e < 2; e++) { caja(1.18, 0.4, 0.02, "#5e3717", lx, 0.07 + e * 0.48, lz + (b < 0 ? 0.2 : -0.2), null, { sinS: true }); for (let n = 0; n < 8; n++) caja(0.11, 0.32, 0.03, ["#c9573f", "#f6f1e4", "#256b43", "#ffd047", "#3a5f9c"][(n + e * 2) % 5], lx - 0.5 + n * 0.143, 0.07 + e * 0.48, lz + a * 0.22); }
    for (let n = 0; n < 4; n++) caja(0.4, 0.035, 0.28, n % 2 ? "#fffdf7" : c, lx - 0.25, 1.02 + n * 0.036, lz).rotation.y = (n - 1.5) * 0.12;
  }
  const agentes = {};
  for (const [k, s] of Object.entries(SALAS)) {
    const cx = s.i * 7 + 3.5, cz = s.s * 5.75, b = s.s; s.cx = cx; s.cz = cz;
    piso(cx, cz, 7, 6.5, s.c);
    const al = cil(1.95, 1.95, 0.015, "#fbf6ea", cx, 0.004, cz + b * 1.45, null, 40); al.castShadow = false; al.scale.z = 0.8;
    if (b < 0) pantalla(3.1, 1.45, DIB[k], cx + 0.2, 1.95, -8.84); else pantalla(1.95, 1.15, DIB[k], cx - 2.3, 1.55, 2.78);
    if (b > 0) { cil(0.04, 0.04, 0.9, "#24372c", cx - 3, 0, 2.76); cil(0.04, 0.04, 0.9, "#24372c", cx - 1.6, 0, 2.76); choca(cx - 2.3, 2.76, 2, 0.2); }
    const ez = cz + b * (b < 0 ? 1.75 : 1.5), px = cx + 2.35; puesto(cx, cz, b, s.c);
    if (k === "ten") { cil(0.03, 0.03, 1.5, "#2a2a2a", px, 0, ez); const a = pon(new T.TorusGeometry(0.42, 0.055, 12, 36), new T.MeshBasicMaterial({ color: 0xfff3d0 }), px, 1.75, ez); a.castShadow = false; caja(0.24, 0.44, 0.03, "#22302a", px, 1.53, ez); choca(px, ez, 0.7, 0.4); }
    if (k === "dis") { mueble(1.3, 0.75, 0.8, "#f6f1e4", px - 0.1, 0, ez); ["#c9573f", "#ffd047", "#256b43", "#3a5f9c"].forEach((c, i) => { const h = caja(0.24, 0.015, 0.34, c, px - 0.6 + i * 0.32, 0.76, ez + (i % 2) * 0.12 - 0.05); h.rotation.y = (i - 1.5) * 0.15; }); cil(0.09, 0.08, 0.2, "#22302a", px + 0.45, 0.76, ez - 0.22); }
    if (k === "num") { mueble(1, 1.7, 0.6, "#22302a", px, 0, ez - 0.2); for (let i = 0; i < 5; i++) caja(0.8, 0.05, 0.02, i % 2 ? "#4aa3a8" : "#ffd047", px, 0.3 + i * 0.28, ez + 0.11, null, { sinS: true }); }
    if (k === "con") { mueble(1.2, 1.05, 0.55, "#c58a4b", px, 0, ez - 0.2); for (let i = 0; i < 3; i++) { caja(1.08, 0.28, 0.02, "#e2b375", px, 0.08 + i * 0.33, ez + 0.085); caja(0.22, 0.04, 0.04, "#22302a", px, 0.2 + i * 0.33, ez + 0.11); } cil(0.12, 0.16, 0.14, "#256b43", px - 0.25, 1.05, ez - 0.2); cil(0.05, 0.05, 0.2, "#c58a4b", px - 0.25, 1.19, ez - 0.2); }
    if (k === "ven") { mueble(1.5, 0.08, 0.5, "#c58a4b", px, 1.5, ez + 0.6); for (let r = 0; r < 3; r++) { caja(1.5, 0.05, 0.5, "#c58a4b", px, 0.25 + r * 0.5, ez + 0.6); for (let i = 0; i < 5; i++) { const q = caja(0.2, 0.32, 0.14, ["#d9b27a", "#8fb37a", "#e8d6a8", "#c9573f", "#f0e6cc"][(i + r) % 5], px - 0.56 + i * 0.28, 0.3 + r * 0.5, ez + 0.6); q.rotation.y = (i - 2) * 0.05; } } for (const a of [-0.75, 0.75]) caja(0.06, 1.58, 0.5, "#8a5d2c", px + a, 0, ez + 0.6); }
    if (k === "fin") { mueble(1, 1.05, 0.8, "#3c4a55", px, 0, ez + 0.3); caja(0.84, 0.86, 0.03, "#536472", px, 0.1, ez - 0.12); const dd = cil(0.16, 0.16, 0.06, "#ffd047", px, 0.5, ez - 0.17); dd.rotation.x = Math.PI / 2; [3, 6, 4].forEach((n, i) => { for (let j = 0; j < n; j++) cil(0.1, 0.1, 0.035, j % 2 ? "#f3c33c" : "#ffda63", px - 0.28 + i * 0.27, 1.05 + j * 0.04, ez + 0.3); }); }
    if (k === "cta") for (const a of [-0.42, 0.42]) { mueble(0.74, 1.35, 0.6, a < 0 ? "#8a9a8e" : "#a3b1a4", px + a, 0, ez + 0.5); for (let i = 0; i < 4; i++) caja(0.62, 0.27, 0.02, "#cdd6cb", px + a, 0.07 + i * 0.32, ez + 0.19); }
    if (k === "rrh") { cil(0.62, 0.62, 0.07, "#c58a4b", px - 0.1, 0.68, ez); cil(0.08, 0.2, 0.68, "#8a5d2c", px - 0.1, 0, ez); choca(px - 0.1, ez, 1.1, 1.1); [[-0.95, 0.1], [0.75, 0.2], [-0.1, 0.95]].forEach(([a, d], i) => { cil(0.24, 0.24, 0.08, ["#c9573f", "#2f8f86", "#ffd047"][i], px + a, 0.42, ez + d); cil(0.05, 0.05, 0.42, "#6b4a24", px + a, 0, ez + d); }); }
    planta(cx + 2.95, cz - b * 2.75, 0.9);
    const g = persona(s.p); g.position.set(cx, -0.24, cz + b * 2.02); g.rotation.y = b < 0 ? 0 : Math.PI; choca(cx, cz + b * 2.05, 0.6, 0.7); g.userData.pi.rotation.x = g.userData.pd.rotation.x = -1.5; agentes[k] = { g, base: g.rotation.y, fase: s.i * 1.3 + (b > 0 ? 0.7 : 0), costado: b < 0 ? 0.4 : -0.3 };
  }
  // El área de Gonzalo
  piso(33.5, 0, 11, 14, "#e2cfa4"); pared(28, -7, 28, -1.4, 1); pared(28, 1.4, 28, 7, 1); pared(28, -7, 39, -7, 3.4, "#e9dfc6"); pared(39, -7, 39, 7, 1); pared(28, 7, 39, 7, 0.5);
  const alf = caja(6.2, 0.014, 3.6, "#8a3f2c", 33.5, 0.004, 1.2, null, { sinS: true }); alf.receiveShadow = true; caja(5.7, 0.016, 3.1, "#a85a3e", 33.5, 0.005, 1.2, null, { sinS: true });
  mueble(2.8, 0.1, 1.15, "#7a4a22", 33.5, 0.74, 2.7); for (const a of [-1.2, 1.2]) caja(0.16, 0.74, 0.95, "#5e3717", 33.5 + a, 0, 2.7); caja(0.7, 0.03, 0.46, "#fbf6ea", 33, 0.84, 2.65); caja(0.62, 0.42, 0.04, "#22302a", 34.3, 0.86, 2.9); cil(0.06, 0.055, 0.13, "#256b43", 32.4, 0.84, 2.5);
  mueble(2.6, 0.42, 0.95, "#376b4e", 30.6, 0, 5.6); caja(2.6, 0.45, 0.25, "#2c5a41", 30.6, 0.42, 5.95); planta(38.2, -6.1, 1.35); planta(28.9, -6.1, 1.35); planta(38.2, 6, 1.2); planta(0.8, -1.9, 1.1); planta(0.8, 1.9, 1.1);
  caja(9.4, 2.55, 0.1, "#a56f38", 33.5, 0.62, -6.88); const kp = document.createElement("canvas"); kp.width = 1820; kp.height = 470; const gp = kp.getContext("2d"), txp = new T.CanvasTexture(kp); txp.encoding = T.sRGBEncoding; txp.anisotropy = 8;
  const piz = new T.Mesh(new T.PlaneGeometry(9.1, 2.35), new T.MeshBasicMaterial({ map: txp })); piz.position.set(33.5, 1.895, -6.81); E.add(piz); caja(9.2, 0.07, 0.22, "#8a5a29", 33.5, 0.62, -6.72);
  // Lo que hay colgado: las tareas ya terminadas, con la foto del producto.
  let ult = { trabaja: null, pizarron: [], carteles: {} }; const imgs = {};
  function pintaPizarron() {
    gp.fillStyle = "#22372c"; gp.fillRect(0, 0, 1820, 470); const l = ult.pizarron.slice(0, 7);
    if (!l.length) { gp.fillStyle = "#f4f1e6"; gp.font = "600 54px sans-serif"; gp.textAlign = "center"; gp.fillText("Acá te llega todo para aprobar", 910, 250); }
    l.forEach((p, i) => {
      const x = 28 + i * 254, y = 40 + (i % 2) * 22, w = 236, h = 380, im = imgs[p.foto];
      gp.fillStyle = "#fffdf7"; gp.fillRect(x, y, w, h);
      if (p.foto && !im) { const n = new Image(); n.crossOrigin = "anonymous"; imgs[p.foto] = n; n.onload = () => vivo && pintaPizarron(); n.src = p.foto; }
      if (im && im.naturalWidth) { const e = Math.min(212 / im.naturalWidth, 212 / im.naturalHeight), a = im.naturalWidth * e, b = im.naturalHeight * e; gp.drawImage(im, x + (w - a) / 2, y + 14 + (212 - b) / 2, a, b); } else { gp.fillStyle = "#dfe7cc"; gp.fillRect(x + 12, y + 14, w - 24, 212); }
      gp.fillStyle = "#20301f"; gp.font = "700 27px sans-serif"; gp.textAlign = "left";
      const renglones = [""]; for (const pal2 of p.titulo.split(" ")) { const u = renglones.length - 1; if (renglones[u] && gp.measureText(renglones[u] + " " + pal2).width > w - 26) renglones.push(pal2); else renglones[u] = (renglones[u] + " " + pal2).trim(); }
      renglones.slice(0, 4).forEach((r, n) => gp.fillText(r, x + 13, y + 262 + n * 31, w - 26));
      gp.fillStyle = "#e0a63c"; gp.beginPath(); gp.arc(x + w / 2, y, 11, 0, 7); gp.fill();
      if (p.estado !== "PARA_APROBAR") { gp.fillStyle = "#0f1d1677"; gp.fillRect(x, y, w, h); gp.lineWidth = 22; gp.lineCap = gp.lineJoin = "round"; const cx = x + w / 2, cy = y + 170; gp.beginPath(); if (p.estado === "APROBADA") { gp.strokeStyle = "#8ff0ad"; gp.moveTo(cx - 55, cy); gp.lineTo(cx - 14, cy + 44); gp.lineTo(cx + 60, cy - 50); } else { gp.strokeStyle = "#ff9f8c"; gp.moveTo(cx - 45, cy - 45); gp.lineTo(cx + 45, cy + 45); gp.moveTo(cx + 45, cy - 45); gp.lineTo(cx - 45, cy + 45); } gp.stroke(); }
    });
    txp.needsUpdate = true; sucio = true;
  }

  // ---------------------------------------------------------------- caminar
  let pausa = false, sucio = true;
  const yo = persona({ piel: "#e6b48f", pelo: "#3b2618", ropa: "#f6f1e4", delantal: "#256b43", panta: "#3c4f66", barba: 1 }); yo.position.set(1.6, 0, 0.2); yo.rotation.y = Math.PI / 2;
  const RAD = 0.27, libre = (x, z) => !choques.some((c) => x > c[0] - RAD && x < c[1] + RAD && z > c[2] - RAD && z < c[3] + RAD);
  const zona = (x, z) => (x > 28 ? "yo" : Math.abs(z) <= 2.5 ? "pas" : (z < 0 ? "N" : "S") + Math.min(3, Math.floor(x / 7)));
  const puerta = (q) => (q === "yo" ? [[29.2, 0], [26.9, 0]] : [[+q[1] * 7 + 3.5, q[0] === "N" ? -3.4 : 3.4], [+q[1] * 7 + 3.5, q[0] === "N" ? -1.6 : 1.6]]);
  let ruta = [], trabado = 0, alLlegar = null; const teclas = {}; let palo = null;
  function irA(x, z, fin) { const a = zona(yo.position.x, yo.position.z), b = zona(x, z); ruta = []; if (a !== b) { if (a !== "pas") ruta.push(...puerta(a)); if (b !== "pas") ruta.push(...puerta(b).slice().reverse()); } ruta.push([x, z]); alLlegar = fin || null; trabado = 0; marca.position.set(x, 0.03, z); marca.visible = true; }
  const marca = new T.Mesh(new T.RingGeometry(0.2, 0.3, 28), new T.MeshBasicMaterial({ color: 0xffd047, transparent: true, opacity: 0.9 })); marca.rotation.x = -Math.PI / 2; marca.visible = false; E.add(marca);
  const destino = (k) => { if (k === "mia") return [33.5, -4.7]; const s = SALAS[k]; return [s.cx + 0.45, s.cz + s.s * 0.1]; };

  oir("keydown", (e) => { if (pausa || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; const k = e.key.toLowerCase(); if (/^(arrow(up|down|left|right)|[wasd])$/.test(k)) { teclas[k] = 1; ruta = []; marca.visible = false; e.preventDefault(); } if ((k === "e" || (k === "enter" && e.target.tagName !== "BUTTON")) && cerca) { e.preventDefault(); abrirArea(cerca); } });
  oir("keyup", (e) => { delete teclas[e.key.toLowerCase()]; }); oir("blur", () => { for (const k in teclas) delete teclas[k]; });
  const rayo = new T.Raycaster(), plano = new T.Plane(new T.Vector3(0, 1, 0), 0), pt = new T.Vector3(); let ini = null;
  lienzo.addEventListener("pointerdown", (e) => { if (pausa) return; ini = { x: e.clientX, y: e.clientY }; try { lienzo.setPointerCapture(e.pointerId); } catch {} });
  lienzo.addEventListener("pointermove", (e) => { if (!ini) return; const dx = e.clientX - ini.x, dy = e.clientY - ini.y, l = Math.hypot(dx, dy); if (!palo && l < 14) return; ruta = []; marca.visible = false; const m = Math.min(1, l / 48); palo = [(dx / l) * m, (dy / l) * m]; pal.style.display = "block"; pal.style.left = ini.x + "px"; pal.style.top = ini.y + "px"; pal.firstElementChild.style.transform = `translate(${palo[0] * 34}px,${palo[1] * 34}px)`; });
  const suelta = (e) => { if (ini && !palo && e.type === "pointerup") { rayo.setFromCamera({ x: (e.clientX / lienzo.clientWidth) * 2 - 1, y: -((e.clientY - lienzo.getBoundingClientRect().top) / lienzo.clientHeight) * 2 + 1 }, cam); const hit = rayo.intersectObjects([...Object.values(agentes).map((a) => a.g), piz], true)[0]; let k = null; if (hit) { let o = hit.object; if (o === piz) k = "mia"; else for (const [n, a] of Object.entries(agentes)) { let q = o; while (q) { if (q === a.g) k = n; q = q.parent; } } } if (k) ir(k); else if (rayo.ray.intersectPlane(plano, pt)) { const x = Math.max(0.5, Math.min(38.5, pt.x)), l = x > 28 ? 6.6 : 8.6; irA(x, Math.max(-l, Math.min(l, pt.z))); } } ini = null; palo = null; pal.style.display = "none"; };
  lienzo.addEventListener("pointerup", suelta); lienzo.addEventListener("pointercancel", suelta);
  function ir(k) { const [x, z] = destino(k); irA(x, z, () => abrirArea(k)); }

  // La carpeta amarilla: vuela por el pasillo hasta quien la tiene que trabajar.
  const carpeta = new T.Group(); caja(0.44, 0.05, 0.56, "#ffd047", 0, 0, 0, carpeta); caja(0.38, 0.03, 0.5, "#fffdf7", 0, 0.05, 0, carpeta); caja(0.16, 0.05, 0.1, "#ffd047", 0.13, 0, -0.32, carpeta); carpeta.visible = false; E.add(carpeta);
  let vuelo = [], quien = null;
  function llevar(k) {
    if (k === quien) return;
    const antes = quien, g = k && agentes[k].g.position, fin = k ? [g.x - 0.4, g.z - SALAS[k].s * 0.85] : [33.5, -6.2]; quien = k;
    if (!antes) carpeta.position.set(30, 1.35, 0);
    carpeta.visible = true; const a = zona(carpeta.position.x, carpeta.position.z), b = zona(...fin); vuelo = [];
    if (a !== b) { if (a !== "pas") vuelo.push(...puerta(a)); if (b !== "pas") vuelo.push(...puerta(b).slice().reverse()); }
    vuelo.push(fin);
  }

  // ---------------------------------------------------------------- cada cuadro
  let cerca = null, t = 0, ant = 0, vel = 0; const foco = new T.Vector3(yo.position.x, 0, 0), v3 = new T.Vector3(), et = {};
  for (const k of [...Object.keys(SALAS), "mia"]) { const d = document.createElement("div"); d.className = "cartel"; carteles.append(d); et[k] = d; }
  function medir() { const w = innerWidth, h = innerHeight; R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); sucio = true; } oir("resize", medir); medir();
  const gira = (a, b, k) => { let d = ((b - a + Math.PI) % (2 * Math.PI)) - Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * k; };
  function cuadro(ms) {
    if (!vivo) return;
    requestAnimationFrame(cuadro); const dt = Math.min(0.05, (ms - ant) / 1000 || 0.016); ant = ms; if (pausa) { if (sucio) { sucio = false; dibuja(); } return; } avanza(dt); dibuja();
  }
  function avanza(dt) {
    t += dt;
    let dx = 0, dz = 0; if (teclas.arrowleft || teclas.a) dx--; if (teclas.arrowright || teclas.d) dx++; if (teclas.arrowup || teclas.w) dz--; if (teclas.arrowdown || teclas.s) dz++; if (palo) [dx, dz] = palo;
    if (!dx && !dz && ruta.length) { const [x, z] = ruta[0], a = x - yo.position.x, b = z - yo.position.z, l = Math.hypot(a, b); if (l < 0.14) { ruta.shift(); if (!ruta.length) { marca.visible = false; const f = alLlegar; alLlegar = null; f && f(); } } else { dx = a / l; dz = b / l; } }
    const l = Math.hypot(dx, dz), mueve = l > 0.08; vel += ((mueve ? Math.min(1, l) : 0) - vel) * Math.min(1, dt * 12);
    if (mueve) { const n = Math.max(1, l), p = 4.1 * dt, nx = yo.position.x + (dx / n) * p, nz = yo.position.z + (dz / n) * p, ox = yo.position.x, oz = yo.position.z; if (libre(nx, yo.position.z)) yo.position.x = nx; if (libre(yo.position.x, nz)) yo.position.z = nz; yo.rotation.y = gira(yo.rotation.y, Math.atan2(dx, dz), Math.min(1, dt * 12)); if (ruta.length && Math.hypot(yo.position.x - ox, yo.position.z - oz) < p * 0.25) { trabado += dt; if (trabado > 0.35) { trabado = 0; if (ruta.length > 1) ruta.shift(); else { ruta = []; marca.visible = false; const f = alLlegar; alLlegar = null; f && f(); } } } else trabado = 0; }
    camina(yo, t, vel);
    if (carpeta.visible) { if (vuelo.length) { const [x, z] = vuelo[0], a = x - carpeta.position.x, b = z - carpeta.position.z, q = Math.hypot(a, b), v = Math.min(1, (7 * dt) / (q || 1)); carpeta.position.x += a * v; carpeta.position.z += b * v; if (q < 0.12) { vuelo.shift(); if (!vuelo.length && !quien) carpeta.visible = false; } } carpeta.position.y = 1.35 + (QUIETO ? 0 : Math.sin(t * 3) * 0.07); carpeta.rotation.y = QUIETO ? 0.4 : t * 0.9; }
    let c = null, m = 2.5; for (const [k, a] of Object.entries(agentes)) { const d = Math.hypot(a.g.position.x - yo.position.x, a.g.position.z - yo.position.z), tr = ult.trabaja === k; if (d < m) { m = d; c = k; } const p = a.g.userData;
      // Escriben y miran la compu. Si te acercás, giran hacia vos y saludan, salvo que estén con la carpeta.
      const mira = d < 3.4 ? Math.max(-1, Math.min(1, gira(0, Math.atan2(yo.position.x - a.g.position.x, yo.position.z - a.g.position.z) - a.base, 1))) : 0, saluda = d < 3.4 && !tr, k1 = Math.min(1, dt * 5);
      p.tor.rotation.y = gira(p.tor.rotation.y, mira * 0.45, k1); p.cab.rotation.y = gira(p.cab.rotation.y, mira ? mira * 0.55 : a.costado, k1);
      const r = QUIETO ? 0 : t * (tr ? 17 : 9) + a.fase, pausa1 = tr || QUIETO || Math.sin(t * 0.5 + a.fase * 3) > -0.55 ? 1 : 0;
      p.bi.rotation.x = -1.12 + Math.sin(r) * 0.07 * pausa1; p.bi.rotation.z = 0.12;
      p.bd.rotation.x += ((saluda ? -2.6 : -1.12 + Math.cos(r) * 0.07 * pausa1) - p.bd.rotation.x) * Math.min(1, dt * 12); p.bd.rotation.z = saluda && !QUIETO ? 0.3 + Math.sin(t * 9) * 0.28 : -0.12;
      p.cab.rotation.x = saluda ? 0 : 0.2 + (QUIETO ? 0 : Math.sin(t * 1.3 + a.fase) * 0.05); }
    if (yo.position.x > 28.6 && yo.position.z < -3.4) c = "mia"; if (c !== cerca) { cerca = c; alAcercarse(c); }
    if (marca.visible) marca.scale.setScalar(1 + Math.sin(t * 6) * 0.12);
    foco.lerp(v3.set(Math.max(cam.aspect < 0.9 ? 2.5 : 6.5, Math.min(cam.aspect < 0.9 ? 36 : 32.5, yo.position.x)), 0, yo.position.z), Math.min(1, dt * 5)); const vert = cam.aspect < 0.9, D = vert ? 21 : 16.5; cam.position.set(foco.x, D * 0.74, foco.z + D * 0.7); cam.lookAt(foco.x, 0.7, foco.z - (vert ? 0.2 : 0.9)); sol.position.set(foco.x - 7, 15, foco.z + 7); sol.target.position.copy(foco);
  }
  function dibuja() {
    R.render(E, cam);
    const W = innerWidth, H = innerHeight; for (const k in et) { if (k === "mia") v3.set(33.5, 3.75, -6.8); else v3.copy(agentes[k].g.position).setY(1.95); const d = Math.hypot(v3.x - yo.position.x, v3.z - yo.position.z); v3.project(cam); const x = (v3.x * 0.5 + 0.5) * W, y = (-v3.y * 0.5 + 0.5) * H, ve = v3.z < 1 && x > -60 && x < W + 60 && y > 40 && y < H; et[k].style.opacity = ve ? (d < 13 ? 1 : 0) : 0; et[k].style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`; }
  }
  requestAnimationFrame(cuadro);
  return {
    ir,
    avanza,
    donde: () => ({ yo: [yo.position.x, yo.position.z], carpeta: [carpeta.position.x, carpeta.position.z, carpeta.visible] }),
    pausa(p) { pausa = p; sucio = true; for (const k in teclas) delete teclas[k]; },
    estado(s) {
      ult = s; llevar(s.trabaja);
      for (const k in et) { const c = s.carteles[k]; if (!c) continue; const b = document.createElement("b"); b.textContent = c.nombre; et[k].replaceChildren(b, c.area ? " " + c.area : ""); if (c.nota) { const i = document.createElement("i"); i.textContent = c.nota; et[k].append(i); } if (c.numero) { const u = document.createElement("u"); u.textContent = c.numero; et[k].append(u); } }
      pintaPizarron();
    },
    destruir() { vivo = false; corte.abort(); for (const k in et) et[k].remove(); R.dispose(); },
  };
}
