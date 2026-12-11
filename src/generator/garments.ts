import paper from "paper";

/**
 * Konstruktion der Grundschnitte. Alle Werte hier in cm.
 * Koordinaten: x nach rechts, y nach unten (wie auf dem Papier).
 */

export type V = [number, number];
/** Ein Punkt der Kontur mit optionalen Kurven-Anfassern (relativ zum Punkt). */
export interface Seg {
  p: V;
  hi?: V;
  ho?: V;
}
export interface Piece {
  name: string;
  /** z. B. „2× zuschneiden (gegengleich)“ */
  cut: string;
  outline: Seg[];
  /** Fadenlauf-Pfeil */
  grain: [V, V];
  /** Zusätzliche Markierungslinien (gestrichelt), z. B. vordere Mitte */
  marks?: { pts: V[]; label?: string }[];
  /** Wo die Beschriftung stehen soll */
  label: V;
  /** Schmales Teil (Bund, Bündchen): Beschriftung kleiner und in einer Zeile */
  small?: boolean;
}

export type GarmentId = "hose" | "tshirt" | "pulli" | "jacke";
export type Measures = Record<string, number>;

export interface Field {
  key: string;
  label: string;
  hint: string;
  def: number;
  min: number;
  max: number;
}

const F = (key: string, label: string, hint: string, def: number, min: number, max: number): Field => ({
  key,
  label,
  hint,
  def,
  min,
  max,
});

const brust = F("brust", "Brustumfang", "Waagerecht um die stärkste Stelle der Brust. Maßband nicht zu stramm.", 96, 60, 160);
const huefte = F("huefte", "Hüftumfang", "Waagerecht um die stärkste Stelle des Pos.", 100, 60, 170);
const hals = F("hals", "Halsumfang", "Um den Halsansatz, dort wo eine Kette aufliegt.", 38, 26, 55);
const schulter = F("schulter", "Schulterbreite", "Hinten von Schulterknochen zu Schulterknochen.", 44, 30, 60);
const oberarm = F("oberarm", "Oberarmumfang", "Um die dickste Stelle des Oberarms.", 30, 18, 55);
const handgelenk = F("handgelenk", "Handgelenkumfang", "Um das Handgelenk.", 17, 12, 25);
const armlaenge = F("armlaenge", "Armlänge", "Vom Schulterknochen über den leicht angewinkelten Ellbogen bis zum Handgelenk.", 62, 40, 80);
const laenge = (def: number) =>
  F("laenge", "Gesamtlänge", "Hinten vom vorstehenden Halswirbel bis dahin, wo das Teil enden soll.", def, 40, 110);
const weite = (def: number) =>
  F("weite", "Bequemlichkeitszugabe", "So viel cm ist das Teil rundherum weiter als dein Körper. Mehr = lockerer.", def, 0, 40);
const naht = F("naht", "Nahtzugabe", "Wird rund um jedes Teil zugegeben (orange = Schnittkante, gestrichelt = Nählinie).", 1, 0, 3);

export interface Garment {
  id: GarmentId;
  name: string;
  icon: string;
  fields: Field[];
  draft: (m: Measures) => Piece[];
}

export const GARMENTS: Garment[] = [
  {
    id: "hose",
    name: "Hose",
    icon: "👖",
    fields: [
      F("taille", "Taillenumfang", "Um die schmalste Stelle, ungefähr in Höhe des Bauchnabels.", 80, 50, 160),
      huefte,
      F("seitenlaenge", "Hosenlänge", "Seitlich von der Taille bis zum Boden (ohne Schuhe) oder bis wo die Hose enden soll.", 104, 30, 130),
      F("leibhoehe", "Sitzhöhe", "Auf einen harten Stuhl setzen und seitlich von der Taille bis zur Sitzfläche messen.", 27, 18, 40),
      F("saumweite", "Saumweite", "Wie weit die Hose unten am Bein sein soll (Umfang).", 42, 26, 70),
      weite(4),
      naht,
    ],
    draft: draftTrousers,
  },
  {
    id: "tshirt",
    name: "T-Shirt",
    icon: "👕",
    fields: [
      brust,
      huefte,
      hals,
      schulter,
      laenge(70),
      F("aermel", "Ärmellänge", "Vom Schulterknochen bis dahin, wo der kurze Ärmel enden soll.", 20, 5, 40),
      oberarm,
      weite(8),
      naht,
    ],
    draft: (m) => draftTop(m, "tshirt"),
  },
  {
    id: "pulli",
    name: "Pulli",
    icon: "🧶",
    fields: [brust, huefte, hals, schulter, laenge(68), armlaenge, oberarm, handgelenk, weite(12), naht],
    draft: (m) => draftTop(m, "pulli"),
  },
  {
    id: "jacke",
    name: "Jacke",
    icon: "🧥",
    fields: [brust, huefte, hals, schulter, laenge(72), armlaenge, oberarm, handgelenk, weite(16), { ...naht, def: 1.5 }],
    draft: (m) => draftTop(m, "jacke"),
  },
];

