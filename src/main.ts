import paper from "paper";
import { createDresser } from "./dress";
import { MM_PER_CM, drawGrid } from "./grid";
import { History } from "./history";
import { getAllowance, seamOutline, setAllowance } from "./seam";
import { exportSvg, fromJson, toJson } from "./storage";

// Zeichen-Einheit im Programm: 1 Einheit = 1 mm. Angezeigt wird in cm.
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
paper.setup(canvas);
paper.settings.handleSize = 8; // größere Punkte, leichter zu greifen
const { view, project } = paper;

const gridLayer = project.activeLayer;
const seamLayer = new paper.Layer();
const patternLayer = new paper.Layer();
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
    const band = outline.subtract(path, { insert: false });
    band.fillColor = new paper.Color(0.72, 0.25, 0.05, 0.08);
    band.strokeColor = null;
    seamLayer.addChild(band);
    outline.strokeColor = new paper.Color("#b7410e");
    outline.strokeWidth = px(1.5);
    outline.fillColor = null;
    seamLayer.addChild(outline);
  }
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
        content: cm(curve.length),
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
  updateLabels();
  updateInfo();
  drawGrid(gridLayer, view);
}

function deselectAll() {
  project.deselectAll();
  selectedSegment = null;
}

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
    const seg = path.divideAt(hit.location);
    if (seg) {
      selectedSegment = seg;
      changed = true;
    }
  } else {
    selectedSegment = null;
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
  } else if (drag.kind === "path") {
    drag.path.position = drag.path.position.add(e.delta);
  }
  refresh();
};
editTool.onMouseUp = () => {
  if (drag?.kind === "path" && snapBox.checked) {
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
  const path = patternPaths().find((p) => p.selected);
  if (!path) return;
  history.push();
  if (selectedSegment && selectedSegment.path === path && path.segments.length > 2) {
    selectedSegment.remove();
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
  edit: "Punkt oder Anfasser ziehen · Linie ziehen = verschieben · Doppelklick auf Linie = Punkt einfügen · Alt-Klick auf Punkt = Ecke/rund · Entf = löschen",
};

function setTool(name: "draw" | "edit") {
  finishDrawing();
  (name === "draw" ? drawTool : editTool).activate();
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === name);
  });
  hintEl.textContent = hints[name] + " · Mausrad = Zoom · Rechte Maustaste ziehen = Ansicht verschieben";
}

document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
  b.addEventListener("click", () => {
    if (dressed) setDressed(false);
    setTool(b.dataset.tool as "draw" | "edit");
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
  if (on) hintEl.textContent = "Ziehen = Körper drehen · Mausrad = Zoom";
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
