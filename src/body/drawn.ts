import type { V } from "../generator/garments";
import type { Pleats } from "../pleats";
import { dist, lengthOf, unfold, type Outline, type Pattern } from "./pattern";

/**
 * Macht aus frei gezeichneten Formen einen nähfertigen Schnitt.
 * Das Programm muss dafür wissen, welche Form welches Teil ist und wo die Ecken liegen
 * (Schulter, Achsel, Saum …). Beides wird geraten und lässt sich von Hand korrigieren.
 */

export const ROLES = {
  vorderteil: "Vorderteil",
  ruecken: "Rücken",
  aermel: "Ärmel",
  hosevorne: "Hose vorne",
  hosehinten: "Hose hinten",
  rockvorne: "Rock vorne",
  rockhinten: "Rock hinten",
  bund: "Bund",
  halsbuendchen: "Halsbündchen",
  saumbund: "Bund unten am Oberteil",
  aermelbund: "Bund am Ärmel",
  keins: "nicht anziehen",
} as const;
export type Role = keyof typeof ROLES;
export type Kind = Pattern["kind"];

const SHAPE: Partial<Record<Role, "top" | "sleeve" | "leg" | "skirt">> = {
  vorderteil: "top",
  ruecken: "top",
  aermel: "sleeve",
  hosevorne: "leg",
  hosehinten: "leg",
  rockvorne: "skirt",
  rockhinten: "skirt",
};
export const kindOf = (r: Role): Kind | null =>
  ({ top: "top", sleeve: "top", leg: "hose", skirt: "rock" } as const)[SHAPE[r] ?? ("" as "top")] ?? null;

/** Namen der Eckpunkte, die das Programm je Teil sucht */
const CORNERS = {
  top: ["Halsmitte", "Schulter innen", "Schulter außen", "Achsel", "Saum außen", "Saummitte"],
  sleeve: ["Ärmel oben", "Achsel rechts", "Saum rechts", "Saummitte", "Saum links", "Achsel links"],
  leg: ["Bund außen", "Bund Mitte", "Schritt", "Saum innen", "Saum außen"],
  skirt: ["Bund Mitte", "Bund außen", "Saum außen", "Saummitte"],
};

/** Eine geschlossene Form aus dem Editor in cm, dicht abgetastet. corner: Punkte, die im Editor gesetzt wurden. */
export interface Shape {
  ring: V[];
  corner: boolean[];
  role?: Role;
  half?: boolean;
  overlap?: number;
  /** von Hand verschobene Ecken: Nummer → Lage relativ zur linken oberen Ecke der Form */
  moved?: Record<number, V>;
  pleats?: Pleats;
  crease?: number;
}

export interface Analysed {
  role: Role;
  half: boolean;
  /** Umriss wie gezeichnet */
  ring: V[];
  /** gefundene Ecken als Punkte im gezeichneten Umriss */
  marks: { name: string; at: V }[];
  outline: Outline | null;
  /** Falten eines Hosenteils in den Koordinaten von outline */
  pleats?: Pleats;
  crease?: number;
  problem?: string;
}

