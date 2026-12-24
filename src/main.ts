import paper from "paper";
import { createDresser } from "./dress";
import {
  addDart,
  addNotch,
  getDarts,
  getEdgeAllowance,
  getNotches,
  insertPoint,
  removeMark,
  removePoint,
  setEdgeAllowance,
  type Dart,
  type Mark,
  type Notch,
} from "./edges";
import { saveJob } from "./fabric/handoff";
import { MM_PER_CM, drawGrid } from "./grid";
import { History } from "./history";
import { dartIntake, dartLines, dartShape, notchLines, notchPoint } from "./marks";
import { edgeAllowance, getAllowance, seamOutline, setAllowance } from "./seam";
import { exportSvg, fromJson, toJson } from "./storage";

// Zeichen-Einheit im Programm: 1 Einheit = 1 mm. Angezeigt wird in cm.
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
paper.setup(canvas);
paper.settings.handleSize = 8; // größere Punkte, leichter zu greifen
const { view, project } = paper;

const gridLayer = project.activeLayer;
const seamLayer = new paper.Layer();
const patternLayer = new paper.Layer();
const markLayer = new paper.Layer();
const labelLayer = new paper.Layer();
const uiLayer = new paper.Layer();
patternLayer.selectedColor = new paper.Color("#2b6cb0");

const LINE_COLOR = new paper.Color("#222");
const LINE_WIDTH_PX = 2;

// Anfangsansicht: 2 Pixel pro mm, Ursprung (0,0) oben links mit etwas Rand.
view.zoom = 2;
view.center = new paper.Point(view.viewSize.width / 4 - 20, view.viewSize.height / 4 - 20);

const snapBox = document.getElementById("snap") as HTMLInputElement;
const allowanceInput = document.getElementById("allowance") as HTMLInputElement;
const allowanceTarget = document.getElementById("allowance-target")!;
const hintEl = document.getElementById("hint")!;
const infoEl = document.getElementById("info")!;

const history = new History(() => toJson(patternLayer));

// ---------- Hilfsfunktionen ----------

function px(screenPixels: number): number {
  // Wandelt eine Bildschirm-Pixelgröße in Zeichen-Einheiten um (abhängig vom Zoom).
  return screenPixels / view.zoom;
}

function snap(p: paper.Point): paper.Point {
  if (!snapBox.checked) return p;
  const step = 5; // 5 mm = 0,5 cm
  return new paper.Point(Math.round(p.x / step) * step, Math.round(p.y / step) * step);
}

function cm(mm: number): string {
  return (mm / MM_PER_CM).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " cm";
}

function patternPaths(): paper.Path[] {
  return patternLayer.children.filter((c): c is paper.Path => c instanceof paper.Path);
}

function styleLines() {
  for (const path of patternPaths()) {
    path.strokeColor = LINE_COLOR;
    path.strokeWidth = px(LINE_WIDTH_PX);
    path.fillColor = path.closed ? new paper.Color(0.17, 0.42, 0.69, 0.06) : null;
  }
}

/** Standard-Nahtzugabe für neue Formen in mm (aus dem Eingabefeld). */
let defaultAllowance = 10;

function readAllowanceInput(): number | null {
  const v = parseFloat(allowanceInput.value.replace(",", "."));
  return Number.isFinite(v) && v >= 0 ? Math.round(v * MM_PER_CM * 10) / 10 : null;
}

function updateSeams() {
  seamLayer.removeChildren();
  for (const path of patternPaths()) {
    const outline = seamOutline(path, getAllowance(path));
    if (!outline) continue;
    // Fläche zwischen Nahtlinie und Schnittkante leicht einfärben
    const band = new paper.CompoundPath({
      children: [...(outline instanceof paper.CompoundPath ? outline.children : [outline]), path].map((c) => {
        const copy = (c as paper.Path).clone({ insert: false });
        copy.selected = false;
        return copy;
      }),
      fillRule: "evenodd",
      insert: false,
    });
    band.fillColor = new paper.Color(0.72, 0.25, 0.05, 0.08);
    band.strokeColor = null;
    seamLayer.addChild(band);
    outline.strokeColor = new paper.Color("#b7410e");
    outline.strokeWidth = px(1.5);
    outline.fillColor = null;
    seamLayer.addChild(outline);
  }
}

