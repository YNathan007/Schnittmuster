import type { Body, BodyParams } from "./body";
import { trouserSeat } from "./cloth";
import type { Fabric } from "./fabric";
import { pleatShift } from "../pleats";
import { kimonoPit, lengthOf, trouserWaist, widthAt, type Band, type Pattern } from "./pattern";

export interface FitRow {
  label: string;
  body: number;
  garment: number;
  verdict: "zu eng" | "liegt an" | "knapp" | "passt" | "weit";
}

/** Vergleicht die Weite des fertigen Kleidungsstücks mit dem Körper. */
export function fitRows(p: Pattern, b: BodyParams, body: Body, fabric: Fabric): FitRow[] {
  const rows: FitRow[] = [];
  const { marks } = body;
  const add = (label: string, body: number, width: number, wide: number, dehnung = fabric.dehnung) => {
    const air = width - body;
    const verdict =
      air < 0
        ? body <= width * (1 + (dehnung / 100) * 0.6) // gedehnt, aber noch bequem
          ? "liegt an"
          : "zu eng"
        : air < 1.5
          ? "knapp"
          : air <= wide
            ? "passt"
            : "weit";
    rows.push({ label, body, garment: width, verdict });
  };
  const { front, back, band } = p;

  if (p.kind === "hose") {
    const rise = front[2][0][1];
    const pair = (y: number) => widthAt(front, y) + widthAt(back, y);
    // Der Bund sitzt oft tiefer als die Taille, deshalb dort messen, wo seine Mitte liegt
    add("Bund", body.girth(Math.min(marks.waistY, trouserSeat(p, body) + (band?.height ?? 0) / 2)), band?.length ?? trouserWaist(p), 5);
    const yh = (rise * 2) / 3;
    const pleated = p.pleats ? 2 * pleatShift(p.pleats, yh) : 0; // Bundfalten machen die Hüfte mit Absicht weiter
    add("Hüfte", b.huefte, 2 * pair(yh), 14 + pleated);
    if (Math.min(front[3][0][1], back[3][0][1]) > rise + 5) add("Oberschenkel", b.oberschenkel, pair(rise + 5), 16 + (p.pleats ? pleatShift(p.pleats, rise + 5) : 0));
    return rows;
  }

  if (p.kind === "rock") {
    const around = (i: number) => [front, back].reduce((s, o) => s + lengthOf(o[i]) + lengthOf(o[5 - i]), 0);
    add("Taille", b.taille, band?.length ?? around(0), 5);
    const down = marks.waistY - marks.hipY;
    const length = lengthOf(front[1]);
    if (length > down) {
      // Bei gebogenem Bund (Tellerrock) wächst die Weite gleichmäßig bis zum Saum
      const chord = Math.hypot(front[0][0][0] - front[0][front[0].length - 1][0], front[0][0][1] - front[0][front[0].length - 1][1]);
      const curved = chord / lengthOf(front[0]) < 0.97;
      add("Hüfte", b.huefte, curved ? around(0) + ((around(2) - around(0)) * down) / length : widthAt(front, down) + widthAt(back, down), 22);
    }
    return rows;
  }

  const around = (y: number) => widthAt(back, y) + widthAt(front, y) * (p.split ? 2 : 1);
  const pits = [kimonoPit(back), p.split ? null : kimonoPit(front)];
  const chest = (pits[0] ?? back[3][0])[1] + 0.05;
  const hem = back[4][0][1];
  add("Brust", b.brust, pits[0] && pits[1] ? 2 * (pits[0][0] + pits[1][0]) : around(chest), 22);
  for (const [label, body, y] of [
    ["Taille", b.taille, marks.neckY - marks.waistY],
    ["Hüfte", b.huefte, marks.neckY - marks.hipY],
  ] as const)
    if (y > chest && y < hem) add(label, body, around(y), label === "Taille" ? 40 : 22);
  if (p.sleeve) add("Oberarm", b.oberarm, p.sleeve[1][0][0] - p.sleeve[5][0][0], 16);
  const give = (band: Band) => (band.stretch ? 50 : 0); // Bündchenstoff gibt viel nach, ein fester Bund gar nicht
  if (p.hemBand) {
    // Körperweite dort, wo der Bund sitzt: zwischen Taille und Hüfte, darunter gilt die Hüfte
    const down = (marks.waistY - (marks.neckY - hem - p.hemBand.height)) / (marks.waistY - marks.hipY);
    if (down > 0) add("Bund unten", b.taille + (b.huefte - b.taille) * Math.min(1, down), p.hemBand.length, 12, give(p.hemBand));
  }
  if (p.cuff && p.sleeve && p.sleeve[2][0][1] + p.cuff.height > b.armlaenge - 6)
    add("Bund am Ärmel", b.handgelenk, p.cuff.length, 8, give(p.cuff));
  return rows;
}
