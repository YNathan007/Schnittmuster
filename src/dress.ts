import type paper from "paper";
import { analyseAll, assemble, box, kindOf, ROLES, type Analysed, type Kind, type Role, type Shape } from "./body/drawn";
import { seamWarnings } from "./body/pattern";
import { MM_PER_CM } from "./grid";
import type { Pleats } from "./pleats";

/** „Anziehen“ im Editor: gezeichnete Formen den Schnittteilen zuordnen und am 3D-Körper zeigen. */

type BodyView = ReturnType<typeof import("./body/view").createBodyView>;

/** Zuordnung einer Form, liegt in path.data.anziehen und wird mit gespeichert. */
export interface PartData {
  teil?: Role;
  halb?: boolean;
  /** Übertritt in cm */
  uebertritt?: number;
  /** von Hand verschobene Ecken (cm, relativ zur linken oberen Ecke) */
  marken?: Record<number, [number, number]>;
  /** Bundfalten und Bügelfalte aus dem Generator (cm, x ab der linken Kante, y ab der Taille) */
  falten?: Pleats;
  buegelfalte?: number;
}

const partOf = (path: paper.Path): PartData => path.data?.anziehen ?? {};

function toShape(path: paper.Path): Shape {
  const ring: [number, number][] = [];
  const corner: boolean[] = [];
  for (const c of path.curves) {
    if (c.length < 0.01) continue;
    const n = Math.max(1, Math.ceil(c.length / 3)); // alle 3 mm ein Punkt
    for (let i = 0; i < n; i++) {
      const p = c.getPointAt((c.length * i) / n);
      ring.push([p.x / MM_PER_CM, p.y / MM_PER_CM]);
      corner.push(i === 0);
    }
  }
  const d = partOf(path);
  return { ring, corner, role: d.teil, half: d.halb, overlap: d.uebertritt, moved: d.marken, pleats: d.falten, crease: d.buegelfalte };
}

const KINDS: Record<Kind, string> = { top: "Oberteil / Kleid", hose: "Hose", rock: "Rock" };