/** Beschriftung einer Kante: Länge, genähte Länge bei Abnähern und eigene Nahtzugabe. */
function edgeLabel(path: paper.Path, edge: number): string {
  const length = path.curves[edge].length;
  if (!path.closed) return cm(length);
  const intake = dartIntake(path, edge);
  const own = getEdgeAllowance(path, edge);
  return (
    cm(length) + (intake > 0 ? ` (genäht ${cm(length - intake)})` : "") + (own !== null ? ` · Nahtzugabe ${cm(own)}` : "")
  );
}

function updateLabels() {
  labelLayer.removeChildren();
  const fontSize = px(12);
  for (const path of patternPaths()) {
    for (const curve of path.curves) {
      if (curve.length < px(30)) continue; // zu kurz für eine lesbare Beschriftung
      const mid = curve.getPointAtTime(0.5);
      const normal = curve.getNormalAtTime(0.5);
      const label = new paper.PointText({
        point: mid,
        content: edgeLabel(path, curve.index),
        fontSize,
        fillColor: "#b7410e",
        justification: "center",
        parent: labelLayer,
      });
      // Beschriftung neben die Linie schieben, sodass sie die Linie nicht verdeckt
      const dist = Math.abs(normal.x) * (label.bounds.width / 2) + Math.abs(normal.y) * (label.bounds.height / 2) + px(6);
      label.position = mid.add(normal.multiply(dist));
      // weißer Hintergrund, damit die Zahl auf dem Raster lesbar bleibt
      const bg = new paper.Path.Rectangle({
        rectangle: label.bounds.expand(px(4), px(2)),
        fillColor: new paper.Color(1, 1, 1, 0.85),
        parent: labelLayer,
      });
      bg.insertBelow(label);
    }
  }
}

function updateInfo() {
  const sel = patternPaths().find((p) => p.selected);
  const selClosed = sel && sel.closed ? sel : null;
  allowanceTarget.textContent = selClosed ? "(ausgewählte Form)" : "(für neue Formen)";
  if (document.activeElement !== allowanceInput) {
    const mm = selClosed ? getAllowance(selClosed) : defaultAllowance;
    allowanceInput.value = String(mm / MM_PER_CM);
  }
  if (!sel) {
    const n = patternPaths().length;
    infoEl.textContent = n === 0 ? "Noch keine Linien" : `${n} Linie(n)`;
    return;
  }
  const kind = sel.closed ? "Geschlossene Form, Umfang" : "Linie, Länge";
  const nz = sel.closed ? ` · Nahtzugabe ${getAllowance(sel) ? cm(getAllowance(sel)) : "keine"}` : "";
  infoEl.textContent = `${kind}: ${cm(sel.length)} · ${sel.segments.length} Punkte${nz}`;
}

function refresh() {
  styleLines();
  updateSeams();
  updateMarks();
  updateLabels();
  updateInfo();
  updatePanel();
  drawGrid(gridLayer, view);
}

function deselectAll() {
  project.deselectAll();
  selectedSegment = null;
  selection = null;
}

// ---------- Kanten, Abnäher und Passzeichen ----------

type Selection =
  | { kind: "edge"; path: paper.Path; edge: number }
  | { kind: "dart"; path: paper.Path; mark: Dart }
  | { kind: "notch"; path: paper.Path; mark: Notch }
  | null;

let selection: Selection = null;

const MARK_COLOR = new paper.Color("#6b21a8");
const ACTIVE_COLOR = new paper.Color("#e67700");

