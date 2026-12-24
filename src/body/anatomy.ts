import type { P3 } from "./body";

/**
 * Feine Körperteile für die Anzeige: Kopf mit Gesicht, Hände mit Fingern, Füße mit Zehen.
 * Jede Funktion gibt den (ungefähren) Abstand zur Oberfläche zurück, negativ = innen.
 * Der Stoff rechnet weiter mit den einfachen Formen in body.ts.
 */

/** Länge eines Vektors; deutlich schneller als Math.hypot, und hier wird sie millionenfach gebraucht. */
export const norm = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

/** Weiche Vereinigung zweier Formen. */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Form b weich aus a herausschneiden. */
export const carve = (a: number, b: number, k: number) => -smin(-a, b, k);

export function ellipsoid(x: number, y: number, z: number, a: number, b: number, c: number): number {
  const k0 = norm(x / a, y / b, z / c);
  if (k0 < 1e-6) return -Math.min(a, b, c);
  const k1 = norm(x / (a * a), y / (b * b), z / (c * c));
  return (k0 * (k0 - 1)) / k1;
}

/** Runder Stab von a nach b, dessen Radius von ra nach rb übergeht. */
function capsule(x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number): number {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  return norm(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) - ra - (rb - ra) * t;
}

/** Kopf mit 22,4 cm Höhe: y = 9 ist der Scheitel, z zeigt nach vorne. soft: 0 = kantiges, 1 = weiches Gesicht */
export function headShape(x: number, y: number, z: number, soft: number): number {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y - 0.9, z + 0.9, 7.4, 8.1, 9.2); // Schädel
  if (d > 12) return d - 3;
  d = smin(d, ellipsoid(ax, y + 4.2, z - 2.2, 5.7, 7.2, 6), 3); // Gesicht
  d = smin(d, ellipsoid(ax, y + 8.6, z - 2, 4.5 - 0.7 * soft, 3.9 - 0.2 * soft, 5), 2.5); // Kiefer
  if (z < 0 || d > 3) return ear(d, ax, y, z);
  d = smin(d, ellipsoid(ax, y + 11.3 - 0.3 * soft, z - 6.2, 1.9 - 0.5 * soft, 1.5, 1.7), 2); // Kinn
  d = smin(d, ellipsoid(ax - 3.5, y + 4.7, z - 4.9, 1.9, 1.3, 1.9), 2.6); // Wangenknochen
  d = smin(d, capsule(ax, y, z, [0.9, -0.9, 7.3], [4.1, -0.5, 5.8], 0.7 - 0.4 * soft, 0.6 - 0.2 * soft), 1.8); // Brauen
  d = carve(d, ellipsoid(ax - 3, y + 2.6, z - 8.9, 1.9, 1, 1.5), 1.6); // Augenhöhlen
  const eye = norm(ax - 3, y + 2.65, z - 5.85);
  d = smin(d, eye - 1.38, 0.3); // Augen, darüber und darunter die Lider
  d = smin(d, Math.max(eye - 1.52, -(y + 2.75) + (ax - 3) ** 2 * 0.14), 0.12);
  d = smin(d, Math.max(eye - 1.48, y + 3.2 - (ax - 3) ** 2 * 0.08), 0.12);
  d = smin(d, capsule(ax, y, z, [0, -1.7, 7.4], [0, -5.3, 9.1], 0.6, 0.95), 1.1); // Nase
  d = smin(d, ellipsoid(ax - 1, y + 5.75, z - 8.2, 0.75, 0.68, 1.05), 0.7);
  d = smin(d, ellipsoid(ax, y + 8.5, z - 5.7, 2.9, 2.2, 2.3), 1.8); // Mundpartie
  d = carve(d, capsule(ax, y, z, [0, -6.9, 8.7], [0, -7.5, 8.9], 0.28, 0.32), 0.5); // Rinne unter der Nase
  const bow = ax * ax * 0.15;
  d = smin(d, ellipsoid(ax, y + 8.1 - 0.08 * ax, z - 7.75 + bow, 2.5 - 0.15 * soft, 0.5 + 0.12 * soft, 0.85 + 0.12 * soft), 0.3); // Lippen
  d = smin(d, ellipsoid(ax, y + 9.05 + 0.03 * ax, z - 7.65 + bow, 2.1, 0.6 + 0.1 * soft, 0.9 + 0.12 * soft), 0.15);
  d = carve(d, ellipsoid(ax, y + 10.1, z - 8.9, 1.8, 0.4, 0.6), 0.8);
  return ear(d, ax, y, z);
}

