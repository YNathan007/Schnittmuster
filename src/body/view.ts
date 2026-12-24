import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Measures } from "../generator/garments";
import { buildBody, type Body, type BodyParams } from "./body";
import { buildDrape, type Drape } from "./cloth";
import { clothMesh as buildClothMesh, type ClothMesh } from "./clothmesh";
import { DEFAULT_FABRIC, FABRICS, type Fabric } from "./fabric";
import { fitRows } from "./fit";
import type { Pattern } from "./pattern";
import { applyTextile } from "./textile";

/** 3D-Ansicht: Körper mit Reglern, darauf ein Kleidungsstück aus dem Generator oder dem Editor. */

const STORE = "schnittmuster-koerper";

interface Slider {
  key: keyof BodyParams;
  label: string;
  min: number;
  max: number;
  step: number;
}
const S = (key: keyof BodyParams, label: string, min: number, max: number, step = 0.5): Slider => ({ key, label, min, max, step });

const SIZES: Slider[] = [
  S("groesse", "Körpergröße", 100, 210, 1),
  S("brust", "Brustumfang", 50, 160),
  S("taille", "Taillenumfang", 45, 160),
  S("huefte", "Hüftumfang", 50, 170),
  S("schulter", "Schulterbreite", 24, 60),
  S("hals", "Halsumfang", 22, 55),
  S("oberarm", "Oberarmumfang", 14, 55),
  S("armlaenge", "Armlänge", 32, 80),
  S("oberschenkel", "Oberschenkelumfang", 28, 95),
];
const SHAPES: Slider[] = [S("bueste", "Busen", 0, 100, 1), S("bauch", "Bauch", 0, 100, 1), S("po", "Po", 0, 100, 1)];

const DEFAULT: BodyParams = {
  groesse: 172, brust: 96, taille: 80, huefte: 100, schulter: 44, hals: 38, oberarm: 30, handgelenk: 17,
  armlaenge: 62, oberschenkel: 57, bueste: 0, bauch: 10, po: 40,
};

const body = (
  groesse: number, brust: number, taille: number, huefte: number, schulter: number, hals: number, oberarm: number,
  handgelenk: number, armlaenge: number, oberschenkel: number, bueste: number, bauch: number, po: number,
): BodyParams => ({ groesse, brust, taille, huefte, schulter, hals, oberarm, handgelenk, armlaenge, oberschenkel, bueste, bauch, po });

const PRESETS: Record<string, BodyParams> = {
  "Frau, schlank (36)": body(168, 84, 68, 93, 38, 33, 26, 15, 59, 53, 45, 5, 45),
  "Frau, mittel (40)": body(168, 92, 76, 101, 39.5, 35, 29, 16, 59.5, 58, 55, 12, 50),
  "Frau, kräftig (48)": body(168, 112, 97, 119, 42.5, 39, 36, 17.5, 61, 68, 75, 45, 60),
  "Mann, schlank (S)": body(178, 90, 76, 92, 43, 37, 28, 16.5, 63, 53, 0, 5, 25),
  "Mann, mittel (L)": body(181, 104, 92, 105, 47, 41, 33, 18, 65, 59, 0, 20, 30),
  "Mann, kräftig (XXL)": body(183, 122, 116, 118, 50, 45, 38, 19.5, 66, 66, 10, 65, 35),
  "Kind (128)": body(128, 64, 58, 69, 30, 28, 19, 13, 43, 37, 0, 10, 25),
};

interface Saved {
  params: BodyParams;
  linked: boolean;
  color: string;
  fit: boolean;
  /** Stoff lässt sich mit Maus oder Finger ziehen */
  touch: boolean;
  /** Stoff je Kleidungsstück (Schlüssel wie in DEFAULT_FABRIC) */
  fabrics: Record<string, Fabric>;
}