function updateMarks() {
  markLayer.removeChildren();
  const draw = (item: paper.Path, active: boolean, width = 1.5) => {
    item.strokeColor = active ? ACTIVE_COLOR : MARK_COLOR;
    item.strokeWidth = px(active ? width + 1 : width);
    markLayer.addChild(item);
    return item;
  };
  const dot = (center: paper.Point, active: boolean) =>
    new paper.Path.Circle({ center, radius: px(4), fillColor: active ? ACTIVE_COLOR : MARK_COLOR, parent: markLayer });

  if (selection) {
    const { path } = selection;
    const edge = selection.kind === "edge" ? selection.edge : selection.mark.kante;
    const curve = path.curves[edge];
    if (selection.kind === "edge") {
      draw(new paper.Path({ segments: [curve.segment1, curve.segment2], insert: false }), true, 4).opacity = 0.6;
    } else {
      // Ecke, von der aus der Abstand gemessen wird
      new paper.Path.Circle({
        center: curve.point1,
        radius: px(9),
        strokeColor: ACTIVE_COLOR,
        strokeWidth: px(2.5),
        parent: markLayer,
      });
    }
  }
  for (const path of patternPaths()) {
    if (!path.closed) continue;
    for (const dart of getDarts(path)) {
      const active = selection?.kind === "dart" && selection.mark === dart;
      const lines = dartLines(path, dart);
      const shape = dartShape(path, dart);
      if (!lines || !shape) continue;
      draw(lines.legs, active);
      draw(lines.fold, active, 1).dashArray = [px(4), px(4)];
      for (const t of lines.ticks) draw(t, active);
      dot(shape.tip, active);
    }
    for (const notch of getNotches(path)) {
      const active = selection?.kind === "notch" && selection.mark === notch;
      for (const l of notchLines(path, notch)) draw(l, active, 2.5);
      const at = notchPoint(path, notch);
      if (at) dot(at, active);
    }
  }
}

type MarkHit = { path: paper.Path; kind: "dart" | "dart-tip" | "notch"; mark: Mark };

/** Sucht einen Abnäher oder ein Passzeichen unter der Maus. */
function hitMark(p: paper.Point): MarkHit | null {
  const near = px(8);
  for (const path of patternPaths()) {
    if (!path.closed) continue;
    for (const mark of getNotches(path)) {
      const at = notchPoint(path, mark);
      if (at && at.getDistance(p) < near) return { path, kind: "notch", mark };
      if (notchLines(path, mark).some((l) => l.getNearestPoint(p).getDistance(p) < px(5))) return { path, kind: "notch", mark };
    }
    for (const mark of getDarts(path)) {
      const shape = dartShape(path, mark);
      const lines = dartLines(path, mark);
      if (!shape || !lines) continue;
      if (shape.tip.getDistance(p) < near) return { path, kind: "dart-tip", mark };
      if ([lines.legs, lines.fold].some((l) => l.getNearestPoint(p).getDistance(p) < px(5))) return { path, kind: "dart", mark };
    }
  }
  return null;
}

function selectMark(hit: MarkHit) {
  deselectAll();
  selection =
    hit.kind === "notch"
      ? { kind: "notch", path: hit.path, mark: hit.mark as Notch }
      : { kind: "dart", path: hit.path, mark: hit.mark as Dart };
}

/** Schiebt ein Zeichen auf seiner Kante zu der Stelle, die der Maus am nächsten ist. */
function slideMark(path: paper.Path, mark: Mark, p: paper.Point) {
  const curve = path.curves[mark.kante];
  const near = curve.getNearestLocation(p);
  if (near) placeMark(path, mark, near.curveOffset);
}

/** Setzt den Abstand (mm) vom Anfang der Kante. Ein Abnäher bleibt ganz auf der Kante. */
function placeMark(path: paper.Path, mark: Mark, offset: number) {
  const length = path.curves[mark.kante].length;
  const room = "breite" in mark ? Math.min(mark.breite, length) / 2 : 0;
  mark.position = Math.min(Math.max(offset, room), length - room) / length;
}

/** Nächste Kante einer geschlossenen Form unter der Maus. */
function nearestEdge(p: paper.Point): { path: paper.Path; location: paper.CurveLocation } | null {
  let best: { path: paper.Path; location: paper.CurveLocation } | null = null;
  for (const path of patternPaths()) {
    if (!path.closed) continue;
    const location = path.getNearestLocation(p);
    if (location && location.distance < px(12) && (!best || location.distance < best.location.distance)) best = { path, location };
  }
  return best;
}

