import type { Drape } from "./cloth";

/**
 * Netz zum Zeichnen des Stoffs. Die Simulation rechnet mit rund 1,5 cm großen Dreiecken; hier wird jedes
 * in vier geteilt und nach den Normalen gewölbt, damit Falten rund aussehen. Offene Kanten bekommen Stoffdicke.
 */
export interface ClothMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Helligkeit je Punkt: Faltentäler sind dunkler */
  shade: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  /** je gezeichnetem Punkt zwei Punkte der Simulation, dazwischen liegt er */
  from: Uint32Array;
  /** Nähte und Säume als Linien */
  lines: { positions: Float32Array; index: Uint32Array };
  /** Normalen der Simulationspunkte */
  simNormals: Float32Array;
  /** Nach jedem Simulationsschritt aufrufen */
  update: () => void;
}

export function clothMesh(drape: Drape, thickness: number): ClothMesh {
  const { source, uv: flat, index: tri } = drape.render;
  const pos = drape.positions;
  const from: number[] = [];
  const uv: number[] = Array.from(flat);
  for (const s of source) from.push(s, s);
  const index: number[] = [];

  // Kantenmitten
  const mids = new Map<number, number>();
  const size = source.length;
  const mid = (a: number, b: number) => {
    const key = Math.min(a, b) * size + Math.max(a, b);
    let m = mids.get(key);
    if (m === undefined) {
      m = from.length / 2;
      mids.set(key, m);
      from.push(source[a], source[b]);
      uv.push((flat[a * 2] + flat[b * 2]) / 2, (flat[a * 2 + 1] + flat[b * 2 + 1]) / 2);
    }
    return m;
  };
  // Wie oft kommt eine Kante im vernähten Stoff vor? Nur einmal = offener Rand
  const used = new Map<number, number>();
  const n = pos.length / 3;
  const simKey = (a: number, b: number) => Math.min(source[a], source[b]) * n + Math.max(source[a], source[b]);
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]];
    const [ab, bc, ca] = [mid(a, b), mid(b, c), mid(c, a)];
    index.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) used.set(simKey(p, q), (used.get(simKey(p, q)) ?? 0) + 1);
  }
  // Stoffdicke am Rand: schmaler Streifen nach innen. rim: außen liegender Punkt, zu dem ein Randpunkt gehört
  const rim: number[] = [];
  const outer = from.length / 2;
  for (let i = 0; i < tri.length; i++) {
    const [a, b] = [tri[i], tri[i % 3 === 2 ? i - 2 : i + 1]];
    if (used.get(simKey(a, b)) !== 1) continue;
    const row = [a, mid(a, b), b];
    const base = outer + rim.length;
    for (const depth of [0, 1])
      for (const p of row) {
        rim.push(p, depth);
        from.push(from[p * 2], from[p * 2 + 1]);
        uv.push(uv[p * 2], uv[p * 2 + 1] + depth * thickness);
      }
    // rim hält zwei Zahlen je Punkt, deshalb hier die echte Nummer
    const at = outer + (base - outer) / 2;
    for (const k of [0, 1]) index.push(at + k + 1, at + k, at + k + 3, at + k + 1, at + k + 3, at + k + 4);
  }

  const total = from.length / 2;
  const seams = drape.seams.length / 2;
  const mesh: ClothMesh = {
    positions: new Float32Array(total * 3),
    normals: new Float32Array(total * 3),
    shade: new Float32Array(total),
    uv: new Float32Array(uv),
    index: new Uint32Array(index),
    from: new Uint32Array(from),
    lines: {
      positions: new Float32Array(seams * 9),
      index: Uint32Array.from({ length: seams * 4 }, (_, i) => Math.floor(i / 4) * 3 + [0, 1, 1, 2][i % 4]),
    },
    simNormals: new Float32Array(pos.length),
    update,
  };
  const { positions: out, normals: nor, simNormals: sn, shade } = mesh;
  const hollow = new Float32Array(n);
  const around = new Float32Array(n);

  /** Punkt zwischen a und b auf der gewölbten Fläche nach o schreiben, dazu die Normale */
  function between(a: number, b: number, target: Float32Array, o: number, lift: number, normal?: Float32Array) {
    const [i, j] = [a * 3, b * 3];
    let nx = sn[i] + sn[j];
    let ny = sn[i + 1] + sn[j + 1];
    let nz = sn[i + 2] + sn[j + 2];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const [dx, dy, dz] = [pos[j] - pos[i], pos[j + 1] - pos[i + 1], pos[j + 2] - pos[i + 2]];
    // Höhe des Bogens über der geraden Kante (kubische Kurve mit den beiden Normalen)
    const bow = (dx * (sn[j] - sn[i]) + dy * (sn[j + 1] - sn[i + 1]) + dz * (sn[j + 2] - sn[i + 2])) / 8 + lift;
    target[o] = pos[i] + dx / 2 + nx * bow;
    target[o + 1] = pos[i + 1] + dy / 2 + ny * bow;
    target[o + 2] = pos[i + 2] + dz / 2 + nz * bow;
    if (normal) {
      normal[o] = nx;
      normal[o + 1] = ny;
      normal[o + 2] = nz;
    }
  }

  function update() {
    sn.fill(0);
    const ix = drape.index;
    for (let i = 0; i < ix.length; i += 3) {
      const [a, b, c] = [ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3];
      const [ux, uy, uz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
      const [wx, wy, wz] = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
      const nx = uy * wz - uz * wy;
      const ny = uz * wx - ux * wz;
      const nz = ux * wy - uy * wx;
      for (const q of [a, b, c]) {
        sn[q] += nx;
        sn[q + 1] += ny;
        sn[q + 2] += nz;
      }
    }
    for (let i = 0; i < sn.length; i += 3) {
      const l = Math.sqrt(sn[i] ** 2 + sn[i + 1] ** 2 + sn[i + 2] ** 2) || 1;
      sn[i] /= l;
      sn[i + 1] /= l;
      sn[i + 2] /= l;
    }
    // Wölbung: Liegen die Nachbarn höher als der Punkt, ist er in einem Tal
    hollow.fill(0);
    around.fill(0);
    for (let i = 0; i < ix.length; i++) {
      const [a, b] = [ix[i], ix[i % 3 === 2 ? i - 2 : i + 1]];
      const [p, q] = [a * 3, b * 3];
      const [dx, dy, dz] = [pos[q] - pos[p], pos[q + 1] - pos[p + 1], pos[q + 2] - pos[p + 2]];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      hollow[a] += (dx * sn[p] + dy * sn[p + 1] + dz * sn[p + 2]) / l;
      hollow[b] -= (dx * sn[q] + dy * sn[q + 1] + dz * sn[q + 2]) / l;
      around[a]++;
      around[b]++;
    }
    for (let i = 0; i < total; i++) {
      const [a, b] = [from[i * 2], from[i * 2 + 1]];
      const h = (hollow[a] / (around[a] || 1) + hollow[b] / (around[b] || 1)) / 2;
      shade[i] = Math.min(1.08, Math.max(0.55, 0.97 - 1.6 * h));
    }
    for (let i = 0; i < outer; i++) between(from[i * 2], from[i * 2 + 1], out, i * 3, 0, nor);
    for (let i = 0; i < rim.length / 2; i++) {
      const p = rim[i * 2] * 3;
      const o = (outer + i) * 3;
      const deep = rim[i * 2 + 1] * thickness;
      for (let k = 0; k < 3; k++) {
        out[o + k] = out[p + k] - nor[p + k] * deep;
        nor[o + k] = nor[p + k];
      }
    }
    // Nahtlinien liegen ein wenig über dem Stoff, damit sie nicht darin verschwinden
    const { seams: s } = drape;
    for (let i = 0; i < seams; i++) {
      const [a, b] = [s[i * 2], s[i * 2 + 1]];
      between(a, a, mesh.lines.positions, i * 9, 0.08);
      between(a, b, mesh.lines.positions, i * 9 + 3, 0.08);
      between(b, b, mesh.lines.positions, i * 9 + 6, 0.08);
    }
  }
  return mesh;
}
