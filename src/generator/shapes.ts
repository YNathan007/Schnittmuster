import paper from "paper";
import type { Seg, V } from "./garments";

/** Kleine Helfer zum Konstruieren von Schnittteilen. Alle Werte in cm. */

export const mx = ([x, y]: V): V => [-x, y];

/**
 * Aus einer halben Kontur (beginnt und endet auf der Mittellinie x = 0)
 * wird durch Spiegeln das ganze Teil.
 */
export function mirrorFull(half: Seg[]): Seg[] {
  const first = half[0];
  const last = half[half.length - 1];
  const start: Seg = { p: first.p, ho: first.ho, hi: first.ho ? mx(first.ho) : undefined };
  const end: Seg = { p: last.p, hi: last.hi, ho: last.hi ? mx(last.hi) : undefined };
  const back = half
    .slice(1, -1)
    .reverse()
    .map((s) => ({ p: mx(s.p), hi: s.ho ? mx(s.ho) : undefined, ho: s.hi ? mx(s.hi) : undefined }));
  return [start, ...half.slice(1, -1), end, ...back];
}

/** Länge einer Kurve aus zwei Punkten mit Anfassern. */
export function curveLength(a: Seg, b: Seg): number {
  const path = new paper.Path({
    segments: [
      new paper.Segment(new paper.Point(a.p), null as any, a.ho ? new paper.Point(a.ho) : null as any),
      new paper.Segment(new paper.Point(b.p), b.hi ? new paper.Point(b.hi) : null as any, null as any),
    ],
    insert: false,
  });
  return path.length;
}

export const rect = (w: number, h: number): Seg[] => [{ p: [0, 0] }, { p: [w, 0] }, { p: [w, h] }, { p: [0, h] }];

/** Sucht das Maß x, bei dem die Kante genau „target“ lang wird, damit sie an ihre Gegenkante passt. */
export function fitLength(target: number, edge: (x: number) => [Seg, Seg]): number {
  let lo = 0;
  let hi = target;
  for (let i = 0; i < 40; i++) {
    const x = (lo + hi) / 2;
    if (curveLength(...edge(x)) < target) lo = x;
    else hi = x;
  }
  return (lo + hi) / 2;
}
