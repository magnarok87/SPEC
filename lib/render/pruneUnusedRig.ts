import * as THREE from "three";

/**
 * Removes nodes that cannot affect the picture, and the animation tracks that target them.
 *
 * Exported avatars carry their whole control rig (IK helpers, mechanism bones...). Those nodes
 * deform no vertices, yet every one costs animation and matrix work on every frame.
 *
 * Kept: everything renderable (plus lights/cameras), every bone with a non-zero skin weight,
 * the nodes named in `keepNames`, and all ancestors of those. Removed bones stay in
 * `skeleton.bones`, so skin indices remain valid.
 */
export function pruneUnusedRig(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
  keepNames: Iterable<string>
): { removedNodes: number; removedTracks: number } {
  const keep = new Set<THREE.Object3D>([root]);
  const keepWithAncestors = (node: THREE.Object3D) => {
    let cur: THREE.Object3D | null = node;
    while (cur && !keep.has(cur)) {
      keep.add(cur);
      cur = cur.parent;
    }
  };

  const names = new Set(keepNames);

  root.traverse((node) => {
    const n = node as THREE.Object3D & {
      isMesh?: boolean;
      isLine?: boolean;
      isPoints?: boolean;
      isSprite?: boolean;
      isLight?: boolean;
      isCamera?: boolean;
      isSkinnedMesh?: boolean;
    };
    if (n.isMesh || n.isLine || n.isPoints || n.isSprite || n.isLight || n.isCamera || names.has(n.name)) {
      keepWithAncestors(n);
    }
    // Wireframe overlays reuse the geometry and skeleton of the mesh they cover
    if (!n.isSkinnedMesh || n.userData.__isWireOverlay) return;

    const mesh = node as THREE.SkinnedMesh;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) {
      mesh.skeleton.bones.forEach(keepWithAncestors);
      return;
    }
    const usedBones = new Set<number>();
    for (let i = 0; i < skinIndex.count; i++) {
      for (let c = 0; c < skinIndex.itemSize; c++) {
        if (skinWeight.getComponent(i, c) !== 0) usedBones.add(skinIndex.getComponent(i, c));
      }
    }
    for (const index of usedBones) {
      const bone = mesh.skeleton.bones[index];
      if (bone) keepWithAncestors(bone);
    }
  });

  // Detach the topmost unused nodes (their subtrees go with them)
  const detached: THREE.Object3D[] = [];
  for (const node of keep) {
    for (const child of node.children) if (!keep.has(child)) detached.push(child);
  }
  const removedTargets = new Set<string>();
  let removedNodes = 0;
  for (const node of detached) {
    node.traverse((n) => {
      removedNodes++;
      removedTargets.add(n.name || n.uuid);
    });
    node.removeFromParent();
  }
  for (const node of keep) removedTargets.delete(node.name || node.uuid);

  // Without their node, these tracks would only log "no target node found"
  let removedTracks = 0;
  for (const clip of clips) {
    const before = clip.tracks.length;
    clip.tracks = clip.tracks.filter(
      (track) => !removedTargets.has(THREE.PropertyBinding.parseTrackName(track.name).nodeName)
    );
    removedTracks += before - clip.tracks.length;
  }

  return { removedNodes, removedTracks };
}
