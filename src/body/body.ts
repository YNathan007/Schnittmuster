/**
 * Verstellbarer 3D-Körper (Schaufensterpuppe). Alle Werte in cm.
 * Koordinaten: x zur Seite, y nach oben (Boden = 0), z nach vorne.
 *
 * Der Körper ist ein Abstandsfeld (negativ = innen) auf einem Gitter. Daraus entsteht
 * das sichtbare Netz, und der Stoff nutzt dasselbe Feld, um nicht in den Körper zu fallen.
 */

export interface BodyParams {
  groesse: number;
  schulter: number;
  hals: number;
  brust: number;
  taille: number;
  huefte: number;
  oberarm: number;
  handgelenk: number;
  armlaenge: number;
  oberschenkel: number;
  /** Formen von 0 bis 100 */
  bueste: number;
  bauch: number;
  po: number;
}

export type P3 = [number, number, number];

export interface Landmarks {
  /** Halsansatz seitlich: hier liegt der höchste Punkt der Schulternaht */
  neckY: number;
  neckZ: number;
  bustY: number;
  waistY: number;
  hipY: number;
  crotchY: number;
  kneeY: number;
}

export interface Body {
  marks: Landmarks;
  /** Punkt auf der Achse des rechten Arms, s cm unterhalb der Schulter */
  arm: (s: number) => P3;
  /** x-Position der Beinachse in Höhe y */
  legX: (y: number) => number;
  /** Umfang von Rumpf (ohne Arme) in Höhe y, wie mit dem Maßband */
  girth: (y: number) => number;
  sdf: Sdf;
  /** Dasselbe ohne Arme und Hände */
  sdfNoArms: Sdf;
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Glatte Kurve durch Stützpunkte ohne Überschwingen (monotone kubische Interpolation). */
function curve(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  const m = ys.map((_, i) => {
    if (i === 0) return d[0];
    if (i === n - 1) return d[n - 2];
    return d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  });
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h * m[i + 1]
    );
  };
}

/** Weiche Vereinigung zweier Formen. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function ellipsoid(x: number, y: number, z: number, a: number, b: number, c: number): number {
  const k0 = Math.hypot(x / a, y / b, z / c);
  if (k0 < 1e-6) return -Math.min(a, b, c);
  const k1 = Math.hypot(x / (a * a), y / (b * b), z / (c * c));
  return (k0 * (k0 - 1)) / k1;
}

/** Umfang wie mit dem Maßband: über Vertiefungen hinweg (konvexe Hülle). */
function tapeLength(pts: [number, number][]): number {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const h: [number, number][] = [];
    for (const q of list) {
      while (h.length > 1) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(q);
    }
    return h.slice(0, -1);
  };
  const hull = [...half(p), ...half(p.reverse())];
  return hull.reduce((s, a, i) => {
    const b = hull[(i + 1) % hull.length];
    return s + Math.hypot(a[0] - b[0], a[1] - b[1]);
  }, 0);
}

/** Umriss eines Querschnitts in Höhe y: von der Mitte aus nach außen suchen. */
function section(field: (x: number, y: number, z: number) => number, cx: number, y: number, cz: number, max: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    let lo = 0;
    let hi = max;
    for (let k = 0; k < 14; k++) {
      const r = (lo + hi) / 2;
      if (field(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r) < 0) lo = r;
      else hi = r;
    }
    pts.push([Math.cos(a) * lo, Math.sin(a) * lo]);
  }
  return pts;
}

/** Abstandsfeld auf einem Gitter mit Zwischenwerten. */
export class Sdf {
  constructor(
    readonly v: Float32Array,
    readonly nx: number,
    readonly ny: number,
    readonly nz: number,
    readonly x0: number,
    readonly y0: number,
    readonly z0: number,
    readonly h: number,
  ) {}

