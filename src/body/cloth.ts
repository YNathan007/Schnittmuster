import Delaunator from "delaunator";
import type { V } from "../generator/garments";
import type { Body, P3 } from "./body";
import { physics, type Fabric } from "./fabric";
import { foldedX } from "../pleats";
import { emptyPlan, planCrease, planPleats, pleatsFit, splitWaist, type FoldPlan } from "./folds";
import { kimonoPit, lengthOf, ringOf, span, trouserWaist, type Outline, type Pattern } from "./pattern";

/**
 * Näht die flachen Schnittteile virtuell zusammen und lässt den Stoff auf den Körper fallen.
 *
 * Jedes Teil wird in kleine Dreiecke zerlegt. Die Kantenlängen kommen aus dem flachen Schnitt
 * und bleiben beim Fallen (fast) gleich. Nähte entstehen, indem die Punkte beider Teile
 * zu einem gemeinsamen Punkt werden.
 */

const DT2 = (1 / 90) ** 2;
/** So viel tiefer als der Schritt des Körpers hängt die Schrittnaht einer Hose mindestens (cm) */
const CROTCH_ROOM = 1.5;
const GRAVITY = -300; // schwächer als echt, damit sich der Stoff beim Rechnen nicht künstlich längt

interface Edge {
  /** Kanten mit demselben Schlüssel werden zusammengenäht. */
  key: string;
  /** Laufrichtung gegenüber dem ersten Teil mit diesem Schlüssel umgekehrt */
  rev?: boolean;
}

interface Part {
  /** Umriss, zerlegt in dieselben Kanten wie edges */
  outline: Outline;
  edges: Edge[];
  place: (x: number, y: number) => P3;
  /** Umrisse aufgenähter Taschen */
  pockets?: V[][];
  /** Falten und Knicke; row = Abstand der Punkte entlang der Faltlinie */
  folds?: (row: number) => FoldPlan;
}

