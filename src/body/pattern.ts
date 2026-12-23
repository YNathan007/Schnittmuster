import type { GarmentId, Piece, Seg, V } from "../generator/garments";

import { pleatWidth, type Pleats } from "../pleats";

/**
 * Ein nähfertiger Schnitt: Jedes Teil ist ein Umriss, der an seinen Eckpunkten in Kanten zerlegt ist.
 * Koordinaten in cm, y nach unten, im Uhrzeigersinn.
 *
 * Oberteil im Ganzen (10 Kanten): Hals R, Schulter R, Armloch R, Seite R, Saum R, Saum L, Seite L, Armloch L, Schulter L, Hals L.
 *   x = 0 ist die Mitte, y = 0 der höchste Schulterpunkt.
 * Vorderteil geteilt (6 Kanten): Hals, Schulter, Armloch, Seite, Saum, vordere Mitte.
 * Ärmel (6 Kanten): Kugel vorne, Unternaht, Saum, Saum, Unternaht, Kugel hinten. x = 0 ist die Ärmelmitte.
 * Hosenteil (5 Kanten): Bund, Mittelnaht, Innennaht, Saum, Außennaht.
 * Rock (6 Kanten): Bund R, Seite R, Saum R, Saum L, Seite L, Bund L.
 */
export type Outline = V[][];

export interface Band {
  /** fertige Länge rundherum */
  length: number;
  height: number;
  /** aus dehnbarem Bündchenstoff */
  stretch?: boolean;
}

export interface Pattern {
  kind: "top" | "hose" | "rock";
  front: Outline;
  back: Outline;
  sleeve?: Outline;
  band?: Band;
  /** Vorderteil besteht aus zwei Hälften mit Knopfleiste */
  split?: boolean;
  /** Halbe Kapuze (6 Kanten): Hals vorne, Hals hinten, dreimal Mittelnaht, Gesichtskante */
  hood?: Outline;
  /** Kragensteg oder Stehkragen aus festem Stoff */
  stand?: Band;
  /** Umlegekragen auf dem Steg: Breite hinten und an der Spitze */
  collar?: { back: number; tip: number };
  /** Bündchen oder Manschette am Ärmelsaum */
  cuff?: Band;
  /** Bündchen oder fester Bund am unteren Saum */
  hemBand?: Band;
  /** Bundfalten in der Taillenkante der Vorderhose */
  pleats?: Pleats;
  /** Bügelfalten der Hose: Lage x auf dem Teil */
  crease?: { front?: number; back?: number };
  /** Umrisse aufgenähter Taschen in den Koordinaten des Teils. left = nur auf der linken Seite des Trägers */
  pockets?: { on: "front" | "back"; line: V[]; left?: boolean }[];
}

export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lengthOf = (line: V[]) => line.slice(1).reduce((s, p, i) => s + dist(p, line[i]), 0);
export const ringOf = (o: Outline): V[] => o.flatMap((e) => e.slice(0, -1));

/** Fertige Weite der Taillenkante einer Hose, wenn die Bundfalten gelegt sind */
export const trouserWaist = (p: Pattern) =>
  2 * (lengthOf(p.front[0]) + lengthOf(p.back[0]) - (p.pleats ? p.pleats.at.length * pleatWidth(p.pleats, 0) : 0));

/** Waagerechte Ausdehnung eines Umrisses in Höhe y: [links, rechts]. */
export function span(ring: V[], y: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    if (Math.min(y1, y2) > y || Math.max(y1, y2) < y) continue;
    const x = y1 === y2 ? x1 : x1 + ((x2 - x1) * (y - y1)) / (y2 - y1);
    lo = Math.min(lo, x, y1 === y2 ? x2 : x);
    hi = Math.max(hi, x, y1 === y2 ? x2 : x);
  }
  return lo > hi ? [0, 0] : [lo, hi];
}
export const widthAt = (o: Outline, y: number) => {
  const [a, b] = span(ringOf(o), y);
  return b - a;
};

/** Angeschnittene Ärmel (Kimono): Punkt der Achsel, sonst null. Der Umriss muss ein ganzes Oberteil sein. */
export function kimonoPit(o: Outline): V | null {
  const side = o[3];
  const pit = side.reduce((m, p) => (p[0] < m[0] - 0.05 ? p : m), side[0]);
  return side[0][0] - pit[0] > 5 && pit[1] < side[side.length - 1][1] * 0.75 ? pit : null;
}

/** Aus einer halben Kontur (Mitte oben … Mitte unten, ohne Mittelkante) das ganze Teil machen. */
export function unfold(half: Outline): Outline {
  const other = half.map((e) => e.map(([x, y]): V => [-x, y]).reverse()).reverse();
  return [...half, ...other];
}