const STAGE = `
  <div class="view3d">
    <canvas></canvas>
    <div class="viewbar">
      <button type="button" data-view="0">Vorne</button>
      <button type="button" data-view="90">Seite</button>
      <button type="button" data-view="180">Hinten</button>
      <label class="check" title="Zeigt, wo der Stoff spannt und wo er weit absteht"><input type="checkbox" id="fitcolors" /> Sitz einfärben</label>
      <label class="check" title="Stoff mit Maus oder Finger ziehen. Neben der Kleidung ziehen dreht die Ansicht."><input type="checkbox" id="touch" /> ✋ Stoff ziehen</label>
      <button type="button" id="redress" hidden>↺ Neu anziehen</button>
    </div>
    <div class="legend" id="legend" hidden><span>spannt</span><i></i><span>weit</span></div>
    <div class="status3d"><span id="status3d">3D wird geladen…</span></div>
  </div>
  <aside class="bodypanel"></aside>`;

function load(): Saved {
  const s: Saved = { params: { ...DEFAULT }, linked: true, color: "#4a78b5", fit: false, touch: true, fabrics: {} };
  try {
    const o = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    for (const { key, min, max } of [...SIZES, ...SHAPES, S("handgelenk", "", 10, 25)])
      if (typeof o.params?.[key] === "number") s.params[key] = Math.min(max, Math.max(min, o.params[key]));
    if (typeof o.linked === "boolean") s.linked = o.linked;
    if (typeof o.fit === "boolean") s.fit = o.fit;
    if (typeof o.touch === "boolean") s.touch = o.touch;
    if (/^#[0-9a-f]{6}$/i.test(o.color)) s.color = o.color;
    for (const [k, f] of Object.entries<any>(o.fabrics ?? {}))
      if (typeof f?.dicke === "number" && typeof f?.dehnung === "number") s.fabrics[k] = { dicke: f.dicke, dehnung: f.dehnung };
  } catch {}
  return s;
}

const cm = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");

const FORWARD = new THREE.Vector3(0, 0, 1);

/** Knopf mit Rand und vier Löchern, liegt flach und zeigt nach vorne (z) */
function buttonShape(): THREE.BufferGeometry {
  const disc = new THREE.Shape().absarc(0, 0, 0.72, 0, Math.PI * 2);
  for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) disc.holes.push(new THREE.Path().absarc(x * 0.19, y * 0.19, 0.09, 0, Math.PI * 2, true));
  return new THREE.ExtrudeGeometry(disc, { depth: 0.12, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 10 });
}