function deleteSelectedMark() {
  if (!selection || selection.kind === "edge") return;
  history.push();
  removeMark(selection.path, selection.mark);
  selection = null;
  refresh();
}

// Werkzeuge „Abnäher“ und „Passzeichen“: Klick auf eine Kante setzt das Zeichen, Ziehen verschiebt es.
const hover = new paper.Path.Circle({ center: [0, 0], radius: 1, fillColor: ACTIVE_COLOR, parent: uiLayer, visible: false });

function markTool(kind: "dart" | "notch"): paper.Tool {
  const tool = new paper.Tool();
  let active: MarkHit | null = null;
  let moved = false;
  let created = false;
  tool.onMouseMove = (e: paper.ToolEvent) => {
    const edge = hitMark(e.point) ? null : nearestEdge(e.point);
    hover.visible = !!edge;
    if (!edge) return;
    hover.scale(px(10) / hover.bounds.width);
    hover.position = edge.location.point;
  };
  tool.onMouseDown = (e: paper.ToolEvent) => {
    if ((e as any).event.button !== 0) return;
    hover.visible = false;
    moved = created = false;
    active = hitMark(e.point);
    if (!active) {
      const edge = nearestEdge(e.point);
      if (!edge) {
        deselectAll();
        refresh();
        return;
      }
      history.push();
      created = true;
      const { path, location } = edge;
      if (kind === "dart") {
        const mark: Dart = { kante: location.index, position: 0, breite: Math.min(30, location.curve.length / 2), tiefe: 100 };
        addDart(path, mark);
        placeMark(path, mark, location.curveOffset);
        active = { path, kind, mark };
      } else {
        const mark: Notch = { kante: location.index, position: 0 };
        addNotch(path, mark);
        placeMark(path, mark, location.curveOffset);
        active = { path, kind, mark };
      }
    } else {
      history.push();
    }
    selectMark(active);
    refresh();
  };
  tool.onMouseDrag = (e: paper.ToolEvent) => {
    if (!active) return;
    moved = true;
    dragMark(active, e.point);
    refresh();
  };
  tool.onMouseUp = () => {
    if (active && !moved && !created) history.discard();
    active = null;
  };
  tool.onKeyDown = (e: paper.KeyEvent) => {
    if (e.key === "delete" || e.key === "backspace") deleteSelectedMark();
  };
  return tool;
}

function dragMark(hit: MarkHit, p: paper.Point) {
  if (hit.kind !== "dart-tip") return slideMark(hit.path, hit.mark, p);
  const dart = hit.mark as Dart;
  const shape = dartShape(hit.path, dart);
  if (!shape) return;
  const inward = shape.tip.subtract(shape.base).normalize();
  const step = snapBox.checked ? 5 : 1;
  dart.tiefe = Math.max(5, Math.round(p.subtract(shape.base).dot(inward) / step) * step);
}

const dartTool = markTool("dart");
const notchTool = markTool("notch");

// ---------- Eingabefelder für Kante, Abnäher und Passzeichen ----------

const panel = document.getElementById("panel") as HTMLFormElement;
const field = (name: string) => panel.elements.namedItem(name) as HTMLInputElement;
const PANEL_TITLES = { edge: "Kante", dart: "Abnäher", notch: "Passzeichen" };

function updatePanel() {
  panel.hidden = !selection;
  if (!selection) return;
  const sel = selection;
  document.getElementById("panel-title")!.textContent = PANEL_TITLES[sel.kind];
  panel.querySelectorAll<HTMLElement>("[data-for]").forEach((el) => {
    el.hidden = !el.dataset.for!.split(" ").includes(sel.kind);
  });
  const show = (name: string, mm: number) => {
    // Ein Feld, in das gerade getippt wird, nicht überschreiben
    if (document.activeElement !== field(name)) field(name).value = String(Math.round(mm * 10) / 100);
  };
  if (sel.kind === "edge") {
    show("edge-allowance", edgeAllowance(sel.path, sel.edge));
    const own = getEdgeAllowance(sel.path, sel.edge) !== null;
    (document.getElementById("edge-reset") as HTMLButtonElement).disabled = !own;
    return;
  }
  show("offset", sel.mark.position * sel.path.curves[sel.mark.kante].length);
  if (sel.kind === "dart") {
    show("dart-width", sel.mark.breite);
    show("dart-depth", sel.mark.tiefe);
  } else {
    field("double").checked = !!sel.mark.doppelt;
  }
}

