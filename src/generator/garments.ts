import { cuffBand, hemBand, neckPieces, topPockets, trouserPockets, type BandFit, type Extras } from "./extras";
import { placePleats, pleatLines, pleatShift, type Pleats } from "../pleats";
import { curveLength, mirrorFull, rect } from "./shapes";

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
  marks?: {
    pts: V[];
    label?: string;
    /** Umriss einer aufgenähten Tasche: auf beiden Seiten oder nur links (vom Träger aus) */
    pocket?: "beide" | "links";
  }[];
  /** Wo die Beschriftung stehen soll */
  label: V;
  /** Schmales Teil (Bund, Bündchen): Beschriftung kleiner und in einer Zeile */
  small?: boolean;
  /** So viel cm liegt beim Schließen übereinander (Knöpfe) */
  overlap?: number;
  /** Bundfalten in der oberen Kante */
  pleats?: Pleats;
  /** Bügelfalte: senkrechte Linie an dieser Stelle x */
  crease?: number;
}

export type GarmentId = "hose" | "tshirt" | "pulli" | "kapuzenpulli" | "hemd" | "jacke";
export type Measures = Record<string, number>;

export interface Field {
  key: string;
  label: string;
  hint: string;
  def: number;
  min: number;
  max: number;
  /** Einheit, sonst cm */
  unit?: string;
  /** Nur zeigen, wenn dieses Maß für die gewählten Extras gebraucht wird */
  when?: (x: Extras) => boolean;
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
const kopf: Field = {
  ...F("kopf", "Kopfumfang", "Waagerecht um die Stirn und den Hinterkopf (für die Größe der Kapuze).", 57, 44, 66),
  when: (x) => x.neck === "kapuze",
};
const armlaenge = F("armlaenge", "Armlänge", "Vom Schulterknochen über den leicht angewinkelten Ellbogen bis zum Handgelenk.", 62, 40, 80);
const laenge = (def: number) =>
  F("laenge", "Gesamtlänge", "Hinten vom vorstehenden Halswirbel bis dahin, wo das Teil enden soll.", def, 40, 110);
const weite = (def: number) =>
  F("weite", "Bequemlichkeitszugabe", "So viel cm ist das Teil rundherum weiter als dein Körper. Mehr = lockerer.", def, 0, 40);
const hueftzugabe = F("hueftzugabe", "Mehr Weite an der Hüfte", "So viel cm wird nur das Teil unten zusätzlich weiter, dein Hüftumfang bleibt gleich. Ein anliegender Bund zieht es wieder zusammen.", 0, 0, 60);
/** Höhe und Weite der Bünde unten und an den Ärmeln */
const bands = (hem: { height: number; width: number }, cuff: { height: number; width: number }): Field[] => [
  { ...F("bundhoehe", "Bund unten: Höhe", "Wie hoch der fertige Bund ist. Die Gesamtlänge bleibt gleich.", hem.height, 2, 15), when: (x) => x.hem !== "ohne" },
  {
    ...F("bundweite", "Bund unten: Weite", "Umfang des fertigen Bundes. Er wird höchstens so weit wie das Teil darüber.", hem.width, 40, 200),
    when: (x) => x.hem !== "ohne" && x.hemFit === "eigen",
  },
  { ...F("aermelbundhoehe", "Bund am Ärmel: Höhe", "Wie hoch der fertige Bund ist. Die Ärmellänge bleibt gleich.", cuff.height, 2, 15), when: (x) => x.cuff !== "ohne" },
  {
    ...F("aermelbundweite", "Bund am Ärmel: Weite", "Umfang des fertigen Bundes. Er wird höchstens so weit wie der Ärmel darüber.", cuff.width, 10, 60),
    when: (x) => x.cuff !== "ohne" && x.cuffFit === "eigen",
  },
];
const pleatFields: Field[] = [
  F("faltentiefe", "Falten: Tiefe", "So tief liegt der Stoff in jeder Falte übereinander. Jede Falte braucht doppelt so viel Stoff.", 2, 0.5, 5),
  F("faltennaht", "Falten: zugenähte Länge", "So weit ist jede Falte vom Bund nach unten zugenäht. 0 = springt direkt unter dem Bund auf.", 4, 0, 12),
  F("faltenlage", "Falten: Abstand zur Bügelfalte", "Lage der ersten Falte. 0 = genau über der Mitte des Beins, mehr = weiter zur Seitennaht.", 0, 0, 8),
  { ...F("faltenabstand", "Falten: Abstand untereinander", "Von Falte zu Falte, gemessen an der fertigen Hose. Mindestens 1 cm mehr als die Tiefe.", 3.5, 1.5, 8), when: (x: Extras) => x.pleats > "1" && x.pleats !== "ohne" },
].map((f) => ({ when: (x: Extras) => x.pleats !== "ohne", ...f }));
const naht = F("naht", "Nahtzugabe", "Wird rund um jedes Teil zugegeben (orange = Schnittkante, gestrichelt = Nählinie).", 1, 0, 3);

export interface Garment {
  id: GarmentId;
  name: string;
  icon: string;
  fields: Field[];
  draft: (m: Measures, x: Extras) => Piece[];
}

/** Vorne offen und zum Knöpfen: zwei einzelne Vorderteile */
export const isOpen = (id: GarmentId) => id === "jacke" || id === "hemd";

export const GARMENTS: Garment[] = [
  {
    id: "hose",
    name: "Hose",
    icon: "👖",
    fields: [
      ...pleatFields,
      F("taille", "Taillenumfang", "Um die schmalste Stelle, etwas über dem Bauchnabel. Bei einem runden Bauch um die dickste Stelle.", 80, 50, 160),
      huefte,
      F("bundtiefe", "Bund unter der Taille", "So viel cm tiefer als die Taille sitzt die Oberkante des Bundes. 4 = knapp unterhalb vom Bauchnabel, 0 = hohe Hose.", 4, 0, 10),
      F("seitenlaenge", "Hosenlänge", "Seitlich von der Taille (nicht vom Bund) bis zum Boden (ohne Schuhe) oder bis wo die Hose enden soll.", 104, 30, 130),
      F("leibhoehe", "Sitzhöhe", "Auf einen harten Stuhl setzen und seitlich von der Taille (nicht vom Bund) bis zur Sitzfläche messen.", 27, 18, 40),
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
      ...bands({ height: 4, width: 97 }, { height: 3, width: 32 }),
      brust,
      huefte,
      hueftzugabe,
      hals,
      kopf,
      schulter,
      laenge(70),
      F("aermel", "Ärmellänge", "Vom Schulterknochen bis dahin, wo der kurze Ärmel enden soll.", 20, 5, 40),
      oberarm,
      weite(8),
      naht,
    ],
    draft: (m, x) => draftTop(m, "tshirt", x),
  },
  {
    id: "pulli",
    name: "Pulli",
    icon: "🧶",
    fields: [...bands({ height: 6, width: 98 }, { height: 6, width: 20 }), brust, huefte, hueftzugabe, hals, kopf, schulter, laenge(68), armlaenge, oberarm, handgelenk, weite(12), naht],
    draft: (m, x) => draftTop(m, "pulli", x),
  },
  {
    id: "kapuzenpulli",
    name: "Kapuzenpulli",
    icon: "🥷",
    fields: [...bands({ height: 6, width: 100 }, { height: 6, width: 20 }), brust, huefte, hueftzugabe, hals, kopf, schulter, laenge(70), armlaenge, oberarm, handgelenk, weite(18), naht],
    draft: (m, x) => draftTop(m, "kapuzenpulli", x),
  },
  {
    id: "hemd",
    name: "Hemd",
    icon: "👔",
    fields: [...bands({ height: 5, width: 103 }, { height: 6, width: 22 }), brust, huefte, hueftzugabe, hals, kopf, schulter, laenge(76), armlaenge, oberarm, handgelenk, weite(12), naht],
    draft: (m, x) => draftTop(m, "hemd", x),
  },
  {
    id: "jacke",
    name: "Jacke",
    icon: "🧥",
    fields: [...bands({ height: 6, width: 102 }, { height: 6, width: 21 }), brust, huefte, hueftzugabe, hals, kopf, schulter, laenge(72), armlaenge, oberarm, handgelenk, weite(16), { ...naht, def: 1.5 }],
    draft: (m, x) => draftTop(m, "jacke", x),
  },
];

// ---------- Oberteile: T-Shirt, Pulli, Kapuzenpulli, Hemd, Jacke ----------

function draftTop(m: Measures, kind: Exclude<GarmentId, "hose">, x: Extras): Piece[] {
  const jacke = kind === "jacke";
  const hemd = kind === "hemd";
  const hoodie = kind === "kapuzenpulli";
  const open = isOpen(kind);
  // Ohne Knopfleiste muss der Kopf durch: Kapuze und Stehkragen brauchen einen weiteren Ausschnitt als ein Bündchen
  const wider = jacke ? 1 : hemd ? 0.4 : x.neck === "kapuze" ? 2 : x.neck === "stehkragen" ? 1 : 0;
  const W = (m.brust + m.weite) / 4; // Viertel-Brustweite inkl. Zugabe
  const Wh = (Math.max(m.brust, m.huefte) + m.weite + m.hueftzugabe) / 4; // Weite am Saum
  const nw = m.hals / 6 + 0.5 + wider; // halbe Halsausschnittbreite
  const bnd = 2; // Tiefe Halsausschnitt hinten
  const fnd = m.hals / 6 + 2 + wider; // Tiefe Halsausschnitt vorne
  const sx = Math.max(nw + 6, Math.min(m.schulter / 2, W - 1)); // Schulterpunkt (halbe Schulterbreite)
  const sy = 4; // Schulterneigung
  const ad = Math.max(sy + 12, (m.brust + m.weite) / 8 + 9); // Armlochtiefe
  const L = Math.max(ad + 10, m.laenge - (x.hem === "ohne" ? 0 : m.bundhoehe));
  const tail = hemd && x.hem === "ohne" ? Math.min(6, (L - ad) * 0.3) : 0; // Hemdsaum: seitlich kürzer, in der Mitte länger
  const hemSide: Seg = { p: [Wh, L - tail], ho: tail ? [-Wh * 0.35, 0] : undefined };
  const hemMid: Seg = { p: [0, L], hi: tail ? [Wh * 0.45, 0] : undefined };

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
    hemSide,
    hemMid,
  ];
  const frontNeck: [Seg, Seg] = [
    { p: [0, fnd], ho: [nw * 0.6, 0] },
    { p: [nw, 0], hi: [-nw * 0.05, fnd * 0.55] },
  ];
  const frontHalf: Seg[] = [frontNeck[0], frontNeck[1], armholeFront[0], armholeFront[1], hemSide, hemMid];

