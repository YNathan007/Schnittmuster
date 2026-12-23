import { carve, ellipsoid, footShape, handShape, headShape, norm, smin } from "./anatomy";

/**
 * Verstellbarer 3D-Körper (Schaufensterpuppe). Alle Werte in cm.
 * Koordinaten: x zur Seite, y nach oben (Boden = 0), z nach vorne.
 *
 * Der Körper ist ein Abstandsfeld (negativ = innen). Auf einem groben Gitter nutzt es der Stoff,
 * um nicht in den Körper zu fallen. Das sichtbare Netz entsteht feiner aus demselben Feld,
 * nur mit ausgearbeitetem Kopf, Händen und Füßen (anatomy.ts).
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
  /** Sichtbares Netz. coarse = schnelle Vorschau, solange noch an den Reglern gezogen wird */
  mesh: (coarse?: boolean) => BodyMesh;
}

export interface BodyMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Helligkeit je Punkt: 1 = frei, kleiner = in einer Vertiefung */
  shade: Float32Array;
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

const NT = 144; // Winkelschritte im Rumpf-Querschnitt
const DY = 0.5; // Höhenschritte der Tabellen

export function buildBody(p: BodyParams, cell = 1.25): Body {
  const head = 23.2 * Math.pow(p.groesse / 172, 0.45); // Kinder haben im Verhältnis größere Köpfe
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
  const halfW = curve(st, [15.5, 17.3, 16.3, 13.8, 14.4, 15.4, 15.8 * sh, 15.8 * sh, 14 * sh, 8.8, 6.2, 5.3, 4.4]);
  const front = curve(st, [8, 9.6, 9.8, 9.3, 10, 10.6, 9.6, 8, 6.4, 5.6, 5.4, 4.4, 2.6]);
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

  // Muskeln und Knochen: Höhe (Anteil), Winkel ab vorne bzw. hinten, Breite in beiden Richtungen, Stärke in cm
  const lean = 1 - (p.bauch / 100) * 0.85;
  const flat = 1 - Math.min(1, p.bueste / 35);
  type Bump = [part: number, angle: number, sPart: number, sAngle: number, cm: number];
  const frontBumps: Bump[] = [
    [0.744, 0.56, 0.022, 0.34, 1.0 * flat * lean], // Brustmuskel
    [0.7, 0.55, 0.009, 0.32, -0.35 * flat * lean],
    [0.75, 0, 0.034, 0.1, -0.45 * lean], // Brustbein
    [0.645, 0, 0.034, 0.08, -0.4 * lean], // Bauchmitte
    [0.645, 0.27, 0.04, 0.12, 0.3 * lean],
    [0.685, 0.62, 0.012, 0.2, 0.35 * lean], // Rippenbogen
    [0.552, 0.85, 0.014, 0.16, 0.45 * lean], // Beckenknochen
    [0.817, 0, 0.006, 0.12, -0.6], // Kehlgrube
  ];
  const backBumps: Bump[] = [
    [0.69, 0, 0.075, 0.09, -0.75], // Wirbelsäule
    [0.63, 0.28, 0.035, 0.13, 0.5 * lean], // Rückenstrecker
    [0.768, 0.62, 0.022, 0.17, 0.75], // Schulterblatt
    [0.735, 0.4, 0.012, 0.2, -0.25],
    [0.497, 0, 0.018, 0.1, -1.1 - butt * 0.3], // Pofalte
    [0.57, 0.32, 0.008, 0.08, -0.25], // Kreuzbeingrübchen
  ];
  function muscles(part: number, fromFront: number, fromBack: number): number {
    let r = 0;
    for (const [bp, ba, sp, sa, h] of frontBumps) if (Math.abs(part - bp) < 3 * sp) r += h * bell(part - bp, sp) * bell(fromFront - ba, sa);
    for (const [bp, ba, sp, sa, h] of backBumps) if (Math.abs(part - bp) < 3 * sp) r += h * bell(part - bp, sp) * bell(fromBack - ba, sa);
    // Schlüsselbein: steigt von der Kehlgrube zur Schulter leicht an, darüber eine Mulde
    const bone = 0.811 + 0.012 * fromFront;
    const along = clamp((fromFront - 0.1) / 0.15, 0, 1) * clamp((1.25 - fromFront) / 0.3, 0, 1);
    r += along * (0.5 * bell(part - bone, 0.0045) - 0.45 * bell(part - bone - 0.0125, 0.006));
    // Halsmuskel vom Schlüsselbein zum Ohr
    if (part > 0.815) r += 0.45 * bell(fromFront - 0.2 - (part - 0.82) * 15, 0.13) * clamp((part - 0.815) / 0.02, 0, 1) * clamp((0.9 - part) / 0.02, 0, 1);
    return r * f;
  }

  function fillTorso() {
    const s = curve(keys, scale);
    for (let j = 0; j < rows; j++) {
      const y = yMin + j * DY;
      const part = y / (172 * f);
      // Schulterbereich: Breite kommt von der Schulterbreite, nicht vom Brustumfang
      const k = s(part);
      const ramp = clamp((part - 0.725) / 0.075, 0, 1);
      const upper = ramp * ramp * (3 - 2 * ramp);
      const kx = k * (1 - upper) + (1 + (k - 1) * clamp((part - 0.815) / 0.025, 0, 1)) * upper;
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
        r += muscles(part, fromFront, fromBack);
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
    return over > 0 ? norm(Math.max(0, rho - r), over, 0) : rho - r;
  }

  // ---------- Beine ----------
  const thighR = p.oberschenkel / (2 * Math.PI);
  const lower = Math.sqrt(p.oberschenkel / 57) * Math.sqrt(f);
  const legTopX = Math.max(thighR + 0.6, 7 * f);
  const ankleX = legTopX + 3.5 * f;
  const legX = (y: number) => ankleX + (legTopX - ankleX) * clamp(y / marks.crotchY, 0, 1.15);
  const legXs = [0, 0.045, 0.1, 0.205, 0.245, 0.285, 0.34, 0.4, 0.447, 0.5];
  let thighScale = 1;
  const legR = curve(legXs, [3.4 * lower, 3.4 * lower, 3.7 * lower, 5.7 * lower, 5.25 * lower, 5.55 * lower, 0.5 * (5.9 * lower + thighR), 0.92 * thighR, thighR, 0.93 * thighR]);
  const legZ = curve(legXs, [-2.2, -2.2, -2, -1.6, -0.9, -0.2, 0, 0, -0.2, -0.3]);
  const legTop = Y(0.5);

  /** Muskeln am Bein: Faktor auf den Radius. fz: 1 = vorne, -1 = hinten; fx: 1 = außen, -1 = innen */
  const LEG_BELLS = [[0.205, 0.034], [0.085, 0.03], [0.281, 0.013], [0.258, 0.007], [0.283, 0.016], [0.31, 0.014], [0.38, 0.045]];
  const lb = new Float64Array(LEG_BELLS.length);
  let lbPart = NaN;
  function legMuscles(part: number, fx: number, fz: number): number {
    if (part !== lbPart) {
      // Viele Punkte nacheinander liegen auf derselben Höhe
      lbPart = part;
      LEG_BELLS.forEach(([at, wide], i) => (lb[i] = bell(part - at, wide)));
    }
    const fr = Math.max(0, fz);
    const ba = Math.max(0, -fz);
    const inner = Math.max(0, -fx);
    return (
      1 +
      lb[0] * (0.16 * ba + 0.05 * Math.abs(fx) - 0.07 * fr * fr) + // Wade
      lb[1] * (0.1 * ba * ba * ba - 0.05 * Math.abs(fx)) + // Achillessehne
      lb[2] * 0.09 * fr * fr * fr + // Kniescheibe
      lb[3] * 0.04 * fr * fr * fr -
      lb[4] * 0.08 * ba * ba + // Kniekehle
      lb[5] * 0.06 * inner * (0.4 + fr) + // Oberschenkelmuskel über dem Knie
      lb[6] * (0.05 * fr + 0.03 * ba - 0.03 * inner)
    );
  }

  function leg(x: number, y: number, z: number, fine = false): number {
    const part = y / (172 * f);
    const yy = Math.min(y, legTop);
    const r = legR(part) * (1 + (thighScale - 1) * clamp((part - 0.3) / 0.08, 0, 1));
    const dx = x - legX(yy);
    const dz = z - legZ(part) * f;
    const rad = Math.sqrt((dx / 0.96) ** 2 + (dz / 1.04) ** 2 + (y - yy) ** 2);
    const flatR = Math.sqrt(dx * dx + dz * dz) || 1;
    let d = rad - r * (rad < r + 5 ? legMuscles(part, dx / flatR, dz / flatR) : 1);
    if (fine) {
      if (y < 16 * f) d = Math.max(smin(d, footShape((x - ankleX - (z > 0 ? z * 0.1 : 0)) / f, y / f, z / f) * f, 2 * f), -y);
    } else if (y < 14 * f) {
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
    const pz = z - o[2] - d[2] * t;
    const rad = norm(x - o[0] - d[0] * t, y - o[1] - d[1] * t, pz);
    const r = armRad(s0 + t);
    return rad - (rad < r + 6 ? r * armMuscles((s0 + t) / armLen, pz / (rad || 1)) : r);
  }
  /** Muskeln am Arm: Faktor auf den Radius. fz: 1 = vorne, -1 = hinten */
  function armMuscles(part: number, fz: number): number {
    const fr = Math.max(0, fz);
    const ba = Math.max(0, -fz);
    return (
      1 +
      bell(part - 0.34, 0.07) * 0.09 * fr * fr + // Bizeps
      bell(part - 0.27, 0.08) * 0.08 * ba * ba + // Trizeps
      bell(part - 0.545, 0.02) * (0.1 * ba ** 4 - 0.05 * fr) + // Ellbogen
      bell(part - 0.65, 0.06) * 0.08 * fr +
      clamp((part - 0.8) / 0.15, 0, 1) * 0.2 * (fz * fz - 0.5) // Handgelenk ist flach
    );
  }
  function armField(x: number, y: number, z: number, fine = false): number {
    let d = smin(segDist(x, y, z, root, d1, elbow, 0), segDist(x, y, z, elbowP, d2, armLen - elbow, elbow), 0.8);
    const wx = x - wrist[0];
    const wy = y - wrist[1];
    const wz = z - wrist[2];
    const l = (wx * d2[0] + wy * d2[1] + wz * d2[2]) / hs;
    if (fine && l > -6) {
      const b = (wx * hz[0] + wy * hz[1] + wz * hz[2]) / hs;
      const n = (wx * hn[0] + wy * hn[1] + wz * hn[2]) / hs;
      d = smin(d, handShape(l, b, n) * hs, 1.6);
    } else if (l > -6) {
      const b = (wx * hz[0] + wy * hz[1] + wz * hz[2]) / hs;
      const n = (wx * hn[0] + wy * hn[1] + wz * hn[2]) / hs;
      let hand = smin(ellipsoid(l - 5, b, n, 6, 4.1, 2), ellipsoid(l - 11, b + 0.2, n, 7, 3.3, 1.7), 1.5);
      const tl = clamp((l - 2) * 0.87 + (b - 2.5) * 0.49, 0, 5.5);
      hand = smin(hand, norm(l - 2 - 0.87 * tl, b - 2.5 - 0.49 * tl, n) - 1.15, 1.2);
      d = smin(d, hand * hs, 1.5);
    }
    return d;
  }

  // ---------- Kopf ----------
  const hq = head / 22.4;
  const headY = p.groesse - 9 * hq;
  const headZ = 1.6 * f;
  const soft = clamp(p.bueste / 40, p.groesse < 145 ? 0.7 : 0, 1); // Kinder und Frauen: weichere Gesichtszüge
  function headField(x: number, y: number, z: number, fine = false): number {
    if (fine) return headShape(x / hq, (y - headY) / hq, (z - headZ) / hq, soft) * hq;
    const a = ellipsoid(x, y - headY, z - headZ + 0.8 * hq, 7.5 * hq, 9 * hq, 9.3 * hq);
    const b = ellipsoid(x, y - (headY - 6.6 * hq), z - headZ - 2.6 * hq, 5.2 * hq, 6.4 * hq, 6 * hq);
    return smin(a, b, 5 * hq);
  }

  const trunk = (x: number, y: number, z: number, fine = false) => {
    let d = torso(x, y, z);
    if (y < Y(0.6)) d = smin(d, leg(Math.abs(x), y, z, fine), 3.5 * f);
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
  const armInner = root[0] - 9;
  const withHead = (d: number, x: number, y: number, z: number, fine: boolean) =>
    y > Y(0.8) && x < 25 ? smin(d, headField(x, y, z, fine), 2.5 * f) : d;
  const withArm = (d: number, x: number, y: number, z: number, fine: boolean) =>
    x > armInner && y < Y(0.9) ? smin(d, armField(x, y, z, fine), 3.2 * f) : d;
  const navel: P3 = [0, Y(0.607), 0];
  navel[2] = section(trunk, 0, navel[1], midZ(0.607) * f, 60)[18][1] + midZ(0.607) * f;
  /** Der sichtbare Körper für x ≥ 0 */
  const visible = (x: number, y: number, z: number) => {
    let d = x < 42 ? trunk(x, y, z, true) : 99;
    if (x < 3 && z > 0 && Math.abs(y - navel[1]) < 3) d = carve(d, ellipsoid(x, y - navel[1], z - navel[2] - 0.1, 0.45 * f, 0.7 * f, 0.9 * f), 0.7 * f);
    return withArm(withHead(d, x, y, z, true), x, y, z, true);
  };

  const raw = new Float32Array(nx * ny * nz);
  const rawNoArms = new Float32Array(raw.length);
  // Wo ungefähr die Oberfläche liegt, damit das feine Netz nur dort rechnen muss
  const near = new Float32Array((half + 1) * ny * nz);
  for (let k = 0; k < nz; k++) {
    const z = zBack + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * cell;
      const row = nx * (j + ny * k);
      for (let i = 0; i <= half; i++) {
        const x = i * cell;
        const base = x < 42 ? trunk(x, y, z) : 99;
        // Finger, Zehen und Gesicht gehören auch für den Stoff dazu, sonst stechen sie durch
        const special = y < 18 * f || y > Y(0.8) || x > wrist[0] - 8;
        const seen = special ? visible(x, y, z) : 99;
        const body = Math.min(withHead(base, x, y, z, false), x < wrist[0] - 8 ? seen : 99);
        rawNoArms[row + half + i] = rawNoArms[row + half - i] = body;
        const all = Math.min(withArm(body, x, y, z, false), seen);
        raw[row + half + i] = raw[row + half - i] = all;
        near[i + (half + 1) * (j + ny * k)] = special ? seen : all;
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
  const grid = (wider: number): Grid => ({
    cellX: (x) => Math.min(half - 1, Math.floor(Math.max(0, x) / cell)),
    cellY: (y) => clamp(Math.floor((y - y0) / cell), 0, ny - 2),
    cellZ: (z) => clamp(Math.floor((z - zBack) / cell), 0, nz - 2),
    values: near,
    row: half + 1,
    slice: (half + 1) * ny,
    reach: cell * 1.1,
    // Kopf und Körpermitte feiner als der Rest
    x: spaced(0.15 * hq, reach, (x) => wider * (x < 8.5 * hq || x > wrist[0] - 3 ? 0.3 * hq : 0.55)),
    y: spaced(-1, p.groesse + 1.5, (y) => wider * (y > headY - 14 * hq ? 0.3 * hq : y < 9 * f || Math.abs(y - wrist[1] + 9) < 12 ? 0.4 : 0.6)),
    z: spaced(zBack + 1, zFront - 1, () => 0.42 * wider),
  });
  return { marks, arm, legX, girth, sdf, sdfNoArms: distances(rawNoArms), mesh: (coarse) => surface(visible, sdf, grid(coarse ? 2.2 : 1)) };
}

/** Gitterlinien von a bis b, deren Abstand von der Stelle abhängt. */
function spaced(a: number, b: number, step: (at: number) => number): Float64Array {
  const out = [a];
  while (out[out.length - 1] < b) out.push(out[out.length - 1] + step(out[out.length - 1]));
  return Float64Array.from(out);
}

interface Grid {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** grobes Feld: Nummer der Gitterzelle je Richtung, Werte und Schrittweiten zu den Nachbarn */
  cellX: (x: number) => number;
  cellY: (y: number) => number;
  cellZ: (z: number) => number;
  values: Float32Array;
  row: number;
  slice: number;
  /** nur in Zellen rechnen, die der Oberfläche so nahe kommen */
  reach: number;
}

/**
 * Oberflächennetz („Surface Nets“) der rechten Körperhälfte, die linke wird gespiegelt.
 * Rechnet Schicht für Schicht in z-Richtung, damit wenig Speicher nötig ist.
 */
function surface(field: (x: number, y: number, z: number) => number, sdf: Sdf, g: Grid): BodyMesh {
  // Die erste Zelle liegt quer über der Mitte, ihre Punkte gehören zu beiden Hälften
  const xs = Float64Array.from([-g.x[0], ...g.x]);
  const { y: ys, z: zs } = g;
  const nx = xs.length;
  const ny = ys.length;
  const corners = [0, 1, g.row, g.row + 1, g.slice, g.slice + 1, g.slice + g.row, g.slice + g.row + 1];
  const pos: number[] = [];
  const index: number[] = [];
  let v0 = new Float32Array(nx * ny);
  let v1 = new Float32Array(nx * ny);
  let id0 = new Int32Array(nx * ny).fill(-1);
  let id1 = new Int32Array(nx * ny).fill(-1);
  const cx = Int32Array.from(xs, g.cellX);
  const cy = Int32Array.from(ys, (y) => g.cellY(y) * g.row);
  const fill = (v: Float32Array, z: number) => {
    const cz = g.cellZ(z) * g.slice;
    let cell = -1;
    let close = false;
    let rough = 0;
    for (let j = 0; j < ny; j++)
      for (let i = 1; i < nx; i++) {
        const c = cx[i] + cy[j] + cz;
        if (c !== cell) {
          cell = c;
          rough = g.values[c];
          close = corners.some((o) => Math.abs(g.values[c + o]) < g.reach);
        }
        v[i + nx * j] = close ? field(xs[i], ys[j], z) : rough;
        if (i === 1) v[nx * j] = v[1 + nx * j];
      }
  };
  const val = new Float64Array(8);
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  fill(v0, zs[0]);
  for (let k = 0; k < zs.length - 1; k++) {
    fill(v1, zs[k + 1]);
    id1.fill(-1);
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const o = i + nx * j;
        val[0] = v0[o]; val[1] = v0[o + 1]; val[2] = v0[o + nx]; val[3] = v0[o + nx + 1];
        val[4] = v1[o]; val[5] = v1[o + 1]; val[6] = v1[o + nx]; val[7] = v1[o + nx + 1];
        let mask = 0;
        for (let c = 0; c < 8; c++) if (val[c] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let x = 0, y = 0, z = 0, n = 0;
        for (let e = 0; e < 24; e += 2) {
          const a = CELL_EDGES[e];
          const b = CELL_EDGES[e + 1];
          if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const t = val[a] / (val[a] - val[b]);
          x += (a & 1) + ((b & 1) - (a & 1)) * t;
          y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          z += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        id1[o] = pos.length / 3;
        const at = (l: Float64Array, q: number, t: number) => l[q] + (l[q + 1] - l[q]) * t;
        pos.push(i ? at(xs, i, x / n) : 0, at(ys, j, y / n), at(zs, k, z / n));
        // Vierecke um jede Gitterkante mit Vorzeichenwechsel. id0: Zellen der vorigen Schicht
        const inside = val[0] < 0;
        if (j > 0 && inside !== val[1] < 0) quad(id0[o - nx], id0[o], id1[o], id1[o - nx], !inside);
        if (i > 0 && inside !== val[2] < 0) quad(id0[o - 1], id1[o - 1], id1[o], id0[o], !inside);
        if (i > 0 && j > 0 && inside !== val[4] < 0) quad(id1[o - 1 - nx], id1[o - nx], id1[o], id1[o - 1], !inside);
      }
    [v0, v1] = [v1, v0];
    [id0, id1] = [id1, id0];
  }

  // Punkte genau auf die Oberfläche schieben; die Richtung nach außen gibt die Normale
  const n = pos.length / 3;
  const e = 0.08;
  const normal = new Float32Array(pos.length);
  const shade = new Float32Array(n);
  const dir = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const mid = pos[o] === 0;
    for (let round = 0; round < 2; round++) {
      const [x, y, z] = [pos[o], pos[o + 1], pos[o + 2]];
      const a = field(x + e, y - e, z - e);
      const b = field(Math.abs(x - e), y - e, z + e);
      const c = field(Math.abs(x - e), y + e, z - e);
      const d = field(x + e, y + e, z + e);
      let gx = mid ? 0 : (a - b - c + d) / (4 * e);
      const gy = (-a - b + c + d) / (4 * e);
      const gz = (-a + b - c + d) / (4 * e);
      const len2 = Math.max(0.2, gx * gx + gy * gy + gz * gz);
      const move = clamp((a + b + c + d) / 4 / len2, -0.3, 0.3);
      pos[o] = mid ? 0 : Math.max(0, x - gx * move);
      pos[o + 1] = y - gy * move;
      pos[o + 2] = z - gz * move;
      const len = Math.hypot(gx, gy, gz) || 1;
      normal[o] = gx / len;
      normal[o + 1] = gy / len;
      normal[o + 2] = gz / len;
      if (Math.abs(move) < 0.03) break;
    }
    // Umgebungsschatten: Wie viel Platz ist vor der Haut?
    let dark = 0;
    for (const [far, w] of SHADE) {
      const y = pos[o + 1] + normal[o + 1] * far;
      const free = Math.min(sdf.sample(pos[o] + normal[o] * far, y, pos[o + 2] + normal[o + 2] * far, dir), Math.max(0, y));
      dark += w * clamp(1 - free / far, 0, 1);
    }
    shade[i] = 1 - dark;
  }

  // Linke Hälfte spiegeln
  const twin = new Int32Array(n);
  let total = n;
  for (let i = 0; i < n; i++) twin[i] = pos[i * 3] === 0 ? i : total++;
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const shades = new Float32Array(total);
  positions.set(pos);
  normals.set(normal);
  shades.set(shade);
  for (let i = 0; i < n; i++) {
    const t = twin[i];
    if (t === i) continue;
    positions.set([-pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], t * 3);
    normals.set([-normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], t * 3);
    shades[t] = shade[i];
  }
  const both = new Uint32Array(index.length * 2);
  both.set(index);
  for (let i = 0; i < index.length; i += 3)
    both.set([twin[index[i]], twin[index[i + 2]], twin[index[i + 1]]], index.length + i);
  return { positions, normals, shade: shades, index: both };
}

const CELL_EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
/** Abstände vor der Haut in cm und ihr Gewicht */
const SHADE = [[1.5, 0.2], [4, 0.2], [9, 0.25]];
