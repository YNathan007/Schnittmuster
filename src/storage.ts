import paper from "paper";
import { MM_PER_CM } from "./grid";

/**
 * Eigenes, einfaches Dateiformat (JSON). Alle Werte in cm.
 * Jeder Punkt: [x, y, anfasserEinX, anfasserEinY, anfasserAusX, anfasserAusY]
 */
interface PatternFile {
  format: "schnittmuster";
  version: 1;
  einheit: "cm";
  linien: { geschlossen: boolean; punkte: number[][] }[];
}

const r = (v: number) => Math.round((v / MM_PER_CM) * 1000) / 1000;

export function toJson(layer: paper.Layer): string {
  const data: PatternFile = {
    format: "schnittmuster",
    version: 1,
    einheit: "cm",
    linien: layer.children
      .filter((c): c is paper.Path => c instanceof paper.Path)
      .map((path) => ({
        geschlossen: path.closed,
        punkte: path.segments.map((s) => [
          r(s.point.x),
          r(s.point.y),
          r(s.handleIn.x),
          r(s.handleIn.y),
          r(s.handleOut.x),
          r(s.handleOut.y),
        ]),
      })),
  };
  return JSON.stringify(data, null, 1);
}

export function fromJson(layer: paper.Layer, text: string) {
  const data = JSON.parse(text) as PatternFile;
  if (data.format !== "schnittmuster" || !Array.isArray(data.linien)) throw new Error("Unbekanntes Format");
  layer.removeChildren();
  const k = MM_PER_CM;
  for (const linie of data.linien) {
    const path = new paper.Path({ parent: layer, closed: false });
    for (const [x, y, ix, iy, ox, oy] of linie.punkte) {
      path.add(new paper.Segment(new paper.Point(x * k, y * k), new paper.Point(ix * k, iy * k), new paper.Point(ox * k, oy * k)));
    }
    path.closed = !!linie.geschlossen;
  }
}

/** SVG im Maßstab 1:1 (Breite/Höhe in cm), z. B. zum Ausdrucken oder für andere Programme. */
export function exportSvg(paths: paper.Path[]): string {
  const margin = 10; // 1 cm Rand
  let bounds = paths[0].bounds;
  for (const p of paths) bounds = bounds.unite(p.bounds);
  bounds = bounds.expand(margin * 2);
  const parts = paths.map((p) => {
    const clone = p.clone({ insert: false }) as paper.Path;
    clone.translate(new paper.Point(-bounds.left, -bounds.top));
    return `  <path d="${clone.pathData}" fill="none" stroke="#000" stroke-width="0.5"/>`;
  });
  const w = bounds.width / MM_PER_CM;
  const h = bounds.height / MM_PER_CM;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}cm" height="${h.toFixed(2)}cm" viewBox="0 0 ${bounds.width.toFixed(2)} ${bounds.height.toFixed(2)}">`,
    ...parts,
    `</svg>`,
    ``,
  ].join("\n");
}