/** fromForm: Es gibt links ein Formular mit Körpermaßen, die der Körper übernehmen kann. */
export function createBodyView(host: HTMLElement, fromForm: boolean) {
  host.innerHTML = STAGE;
  const stage = host.querySelector<HTMLElement>(".view3d")!;
  const panel = host.querySelector<HTMLElement>(".bodypanel")!;
  const state = load();
  let current: { id: string; pattern: Pattern; known: Measures } | null = null;
  const fabric = (): Fabric => {
    const id = current?.id ?? "eigen";
    return state.fabrics[id] ?? FABRICS[DEFAULT_FABRIC[id]];
  };

  // ---------- Bedienfeld ----------
  const row = (s: Slider, unit: string) => `
    <label class="slider"><span>${s.label}</span><output data-out="${s.key}"></output>
      <input type="range" data-key="${s.key}" data-unit="${unit}" min="${s.min}" max="${s.max}" step="${s.step}" /></label>`;
  panel.innerHTML = `
    <h2>🧵 Stoff</h2>
    <label class="preset">Stoffart
      <select id="fabrickind">${Object.keys(FABRICS).map((k) => `<option>${k}</option>`).join("")}<option value="" hidden>selbst eingestellt</option></select>
    </label>
    <label class="slider"><span>Dicke</span><output id="out-dicke"></output>
      <input type="range" data-fabric="dicke" min="0" max="100" step="1" /></label>
    <label class="slider"><span>Dehnbarkeit</span><output id="out-dehnung"></output>
      <input type="range" data-fabric="dehnung" min="0" max="50" step="1" /></label>
    <label class="slider"><span>Farbe</span><input type="color" id="clothcolor" /></label>
    <h2>🧍 Körper</h2>
    <label class="check"${fromForm ? "" : " hidden"}><input type="checkbox" id="linked" /> Deine Maße von links übernehmen</label>
    <label class="preset">Beispielkörper
      <select id="preset"><option value="">auswählen…</option>${Object.keys(PRESETS).map((k) => `<option>${k}</option>`).join("")}</select>
    </label>
    <h3>Sitz</h3>
    <table id="fit"><thead><tr><th></th><th>Körper</th><th>Kleidung</th><th></th></tr></thead><tbody></tbody></table>
    <p class="note">Die Weite ist aus dem Schnitt berechnet. Der Faltenwurf in 3D ist eine Annäherung und ersetzt kein Probeteil.</p>
    <h3>Maße</h3>
    ${SIZES.map((s) => row(s, " cm")).join("")}
    <h3>Form</h3>
    ${SHAPES.map((s) => row(s, "")).join("")}`;
  const inputs = [...panel.querySelectorAll<HTMLInputElement>("input[data-key]")];
  const linked = panel.querySelector<HTMLInputElement>("#linked")!;
  const preset = panel.querySelector<HTMLSelectElement>("#preset")!;
  const fitBody = panel.querySelector("#fit tbody")!;
  const status = stage.querySelector<HTMLElement>("#status3d")!;
  const fitToggle = stage.querySelector<HTMLInputElement>("#fitcolors")!;
  const touchToggle = stage.querySelector<HTMLInputElement>("#touch")!;
  const redress = stage.querySelector<HTMLButtonElement>("#redress")!;
  const fabricSelect = panel.querySelector<HTMLSelectElement>("#fabrickind")!;
  const fabricInputs = [...panel.querySelectorAll<HTMLInputElement>("[data-fabric]")];
  const colorInput = panel.querySelector<HTMLInputElement>("#clothcolor")!;
  const legend = stage.querySelector<HTMLElement>("#legend")!;

  function syncPanel() {
    for (const i of inputs) {
      const key = i.dataset.key as keyof BodyParams;
      i.value = String(state.params[key]);
      panel.querySelector(`[data-out=${key}]`)!.textContent = cm(state.params[key]) + i.dataset.unit;
    }
    const f = fabric();
    for (const i of fabricInputs) i.value = String(f[i.dataset.fabric as keyof Fabric]);
    fabricSelect.value = Object.keys(FABRICS).find((k) => FABRICS[k].dicke === f.dicke && FABRICS[k].dehnung === f.dehnung) ?? "";
    panel.querySelector("#out-dicke")!.textContent = f.dicke < 25 ? "dünn" : f.dicke < 50 ? "mittel" : f.dicke < 85 ? "dick" : "sehr dick";
    panel.querySelector("#out-dehnung")!.textContent = f.dehnung < 4 ? "fest" : `${f.dehnung} %`;
    linked.checked = state.linked;
    fitToggle.checked = state.fit;
    touchToggle.checked = state.touch;
    colorInput.value = state.color;
    legend.hidden = !state.fit;
    localStorage.setItem(STORE, JSON.stringify(state));
  }

  /** Maße aus dem Formular links auf den Körper übertragen. */
  function pullMeasures() {
    if (!state.linked || !current) return;
    for (const key of Object.keys(state.params) as (keyof BodyParams)[]) if (key in current.known) state.params[key] = current.known[key];
  }

  // ---------- Szene ----------
  const canvas = stage.querySelector("canvas")!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#efece6");
  const camera = new THREE.PerspectiveCamera(28, 1, 10, 3000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 90;
  controls.maxDistance = 900;
  controls.maxPolarAngle = Math.PI * 0.55;
  controls.addEventListener("change", () => (dirty = true));

  // Weiches Licht wie in einem hellen Raum, dazu eine Hauptlampe von vorne oben
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();
  const sun = new THREE.DirectionalLight("#fff4e8", 1.75);
  sun.position.set(150, 390, 170);
  sun.target.position.set(0, 90, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 190, bottom: -170, near: 50, far: 800 });
  sun.shadow.normalBias = 0.8;
  sun.shadow.radius = 4;
  const fill = new THREE.DirectionalLight("#dfe8ff", 0.9);
  fill.position.set(-200, 150, -250);
  scene.add(sun, sun.target, fill);

  // Boden, der am Rand in den Hintergrund ausläuft, mit weichem Schatten unter den Füßen
  const blob = document.createElement("canvas");
  blob.width = blob.height = 256;
  const ink = blob.getContext("2d")!;
  const fade = ink.createRadialGradient(128, 128, 0, 128, 128, 128);
  fade.addColorStop(0, "#cfc6b8");
  fade.addColorStop(0.12, "#ddd6ca");
  fade.addColorStop(0.45, "#e2dcd1");
  fade.addColorStop(1, "rgba(239,236,230,0)");
  ink.fillStyle = fade;
  ink.fillRect(0, 0, 256, 256);
  const ground = new THREE.CanvasTexture(blob);
  ground.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(150, 64), new THREE.MeshBasicMaterial({ map: ground, transparent: true, toneMapped: false }));
  const shadow = new THREE.Mesh(floor.geometry, new THREE.ShadowMaterial({ opacity: 0.16 }));
  floor.rotation.x = shadow.rotation.x = -Math.PI / 2;
  floor.position.y = -0.1;
  shadow.receiveShadow = true;
  floor.renderOrder = -2;
  shadow.renderOrder = -1;
  scene.add(floor, shadow);

  const bodyMesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshPhysicalMaterial({
      color: "#d2b09a",
      roughness: 0.58,
      sheen: 0.35,
      sheenRoughness: 0.5,
      sheenColor: "#ffb59a",
      vertexColors: true,
      // Haut etwas nach hinten rücken, damit sie nie durch eng anliegenden Stoff schimmert
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 4,
    }),
  );
  bodyMesh.castShadow = bodyMesh.receiveShadow = true;
  const clothMat = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, vertexColors: true, specularIntensity: 0.35 });
  const clothMesh = new THREE.Mesh(new THREE.BufferGeometry(), clothMat);
  clothMesh.castShadow = clothMesh.receiveShadow = true;
  const seamLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: "#1a202c", transparent: true, opacity: 0.55 }),
  );
  const buttons = new THREE.InstancedMesh(
    buttonShape(),
    new THREE.MeshStandardMaterial({ color: "#2d2a26", roughness: 0.35 }),
    40,
  );
  const pocketLines = new THREE.LineSegments(new THREE.BufferGeometry(), seamLines.material);
  for (const o of [clothMesh, seamLines, pocketLines, buttons]) o.frustumCulled = false;
  scene.add(bodyMesh, clothMesh, seamLines, pocketLines, buttons);

  let shape: Body | null = null;
  let drape: Drape | null = null;
  let cloth: ClothMesh | null = null;
  let rough = false; // Körper ist gerade nur als schnelle Vorschau da
  let steps = 0;
  let settled = true;
  let dirty = true;
  let visible = false;
  let framed = "";

  /** Kamera auf das Kleidungsstück richten. */
  function frame(angle: number) {
    if (!shape) return;
    const h = state.params.groesse;
    const y = h * 0.5;
    const dist = (h * 0.62) / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect * 1.35);
    controls.target.set(0, y, 0);
    camera.position.set(Math.sin(angle) * dist, y + h * 0.12, Math.cos(angle) * dist);
    controls.update();
    dirty = true;
  }

  const TIGHT = new THREE.Color("#c53030");
  const OK = new THREE.Color("#f3ead2");
  const LOOSE = new THREE.Color("#2b6cb0");

  function paint() {
    if (!drape || !cloth) return;
    clothMat.color.set(state.fit ? "#ffffff" : state.color);
    applyTextile(clothMat, fabric(), state.color, state.fit);
    seamLines.material.color.set(state.fit ? "#1a202c" : state.color).multiplyScalar(state.fit ? 1 : 0.3);
    dirty = true;
    const attr = clothMesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    if (!state.fit) {
      cloth.shade.forEach((v, i) => attr.setXYZ(i, v, v, v));
      attr.needsUpdate = true;
      return;
    }
    // Dehnung und Abstand über die Nachbarn glätten, damit einzelne Punkte nicht flackern
    const { index } = drape;
    const relax = (v: Float32Array) => {
      for (let r = 0; r < 3; r++) {
        const s = v.slice();
        const n = new Float32Array(v.length).fill(1);
        for (let i = 0; i < index.length; i++) {
          const j = i % 3 === 2 ? i - 2 : i + 1;
          s[index[i]] += v[index[j]];
          s[index[j]] += v[index[i]];
          n[index[i]]++;
          n[index[j]]++;
        }
        v = s.map((q, i) => q / n[i]);
      }
      return v;
    };
    const give = (fabric().dehnung / 100) * 0.4;
    const strain = relax(drape.strain());
    const gap = relax(drape.gap());
    const c = new THREE.Color();
    const { from } = cloth;
    const between = (v: Float32Array, i: number) => (v[from[i * 2]] + v[from[i * 2 + 1]]) / 2;
    for (let i = 0; i < from.length / 2; i++) {
      const tight = Math.min(1, Math.max(0, (between(strain, i) - 0.035 - give) / (0.06 + give * 0.5)));
      const loose = Math.min(1, Math.max(0, (between(gap, i) - 1.5) / 5));
      c.copy(OK).lerp(LOOSE, loose).lerp(TIGHT, tight);
      attr.setXYZ(i, c.r, c.g, c.b);
    }
    attr.needsUpdate = true;
  }

  function refreshCloth() {
    if (!drape || !cloth) return;
    cloth.update();
    const g = clothMesh.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.getAttribute("normal").needsUpdate = true;
    seamLines.geometry.getAttribute("position").needsUpdate = true;
    const n = cloth.simNormals;
    const patch = pocketLines.geometry.getAttribute("position") as THREE.BufferAttribute;
    const { at: corner, weight } = drape.pockets;
    for (let i = 0; i < patch.array.length; i++) {
      const p = Math.floor(i / 3) * 3;
      const k = i % 3;
      patch.array[i] = 0;
      for (let c = p; c < p + 3; c++) patch.array[i] += weight[c] * (drape.positions[corner[c] * 3 + k] + n[corner[c] * 3 + k] * 0.25);
    }
    patch.needsUpdate = true;
    const m = new THREE.Matrix4();
    const [at, out, turn, one] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)];
    drape.buttons.forEach((v, i) => {
      out.fromArray(n, v * 3);
      at.fromArray(drape!.positions, v * 3).addScaledVector(out, 0.2);
      buttons.setMatrixAt(i, m.compose(at, turn.setFromUnitVectors(FORWARD, out), one));
    });
    buttons.count = drape.buttons.length;
    buttons.instanceMatrix.needsUpdate = true;
    paint();
  }

  /** Netz des Körpers zeigen. Das feine dauert etwas, deshalb kommt beim Verstellen zuerst eine Vorschau. */
  function showBody(coarse: boolean) {
    if (!shape) return;
    const mesh = shape.mesh(coarse);
    rough = coarse;
    bodyMesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    // In Vertiefungen wird die Haut dunkler und wärmer
    const tone = new Float32Array(mesh.positions.length);
    mesh.shade.forEach((v, i) => tone.set([v ** 0.8, v ** 1.15, v ** 1.3], i * 3));
    g.setAttribute("color", new THREE.BufferAttribute(tone, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
    bodyMesh.geometry = g;
    dirty = true;
  }

  function dress() {
    if (!shape || !current) return;
    letGo();
    redress.hidden = true;
    drape = buildDrape(current.pattern, shape, fabric());
    cloth = buildClothMesh(drape, 0.12 + 0.0035 * fabric().dicke);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(cloth.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(cloth.normals, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(cloth.uv, 2));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(cloth.positions.length), 3));
    g.setIndex(new THREE.BufferAttribute(cloth.index, 1));
    clothMesh.geometry.dispose();
    clothMesh.geometry = g;
    const l = new THREE.BufferGeometry();
    l.setAttribute("position", new THREE.BufferAttribute(cloth.lines.positions, 3));
    l.setIndex(new THREE.BufferAttribute(cloth.lines.index, 1));
    seamLines.geometry.dispose();
    seamLines.geometry = l;
    pocketLines.geometry.dispose();
    pocketLines.geometry = new THREE.BufferGeometry();
    pocketLines.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(drape.pockets.at.length), 3));
    clothMesh.visible = seamLines.visible = pocketLines.visible = buttons.visible = false;
    steps = 0;
    settled = false;
    status.textContent = "Kleidung wird angezogen…";
    paint();
    fitBody.innerHTML = fitRows(current.pattern, state.params, shape, fabric())
      .map(
        (r) =>
          `<tr><td>${r.label}</td><td>${cm(r.body)}</td><td>${cm(r.garment)}</td><td><span class="verdict ${r.verdict.replace(" ", "-")}">${r.verdict}</span></td></tr>`,
      )
      .join("");
  }

  /** Neu aufbauen, sobald kurz keine Eingabe mehr kommt. */
  let timer = 0;
  let bodyStale = false;
  function rebuild(delay = 0, sameBody = false) {
    bodyStale ||= !sameBody;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const first = !shape;
      if (first || bodyStale) {
        shape = buildBody(state.params);
        showBody(true);
      }
      bodyStale = false;
      dress();
      if (first || framed !== String(state.params.groesse)) {
        if (first) frame(0.35);
        else controls.target.y = state.params.groesse * 0.5;
        controls.update();
        framed = String(state.params.groesse);
      }
      dirty = true;
    }, delay);
  }

  function resize() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(stage);

  let lastTick = 0;
  function tick() {
    if (!visible) return;
    requestAnimationFrame(tick);
    if (drape && !settled) {
      // Dauert das Zeichnen lange (schwache Grafikkarte), mehr Schritte pro Bild rechnen
      const now = performance.now();
      const until = now + Math.min(120, Math.max(14, (now - lastTick) * 0.5));
      let move = Infinity;
      do {
        move = drape.step(2);
        steps += 2;
      } while (performance.now() < until);
      if (move < Infinity) {
        clothMesh.visible = seamLines.visible = pocketLines.visible = buttons.visible = true;
        refreshCloth();
      }
      if (!held && (move < 0.004 || steps > 700)) {
        settled = true;
        status.textContent = "";
      }
    }
    if (settled && rough) showBody(false);
    lastTick = performance.now();
    if (dirty) {
      dirty = false;
      renderer.render(scene, camera);
    }
  }

  // ---------- Stoff anfassen ----------
  /** Finger oder Maus, die gerade Stoff hält. Gezogen wird in einer Ebene parallel zum Bildschirm. */
  let held: { pointer: number; plane: THREE.Plane; start: THREE.Vector3 } | null = null;
  const ray = new THREE.Raycaster();
  const aim = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
  };
  const clothAt = (e: PointerEvent) => {
    if (!state.touch || !cloth || !clothMesh.visible) return null;
    aim(e);
    clothMesh.geometry.boundingSphere = null; // der Stoff hat sich seit dem letzten Mal bewegt
    const hit = ray.intersectObject(clothMesh)[0];
    return hit?.face ? { point: hit.point, distance: hit.distance, corner: cloth.from[hit.face.a * 2] } : null;
  };
  function letGo() {
    if (!held) return;
    held = null;
    drape?.release();
    steps = 0;
    canvas.style.cursor = "";
  }
  // Vor der Kamerasteuerung prüfen: Wer Stoff trifft, zieht ihn, sonst dreht sich die Ansicht
  stage.addEventListener(
    "pointerdown",
    (e) => {
      if (e.target !== canvas || e.button !== 0) return;
      if (held) return e.stopPropagation(); // zweiter Finger
      const hit = clothAt(e);
      if (!hit || !drape || (ray.intersectObject(bodyMesh)[0]?.distance ?? Infinity) < hit.distance) return;
      e.stopPropagation();
      canvas.setPointerCapture(e.pointerId);
      held = { pointer: e.pointerId, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), hit.point), start: hit.point };
      drape.grab(hit.corner);
      settled = false;
      redress.hidden = false;
      canvas.style.cursor = "grabbing";
    },
    { capture: true },
  );
  canvas.addEventListener("pointermove", (e) => {
    if (!held) {
      if (e.pointerType === "mouse" && !e.buttons) canvas.style.cursor = clothAt(e) ? "move" : "";
      return;
    }
    if (e.pointerId !== held.pointer) return;
    aim(e);
    const to = ray.ray.intersectPlane(held.plane, new THREE.Vector3());
    if (to) drape?.pull(to.x - held.start.x, to.y - held.start.y, to.z - held.start.z);
  });
  for (const end of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    canvas.addEventListener(end, (e) => {
      if (e.pointerId === held?.pointer) letGo();
    });
  touchToggle.addEventListener("change", () => {
    state.touch = touchToggle.checked;
    syncPanel();
  });
  redress.addEventListener("click", () => rebuild(0, true));

  // ---------- Eingaben ----------
  for (const i of inputs)
    i.addEventListener("input", () => {
      const key = i.dataset.key as keyof BodyParams;
      state.params[key] = parseFloat(i.value);
      // Wer ein Maß von Hand verstellt, das links steht, möchte einen anderen Körper sehen
      if (current && key in current.known) state.linked = false;
      preset.value = "";
      syncPanel();
      rebuild(120);
    });
  linked.addEventListener("change", () => {
    state.linked = linked.checked;
    if (state.linked && current) {
      // Was im Formular nicht vorkommt, soll nicht vom vorherigen Beispielkörper übrig bleiben
      preset.value = "";
      state.params = { ...DEFAULT, groesse: state.params.groesse, oberschenkel: Math.round(current.known.huefte * 0.57 * 2) / 2 };
    }
    pullMeasures();
    syncPanel();
    rebuild();
  });
  preset.addEventListener("change", () => {
    if (!preset.value) return;
    state.params = { ...PRESETS[preset.value] };
    state.linked = false;
    syncPanel();
    rebuild();
  });
  const setFabric = (f: Fabric, delay: number) => {
    state.fabrics[current?.id ?? "eigen"] = { ...f };
    syncPanel();
    rebuild(delay, true);
  };
  fabricSelect.addEventListener("change", () => setFabric(FABRICS[fabricSelect.value], 0));
  for (const i of fabricInputs)
    i.addEventListener("input", () => setFabric({ ...fabric(), [i.dataset.fabric!]: parseFloat(i.value) }, 150));
  fitToggle.addEventListener("change", () => {
    state.fit = fitToggle.checked;
    syncPanel();
    paint();
  });
  colorInput.addEventListener("input", () => {
    state.color = colorInput.value;
    state.fit = false;
    syncPanel();
    paint();
  });
  for (const b of stage.querySelectorAll<HTMLButtonElement>("[data-view]"))
    b.addEventListener("click", () => frame((parseFloat(b.dataset.view!) * Math.PI) / 180));

  return {
    /** Neues Schnittmuster anziehen. „known“ sind alle eingegebenen Körpermaße, auch von anderen Kleidungsstücken. */
    wear(id: string, pattern: Pattern, known: Measures) {
      current = { id, pattern, known };
      pullMeasures();
      syncPanel();
      rebuild(shape ? 120 : 0);
    },
    /** Nichts anziehen, nur den Körper zeigen. */
    undress() {
      letGo();
      redress.hidden = true;
      current = null;
      drape = cloth = null;
      settled = true;
      status.textContent = "";
      fitBody.innerHTML = "";
      clothMesh.visible = seamLines.visible = pocketLines.visible = buttons.visible = false;
      syncPanel();
      rebuild(0, true);
    },
    setVisible(on: boolean) {
      if (on === visible) return;
      visible = on;
      if (on) {
        resize();
        tick();
      }
    },
  };
}
