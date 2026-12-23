import type { GarmentId, Measures, Piece } from "../generator/garments";
import type { BodyParams, Landmarks } from "./body";
import { widthAt } from "./cloth";

export interface FitRow {
  label: string;
  body: number;
  garment: number;
  verdict: "zu eng" | "knapp" | "passt" | "weit";
}

/** Vergleicht die Weite des fertigen Kleidungsstücks mit dem Körper. */
export function fitRows(garment: GarmentId, pieces: Piece[], m: Measures, b: BodyParams, marks: Landmarks): FitRow[] {
  const piece = (name: string) => pieces.find((p) => p.name === name)!;
  const rows: FitRow[] = [];
  const add = (label: string, body: number, width: number, wide: number) => {
    const air = width - body;
    rows.push({ label, body, garment: width, verdict: air < 0 ? "zu eng" : air < 1.5 ? "knapp" : air <= wide ? "passt" : "weit" });
  };

  if (garment === "hose") {
    const f = piece("Vorderhose");
    const h = piece("Hinterhose");
    const pair = (y: number) => widthAt(f, y) + widthAt(h, y);
    add("Taille", b.taille, piece("Bund").outline[2].p[0] - 3, 5); // 3 cm Übertritt am Bund
    add("Hüfte", b.huefte, 2 * pair((m.leibhoehe * 2) / 3), 14);
    if (f.outline[4].p[1] > m.leibhoehe + 5) add("Oberschenkel", b.oberschenkel, pair(m.leibhoehe + 5), 16);
    return rows;
  }

  const back = piece("Rücken");
  const front = piece("Vorderteil");
  const around = (y: number) =>
    widthAt(back, y) + (garment === "jacke" ? 2 * (widthAt(front, y) + front.outline[0].p[0]) : widthAt(front, y));
  const chest = back.outline[3].p[1];
  const hem = back.outline[4].p[1];
  add("Brust", b.brust, around(chest), 22);
  for (const [label, body, y] of [
    ["Taille", b.taille, marks.neckY - marks.waistY],
    ["Hüfte", b.huefte, marks.neckY - marks.hipY],
  ] as const)
    if (y > chest && y < hem) add(label, body, around(y), label === "Taille" ? 40 : 22);
  const sleeve = piece("Ärmel");
  add("Oberarm", b.oberarm, 2 * sleeve.outline[1].p[0], 16);
  return rows;
}