  /** Abstand zur Oberfläche; schreibt die Richtung nach außen in g. */
  sample(x: number, y: number, z: number, g: Float32Array | number[]): number {
    const { v, nx, ny, nz, h } = this;
    const fx = (x - this.x0) / h;
    const fy = (y - this.y0) / h;
    const fz = (z - this.z0) / h;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) {
      g[0] = g[1] = g[2] = 0;
      return 99;
    }
    const u = fx - i;
    const w = fy - j;
    const t = fz - k;
    const o = i + nx * (j + ny * k);
    const sy = nx;
    const sz = nx * ny;
    const a00 = v[o], a10 = v[o + 1], a01 = v[o + sy], a11 = v[o + sy + 1];
    const b00 = v[o + sz], b10 = v[o + sz + 1], b01 = v[o + sz + sy], b11 = v[o + sz + sy + 1];
    const a0 = a00 + (a10 - a00) * u, a1 = a01 + (a11 - a01) * u;
    const b0 = b00 + (b10 - b00) * u, b1 = b01 + (b11 - b01) * u;
    const a = a0 + (a1 - a0) * w, b = b0 + (b1 - b0) * w;
    const gx = ((a10 - a00) * (1 - w) + (a11 - a01) * w) * (1 - t) + ((b10 - b00) * (1 - w) + (b11 - b01) * w) * t;
    const gy = (a1 - a0) * (1 - t) + (b1 - b0) * t;
    const gz = b - a;
    const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    g[0] = gx / len;
    g[1] = gy / len;
    g[2] = gz / len;
    return a + (b - a) * t;
  }
}

const NT = 96; // Winkelschritte im Rumpf-Querschnitt
const DY = 0.5; // Höhenschritte der Tabellen