const leaveInput = () => (document.activeElement as HTMLElement | null)?.blur();
// Vor einem Klick auf die Zeichenfläche die Eingabe abschließen, damit sie noch für die alte Auswahl gilt
canvas.addEventListener("pointerdown", leaveInput, { capture: true });
panel.addEventListener("submit", (ev) => ev.preventDefault());
panel.addEventListener("keydown", (ev) => {
  ev.stopPropagation(); // Tasten nicht als Kurzbefehle auswerten
  if (ev.key === "Enter" && ev.target instanceof HTMLInputElement) leaveInput();
});
panel.addEventListener("change", (ev) => {
  const input = ev.target as HTMLInputElement;
  const sel = selection;
  if (!sel) return;
  const mm = Math.round(parseFloat(input.value.replace(",", ".")) * MM_PER_CM * 10) / 10;
  const min = input.name === "dart-width" || input.name === "dart-depth" ? 1 : 0;
  if (input.type !== "checkbox" && !(mm >= min && mm <= 2000)) {
    input.blur();
    return refresh();
  }
  history.push();
  if (sel.kind === "edge") {
    setEdgeAllowance(sel.path, sel.edge, mm);
  } else if (input.name === "offset") {
    placeMark(sel.path, sel.mark, mm);
  } else if (sel.kind === "notch") {
    sel.mark.doppelt = input.checked;
    input.blur();
  } else if (input.name === "dart-width") {
    const length = sel.path.curves[sel.mark.kante].length;
    const center = sel.mark.position * length;
    sel.mark.breite = Math.min(mm, length);
    placeMark(sel.path, sel.mark, center);
  } else {
    sel.mark.tiefe = mm;
  }
  refresh();
});
document.getElementById("edge-reset")!.addEventListener("click", () => {
  if (selection?.kind !== "edge") return;
  history.push();
  setEdgeAllowance(selection.path, selection.edge, null);
  refresh();
});
document.getElementById("mark-delete")!.addEventListener("click", deleteSelectedMark);

// ---------- Zeichnen-Werkzeug ----------

let drawing: paper.Path | null = null;
const preview = new paper.Path({ parent: uiLayer, strokeColor: "#2b6cb0", dashArray: [4, 4] });

function finishDrawing() {
  if (drawing && drawing.segments.length < 2) drawing.remove();
  drawing = null;
  preview.removeSegments();
  refresh();
}

const drawTool = new paper.Tool();
drawTool.onMouseDown = (e: paper.ToolEvent) => {
  if ((e as any).event.button !== 0) return;
  const p = snap(e.point);
  if (!drawing) {
    history.push();
    deselectAll();
    drawing = new paper.Path({ parent: patternLayer });
    drawing.add(p);
  } else {
    const first = drawing.firstSegment.point;
    if (drawing.segments.length >= 2 && p.getDistance(first) < px(10)) {
      drawing.closed = true;
      setAllowance(drawing, defaultAllowance);
      finishDrawing();
      return;
    }
    drawing.add(p);
  }
  refresh();
};
drawTool.onMouseDrag = (e: paper.ToolEvent) => {
  if (!drawing) return;
  // Ziehen beim Setzen eines Punktes = Kurve: Anfasser in beide Richtungen
  const seg = drawing.lastSegment;
  const out = e.point.subtract(seg.point);
  seg.handleOut = out;
  seg.handleIn = out.multiply(-1);
  refresh();
};
drawTool.onMouseMove = (e: paper.ToolEvent) => {
  preview.removeSegments();
  if (!drawing) return;
  preview.strokeWidth = px(1);
  preview.dashArray = [px(4), px(4)];
  preview.add(drawing.lastSegment.point, snap(e.point));
};
drawTool.onKeyDown = (e: paper.KeyEvent) => {
  if (e.key === "enter" || e.key === "escape") finishDrawing();
};

// ---------- Bearbeiten-Werkzeug ----------