export function createDresser(host: HTMLElement, getPaths: () => paper.Path[], beforeChange: () => void) {
  host.innerHTML = `
    <aside class="parts">
      <h2>✂ Deine Teile</h2>
      <label class="preset" id="kindrow">Anziehen <select id="kind"></select></label>
      <ul id="notes" class="notes"></ul>
      <div id="cards"></div>
    </aside>
    <div class="body3d" id="body3d"></div>`;
  const cards = host.querySelector<HTMLElement>("#cards")!;
  const notes = host.querySelector<HTMLElement>("#notes")!;
  const kindRow = host.querySelector<HTMLElement>("#kindrow")!;
  const kindSelect = host.querySelector<HTMLSelectElement>("#kind")!;
  const stage = host.querySelector<HTMLElement>("#body3d")!;
  let view: BodyView | null = null;
  let kind: Kind | null = null;
  let paths: paper.Path[] = [];

  function change(path: paper.Path, data: PartData) {
    beforeChange();
    path.data = { ...path.data, anziehen: { ...partOf(path), ...data } };
    update();
  }

  /** Bild des Teils mit verschiebbaren Ecken */
  function drawing(path: paper.Path, a: Analysed): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const b = box(a.ring);
    const unit = Math.max(b.w / 200, b.h / 170); // cm pro Pixel
    const pad = 12 * unit;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `${b.l - pad} ${b.t - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}`);
    svg.style.width = `${(b.w + 2 * pad) / unit}px`;
    const line = document.createElementNS(NS, "path");
    line.setAttribute("d", `M${a.ring.map((p) => p.map((v) => v.toFixed(2)).join(" ")).join("L")}Z`);
    svg.append(line);
    a.marks.forEach((m, k) => {
      const dot = document.createElementNS(NS, "circle");
      const put = (p: [number, number]) => {
        dot.setAttribute("cx", String(p[0]));
        dot.setAttribute("cy", String(p[1]));
      };
      put(m.at);
      dot.setAttribute("r", String(6 * unit));
      const title = document.createElementNS(NS, "title");
      title.textContent = m.name;
      dot.append(title);
      const caption = () => (svg.parentElement!.querySelector(".caption")!.textContent = m.name);
      dot.addEventListener("pointerenter", caption);
      dot.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        caption();
        dot.setPointerCapture(ev.pointerId);
        let at = m.at;
        const corners = path.segments.map((s): [number, number] => [s.point.x / MM_PER_CM, s.point.y / MM_PER_CM]);
        const move = (e: PointerEvent) => {
          const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
          const far = (p: [number, number]) => Math.hypot(p[0] - q.x, p[1] - q.y);
          const nearest = (l: [number, number][]) => l.reduce((x, p) => (far(p) < far(x) ? p : x));
          at = nearest(a.ring);
          const c = nearest(corners); // an gezeichneten Punkten einrasten
          if (Math.hypot(c[0] - at[0], c[1] - at[1]) < 9 * unit) at = c;
          put(at);
        };
        dot.addEventListener("pointermove", move);
        const end = (e: PointerEvent) => {
          dot.removeEventListener("pointermove", move);
          if (e.type === "pointerup" && at !== m.at)
            change(path, { teil: a.role, marken: { ...partOf(path).marken, [k]: [at[0] - b.l, at[1] - b.t] } });
        };
        dot.addEventListener("pointerup", end, { once: true });
        dot.addEventListener("pointercancel", end, { once: true });
      });
      svg.append(dot);
    });
    return svg;
  }

  function card(path: paper.Path, a: Analysed): HTMLElement {
    const el = document.createElement("div");
    el.className = "card";
    const data = partOf(path);
    const foldable = ["vorderteil", "ruecken", "rockvorne", "rockhinten"].includes(a.role);
    const overlap = ["bund", "saumbund", "aermelbund"].includes(a.role) || (a.role === "vorderteil" && a.half);
    el.innerHTML = `
      <select aria-label="Welches Teil ist das?">${Object.entries(ROLES)
        .map(([k, v]) => `<option value="${k}"${k === a.role ? " selected" : ""}>${v}${k === a.role && !data.teil ? " (vermutet)" : ""}</option>`)
        .join("")}</select>
      ${foldable ? `<label class="check" title="Nur die Hälfte ist gezeichnet, die andere Seite wird gespiegelt"><input type="checkbox" class="half"${a.half ? " checked" : ""} /> halbes Teil (wird gespiegelt)</label>` : ""}
      ${overlap ? `<label class="check" title="So viel liegt beim Schließen übereinander">Übertritt <input type="number" class="overlap" min="0" max="15" step="0.5" value="${data.uebertritt ?? 0}" /> cm</label>` : ""}`;
    el.append(drawing(path, a));
    const caption = document.createElement("p");
    caption.className = "caption";
    if (a.marks.length) caption.textContent = "Sitzt eine Ecke falsch? Punkt ziehen.";
    el.append(caption);
    if (a.problem) {
      const p = document.createElement("p");
      p.className = "problem";
      p.textContent = a.problem;
      el.append(p);
    }
    el.querySelector("select")!.addEventListener("change", (e) =>
      change(path, { teil: (e.target as HTMLSelectElement).value as Role, halb: undefined, marken: undefined }),
    );
    el.querySelector(".half")?.addEventListener("change", (e) =>
      change(path, { teil: a.role, halb: (e.target as HTMLInputElement).checked, marken: undefined }),
    );
    el.querySelector(".overlap")?.addEventListener("change", (e) => {
      const v = parseFloat((e.target as HTMLInputElement).value);
      change(path, { teil: a.role, uebertritt: Math.min(15, Math.max(0, v || 0)) });
    });
    return el;
  }

  function update() {
    const all = getPaths();
    paths = all.filter((p) => p.closed && Math.abs(p.area) > 100);
    const shapes = paths.map(toShape);
    const list = analyseAll(shapes);
    cards.replaceChildren(...list.map((a, i) => card(paths[i], a)));

    const kinds = [...new Set(list.map((a) => kindOf(a.role)).filter((k): k is Kind => !!k))];
    if (!kind || !kinds.includes(kind)) kind = kinds[0] ?? null;
    kindRow.hidden = kinds.length < 2;
    kindSelect.innerHTML = kinds.map((k) => `<option value="${k}"${k === kind ? " selected" : ""}>${KINDS[k]}</option>`).join("");

    const result = kind ? assemble(kind, shapes, list) : { pattern: null, notes: [] };
    const lines = [...result.notes];
    if (!paths.length)
      lines.push("Noch keine geschlossene Form da. Zeichne ein Teil und klicke zum Schließen auf den ersten Punkt.");
    else if (!result.pattern) lines.push("Wähle unten aus, welche Form welches Teil ist.");
    else for (const w of seamWarnings(result.pattern)) lines.push(`Die Nähte passen nicht genau zusammen. ${w}.`);
    notes.replaceChildren(
      ...lines.map((t) => {
        const li = document.createElement("li");
        li.textContent = t;
        return li;
      }),
    );
    if (result.pattern) view?.wear("eigen", result.pattern, {});
    else view?.undress();
  }
  kindSelect.addEventListener("change", () => {
    kind = kindSelect.value as Kind;
    update();
  });

  return {
    async show(on: boolean) {
      host.hidden = !on;
      if (on && !view) {
        try {
          const { createBodyView } = await import("./body/view");
          view ??= createBodyView(stage, false);
        } catch (e) {
          console.error(e);
          stage.textContent =
            "Die 3D-Ansicht konnte nicht gestartet werden. Bitte die Seite neu laden oder einen aktuellen Browser benutzen.";
        }
      }
      view?.setVisible(!host.hidden);
      if (!host.hidden) update();
    },
  };
}
