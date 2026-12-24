import type { GarmentId, Piece, Seg, V } from "./garments";
import type { PleatDirection } from "../pleats";
import { fitLength, mirrorFull, rect } from "./shapes";

/** Extras zum Anbauen: Halsabschluss (Bündchen, Kragen, Kapuze), Bund an Saum und Ärmeln, Taschen. Alle Werte in cm. */

export type NeckFinish = "ohne" | "buendchen" | "stehkragen" | "hemdkragen" | "kapuze";
/** Weite eines Bundes: richtet sich nach dem Körper oder ist selbst gewählt */
export type BandFit = "koerper" | "eigen";

/** Bund am Saum oder Ärmelende: dehnbares Bündchen oder fester Bund zum Knöpfen */
export type BandKind = "ohne" | "dehnbar" | "fest";
export type PocketId = "brust" | "kaenguru" | "aufgesetzt" | "naht" | "gesaess";

/** Bundfalten je Hosenbein */
export type PleatCount = "ohne" | "1" | "2" | "3";

/** Was die Person ausgewählt hat. */
export interface Extras {
  neck: NeckFinish;
  hem: BandKind;
  cuff: BandKind;
  hemFit: BandFit;
  cuffFit: BandFit;
  pleats: PleatCount;
  pleatDirection: PleatDirection;
  /** Eingebügelte Kante vorne und hinten am Hosenbein */
  crease: boolean;
  pockets: PocketId[];
}

export const PLEAT_LABELS: Record<PleatCount, string> = {
  ohne: "Ohne",
  "1": "1 je Bein",
  "2": "2 je Bein",
  "3": "3 je Bein",
};

export const DIRECTION_LABELS: Record<PleatDirection, string> = {
  seite: "Zur Seitennaht",
  mitte: "Zur vorderen Mitte",
  keller: "Kellerfalte",
};

export const NECK_LABELS: Record<NeckFinish, string> = {
  ohne: "Ohne",
  buendchen: "Halsbündchen",
  stehkragen: "Stehkragen",
  hemdkragen: "Hemdkragen",
  kapuze: "Kapuze",
};

export const BAND_LABELS: Record<BandKind, string> = {
  ohne: "Ohne",
  dehnbar: "Dehnbar",
  fest: "Fest (geknöpft)",
};

export const FIT_LABELS: Record<BandFit, string> = {
  koerper: "Liegt am Körper an",
  eigen: "Selbst einstellen",
};

export const POCKET_LABELS: Record<PocketId, string> = {
  brust: "Brusttasche",
  kaenguru: "Kängurutasche",
  aufgesetzt: "Aufgesetzte Taschen",
  naht: "Taschen in der Seitennaht",
  gesaess: "Gesäßtaschen",
};

interface Offer {
  /** Mögliche Halsabschlüsse, der erste ist voreingestellt */
  neck: NeckFinish[];
  /** Mögliche Abschlüsse unten und an den Ärmeln, der erste ist voreingestellt */
  hem: BandKind[];
  cuff: BandKind[];
  /** Bundfalten und Bügelfalte (nur Hose) */
  pleats?: PleatCount[];
  pockets: PocketId[];
  /** Voreingestellte Taschen */
  preset: PocketId[];
}

export const OFFERS: Record<GarmentId, Offer> = {
  hose: { neck: [], hem: [], cuff: [], pleats: ["ohne", "1", "2", "3"], pockets: ["naht", "gesaess"], preset: [] },
  tshirt: { neck: ["buendchen", "stehkragen", "kapuze"], hem: ["ohne", "dehnbar"], cuff: ["ohne", "dehnbar"], pockets: ["brust"], preset: [] },
  pulli: { neck: ["buendchen", "stehkragen", "kapuze"], hem: ["ohne", "dehnbar"], cuff: ["ohne", "dehnbar"], pockets: ["kaenguru", "naht"], preset: [] },
  kapuzenpulli: { neck: ["kapuze", "stehkragen", "buendchen"], hem: ["dehnbar", "ohne"], cuff: ["dehnbar", "ohne"], pockets: ["kaenguru", "naht"], preset: ["kaenguru"] },
  hemd: { neck: ["hemdkragen", "stehkragen", "kapuze"], hem: ["ohne", "dehnbar", "fest"], cuff: ["fest", "dehnbar", "ohne"], pockets: ["brust"], preset: ["brust"] },
  jacke: { neck: ["ohne", "stehkragen", "hemdkragen", "kapuze"], hem: ["ohne", "dehnbar", "fest"], cuff: ["ohne", "dehnbar", "fest"], pockets: ["aufgesetzt", "naht"], preset: [] },
};