// ---------- Hilfsfunktionen ----------

const mx = ([x, y]: V): V => [-x, y];

/**
 * Aus einer halben Kontur (beginnt und endet auf der Mittellinie x = 0)
 * wird durch Spiegeln das ganze Teil.
 */
function mirrorFull(half: Seg[]): Seg[] {
  const first = half[0];
  const start: Seg = { p: first.p, ho: first.ho, hi: first.ho ? mx(first.ho) : undefined };
  const back = half
    .slice(1, -1)
    .reverse()
    .map((s) => ({ p: mx(s.p), hi: s.ho ? mx(s.ho) : undefined, ho: s.hi ? mx(s.hi) : undefined }));
  return [start, ...half.slice(1), ...back];
}

/** Länge einer Kurve aus zwei Punkten mit Anfassern. */
function curveLength(a: Seg, b: Seg): number {
  const path = new paper.Path({
    segments: [
      new paper.Segment(new paper.Point(a.p), null as any, a.ho ? new paper.Point(a.ho) : null as any),
      new paper.Segment(new paper.Point(b.p), b.hi ? new paper.Point(b.hi) : null as any, null as any),
    ],
    insert: false,
  });
  return path.length;
}

const rect = (w: number, h: number): Seg[] => [{ p: [0, 0] }, { p: [w, 0] }, { p: [w, h] }, { p: [0, h] }];

// ---------- Oberteile: T-Shirt, Pulli, Jacke ----------