const area2 = (r: V[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0);
export function box(r: V[]) {
  const xs = r.map((p) => p[0]);
  const ys = r.map((p) => p[1]);
  const [l, t, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return { l, t, r: right, b: bottom, w: right - l, h: bottom - t, cx: (l + right) / 2 };
}

/** Knick am Punkt i in Grad: positiv = Ecke nach außen, negativ = nach innen (Umriss im Uhrzeigersinn). */
function turn(r: V[], i: number): number {
  const n = r.length;
  const [a, b, c] = [r[(i + n - 1) % n], r[i], r[(i + 1) % n]];
  const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  return ((((d * 180) / Math.PI + 540) % 360) - 180);
}

const argmin = (list: number[], f: (i: number) => number) => list.reduce((m, i) => (f(i) < f(m) ? i : m), list[0]);

/** Ist die Form links und rechts gleich (dann ist sie wohl ein ganzes Teil)? */
function symmetric(r: V[]): boolean {
  const b = box(r);
  let off = 0;
  for (const p of r) off += Math.min(...r.map((q) => dist([2 * b.cx - p[0], p[1]], q)));
  return off / r.length < Math.max(0.6, b.w * 0.03);
}

function guessRole(s: Shape): Role {
  const b = box(s.ring);
  if (Math.min(b.w, b.h) < 12) return "keins"; // schmale Streifen (Bund, Tasche …) nicht raten
  const clockwise = area2(s.ring) > 0;
  const r = clockwise ? s.ring : [...s.ring].reverse();
  const isCorner = clockwise ? s.corner : [...s.corner].reverse();
  const corners = r.map((_, i) => i).filter((i) => isCorner[i] && turn(r, i) > 40);
  const topAt = (x: number) => Math.min(...r.filter((p) => Math.abs(p[0] - x) < Math.max(0.6, b.w * 0.02)).map((p) => p[1]));
  const whole = symmetric(r);
  if (!whole && b.h > 35 && foldLength(r) < b.h * 0.45) {
    // Hose: eine spitze Ecke (Schritt) ragt auf nur einer Seite heraus, darüber und darunter ist das Teil schmaler
    const crotch = corners.find((i) => {
      const y = (r[i][1] - b.t) / b.h;
      return y > 0.12 && y < 0.8 && (r[i][0] > b.r - 0.5 || r[i][0] < b.l + 0.5) && turn(r, i) < 150;
    });
    const waist = r.filter((p) => p[1] < b.t + 3);
    if (crotch !== undefined && r[crotch][1] - b.t > 15 && Math.min(...waist.map((p) => Math.abs(p[0] - r[crotch][0]))) > 2.5) return "hosevorne";
  }
  if (whole) {
    const dip = topAt(b.cx) - b.t;
    if (dip > 0.8) {
      // Halsausschnitt ist schmal, ein gebogener Rockbund geht über die ganze Oberkante
      const peak = r.filter((p) => p[1] < b.t + 0.6).map((p) => Math.abs(p[0] - b.cx));
      return Math.min(...peak) < b.w * 0.36 && b.h > 25 ? "vorderteil" : "rockvorne";
    }
    const under = box(r.filter((p) => p[1] < b.t + b.h * 0.6));
    const topWidth = box(r.filter((p) => p[1] < b.t + 0.6)).w;
    if (topWidth < b.w * 0.5 && under.w > b.w * 0.9) return "aermel";
    return "rockvorne";
  }
  // halbes Teil: am Bruch (lange senkrechte Kante) liegt beim Oberteil der Ausschnitt tiefer als die Schulter
  const fold = foldSide(r);
  const x = fold < 0 ? b.l : b.r;
  const dip = topAt(x) - b.t;
  if (box(r.filter((p) => p[1] > b.b - 1.5)).w < b.w * 0.4) return "rockvorne"; // Viertelkreis: Tellerrock
  const peak = r.filter((p) => p[1] < b.t + 0.3).map((p) => Math.abs(p[0] - x));
  return dip > 0.8 && Math.min(...peak) < b.w * 0.6 ? "vorderteil" : "rockvorne";
}

/** Länge der senkrechten Kanten ganz links und ganz rechts */
function verticals(r: V[]): [number, number] {
  const b = box(r);
  let left = 0;
  let right = 0;
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length];
    const d = dist(p, q);
    if (p[0] < b.l + 0.3 && q[0] < b.l + 0.3) left += d;
    if (p[0] > b.r - 0.3 && q[0] > b.r - 0.3) right += d;
  });
  return [left, right];
}
const foldLength = (r: V[]) => Math.max(...verticals(r));
/** Auf welcher Seite liegt der Bruch? -1 = links, 1 = rechts */
function foldSide(r: V[]): -1 | 1 {
  const [left, right] = verticals(r);
  return left >= right ? -1 : 1;
}

/** Punkte des Umrisses von Nummer a bis b (im Uhrzeigersinn, mit beiden Enden). */
function walk(n: number, a: number, b: number): number[] {
  const out = [a];
  while (out[out.length - 1] !== b) out.push((out[out.length - 1] + 1) % n);
  return out;
}

