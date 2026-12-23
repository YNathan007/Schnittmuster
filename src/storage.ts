import paper from "paper";
import type { PartData } from "./dress";
import { addDart, addNotch, getDarts, getEdgeAllowance, getNotches, setEdgeAllowance } from "./edges";
import { MM_PER_CM } from "./grid";
import { markLines } from "./marks";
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
 * nahtzugabeKanten: abweichende Breiten in cm, Schlüssel = Kantennummer (Kante 0 läuft von Punkt 0 zu Punkt 1)
 * abnaeher, passzeichen: position = Lage auf der Kante von 0 (Anfang) bis 1 (Ende), breite und tiefe in cm
 * name, anzahl, gegengleich, fadenlauf: Angaben zum Zuschneiden (fehlen = 1 Stück, Fadenlauf senkrecht)
 * anziehen: Zuordnung zum Anziehen am 3D-Körper (siehe PartData in dress.ts)
 */
interface PatternFile {
  format: "schnittmuster";
  version: 1;
  einheit: "cm";
  linien: {
    geschlossen: boolean;
    nahtzugabe?: number;
    nahtzugabeKanten?: Record<string, number>;
    abnaeher?: { kante: number; position: number; breite: number; tiefe: number }[];
    passzeichen?: { kante: number; position: number; doppelt?: boolean }[];
    name?: string;
    anzahl?: number;
    gegengleich?: boolean;
    fadenlauf?: PartInfo["grain"];
    anziehen?: PartData;
    punkte: number[][];
  }[];
}

const r = (v: number) => Math.round((v / MM_PER_CM) * 1000) / 1000;

const r5 = (v: number) => Math.round(v * 100000) / 100000;

/** Angaben zu einzelnen Kanten, nur wenn es welche gibt. */
function edgeData(path: paper.Path) {
  if (!path.closed) return {};
  const widths: Record<string, number> = {};
  path.curves.forEach((_, i) => {
    const mm = getEdgeAllowance(path, i);
    if (mm !== null) widths[i] = r(mm);
  });
  const darts = getDarts(path).map((d) => ({
    kante: d.kante,
    position: r5(d.position),
    breite: r(d.breite),
    tiefe: r(d.tiefe),
  }));
  const notches = getNotches(path).map((n) => ({
    kante: n.kante,
    position: r5(n.position),
    ...(n.doppelt ? { doppelt: true } : {}),
  }));
  return {
    ...(Object.keys(widths).length ? { nahtzugabeKanten: widths } : {}),
    ...(darts.length ? { abnaeher: darts } : {}),
    ...(notches.length ? { passzeichen: notches } : {}),
  };
}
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
        ...edgeData(path),
        ...(path.closed && path.data?.teil ? partToFile(getPart(path)) : {}),
        ...(path.closed && path.data?.anziehen ? { anziehen: path.data.anziehen } : {}),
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
    if (linie.anziehen && typeof linie.anziehen === "object") path.data = { ...path.data, anziehen: linie.anziehen };
    if (typeof linie.nahtzugabe === "number") setAllowance(path, linie.nahtzugabe * k);
    if (typeof linie.anzahl === "number") {
      setPart(path, {
        name: typeof linie.name === "string" ? linie.name : undefined,
        count: Math.min(20, Math.max(0, Math.round(linie.anzahl))),
        mirrored: linie.gegengleich === true,
        grain: linie.fadenlauf === "waagerecht" || linie.fadenlauf === "egal" ? linie.fadenlauf : "senkrecht",
      });
    }
    if (!path.closed) continue;
    for (const [edge, width] of Object.entries(linie.nahtzugabeKanten ?? {})) setEdgeAllowance(path, Number(edge), width * k);
    for (const d of linie.abnaeher ?? []) addDart(path, { ...d, breite: d.breite * k, tiefe: d.tiefe * k });
    for (const n of linie.passzeichen ?? []) addNotch(path, { ...n });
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
    const marks = markLines(p);
    for (const item of marks.solid) items.push({ item, style: 'fill="none" stroke="#000" stroke-width="0.4"' });
    for (const item of marks.dashed) {
      items.push({ item, style: 'fill="none" stroke="#000" stroke-width="0.2" stroke-dasharray="1.5 1.5"' });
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
