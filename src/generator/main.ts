import paper from "paper";
import { GARMENTS, type Garment, type GarmentId, type Measures } from "./garments";
import { layout, toEditorJson, toSvg } from "./render";

// Paper.js nur zum Rechnen (unsichtbar), gezeichnet wird als SVG.
paper.setup(new paper.Size(10, 10));

const STORE = "schnittmuster-generator";
/** Über diesen Schlüssel holt sich der Editor das Muster ab. */
const IMPORT_KEY = "schnittmuster-import";

interface Saved {
  garment: GarmentId;
  values: Partial<Record<GarmentId, Measures>>;
}

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? "");
    if (s && GARMENTS.some((g) => g.id === s.garment)) return s;
  } catch {}
  return { garment: "hose", values: {} };
}

const state = loadSaved();
const garmentBar = document.getElementById("garments")!;
const form = document.getElementById("fields") as HTMLFormElement;
const preview = document.getElementById("preview")!;
const titleEl = document.getElementById("title")!;

const flatTab = document.getElementById("tab-flat")!;
const bodyTab = document.getElementById("tab-body")!;
const body3d = document.getElementById("body3d")!;

type BodyView = ReturnType<typeof import("../body/view").createBodyView>;
/** Zieht dem 3D-Körper das aktuelle Schnittmuster an. */
let worn = () => {};

let current: { svg: string; json: string; name: string } | null = null;

const garment = (): Garment => GARMENTS.find((g) => g.id === state.garment)!;

function values(g: Garment): Measures {
  const saved = state.values[g.id] ?? {};
  const m: Measures = {};
  for (const fld of g.fields) m[fld.key] = typeof saved[fld.key] === "number" ? saved[fld.key] : fld.def;
  return m;
}

function buildForm() {
  const g = garment();
  titleEl.textContent = `${g.icon} ${g.name}: deine Maße`;
  const m = values(g);
  form.innerHTML = "";
  for (const fld of g.fields) {
    const div = document.createElement("div");
    div.className = "field";
    div.innerHTML = `
      <label>${fld.label}
        <span><input type="number" step="0.5" min="${fld.min}" max="${fld.max}" name="${fld.key}" value="${m[fld.key]}" /><span class="unit">cm</span></span>
      </label>
      <small>${fld.hint}</small>`;
    form.appendChild(div);
  }
  for (const b of garmentBar.querySelectorAll("button")) b.classList.toggle("active", b.dataset.g === g.id);
}

function readForm(): Measures | null {
  const g = garment();
  const m: Measures = {};
  let ok = true;
  for (const fld of g.fields) {
    const input = form.elements.namedItem(fld.key) as HTMLInputElement;
    const v = parseFloat(input.value.replace(",", "."));
    const good = Number.isFinite(v) && v >= fld.min && v <= fld.max;
    input.closest(".field")!.classList.toggle("bad", !good);
    input.title = good ? "" : `Bitte einen Wert zwischen ${fld.min} und ${fld.max} cm eingeben.`;
    if (!good) ok = false;
    m[fld.key] = v;
  }
  return ok ? m : null;
}

function update() {
  const g = garment();
  const m = readForm();
  if (!m) return; // alte Vorschau stehen lassen, bis alle Werte gültig sind
  state.values[g.id] = m;
  localStorage.setItem(STORE, JSON.stringify(state));

  paper.project.clear();
  const pieces = g.draft(m);
  const placed = layout(pieces, m.naht);
  const title = `${g.name}, Nahtzugabe ${String(m.naht).replace(".", ",")} cm`;
  const svg = toSvg(placed, title);
  current = { svg, json: toEditorJson(placed, m.naht), name: g.id };
  preview.innerHTML = svg.replace(/^<\?xml[^>]*>\s*/, "");
  worn = () => bodyView?.wear(g.id, pieces, m, Object.assign({}, ...GARMENTS.map(values), m));
  if (!body3d.hidden) worn();
}

// ---------- 3D-Ansicht (wird erst geladen, wenn man sie öffnet) ----------

let bodyView: BodyView | null = null;
let loading = false;

async function showBody(on: boolean) {
  body3d.hidden = !on;
  preview.hidden = on;
  flatTab.classList.toggle("active", !on);
  bodyTab.classList.toggle("active", on);
  history.replaceState(null, "", on ? "#3d" : location.pathname);
  if (on && !bodyView && !loading) {
    loading = true;
    try {
      const { createBodyView } = await import("../body/view");
      bodyView = createBodyView(document.getElementById("view3d")!, document.getElementById("bodypanel")!);
    } catch (e) {
      console.error(e);
      document.getElementById("status3d")!.textContent =
        "Die 3D-Ansicht konnte nicht gestartet werden. Bitte die Seite neu laden oder einen aktuellen Browser benutzen.";
    }
    loading = false;
  }
  const visible = !body3d.hidden;
  bodyView?.setVisible(visible);
  if (visible) worn();
}
flatTab.addEventListener("click", () => showBody(false));
bodyTab.addEventListener("click", () => showBody(true));

for (const g of GARMENTS) {
  const b = document.createElement("button");
  b.textContent = `${g.icon} ${g.name}`;
  b.dataset.g = g.id;
  b.addEventListener("click", () => {
    state.garment = g.id;
    buildForm();
    update();
  });
  garmentBar.appendChild(b);
}

form.addEventListener("input", update);
form.addEventListener("submit", (e) => e.preventDefault());

document.getElementById("reset")!.addEventListener("click", () => {
  delete state.values[state.garment];
  buildForm();
  update();
});

function download(name: string, content: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

document.getElementById("svg")!.addEventListener("click", () => {
  if (current) download(`${current.name}.svg`, current.svg, "image/svg+xml");
});
document.getElementById("save")!.addEventListener("click", () => {
  if (current) download(`${current.name}.schnitt.json`, current.json, "application/json");
});
document.getElementById("editor")!.addEventListener("click", () => {
  if (!current) return;
  localStorage.setItem(IMPORT_KEY, current.json);
  location.href = "./index.html#import";
});

buildForm();
update();
if (location.hash === "#3d") showBody(true);
