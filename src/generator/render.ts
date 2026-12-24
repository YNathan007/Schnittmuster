import paper from "paper";
import { MM_PER_CM } from "../grid";
import { seamOutline, setAllowance } from "../seam";
import type { Role } from "../body/drawn";
import type { PartData } from "../dress";
import { setPart, toJson } from "../storage";
import type { Piece, Seg, V } from "./garments";

const GAP = 50; // 5 cm Abstand zwischen den Teilen (in mm)
const MARGIN = 15;

/** Ein Schnittteil, fertig als Paper.js-Pfade in mm und an seinen Platz geschoben. */
interface Placed {
  piece: Piece;
  seam: paper.Path; // Nählinie
  cut: paper.PathItem | null; // Schnittkante (mit Nahtzugabe)
  grain: paper.Path;
  marks: { path: paper.Path; label?: string }[];
  label: paper.Point;
}

const pt = ([x, y]: V) => new paper.Point(x * MM_PER_CM, y * MM_PER_CM);

function toPath(segs: Seg[], closed: boolean): paper.Path {
  return new paper.Path({
    segments: segs.map(
      (s) => new paper.Segment(pt(s.p), s.hi ? pt(s.hi) : (null as any), s.ho ? pt(s.ho) : (null as any)),
    ),
    closed,
    insert: false,
  });
}

/** Wandelt die Teile in Pfade um und legt sie nebeneinander. */
export function layout(pieces: Piece[], allowanceCm: number): Placed[] {
  const allowance = allowanceCm * MM_PER_CM;
  let x = 0;
  return pieces.map((piece) => {
    const seam = toPath(piece.outline, true);
    // Kontur immer im Uhrzeigersinn, damit die Nahtzugabe nach außen geht
    if (seam.area < 0) seam.reverse();
    const cut = seamOutline(seam, allowance);
    const grain = toPath(piece.grain.map((p) => ({ p })), false);
    const marks = (piece.marks ?? []).map((mk) => ({ path: toPath(mk.pts.map((p) => ({ p })), false), label: mk.label }));
    const label = pt(piece.label);

    const b = (cut ?? seam).bounds;
    const shift = new paper.Point(x - b.left, -b.top);
    for (const item of [seam, cut, grain, ...marks.map((m) => m.path)]) item?.translate(shift);
    x += b.width + GAP;
    return { piece, seam, cut, grain, marks, label: label.add(shift) };
  });
}

const f = (n: number) => n.toFixed(2);

