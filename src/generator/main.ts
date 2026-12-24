import paper from "paper";
import {
  BAND_LABELS,
  cleanExtras,
  DIRECTION_LABELS,
  NECK_LABELS,
  OFFERS,
  PLEAT_LABELS,
  POCKET_LABELS,
  FIT_LABELS,
  type BandFit,
  type BandKind,
  type Extras,
  type NeckFinish,
  type PleatCount,
  type PocketId,
} from "./extras";
import type { PleatDirection } from "../pleats";
import { saveJob } from "../fabric/handoff";
import { GARMENTS, type Garment, type GarmentId, type Measures } from "./garments";
import { fromPieces } from "../body/pattern";
import { layout, toEditorJson, toSvg } from "./render";

// Paper.js nur zum Rechnen (unsichtbar), gezeichnet wird als SVG.
paper.setup(new paper.Size(10, 10));

const STORE = "schnittmuster-generator";
/** Über diesen Schlüssel holt sich der Editor das Muster ab. */
const IMPORT_KEY = "schnittmuster-import";

interface Saved {
  garment: GarmentId;
  values: Partial<Record<GarmentId, Measures>>;
  extras?: Partial<Record<GarmentId, Extras>>;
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

const extras = (g: Garment): Extras => cleanExtras(g.id, state.extras?.[g.id]);
/** Maße, die mit den gewählten Extras gebraucht werden */
const shown = (g: Garment) => g.fields.filter((fld) => !fld.when || fld.when(extras(g)));

const extrasForm = document.getElementById("extras") as HTMLFormElement;

function buildExtras() {
  const g = garment();
  const offer = OFFERS[g.id];
  const x = extras(g);
  const choice = <T extends string>(name: string, title: string, offered: T[], picked: T, labels: Record<T, string>) =>
    offered.length
      ? `<label class="extra">${title}
        <select name="${name}">${offered.map((n) => `<option value="${n}"${n === picked ? " selected" : ""}>${labels[n]}</option>`).join("")}</select>
      </label>`
      : "";
  const fits: BandFit[] = ["koerper", "eigen"];
  const selects =
    choice("neck", "Halsabschluss", offer.neck, x.neck, NECK_LABELS) +
    choice("hem", "Bund unten", offer.hem, x.hem, BAND_LABELS) +
    choice("hemFit", "Weite vom Bund unten", x.hem === "ohne" ? [] : fits, x.hemFit, FIT_LABELS) +
    choice("cuff", "Bund an den Ärmeln", offer.cuff, x.cuff, BAND_LABELS) +
    choice("cuffFit", "Weite vom Ärmelbund", x.cuff === "ohne" ? [] : fits, x.cuffFit, FIT_LABELS) +
    choice("pleats", "Bundfalten vorne", offer.pleats ?? [], x.pleats, PLEAT_LABELS) +
    choice("pleatDirection", "Falten legen", x.pleats === "ohne" ? [] : (Object.keys(DIRECTION_LABELS) as PleatDirection[]), x.pleatDirection, DIRECTION_LABELS);
  const crease = offer.pleats
    ? `<label class="check"><input type="checkbox" name="crease"${x.crease ? " checked" : ""} /> Bügelfalte vorne und hinten</label>`
    : "";
  const pockets = offer.pockets
    .map((p) => `<label class="check"><input type="checkbox" name="pocket" value="${p}"${x.pockets.includes(p) ? " checked" : ""} /> ${POCKET_LABELS[p]}</label>`)
    .join("");
  extrasForm.innerHTML = `<h3>Extras</h3>${selects}${crease}${pockets}<p class="note" id="pleatnote" hidden></p>`;
}

function buildForm() {
  const g = garment();
  titleEl.textContent = `${g.icon} ${g.name}: deine Maße`;
  const m = values(g);
  form.innerHTML = "";
  for (const fld of shown(g)) {
    const div = document.createElement("div");
    div.className = "field";
    div.innerHTML = `
      <label>${fld.label}
        <span><input type="number" step="0.5" min="${fld.min}" max="${fld.max}" name="${fld.key}" value="${m[fld.key]}" /><span class="unit">${fld.unit ?? "cm"}</span></span>
      </label>
      <small>${fld.hint}</small>`;
    form.appendChild(div);
  }
  for (const b of garmentBar.querySelectorAll("button")) b.classList.toggle("active", b.dataset.g === g.id);
}

function readForm(): Measures | null {
  const g = garment();
  const m = values(g); // auch die gerade ausgeblendeten Maße
  let ok = true;
  for (const fld of shown(g)) {
    const input = form.elements.namedItem(fld.key) as HTMLInputElement;
    const v = parseFloat(input.value.replace(",", "."));
    const good = Number.isFinite(v) && v >= fld.min && v <= fld.max;
    input.closest(".field")!.classList.toggle("bad", !good);
    input.title = good ? "" : `Bitte einen Wert zwischen ${fld.min} und ${fld.max} ${fld.unit ?? "cm"} eingeben.`;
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
  const pieces = g.draft(m, extras(g));
  const pleats = pieces.find((p) => p.pleats)?.pleats;
  const note = document.getElementById("pleatnote")!;
  const fit = pleats?.at.length ?? 0;
  const flatter = !!pleats && pleats.depth < m.faltentiefe;
  note.hidden = fit === (Number(extras(g).pleats) || 0) && !flatter;
  note.textContent =
    fit === 0
      ? "Bei diesen Maßen passt keine Falte in die Hose."
      : `Bei diesen Maßen ${fit === 1 ? "passt" : "passen"} nur ${fit} ${fit === 1 ? "Falte" : "Falten"} je Bein${flatter ? `, höchstens ${String(pleats.depth).replace(".", ",")} cm tief` : ""}. ${flatter ? "" : "Mach die Falten weniger tief, dann passen mehr."}`;
  const placed = layout(pieces, m.naht);
  const title = `${g.name}, Nahtzugabe ${String(m.naht).replace(".", ",")} cm`;
  const svg = toSvg(placed, title);
  current = { svg, json: toEditorJson(placed, m.naht), name: g.id };
  preview.innerHTML = svg.replace(/^<\?xml[^>]*>\s*/, "");
  worn = () => bodyView?.wear(g.id, fromPieces(g.id, pieces), Object.assign({}, ...GARMENTS.map(values), m));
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
      bodyView = createBodyView(body3d, true);
    } catch (e) {
      console.error(e);
      body3d.textContent =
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
    buildExtras();
    buildForm();
    update();
  });
  garmentBar.appendChild(b);
}

