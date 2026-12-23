import paper from "paper";

/**
 * Angaben, die an einer einzelnen Kante einer Form hängen.
 * Kante i läuft von Punkt i zum nächsten Punkt (path.curves[i]).
 * Alles liegt in path.data und wird dadurch von path.clone() mitkopiert.
 */

/** Passzeichen: kleine Markierung, die beim Nähen auf ihr Gegenstück trifft. */
export interface Notch {
  kante: number;
  /** Lage auf der Kante, 0 = Anfang, 1 = Ende */
  position: number;
  doppelt?: boolean;
}

/** Abnäher: keilförmige Falte, die an der Kante beginnt und nach innen spitz zuläuft. */
export interface Dart {
  kante: number;
  /** Lage der Mitte auf der Kante, 0 = Anfang, 1 = Ende */
  position: number;
  /** Breite an der Kante in mm */
  breite: number;
  /** Tiefe bis zur Spitze in mm */
  tiefe: number;
}

export type Mark = Notch | Dart;

export const getNotches = (path: paper.Path): Notch[] => path.data?.passzeichen ?? [];
export const getDarts = (path: paper.Path): Dart[] => path.data?.abnaeher ?? [];
const overrides = (path: paper.Path): Record<number, number> => path.data?.nahtzugabeKanten ?? {};

export function addNotch(path: paper.Path, notch: Notch) {
  path.data = { ...path.data, passzeichen: [...getNotches(path), notch] };
}

export function addDart(path: paper.Path, dart: Dart) {
  path.data = { ...path.data, abnaeher: [...getDarts(path), dart] };
}

export function removeMark(path: paper.Path, mark: Mark) {
  path.data = {
    ...path.data,
    passzeichen: getNotches(path).filter((m) => m !== mark),
    abnaeher: getDarts(path).filter((m) => m !== mark),
  };
}

/** Eigene Nahtzugabe einer Kante in mm, oder null, wenn sie sich nach der Form richtet. */
export function getEdgeAllowance(path: paper.Path, edge: number): number | null {
  return overrides(path)[edge] ?? null;
}

export function setEdgeAllowance(path: paper.Path, edge: number, mm: number | null) {
  const next = { ...overrides(path) };
  if (mm === null) delete next[edge];
  else next[edge] = Math.max(0, mm);
  path.data = { ...path.data, nahtzugabeKanten: next };
}

/** Alle Kantenangaben auf neue Kantennummern (und Lagen) umrechnen. */
function remap(path: paper.Path, move: (m: Mark) => Mark, widths: Record<number, number>) {
  path.data = {
    ...path.data,
    nahtzugabeKanten: widths,
    passzeichen: getNotches(path).map(move),
    abnaeher: getDarts(path).map(move),
  };
}

/** Fügt einen Punkt in eine Kante ein. Gibt null zurück, wenn dort schon ein Punkt ist. */
export function insertPoint(path: paper.Path, location: paper.CurveLocation): paper.Segment | null {
  const edge = location.index;
  const at = location.curveOffset / location.curve.length;
  const before = path.segments.length;
  const segment = path.divideAt(location);
  if (!segment || path.segments.length === before) return null;
  const widths: Record<number, number> = {};
  for (const [key, mm] of Object.entries(overrides(path))) {
    const i = Number(key);
    if (i <= edge) widths[i] = mm;
    if (i >= edge) widths[i + 1] = mm;
  }
  remap(
    path,
    (m) => {
      if (m.kante < edge) return m;
      if (m.kante > edge) return { ...m, kante: m.kante + 1 };
      return m.position < at
        ? { ...m, position: m.position / at }
        : { ...m, kante: edge + 1, position: (m.position - at) / (1 - at) };
    },
    widths,
  );
  return segment;
}

/** Entfernt einen Punkt. Die beiden Kanten daneben werden zu einer. */
export function removePoint(segment: paper.Segment) {
  const path = segment.path;
  const removed = segment.index;
  if (!path.closed) {
    segment.remove();
    return;
  }
  const count = path.segments.length;
  const prev = (removed - 1 + count) % count;
  const lengthPrev = path.curves[prev].length;
  const total = lengthPrev + path.curves[removed].length || 1;
  const newIndex = (i: number) => (i < removed ? i : i - 1);
  const merged = newIndex(prev);

  const widths: Record<number, number> = {};
  for (const [key, mm] of Object.entries(overrides(path))) {
    if (Number(key) !== removed) widths[newIndex(Number(key))] = mm;
  }
  segment.remove();
  remap(
    path,
    (m) => {
      if (m.kante === prev) return { ...m, kante: merged, position: (m.position * lengthPrev) / total };
      if (m.kante === removed) {
        return { ...m, kante: merged, position: (lengthPrev + m.position * (total - lengthPrev)) / total };
      }
      return { ...m, kante: newIndex(m.kante) };
    },
    widths,
  );
}