export function buildBody(p: BodyParams, cell = 1.25): Body {
  const head = 22.4 * Math.pow(p.groesse / 172, 0.45); // Kinder haben im Verhältnis größere Köpfe
  const f = (p.groesse - head) / (172 * 0.87); // Maßstab für alles unterhalb des Kinns
  const Y = (part: number) => part * 172 * f;

  const marks: Landmarks = {
    neckY: Y(0.843),
    neckZ: -1 * f,
    bustY: Y(0.722),
    waistY: Y(0.625),
    hipY: Y(0.52),
    crotchY: Y(0.462),
    kneeY: Y(0.28),
  };

  // ---------- Rumpf und Hals: Querschnitte übereinander ----------
  const st = [0.47, 0.52, 0.572, 0.625, 0.675, 0.722, 0.765, 0.795, 0.818, 0.836, 0.856, 0.89, 0.92];
  const sh = p.schulter / 44;
  const halfW = curve(st, [15.5, 17.3, 16.3, 13.8, 14.4, 15.4, 15.8 * sh, 15.8 * sh, 14 * sh, 8.8, 6.2, 5.7, 5.7]);
  const front = curve(st, [8, 9.6, 9.8, 9.3, 10, 10.6, 9.6, 8, 6.4, 5.6, 5.4, 5.6, 5.8]);
  const back = curve(st, [9.5, 10.8, 9.6, 8.6, 9.4, 10.3, 10.6, 10, 8.6, 7, 6.1, 5.9, 5.8]);
  const midZ = curve(st, [-0.5, -0.5, 0, 0.3, 0.1, -0.3, -0.9, -1.3, -1.5, -1.3, -0.7, 0.5, 1.2]);

  const yDomeB = Y(0.475);
  const hDomeB = 5 * f;
  const yDomeT = Y(0.9);
  const hDomeT = 5 * f;
  const yMin = yDomeB - hDomeB;
  const yMax = yDomeT + hDomeT;
  const rows = Math.ceil((yMax - yMin) / DY) + 1;
  const table = new Float32Array(rows * NT);
  const centerZ = new Float32Array(rows);

  const bust = (p.bueste / 100) * 6.5 * f;
  const belly = (p.bauch / 100) * 11 * f;
  const butt = (0.8 + (p.po / 100) * 4.5) * f;
  const bell = (d: number, s: number) => Math.exp(-(d * d) / (2 * s * s));

  // Faktoren, die die Querschnitte auf die gewünschten Umfänge bringen (Hüfte, Taille, Brust, Hals)
  const keys = [0.52, 0.625, 0.722, 0.862];
  const scale = [p.huefte / 95, p.taille / 73, p.brust / 85, p.hals / 37];

  function fillTorso() {
    const s = curve(keys, scale);
    for (let j = 0; j < rows; j++) {
      const y = yMin + j * DY;
      const part = y / (172 * f);
      // Schulterbereich: Breite kommt von der Schulterbreite, nicht vom Brustumfang
      const k = s(part);
      const upper = clamp((part - 0.735) / 0.06, 0, 1);
      const kx = k * (1 - upper) + (part < 0.83 ? 1 : k) * upper;
      const a = halfW(part) * kx;
      const bf = front(part) * k;
      const bb = back(part) * k;
      let dome = 1;
      if (y < yDomeB) dome = Math.sqrt(Math.max(0, 1 - ((yDomeB - y) / hDomeB) ** 2));
      if (y > yDomeT) dome = Math.sqrt(Math.max(0, 1 - ((y - yDomeT) / hDomeT) ** 2));
      centerZ[j] = midZ(part) * f;
      const dyBust = y - (marks.bustY - 0.5 * f);
      const vBust = bell(dyBust, (dyBust > 0 ? 5.6 : 3.7) * f);
      const vBelly = bell(y - Y(0.59), 8.5 * f);
      const vButt = bell(y - Y(0.508), (y > Y(0.508) ? 6 : 4.6) * f);
      const n = 2.35;
      for (let i = 0; i < NT; i++) {
        const t = (i / NT) * Math.PI * 2; // 0 = Seite, π/2 = vorne
        const c = Math.abs(Math.cos(t));
        const sn = Math.sin(t);
        const b = sn > 0 ? bf : bb;
        let r = Math.pow(Math.pow(c / a, n) + Math.pow(Math.abs(sn) / b, n), -1 / n);
        const fromFront = Math.abs(Math.atan2(Math.cos(t), sn)); // 0 = genau vorne
        const fromBack = Math.PI - fromFront;
        r += bust * vBust * bell(fromFront - 0.52, 0.27);
        r += belly * vBelly * bell(fromFront, 0.75);
        r += butt * vButt * bell(fromBack - 0.5, 0.36);
        table[j * NT + i] = r * dome;
      }
    }
  }

  function torso(x: number, y: number, z: number): number {
    const fj = clamp((y - yMin) / DY, 0, rows - 1.001);
    const j = Math.floor(fj);
    const u = fj - j;
    const dz = z - (centerZ[j] * (1 - u) + centerZ[j + 1] * u);
    const rho = Math.sqrt(x * x + dz * dz);
    let t = (Math.atan2(dz, x) / (Math.PI * 2)) * NT;
    if (t < 0) t += NT;
    const i = Math.floor(t) % NT;
    const w = t - Math.floor(t);
    const i1 = (i + 1) % NT;
    const o = j * NT;
    const r =
      (table[o + i] * (1 - w) + table[o + i1] * w) * (1 - u) + (table[o + NT + i] * (1 - w) + table[o + NT + i1] * w) * u;
    const over = y < yMin ? yMin - y : y > yMax ? y - yMax : 0;
    return over > 0 ? Math.hypot(Math.max(0, rho - r), over) : rho - r;
  }

  // ---------- Beine ----------
  const thighR = p.oberschenkel / (2 * Math.PI);
  const lower = Math.sqrt(p.oberschenkel / 57) * Math.sqrt(f);
  const legTopX = Math.max(thighR + 0.6, 7 * f);
  const ankleX = legTopX + 3.5 * f;
  const legX = (y: number) => ankleX + (legTopX - ankleX) * clamp(y / marks.crotchY, 0, 1.15);
  const legXs = [0, 0.045, 0.1, 0.205, 0.245, 0.285, 0.34, 0.4, 0.447, 0.5];
  let thighScale = 1;
  const legR = curve(legXs, [3.7 * lower, 3.7 * lower, 4.2 * lower, 5.8 * lower, 5.6 * lower, 5.9 * lower, 0.5 * (5.9 * lower + thighR), 0.92 * thighR, thighR, 0.93 * thighR]);
  const legZ = curve(legXs, [-2.2, -2.2, -2, -1.6, -0.9, -0.2, 0, 0, -0.2, -0.3]);
  const legTop = Y(0.5);

  function leg(x: number, y: number, z: number): number {
    const part = y / (172 * f);
    const yy = Math.min(y, legTop);
    const r = legR(part) * (part > 0.34 ? thighScale : 1);
    const dx = x - legX(yy);
    const dz = z - legZ(part) * f;
    const rad = Math.sqrt((dx / 0.96) ** 2 + (dz / 1.04) ** 2 + (y - yy) ** 2);
    let d = rad - r;
    if (y < 14 * f) {
      // Fuß: Ferse und Ballen, unten flach
      const px = x - ankleX - (z > 0 ? z * 0.12 : 0);
      const fz = z - 5.2 * f;
      const width = (3.6 + 0.09 * clamp(fz, -8, 8)) * f;
      const top = (4.6 - 0.2 * clamp(z, -4, 14)) * f;
      d = smin(d, ellipsoid(px, y - 1.2 * f, fz, width + 0.6, top, 12.8 * f), 3 * f);
      d = Math.max(d, -y);
    }
    return d;
  }

  // ---------- Arme (rechts, der linke ist gespiegelt) ----------
  const armR = p.oberarm / (2 * Math.PI);
  const wristR = p.handgelenk / (2 * Math.PI);
  const deltR = armR * 0.45 + 2.9 * f;
  const root: P3 = [(p.schulter / 2) * 0.95 - deltR * 0.85, Y(0.817) - deltR * 0.8 - 1.2 * f, -1.3 * f];
  const armLen = p.armlaenge - deltR * 0.4;
  const elbow = armLen * 0.55;
  const ang = (31 * Math.PI) / 180;
  const d1: P3 = [Math.sin(ang), -Math.cos(ang), 0];
  const ang2 = (25 * Math.PI) / 180;
  const fwd = 0.2;
  const d2: P3 = [Math.sin(ang2) * Math.cos(fwd), -Math.cos(ang2) * Math.cos(fwd), Math.sin(fwd)];
  const elbowP: P3 = [root[0] + d1[0] * elbow, root[1] + d1[1] * elbow, root[2] + d1[2] * elbow];
  const arm = (s: number): P3 =>
    s < elbow
      ? [root[0] + d1[0] * s, root[1] + d1[1] * s, root[2] + d1[2] * s]
      : [elbowP[0] + d2[0] * (s - elbow), elbowP[1] + d2[1] * (s - elbow), elbowP[2] + d2[2] * (s - elbow)];
  const armRad = curve(
    [0, 0.12, 0.28, 0.42, 0.55, 0.65, 0.85, 1].map((t) => t * armLen),
    [deltR, deltR * 1.0, armR, armR * 0.93, armR * 0.45 + wristR * 0.8, armR * 0.5 + wristR * 0.82, wristR * 1.2, wristR],
  );
  const wrist = arm(armLen);
  // Achsen der Hand: d2 = zu den Fingern, hz = Handbreite, hn = Handfläche
  const hz: P3 = [0, 0.2, 0.98];
  const hn: P3 = [d2[1] * hz[2] - d2[2] * hz[1], d2[2] * hz[0] - d2[0] * hz[2], d2[0] * hz[1] - d2[1] * hz[0]];
  const hs = f * 0.5 + (wristR / 2.7) * 0.5;

  function segDist(x: number, y: number, z: number, o: P3, d: P3, len: number, s0: number): number {
    const t = clamp((x - o[0]) * d[0] + (y - o[1]) * d[1] + (z - o[2]) * d[2], 0, len);
    return Math.hypot(x - o[0] - d[0] * t, y - o[1] - d[1] * t, z - o[2] - d[2] * t) - armRad(s0 + t);
  }
  function armField(x: number, y: number, z: number): number {
    let d = smin(segDist(x, y, z, root, d1, elbow, 0), segDist(x, y, z, elbowP, d2, armLen - elbow, elbow), 0.8);
    const wx = x - wrist[0];
    const wy = y - wrist[1];
    const wz = z - wrist[2];
    const l = (wx * d2[0] + wy * d2[1] + wz * d2[2]) / hs;
    if (l > -6) {
      const b = (wx * hz[0] + wy * hz[1] + wz * hz[2]) / hs;
      const n = (wx * hn[0] + wy * hn[1] + wz * hn[2]) / hs;
      let hand = smin(ellipsoid(l - 5, b, n, 6, 4.1, 2), ellipsoid(l - 11, b + 0.2, n, 7, 3.3, 1.7), 1.5);
      const tl = clamp((l - 2) * 0.87 + (b - 2.5) * 0.49, 0, 5.5);
      hand = smin(hand, Math.hypot(l - 2 - 0.87 * tl, b - 2.5 - 0.49 * tl, n) - 1.15, 1.2);
      d = smin(d, hand * hs, 1.5);
    }
    return d;
  }

  // ---------- Kopf ----------
  const hq = head / 22.4;
  const headY = p.groesse - 9 * hq;
  const headZ = 1.6 * f;
  function headField(x: number, y: number, z: number): number {
    const a = ellipsoid(x, y - headY, z - headZ + 0.8 * hq, 7.5 * hq, 9 * hq, 9.3 * hq);
    const b = ellipsoid(x, y - (headY - 6.6 * hq), z - headZ - 2.6 * hq, 5.2 * hq, 6.4 * hq, 6 * hq);
    return smin(a, b, 5 * hq);
  }

  const trunk = (x: number, y: number, z: number) => {
    let d = torso(x, y, z);
    if (y < Y(0.6)) d = smin(d, leg(Math.abs(x), y, z), 3.5 * f);
    return d;
  };

  // Umfänge nachmessen und nachstellen, bis sie stimmen
  const girth = (y: number) => tapeLength(section(trunk, 0, y, midZ(y / (172 * f)) * f, 60));
  const wanted = [p.huefte, p.taille, p.brust, p.hals];
  for (let round = 0; round < 7; round++) {
    fillTorso();
    for (let i = 0; i < 4; i++) {
      scale[i] = Math.max(0.2, scale[i] * Math.pow(wanted[i] / girth(Y(keys[i])), 1.15));
    }
    // Oberschenkel etwas unterhalb des Schritts messen, dort sind die Beine getrennt
    const yT = marks.crotchY - 5 * f;
    const g = tapeLength(section((x, y, z) => leg(x, y, z), legX(yT), yT, 0, 20));
    thighScale *= p.oberschenkel / g;
  }
  fillTorso();

  // ---------- Gitter füllen (eine Hälfte rechnen, die andere spiegeln) ----------
  const reach = wrist[0] + 14;
  const half = Math.ceil(reach / cell);
  const nx = half * 2 + 1;
  const ny = Math.ceil((p.groesse + 6) / cell) + 3;
  const zBack = -(Math.max(18, p.huefte / 5 + 7) + butt);
  const zFront = Math.max(26 * f, p.taille / 5 + 8 + belly, p.brust / 5 + 8 + bust);
  const nz = Math.ceil((zFront - zBack) / cell) + 1;
  const x0 = -half * cell;
  const y0 = -2 * cell;
  const raw = new Float32Array(nx * ny * nz);
  const rawNoArms = new Float32Array(raw.length);
  const armInner = root[0] - 9;
  for (let k = 0; k < nz; k++) {
    const z = zBack + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * cell;
      const row = nx * (j + ny * k);
      for (let i = 0; i <= half; i++) {
        const x = i * cell;
        let d = 99;
        if (x < 42) d = trunk(x, y, z);
        if (y > Y(0.8) && x < 25) d = smin(d, headField(x, y, z), 2.5 * f);
        rawNoArms[row + half + i] = rawNoArms[row + half - i] = d;
        if (x > armInner && y < Y(0.9)) d = smin(d, armField(x, y, z), 3.2 * f);
        raw[row + half + i] = raw[row + half - i] = d;
      }
    }
  }
  // Werte in echte Abstände umrechnen
  const distances = (raw: Float32Array) => {
    const v = new Float32Array(raw.length);
    const sz = nx * ny;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const o = i + nx * j + sz * k;
          const gx = (raw[i < nx - 1 ? o + 1 : o] - raw[i > 0 ? o - 1 : o]) / (2 * cell);
          const gy = (raw[j < ny - 1 ? o + nx : o] - raw[j > 0 ? o - nx : o]) / (2 * cell);
          const gz = (raw[k < nz - 1 ? o + sz : o] - raw[k > 0 ? o - sz : o]) / (2 * cell);
          v[o] = raw[o] / clamp(Math.sqrt(gx * gx + gy * gy + gz * gz), 0.8, 6);
        }
    return new Sdf(v, nx, ny, nz, x0, y0, zBack, cell);
  };

  const sdf = distances(raw);
  return { marks, arm, legX, girth, sdf, sdfNoArms: distances(rawNoArms), ...surface(sdf) };
}

