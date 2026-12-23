import paper from "paper";
import { MM_PER_CM } from "./grid";
import { getAllowance, seamOutline, setAllowance } from "./seam";

/** Angaben zum Zuschneiden einer geschlossenen Form (für den Stoffverbrauch). */
export interface PartInfo {
  name?: string;
  count: number;
  /** Jedes zweite Stück gespiegelt zuschneiden („gegengleich“) */
  mirrored: boolean;
  /** Richtung des Fadenlaufs in der Zeichnung */
  grain: "senkrecht" | "waagerecht" | "egal";
}

export function getPart(path: paper.Path): PartInfo {
  return { count: 1, mirrored: false, grain: "senkrecht", ...path.data?.teil };
}

export function setPart(path: paper.Path, info: PartInfo) {
  path.data = { ...path.data, teil: info };
}

/**
 * Eigenes, einfaches Dateiformat (JSON). Alle Werte in cm.
 * Jeder Punkt: [x, y, anfasserEinX, anfasserEinY, anfasserAusX, anfasserAusY]
 * nahtzugabe: Breite der Nahtzugabe in cm (nur bei geschlossenen Formen, fehlt = keine)
 * name, anzahl, gegengleich, fadenlauf: Angaben zum Zuschneiden (fehlen = 1 Stück, Fadenlauf senkrecht)
 */
interface PatternFile {
  format: "schnittmuster";
  version: 1;
  einheit: "cm";
  linien: {
    geschlossen: boolean;
    nahtzugabe?: number;
    name?: string;
    anzahl?: number;
    gegengleich?: boolean;
    fadenlauf?: PartInfo["grain"];
    punkte: number[][];
  }[];
}

const r = (v: number) => Math.round((v / MM_PER_CM) * 1000) / 1000;

const partToFile = (p: PartInfo) => ({ name: p.name, anzahl: p.count, gegengleich: p.mirrored, fadenlauf: p.grain });

export function toJson(layer: paper.Layer): string {
  const data: PatternFile = {
    format: "schnittmuster",
    version: 1,
    einheit: "cm",
    linien: layer.children
      .filter((c): c is paper.Path => c instanceof paper.Path)
      .map((path) => ({
        geschlossen: path.closed,
        ...(path.closed && getAllowance(path) ? { nahtzugabe: r(getAllowance(path)) } : {}),
        ...(path.closed && path.data?.teil ? partToFile(getPart(path)) : {}),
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
    if (typeof linie.nahtzugabe === "number") setAllowance(path, linie.nahtzugabe * k);
    if (typeof linie.anzahl === "number") {
      setPart(path, {
        name: typeof linie.name === "string" ? linie.name : undefined,
        count: Math.min(20, Math.max(0, Math.round(linie.anzahl))),
        mirrored: linie.gegengleich === true,
        grain: linie.fadenlauf === "waagerecht" || linie.fadenlauf === "egal" ? linie.fadenlauf : "senkrecht",
      });
    }
  }
}

/**
 * SVG im Maßstab 1:1 (Breite/Höhe in cm), z. B. zum Ausdrucken oder für andere Programme.
 * Hat eine Form eine Nahtzugabe, ist die Schnittkante durchgezogen und die Nählinie gestrichelt.
 */
export function exportSvg(paths: paper.Path[]): string {
  const margin = 10; // 1 cm Rand
  const items: { item: paper.PathItem; style: string }[] = [];
  for (const p of paths) {
    const outline = seamOutline(p, getAllowance(p));
    if (outline) {
      items.push({ item: outline, style: 'fill="none" stroke="#000" stroke-width="0.5"' });
      items.push({ item: p, style: 'fill="none" stroke="#000" stroke-width="0.3" stroke-dasharray="3 2"' });
    } else {
      items.push({ item: p, style: 'fill="none" stroke="#000" stroke-width="0.5"' });
    }
  }
  let bounds = items[0].item.bounds;
  for (const { item } of items) bounds = bounds.unite(item.bounds);
  bounds = bounds.expand(margin * 2);
  const parts = items.map(({ item, style }) => {
    const clone = item.clone({ insert: false }) as paper.PathItem;
    clone.translate(new paper.Point(-bounds.left, -bounds.top));
    return `  <path d="${clone.pathData}" ${style}/>`;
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