/** Ohr: schräge Scheibe mit Mulde */
function ear(d: number, ax: number, y: number, z: number): number {
  if (ax < 4) return d;
  const ez = z + 0.9 + (y + 3) * 0.18;
  let e = ellipsoid(ax - 7.05 + (ez + 0.4) * 0.12, y + 3.1, ez, 0.55, 2.8, 1.7);
  e = carve(e, ellipsoid(ax - 7.75, y + 2.8, ez - 0.3, 0.55, 1.9, 1), 0.4);
  return smin(d, e, 0.5);
}

/** Vier Finger: Ansatz (längs, quer), Länge, Dicke, Spreizung */
const FINGERS = [
  [8.4, 2.95, 7.2, 0.95, 0.06],
  [8.8, 1.0, 8, 0.98, 0.01],
  [8.5, -0.95, 7.4, 0.94, -0.04],
  [7.8, -2.8, 5.9, 0.84, -0.1],
].map(([l, b, len, r, spread]) => {
  // Drei Glieder, leicht zur Handfläche gebeugt
  const joints: P3[] = [[l, b, 0]];
  [0.12, 0.36, 0.6].forEach((bend, i) => {
    const [pl, pb, pn] = joints[i];
    const part = len * [0.44, 0.31, 0.25][i];
    joints.push([pl + Math.cos(bend) * part, pb + spread * part, pn + Math.sin(bend) * part]);
  });
  return { joints, r };
});

/** Hand: l zu den Fingerspitzen, b zum Daumen, n aus der Handfläche heraus. */
export function handShape(l: number, b: number, n: number): number {
  // Handteller: abgerundete Platte, zum Handgelenk schmaler
  const w = 1.75 + 0.15 * Math.min(8, Math.max(0, l));
  const q = [Math.abs(l - 3) - 4.6, Math.abs(b) - w, Math.abs(n - 0.1) - 0.15];
  const box = norm(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(0, Math.max(q[0], q[1], q[2]));
  let d = box - 1.1;
  if (d > 13) return d - 9;
  d = smin(d, ellipsoid(l - 3.6, b - 2, n - 0.7, 3, 1.6, 1.15), 0.8); // Daumenballen
  d = smin(d, ellipsoid(l - 4, b + 2.3, n - 0.6, 3.3, 1.3, 1), 0.8);
  let fingers = 99;
  for (const { joints, r } of FINGERS) {
    let one = 99;
    for (let i = 0; i < 3; i++) one = Math.min(one, capsule(l, b, n, joints[i], joints[i + 1], r * (1 - 0.09 * i), r * (0.91 - 0.09 * i)));
    fingers = smin(fingers, one, 0.15);
  }
  d = smin(d, fingers, 1.4);
  const thumb = Math.min(capsule(l, b, n, [2, 2.4, 0.5], [5.6, 4.6, 1.2], 1.25, 1.05), capsule(l, b, n, [5.6, 4.6, 1.2], [8.6, 5.2, 1.7], 1.03, 0.85));
  return smin(d, thumb, 0.9);
}

/** Zehen: Lage quer (negativ = innen), Spitze, Dicke */
const TOES = [
  [-2.75, 16.9, 1.25],
  [-0.75, 16.9, 0.86],
  [0.8, 16.1, 0.82],
  [2.2, 15, 0.78],
  [3.45, 13.7, 0.76],
];

/** Fuß bis zum Knöchel: x nach außen, y ab Boden, z zu den Zehen. */
export function footShape(x: number, y: number, z: number): number {
  let d = ellipsoid(x, y - 2.9, z + 2.6, 3, 3.2, 4); // Ferse
  if (d > 30) return d - 16;
  d = smin(d, ellipsoid(x - 0.3, y - 2.6, z - 4, 3.3, 2.9, 7.5), 2);
  d = smin(d, capsule(x, y, z, [0, 7.5, 0.4], [-0.9, 3.2, 8], 2.7, 1.5), 2.5); // Spann
  d = smin(d, ellipsoid(x - 0.2, y - 1.5, z - 10, 4.4, 1.75, 4.2), 2); // Ballen
  d = carve(d, ellipsoid(x + 4.6, y + 0.4, z - 3.6, 2.6, 1.7, 4.5), 1.5); // Fußgewölbe
  let toes = 99;
  for (const [tx, tip, r] of TOES) {
    const end: P3 = [tx + 0.1, r * 0.95, tip - r];
    toes = smin(toes, capsule(x, y, z, [tx * 0.95, r + 0.55, 11], end, r * 0.95, r), 0.12);
  }
  d = smin(d, toes, 0.6);
  d = smin(d, norm(x + 2.7, y - 8, z + 0.6) - 1.1, 1.8); // Knöchel innen und außen
  return smin(d, norm(x - 2.7, y - 7.2, z + 1.2) - 1.1, 1.8);
}
