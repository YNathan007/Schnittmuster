import paper from "paper";
import { MM_PER_CM } from "../grid";
import { getAllowance, seamOutline } from "../seam";
import { fromJson, getPart, setPart, toJson } from "../storage";
import { loadJob, saveJob } from "./handoff";
import type { Grain, NestResult, Pt } from "./nest";
import type { Request, Response } from "./worker";

// Paper.js nur zum Rechnen (unsichtbar), gezeichnet wird als SVG.
paper.setup(new paper.Size(10, 10));

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const plan = $("plan");
const resultEl = $("result");
const warnEl = $("warnings");
const statusEl = $("status");
const partsEl = $("parts");
const settingsForm = $<HTMLFormElement>("settings");

const COLORS = ["#cfe3f7", "#fbe0c3", "#d8ecd0", "#ecd9f0", "#f8efb8", "#f6d2d2", "#cdeceb", "#e4dccf"];

// ---------- Teile laden ----------

interface Part {
  path: paper.Path;
  name: string;
  outline: Pt[];
  area: number;
  color: string;
}

const job = loadJob();
const layer = new paper.Layer({ insert: false } as any);
if (job) {
  try {
    fromJson(layer, job.pattern);
  } catch {
    layer.removeChildren();
  }
}

/** Schnittkante als Punktliste (Kurven fein abgetastet). */
function cutOutline(path: paper.Path): Pt[] {
  const cut = seamOutline(path, getAllowance(path));
  if (cut) {
    const rings = cut instanceof paper.CompoundPath ? (cut.children as paper.Path[]) : [cut as paper.Path];
    const outer = rings.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a));
    return outer.segments.map((s): Pt => [s.point.x, s.point.y]);
  }
  const flat = path.clone({ insert: false }) as paper.Path;
  flat.flatten(0.2);
  return flat.segments.map((s): Pt => [s.point.x, s.point.y]);
}

const parts: Part[] = layer.children
  .filter((c): c is paper.Path => c instanceof paper.Path && c.closed && c.segments.length > 1 && Math.abs(c.area) > 1)
  .map((path, i) => {
    const outline = cutOutline(path);
    const area = Math.abs(new paper.Path({ segments: outline, closed: true, insert: false }).area);
    return { path, name: getPart(path).name ?? `Teil ${i + 1}`, outline, area, color: COLORS[i % COLORS.length] };
  });

// ---------- Einstellungen ----------

const SETTINGS_KEY = "schnittmuster-stoff-einstellungen";
const field = (name: string) => settingsForm.elements.namedItem(name) as HTMLInputElement;
const numberFields = ["width", "edge", "gap", "reserve"];

try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
  for (const name of numberFields) if (typeof saved[name] === "number") field(name).value = String(saved[name]);
  field("directional").checked = saved.directional === true;
} catch {}

function readNumber(input: HTMLInputElement): number | null {
  const v = parseFloat(input.value.replace(",", "."));
  const ok = Number.isFinite(v) && v >= Number(input.min) && v <= Number(input.max);
  input.classList.toggle("bad", !ok);
  input.title = ok ? "" : `Bitte einen Wert zwischen ${input.min} und ${input.max} eingeben.`;
  return ok ? v : null;
}

// ---------- Liste der Teile ----------

const GRAINS: [Grain, string][] = [
  ["senkrecht", "senkrecht ↕"],
  ["waagerecht", "waagerecht ↔"],
  ["egal", "egal"],
];

