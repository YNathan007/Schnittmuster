import paper from "paper";

export const MM_PER_CM = 10;

/** Zeichnet ein Zentimeter-Raster passend zum sichtbaren Ausschnitt. */
export function drawGrid(layer: paper.Layer, view: paper.View) {
  layer.removeChildren();
  const b = view.bounds;
  const pxPerCm = view.zoom * MM_PER_CM;
  // Bei kleinem Zoom nur jede 5. bzw. 10. Linie zeichnen, damit es übersichtlich bleibt.
  const stepCm = pxPerCm >= 8 ? 1 : pxPerCm >= 2 ? 5 : 10;
  const step = stepCm * MM_PER_CM;
  const w = 1 / view.zoom;

  const color = (cm: number) =>
    cm % 10 === 0 ? new paper.Color(0, 0, 0, 0.28) : cm % 5 === 0 ? new paper.Color(0, 0, 0, 0.14) : new paper.Color(0, 0, 0, 0.06);

  const startX = Math.floor(b.left / step) * step;
  for (let x = startX; x <= b.right; x += step) {
    const cmVal = Math.round(x / MM_PER_CM);
    new paper.Path.Line({ from: [x, b.top], to: [x, b.bottom], strokeColor: color(cmVal), strokeWidth: w, parent: layer });
    if (cmVal % 10 === 0) label(layer, view, `${cmVal}`, new paper.Point(x + 3 * w, b.top + 12 * w));
  }
  const startY = Math.floor(b.top / step) * step;
  for (let y = startY; y <= b.bottom; y += step) {
    const cmVal = Math.round(y / MM_PER_CM);
    new paper.Path.Line({ from: [b.left, y], to: [b.right, y], strokeColor: color(cmVal), strokeWidth: w, parent: layer });
    if (cmVal % 10 === 0 && cmVal !== 0) label(layer, view, `${cmVal}`, new paper.Point(b.left + 3 * w, y - 3 * w));
  }
}

function label(layer: paper.Layer, view: paper.View, text: string, point: paper.Point) {
  new paper.PointText({ point, content: text, fontSize: 10 / view.zoom, fillColor: "#999", parent: layer });
}