function curve(a: Seg, b: Seg): V[] {
  const c1: V = [a.p[0] + (a.ho?.[0] ?? 0), a.p[1] + (a.ho?.[1] ?? 0)];
  const c2: V = [b.p[0] + (b.hi?.[0] ?? 0), b.p[1] + (b.hi?.[1] ?? 0)];
  return Array.from({ length: 41 }, (_, i) => {
    const t = i / 40;
    const u = 1 - t;
    const q = (k: 0 | 1) => u * u * u * a.p[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * b.p[k];
    return [q(0), q(1)];
  });
}

/** Schnittteile aus dem Generator. Ihre Eckpunkte stehen in fester Reihenfolge (siehe garments.ts). */
export function fromPieces(id: GarmentId, pieces: Piece[]): Pattern {
  const segs = (name: string) => pieces.find((p) => p.name === name)!.outline;
  const edges = (s: Seg[]) => s.map((a, i) => curve(a, s[(i + 1) % s.length]));
  const has = (name: string) => pieces.some((p) => p.name === name);
  const rect = (name: string, overlap: number): Band => {
    const [w, h] = segs(name)[2].p;
    return { length: w - overlap, height: h / 2 };
  };
  /** Bund am Saum oder Ärmel: dehnbares Bündchen oder fester Bund */
  const edgeBand = (rib: string, firm: string): Band | undefined => {
    const p = pieces.find((q) => q.name === rib || q.name === firm);
    return p && { ...rect(p.name, p.overlap ?? 0), stretch: p.name === rib };
  };
  const pockets = (["front", "back"] as const).flatMap((on) => {
    const names = on === "front" ? ["Vorderteil", "Vorderhose"] : ["Rücken", "Hinterhose"];
    const marks = pieces.find((p) => names.includes(p.name))?.marks ?? [];
    return marks.filter((k) => k.pocket).map((k) => ({ on, line: k.pts, left: k.pocket === "links" }));
  });

  if (id === "hose") {
    const leg = (name: string): Outline => {
      const e = edges(segs(name));
      const join = (...l: V[][]) => l.flatMap((q, i) => (i ? q.slice(1) : q));
      return e.length > 7
        ? [e[0], join(e[1], e[2]), join(e[3], e[4]), e[5], join(e[6], e[7], e[8])]
        : [e[0], join(e[1], e[2]), e[3], e[4], join(e[5], e[6])];
    };
    const [front, back] = ["Vorderhose", "Hinterhose"].map((name) => pieces.find((p) => p.name === name)!);
    return {
      kind: "hose",
      front: leg("Vorderhose"),
      back: leg("Hinterhose"),
      band: rect("Bund", 3),
      pockets,
      pleats: front.pleats?.at.length ? front.pleats : undefined,
      crease: { front: front.crease, back: back.crease },
    };
  }
  const back = edges(segs("Rücken"));
  const sleeve = edges(segs("Ärmel"));
  const front = segs("Vorderteil");
  const extras: Partial<Pattern> = {
    pockets,
    hood: has("Kapuze") ? edges(segs("Kapuze")) : undefined,
    cuff: edgeBand("Ärmelbündchen", "Manschette"),
    hemBand: edgeBand("Saumbündchen", "Saumbund"),
  };
  if (front[0].p[0] === 0) {
    const band = ["Halsbündchen", "Stehkragen"].filter(has).map((name) => rect(name, 0))[0];
    return { kind: "top", front: edges(front), back, sleeve, band, ...extras };
  }
  // Vorne offen (Jacke, Hemd): Übertritt weglassen und geschlossen zeigen, beide Hälften treffen sich in der vorderen Mitte
  const [, neckC, neckS, sh, arm, hem] = front;
  const end = front[front.length - 1];
  const neck = 2 * (lengthOf(back[0]) + lengthOf(curve(neckC, neckS)));
  if (has("Steg")) {
    extras.stand = { length: neck, height: 3 };
    extras.collar = { back: 4.5, tip: 6.6 };
  } else if (has("Stehkragen")) extras.stand = { length: neck, height: 4 };
  return { kind: "top", front: edges([neckC, neckS, sh, arm, hem, { p: [0, end.p[1]], hi: end.hi }]), back, sleeve, split: true, ...extras };
}

/** Nähte, deren Längen deutlich voneinander abweichen. */
export function seamWarnings(p: Pattern): string[] {
  const out: string[] = [];
  const cmp = (name: string, a: V[], b: V[], tolerance = 0.06) => {
    const [x, y] = [lengthOf(a), lengthOf(b)];
    const cm = (n: number) => n.toFixed(1).replace(".", ",");
    if (Math.abs(x - y) > Math.max(1, tolerance * Math.max(x, y))) out.push(`${name}: vorne ${cm(x)} cm, hinten ${cm(y)} cm`);
  };
  if (p.kind === "top") {
    cmp("Schulternaht", p.front[1], p.back[1]);
    cmp("Seitennaht", p.front[3], p.back[3]);
    if (p.sleeve) {
      const hole = lengthOf(p.front[2]) + lengthOf(p.back[2]);
      const cap = lengthOf(p.sleeve[0]) + lengthOf(p.sleeve[5]);
      if (Math.abs(hole - cap) > Math.max(2, hole * 0.1))
        out.push(`Armloch ${hole.toFixed(1).replace(".", ",")} cm, Ärmel oben ${cap.toFixed(1).replace(".", ",")} cm`);
    }
  } else if (p.kind === "hose") {
    cmp("Innennaht", p.front[2], p.back[2]);
    cmp("Außennaht", p.front[4], p.back[4]);
  } else cmp("Seitennaht", p.front[1], p.back[1]);
  return out;
}