  const pieces: Piece[] = [];
  const grainBody: [V, V] = [
    [0, ad - 2],
    [0, L - 8],
  ];

  const ov = jacke ? 2.5 : hemd ? 1.75 : 0; // Übertritt für Knöpfe
  if (open) {
    const edge = hemd ? ov * 3 : ov; // beim Hemd ist die Knopfleiste angeschnitten und wird nach innen umgebügelt
    const front: Seg[] = [{ p: [-edge, fnd] }, ...frontHalf.slice(0, 5), { p: [-edge, L], hi: hemMid.hi }];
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
            [0, L - tail / 6],
          ],
          label: "vordere Mitte",
        },
        ...(hemd
          ? [
              {
                pts: [
                  [-ov, fnd],
                  [-ov, L - tail / 6],
                ] as V[],
                label: "Umbruch Knopfleiste",
              },
            ]
          : []),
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
  const ease = { tshirt: 5, pulli: 7, kapuzenpulli: 9, hemd: 7, jacke: 9 }[kind];
  const minHalf = (m.oberarm + ease) / 2;
  const diag = AH / 2;
  let ch = AH * (jacke ? 0.33 : 0.3); // Armkugelhöhe
  let hw = Math.sqrt(Math.max(0, diag * diag - ch * ch));
  if (hw < minHalf) {
    hw = minHalf;
    ch = Math.sqrt(Math.max(16, diag * diag - hw * hw));
  }
  const long = kind !== "tshirt";
  // Mit Bund endet der Jackenärmel am Handgelenk, sonst säße der enge Bund auf der Hand
  const extraLen = jacke ? (x.cuff === "ohne" ? 2 : 0) : hoodie || hemd ? 1 : 0;
  const sleeveLen =
    (long ? m.armlaenge + extraLen : m.aermel) - (x.cuff === "ohne" ? 0 : m.aermelbundhoehe);
  const hemWidth = m.handgelenk + (jacke ? 13 : hoodie ? 11 : hemd ? 10 : 9);
  const hemHalf = long ? Math.min(hw, hemWidth / 2) : hw - 2;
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
      ...(x.cuff === "fest"
        ? [
            {
              pts: [
                [-hemHalf / 2, Math.max(sleeveLen, ch + 2)],
                [-hemHalf / 2, Math.max(sleeveLen, ch + 2) - 10],
              ] as V[],
              label: "Schlitz",
            },
          ]
        : []),
    ],
    label: [0, ch + Math.min(8, (sleeveLen - ch) / 2)],
  });

  const neckline = {
    back: curveLength(backHalf[0], backHalf[1]),
    front: curveLength(frontNeck[0], frontNeck[1]),
    overlap: ov,
    open,
  };
  const [back, front] = pieces;
  pieces.push(...neckPieces(x.neck, neckline, m.kopf));
  /** Bundweite: am Körper anliegend oder selbst gewählt, aber nie weiter als der Stoff darüber */
  const bandWidth = (fit: BandFit, snug: number, own: number, cloth: number) => Math.round(Math.min(fit === "eigen" ? own : snug, cloth) * 10) / 10;
  // Ein kurzes Oberteil endet über der Hüfte, dort ist der Körper schmaler. Die Taille wird hier nicht gemessen, deshalb geschätzt.
  const toHip = Math.min(1, Math.max(0, (m.laenge - m.bundhoehe / 2 - 38) / 17));
  const below = m.huefte * (0.85 + 0.15 * toHip);
  const arm = long ? m.handgelenk : m.oberarm;
  pieces.push(
    ...cuffBand(x.cuff, {
      width: bandWidth(x.cuffFit, x.cuff === "dehnbar" ? arm + 1 : arm + 2, m.aermelbundweite, 2 * hemHalf),
      height: m.aermelbundhoehe,
      overlap: 2.5,
    }),
  );
  pieces.push(...hemBand(x.hem, { width: bandWidth(x.hemFit, x.hem === "dehnbar" ? below * 0.95 : below + 2, m.bundweite, 4 * Wh), height: m.bundhoehe, overlap: 2 * ov }));
  pieces.push(...topPockets(x.pockets, front, back, { W, Wh, ad, L: L - tail, open }));
  return pieces;
}

