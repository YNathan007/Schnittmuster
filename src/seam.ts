import paper from "paper";
import ClipperLib, { type Path as ClipperPath } from "clipper-lib";
import { getEdgeAllowance } from "./edges";

/** Clipper rechnet mit ganzen Zahlen: wir rechnen intern in 1/100 mm. */
const SCALE = 100;

/** Gespeicherte Nahtzugabe einer Form in mm (0 = keine). */
export function getAllowance(path: paper.Path): number {
  const v = path.data?.nahtzugabe;
  return typeof v === "number" && v > 0 ? v : 0;
}

export function setAllowance(path: paper.Path, mm: number) {
  path.data = { ...path.data, nahtzugabe: Math.max(0, mm) };
}

/** Tatsächliche Nahtzugabe einer Kante in mm: eigener Wert, sonst der Wert der Form. */
export function edgeAllowance(path: paper.Path, edge: number): number {
  return getEdgeAllowance(path, edge) ?? getAllowance(path);
}

/**
 * Berechnet die Schnittkante (Außenlinie mit Nahtzugabe) einer geschlossenen Form.
 * Die Kurven werden dafür in viele kurze Stücke zerlegt und dann um die
 * Nahtzugabe nach außen versetzt. Ecken bleiben spitz (wie beim Schneidern üblich),
 * sehr spitze Ecken werden abgeschnitten.
 * mm gilt für alle Kanten, die keine eigene Nahtzugabe haben.
 */
export function seamOutline(path: paper.Path, mm: number): paper.PathItem | null {
  if (!path.closed || path.segments.length < 3) return null;
  if (Math.abs(path.area) < 1) return null;
  const widths = path.curves.map((_, i) => getEdgeAllowance(path, i) ?? mm);
  if (widths.every((w) => w <= 0)) return null;
  if (widths.some((w) => w !== widths[0])) return toItem(mixedOffset(path, widths));
  mm = widths[0];

  // Gerade Stücke bleiben wie sie sind, Kurven werden alle 0,5 mm abgetastet.
  const points: paper.Point[] = [];
  for (const curve of path.curves) {
    points.push(curve.point1);
    if (curve.isStraight()) continue;
    const n = Math.max(8, Math.ceil(curve.length / 0.5));
    for (let i = 1; i < n; i++) points.push(curve.getPointAt((curve.length * i) / n));
  }
  const poly = points.map((pt) => ({ X: Math.round(pt.x * SCALE), Y: Math.round(pt.y * SCALE) }));

  const offset = new ClipperLib.ClipperOffset(3, 0.1 * SCALE);
  offset.AddPath(poly, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const result: ClipperPath[] = [];
  offset.Execute(result, mm * SCALE);
  return toItem(result);
}

function toItem(rings: ClipperPath[]): paper.PathItem | null {
  if (!rings.length) return null;
  const children = rings.map(
    (ring) =>
      new paper.Path({
        segments: ring.map((p) => [p.X / SCALE, p.Y / SCALE]),
        closed: true,
        insert: false,
      }),
  );
  return children.length === 1 ? children[0] : new paper.CompoundPath({ children, insert: false });
}

/**
 * Schnittkante mit unterschiedlichen Breiten pro Kante: Jedes kurze Stück bekommt
 * einen Streifen in seiner Breite, an den Ecken werden die Außenlinien bis zu ihrem
 * Schnittpunkt verlängert. Clipper verschmilzt alles mit der Form.
 */
function mixedOffset(path: paper.Path, widths: number[]): ClipperPath[] {
  const outer = path.area > 0 ? 1 : -1;
  const pieces: { a: paper.Point; b: paper.Point; dir: paper.Point; normal: paper.Point; width: number }[] = [];
  path.curves.forEach((curve, i) => {
    const flat = new paper.Path({ segments: [curve.segment1, curve.segment2], insert: false });
    if (!curve.isStraight()) flat.flatten(0.05);
    for (let k = 1; k < flat.segments.length; k++) {
      const a = flat.segments[k - 1].point;
      const b = flat.segments[k].point;
      if (a.getDistance(b) < 0.01) continue;
      const dir = b.subtract(a).normalize();
      pieces.push({ a, b, dir, normal: new paper.Point(dir.y, -dir.x).multiply(outer), width: widths[i] });
    }
  });

  const clipper = new ClipperLib.Clipper();
  const add = (points: paper.Point[]) => {
    const ring = points.map((p) => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) }));
    const area = ClipperLib.Clipper.Area(ring);
    if (area === 0) return;
    if (area < 0) ring.reverse(); // gleiche Umlaufrichtung, sonst heben sich Flächen auf
    clipper.AddPath(ring, ClipperLib.PolyType.ptSubject, true);
  };

  add(pieces.map((p) => p.a));
  pieces.forEach((p, i) => {
    const q = pieces[(i + 1) % pieces.length];
    const endP = p.b.add(p.normal.multiply(p.width));
    const startQ = q.a.add(q.normal.multiply(q.width));
    add([p.a, p.b, endP, p.a.add(p.normal.multiply(p.width))]);

    const cross = p.dir.cross(q.dir);
    const gap = startQ.subtract(endP);
    // Schnittpunkt der beiden Außenlinien: endP + dir·ahead = startQ − dir·back
    const ahead = cross ? gap.cross(q.dir) / cross : -1;
    const back = cross ? p.dir.cross(gap) / cross : -1;
    if (cross * outer > 0) {
      // Ecke zeigt nach außen
      const max = Math.max(p.width, q.width);
      if (ahead < 0 || back < 0) {
        add([p.b, endP, startQ]);
      } else if (endP.add(p.dir.multiply(ahead)).getDistance(p.b) <= 3 * max) {
        add([p.b, endP, endP.add(p.dir.multiply(ahead)), startQ]);
      } else {
        add([p.b, endP, endP.add(p.dir.multiply(max)), startQ.subtract(q.dir.multiply(max)), startQ]);
      }
    } else if (cross) {
      // Ecke zeigt nach innen: die breitere Zugabe läuft bis zur schmaleren Außenlinie weiter
      const limit = 3 * Math.max(p.width, q.width);
      if (ahead > 0 && ahead <= limit) add([p.b, endP, endP.add(p.dir.multiply(ahead))]);
      if (back > 0 && back <= limit) add([p.b, startQ, startQ.subtract(q.dir.multiply(back))]);
    }
  });

  const result: ClipperPath[] = [];
  const fill = ClipperLib.PolyFillType.pftNonZero;
  clipper.Execute(ClipperLib.ClipType.ctUnion, result, fill, fill);
  // Winzige Löcher durch Rundung weglassen (kleiner als 1 mm²)
  return result.filter((ring) => Math.abs(ClipperLib.Clipper.Area(ring)) > SCALE * SCALE);
}
