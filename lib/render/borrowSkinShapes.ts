import * as THREE from "three";

/** Skin points that share the say over one garment point */
const NEAREST = 3;

/**
 * Gives a garment the body shapes it was exported without, borrowed from the skin points closest to it.
 * Stockings in the older avatar files do not know "Fitness", and the thigh grew straight through them.
 * Does nothing when the garment already has every shape in `names`.
 *
 * Must run before the first draw: the renderer reads the shapes of a geometry once.
 */
export function borrowSkinShapes(root: THREE.Object3D, garmentName: string, skinMaterials: string[], names: string[]) {
  const skins: THREE.SkinnedMesh[] = [];
  const garments: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || Array.isArray(mesh.material)) return;
    if (mesh.name === garmentName || mesh.parent?.name === garmentName) garments.push(mesh);
    else if (skinMaterials.includes(mesh.material.name)) skins.push(mesh);
  });

  for (const garment of garments) {
    const dictionary = garment.morphTargetDictionary;
    const influences = garment.morphTargetInfluences;
    const { position, normal } = garment.geometry.attributes;
    const shapes = garment.geometry.morphAttributes;
    if (!dictionary || !influences || !normal || !shapes.position || !skins.length) continue;
    if (names.every((n) => n in dictionary)) continue;

    const near = nearestSkin(position, normal, skins);
    for (const name of names) {
      const moved = blend("position", name, position.count, near, skins);
      if (!moved) continue;
      const slot = dictionary[name] ?? influences.length;
      shapes.position[slot] = moved;
      if (shapes.normal) shapes.normal[slot] = blend("normal", name, position.count, near, skins) ?? new THREE.Float32BufferAttribute(position.count * 3, 3);
      dictionary[name] = slot;
      influences[slot] = 0;
    }
  }
}

type Near = { mesh: Int32Array; vertex: Int32Array; weight: Float32Array };
type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function nearestSkin(position: Attribute, normal: Attribute, skins: THREE.SkinnedMesh[]): Near {
  const n = position.count;
  const near: Near = { mesh: new Int32Array(n * NEAREST), vertex: new Int32Array(n * NEAREST), weight: new Float32Array(n * NEAREST) };
  // Plain arrays: this compares every garment point with every skin point
  const flat = skins.map((s) => {
    const { position: p, normal: q } = s.geometry.attributes;
    const a = new Float32Array(p.count * 6);
    for (let i = 0; i < p.count; i++) a.set([p.getX(i), p.getY(i), p.getZ(i), q.getX(i), q.getY(i), q.getZ(i)], i * 6);
    return a;
  });
  const best = new Float64Array(NEAREST);
  for (let i = 0; i < n; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    best.fill(Infinity);
    for (let m = 0; m < flat.length; m++) {
      const a = flat[m];
      for (let v = 0, k = 0; k < a.length; v++, k += 6) {
        const dx = a[k] - x, dy = a[k + 1] - y, dz = a[k + 2] - z;
        let d = dx * dx + dy * dy + dz * dz;
        let s = NEAREST - 1;
        if (d >= best[s]) continue;
        // Skin facing another way, such as the other thigh, counts as three times as far off. No more than that:
        // the hem of a stocking faces upwards, and must still follow the leg next to it.
        if (a[k + 3] * nx + a[k + 4] * ny + a[k + 5] * nz < 0.3) d *= 9;
        if (d >= best[s]) continue;
        for (; s > 0 && d < best[s - 1]; s--) {
          best[s] = best[s - 1];
          near.mesh[i * NEAREST + s] = near.mesh[i * NEAREST + s - 1];
          near.vertex[i * NEAREST + s] = near.vertex[i * NEAREST + s - 1];
        }
        best[s] = d;
        near.mesh[i * NEAREST + s] = m;
        near.vertex[i * NEAREST + s] = v;
      }
    }
    let sum = 0;
    for (let s = 0; s < NEAREST; s++) sum += near.weight[i * NEAREST + s] = 1 / Math.max(best[s], 1e-10) ** 2;
    for (let s = 0; s < NEAREST; s++) near.weight[i * NEAREST + s] /= sum;
  }
  return near;
}

/** null when no skin has the shape */
function blend(kind: "position" | "normal", name: string, count: number, near: Near, skins: THREE.SkinnedMesh[]) {
  const from = skins.map((s) => s.geometry.morphAttributes[kind]?.[s.morphTargetDictionary?.[name] ?? -1]);
  if (!from.some(Boolean)) return null;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let s = i * NEAREST; s < (i + 1) * NEAREST; s++) {
      const a = from[near.mesh[s]];
      if (!a) continue;
      const v = near.vertex[s], w = near.weight[s];
      out[i * 3] += a.getX(v) * w;
      out[i * 3 + 1] += a.getY(v) * w;
      out[i * 3 + 2] += a.getZ(v) * w;
    }
  }
  return new THREE.BufferAttribute(out, 3);
}
