/**
 * Bundfalten: Legefalten an der Taillenkante eines Hosenteils. Alle Werte in cm.
 *
 * Die Mehrweite wird zwischen Falte und Seitennaht eingefügt. Oben ist sie so breit wie die Falten,
 * nach unten läuft sie bis „end“ aus. Innen- und Mittelnaht bleiben dadurch unverändert.
 * x wächst von der Seitennaht zur vorderen Mitte, y = 0 ist die Taille.
 */

export type PleatDirection = "seite" | "mitte" | "keller";

export interface Pleats {
  /** Lage jeder fertig gelegten Falte, von der vorderen Mitte zur Seitennaht */
  at: number[];
  /** So tief liegt der Stoff übereinander. Der Stoffverbrauch je Falte ist doppelt so groß. */
  depth: number;
  direction: PleatDirection;
  /** So weit ist die Falte von oben zugenäht */
  sewn: number;
  /** In dieser Höhe ist die Mehrweite ausgelaufen */
  end: number;
}

/** Mehrweite einer Falte in Höhe y */
export function pleatWidth(p: Pleats, y: number): number {
  const t = Math.min(1, Math.max(0, y / p.end));
  return 2 * p.depth * (1 - t * t * (3 - 2 * t));
}

/** So weit rückt die Seitennaht in Höhe y nach außen */
export const pleatShift = (p: Pleats, y: number) => p.at.length * pleatWidth(p, y);

/** Die beiden Linien im flachen Schnitt, die beim Legen der Falte i aufeinandertreffen */
export function pleatLines(p: Pleats, i: number, y: number): { left: number; right: number } {
  const w = pleatWidth(p, y);
  const right = p.at[i] - i * w;
  return { left: right - w, right };
}

/** Wo ein Punkt des flachen Schnitts liegt, wenn alle Falten gelegt sind */
export function foldedX(p: Pleats, x: number, y: number): number {
  const w = pleatWidth(p, y);
  let shift = 0;
  for (let i = 0; i < p.at.length; i++) {
    const { left, right } = pleatLines(p, i, y);
    if (x >= right) break;
    if (x > left) {
      const d = right - x;
      if (p.direction === "keller") return p.at[i] + (d < w / 4 ? d : d < (w * 3) / 4 ? w / 2 - d : d - w);
      const back = Math.min(d, w - d);
      return p.at[i] + (p.direction === "seite" ? back : -back);
    }
    shift += w;
  }
  return x + shift;
}

/** Platz, den eine gelegte Falte auf der Unterseite nach links und rechts braucht */
function reach(depth: number, direction: PleatDirection) {
  return { left: direction === "seite" ? 0 : direction === "mitte" ? depth : depth / 2, right: direction === "mitte" ? 0 : direction === "seite" ? depth : depth / 2 };
}

/**
 * Verteilt die Falten zwischen Seitennaht (from) und vorderer Mitte (to).
 * Die gelegten Falten dürfen sich nicht überdecken; passen nicht alle hin, werden es weniger.
 */
export function placePleats(count: number, first: number, spacing: number, depth: number, direction: PleatDirection, from: number, to: number): number[] {
  const need = reach(depth, direction);
  const lo = from + 1 + need.left;
  const hi = to - 1 - need.right;
  if (hi < lo) return [];
  const least = depth + 1;
  const n = Math.min(count, 1 + Math.floor((hi - lo) / least));
  const gap = n > 1 ? Math.min(Math.max(spacing, least), (hi - lo) / (n - 1)) : 0;
  const start = Math.max(Math.min(first, hi), lo + (n - 1) * gap);
  return Array.from({ length: n }, (_, i) => start - i * gap);
}
