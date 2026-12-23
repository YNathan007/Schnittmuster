import type { V } from "../generator/garments";
import { pleatLines, pleatWidth, type Pleats } from "../pleats";

/** Bundfalten und Bügelfalten für die Stoffsimulation: wo Punkte liegen müssen und was dort gefaltet wird. */

/** Eine Reihe von Stoffpunkten untereinander, genau auf einer Faltlinie */
export interface FoldPlan {
  columns: V[][];
  /** Spalten, die beim Falten aufeinandertreffen; bis zur Reihe sewn sind sie zugenäht. ease: Abstand je Reihe darunter */
  shut: { a: number; b: number; sewn: number; ease: number[] }[];
  /** Diese Spalte liegt unter jener, mindestens gap tiefer */
  tuck: { under: number; over: number; gap: number }[];
  /** Spalten mit scharfem Knick */
  sharp: number[];
  /** Bügelfalte: Spalten links, auf und rechts neben der Kante */
  crease: [number, number, number][];
}

export const emptyPlan = (): FoldPlan => ({ columns: [], shut: [], tuck: [], sharp: [], crease: [] });

/**
 * x-Lage aller Faltlinien einer Falte in Höhe y. Jede Umbruchkante hat Dreiergruppen von Stellen,
 * die gelegt übereinander liegen: Oberseite (over), darunter der umgeschlagene Stoff (under) und ganz unten low.
 * Breite Falten bekommen mehrere Gruppen, damit die Oberseite überall bedeckt. Die letzte liegt am inneren Bruch.
 */
function lines(p: Pleats, i: number, y: number) {
  const { left, right } = pleatLines(p, i, y);
  const w = pleatWidth(p, y);
  const deep = p.direction === "keller" ? p.depth / 2 : p.depth;
  const n = Math.max(1, Math.ceil(deep / 1.4));
  const group = (edge: number, inward: 1 | -1, reach: number) =>
    Array.from({ length: n }, (_, k) => {
      const s = (reach * (k + 1)) / n;
      return { under: edge + inward * s, over: edge - inward * s, low: k < n - 1 ? edge + inward * (2 * reach - s) : null };
    });
  const inner =
    p.direction === "seite" ? group(right, -1, w / 2) : p.direction === "mitte" ? group(left, 1, w / 2) : [...group(right, -1, w / 4), ...group(left, 1, w / 4)];
  return { left, right, inner };
}

/** Punkt auf einer von links nach rechts laufenden Kante an der Stelle x */
function onEdge(edge: V[], x: number): V {
  for (let i = 1; i < edge.length; i++) {
    const [a, b] = [edge[i - 1], edge[i]];
    if (x <= b[0]) return [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1)];
  }
  return edge[edge.length - 1];
}

/** Liegen alle Falten auf der Taillenkante? Nach dem Verändern im Editor kann das anders sein. */
export function pleatsFit(p: Pleats, waist: V[]): boolean {
  if (!p.at.length) return false;
  const y = waist[0][1];
  const xs = p.at.flatMap((_, i) => {
    const l = lines(p, i, y);
    return [l.left, l.right, ...l.inner.map((k) => k.over)];
  });
  const rising = waist.every((q, i) => !i || q[0] > waist[i - 1][0]);
  return rising && Math.min(...xs) > waist[0][0] + 0.3 && Math.max(...xs) < waist[waist.length - 1][0] - 0.3;
}

export interface WaistPiece {
  line: V[];
  /** Teil der Falte: verschwindet beim Legen */
  hidden: boolean;
}

/** Zerlegt die Taillenkante an den Faltlinien. */
export function splitWaist(p: Pleats, waist: V[]): WaistPiece[] {
  const cuts: { x: number; hidden: boolean }[] = []; // hidden gilt für das Stück links vom Schnitt
  p.at.forEach((_, i) => {
    const l = lines(p, i, 0);
    cuts.push({ x: l.left, hidden: false }, { x: l.right, hidden: true });
    for (const k of l.inner) {
      cuts.push({ x: k.under, hidden: true }, { x: k.over, hidden: false });
      if (k.low !== null) cuts.push({ x: k.low, hidden: true });
    }
  });
  cuts.sort((a, b) => a.x - b.x);
  const out: WaistPiece[] = [];
  let from = waist[0];
  for (const { x, hidden } of [...cuts, { x: waist[waist.length - 1][0], hidden: false }]) {
    const to = onEdge(waist, x);
    const between = waist.filter((q) => q[0] > from[0] + 1e-6 && q[0] < x - 1e-6);
    out.push({ line: [from, ...between, to], hidden });
    from = to;
  }
  return out;
}

/** Spalten für die Bundfalten. Gibt die Höhe zurück, in der sie enden. */
export function planPleats(plan: FoldPlan, p: Pleats, waist: V[], rowHeight: number): number {
  const ys: number[] = [0];
  const least = Math.min(0.7, p.depth * 0.6) * 2;
  while (pleatWidth(p, ys[ys.length - 1] + rowHeight) > least) ys.push(ys[ys.length - 1] + rowHeight);
  const last = ys[ys.length - 1];
  p.at.forEach((_, i) => {
    const column = (x: (y: number) => number) => {
      plan.columns.push(ys.map((y): V => (y ? [x(y), y] : onEdge(waist, x(0)))));
      return plan.columns.length - 1;
    };
    const a = column((y) => lines(p, i, y).left);
    const b = column((y) => lines(p, i, y).right);
    plan.sharp.push(a, b);
    lines(p, i, 0).inner.forEach((_, k) => {
      const under = column((y) => lines(p, i, y).inner[k].under);
      const over = column((y) => lines(p, i, y).inner[k].over);
      const inner = lines(p, i, 0).inner[k];
      plan.tuck.push({ under, over, gap: 0.35 });
      if (inner.low === null) plan.sharp.push(under);
      else plan.tuck.push({ under: column((y) => lines(p, i, y).inner[k].low!), over: under, gap: 0.12 });
    });
    plan.shut.push({
      a,
      b,
      sewn: Math.max(0, ys.filter((y) => y <= p.sewn + rowHeight * 0.3).length - 1),
      // eingebügelt: unter der Naht springt die Falte nach und nach auf
      ease: ys.map((y) => pleatWidth(p, y) * 0.55 * Math.min(1, Math.max(0, (y - p.sewn) / (last - p.sewn || 1)))),
    });
  });
  return last;
}

/** Bügelfalte: senkrechter Knick von from bis to */
export function planCrease(plan: FoldPlan, x: number, from: number, to: number, rowHeight: number) {
  const n = Math.floor((to - from) / rowHeight);
  if (n < 2) return;
  const first = plan.columns.length;
  for (const dx of [-1.6, 0, 1.6]) plan.columns.push(Array.from({ length: n + 1 }, (_, r): V => [x + dx, from + r * rowHeight]));
  plan.sharp.push(first + 1);
  plan.crease.push([first, first + 1, first + 2]);
}