/** Sucht die Ecken eines halben Oberteils. path: Punkte von der Halsmitte über die Seite bis zur Saummitte. */
function findTop(p: V[], corner: boolean[], bend: (i: number) => number): number[] {
  const all = p.map((_, i) => i);
  const end = p.length - 1;
  const hem = argmin(all.slice(1), (i) => -(p[i][1] + 0.5 * p[i][0]));
  let neck = argmin(all.slice(0, hem), (i) => p[i][1] + 0.03 * p[i][0]);
  if (p[neck][0] < 3) neck = Math.max(1, all.findIndex((i) => lengthOf(p.slice(0, i + 1)) > 9)); // kein Ausschnitt gezeichnet
  const far = (i: number, j: number, d: number) => dist(p[i], p[j]) > d;
  const between = (a: number, b: number) => all.slice(a + 1, b).filter((i) => corner[i]);
  let shoulder = between(neck, hem).find((i) => bend(i) > 25 && far(i, neck, 2) && far(i, hem, 5)) ?? -1;
  let arm = -1;
  if (shoulder > 0) {
    const c = between(shoulder, hem).filter((i) => bend(i) > 20 && far(i, hem, 5) && far(i, shoulder, 5));
    if (c.length) arm = c.reduce((m, i) => (bend(i) > bend(m) + 5 ? i : m));
  } else shoulder = Math.max(neck + 1, Math.round(neck + (hem - neck) * 0.15));
  // Gerade Seite ohne Achsel-Ecke: Armloch 20 cm lang annehmen
  if (arm < 0) arm = all.find((i) => i > shoulder && lengthOf(p.slice(shoulder, i + 1)) > 20) ?? -1;
  if (arm < 0 || arm >= hem) arm = Math.round((shoulder + hem) / 2);
  return [0, neck, shoulder, arm, hem, end];
}

function findSkirt(p: V[], corner: boolean[], bend: (i: number) => number): number[] {
  const end = p.length - 1;
  const c = p.map((_, i) => i).filter((i) => i > 0 && i < end && corner[i] && bend(i) > 30 && dist(p[i], p[0]) > 3 && dist(p[i], p[end]) > 3);
  if (c.length >= 2) return [0, c[0], c[c.length - 1], end];
  const all = p.map((_, i) => i).slice(1, -1);
  return [0, argmin(all, (i) => p[i][1] - 0.5 * p[i][0]), argmin(all, (i) => -p[i][1] - 0.5 * p[i][0]), end];
}