type DragMode =
  | { kind: "segment"; segment: paper.Segment }
  | { kind: "handle"; segment: paper.Segment; which: "in" | "out"; mirror: boolean }
  | { kind: "path"; path: paper.Path }
  | { kind: "mark"; hit: MarkHit }
  | null;

let drag: DragMode = null;
let selectedSegment: paper.Segment | null = null;
let changed = false;

const editTool = new paper.Tool();
editTool.onMouseDown = (e: paper.ToolEvent) => {
  if ((e as any).event.button !== 0) return;
  const native = (e as any).event as MouseEvent;
  const hit = patternLayer.hitTest(e.point, {
    segments: true,
    handles: true,
    stroke: true,
    fill: true,
    tolerance: px(8),
  });
  drag = null;
  changed = false;
  // Punkte und Anfasser gehen vor, danach Abnäher und Passzeichen, dann Linien und Flächen
  const mark = hit && hit.type !== "stroke" && hit.type !== "fill" ? null : hitMark(e.point);
  if (mark) {
    history.push();
    selectMark(mark);
    drag = { kind: "mark", hit: mark };
    refresh();
    return;
  }
  if (!hit) {
    deselectAll();
    refresh();
    return;
  }
  const path = hit.item as paper.Path;
  if (!path.fullySelected) {
    deselectAll();
    path.fullySelected = true;
  }
  history.push();
  selection = null;

  if (hit.type === "segment") {
    selectedSegment = hit.segment;
    if (native.altKey) {
      // Alt-Klick: Ecke <-> runder Punkt umschalten
      if (hit.segment.hasHandles()) hit.segment.clearHandles();
      else hit.segment.smooth({ type: "catmull-rom" });
      changed = true;
    } else {
      drag = { kind: "segment", segment: hit.segment };
    }
  } else if (hit.type === "handle-in" || hit.type === "handle-out") {
    const seg = hit.segment;
    const which = hit.type === "handle-in" ? "in" : "out";
    // Liegen beide Anfasser auf einer Linie, bleiben sie beim Ziehen gemeinsam ausgerichtet.
    const mirror =
      !seg.handleIn.isZero() && !seg.handleOut.isZero() && Math.abs(seg.handleIn.getDirectedAngle(seg.handleOut)) > 175;
    drag = { kind: "handle", segment: seg, which, mirror: mirror && !native.shiftKey };
  } else if (hit.type === "stroke" && native.detail >= 2 && hit.location) {
    // Doppelklick auf eine Linie: neuen Punkt einfügen
    const seg = insertPoint(path, hit.location);
    if (seg) {
      selectedSegment = seg;
      changed = true;
    }
  } else {
    selectedSegment = null;
    // Klick auf eine Kante wählt sie aus, Ziehen verschiebt weiterhin die ganze Form
    if (hit.type === "stroke" && path.closed && hit.location) selection = { kind: "edge", path, edge: hit.location.index };
    drag = { kind: "path", path };
  }
  refresh();
};
editTool.onMouseDrag = (e: paper.ToolEvent) => {
  if (!drag) return;
  changed = true;
  if (drag.kind === "segment") {
    drag.segment.point = snap(e.point);
  } else if (drag.kind === "handle") {
    const seg = drag.segment;
    const v = e.point.subtract(seg.point);
    const other = drag.which === "in" ? seg.handleOut : seg.handleIn;
    if (drag.which === "in") seg.handleIn = v;
    else seg.handleOut = v;
    if (drag.mirror) {
      const opposite = v.normalize(-other.length);
      if (drag.which === "in") seg.handleOut = opposite;
      else seg.handleIn = opposite;
    }
  } else if (drag.kind === "mark") {
    dragMark(drag.hit, e.point);
  } else if (drag.kind === "path") {
    drag.path.position = drag.path.position.add(e.delta);
  }
  refresh();
};
editTool.onMouseUp = () => {
  if (drag?.kind === "path" && changed && snapBox.checked) {
    // ganze Form am Raster ausrichten (erster Punkt rastet ein)
    const first = drag.path.firstSegment.point;
    drag.path.position = drag.path.position.add(snap(first).subtract(first));
  }
  if (!changed) history.discard();
  drag = null;
  refresh();
};
editTool.onKeyDown = (e: paper.KeyEvent) => {
  if (e.key !== "delete" && e.key !== "backspace") return;
  if (selection && selection.kind !== "edge") return deleteSelectedMark();
  const path = patternPaths().find((p) => p.selected);
  if (!path) return;
  history.push();
  selection = null;
  if (selectedSegment && selectedSegment.path === path && path.segments.length > 2) {
    removePoint(selectedSegment);
    selectedSegment = null;
  } else {
    path.remove();
    selectedSegment = null;
  }
  refresh();
};

