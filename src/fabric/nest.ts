import ClipperLib, { type IntPoint, type Path } from "clipper-lib";

/**
 * Legt Schnittteile platzsparend auf eine Stoffbahn.
 * Reine Rechnung ohne Oberfläche, läuft in worker.ts im Hintergrund.
 *
 * x = quer zum Stoff (Stoffbreite), y = entlang der Webkante (Fadenlauf).
 * Alle Maße in mm.
 *
 * Verfahren: Für je zwei Teile wird die „verbotene Zone“ (No-Fit-Polygon) berechnet,
 * also alle Verschiebungen, bei denen sie sich überdecken würden. Jedes Teil kommt an
 * die Ecke des erlaubten Bereichs, an der die Bahn am kürzesten bleibt. Danach werden
 * viele Reihenfolgen ausprobiert und die kürzeste behalten.
 */

export type Pt = [number, number];
/** Wie das Teil zum Fadenlauf liegen muss. */
export type Grain = "senkrecht" | "waagerecht" | "egal";

export interface NestPart {
  /** Schnittkante (inkl. Nahtzugabe) */
  outline: Pt[];
  count: number;
  /** Jedes zweite Stück gespiegelt zuschneiden */
  mirrored: boolean;
  grain: Grain;
}

export interface NestOptions {
  /** Stoffbreite */
  width: number;
  /** Unbenutzter Rand an beiden Webkanten */
  edge: number;
  /** Mindestabstand zwischen den Teilen */
  gap: number;
  /** Stoff mit Richtung (Motiv, Samt): Teile nicht auf den Kopf stellen */
  directional: boolean;
}

export interface Placement {
  /** Index in der Teile-Liste */
  part: number;
  mirrored: boolean;
  /** Liegt gegen den gewünschten Fadenlauf, weil es sonst nicht auf den Stoff passt */
  offGrain: boolean;
  outline: Pt[];
}

export interface NestResult {
  placements: Placement[];
  /** Benötigte Länge der Stoffbahn */
  length: number;
  /** Teile, die in keiner Richtung auf die Stoffbreite passen */
  tooWide: number[];
}

const SCALE = 100;
const TOLERANCE = 1; // Vereinfachung der Kontur in mm (wird vorher außen aufgeschlagen)

interface Variant {
  id: number;
  outline: Pt[];
  /** Kontur plus halber Abstand, vereinfacht, in Clipper-Einheiten */
  hull: Path;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Item {
  part: number;
  mirrored: boolean;
  offGrain: boolean;
  variants: Variant[];
  size: number;
}

/** Ein Schritt beim Auslegen: welches Teil, und in welcher Drehung (null = die hier beste). */
interface Step {
  item: Item;
  turn: number | null;
}

interface Spot {
  item: Item;
  variant: Variant;
  x: number;
  y: number;
}

interface Layout {
  spots: Spot[];
  length: number;
  score: number;
}

function transform(outline: Pt[], mirrored: boolean, turns: number): Pt[] {
  return outline.map(([x, y]) => {
    let p: Pt = [mirrored ? -x : x, y];
    for (let i = 0; i < turns; i++) p = [-p[1], p[0]];
    return p;
  });
}

/** Lässt Punkte weg, die höchstens `tol` neben der vereinfachten Linie liegen (Douglas-Peucker). */
function simplify(ring: Path, tol: number): Path {
  const reduce = (pts: Path): Path => {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const dx = b.X - a.X;
    const dy = b.Y - a.Y;
    const len2 = dx * dx + dy * dy;
    let far = 0;
    let index = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const px = pts[i].X - a.X;
      const py = pts[i].Y - a.Y;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) {
        far = d;
        index = i;
      }
    }
    if (far <= tol) return [a, b];
    return [...reduce(pts.slice(0, index + 1)).slice(0, -1), ...reduce(pts.slice(index))];
  };
  // Ring an zwei weit entfernten Punkten teilen
  let split = 0;
  let best = -1;
  ring.forEach((p, i) => {
    const d = Math.hypot(p.X - ring[0].X, p.Y - ring[0].Y);
    if (d > best) {
      best = d;
      split = i;
    }
  });
  const one = reduce(ring.slice(0, split + 1));
  const two = reduce([...ring.slice(split), ring[0]]);
  return [...one.slice(0, -1), ...two.slice(0, -1)];
}