/** Gespeicherte Auswahl prüfen; was fehlt oder nicht angeboten wird, kommt aus der Voreinstellung. */
export function cleanExtras(id: GarmentId, saved?: Partial<Extras>): Extras {
  const o = OFFERS[id];
  const pick = <T,>(offered: T[], want: T | undefined, none: T): T => (want && offered.includes(want) ? want : (offered[0] ?? none));
  return {
    neck: pick(o.neck, saved?.neck, "ohne"),
    hem: pick(o.hem, saved?.hem, "ohne"),
    cuff: pick(o.cuff, saved?.cuff, "ohne"),
    hemFit: pick(["koerper", "eigen"], saved?.hemFit, "koerper"),
    cuffFit: pick(["koerper", "eigen"], saved?.cuffFit, "koerper"),
    pleats: pick(o.pleats ?? [], saved?.pleats, "ohne"),
    pleatDirection: pick(["seite", "mitte", "keller"], saved?.pleatDirection, "seite"),
    crease: !!o.pleats && saved?.crease === true,
    pockets: Array.isArray(saved?.pockets) ? o.pockets.filter((p) => saved.pockets!.includes(p)) : o.preset,
  };
}

// ---------- Halsabschluss ----------

export interface Neckline {
  /** Halbe Ausschnittlänge hinten bzw. vorne, jeweils von der Mitte bis zur Schulternaht */
  back: number;
  front: number;
  /** Übertritt der Knopfleiste, 0 = vorne geschlossen */
  overlap: number;
  /** Vorne offen (Hemd, Jacke) */
  open: boolean;
}

export function neckPieces(kind: NeckFinish, n: Neckline, headGirth: number): Piece[] {
  if (kind === "kapuze") return [hood(n, headGirth)];
  if (kind === "hemdkragen") return [collar(n), stand(n, 3, "Steg")];
  if (kind === "stehkragen") return [n.open ? stand(n, 4, "Stehkragen") : neckBand(n, "Stehkragen", 0.9, 12)];
  if (kind === "buendchen") return [neckBand(n, "Halsbündchen", 0.8, 5)];
  return [];
}

/** Dehnbarer Streifen, doppelt gelegt und etwas kürzer als der Ausschnitt */
const neckBand = (n: Neckline, name: string, factor: number, height: number): Piece =>
  foldedBand(name, "1× quer zum Fadenlauf dehnbar", Math.round(2 * (n.back + n.front) * factor * 10) / 10, height);

/** Rechteck, das der Länge nach gefaltet wird (Bündchen, Manschette). */
export function foldedBand(name: string, cut: string, len: number, height: number): Piece {
  return {
    name,
    cut,
    outline: rect(len, height),
    grain: [
      [len - 1.5, 1],
      [len - 1.5, height - 1],
    ],
    marks: [
      {
        pts: [
          [0, height / 2],
          [len, height / 2],
        ],
        label: "Bruch",
      },
    ],
    label: [len * 0.3, height / 2 - 0.5],
    small: true,
  };
}

