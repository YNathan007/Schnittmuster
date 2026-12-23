import Delaunator from "delaunator";
import type { GarmentId, Piece, Seg, V } from "../generator/garments";
import type { Body, P3 } from "./body";

/**
 * Näht die flachen Schnittteile virtuell zusammen und lässt den Stoff auf den Körper fallen.
 *
 * Jedes Teil wird in kleine Dreiecke zerlegt. Die Kantenlängen kommen aus dem flachen Schnitt
 * und bleiben beim Fallen (fast) gleich. Nähte entstehen, indem die Punkte beider Teile
 * zu einem gemeinsamen Punkt werden.
 */

const STEP = 1.9; // Maschenweite in cm
const THICK = 0.55; // Abstand Stoff zu Haut
const DT2 = (1 / 90) ** 2;
const GRAVITY = -300; // schwächer als echt, damit sich der Stoff beim Rechnen nicht künstlich längt

interface Edge {
  /** Kanten mit demselben Schlüssel werden zusammengenäht. */
  key: string;
  /** Laufrichtung gegenüber dem ersten Teil mit diesem Schlüssel umgekehrt */
  rev?: boolean;
}

interface Part {
  segs: Seg[];
  edges: Edge[];
  place: (x: number, y: number) => P3;
}

export interface Drape {
  positions: Float32Array;
  index: Uint32Array;
  /** Punktpaare für sichtbare Nähte und Säume */
  seams: Uint32Array;
  /** Punkte der Knopfleiste (nur Jacke) */
  buttons: number[];
  /** Rechnet n Zeitschritte und gibt die mittlere Bewegung in cm pro Schritt zurück. */
  step: (n: number) => number;
  /** Dehnung je Punkt (0 = entspannt, 0.05 = 5 % gedehnt) */
  strain: () => Float32Array;
  /** Abstand zum Körper je Punkt in cm */
  gap: () => Float32Array;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Punkte entlang einer Konturkante in gleichen Abständen; n Abschnitte, mit Anfang und Ende. */
function sampleEdge(a: Seg, b: Seg, n: number): V[] {
  const c1: V = [a.p[0] + (a.ho?.[0] ?? 0), a.p[1] + (a.ho?.[1] ?? 0)];
  const c2: V = [b.p[0] + (b.hi?.[0] ?? 0), b.p[1] + (b.hi?.[1] ?? 0)];
  const fine: V[] = [];
  const len = [0];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const u = 1 - t;
    const q = (k: 0 | 1) => u * u * u * a.p[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * b.p[k];
    fine.push([q(0), q(1)]);
    if (i) len.push(len[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  }
  const out: V[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const want = (len[60] * i) / n;
    while (j < 59 && len[j + 1] < want) j++;
    const t = (want - len[j]) / (len[j + 1] - len[j] || 1);
    out.push([lerp(fine[j][0], fine[j + 1][0], t), lerp(fine[j][1], fine[j + 1][1], t)]);
  }
  return out;
}

const edgeLength = (a: Seg, b: Seg) => {
  const p = sampleEdge(a, b, 60);
  return p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
};

function inside(poly: V[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Waagerechte Breite der Kontur in Höhe y: [links, rechts]. */
function span(poly: V[], y: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    if (Math.min(y1, y2) > y || Math.max(y1, y2) < y) continue;
    const x = y1 === y2 ? x1 : x1 + ((x2 - x1) * (y - y1)) / (y2 - y1);
    lo = Math.min(lo, x, y1 === y2 ? x2 : x);
    hi = Math.max(hi, x, y1 === y2 ? x2 : x);
  }
  return lo > hi ? [0, 0] : [lo, hi];
}

const flat = (segs: Seg[]): V[] => segs.flatMap((s, i) => sampleEdge(s, segs[(i + 1) % segs.length], 14).slice(0, -1));

/** Breite eines Schnittteils in Höhe y (cm), für die Passform-Tabelle. */
export function widthAt(piece: Piece, y: number): number {
  const [a, b] = span(flat(piece.outline), y);
  return b - a;
}

const byName = (pieces: Piece[], name: string) => pieces.find((p) => p.name === name)!;
const mirrorX = (place: Part["place"]): Part["place"] => (x, y) => {
  const [a, b, c] = place(x, y);
  return [-a, b, c];
};

// ---------- Teile um den Körper legen ----------

function topParts(pieces: Piece[], body: Body, jacket: boolean): Part[] {
  const back = byName(pieces, "Rücken").outline;
  let front = byName(pieces, "Vorderteil").outline;
  if (jacket) {
    // Übertritt weglassen: die Jacke wird geschlossen gezeigt, beide Hälften treffen sich in der vorderen Mitte
    const [, neckC, neckS, sh, arm, hem] = front;
    front = [neckC, neckS, sh, arm, hem, { p: [0, hem.p[1]] }];
  }
  const sleeve = byName(pieces, "Ärmel").outline;
  const W = back[3].p[0];
  const ad = back[3].p[1];
  const sx = back[2].p[0];
  const sy = back[2].p[1];
  const nw = back[1].p[0];
  const { neckY, neckZ } = body.marks;

  const bodice =
    (dir: 1 | -1) =>
    (x: number, y: number): P3 => {
      const shoulder = Math.max(0, ((Math.abs(x) - nw) / (sx - nw)) * sy);
      const g = Math.sqrt(smooth(-2, ad, y - shoulder * (1 - y / ad)));
      const a = ((x / W) * Math.PI) / 2;
      const A = W * 0.74;
      const B = W * 0.52;
      return [lerp(x, Math.sin(a) * A, g), neckY + 1.5 - y, neckZ + dir * Math.max(0, Math.cos(a)) * B * g];
    };

  const hw = sleeve[1].p[0];
  const ch = sleeve[1].p[1];
  const outline = flat(sleeve);
  const sleevePlace = (x: number, y: number): P3 => {
    const w = y < ch ? hw : Math.max(1, span(outline, Math.min(y, sleeve[2].p[1] - 0.01))[1]);
    const phi = (x / w) * Math.PI;
    const r = w / Math.PI;
    const c = body.arm(y);
    const e = body.arm(y + 1);
    const d = [e[0] - c[0], e[1] - c[1]];
    const l = Math.hypot(d[0], d[1]) || 1;
    // nach außen (vom Körper weg) = Ärmelmitte, nach vorne = +z
    const o = [-d[1] / l, d[0] / l];
    return [c[0] + o[0] * r * Math.cos(phi), c[1] + o[1] * r * Math.cos(phi), c[2] + r * Math.sin(phi)];
  };

  // Eckpunkte Rumpf: 0 Halsmitte, 1 Hals R, 2 Schulter R, 3 Achsel R, 4 Saum R, 5 Saummitte, 6 Saum L, 7 Achsel L, 8 Schulter L, 9 Hals L
  const bodyEdges = (s: "v" | "h"): Edge[] => [
    { key: `hals-${s}-r` },
    { key: "schulter-r" },
    { key: `armloch-${s}-r` },
    { key: "seite-r" },
    { key: `saum-${s}-r` },
    { key: `saum-${s}-l` },
    { key: "seite-l" },
    { key: `armloch-${s}-l` },
    { key: "schulter-l" },
    { key: `hals-${s}-l` },
  ];
  const sleeveEdges = (s: "r" | "l", rev: boolean): Edge[] => [
    { key: `armloch-v-${s}`, rev },
    { key: `aermel-${s}` },
    { key: `aermelsaum-v-${s}` },
    { key: `aermelsaum-h-${s}` },
    { key: `aermel-${s}`, rev: true },
    { key: `armloch-h-${s}`, rev: !rev },
  ];

  const parts: Part[] = [{ segs: back, edges: bodyEdges("h"), place: bodice(-1) }];
  if (jacket) {
    const e = bodyEdges("v");
    const half = (s: "r" | "l", place: Part["place"]): Part => ({
      segs: front,
      // Die linke Hälfte ist dieselbe Form gespiegelt, deshalb läuft sie andersherum als der Rücken
      edges: (s === "r"
        ? [...e.slice(0, 5), { key: "vordere-mitte" }]
        : [
            { key: "hals-v-l" },
            { key: "schulter-l", rev: true },
            { key: "armloch-v-l" },
            { key: "seite-l", rev: true },
            { key: "saum-v-l" },
            { key: "vordere-mitte" },
          ]) as Edge[],
      place,
    });
    parts.push(half("r", bodice(1)), half("l", mirrorX(bodice(1))));
  } else {
    parts.push({ segs: front, edges: bodyEdges("v"), place: bodice(1) });
  }
  parts.push({ segs: sleeve, edges: sleeveEdges("r", false), place: sleevePlace });
  parts.push({ segs: sleeve, edges: sleeveEdges("l", !jacket), place: mirrorX(sleevePlace) });
  if (jacket) {
    // Der Rücken legt die Richtung des linken Armlochs hinten fest (Achsel → Schulter)
    parts[parts.length - 1].edges[5] = { key: "armloch-h-l" };
  }
  return parts;
}

function trouserParts(pieces: Piece[], body: Body): Part[] {
  const front = byName(pieces, "Vorderhose").outline;
  const back = byName(pieces, "Hinterhose").outline;
  const { waistY } = body.marks;
  const rise = front[3].p[1];
  const yh = front[2].p[1];
  const pf = flat(front);
  const pb = flat(back);
  const hem = front[4].p[1];

  const place =
    (poly: V[], dir: 1 | -1) =>
    (x: number, y: number): P3 => {
      const at = (q: number) => Math.min(hem - 0.01, Math.max(0.01, q));
      const [l, r] = span(poly, at(y));
      const u = r > l ? Math.min(1, Math.max(0, (x - l) / (r - l))) : 0;
      const [fl, fr] = span(pf, at(y));
      const [bl, br] = span(pb, at(y));
      const girth = fr - fl + (br - bl);
      const Y = waistY + 1 - y;
      // oben: Viertel des Rumpfs, unten: halbes Rohr um das Bein
      const a = (u * Math.PI) / 2;
      const up = [Math.cos(a) * girth * 0.37, dir * Math.sin(a) * girth * 0.27];
      const cx = body.legX(Y);
      const rad = girth / (2 * Math.PI);
      const leg = [cx + rad * Math.cos(u * Math.PI), dir * rad * Math.sin(u * Math.PI)];
      const w = smooth(yh, rise + 2, y);
      return [lerp(up[0], leg[0], w), Y, lerp(up[1], leg[1], w)];
    };

  const short = front.length < 9;
  const edges = (s: "v" | "h", b: "r" | "l"): Edge[] => [
    { key: `bund-${s}-${b}` },
    { key: `mitte-${s}-1` },
    { key: `mitte-${s}-2` },
    ...(short ? [] : [{ key: `innen-${b}-1` }]),
    { key: `innen-${b}-2` },
    { key: `saum-${s}-${b}` },
    { key: `aussen-${b}-1` },
    ...(short ? [] : [{ key: `aussen-${b}-2` }]),
    { key: `aussen-${b}-3` },
  ];
  return (["r", "l"] as const).flatMap((b) => {
    const side = (p: Part["place"]) => (b === "r" ? p : mirrorX(p));
    return [
      { segs: front, edges: edges("v", b), place: side(place(pf, 1)) },
      { segs: back, edges: edges("h", b), place: side(place(pb, -1)) },
    ];
  });
}

// ---------- Vernetzen, zusammennähen, simulieren ----------

export function buildDrape(garment: GarmentId, pieces: Piece[], body: Body): Drape {
  const trousers = garment === "hose";
  const parts = trousers ? trouserParts(pieces, body) : topParts(pieces, body, garment === "jacke");

  // Zusammengenähte Kanten bekommen gleich viele Punkte
  const count = new Map<string, number>();
  for (const p of parts)
    p.edges.forEach((e, i) => {
      const n = Math.max(1, Math.round(edgeLength(p.segs[i], p.segs[(i + 1) % p.segs.length]) / STEP));
      count.set(e.key, Math.max(count.get(e.key) ?? 0, n));
    });

  const flatPos: V[] = [];
  const start: P3[] = [];
  const parent: number[] = [];
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  const seamIds = new Map<string, number[]>();
  const tris: number[] = [];
  const g = [0, 0, 0];

  for (const part of parts) {
    const base = flatPos.length;
    const add = (q: V) => {
      flatPos.push(q);
      start.push(part.place(q[0], q[1]));
      parent.push(parent.length);
    };
    const ring: V[] = [];
    const edgeStart: number[] = [];
    part.edges.forEach((e, i) => {
      edgeStart.push(ring.length);
      ring.push(...sampleEdge(part.segs[i], part.segs[(i + 1) % part.segs.length], count.get(e.key)!).slice(0, -1));
    });
    ring.forEach(add);
    part.edges.forEach((e, i) => {
      const n = count.get(e.key)!;
      const ids = Array.from({ length: n + 1 }, (_, k) => base + ((edgeStart[i] + k) % ring.length));
      if (e.rev) ids.reverse();
      const mate = seamIds.get(e.key);
      if (!mate) seamIds.set(e.key, ids);
      else ids.forEach((id, k) => (parent[find(id)] = find(mate[k])));
    });

    // Innere Punkte im Dreiecksraster
    const xs = ring.map((q) => q[0]);
    const ys = ring.map((q) => q[1]);
    const x0 = Math.min(...xs);
    const mid = (x0 + Math.max(...xs)) / 2;
    const cols = Math.ceil((mid - x0) / STEP) + 1;
    let row = 0;
    for (let y = Math.min(...ys) + STEP * 0.8; y < Math.max(...ys); y += STEP * 0.866, row++)
      for (let c = -cols; c <= cols; c++) {
        const x = mid + (c + (row % 2) / 2) * STEP;
        if (inside(ring, x, y) && ring.every((q) => (q[0] - x) ** 2 + (q[1] - y) ** 2 > (STEP * 0.62) ** 2)) add([x, y]);
      }

    const pts = flatPos.slice(base);
    const t = Delaunator.from(pts).triangles;
    const mine: number[] = [];
    let facing = 0;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]];
      if (!inside(ring, (a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3)) continue;
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 0.02) continue;
      mine.push(base + t[i], base + t[i + 1], base + t[i + 2]);
      // Zeigt die Vorderseite nach außen?
      const [A, B, C] = [start[base + t[i]], start[base + t[i + 1]], start[base + t[i + 2]]];
      body.sdf.sample((A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3, g);
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      facing += (u[1] * w[2] - u[2] * w[1]) * g[0] + (u[2] * w[0] - u[0] * w[2]) * g[1] + (u[0] * w[1] - u[1] * w[0]) * g[2];
    }
    if (facing < 0) for (let i = 0; i < mine.length; i += 3) [mine[i + 1], mine[i + 2]] = [mine[i + 2], mine[i + 1]];
    for (const i of mine) tris.push(i); // Nummern der noch nicht vernähten Punkte
  }

  // Vernähte Punkte zusammenlegen
  const newId = new Int32Array(flatPos.length).fill(-1);
  const sum: number[] = [];
  const cnt: number[] = [];
  for (let i = 0; i < flatPos.length; i++) {
    const r = find(i);
    if (newId[r] < 0) {
      newId[r] = cnt.length;
      cnt.push(0);
      sum.push(0, 0, 0);
    }
    const id = (newId[i] = newId[r]);
    cnt[id]++;
    for (let k = 0; k < 3; k++) sum[id * 3 + k] += start[i][k];
  }
  const pos = sum.map((s, i) => s / cnt[Math.floor(i / 3)]);
  const index: number[] = [];

  // Kanten mit ihrer Länge im flachen Schnitt; gegenüberliegende Punkte für die Steifigkeit
  const links = new Map<string, { a: number; b: number; len: number; n: number; opp: number[]; soft: number }>();
  const link = (a: number, b: number, len: number, opp: number, soft = 1) => {
    if (a === b) return;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const l = links.get(key);
    if (l) {
      l.len += len;
      l.n++;
      l.opp.push(opp);
    } else links.set(key, { a, b, len, n: 1, opp: [opp], soft });
  };
  for (let i = 0; i < tris.length; i += 3) {
    const t = [tris[i], tris[i + 1], tris[i + 2]];
    const m = t.map((q) => newId[q]);
    if (m[0] === m[1] || m[1] === m[2] || m[0] === m[2]) continue;
    index.push(...m);
    for (let k = 0; k < 3; k++) {
      const a = flatPos[t[k]];
      const b = flatPos[t[(k + 1) % 3]];
      link(m[k], m[(k + 1) % 3], Math.hypot(a[0] - b[0], a[1] - b[1]), m[(k + 2) % 3]);
    }
  }

  // Bündchen am Hals bzw. Hosenbund als umlaufender Streifen
  const chain = (key: string, rev = false) => {
    const ids = seamIds.get(key)!.map((i) => newId[i]);
    return rev ? ids.reverse() : ids;
  };
  const seams: number[] = [];
  const addBand = (loop: number[], length: number, height: number, soft: number, lean: number) => {
    const n = loop.length;
    const rows = 2;
    const cx = loop.reduce((s, i) => s + pos[i * 3], 0) / n;
    const cz = loop.reduce((s, i) => s + pos[i * 3 + 2], 0) / n;
    let below = loop;
    for (let r = 1; r <= rows; r++) {
      const ids = loop.map((i) => {
        const k = 1 - lean * r;
        pos.push(cx + (pos[i * 3] - cx) * k, pos[i * 3 + 1] + (height / rows) * r, cz + (pos[i * 3 + 2] - cz) * k);
        return pos.length / 3 - 1;
      });
      const w = length / n;
      const h = height / rows;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        index.push(below[i], below[j], ids[j], below[i], ids[j], ids[i]);
        link(ids[i], ids[j], w, below[i], soft);
        link(below[i], ids[i], h, ids[j]);
        link(below[i], ids[j], Math.hypot(w, h), below[j], soft);
      }
      below = ids;
    }
    for (let i = 0; i < n; i++) seams.push(below[i], below[(i + 1) % n]);
    // Ausrichtung: Normale soll von der Mitte weg zeigen
    const first = index.length - rows * n * 6;
    let out = 0;
    for (let i = first; i < index.length; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
      const u = [0, 1, 2].map((k) => pos[b + k] - pos[a + k]);
      const w = [0, 1, 2].map((k) => pos[c + k] - pos[a + k]);
      out += (u[1] * w[2] - u[2] * w[1]) * (pos[a] - cx) + (u[0] * w[1] - u[1] * w[0]) * (pos[a + 2] - cz);
    }
    if (out < 0) for (let i = first; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  };
  const loopOf = (chains: number[][]) => chains.flatMap((c) => c.slice(0, -1));
  // Der Bund rutscht so weit nach unten, bis der Körper breiter ist als er, und hält dort.
  let holdY = 0;
  let held: number[] = [];
  if (trousers) {
    const loop = loopOf([chain("bund-v-r"), chain("bund-v-l", true), chain("bund-h-l"), chain("bund-h-r", true)]);
    const [w, h] = byName(pieces, "Bund").outline[2].p;
    addBand(loop, w - 3, h / 2, 1, 0);
    const { waistY, hipY } = body.marks;
    holdY = waistY;
    while (holdY > hipY && body.girth(holdY) < w - 3) holdY -= 0.5;
    held = loop;
  } else if (garment !== "jacke") {
    const loop = loopOf([chain("hals-h-l"), chain("hals-h-r"), chain("hals-v-r", true), chain("hals-v-l", true)]);
    const [w, h] = byName(pieces, "Halsbündchen").outline[2].p;
    addBand(loop, w, h / 2, 0.12, 0.05); // dehnbar
  }
  for (const [, ids] of seamIds) for (let i = 1; i < ids.length; i++) seams.push(newId[ids[i - 1]], newId[ids[i]]);

  const N = pos.length / 3;
  const x = new Float32Array(pos);
  const old = new Float32Array(pos);
  const all = [...links.values()];
  const E = all.length;
  const ea = new Int32Array(E);
  const eb = new Int32Array(E);
  const rest = new Float32Array(E);
  const stiff = new Float32Array(E);
  const bends: number[] = [];
  const flatDist = (l: { a: number; b: number; opp: number[] }) => {
    // Abstand der beiden Gegenpunkte, wenn die zwei Dreiecke flach lägen
    const L = (i: number, j: number) => {
      const q = links.get(i < j ? `${i},${j}` : `${j},${i}`);
      return q ? q.len / q.n : 0;
    };
    const c = L(l.a, l.b);
    const foot = (o: number) => {
      const p = L(l.a, o);
      const q = L(l.b, o);
      const t = (p * p - q * q + c * c) / (2 * c);
      return [t, Math.sqrt(Math.max(0, p * p - t * t))];
    };
    const [t1, h1] = foot(l.opp[0]);
    const [t2, h2] = foot(l.opp[1]);
    return Math.hypot(t1 - t2, h1 + h2);
  };
  all.forEach((l, i) => {
    ea[i] = l.a * 3;
    eb[i] = l.b * 3;
    rest[i] = l.len / l.n;
    stiff[i] = l.soft;
    if (l.opp.length === 2 && l.opp[0] !== l.opp[1]) bends.push(l.opp[0] * 3, l.opp[1] * 3, flatDist(l));
  });
  const bendK = { hose: 0.1, tshirt: 0.04, pulli: 0.1, jacke: 0.16 }[garment];

  const push = new Float32Array(N);
  const n3 = new Float32Array(3);
  let done = 0;
  const GROW = 90; // So viele Schritte „wächst“ der Körper in das Kleidungsstück hinein

  function solve(a: number, b: number, len: number, k: number, squeeze: number) {
    const dx = x[b] - x[a];
    const dy = x[b + 1] - x[a + 1];
    const dz = x[b + 2] - x[a + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    const c = ((d - len) / d) * 0.5 * (d > len ? k : squeeze);
    x[a] += dx * c;
    x[a + 1] += dy * c;
    x[a + 2] += dz * c;
    x[b] -= dx * c;
    x[b + 1] -= dy * c;
    x[b + 2] -= dz * c;
  }

  function collide(thick: number) {
    for (let i = 0, p = 0; i < N; i++, p += 3) {
      if (x[p + 1] < 0.3) x[p + 1] = 0.3; // Boden
      const d = body.sdf.sample(x[p], x[p + 1], x[p + 2], n3);
      if (d >= thick) continue;
      const m = Math.min(1.2, thick - d);
      x[p] += n3[0] * m;
      x[p + 1] += n3[1] * m;
      x[p + 2] += n3[2] * m;
      push[i] += m;
      // Reibung: Bewegung entlang der Haut bremsen
      const mx = x[p] - old[p];
      const my = x[p + 1] - old[p + 1];
      const mz = x[p + 2] - old[p + 2];
      const dn = mx * n3[0] + my * n3[1] + mz * n3[2];
      const tx = mx - dn * n3[0];
      const ty = my - dn * n3[1];
      const tz = mz - dn * n3[2];
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tl > 1e-6) {
        const f = Math.min(1, (0.35 * push[i]) / tl);
        x[p] -= tx * f;
        x[p + 1] -= ty * f;
        x[p + 2] -= tz * f;
      }
    }
  }

  function step(n: number): number {
    let moved = 0;
    for (let s = 0; s < n; s++) {
      done++;
      const grow = Math.min(1, done / GROW);
      const thick = lerp(-4, THICK, grow);
      const damp = grow < 1 ? 0.8 : 0.965;
      const fall = grow < 1 ? 0 : 1;
      moved = 0;
      push.fill(0);
      for (let i = 0; i < x.length; i++) {
        let vel = (x[i] - old[i]) * damp;
        if (vel > 1) vel = 1;
        else if (vel < -1) vel = -1;
        moved += Math.abs(vel);
        old[i] = x[i];
        x[i] += vel + (i % 3 === 1 ? GRAVITY * DT2 * fall : 0);
      }
      for (let it = 0; it < 10; it++) {
        if (it % 2) for (let i = 0; i < E; i++) solve(ea[i], eb[i], rest[i], stiff[i], 0.3 * stiff[i]);
        else for (let i = E - 1; i >= 0; i--) solve(ea[i], eb[i], rest[i], stiff[i], 0.3 * stiff[i]);
        if (it % 3 === 0) for (let i = 0; i < bends.length; i += 3) solve(bends[i], bends[i + 1], bends[i + 2], bendK, bendK);
        for (const i of held) if (x[i * 3 + 1] < holdY) x[i * 3 + 1] = holdY;
        if (it % 3 === 0) collide(thick);
      }
    }
    return grown() ? moved / N : Infinity;
  }
  const grown = () => done > GROW;

  return {
    positions: x,
    index: new Uint32Array(index),
    seams: new Uint32Array(seams),
    buttons:
      garment === "jacke"
        ? chain("vordere-mitte").filter((_, i, l) => i > 0 && i < l.length - 2 && (i - 1) % Math.max(1, Math.round(9 / STEP)) === 0)
        : [],
    step,
    strain() {
      const s = new Float32Array(N);
      const c = new Float32Array(N);
      for (let i = 0; i < E; i++) {
        if (stiff[i] < 1) continue;
        const [a, b] = [ea[i], eb[i]];
        const e = Math.max(0, Math.hypot(x[a] - x[b], x[a + 1] - x[b + 1], x[a + 2] - x[b + 2]) / rest[i] - 1);
        for (const q of [a / 3, b / 3]) {
          s[q] += e;
          c[q]++;
        }
      }
      return s.map((e, i) => (c[i] ? e / c[i] : 0));
    },
    gap() {
      const out = new Float32Array(N);
      for (let i = 0; i < N; i++) out[i] = Math.max(0, body.sdf.sample(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], n3) - THICK);
      return out;
    },
  };
}