// ---------- Nahtzugabe einstellen ----------

allowanceInput.addEventListener("change", () => {
  const mm = readAllowanceInput();
  if (mm === null) return refresh();
  const sel = patternPaths().find((p) => p.selected && p.closed);
  if (sel) {
    history.push();
    setAllowance(sel, mm);
  } else {
    defaultAllowance = mm;
  }
  refresh();
});
allowanceInput.addEventListener("keydown", (ev) => {
  ev.stopPropagation(); // Tasten im Eingabefeld nicht als Kurzbefehle auswerten
  if (ev.key === "Enter") allowanceInput.blur();
});

// ---------- Werkzeug-Auswahl ----------

const hints: Record<string, string> = {
  draw: "Klicken = Punkt setzen · Klicken und ziehen = Kurve · Auf ersten Punkt klicken = Form schließen · Enter/Esc = Linie beenden",
  edit: "Punkt oder Anfasser ziehen · Linie anklicken = Nahtzugabe dieser Kante · Linie ziehen = verschieben · Doppelklick auf Linie = Punkt einfügen · Alt-Klick auf Punkt = Ecke/rund · Entf = löschen",
  dart: "Auf die Kante einer geschlossenen Form klicken = Abnäher setzen · Spitze ziehen = Tiefe · Schenkel ziehen = verschieben · Entf = löschen",
  notch: "Auf die Kante einer geschlossenen Form klicken = Passzeichen setzen · Ziehen = verschieben · Entf = löschen",
};

const tools = { draw: drawTool, edit: editTool, dart: dartTool, notch: notchTool };
type ToolName = keyof typeof tools;

function setTool(name: ToolName) {
  finishDrawing();
  hover.visible = false;
  tools[name].activate();
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === name);
  });
  hintEl.textContent = hints[name] + " · Mausrad = Zoom · Rechte Maustaste ziehen = Ansicht verschieben";
}

document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
  b.addEventListener("click", () => {
    if (dressed) setDressed(false);
    setTool(b.dataset.tool as ToolName);
  });
});

// ---------- Zoom und Verschieben der Ansicht ----------

canvas.addEventListener(
  "wheel",
  (ev) => {
    ev.preventDefault();
    const mouse = view.viewToProject(new paper.Point(ev.offsetX, ev.offsetY));
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    const newZoom = Math.min(40, Math.max(0.2, view.zoom * factor));
    const scale = view.zoom / newZoom;
    view.zoom = newZoom;
    view.center = mouse.add(view.center.subtract(mouse).multiply(scale));
    refresh();
  },
  { passive: false },
);

let panStart: paper.Point | null = null;
canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());
canvas.addEventListener("mousedown", (ev) => {
  if (ev.button === 1 || ev.button === 2) panStart = new paper.Point(ev.clientX, ev.clientY);
});
window.addEventListener("mousemove", (ev) => {
  if (!panStart) return;
  const now = new paper.Point(ev.clientX, ev.clientY);
  view.center = view.center.subtract(now.subtract(panStart).divide(view.zoom));
  panStart = now;
  drawGrid(gridLayer, view);
});
window.addEventListener("mouseup", () => (panStart = null));
view.onResize = () => refresh();
// Ändert sich der Platz (z. B. Werkzeugleiste bricht um), Zeichenfläche anpassen, sonst wird sie verzerrt
const main = canvas.parentElement!;
new ResizeObserver(() => {
  const size = new paper.Size(main.clientWidth, main.clientHeight);
  if (size.width && size.height && !size.equals(view.viewSize)) view.viewSize = size;
}).observe(main);