/** Kragensteg oder Stehkragen: unten so lang wie der Ausschnitt samt Übertritt, vorne leicht hochgezogen */
function stand(n: Neckline, h: number, name: string): Piece {
  const rise = 1.2;
  const lower = (x: number): [Seg, Seg] => [
    { p: [x, h - rise], ho: [-x * 0.35, rise * 0.7] },
    { p: [0, h], hi: [x * 0.4, 0] },
  ];
  const x = fitLength(n.back + n.front + n.overlap, lower);
  const [front, mid] = lower(x);
  const half: Seg[] = [
    { p: [0, 0], ho: [x * 0.4, 0] },
    { p: [x - 1.5, -rise + 0.1], hi: [-x * 0.35, rise * 0.65], ho: [0.9, -0.1] },
    { p: [x, -rise + 1.6], hi: [0, -0.9] },
    front,
    mid,
  ];
  return {
    name,
    cut: "2×, dazu 1× Einlage",
    outline: mirrorFull(half),
    grain: [
      [-x * 0.5, 0.7],
      [-x * 0.5, h - 0.7],
    ],
    marks: [
      {
        pts: [
          [0, 0],
          [0, h],
        ],
      },
    ],
    label: [x * 0.25, h / 2 + 0.3],
    small: true,
  };
}

/** Umlegekragen: Ansatzkante von vorderer Mitte zu vorderer Mitte, wird auf den Steg genäht */
function collar(n: Neckline): Piece {
  const h = 4.5;
  const upper = (x: number): [Seg, Seg] => [
    { p: [0, 0], ho: [x * 0.5, 0] },
    { p: [x, 0.8], hi: [-x * 0.3, -0.5] },
  ];
  const x = fitLength(n.back + n.front, upper);
  const [mid, front] = upper(x);
  const half: Seg[] = [mid, front, { p: [x + 1.8, 7.4], ho: [-x * 0.3, -1.6] }, { p: [0, h], hi: [x * 0.5, 0] }];
  return {
    name: "Kragen",
    cut: "2×, dazu 1× Einlage",
    outline: mirrorFull(half),
    grain: [
      [-x * 0.5, 0.8],
      [-x * 0.5, h],
    ],
    marks: [
      {
        pts: [
          [0, 0],
          [0, h],
        ],
      },
    ],
    label: [x * 0.3, h / 2 + 0.4],
    small: true,
  };
}

/**
 * Zweiteilige Kapuze, x läuft vom Gesicht zum Hinterkopf.
 * Punkte: 0 vordere Mitte, 1 Schulternaht, 2 hintere Mitte, 3 Hinterkopf, 4 Scheitel, 5 Stirn.
 */
function hood(n: Neckline, headGirth: number): Piece {
  const H = headGirth * 0.6 + 1;
  const lowFront = (x: number): [Seg, Seg] => [
    { p: [0, H], ho: [x * 0.35, 0] },
    { p: [x, H - 1.2], hi: [-x * 0.3, 0.45] },
  ];
  const xs = fitLength(n.front, lowFront);
  const lowBack = (d: number): [Seg, Seg] => [
    { p: [xs, H - 1.2], ho: [d * 0.35, -0.5] },
    { p: [xs + d, H - 2.2], hi: [-d * 0.3, 0.2] },
  ];
  const xb = xs + fitLength(n.back, lowBack);
  const D = Math.max(headGirth * 0.43, xb + 1);
  const [front, s1] = lowFront(xs);
  const [s2, back] = lowBack(xb - xs);
  const outline: Seg[] = [
    front,
    { ...s1, ho: s2.ho },
    { ...back, ho: [0.3, -H * 0.15] },
    { p: [D, H * 0.42], hi: [0, H * 0.2], ho: [0, -H * 0.24] },
    { p: [D * 0.5, 0], hi: [D * 0.28, 0], ho: [-D * 0.2, 0] },
    { p: [0, 1.2], hi: [D * 0.2, -0.7] },
  ];
  return {
    name: "Kapuze",
    cut: "4× (je 2× gegengleich Stoff und Futter)",
    outline,
    grain: [
      [D * 0.35, H * 0.62],
      [D * 0.35, H * 0.9],
    ],
    marks: [
      {
        pts: [
          [2.5, 1.5],
          [2.5, H - 0.5],
        ],
        label: "Tunnel für Kordel",
      },
      {
        // trifft beim Annähen auf die Schulternaht
        pts: [
          [xs, H - 1.2],
          [xs, H - 4],
        ],
        label: "Schulter",
      },
    ],
    label: [D * 0.52, H * 0.42],
  };
}