function draftTop(m: Measures, kind: "tshirt" | "pulli" | "jacke"): Piece[] {
  const jacke = kind === "jacke";
  const W = (m.brust + m.weite) / 4; // Viertel-Brustweite inkl. Zugabe
  const Wh = (Math.max(m.brust, m.huefte) + m.weite) / 4; // Weite am Saum
  const nw = m.hals / 6 + 0.5 + (jacke ? 1 : 0); // halbe Halsausschnittbreite
  const bnd = 2; // Tiefe Halsausschnitt hinten
  const fnd = m.hals / 6 + 2 + (jacke ? 1 : 0); // Tiefe Halsausschnitt vorne
  const sx = Math.max(nw + 6, Math.min(m.schulter / 2, W - 1)); // Schulterpunkt (halbe Schulterbreite)
  const sy = 4; // Schulterneigung
  const ad = Math.max(sy + 12, (m.brust + m.weite) / 8 + 9); // Armlochtiefe
  const L = Math.max(ad + 10, m.laenge);

  const armholeBack: [Seg, Seg] = [
    { p: [sx, sy], ho: [-0.8, (ad - sy) * 0.5] },
    { p: [W, ad], hi: [-Math.max(1.5, (W - sx + 0.8) * 0.6), 0] },
  ];
  const armholeFront: [Seg, Seg] = [
    { p: [sx, sy], ho: [-1.5, (ad - sy) * 0.45] },
    { p: [W, ad], hi: [-Math.max(2, (W - sx + 1.5) * 0.65), 0] },
  ];

  const backHalf: Seg[] = [
    { p: [0, bnd], ho: [nw * 0.5, 0] },
    { p: [nw, 0], hi: [-nw * 0.15, bnd * 0.6] },
    armholeBack[0],
    armholeBack[1],
    { p: [Wh, L] },
    { p: [0, L] },
  ];
  const frontNeck: [Seg, Seg] = [
    { p: [0, fnd], ho: [nw * 0.6, 0] },
    { p: [nw, 0], hi: [-nw * 0.05, fnd * 0.55] },
  ];
  const frontHalf: Seg[] = [frontNeck[0], frontNeck[1], armholeFront[0], armholeFront[1], { p: [Wh, L] }, { p: [0, L] }];

  const pieces: Piece[] = [];
  const grainBody: [V, V] = [
    [0, ad - 2],
    [0, L - 8],
  ];

  if (jacke) {
    const ov = 2.5; // Übertritt für Knöpfe
    const front: Seg[] = [{ p: [-ov, fnd] }, ...frontHalf.slice(0, 5), { p: [-ov, L] }];
    pieces.push({
      name: "Rücken",
      cut: "1× im Ganzen",
      outline: mirrorFull(backHalf),
      grain: grainBody,
      label: [0, ad + 8],
    });
    pieces.push({
      name: "Vorderteil",
      cut: "2× gegengleich",
      outline: front,
      grain: [
        [W / 2, ad - 2],
        [W / 2, L - 8],
      ],
      marks: [
        {
          pts: [
            [0, fnd],
            [0, L],
          ],
          label: "vordere Mitte",
        },
      ],
      label: [W / 2, ad + 8],
    });
  } else {
    pieces.push({
      name: "Rücken",
      cut: "1× im Ganzen",
      outline: mirrorFull(backHalf),
      grain: grainBody,
      label: [0, ad + 8],
    });
    pieces.push({
      name: "Vorderteil",
      cut: "1× im Ganzen",
      outline: mirrorFull(frontHalf),
      grain: grainBody,
      label: [0, ad + 8],
    });
  }

  // Ärmel: Armkugel passend zur Armlochlänge
  const AH = curveLength(...armholeBack) + curveLength(...armholeFront);
  const ease = { tshirt: 5, pulli: 7, jacke: 9 }[kind];
  const minHalf = (m.oberarm + ease) / 2;
  const diag = AH / 2;
  let ch = AH * (jacke ? 0.33 : 0.3); // Armkugelhöhe
  let hw = Math.sqrt(Math.max(0, diag * diag - ch * ch));
  if (hw < minHalf) {
    hw = minHalf;
    ch = Math.sqrt(Math.max(16, diag * diag - hw * hw));
  }
  const sleeveLen = kind === "tshirt" ? m.aermel : m.armlaenge + (jacke ? 2 : 0);
  const hemHalf =
    kind === "tshirt" ? hw - 2 : Math.min(hw, (m.handgelenk + (jacke ? 13 : 9)) / 2);
  const sleeveHalf: Seg[] = [
    { p: [0, 0], ho: [hw * 0.42, 0] },
    { p: [hw, ch], hi: [-hw * 0.38, 0] },
    { p: [hemHalf, Math.max(sleeveLen, ch + 2)] },
    { p: [0, Math.max(sleeveLen, ch + 2)] },
  ];
  pieces.push({
    name: "Ärmel",
    cut: "2× gegengleich",
    outline: mirrorFull(sleeveHalf),
    grain: [
      [0, ch + 1],
      [0, Math.max(sleeveLen, ch + 2) - 3],
    ],
    marks: [
      {
        pts: [
          [-hw, ch],
          [hw, ch],
        ],
      },
    ],
    label: [0, ch + Math.min(8, (sleeveLen - ch) / 2)],
  });

  if (!jacke) {
    // Halsbündchen: etwa 80 % der Ausschnittlänge, doppelt gelegt
    const neck = 2 * (curveLength(backHalf[0], backHalf[1]) + curveLength(frontNeck[0], frontNeck[1]));
    const len = Math.round(neck * 0.8 * 10) / 10;
    pieces.push({
      name: "Halsbündchen",
      cut: "1× quer zum Fadenlauf dehnbar",
      outline: rect(len, 5),
      grain: [
        [len - 1.5, 1],
        [len - 1.5, 4],
      ],
      marks: [
        {
          pts: [
            [0, 2.5],
            [len, 2.5],
          ],
          label: "Bruch",
        },
      ],
      label: [len * 0.3, 2],
      small: true,
    });
  }
  return pieces;
}

// ---------- Hose ----------