// ---------- Hose ----------

const BUND = 4; // fertige Höhe des Hosenbunds

function draftTrousers(m: Measures, x: Extras): Piece[] {
  const H = m.huefte;
  // Gemessen wird ab der Taille, die Hose beginnt aber erst an der Bundnaht: um „drop“ tiefer
  const waistToHip = (m.leibhoehe * 2) / 3;
  const drop = Math.min(m.bundtiefe + BUND, waistToHip - 4);
  // Umfang in der Mitte des Bundes: Unter der Taille wird der Körper anfangs schneller weiter als zur Hüfte hin
  const T = m.taille + (H - m.taille) * Math.min(1, (1.5 * Math.max(0, drop - BUND / 2)) / waistToHip);
  const rise = m.leibhoehe - drop;
  const len = Math.max(rise + 10, m.seitenlaenge - drop);
  const yh = waistToHip - drop; // Hüftlinie
  const part = yh / waistToHip;
  const yk = rise + (len - rise) / 2 - 5; // Kniehöhe
  const short = len < yk + 5;

  // Vorderhose: Seitennaht links, vordere Mitte rechts
  const fh = (H + m.weite) / 4 - 1;
  const fext = H / 16;
  const fc = (fh + fext) / 2; // Bügelfalte
  const fhem = m.saumweite / 2 - 1;
  const fknee = fhem + 2;
  const fwaist = (T + 2) / 4 - 1;
  const fsw = Math.max(0, fh - part - fwaist);

  const front: Seg[] = [
    { p: [fsw, 0] },
    { p: [fh - part, 0] },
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
  const up = 1.5 + part;
  const lean = (3.5 * (yh + up)) / (waistToHip + 2.5);
  const cbw: V = [bh - lean, -up]; // hintere Mitte an der Bundnaht
  const bwaist = (T + 2) / 4 + 1;
  const bsw = Math.max(0, cbw[0] - Math.sqrt(Math.max(0, bwaist * bwaist - up * up)));
  const slant = Math.hypot(lean, yh + up);
  const k = ((yb - yh) * 0.6) / slant;

  const back: Seg[] = [
    { p: [bsw, 0], hi: [-bsw * 0.2, yh * 0.35] },
    { p: cbw },
    { p: [bh, yh], ho: [lean * k, (yh + up) * k] },
    { p: [bh + bext, yb], hi: [-bext * 0.55, -0.3], ho: [-0.5, (yk - yb) * 0.3] },
    ...(short ? [] : [{ p: [bc + bknee / 2, yk], hi: [0.3, -(yk - yb) * 0.3] } as Seg]),
    { p: [bc + bhem / 2, len] },
    { p: [bc - bhem / 2, len] },
    ...(short ? [] : [{ p: [bc - bknee / 2, yk], ho: [0, -(yk - yh) * 0.4] } as Seg]),
    { p: [0, yh], hi: [0, (yk - yh) * 0.3], ho: [0, -yh * 0.4] },
  ];

  const bund = Math.round((T + 2 + 3) * 10) / 10;
  const pieces: Piece[] = [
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
      outline: rect(bund, 2 * BUND),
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
  if (x.pleats !== "ohne") {
    // Zu viel Mehrweite würde die Seitennaht so schräg machen, dass sie nicht mehr an die Hinterhose passt
    const end = short ? len : yk;
    for (let n = Number(x.pleats), depth = m.faltentiefe; !addPleats(pieces[0], { ...m, faltentiefe: depth }, x, n, fc, end); ) {
      if (n > 1) n--;
      else depth -= 0.25;
    }
  }
  if (x.crease) {
    // Die Falte läuft in die Bügelfalte, deshalb beginnt die Linie erst darunter
    addCrease(pieces[0], fc, x.pleats === "ohne" ? 0 : Math.min(rise, m.faltennaht + 6), len);
    addCrease(pieces[1], bc, yb, len);
  }
  pieces.push(...trouserPockets(x.pockets, pieces[0], pieces[1], bh, rise));
  return pieces;
}

/**
 * Legt Bundfalten in die Vorderhose: Mehrweite einfügen, Seitennaht angleichen, Faltlinien einzeichnen.
 * Gibt false zurück und lässt das Teil unverändert, wenn die Falten nicht hineinpassen.
 */
function addPleats(piece: Piece, m: Measures, x: Extras, count: number, center: number, end: number): boolean {
  const o = piece.outline.map((s) => ({ ...s }));
  const [side, mid] = o;
  const pleats: Pleats = {
    at: placePleats(count, center - m.faltenlage, m.faltenabstand, m.faltentiefe, x.pleatDirection, side.p[0], mid.p[0]),
    depth: m.faltentiefe,
    direction: x.pleatDirection,
    sewn: m.faltennaht,
    end,
  };
  // Flachere Falten lohnen sich nicht: dann lieber gar keine
  if (m.faltentiefe < 0.5) {
    piece.pleats = { ...pleats, at: [] };
    return true;
  }
  if (!pleats.at.length) return false;

  const last = o.length - 1; // Hüfte an der Seitennaht, davor liegt das Knie (bei kurzen Hosen der Saum)
  const seam = () => curveLength(o[last - 1], o[last]) + curveLength(o[last], side);
  const seamLength = seam();
  const waist = Math.hypot(mid.p[0] - side.p[0], mid.p[1] - side.p[1]) + pleatShift(pleats, 0);

  const move = (s: Seg): Seg => {
    const d = pleatShift(pleats, s.p[1]);
    const handle = (h?: V): V | undefined => h && [h[0] - pleatShift(pleats, s.p[1] + h[1]) + d, h[1]];
    return { p: [s.p[0] - d, s.p[1]], hi: handle(s.hi), ho: handle(s.ho) };
  };
  Object.assign(o[last], move(o[last]));
  side.hi = move(side).hi;
  // Der Punkt an der Taille rückt so hoch, dass die Seitennaht weiter genau an die Hinterhose passt
  const put = (y: number) => (side.p = [mid.p[0] - Math.sqrt(waist ** 2 - (y - mid.p[1]) ** 2), y]);
  let [high, low] = [-6, 6];
  for (let i = 0; i < 40; i++) {
    const y = (high + low) / 2;
    put(y);
    if (seam() > seamLength) high = y;
    else low = y;
  }

  if (Math.abs(side.p[1]) > 3) return false;
  piece.outline = o;
  piece.pleats = pleats;

  const marks = (piece.marks ??= []);
  const bottom = Math.max(5, m.faltennaht + 3);
  const line = (at: (y: number) => number, label?: string) =>
    marks.push({ pts: Array.from({ length: 7 }, (_, i): V => [at((bottom * i) / 6), (bottom * i) / 6]), label });
  const arrow = (from: number, to: number, y: number) => {
    const d = Math.sign(to - from) * Math.min(0.5, Math.abs(to - from) / 2);
    marks.push({ pts: [[from, y], [to, y], [to - d, y - 0.4], [to, y], [to - d, y + 0.4]] });
  };
  pleats.at.forEach((_, i) => {
    const at = (y: number) => pleatLines(pleats, i, y);
    line((y) => at(y).left);
    line((y) => at(y).right, "Falte");
    const { left, right } = at(1);
    if (pleats.direction === "keller") {
      line((y) => (at(y).left + at(y).right) / 2);
      arrow(left, (left + right) / 2, 1);
      arrow(right, (left + right) / 2, 1);
    } else if (pleats.direction === "seite") arrow(right, left, 1);
    else arrow(left, right, 1);
    // Querstrich: bis hier zunähen
    if (m.faltennaht > 0) {
      const e = at(m.faltennaht);
      marks.push({ pts: [[e.left, m.faltennaht], [e.right, m.faltennaht]] });
    }
  });
  return true;
}

function addCrease(piece: Piece, x: number, from: number, to: number) {
  piece.crease = x;
  (piece.marks ??= []).push({ pts: [[x, from], [x, to]], label: "Bügelfalte" });
  piece.grain = piece.grain.map(([gx, y]): V => [gx + 3.5, y]) as [V, V]; // neben die Bügelfalte
}