/** Oberflächennetz aus dem Abstandsfeld („Surface Nets“). */
function surface(s: Sdf) {
  const { v, nx, ny, nz, h } = s;
  const sz = nx * ny;
  const id = new Int32Array(v.length).fill(-1);
  const pos: number[] = [];
  const index: number[] = [];
  const corner = [0, 1, nx, nx + 1, sz, sz + 1, sz + nx, sz + nx + 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const o = i + nx * j + sz * k;
        let mask = 0;
        for (let c = 0; c < 8; c++) if (v[o + corner[c]] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let x = 0, y = 0, z = 0, n = 0;
        for (let e = 0; e < 24; e += 2) {
          const a = edges[e];
          const b = edges[e + 1];
          if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const va = v[o + corner[a]];
          const t = va / (va - v[o + corner[b]]);
          x += (a & 1) + ((b & 1) - (a & 1)) * t;
          y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          z += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        id[o] = pos.length / 3;
        pos.push(s.x0 + (i + x / n) * h, s.y0 + (j + y / n) * h, s.z0 + (k + z / n) * h);
        // Vierecke um jede Gitterkante mit Vorzeichenwechsel
        const inside = v[o] < 0;
        const quad = (a: number, b: number, c: number, d: number, flip: boolean) =>
          flip ? index.push(a, c, b, a, d, c) : index.push(a, b, c, a, c, d);
        if (j > 0 && k > 0 && inside !== v[o + 1] < 0) quad(id[o - nx - sz], id[o - sz], id[o], id[o - nx], !inside);
        if (i > 0 && k > 0 && inside !== v[o + nx] < 0) quad(id[o - 1 - sz], id[o - 1], id[o], id[o - sz], !inside);
        if (i > 0 && j > 0 && inside !== v[o + sz] < 0) quad(id[o - 1 - nx], id[o - nx], id[o], id[o - 1], !inside);
      }

  const positions = new Float32Array(pos);
  const normals = new Float32Array(pos.length);
  const g = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) {
    // Punkte genau auf die Oberfläche schieben
    for (let r = 0; r < 2; r++) {
      const d = s.sample(positions[i], positions[i + 1], positions[i + 2], g);
      if (d > 50) break;
      for (let c = 0; c < 3; c++) positions[i + c] -= g[c] * d * 0.8;
    }
    const at = (dx: number, dy: number, dz: number) => {
      const d = s.sample(positions[i] + dx, positions[i + 1] + dy, positions[i + 2] + dz, g);
      return d > 50 ? 2 : d;
    };
    const x = at(h, 0, 0) - at(-h, 0, 0);
    const y = at(0, h, 0) - at(0, -h, 0);
    const z = at(0, 0, h) - at(0, 0, -h);
    const l = Math.hypot(x, y, z) || 1;
    normals[i] = x / l;
    normals[i + 1] = y / l;
    normals[i + 2] = z / l;
  }
  return { positions, normals, index: new Uint32Array(index) };
}
