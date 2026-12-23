import paper from "paper";
import { getDarts, getNotches, type Dart, type Notch } from "./edges";
import { edgeAllowance } from "./seam";

/** Länge eines Passzeichens nach innen, wenn die Kante keine Nahtzugabe hat (mm). */
const INNER_NOTCH = 5;
/** Abstand der beiden Striche eines doppelten Passzeichens (mm). */
const DOUBLE_GAP = 6;

/** Richtung nach außen (Länge 1) an einer Stelle der Kante. */
function outward(path: paper.Path, edge: number, offset: number): paper.Point {
  const curve = path.curves[edge];
  const tangent = curve.getTangentAt(Math.min(Math.max(offset, 0), curve.length));
  return path.area > 0 ? new paper.Point(tangent.y, -tangent.x) : new paper.Point(-tangent.y, tangent.x);
}

const line = (a: paper.Point, b: paper.Point) => new paper.Path({ segments: [a, b], insert: false });

/** Strich quer durch die Nahtzugabe (ohne Nahtzugabe: ein kurzes Stück nach innen). */
function tick(path: paper.Path, edge: number, offset: number): paper.Path {
  const from = path.curves[edge].getPointAt(offset);
  const width = edgeAllowance(path, edge);
  return line(from, from.add(outward(path, edge, offset).multiply(width > 0 ? width : -INNER_NOTCH)));
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export interface DartShape {
  left: paper.Point;
  right: paper.Point;
  tip: paper.Point;
  /** Mitte zwischen den beiden Schenkeln an der Kante */
  base: paper.Point;
  /** Lage der Schenkel auf der Kante in mm */
  from: number;
  to: number;
}

/**
 * Lage eines Abnähers. Die Spitze liegt genau über der Mitte, dadurch sind
 * beide Schenkel gleich lang und passen beim Nähen aufeinander.
 */
export function dartShape(path: paper.Path, dart: Dart): DartShape | null {
  const curve = path.curves[dart.kante];
  if (!curve || curve.length <= 0) return null;
  const length = curve.length;
  const width = Math.min(dart.breite, length);
  const from = clamp(dart.position * length - width / 2, 0, length - width);
  const to = Math.min(from + width, length);
  const left = curve.getPointAt(from);
  const right = curve.getPointAt(to);
  const base = left.add(right).divide(2);
  const chord = right.subtract(left).normalize();
  const inward = path.area > 0 ? new paper.Point(-chord.y, chord.x) : new paper.Point(chord.y, -chord.x);
  return { left, right, base, from, to, tip: base.add(inward.multiply(dart.tiefe)) };
}

/** Striche eines Abnähers: genäht wird auf den Schenkeln, gefaltet an der Mittellinie. */
export function dartLines(path: paper.Path, dart: Dart): { legs: paper.Path; fold: paper.Path; ticks: paper.Path[] } | null {
  const s = dartShape(path, dart);
  if (!s) return null;
  return {
    legs: new paper.Path({ segments: [s.left, s.tip, s.right], insert: false }),
    fold: line(s.base, s.tip),
    ticks: edgeAllowance(path, dart.kante) > 0 ? [tick(path, dart.kante, s.from), tick(path, dart.kante, s.to)] : [],
  };
}

export function notchPoint(path: paper.Path, notch: Notch): paper.Point | null {
  const curve = path.curves[notch.kante];
  return curve ? curve.getPointAt(clamp(notch.position, 0, 1) * curve.length) : null;
}

export function notchLines(path: paper.Path, notch: Notch): paper.Path[] {
  const curve = path.curves[notch.kante];
  if (!curve) return [];
  const at = clamp(notch.position, 0, 1) * curve.length;
  const offsets = notch.doppelt ? [at - DOUBLE_GAP / 2, at + DOUBLE_GAP / 2] : [at];
  return offsets.map((o) => tick(path, notch.kante, clamp(o, 0, curve.length)));
}

/** Alle Striche einer Form (Abnäher und Passzeichen), z. B. für Export und Druck. */
export function markLines(path: paper.Path): { solid: paper.Path[]; dashed: paper.Path[] } {
  const solid: paper.Path[] = [];
  const dashed: paper.Path[] = [];
  if (!path.closed) return { solid, dashed };
  for (const notch of getNotches(path)) solid.push(...notchLines(path, notch));
  for (const dart of getDarts(path)) {
    const lines = dartLines(path, dart);
    if (!lines) continue;
    solid.push(lines.legs, ...lines.ticks);
    dashed.push(lines.fold);
  }
  return { solid, dashed };
}

/** So viel kürzer wird eine Kante, wenn ihre Abnäher zugenäht sind (mm). */
export function dartIntake(path: paper.Path, edge: number): number {
  return getDarts(path)
    .filter((d) => d.kante === edge)
    .reduce((sum, d) => {
      const s = dartShape(path, d);
      return s ? sum + s.to - s.from : sum;
    }, 0);
}
