import * as THREE from "three";
import type { Fabric } from "./fabric";

/** Oberfläche des Stoffs: gewebt, gestrickt, Köper oder Filz, passend zu Dicke und Dehnbarkeit. */

type Weave = "jersey" | "strick" | "leinwand" | "koeper" | "filz" | "glatt";

const kindOf = (f: Fabric): Weave =>
  f.dehnung >= 8 ? (f.dicke < 40 ? "jersey" : "strick") : f.dicke < 20 ? "glatt" : f.dicke < 58 ? "leinwand" : f.dicke < 90 ? "koeper" : "filz";

/** cm: so groß ist ein Bild auf dem Stoff. bump: Tiefe, tint: wie stark das Muster auch die Farbe ändert */
const LOOK: Record<Weave, { cm: number; bump: number; tint: number; rough: number; sheen: number }> = {
  jersey: { cm: 3, bump: 0.5, tint: 0.1, rough: 0.9, sheen: 0.25 },
  strick: { cm: 5, bump: 1.1, tint: 0.16, rough: 0.95, sheen: 0.35 },
  leinwand: { cm: 2.5, bump: 0.5, tint: 0.12, rough: 0.85, sheen: 0.1 },
  koeper: { cm: 3, bump: 0.9, tint: 0.3, rough: 0.88, sheen: 0 },
  filz: { cm: 7, bump: 1.1, tint: 0.2, rough: 1, sheen: 0.5 },
  glatt: { cm: 4, bump: 0.08, tint: 0.03, rough: 0.42, sheen: 0.3 },
};

const SIZE = 256;

/** Höhe des Musters (0 bis 1) an einem Bildpunkt; u und v laufen von 0 bis 1 und wiederholen sich. */
function height(kind: Weave, u: number, v: number): number {
  const wave = (x: number) => 0.5 + 0.5 * Math.cos(x * Math.PI * 2);
  if (kind === "jersey" || kind === "strick") {
    // Maschen: kleine V in Reihen
    const [cols, rows] = kind === "jersey" ? [22, 28] : [10, 13];
    const x = (u * cols) % 1;
    const side = Math.abs(x - 0.5) * 2;
    const y = (v * rows + side * 0.55) % 1;
    return Math.sqrt(Math.max(0, 1 - (side * 1.9 - 1) ** 2)) * (0.45 + 0.55 * wave(y));
  }
  if (kind === "koeper") {
    const n = 24;
    return 0.75 * wave(u * n + v * n) + 0.25 * wave(v * 2 * n);
  }
  const n = 26; // Leinwandbindung: Fäden liegen abwechselnd oben und unten
  const over = (Math.floor(u * n) + Math.floor(v * n)) % 2;
  return over ? wave(((u * n) % 1) - 0.5) : 0.85 * wave(((v * n) % 1) - 0.5);
}

function texture(paint: (v: number, rnd: number) => number, kind: Weave): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(SIZE, SIZE);
  // Fester Zufall, damit der Stoff bei jedem Laden gleich aussieht
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const noise = Float32Array.from({ length: SIZE * SIZE }, random);
  if (kind === "filz")
    for (let r = 0; r < 2; r++) {
      const s = noise.slice();
      for (let i = 0; i < s.length; i++) {
        const [x, y] = [i % SIZE, Math.floor(i / SIZE)];
        noise[i] = (s[i] + s[((x + 1) % SIZE) + y * SIZE] + s[x + ((y + 1) % SIZE) * SIZE] + s[((x + 1) % SIZE) + ((y + 1) % SIZE) * SIZE]) / 4;
      }
    }
  for (let i = 0; i < SIZE * SIZE; i++) {
    const h = kind === "filz" ? (noise[i] - 0.5) * 2.5 + 0.5 : height(kind, (i % SIZE) / SIZE, Math.floor(i / SIZE) / SIZE);
    const v = 255 * Math.min(1, Math.max(0, paint(h, noise[i])));
    img.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.setScalar(1 / LOOK[kind].cm);
  t.anisotropy = 8;
  return t;
}

const cache = new Map<Weave, { bump: THREE.Texture; map: THREE.Texture }>();

/** Stellt das Material auf den Stoff ein. plain: ohne Farbmuster (für „Sitz einfärben“) */
export function applyTextile(mat: THREE.MeshPhysicalMaterial, fabric: Fabric, color: string, plain: boolean) {
  const kind = kindOf(fabric);
  const look = LOOK[kind];
  let t = cache.get(kind);
  if (!t) {
    const map = texture((h, rnd) => 1 - look.tint * (1 - h) - 0.05 * rnd, kind);
    map.colorSpace = THREE.SRGBColorSpace;
    cache.set(kind, (t = { bump: texture((h, rnd) => h * 0.9 + rnd * 0.1, kind), map }));
  }
  mat.bumpMap = t.bump;
  mat.bumpScale = look.bump;
  mat.map = plain ? null : t.map;
  mat.roughness = look.rough;
  mat.sheen = plain ? 0 : look.sheen;
  mat.sheenRoughness = 0.6;
  mat.sheenColor.set(color).lerp(new THREE.Color("#ffffff"), 0.4);
  mat.needsUpdate = true;
}