// ---------- Am 3D-Körper anziehen ----------

let dressed = false;
const dressButton = document.getElementById("dress")!;
const dresser = createDresser(document.getElementById("dressview")!, patternPaths, () => history.push());

function setDressed(on: boolean) {
  finishDrawing();
  deselectAll();
  refresh();
  dressed = on;
  dressButton.textContent = on ? "✏️ Zurück zum Zeichnen" : "🧍 Anziehen (3D)";
  if (on) hintEl.textContent = "Stoff ziehen = bewegen · Daneben ziehen = Körper drehen · Mausrad = Zoom";
  else setTool("edit");
  dresser.show(on);
}
dressButton.addEventListener("click", () => setDressed(!dressed));

// ---------- Tastatur ----------

document.addEventListener("keydown", (ev) => {
  if (dressed) return; // beim Anziehen gelten die Zeichen-Tasten nicht
  const ctrl = ev.ctrlKey || ev.metaKey;
  if (ctrl && ev.key.toLowerCase() === "z") {
    ev.preventDefault();
    finishDrawing();
    const restored = ev.shiftKey ? history.redo() : history.undo();
    if (restored !== null) {
      fromJson(patternLayer, restored);
      deselectAll();
      refresh();
    }
    return;
  }
  if (ctrl) return;
  if (ev.key === "z" || ev.key === "Z") setTool("draw");
  if (ev.key === "b" || ev.key === "B") setTool("edit");
  if (ev.key === "a" || ev.key === "A") setTool("dart");
  if (ev.key === "p" || ev.key === "P") setTool("notch");
});

// ---------- Datei-Funktionen ----------

function download(name: string, content: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

document.getElementById("new")!.addEventListener("click", () => {
  if (patternPaths().length && !confirm("Alle Linien löschen?")) return;
  history.push();
  finishDrawing();
  deselectAll();
  patternLayer.removeChildren();
  refresh();
  if (dressed) dresser.show(true);
});

document.getElementById("save")!.addEventListener("click", () => {
  finishDrawing();
  download("schnittmuster.schnitt.json", toJson(patternLayer), "application/json");
});

document.getElementById("svg")!.addEventListener("click", () => {
  finishDrawing();
  if (!patternPaths().length) return alert("Es gibt noch nichts zu exportieren.");
  download("schnittmuster.svg", exportSvg(patternPaths()), "image/svg+xml");
});

document.getElementById("fabric")!.addEventListener("click", () => {
  finishDrawing();
  if (!patternPaths().some((p) => p.closed)) {
    return alert("Für den Stoffverbrauch brauchst du mindestens eine geschlossene Form.");
  }
  saveJob({ title: "Dein Schnittmuster", from: "editor", pattern: toJson(patternLayer) });
  // Eigener Tab, damit die Zeichnung hier offen bleibt
  window.open("./stoff.html", "stoffverbrauch");
});

const fileInput = document.getElementById("file") as HTMLInputElement;
document.getElementById("open")!.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    history.push();
    finishDrawing();
    fromJson(patternLayer, text);
    deselectAll();
    refresh();
    if (dressed) dresser.show(true);
  } catch {
    alert("Die Datei konnte nicht gelesen werden.");
  }
  fileInput.value = "";
});

// Für automatische Tests im Browser erreichbar machen
(window as any).schnittmuster = { paper, patternLayer, refresh };

// Muster aus dem Generator (generator.html) übernehmen
if (location.hash === "#import") {
  const text = localStorage.getItem("schnittmuster-import");
  localStorage.removeItem("schnittmuster-import");
  window.history.replaceState(null, "", location.pathname + location.search);
  if (text) {
    try {
      fromJson(patternLayer, text);
      const b = patternLayer.bounds;
      if (b.width > 0 && b.height > 0) {
        view.zoom = Math.min(view.viewSize.width / (b.width + 40), view.viewSize.height / (b.height + 40));
        view.center = b.center;
      }
    } catch {
      alert("Das Muster aus dem Generator konnte nicht geladen werden.");
    }
  }
}

setTool("draw");
refresh();