function draftTrousers(m: Measures): Piece[] {
  const H = m.huefte;
  const T = m.taille;
  const rise = m.leibhoehe;
  const len = Math.max(rise + 10, m.seitenlaenge);
  const yh = (rise * 2) / 3; // Hüftlinie
  const yk = rise + (len - rise) / 2 - 5; // Kniehöhe
  const short = len < yk + 5;

  // Vorderhose: Seitennaht links, vordere Mitte rechts
  const fh = (H + m.weite) / 4 - 1;
  const fext = H / 16;
  const fc = (fh + fext) / 2; // Bügelfalte
  const fhem = m.saumweite / 2 - 1;
  const fknee = fhem + 2;
  const fwaist = (T + 2) / 4 - 1;
  const fsw = Math.max(0, fh - 1 - fwaist);

  const front: Seg[] = [
    { p: [fsw, 0] },
    { p: [fh - 1, 0] },
    { p: [fh, yh], ho: [0, (rise - yh) * 0.55] },
    { p: [fh + fext, rise], hi: [-fext * 0.5, -0.3], ho: [-0.3, (yk - rise) * 0.3] },
    ...(short ? [] : [{ p: [fc + fknee / 2, yk], hi: [0.3, -(yk - rise) * 0.3] } as Seg]),
    { p: [fc + fhem / 2, len] },
    { p: [fc - fhem / 2, len] },
    ...(short ? [] : [{ p: [fc - fknee / 2, yk], ho: [0, -(yk - yh) * 0.4] } as Seg]),
    { p: [0, yh], hi: [0, (yk - yh) * 0.3], ho: [0, -yh * 0.4] },
  ];
  front[0].hi = [-fsw * 0.2, yh * 0.35];

  // Hinterhose: hintere Mitte schräg und höher, Schritt länger und 1 cm tiefer
  const bh = (H + m.weite) / 4 + 1;
  const bext = H / 8 - 1;
  const yb = rise + 1;
  const bc = (bh + bext) / 2 - 1;
  const bhem = m.saumweite / 2 + 1;
  const bknee = bhem + 2;
  const cbw: V = [bh - 3.5, -2.5]; // hintere Mitte an der Taille
  const bwaist = (T + 2) / 4 + 1;
  const bsw = Math.max(0, cbw[0] - Math.sqrt(Math.max(0, bwaist * bwaist - 2.5 * 2.5)));
  const slant = Math.hypot(3.5, yh + 2.5);
  const k = ((yb - yh) * 0.6) / slant;

  const back: Seg[] = [
    { p: [bsw, 0], hi: [-bsw * 0.2, yh * 0.35] },
    { p: cbw },
    { p: [bh, yh], ho: [3.5 * k, (yh + 2.5) * k] },
    { p: [bh + bext, yb], hi: [-bext * 0.55, -0.3], ho: [-0.5, (yk - yb) * 0.3] },
    ...(short ? [] : [{ p: [bc + bknee / 2, yk], hi: [0.3, -(yk - yb) * 0.3] } as Seg]),
    { p: [bc + bhem / 2, len] },
    { p: [bc - bhem / 2, len] },
    ...(short ? [] : [{ p: [bc - bknee / 2, yk], ho: [0, -(yk - yh) * 0.4] } as Seg]),
    { p: [0, yh], hi: [0, (yk - yh) * 0.3], ho: [0, -yh * 0.4] },
  ];

  const bund = T + 2 + 3;
  return [
    {
      name: "Vorderhose",
      cut: "2× gegengleich",
      outline: front,
      grain: [
        [fc, rise + 4],
        [fc, len - 8],
      ],
      label: [fc, rise + 12],
    },
    {
      name: "Hinterhose",
      cut: "2× gegengleich",
      outline: back,
      grain: [
        [bc, yb + 4],
        [bc, len - 8],
      ],
      label: [bc, yb + 12],
    },
    {
      name: "Bund",
      cut: "1×",
      outline: rect(bund, 8),
      grain: [
        [bund - 2, 1],
        [bund - 2, 7],
      ],
      marks: [
        {
          pts: [
            [0, 4],
            [bund, 4],
          ],
          label: "Bruch",
        },
      ],
      label: [bund * 0.3, 3.5],
      small: true,
    },
  ];
}