function buildParts() {
  parts.forEach((part) => {
    const info = getPart(part.path);
    const row = document.createElement("div");
    row.className = "part";
    const head = document.createElement("div");
    head.className = "parthead";
    const swatch = document.createElement("i");
    swatch.style.background = part.color;
    const name = document.createElement("strong");
    name.textContent = part.name;
    head.append(swatch, name);

    const count = document.createElement("input");
    Object.assign(count, { type: "number", min: "0", max: "20", step: "1", value: String(info.count) });
    const countLabel = document.createElement("label");
    countLabel.append("Anzahl ", count);

    const mirror = document.createElement("input");
    Object.assign(mirror, { type: "checkbox", checked: info.mirrored });
    const mirrorLabel = document.createElement("label");
    mirrorLabel.title = "Jedes zweite Stück wird gespiegelt, z. B. linker und rechter Ärmel";
    mirrorLabel.append(mirror, "gegengleich");

    const grain = document.createElement("select");
    for (const [value, text] of GRAINS) grain.add(new Option(text, value, false, value === info.grain));
    const grainLabel = document.createElement("label");
    grainLabel.title = "Wie der Fadenlauf im gezeichneten Teil verläuft";
    grainLabel.append("Fadenlauf ", grain);

    const changed = () => {
      const n = readNumber(count);
      if (n === null) return;
      setPart(part.path, { ...info, count: Math.round(n), mirrored: mirror.checked, grain: grain.value as Grain });
      if (job) saveJob({ ...job, pattern: toJson(layer) });
      calculate();
    };
    for (const el of [count, mirror, grain]) el.addEventListener("input", changed);
    row.append(head, countLabel, mirrorLabel, grainLabel);
    partsEl.append(row);
  });
}

// ---------- Rechnen (im Hintergrund) ----------

let worker: Worker | null = null;
let timer = 0;

function calculate() {
  clearTimeout(timer);
  timer = window.setTimeout(run, 150);
}

function run() {
  const [width, edge, gap, reserve] = numberFields.map((n) => readNumber(field(n)));
  worker?.terminate();
  worker = null;
  if (width === null || edge === null || gap === null || reserve === null) {
    statusEl.textContent = "Bitte die rot markierten Werte prüfen. Der Plan zeigt noch den alten Stand.";
    return;
  }
  const directional = field("directional").checked;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ width, edge, gap, reserve, directional }));

  const request: Request = {
    parts: parts.map((p) => {
      const { count, mirrored, grain } = getPart(p.path);
      return { outline: p.outline, count, mirrored, grain };
    }),
    options: { width: width * MM_PER_CM, edge: edge * MM_PER_CM, gap: gap * MM_PER_CM, directional },
  };
  statusEl.textContent = "Teile werden ausgelegt…";
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<Response>) => {
    show(e.data.result, width, reserve);
    statusEl.textContent = e.data.done ? "" : "Suche noch eine sparsamere Anordnung…";
  };
  worker.onerror = () => {
    statusEl.textContent = "Die Berechnung hat nicht geklappt. Bitte die Seite neu laden.";
  };
  worker.postMessage(request);
}

// ---------- Anzeige ----------

const num = (v: number, digits: number) =>
  v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const f = (n: number) => n.toFixed(1);

/** Zu kaufende Länge in cm: Reserve dazu, auf ganze 5 cm aufgerundet (so wird Stoff meist verkauft). */
function toBuy(lengthMm: number, reserve: number): number {
  return Math.ceil(((lengthMm / MM_PER_CM) * (1 + reserve / 100)) / 5 - 1e-6) * 5;
}

function show(result: NestResult, width: number, reserve: number) {
  const warnings: string[] = [];
  const names = (indices: number[]) => [...new Set(indices)].map((i) => `„${parts[i].name}“`).join(", ");
  if (result.tooWide.length)
    warnings.push(`${names(result.tooWide)} passt nicht auf ${num(width, 0)} cm breiten Stoff und ist nicht mitgerechnet.`);
  const off = result.placements.filter((p) => p.offGrain).map((p) => p.part);
  if (off.length)
    warnings.push(`${names(off)} ist zu breit für den Stoff und liegt deshalb quer zum Fadenlauf. Breiterer Stoff wäre besser.`);
  warnEl.replaceChildren(
    ...warnings.map((w) => {
      const p = document.createElement("p");
      p.textContent = "⚠ " + w;
      return p;
    }),
  );

  if (!result.placements.length) {
    resultEl.textContent = "";
    plan.innerHTML = `<p class="empty">Kein Teil zum Auslegen. Stelle links bei mindestens einem Teil die Anzahl auf 1 oder mehr.</p>`;
    return;
  }

  const used = result.placements.reduce((sum, p) => sum + parts[p.part].area, 0);
  const percent = (used / (result.length * width * MM_PER_CM)) * 100;
  const big = document.createElement("strong");
  big.textContent = `${result.tooWide.length ? "Ohne die fehlenden Teile" : "Du brauchst"} ${num(toBuy(result.length, reserve) / 100, 2)} m Stoff`;
  const small = document.createElement("span");
  small.textContent =
    `bei ${num(width, 0)} cm Breite. Der Plan ist ${num(result.length / MM_PER_CM, 0)} cm lang` +
    (reserve ? `, dazu ${num(reserve, 0)} % Reserve` : "") +
    `, aufgerundet auf 5 cm. ${num(percent, 0)} % des Stoffs werden genutzt.`;
  resultEl.replaceChildren(big, small);
  plan.innerHTML = drawPlan(result, width * MM_PER_CM);
}