function arrow(path: paper.Path): string {
  const a = path.firstSegment.point;
  const b = path.lastSegment.point;
  const dir = b.subtract(a).normalize(12);
  const side = dir.rotate(90, new paper.Point(0, 0)).multiply(0.5);
  const head = (tip: paper.Point, d: paper.Point) => {
    const p1 = tip.subtract(d).add(side);
    const p2 = tip.subtract(d).subtract(side);
    return `M${f(p1.x)} ${f(p1.y)}L${f(tip.x)} ${f(tip.y)}L${f(p2.x)} ${f(p2.y)}`;
  };
  return `<path d="M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}${head(b, dir)}${head(a, dir.multiply(-1))}" class="grain" fill="none" stroke="#2b6cb0" stroke-width="0.6"/>`;
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

/**
 * Ganzes Schnittmuster als SVG im Maßstab 1:1 (Breite und Höhe in cm).
 * Enthält ein 10-cm-Kontrollquadrat, um nach dem Drucken den Maßstab zu prüfen.
 */
export function toSvg(placed: Placed[], title: string): string {
  let bounds: paper.Rectangle | null = null;
  for (const p of placed) {
    const b = (p.cut ?? p.seam).bounds;
    bounds = bounds ? bounds.unite(b) : b;
  }
  if (!bounds) return "";
  // Platz für Titel und Kontrollquadrat oben
  const top = -160;
  const area = new paper.Rectangle(
    new paper.Point(bounds.left - MARGIN, top - MARGIN),
    new paper.Point(Math.max(bounds.right, 200) + MARGIN, bounds.bottom + MARGIN),
  );
  const parts: string[] = [];
  parts.push(`<text x="0" y="${top + 12}" font-size="14" font-weight="bold">${esc(title)}</text>`);
  parts.push(`<rect x="0" y="${top + 30}" width="100" height="100" fill="none" stroke="#000" stroke-width="0.4"/>`);
  parts.push(
    `<text x="50" y="${top + 80}" font-size="10" text-anchor="middle">10 × 10 cm</text>` +
      `<text x="50" y="${top + 92}" font-size="7" text-anchor="middle">Kontrollquadrat</text>`,
  );

  for (const p of placed) {
    if (p.cut) parts.push(`<path class="cut" d="${p.cut.pathData}" fill="#fffaf0" stroke="#c05621" stroke-width="0.6"/>`);
    parts.push(
      p.cut
        ? `<path class="seam" d="${p.seam.pathData}" fill="none" stroke="#222" stroke-width="0.4" stroke-dasharray="4 2"/>`
        : `<path class="cut" d="${p.seam.pathData}" fill="#fffaf0" stroke="#222" stroke-width="0.6"/>`,
    );
    for (const mk of p.marks) {
      parts.push(`<path class="mark" d="${mk.path.pathData}" fill="none" stroke="#888" stroke-width="0.3" stroke-dasharray="1.5 1.5"/>`);
      if (mk.label) {
        const a = mk.path.firstSegment.point;
        const b = mk.path.lastSegment.point;
        const mid = a.add(b).divide(2);
        const vertical = Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
        parts.push(
          `<text x="${f(mid.x)}" y="${f(mid.y)}" font-size="8" fill="#666" text-anchor="middle" ${
            vertical ? `transform="rotate(-90 ${f(mid.x)} ${f(mid.y)}) translate(0 -2.5)"` : `dy="-2.5"`
          }>${esc(mk.label)}</text>`,
        );
      }
    }
    parts.push(arrow(p.grain));
    const { x, y } = p.label;
    if (p.piece.small) {
      parts.push(`<text x="${f(x)}" y="${f(y)}" font-size="9" text-anchor="middle"><tspan font-weight="bold">${esc(p.piece.name)}</tspan> · ${esc(p.piece.cut)}</text>`);
      continue;
    }
    parts.push(
      `<text x="${f(x)}" y="${f(y)}" font-size="22" font-weight="bold" text-anchor="middle">${esc(p.piece.name)}</text>` +
        `<text x="${f(x)}" y="${f(y + 16)}" font-size="11" text-anchor="middle">${esc(p.piece.cut)}</text>`,
    );
  }
  const w = area.width / MM_PER_CM;
  const h = area.height / MM_PER_CM;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}cm" height="${f(h)}cm" viewBox="${f(area.left)} ${f(area.top)} ${f(area.width)} ${f(area.height)}" font-family="sans-serif">`,
    ...parts.map((s) => "  " + s),
    `</svg>`,
    ``,
  ].join("\n");
}

/** Damit der Editor beim Anziehen weiß, welches Teil was ist */
const TEIL: Record<string, Role> = {
  Rücken: "ruecken",
  Vorderteil: "vorderteil",
  Ärmel: "aermel",
  Vorderhose: "hosevorne",
  Hinterhose: "hosehinten",
  Bund: "bund",
  Halsbündchen: "halsbuendchen",
  Saumbündchen: "saumbund",
  Saumbund: "saumbund",
  Ärmelbündchen: "aermelbund",
  Manschette: "aermelbund",
};

/** Falten für das Anziehen im Editor, gemessen von der linken Kante des Teils und vom Seitenpunkt an der Taille */
function foldData({ outline, pleats, crease }: Piece): PartData {
  const left = toPath(outline, true).bounds.left / MM_PER_CM;
  const top = outline[0].p[1];
  return {
    ...(pleats?.at.length ? { falten: { ...pleats, at: pleats.at.map((x) => x - left), sewn: pleats.sewn - top, end: pleats.end - top } } : {}),
    ...(crease !== undefined ? { buegelfalte: crease - left } : {}),
  };
}

/** Dasselbe Muster im Dateiformat des Editors (.schnitt.json). */
export function toEditorJson(placed: Placed[], allowanceCm: number): string {
  const layer = new paper.Layer({ insert: false } as any);
  for (const p of placed) {
    const seam = p.seam.clone({ insert: false });
    setAllowance(seam, allowanceCm * MM_PER_CM);
    setPart(seam, {
      name: p.piece.name,
      count: parseInt(p.piece.cut, 10) || 1, // „2× gegengleich“ → 2
      mirrored: p.piece.cut.includes("gegengleich"),
      grain: "senkrecht",
    });
    const overlap = p.piece.overlap ?? (p.piece.name === "Bund" ? 3 : p.piece.name === "Vorderteil" ? Math.max(0, -p.piece.outline[0].p[0]) : 0);
    const anziehen: PartData = { teil: TEIL[p.piece.name] ?? "keins", ...(overlap ? { uebertritt: overlap } : {}), ...foldData(p.piece) };
    seam.data = { ...seam.data, anziehen };
    layer.addChild(seam);
    layer.addChild(p.grain.clone({ insert: false }));
    for (const mk of p.marks) layer.addChild(mk.path.clone({ insert: false }));
  }
  return toJson(layer);
}