const largest = (paths: Path[]): Path =>
  paths.reduce((a, b) => (Math.abs(ClipperLib.Clipper.Area(b)) > Math.abs(ClipperLib.Clipper.Area(a)) ? b : a));

function makeHull(outline: Pt[], gap: number): Path {
  const ring = outline.map(([x, y]): IntPoint => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
  const offset = new ClipperLib.ClipperOffset(2, 0.2 * SCALE);
  offset.AddPath(ring, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const out: Path[] = [];
  offset.Execute(out, (gap / 2 + TOLERANCE) * SCALE);
  const hull = simplify(largest(out), TOLERANCE * SCALE);
  return ClipperLib.Clipper.Orientation(hull) ? hull : hull.reverse();
}

/** Kleiner Zufallsgenerator mit festem Startwert, damit gleiche Eingaben gleich starten. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param budgetMs Rechenzeit für die Suche nach einer besseren Anordnung
 * @param onBetter wird bei jeder besseren Anordnung aufgerufen
 */
export function nest(
  parts: NestPart[],
  options: NestOptions,
  budgetMs = 4000,
  onBetter?: (result: NestResult) => void,
): NestResult {
  const usable = options.width - 2 * options.edge;
  const start = Date.now();
  let nextId = 0;
  const tooWide: number[] = [];
  const items: Item[] = [];

  parts.forEach((part, index) => {
    if (part.count < 1) return;
    const upright = options.directional ? [0] : [0, 2];
    const sideways = options.directional ? [1] : [1, 3];
    const wanted = { senkrecht: upright, waagerecht: sideways, egal: [...upright, ...sideways] }[part.grain];
    const build = (mirrored: boolean, turns: number[]): Variant[] =>
      turns
        .map((t) => {
          const outline = transform(part.outline, mirrored, t);
          const xs = outline.map((p) => p[0]);
          const ys = outline.map((p) => p[1]);
          const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b));
          const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b));
          return { outline, left: min(xs), right: max(xs), top: min(ys), bottom: max(ys) };
        })
        .filter((v) => v.right - v.left <= usable + 0.01)
        .map((v) => ({ ...v, id: nextId++, hull: makeHull(v.outline, options.gap) }));

    let turns = wanted;
    let offGrain = false;
    let normal = build(false, turns);
    if (!normal.length) {
      turns = part.grain === "waagerecht" ? upright : sideways;
      offGrain = true;
      normal = build(false, turns);
    }
    if (!normal.length) {
      tooWide.push(index);
      return;
    }
    const flipped = part.mirrored && part.count > 1 ? build(true, turns) : normal;
    const size = (normal[0].right - normal[0].left) * (normal[0].bottom - normal[0].top);
    for (let i = 0; i < part.count; i++) {
      const mirrored = part.mirrored && i % 2 === 1;
      items.push({ part: index, mirrored, offGrain, variants: mirrored ? flipped : normal, size });
    }
  });

  const zones = new Map<string, Path>();
  /** Verschiebungen von b (relativ zu a), bei denen sich beide überdecken. */
  const zone = (a: Variant, b: Variant): Path => {
    const key = `${a.id}/${b.id}`;
    let z = zones.get(key);
    if (!z) {
      const negative = b.hull.map((p) => ({ X: -p.X, Y: -p.Y }));
      z = largest(ClipperLib.Clipper.MinkowskiSum(negative, a.hull, true));
      if (!ClipperLib.Clipper.Orientation(z)) z = z.slice().reverse();
      zones.set(key, z);
    }
    return z;
  };

  /** Bester freier Platz für ein Teil, wenn die anderen schon liegen. */
  const findSpot = ({ item, turn }: Step, placed: Spot[], length: number): Spot => {
    let best: Spot | null = null;
    let bestKey = [Infinity, Infinity, Infinity];
    for (const v of turn === null ? item.variants : [item.variants[turn]]) {
      const x0 = Math.round((options.edge - v.left) * SCALE);
      // mindestens 0,02 mm Spielraum, damit der erlaubte Bereich eine Fläche bleibt
      const x1 = Math.max(x0 + 2, Math.round((options.width - options.edge - v.right) * SCALE));
      const y0 = Math.round(-v.top * SCALE);
      const y1 = Math.round((length + options.gap + 2 * TOLERANCE + 10 - v.top) * SCALE);
      const clipper = new ClipperLib.Clipper();
      clipper.AddPath(
        [
          { X: x0, Y: y0 },
          { X: x1, Y: y0 },
          { X: x1, Y: y1 },
          { X: x0, Y: y1 },
        ],
        ClipperLib.PolyType.ptSubject,
        true,
      );
      for (const other of placed) {
        const dx = Math.round(other.x * SCALE);
        const dy = Math.round(other.y * SCALE);
        clipper.AddPath(
          zone(other.variant, v).map((p) => ({ X: p.X + dx, Y: p.Y + dy })),
          ClipperLib.PolyType.ptClip,
          true,
        );
      }
      const free: Path[] = [];
      const fill = ClipperLib.PolyFillType.pftNonZero;
      clipper.Execute(ClipperLib.ClipType.ctDifference, free, fill, fill);
      for (const ring of free) {
        for (const p of ring) {
          const x = p.X / SCALE;
          const y = p.Y / SCALE;
          const key = [Math.max(length, y + v.bottom), y + v.bottom, x + v.left];
          const d = key[0] - bestKey[0] || key[1] - bestKey[1] || key[2] - bestKey[2];
          if (d < 0) {
            best = { item, variant: v, x, y };
            bestKey = key;
          }
        }
      }
    }
    // Unterhalb aller Teile ist immer Platz (y1 liegt tiefer als alles andere)
    return best!;
  };

  const arrange = (order: Step[]): Layout => {
    const spots: Spot[] = [];
    let length = 0;
    let sum = 0;
    for (const step of order) {
      const spot = findSpot(step, spots, length);
      spots.push(spot);
      const bottom = spot.y + spot.variant.bottom;
      length = Math.max(length, bottom);
      sum += bottom;
    }
    return { spots, length, score: length + (0.01 * sum) / Math.max(1, order.length) };
  };

  const toResult = (l: Layout): NestResult => ({
    length: l.length,
    tooWide,
    placements: l.spots.map(({ item, variant, x, y }) => ({
      part: item.part,
      mirrored: item.mirrored,
      offGrain: item.offGrain,
      outline: variant.outline.map(([px, py]): Pt => [px + x, py + y]),
    })),
  });

  if (!items.length) return { placements: [], length: 0, tooWide };

  // Große Teile zuerst ist ein guter Anfang, danach wird zufällig umsortiert und gedreht.
  // Zweiter Startpunkt: alle Teile in gleicher Richtung.
  const sorted = [...items].sort((a, b) => b.size - a.size);
  const starts = [null, 0].map((turn) => {
    const order = sorted.map((item): Step => ({ item, turn }));
    return { order, layout: arrange(order) };
  });
  const first = starts[1].layout.score < starts[0].layout.score ? starts[1] : starts[0];
  let order = first.order;
  let current = first.layout;
  let best = current;
  let bestOrder = order;
  onBetter?.(toResult(best));
  const rnd = random(1);
  const rounds = items.length === 1 ? 0 : 1500;
  let stuck = 0;
  for (let i = 0; i < rounds && Date.now() - start < budgetMs; i++) {
    const restart = stuck > 60; // festgefahren: neu mischen, abwechselnd ab der besten Anordnung
    const next = restart && rnd() < 0.5 ? [...bestOrder] : [...order];
    const swaps = restart ? Math.ceil(rnd() * next.length) : 1;
    for (let s = 0; s < swaps; s++) {
      const a = Math.floor(rnd() * next.length);
      const [moved] = next.splice(a, 1);
      const choices = moved.item.variants.length;
      const turn = rnd() < 0.5 ? moved.turn : rnd() < 0.3 ? null : Math.floor(rnd() * choices);
      const target = rnd() < 0.3 ? a : Math.floor(rnd() * (next.length + 1));
      next.splice(target, 0, { item: moved.item, turn });
    }
    const trial = arrange(next);
    if (trial.score <= current.score || restart) {
      stuck = trial.score < current.score || restart ? 0 : stuck + 1;
      order = next;
      current = trial;
    } else stuck++;
    if (trial.score < best.score - 0.01) {
      best = trial;
      bestOrder = next;
      onBetter?.(toResult(best));
    }
  }
  return toResult(best);
}