// ---------- Bund am Saum und an den Ärmeln ----------

/** Fertige Weite und Höhe eines Bundes; overlap = so viel liegt beim Knöpfen übereinander */
interface BandSize {
  width: number;
  height: number;
  overlap: number;
}

export function hemBand(kind: BandKind, { width, height, overlap }: BandSize): Piece[] {
  if (kind === "ohne") return [];
  const cut = kind === "fest" ? "1×, dazu 1× Einlage" : "1× quer zum Fadenlauf dehnbar";
  return [{ ...foldedBand(kind === "fest" ? "Saumbund" : "Saumbündchen", cut, width + overlap, 2 * height), overlap }];
}

export function cuffBand(kind: BandKind, { width, height, overlap }: BandSize): Piece[] {
  if (kind === "ohne") return [];
  if (kind === "dehnbar") return [foldedBand("Ärmelbündchen", "2× dehnbar", width, 2 * height)];
  return [{ ...foldedBand("Manschette", "2×, dazu 2× Einlage", width + overlap, 2 * height), overlap }];
}

// ---------- Taschen ----------

/** Umriss, wo die Tasche aufgenäht wird. Beginnt oben in der Mitte, damit dort der Name steht. */
const place = (shape: V[], x: number, y: number, label: string, leftOnly = false) => {
  const pts = shape.map(([a, b]): V => [a + x, b + y]);
  return { pts: [[x, y] as V, ...pts, [x, y] as V], label, pocket: leftOnly ? ("links" as const) : ("beide" as const) };
};

const TOP = 3; // Umbruch an der oberen Taschenkante

/** Aufgesetzte Tasche mit Umbruch oben; tip = wie weit die Spitze unten übersteht */
function patch(name: string, cut: string, w: number, h: number, tip: number): { piece: Piece; shape: V[] } {
  const low: V[] = tip
    ? [
        [w / 2, h - tip],
        [0, h],
        [-w / 2, h - tip],
      ]
    : [
        [w / 2, h],
        [-w / 2, h],
      ];
  const shape: V[] = [[w / 2, 0], ...low, [-w / 2, 0]];
  const outline: Seg[] = [{ p: [-w / 2, -TOP] }, { p: [w / 2, -TOP] }, ...low.map((p) => ({ p }))];
  return {
    shape,
    piece: {
      name,
      cut,
      outline,
      grain: [
        [w / 2 - 1.5, 1],
        [w / 2 - 1.5, h - tip - 1],
      ],
      marks: [
        {
          pts: [
            [-w / 2, 0],
            [w / 2, 0],
          ],
          label: "Umbruch",
        },
      ],
      label: [-0.6, h / 2],
      small: true,
    },
  };
}

/** Taschenbeutel für die Seitennaht: die gerade Kante liegt an der Naht. */
const seamPocket: Piece = {
  name: "Taschenbeutel",
  cut: "4× gegengleich",
  outline: [
    { p: [0, 0] },
    { p: [5, 0], ho: [6, 0.5] },
    { p: [16, 16], hi: [0, -7], ho: [0, 7] },
    { p: [9, 27], hi: [5, 0], ho: [-5, 0] },
    { p: [0, 18], hi: [1, 5] },
  ],
  grain: [
    [3, 3],
    [3, 16],
  ],
  label: [9, 13],
  small: true,
};

const mark = (piece: Piece, m: NonNullable<Piece["marks"]>[number]) => (piece.marks = [...(piece.marks ?? []), m]);

/** Zeigt an der Seitennaht, wo der Eingriff beginnt und endet. */
function slitMarks(piece: Piece, x: (y: number) => number, dir: 1 | -1, y: number, open = 15) {
  for (const at of [y, y + open])
    mark(piece, {
      pts: [
        [x(at), at],
        [x(at) + dir * 2.5, at],
      ],
    });
}