export function analyse(s: Shape): Analysed {
  const role = s.role ?? guessRole(s);
  const type = SHAPE[role];
  const half = (type === "top" || type === "skirt") && (s.half ?? !symmetric(s.ring));
  const base: Analysed = { role, half, ring: s.ring, marks: [], outline: null };
  if (!type) return base;

  // Einheitliche Lage: Umriss im Uhrzeigersinn, Bruch links, Schritt der Hose rechts
  const b = box(s.ring);
  let order = s.ring.map((_, i) => i);
  if (area2(s.ring) < 0) order.reverse();
  let r = order.map((i) => s.ring[i]);
  let mirrored = false;
  if (half) mirrored = foldSide(r) > 0;
  if (type === "leg") {
    const inner = r
      .map((_, i) => i)
      .filter((i) => s.corner[order[i]] && r[i][1] > b.t + b.h * 0.1 && r[i][1] < b.b - Math.max(3, b.h * 0.12));
    const c = inner.length ? argmin(inner, (i) => -Math.abs(turn(r, i)) - (turn(r, i) > 0 ? 60 : 0)) : -1;
    if (c < 0) return { ...base, problem: "Keinen Schrittpunkt gefunden. Setze dort im Editor eine Ecke." };
    mirrored = r[c][0] < b.cx;
  }
  if (mirrored) {
    order = order.reverse();
    r = order.map((i): V => [-s.ring[i][0], s.ring[i][1]]);
  }
  const corner = order.map((i) => s.corner[i]);
  const n = r.length;
  const all = r.map((_, i) => i);
  const q = box(r);

  // idx: gefundene Ecken als Nummern in r. Bei ganzen Oberteilen und Röcken erst rechte, dann linke Seite.
  let idx: number[];
  let names: string[] = [];
  const mid = half ? q.l : q.cx;
  if (type === "top" || type === "skirt") {
    const near = all.filter((i) => Math.abs(r[i][0] - mid) < 0.35);
    const top = argmin(near, (i) => r[i][1]);
    const bottom = argmin(near, (i) => -r[i][1]);
    const find = type === "top" ? findTop : findSkirt;
    const side = (list: number[], sign: 1 | -1) =>
      find(
        list.map((i): V => [sign * (r[i][0] - mid), r[i][1]]),
        list.map((i) => corner[i]),
        (k) => turn(r, list[k]),
      ).map((k) => list[k]);
    idx = side(walk(n, top, bottom), 1);
    names = [...CORNERS[type]];
    if (!half) {
      const left = side(walk(n, bottom, top).reverse(), -1).slice(1, -1).reverse();
      idx.push(...left);
      names = [...names.map((m, i) => (i % (names.length - 1) ? `${m} rechts` : m)), ...CORNERS[type].slice(1, -1).reverse().map((m) => `${m} links`)];
    }
  } else if (type === "leg") {
    const inner = all.filter((i) => corner[i] && r[i][1] > q.t + q.h * 0.1 && r[i][1] < q.b - Math.max(3, q.h * 0.12) && r[i][0] > q.cx);
    const crotch = argmin(inner, (i) => -turn(r, i));
    idx = [
      argmin(all, (i) => r[i][1] + 0.4 * r[i][0]),
      argmin(all, (i) => (r[i][1] < r[crotch][1] - 8 ? r[i][1] - 0.5 * r[i][0] : 1e9)),
      crotch,
      argmin(all, (i) => -r[i][1] - 0.5 * r[i][0]),
      argmin(all, (i) => -r[i][1] + 0.5 * r[i][0]),
    ];
    names = CORNERS.leg;
  } else {
    const hr = argmin(all, (i) => -r[i][1] - 0.4 * (r[i][0] - mid));
    const hl = argmin(all, (i) => -r[i][1] + 0.4 * (r[i][0] - mid));
    const ur = argmin(all.filter((i) => i !== hr), (i) => -(r[i][0] - mid) + 0.3 * r[i][1]);
    const ul = argmin(all.filter((i) => i !== hl), (i) => r[i][0] - mid + 0.3 * r[i][1]);
    const cap = walk(n, ul, ur);
    // Gerade Oberkante ohne Armkugel: Mitte nehmen
    const flat = Math.max(r[ul][1], r[ur][1]) - q.t < 2;
    const top = flat ? cap[Math.floor(cap.length / 2)] : argmin(cap, (i) => r[i][1] + 0.02 * Math.abs(r[i][0] - mid));
    const hem = walk(n, hr, hl);
    idx = [top, ur, hr, hem[Math.floor(hem.length / 2)], hl, ul];
    names = CORNERS.sleeve;
  }

  // Von Hand verschobene Ecken
  for (const [k, at] of Object.entries(s.moved ?? {})) {
    if (!(+k < idx.length)) continue;
    const want: V = [b.l + at[0], b.t + at[1]];
    idx[+k] = argmin(all, (i) => dist(s.ring[order[i]], want));
  }
  base.marks = idx.map((i, k) => ({ name: names[k], at: s.ring[order[i]] }));

  // Die Ecken müssen der Reihe nach um die Form liegen
  const steps = idx.map((i, k) => (idx[(k + 1) % idx.length] - i + n) % n);
  if (steps.some((d) => d === 0) || steps.reduce((x, y) => x + y, 0) !== n)
    return { ...base, problem: "Die Ecken liegen nicht in der richtigen Reihenfolge. Ziehe die Punkte an die passenden Stellen." };

  const edges: Outline = idx.map((i, k) => walk(n, i, idx[(k + 1) % idx.length]).map((j) => r[j]));
  const move = (o: Outline, dx: number, dy: number): Outline => o.map((e) => e.map(([x, y]): V => [x - dx, y - dy]));
  if (type === "leg") {
    base.outline = move(edges, q.l, r[idx[0]][1]);
    if (!mirrored) Object.assign(base, { pleats: s.pleats, crease: s.crease });
  }
  else if (type === "sleeve") {
    const ends = [r[idx[1]][0], r[idx[5]][0]];
    base.outline = move(edges, (ends[0] + ends[1]) / 2, r[idx[0]][1]);
  } else {
    const y0 = type === "top" ? r[idx[1]][1] : r[idx[0]][1];
    if (!half) base.outline = move(edges, mid, y0);
    else {
      // Übertritt abschneiden, damit die Mitte bei x = 0 liegt
      const o = s.overlap ?? 0;
      const open = move(edges.slice(0, -1), mid + o, y0).map((e) => {
        const cut = e.map(([x, y]): V => [Math.max(0, x), y]);
        return cut.filter((p, i) => !i || i === cut.length - 1 || dist(p, cut[i - 1]) > 1e-6);
      });
      open[0][0][0] = 0;
      open[open.length - 1].at(-1)![0] = 0;
      base.outline = open; // noch halb, wird beim Zusammensetzen aufgeklappt
    }
  }
  return base;
}