form.addEventListener("input", update);
extrasForm.addEventListener("change", () => {
  const data = new FormData(extrasForm);
  const picked = {
    neck: data.get("neck") as NeckFinish,
    hem: data.get("hem") as BandKind,
    cuff: data.get("cuff") as BandKind,
    hemFit: (data.get("hemFit") ?? extras(garment()).hemFit) as BandFit,
    cuffFit: (data.get("cuffFit") ?? extras(garment()).cuffFit) as BandFit,
    pleats: data.get("pleats") as PleatCount,
    pleatDirection: (data.get("pleatDirection") ?? extras(garment()).pleatDirection) as PleatDirection,
    crease: data.has("crease"),
    pockets: data.getAll("pocket") as PocketId[],
  };
  state.extras = { ...state.extras, [state.garment]: picked };
  buildExtras();
  buildForm();
  update();
});
extrasForm.addEventListener("submit", (e) => e.preventDefault());
form.addEventListener("submit", (e) => e.preventDefault());

document.getElementById("reset")!.addEventListener("click", () => {
  delete state.values[state.garment];
  delete state.extras?.[state.garment];
  buildExtras();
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
document.getElementById("fabric")!.addEventListener("click", () => {
  if (!current) return;
  saveJob({ title: garment().name, from: "generator", pattern: current.json });
  location.href = "./stoff.html";
});

buildExtras();
buildForm();
update();
if (location.hash === "#3d") showBody(true);
