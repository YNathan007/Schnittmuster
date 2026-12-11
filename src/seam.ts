import paper from "paper";
import ClipperLib, { type Path as ClipperPath } from "clipper-lib";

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

/**
 * Berechnet die Schnittkante (Außenlinie mit Nahtzugabe) einer geschlossenen Form.
 * Die Kurven werden dafür in viele kurze Stücke zerlegt und dann um die
 * Nahtzugabe nach außen versetzt. Ecken bleiben spitz (wie beim Schneidern üblich),
 * sehr spitze Ecken werden abgeschnitten.
 */
export function seamOutline(path: paper.Path, mm: number): paper.PathItem | null {
  if (!path.closed || mm <= 0 || path.segments.length < 3) return null;
  if (Math.abs(path.area) < 1) return null;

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
  if (!result.length) return null;

  const children = result.map(
    (ring) =>
      new paper.Path({
        segments: ring.map((p) => [p.X / SCALE, p.Y / SCALE]),
        closed: true,
        insert: false,
      }),
  );
  return children.length === 1 ? children[0] : new paper.CompoundPath({ children, insert: false });
}