/** Stoffbahn liegend zeichnen: Fadenlauf von links nach rechts. Gedreht, nicht gespiegelt. */
function drawPlan(result: NestResult, width: number): string {
  const turn = ([x, y]: Pt): Pt => [y, width - x];
  const L = result.length;
  const out: string[] = [];
  out.push(`<rect x="0" y="0" width="${f(L)}" height="${f(width)}" fill="#fff" stroke="#888" stroke-width="2"/>`);
  for (let cm = 0; cm * MM_PER_CM <= L; cm += 10) {
    const x = cm * MM_PER_CM;
    const major = cm % 50 === 0;
    out.push(`<path d="M${x} 0V${major ? -30 : -15}" stroke="#888" stroke-width="2"/>`);
    if (major) out.push(`<text x="${x}" y="-40" font-size="34" fill="#555" text-anchor="middle">${cm}${cm ? "" : " cm"}</text>`);
  }
  for (const p of result.placements) {
    const part = parts[p.part];
    const pts = p.outline.map(turn);
    const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("") + "Z";
    out.push(`<path d="${d}" fill="${part.color}" stroke="#444" stroke-width="2.5"/>`);
    // Beschriftung an die Stelle mit dem meisten Platz
    const shape = new paper.Path({ segments: pts, closed: true, insert: false });
    const b = shape.bounds;
    const at = shape.contains(b.center) ? b.center : shape.interiorPoint;
    const text = part.name + (p.mirrored ? " (gespiegelt)" : "");
    const vertical = b.height > b.width * 1.5;
    const long = Math.max(b.width, b.height);
    const short = Math.min(b.width, b.height);
    const size = Math.min(40, short * 0.6, (long * 0.9) / (text.length * 0.55));
    out.push(
      `<text x="${f(at.x)}" y="${f(at.y)}" font-size="${f(size)}" text-anchor="middle" dominant-baseline="central"${
        vertical ? ` transform="rotate(-90 ${f(at.x)} ${f(at.y)})"` : ""
      }>${esc(text)}</text>`,
    );
  }
  out.push(
    `<path d="M0 ${f(width + 45)}H300M270 ${f(width + 33)}L300 ${f(width + 45)}L270 ${f(width + 57)}M30 ${f(width + 33)}L0 ${f(width + 45)}L30 ${f(width + 57)}" fill="none" stroke="#2b6cb0" stroke-width="4"/>`,
    `<text x="320" y="${f(width + 57)}" font-size="34" fill="#2b6cb0">Fadenlauf = Webkante</text>`,
  );
  const right = Math.max(L, 720) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -90 ${f(right + 50)} ${f(width + 170)}" font-family="sans-serif" role="img" aria-label="Zuschneideplan">${out.join("")}</svg>`;
}

// ---------- Start ----------

$("print").addEventListener("click", () => window.print());
if (!parts.length) {
  document.body.classList.add("nothing");
  plan.innerHTML = `<p class="empty">Hier ist noch kein Schnittmuster. Öffne den <a href="./generator.html">Generator</a> oder den <a href="./index.html">Editor</a> und klicke dort auf „🧵 Stoffverbrauch“. Im Editor zählen nur geschlossene Formen.</p>`;
} else {
  $("title").textContent = job!.title;
  document.title = `${job!.title}: Stoffverbrauch`;
  $("back").hidden = job!.from !== "generator";
  $("back-editor").hidden = job!.from !== "editor";
  buildParts();
  settingsForm.addEventListener("input", calculate);
  settingsForm.addEventListener("submit", (e) => e.preventDefault());
  run();
}