export interface TopSizes {
  /** Halbe Breite an der Achsel und am Saum, Armlochtiefe, Länge an der Seite */
  W: number;
  Wh: number;
  ad: number;
  L: number;
  open: boolean;
}

/** Taschen für Oberteile. Zeichnet die Position auf die Teile und gibt die zusätzlichen Teile zurück. */
export function topPockets(ids: PocketId[], front: Piece, back: Piece, s: TopSizes): Piece[] {
  const out: Piece[] = [];
  const room = s.L - s.ad;
  if (ids.includes("brust")) {
    const w = Math.min(12, s.W * 0.45);
    const h = w * 1.15;
    const { piece, shape } = patch("Brusttasche", "1×", w, h, 1.8);
    mark(front, place(shape, s.W * 0.52, s.ad - 3, "Tasche (nur links)", true));
    out.push(piece);
  }
  if (ids.includes("kaenguru") && !s.open) {
    const h = Math.min(21, room - 3);
    const w = Math.min(36, s.Wh * 1.35);
    const t = w * 0.31;
    const shape: V[] = [
      [t, 0],
      [w / 2, h * 0.62],
      [w / 2, h],
      [-w / 2, h],
      [-w / 2, h * 0.62],
      [-t, 0],
    ];
    mark(front, place(shape, 0, s.L - h, "Kängurutasche"));
    out.push({
      name: "Kängurutasche",
      cut: "1×",
      outline: shape.map((p) => ({ p })),
      grain: [
        [w * 0.22, h * 0.45],
        [w * 0.22, h - 2],
      ],
      label: [0, h * 0.35],
      small: true,
    });
  }
  if (ids.includes("aufgesetzt")) {
    const w = Math.min(17, s.W * 0.62);
    const h = Math.min(w * 1.12, room - 7);
    const { piece, shape } = patch("Aufgesetzte Tasche", "2×", w, h, 0);
    mark(front, place(shape, s.W * 0.54, s.L - h - 4, "Tasche"));
    out.push(piece);
  }
  if (ids.includes("naht")) {
    const y = Math.max(s.ad + 2, s.L - 24);
    const side = (q: number) => s.W + ((s.Wh - s.W) * (q - s.ad)) / (s.L - s.ad);
    for (const p of [front, back]) {
      slitMarks(p, side, -1, y);
      if (p === back || !s.open) slitMarks(p, (q) => -side(q), 1, y);
    }
    out.push(seamPocket);
  }
  return out;
}

/** Taschen für die Hose. x = 0 ist bei beiden Teilen die Seitennaht an der Hüfte. */
export function trouserPockets(ids: PocketId[], front: Piece, back: Piece, hip: number, rise: number): Piece[] {
  const out: Piece[] = [];
  if (ids.includes("naht")) {
    for (const p of [front, back]) {
      const [top] = p.outline;
      const [below, hipSeg] = p.outline.slice(-2);
      // Punkt auf der Seitennaht in Höhe y: Kurve Knie → Hüfte oder Hüfte → Bund
      const x = (y: number) => {
        const [a, b] = y >= hipSeg.p[1] ? [below, hipSeg] : [hipSeg, top];
        const at = (t: number, k: 0 | 1) => {
          const u = 1 - t;
          const c1 = a.p[k] + (a.ho?.[k] ?? 0);
          const c2 = b.p[k] + (b.hi?.[k] ?? 0);
          return u * u * u * a.p[k] + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * b.p[k];
        };
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 30; i++) {
          const t = (lo + hi) / 2;
          if (at(t, 1) > y) lo = t;
          else hi = t;
        }
        return at(lo, 0);
      };
      slitMarks(p, x, 1, 3, Math.min(15, rise - 3));
    }
    out.push(seamPocket);
  }
  if (ids.includes("gesaess")) {
    const w = Math.min(14.5, hip * 0.5);
    const { piece, shape } = patch("Gesäßtasche", "2×", w, Math.min(w * 1.08, rise * 0.7), 1.8);
    mark(back, place(shape, hip * 0.55, Math.min(6, rise * 0.22), "Tasche"));
    out.push(piece);
  }
  return out;
}