/** Rollen für alle Formen; geratene Vorder- und Rückenteile werden aufgeteilt. */
export function analyseAll(shapes: Shape[]): Analysed[] {
  const list = shapes.map(analyse);
  // Neben einem Oberteil ist ein einzelnes schlichtes Trapez wohl der Ärmel und kein Rock
  const skirts = list.map((_, i) => i).filter((i) => list[i].role === "rockvorne");
  if (list.some((a) => a.role === "vorderteil" || a.role === "ruecken") && !list.some((a) => a.role === "aermel") && skirts.length === 1) {
    const [i] = skirts;
    if (!shapes[i].role && !list[i].half && box(shapes[i].ring).w < 70) list[i] = analyse({ ...shapes[i], role: "aermel" });
  }
  for (const [front, back] of [
    ["vorderteil", "ruecken"],
    ["hosevorne", "hosehinten"],
    ["rockvorne", "rockhinten"],
  ] as const) {
    const taken = shapes.some((s) => s.role === back);
    const mine = list.map((a, i) => ({ a, i })).filter(({ a }) => a.role === front);
    if (taken || mine.length !== 2) continue;
    const free = mine.filter(({ i }) => !shapes[i].role);
    if (!free.length) continue;
    // Rücken: kleinerer Ausschnitt; Hinterhose: breiter
    const score = ({ a }: { a: Analysed }) =>
      !a.outline ? 0 : front === "vorderteil" ? a.outline[0][0][1] : front === "hosevorne" ? -box(a.ring).w : 0;
    const pick = free.length === 1 ? free[0] : score(mine[0]) < score(mine[1]) ? mine[0] : mine[1];
    pick.a.role = back;
  }
  return list;
}

/** Setzt die erkannten Teile zu einem Kleidungsstück zusammen. */
export function assemble(kind: Kind, shapes: Shape[], list: Analysed[]): { pattern: Pattern | null; notes: string[] } {
  const notes: string[] = [];
  const get = (role: Role) => list.findIndex((a) => a.role === role && a.outline);
  const names = { top: ["vorderteil", "ruecken"], hose: ["hosevorne", "hosehinten"], rock: ["rockvorne", "rockhinten"] }[kind] as Role[];
  let [f, b] = names.map(get);
  if (f < 0 && b < 0) return { pattern: null, notes };
  if (f < 0 || b < 0) {
    notes.push(`${ROLES[names[f < 0 ? 0 : 1]]} fehlt, deshalb wird ${ROLES[names[f < 0 ? 1 : 0]]} für beide Seiten benutzt.`);
    if (f < 0) f = b;
    else b = f;
  }
  const full = (i: number) => (list[i].half ? unfold(list[i].outline!) : list[i].outline!);
  const split = kind === "top" && list[f].half && (shapes[f].overlap ?? 0) > 0;
  const front = list[f].outline!;
  const pattern: Pattern = {
    kind,
    front: split ? [...front, [front[front.length - 1].at(-1)!, front[0][0]]] : full(f),
    back: full(b),
    split,
  };
  if (kind === "hose") Object.assign(pattern, { pleats: list[f].pleats, crease: { front: list[f].crease, back: list[b].crease } });
  const sleeve = kind === "top" ? get("aermel") : -1;
  if (sleeve >= 0) pattern.sleeve = list[sleeve].outline!;
  const strip = (role: Role) => {
    const i = list.findIndex((a) => a.role === role);
    if (i < 0) return undefined;
    const s = box(list[i].ring);
    const overlap = shapes[i].overlap ?? 0;
    // Ein Bund mit Übertritt wird geknöpft, ohne ist er zum Drüberziehen und deshalb dehnbar
    return { length: Math.max(s.w, s.h) - overlap, height: Math.min(s.w, s.h) / 2, stretch: !overlap };
  };
  if (!split) pattern.band = strip(kind === "top" ? "halsbuendchen" : "bund");
  if (kind === "top") {
    pattern.hemBand = strip("saumbund");
    if (pattern.sleeve) pattern.cuff = strip("aermelbund");
  }
  return { pattern, notes };
}