export interface Drape {
  positions: Float32Array;
  index: Uint32Array;
  /**
   * Dasselbe Netz zum Zeichnen: An den Nähten hat jedes Teil eigene Punkte, damit die Stofftextur
   * auf jedem Teil dem Fadenlauf folgt. source = Nummer in positions, uv = Lage im flachen Schnitt in cm.
   */
  render: { source: Uint32Array; uv: Float32Array; index: Uint32Array };
  /** Punktpaare für sichtbare Nähte und Säume */
  seams: Uint32Array;
  /**
   * Aufgenähte Taschen als Linienstücke auf dem Stoff (je zwei aufeinanderfolgende Punkte).
   * Jeder Punkt liegt in einem Dreieck: drei Stoffpunkte (at) mit ihren Anteilen (weight).
   */
  pockets: { at: Uint32Array; weight: Float32Array };
  /** Punkte der Knopfleiste (Jacke, Hemd) */
  buttons: number[];
  /** Rechnet n Zeitschritte und gibt die mittlere Bewegung in cm pro Schritt zurück. */
  step: (n: number) => number;
  /** Stoff an einem Punkt anfassen, um (dx, dy, dz) cm vom Anfasspunkt wegziehen, wieder loslassen. */
  grab: (point: number) => void;
  pull: (dx: number, dy: number, dz: number) => void;
  release: () => void;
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

/** n + 1 Punkte in gleichen Abständen entlang einer Linie, mit Anfang und Ende. */
function sampleLine(line: V[], n: number): V[] {
  const len = [0];
  for (let i = 1; i < line.length; i++) len.push(len[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const total = len[len.length - 1];
  const out: V[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (j < line.length - 2 && len[j + 1] < want) j++;
    const t = Math.min(1, (want - len[j]) / (len[j + 1] - len[j] || 1));
    out.push([lerp(line[j][0], line[j + 1][0], t), lerp(line[j][1], line[j + 1][1], t)]);
  }
  return out;
}

function inside(poly: V[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const mirrorX = (place: Part["place"]): Part["place"] => (x, y) => {
  const [a, b, c] = place(x, y);
  return [-a, b, c];
};

// ---------- Teile um den Körper legen ----------

function topParts(pattern: Pattern, body: Body): Part[] {
  const jacket = !!pattern.split;
  const { front, back, sleeve } = pattern;
  const { neckY, neckZ } = body.marks;

  const bodice = (o: Outline, dir: 1 | -1): Part["place"] => {
    const ring = ringOf(o);
    const pit = kimonoPit(o);
    const [W, ad] = pit ?? o[3][0];
    const [sx, sy] = pit ? [W, 4] : o[2][0];
    const nw = Math.min(o[1][0][0], sx - 1);
    const yMax = Math.max(...ring.map((q) => q[1])) - 0.01;
    const turned = ring.map(([x, y]): V => [y, x]); // für die Höhe an einer Stelle x
    const xMax = Math.max(...ring.map((q) => q[0])) - 0.01;
    return (x, y) => {
      const ax = Math.abs(x);
      if (pit && ax > W) {
        // angeschnittener Ärmel: um den Arm legen
        const [top, bottom] = span(turned, Math.min(ax, xMax));
        const height = bottom - top || 1;
        const [c, o] = armFrame(body, Math.max(0, ax - body.arm(0)[0] - 5));
        const phi = ((y - top) / height) * Math.PI;
        const r = height / Math.PI;
        const px = c[0] + o[0] * r * Math.cos(phi);
        return [Math.sign(x) * px, c[1] + o[1] * r * Math.cos(phi), c[2] + dir * r * Math.sin(phi)];
      }
      const w = y > ad ? Math.max(W * 0.5, span(ring, Math.min(y, yMax))[1]) : W;
      const shoulder = Math.max(0, Math.min(1, (ax - nw) / (sx - nw)) * sy);
      const g = Math.sqrt(smooth(-2, ad, y - shoulder * (1 - y / ad)));
      const a = (Math.max(-1, Math.min(1, x / w)) * Math.PI) / 2;
      return [lerp(x, Math.sin(a) * w * 0.74, g), neckY + 1.5 - y, neckZ + dir * Math.max(0, Math.cos(a)) * w * 0.52 * g];
    };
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

  const parts: Part[] = [{ outline: back, edges: bodyEdges("h"), place: bodice(back, -1) }];
  if (jacket) {
    const e = bodyEdges("v");
    const place = bodice(front, 1);
    parts.push({ outline: front, edges: [...e.slice(0, 5), { key: "vordere-mitte" }], place });
    // Die linke Hälfte ist dieselbe Form gespiegelt, deshalb läuft sie andersherum als der Rücken
    parts.push({
      outline: front,
      edges: [
        { key: "hals-v-l" },
        { key: "schulter-l", rev: true },
        { key: "armloch-v-l" },
        { key: "seite-l", rev: true },
        { key: "saum-v-l" },
        { key: "vordere-mitte" },
      ],
      place: mirrorX(place),
    });
  } else {
    parts.push({ outline: front, edges: bodyEdges("v"), place: bodice(front, 1) });
  }
  const sewn = (on: "front" | "back", side: "r" | "l") =>
    (pattern.pockets ?? []).filter((p) => p.on === on && (side === "r" || !p.left)).map((p) => p.line);
  parts[0].pockets = sewn("back", "r");
  parts[1].pockets = sewn("front", "r"); // „r“ ist +x und damit die linke Seite des Trägers
  if (jacket) parts[2].pockets = sewn("front", "l");
  if (pattern.hood) {
    const { hood } = pattern;
    const ring = ringOf(hood);
    const depth = Math.max(...ring.map((q) => q[0]));
    const low = hood[0][0][1]; // Höhe der vorderen Mitte
    const k = neckY / 145; // Körpermaßstab
    const place: Part["place"] = (x, y) => {
      const up = low - y;
      const u = x / depth;
      const wide = 11 * k * Math.sqrt(Math.max(0, 1 - u * u)) * Math.sqrt(smooth(-1, 9, y)) * smooth(-4, 8, up + x);
      return [wide, neckY - 2 + up * 0.95, neckZ + lerp(12, -13, u) * k];
    };
    const middle = [{ key: "kapuze-1" }, { key: "kapuze-2" }, { key: "kapuze-3" }];
    parts.push({
      outline: hood,
      edges: [{ key: "hals-v-r" }, { key: "hals-h-r", rev: true }, ...middle, { key: "kapuze-rand-r" }],
      place,
    });
    parts.push({
      outline: hood,
      edges: [{ key: "hals-v-l", rev: !jacket }, { key: "hals-h-l" }, ...middle, { key: "kapuze-rand-l" }],
      place: mirrorX(place),
    });
  }
  if (sleeve) {
    const ring = ringOf(sleeve);
    const hw = (sleeve[1][0][0] - sleeve[5][0][0]) / 2;
    const ch = (sleeve[1][0][1] + sleeve[5][0][1]) / 2;
    const hem = Math.max(...ring.map((q) => q[1])) - 0.01;
    const place: Part["place"] = (x, y) => {
      const w = y < ch ? hw : Math.max(1, span(ring, Math.min(y, hem))[1]);
      const phi = Math.max(-1, Math.min(1, x / w)) * Math.PI;
      const r = w / Math.PI;
      const [c, o] = armFrame(body, y);
      return [c[0] + o[0] * r * Math.cos(phi), c[1] + o[1] * r * Math.cos(phi), c[2] + r * Math.sin(phi)];
    };
    const left = sleeveEdges("l", !jacket);
    // Der Rücken legt die Richtung des linken Armlochs hinten fest (Achsel → Schulter)
    if (jacket) left[5] = { key: "armloch-h-l" };
    parts.push({ outline: sleeve, edges: sleeveEdges("r", false), place });
    parts.push({ outline: sleeve, edges: left, place: mirrorX(place) });
  }
  return parts;
}

/** Punkt auf der Armachse und Richtung nach außen (vom Körper weg). */
function armFrame(body: Body, s: number): [P3, V] {
  const c = body.arm(s);
  const e = body.arm(s + 1);
  const d = [e[0] - c[0], e[1] - c[1]];
  const l = Math.hypot(d[0], d[1]) || 1;
  return [c, [-d[1] / l, d[0] / l]];
}

/** Höhe der Hosentaille am Körper: Ist die Sitzhöhe für den Körper zu kurz, sitzt die Hose tiefer, statt im Schritt zu klemmen. */
function trouserTop({ front, back }: Pattern, { marks }: Body): number {
  const rise = Math.min(front[2][0][1], back[2][0][1]);
  return Math.min(marks.waistY, Math.max(marks.hipY, marks.crotchY + rise - CROTCH_ROOM));
}

/** Höhe, in der die Bundnaht hält: Eine Hose rutscht so weit, bis der Körper breiter ist als der Bund. */
export function trouserSeat(pattern: Pattern, body: Body): number {
  const around = pattern.band?.length ?? trouserWaist(pattern);
  let y = trouserTop(pattern, body);
  while (y > body.marks.hipY && body.girth(y) < around) y -= 0.5;
  return y;
}

function trouserParts(pattern: Pattern, body: Body): Part[] {
  const { front, back, pockets = [], crease } = pattern;
  const pleats = pattern.pleats && pleatsFit(pattern.pleats, front[0]) ? pattern.pleats : undefined;
  const folded = (x: number, y: number) => (pleats ? foldedX(pleats, x, y) : x);
  const waistY = trouserTop(pattern, body);
  const rise = front[2][0][1];
  const yh = (rise * 2) / 3;
  const pf = ringOf(front).map(([x, y]): V => [folded(x, y), y]); // mit gelegten Falten
  const pb = ringOf(back);
  const hem = Math.min(front[3][0][1], back[3][0][1]);

  const place =
    (poly: V[], dir: 1 | -1): Part["place"] =>
    (x, y) => {
      const at = Math.min(hem - 0.01, Math.max(0.01, y));
      const [l, r] = span(poly, at);
      const u = r > l ? Math.min(1, Math.max(0, (x - l) / (r - l))) : 0;
      const [fl, fr] = span(pf, at);
      const [bl, br] = span(pb, at);
      const girth = fr - fl + (br - bl);
      const Y = waistY + 1 - y;
      // oben: Viertel des Rumpfs, unten: halbes Rohr um das Bein
      const a = (u * Math.PI) / 2;
      const up = [Math.cos(a) * girth * 0.37, dir * Math.sin(a) * girth * 0.27];
      const rad = girth / (2 * Math.PI);
      const leg = [body.legX(Y) + rad * Math.cos(u * Math.PI), dir * rad * Math.sin(u * Math.PI)];
      const w = smooth(yh, rise + 2, y);
      return [lerp(up[0], leg[0], w), Y, lerp(up[1], leg[1], w)];
    };

  const edges = (s: "v" | "h", b: "r" | "l"): Edge[] => [
    { key: `bund-${s}-${b}` },
    { key: `mitte-${s}` },
    { key: `innen-${b}` },
    { key: `saum-${s}-${b}` },
    { key: `aussen-${b}` },
  ];
  /** Bei Bundfalten besteht die Taillenkante aus mehreren Stücken: sichtbare und in den Falten versteckte */
  const waist = pleats && splitWaist(pleats, front[0]);
  const frontOutline = waist ? [...waist.map((w) => w.line), ...front.slice(1)] : front;
  const frontEdges = (b: "r" | "l"): Edge[] =>
    waist ? [...waist.map((w, i) => ({ key: `${w.hidden ? "falte" : "bund-v"}-${b}-${i}` })), ...edges("v", b).slice(1)] : edges("v", b);
  const folds = (o: Outline, x: number | undefined, from: number, p?: typeof pleats) => (row: number) => {
    const plan = emptyPlan();
    const start = p ? planPleats(plan, p, o[0], row) + 2 * row : from;
    if (x !== undefined) planCrease(plan, x, start, Math.min(...o[3].map((q) => q[1])) - row * 0.7, row);
    return plan;
  };
  const foldFront = folds(front, crease?.front, 4, pleats);
  const foldBack = folds(back, crease?.back, back[2][0][1] + 2);
  const placeFront = place(pf, 1);
  return (["r", "l"] as const).flatMap((b) => {
    const side = (p: Part["place"]) => (b === "r" ? p : mirrorX(p));
    const sewn = (on: "front" | "back") => pockets.filter((p) => p.on === on).map((p) => p.line);
    return [
      { outline: frontOutline, edges: frontEdges(b), place: side((x, y) => placeFront(folded(x, y), y)), pockets: sewn("front"), folds: foldFront },
      { outline: back, edges: edges("h", b), place: side(place(pb, -1)), pockets: sewn("back"), folds: foldBack },
    ];
  });
}

function lineDistance(line: V[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const dx = line[i][0] - ax;
    const dy = line[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
  }
  return best;
}

function skirtParts({ front, back }: Pattern, body: Body): Part[] {
  const sum = (i: number) => [front, back].reduce((s, o) => s + lengthOf(o[i]) + lengthOf(o[5 - i]), 0);
  const waist = sum(0);
  const hem = sum(2);
  // Als Kegel um die Hüfte legen; ein Tellerrock beginnt fast waagerecht und fällt dann
  const place = (o: Outline, dir: 1 | -1): Part["place"] => {
    const mid = [o[0][0], o[3][0]];
    const waistLine = [...o[5], ...o[0]];
    const hemLine = [...o[2], ...o[3]];
    const slant = (lengthOf(o[1]) + lengthOf(o[4])) / 2;
    const flare = Math.min(slant * 0.97, Math.max(0, (hem - waist) / (2 * Math.PI)));
    const drop = Math.sqrt(slant * slant - flare * flare);
    return (x, y) => {
      const right = (mid[1][0] - mid[0][0]) * (y - mid[0][1]) - (mid[1][1] - mid[0][1]) * (x - mid[0][0]) < 0;
      const w = lineDistance(waistLine, x, y);
      const v = w / (w + lineDistance(hemLine, x, y) || 1);
      const c = lineDistance(mid, x, y);
      const u = c / (c + lineDistance(o[right ? 1 : 4], x, y) || 1);
      const a = ((right ? u : -u) * Math.PI) / 2;
      const r = waist / (2 * Math.PI) + flare * v;
      return [Math.sin(a) * (r * 1.18), body.marks.waistY + 1 - drop * v, dir * Math.cos(a) * (r * 0.86)];
    };
  };
  const edges = (s: "v" | "h"): Edge[] => [
    { key: `bund-${s}-r` },
    { key: "aussen-r" },
    { key: `saum-${s}-r` },
    { key: `saum-${s}-l` },
    { key: "aussen-l" },
    { key: `bund-${s}-l` },
  ];
  return [
    { outline: front, edges: edges("v"), place: place(front, 1) },
    { outline: back, edges: edges("h"), place: place(back, -1) },
  ];
}

/** Dreieck, in dem der Punkt liegt (oder das nächste daneben), und die Anteile der drei Ecken. */
function locate(tris: number[], pts: V[], [x, y]: V): { at: number[]; weight: number[] } {
  let best = { at: tris.slice(0, 3), weight: [1, 0, 0] };
  let most = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [pts[tris[i]], pts[tris[i + 1]], pts[tris[i + 2]]];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
    const w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
    const least = Math.min(1 - v - w, v, w);
    if (least > most) {
      most = least;
      best = { at: tris.slice(i, i + 3), weight: [1 - v - w, v, w] };
    }
  }
  return best;
}

// ---------- Vernetzen, zusammennähen, simulieren ----------

export function buildDrape(pattern: Pattern, body: Body, fabric: Fabric): Drape {
  const { kind, band } = pattern;
  const parts = { top: topParts, hose: trouserParts, rock: skirtParts }[kind](pattern, body);
  // Röcke und Hosen sollen nicht an den Händen hängen bleiben
  const sdf = kind === "top" ? body.sdf : body.sdfNoArms;
  const { mesh, bend, squeeze, stretch, thick: THICK } = physics(fabric);
  // Große Teile (z. B. Tellerrock) gröber vernetzen, damit es flüssig bleibt
  const area = parts.reduce((s, p) => s + Math.abs(ringOf(p.outline).reduce((a, q, i, r) => {
    const n = r[(i + 1) % r.length];
    return a + (q[0] * n[1] - n[0] * q[1]) / 2;
  }, 0)), 0);
  const STEP = Math.max(mesh, Math.sqrt(area / 5500 / 0.866));

  // Zusammengenähte Kanten bekommen gleich viele Punkte
  const count = new Map<string, number>();
  for (const p of parts)
    p.edges.forEach((e, i) => {
      const n = Math.max(1, Math.round(lengthOf(p.outline[i]) / STEP));
      count.set(e.key, Math.max(count.get(e.key) ?? 0, n));
    });

  const flatPos: V[] = [];
  const start: P3[] = [];
  const parent: number[] = [];
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  const seamIds = new Map<string, number[]>();
  const tris: number[] = [];
  const g = [0, 0, 0];
  const pocketAt: number[] = [];
  const pocketWeight: number[] = [];
  /** Faltlinien je Teil als Punktnummern vor dem Vernähen, -1 = dort liegt kein Punkt */
  const folding: { plan: FoldPlan; ids: number[][] }[] = [];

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
      ring.push(...sampleLine(part.outline[i], count.get(e.key)!).slice(0, -1));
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

    // Punkte genau auf den Faltlinien
    const fixed = [...ring];
    if (part.folds) {
      const plan = part.folds(STEP * 0.8);
      const ids = plan.columns.map((line) =>
        line.map((q) => {
          const near = ring.findIndex((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05);
          if (near >= 0) return base + near;
          if (!inside(ring, q[0], q[1]) || ring.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.3)) return -1;
          add(q);
          fixed.push(q);
          return flatPos.length - 1;
        }),
      );
      for (const { a, b, sewn } of plan.shut)
        for (let r = 0; r <= sewn; r++) if (ids[a][r] >= 0 && ids[b][r] >= 0) parent[find(ids[a][r])] = find(ids[b][r]);
      folding.push({ plan, ids });
    }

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
        if (inside(ring, x, y) && fixed.every((q) => (q[0] - x) ** 2 + (q[1] - y) ** 2 > (STEP * 0.62) ** 2)) add([x, y]);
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
      sdf.sample((A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3, g);
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      facing += (u[1] * w[2] - u[2] * w[1]) * g[0] + (u[2] * w[0] - u[0] * w[2]) * g[1] + (u[0] * w[1] - u[1] * w[0]) * g[2];
    }
    if (facing < 0) for (let i = 0; i < mine.length; i += 3) [mine[i + 1], mine[i + 2]] = [mine[i + 2], mine[i + 1]];
    for (const i of mine) tris.push(i); // Nummern der noch nicht vernähten Punkte
    for (const line of part.pockets ?? []) {
      const p = sampleLine(line, Math.ceil(lengthOf(line) / 0.8)).map((q) => locate(mine, flatPos, q));
      for (let i = 1; i < p.length; i++)
        for (const q of [p[i - 1], p[i]]) {
          pocketAt.push(...q.at);
          pocketWeight.push(...q.weight);
        }
    }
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
  /** Zu jedem Eintrag in index der Punkt im Netz zum Zeichnen */
  const corner: number[] = [];
  const source = Array.from(newId);
  const uv = flatPos.flat();
  const corners = (ids: number[], u: (i: number) => number, v: number) =>
    ids.map((id, i) => {
      uv.push(u(i), v);
      return source.push(id) - 1;
    });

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
    corner.push(...t);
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
  const bandButtons: number[] = [];
  /**
   * Näht einen Streifen an eine Runde an, in Richtung dir (normal: nach oben). Gibt die freie Kante zurück.
   * opening: Stelle in der Runde, an der der Streifen vorne geschlossen wird.
   * widths: Abstand von jedem Punkt der Runde zum nächsten, sonst sind alle gleich.
   */
  const addBand = (loop: number[], length: number, height: number, soft: number, lean: number, dir: P3 = [0, 1, 0], opening = -1, widths?: number[]): number[] => {
    const n = loop.length;
    const rows = Math.max(2, Math.round(height / 1.8));
    const cx = loop.reduce((s, i) => s + pos[i * 3], 0) / n;
    const cz = loop.reduce((s, i) => s + pos[i * 3 + 2], 0) / n;
    const along = [0];
    for (let i = 0; i < n; i++) along.push(along[i] + (widths ? widths[i] : length / n));
    let below = loop;
    let edge = corners([...loop, loop[0]], (i) => along[i], 0);
    for (let r = 1; r <= rows; r++) {
      const ids = loop.map((i) => {
        const k = 1 - lean * r;
        const h = (height / rows) * r;
        pos.push(cx + (pos[i * 3] - cx) * k + dir[0] * h, pos[i * 3 + 1] + dir[1] * h, cz + (pos[i * 3 + 2] - cz) * k + dir[2] * h);
        return pos.length / 3 - 1;
      });
      if (opening >= 0) {
        seams.push(below[opening], ids[opening]);
        if (r === rows >> 1 && soft === 1) bandButtons.push(ids[opening]);
      }
      const h = height / rows;
      const next = corners([...ids, ids[0]], (i) => along[i], h * r);
      for (let i = 0; i < n; i++) {
        const w = widths ? widths[i] : length / n;
        const j = (i + 1) % n;
        index.push(below[i], below[j], ids[j], below[i], ids[j], ids[i]);
        corner.push(edge[i], edge[i + 1], next[i + 1], edge[i], next[i + 1], next[i]);
        link(ids[i], ids[j], w, below[i], soft);
        link(below[i], ids[i], h, ids[j]);
        link(below[i], ids[j], Math.hypot(w, h), below[j], soft);
      }
      below = ids;
      edge = next;
    }
    for (let i = 0; i < n; i++) seams.push(below[i], below[(i + 1) % n]);
    faceOut(index.length - rows * n * 6, cx, cz);
    return below;
  };
  /** Dreht die Dreiecke ab „first“ so, dass ihre Vorderseite von der Mitte weg zeigt. */
  const faceOut = (first: number, cx: number, cz: number) => {
    let out = 0;
    for (let i = first; i < index.length; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
      const u = [0, 1, 2].map((k) => pos[b + k] - pos[a + k]);
      const w = [0, 1, 2].map((k) => pos[c + k] - pos[a + k]);
      out += (u[1] * w[2] - u[2] * w[1]) * (pos[a] - cx) + (u[0] * w[1] - u[1] * w[0]) * (pos[a + 2] - cz);
    }
    if (out < 0)
      for (let i = first; i < index.length; i += 3)
        for (const l of [index, corner]) [l[i + 1], l[i + 2]] = [l[i + 2], l[i + 1]];
  };
  /** Umlegekragen: hängt außen an der Oberkante des Stegs und ist in der vorderen Mitte offen. */
  const folds = new Set<string>();
  const lifted: number[] = [];
  const addCollar = (top: number[], middle: number, length: number, back: number, tip: number) => {
    const n = top.length;
    const rows = 3;
    const cx = top.reduce((s, i) => s + pos[i * 3], 0) / n;
    const cz = top.reduce((s, i) => s + pos[i * 3 + 2], 0) / n;
    const first = index.length;
    const rim = Array.from({ length: n + 1 }, (_, k) => top[(middle + k) % n]);
    const height = (k: number) => lerp(back, tip, Math.abs((2 * k) / n - 1) ** 3);
    let above = rim;
    let edge = corners(rim, (k) => (k * length) / n, 0);
    for (let r = 1; r <= rows; r++) {
      const ids = rim.map((i, k) => {
        const dx = pos[i * 3] - cx;
        const dz = pos[i * 3 + 2] - cz;
        const out = (0.8 + 0.7 * r) / (Math.hypot(dx, dz) || 1);
        pos.push(pos[i * 3] + dx * out, pos[i * 3 + 1] - (height(k) * r) / rows, pos[i * 3 + 2] + dz * out);
        lifted.push(pos.length / 3 - 1);
        return pos.length / 3 - 1;
      });
      const w = (length / n) * (1 + 0.07 * r);
      const next = corners(ids, (k) => k * w, (back * r) / rows);
      for (let k = 0; k < n; k++) {
        const h = height(k) / rows;
        index.push(above[k], above[k + 1], ids[k + 1], above[k], ids[k + 1], ids[k]);
        corner.push(edge[k], edge[k + 1], next[k + 1], edge[k], next[k + 1], next[k]);
        if (r === 1) folds.add([above[k], above[k + 1]].sort((a, b) => a - b).join());
        link(above[k], above[k + 1], (length / n) * (1 + 0.07 * (r - 1)), ids[k + 1]);
        link(ids[k], ids[k + 1], w, above[k]);
        link(above[k], ids[k], h, ids[k + 1]);
        link(above[k], ids[k + 1], Math.hypot(w, h), above[k + 1]);
        if (k === n - 1) link(above[n], ids[n], height(n) / rows, above[k]);
      }
      seams.push(above[0], ids[0], above[n], ids[n]);
      above = ids;
      edge = next;
    }
    for (let k = 0; k < n; k++) seams.push(above[k], above[k + 1]);
    faceOut(first, cx, cz);
  };
  const loopOf = (chains: number[][]) => chains.flatMap((c) => c.slice(0, -1));
  // Der Bund rutscht so weit nach unten, bis der Körper breiter ist als er, und hält dort.
  let holdY = 0;
  let held: number[] = [];
  let upright: number[] = []; // Oberkante des Bundes, soll nicht umklappen
  const cuffs: { from: number[]; to: number[]; dir: P3; height: number }[] = []; // Ärmelbünde sollen nicht in den Ärmel klappen
  if (kind !== "top") {
    // Mit Bundfalten besteht die vordere Kante aus mehreren Stücken
    const frontWaist = (b: "r" | "l") => {
      const pieces = [...seamIds.keys()].filter((k) => k.startsWith(`bund-v-${b}`)).map((k) => chain(k));
      return [...loopOf(pieces), pieces[pieces.length - 1].at(-1)!];
    };
    const loop = loopOf(
      kind === "hose"
        ? [frontWaist("r"), frontWaist("l").reverse(), chain("bund-h-l"), chain("bund-h-r", true)]
        : [chain("bund-v-l"), chain("bund-v-r"), chain("bund-h-r", true), chain("bund-h-l", true)],
    );
    if (band) {
      // Punkte auf Faltlinien liegen ungleich weit auseinander, der Bund richtet sich danach
      const gaps = loop.map((a, i) => links.get([a, loop[(i + 1) % loop.length]].sort((p, q) => p - q).join())!);
      const flat = gaps.map((l) => l.len / l.n);
      const sum = flat.reduce((s, v) => s + v, 0);
      upright = addBand(loop, band.length, band.height, 1, 0, undefined, -1, flat.map((v) => (v * band.length) / sum));
    }
    const { waistY, hipY } = body.marks;
    if (kind === "hose") holdY = trouserSeat(pattern, body);
    else {
      const around = band?.length ?? parts.reduce((s, p) => s + lengthOf(p.outline[0]) + lengthOf(p.outline[5]), 0);
      holdY = waistY;
      while (holdY > hipY && body.girth(holdY) < around) holdY -= 0.5;
    }
    held = loop;
  } else {
    const neck = [chain("hals-h-l"), chain("hals-h-r"), chain("hals-v-r", true), chain("hals-v-l", !pattern.split)];
    const { stand, collar, cuff, hemBand } = pattern;
    if (band) addBand(loopOf(neck), band.length, band.height, 0.12, 0.05); // dehnbar
    if (stand) {
      const top = addBand(loopOf(neck), stand.length, stand.height, 1, 0.03);
      if (collar) addCollar(top, loopOf(neck.slice(0, 3)).length, stand.length, collar.back, collar.tip);
    }
    if (hemBand) {
      const right = chain("saum-v-r");
      const loop = loopOf([right, chain("saum-v-l", pattern.split), chain("saum-h-l", true), chain("saum-h-r", true)]);
      addBand(loop, hemBand.length, hemBand.height, hemBand.stretch ? 0.4 : 1, 0, [0, -1, 0], pattern.split ? right.length - 1 : -1);
    }
    if (cuff && pattern.sleeve) {
      const end = pattern.sleeve[2][0][1];
      const [a, b] = [body.arm(end), body.arm(end + 1)];
      for (const s of ["r", "l"] as const) {
        const from = loopOf([chain(`aermelsaum-v-${s}`), chain(`aermelsaum-h-${s}`)]);
        const dir: P3 = [(b[0] - a[0]) * (s === "r" ? 1 : -1), b[1] - a[1], b[2] - a[2]];
        const to = addBand(from, cuff.length, cuff.height, cuff.stretch ? 0.4 : 1, 0, dir);
        cuffs.push({ from, to, dir, height: cuff.height });
      }
    }
  }
  for (const [key, ids] of seamIds) if (!key.startsWith("falte")) for (let i = 1; i < ids.length; i++) seams.push(newId[ids[i - 1]], newId[ids[i]]);

  // Falten: Knicke ohne Biegewiderstand, Faltlinien zusammenhalten, Unterlage unter die Oberseite legen
  const press: number[] = []; // je vier Werte: Punkt, Punkt, Abstand, Kraft
  const layers: number[] = []; // je drei Werte: Punkt, Punkt darüber, Mindestabstand
  const creases: number[] = []; // je drei Punkte: links, Kante, rechts
  const tucked: number[] = [];
  for (const { plan, ids: flat } of folding) {
    const ids = flat.map((c) => c.map((i) => (i < 0 ? -1 : newId[i])));
    const rows = (cols: number[], each: (p: number[], row: number) => void) =>
      ids[cols[0]].forEach((_, r) => {
        const p = cols.map((c) => ids[c][r]);
        if (p.every((i) => i >= 0)) each(p, r);
      });
    for (const c of plan.sharp)
      for (let r = 1; r < ids[c].length; r++) folds.add([ids[c][r - 1], ids[c][r]].sort((a, b) => a - b).join());
    for (const { a, b, sewn, ease } of plan.shut)
      rows([a, b], ([p, q], r) => {
        if (r > sewn) press.push(p * 3, q * 3, ease[r], 0.25);
        else if (r && ids[a][r - 1] >= 0) seams.push(ids[a][r - 1], p);
      });
    for (const { under, over, gap } of plan.tuck)
      rows([under, over], ([p, q], r) => {
        const open = plan.shut[0].ease[r];
        press.push(p * 3, q * 3, gap + open, 0.25);
        layers.push(p * 3, q * 3, gap);
        tucked.push(p);
      });
    for (const c of plan.crease)
      rows(c, ([l, m, r]) => {
        creases.push(l * 3, m * 3, r * 3);
        press.push(l * 3, r * 3, 2.35, 0.3); // flach wären es 3,2 cm
      });
  }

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
    if (folds.has(l.a < l.b ? `${l.a},${l.b}` : `${l.b},${l.a}`)) return; // Kragenkante bleibt geknickt
    if (l.opp.length === 2 && l.opp[0] !== l.opp[1]) bends.push(l.opp[0] * 3, l.opp[1] * 3, flatDist(l));
  });
  // Die Gesichtskante der Kapuze ist gesäumt und hat eine Kordel, deshalb wellt sie sich kaum
  const cord: number[] = [];
  for (const s of pattern.hood ? ["r", "l"] : []) {
    const ids = seamIds.get(`kapuze-rand-${s}`)!;
    for (const gap of [2, 4])
      for (let i = gap; i < ids.length; i++) {
        const [a, b] = [ids[i - gap], ids[i]];
        cord.push(newId[a] * 3, newId[b] * 3, Math.hypot(flatPos[a][0] - flatPos[b][0], flatPos[a][1] - flatPos[b][1]));
      }
  }
  // Der Kragen liegt über dem Hemd und braucht deshalb mehr Abstand zur Haut
  const extra = new Float32Array(N);
  for (const i of lifted) extra[i] = 0.7;
  // Was in der Falte steckt, darf näher an die Haut als die Oberseite
  for (const i of tucked) extra[i] = -0.35;
  // Der Bund von Hose und Rock wird in dieser Höhe gehalten. Wer daran zieht, verschiebt sie.
  const hold = new Float32Array(held.length).fill(holdY);
  /** Angefasster Stoff: Punkte mit Ausgangslage und Anteil (am Anfasspunkt 1, nach außen weniger) */
  let hand: { points: { p: number; at: P3; share: number }[]; by: P3; band: { from: Float32Array; share: Float32Array } | null } | null = null;
  const push = new Float32Array(N);
  const n3 = new Float32Array(3);
  let done = 0;
  const GROW = 90; // So viele Schritte „wächst“ der Körper in das Kleidungsstück hinein

  /** Hält zwei Punkte auf Abstand. Bis zur freien Dehnung gibt der Stoff leicht nach, danach nicht mehr. */
  function solve(a: number, b: number, len: number, k: number, push: number, give: number) {
    const dx = x[b] - x[a];
    const dy = x[b + 1] - x[a + 1];
    const dz = x[b + 2] - x[a + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    let c: number;
    if (d < len) c = ((d - len) / d) * 0.5 * push;
    else {
      const limit = len * (1 + give);
      const soft = give > 0.05 ? 0.8 * (Math.min(d, limit) - len) : 0;
      c = ((Math.max(0, d - limit) + soft) / d) * 0.5 * k;
    }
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
      const d = sdf.sample(x[p], x[p + 1], x[p + 2], n3);
      if (d >= thick + extra[i]) continue;
      const m = Math.min(1.2, thick + extra[i] - d);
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

  /** Schiebt die Unterlage der Falten unter die Oberseite und drückt Bügelfalten nach außen. */
  function shapeFolds() {
    const outward = (p: number) => sdf.sample(x[p], x[p + 1], x[p + 2], n3);
    for (let i = 0; i < layers.length; i += 3) {
      const [p, q] = [layers[i], layers[i + 1]];
      outward(q);
      const m = (layers[i + 2] - ((x[q] - x[p]) * n3[0] + (x[q + 1] - x[p + 1]) * n3[1] + (x[q + 2] - x[p + 2]) * n3[2])) / 2;
      if (m > 0)
        for (let k = 0; k < 3; k++) {
          x[p + k] -= n3[k] * m;
          x[q + k] += n3[k] * m;
        }
    }
    for (let i = 0; i < creases.length; i += 3) {
      const [l, c, r] = [creases[i], creases[i + 1], creases[i + 2]];
      outward(c);
      let high = 0;
      for (let k = 0; k < 3; k++) high += (x[c + k] - (x[l + k] + x[r + k]) / 2) * n3[k];
      const m = Math.min(0.3, (1 - high) / 2);
      if (m > 0)
        for (let k = 0; k < 3; k++) {
          x[c + k] += n3[k] * m;
          x[l + k] -= (n3[k] * m) / 2;
          x[r + k] -= (n3[k] * m) / 2;
        }
    }
  }

  /** Zieht den angefassten Stoff mit begrenzter Kraft zur Hand, damit er nicht zerreißt oder durch den Körper rutscht. */
  function drag({ points, by, band: moved }: NonNullable<typeof hand>) {
    for (const { p, at, share } of points) {
      const d = [0, 1, 2].map((k) => at[k] + by[k] - x[p + k]);
      const far = Math.hypot(d[0], d[1], d[2]);
      const m = far > 0 ? (Math.min(0.2, far * 0.3) * share) / far : 0;
      for (let k = 0; k < 3; k++) x[p + k] += d[k] * m;
    }
    if (!moved) return;
    held.forEach((q, i) => {
      const goal = Math.min(highest, Math.max(lowest, moved.from[i] + by[1] * moved.share[i]));
      hold[i] += Math.min(0.1, Math.max(-0.1, goal - hold[i]));
      const over = x[q * 3 + 1] - hold[i];
      if (over > 0) x[q * 3 + 1] -= Math.min(0.15, over * 0.3); // auch nach unten mitnehmen
    });
  }
  // Höher geht es nur, bis der Schritt anstößt, tiefer nur bis zur Hüfte
  const highest = kind === "hose" ? holdY + 5 : holdY + 15;
  const lowest = Math.min(holdY, body.marks.hipY) - 3;

  function grab(point: number) {
    const c = point * 3;
    const reach = (q: number, r: number) => {
      const t = Math.hypot(x[q] - x[c], x[q + 1] - x[c + 1], x[q + 2] - x[c + 2]) / r;
      return t < 1 ? (1 - t * t) ** 2 : 0;
    };
    const points: NonNullable<typeof hand>["points"] = [];
    for (let p = 0; p < x.length; p += 3) {
      const share = reach(p, 9);
      if (share > 0) points.push({ p, at: [x[p], x[p + 1], x[p + 2]], share });
    }
    const atBand = [...held, ...upright].some((i) => reach(i * 3, 14) > 0);
    hand = { points, by: [0, 0, 0], band: atBand ? { from: hold.slice(), share: Float32Array.from(held, (i) => 0.7 + 0.3 * reach(i * 3, 40)) } : null };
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
        if (it % 2) for (let i = 0; i < E; i++) solve(ea[i], eb[i], rest[i], stiff[i], squeeze * stiff[i], stretch);
        else for (let i = E - 1; i >= 0; i--) solve(ea[i], eb[i], rest[i], stiff[i], squeeze * stiff[i], stretch);
        if (it % 3 === 0) for (let i = 0; i < bends.length; i += 3) solve(bends[i], bends[i + 1], bends[i + 2], bend, bend, 0);
        for (let i = 0; i < cord.length; i += 3) solve(cord[i], cord[i + 1], cord[i + 2], 0.3, 0.3, 0);
        for (let i = 0; i < press.length; i += 4) solve(press[i], press[i + 1], press[i + 2], press[i + 3], press[i + 3], 0);
        if (hand) drag(hand);
        for (let i = 0; i < held.length; i++) x[held[i] * 3 + 1] = Math.max(x[held[i] * 3 + 1], hold[i]);
        for (let i = 0; i < upright.length; i++) x[upright[i] * 3 + 1] = Math.max(x[upright[i] * 3 + 1], hold[i] + band!.height * 0.9);
        for (const { from, to, dir, height } of cuffs)
          for (let i = 0; i < from.length; i++) {
            const [p, q] = [from[i] * 3, to[i] * 3];
            const gap = height * 0.85 - (x[q] - x[p]) * dir[0] - (x[q + 1] - x[p + 1]) * dir[1] - (x[q + 2] - x[p + 2]) * dir[2];
            if (gap <= 0) continue;
            for (let k = 0; k < 3; k++) {
              x[p + k] -= (dir[k] * gap) / 2;
              x[q + k] += (dir[k] * gap) / 2;
            }
          }
        if (it % 3 === 0) {
          shapeFolds();
          collide(thick);
        }
      }
    }
    return grown() ? moved / N : Infinity;
  }
  const grown = () => done > GROW;

  return {
    positions: x,
    index: new Uint32Array(index),
    render: { source: new Uint32Array(source), uv: new Float32Array(uv), index: new Uint32Array(corner) },
    seams: new Uint32Array(seams),
    pockets: { at: new Uint32Array(pocketAt.map((i) => newId[i])), weight: new Float32Array(pocketWeight) },
    buttons:
      pattern.split
        ? [
            ...chain("vordere-mitte").filter((_, i, l) => i > 0 && i < l.length - 2 && (i - 1) % Math.max(1, Math.round(9 / STEP)) === 0),
            ...bandButtons,
          ]
        : [],
    step,
    grab,
    pull(dx, dy, dz) {
      if (hand) hand.by = [dx, dy, dz];
    },
    release() {
      hand = null;
    },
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
      for (let i = 0; i < N; i++) out[i] = Math.max(0, sdf.sample(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], n3) - THICK);
      return out;
    },
  };
}
