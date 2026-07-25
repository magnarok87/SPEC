"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { createWiggleController, type WiggleController } from "@/lib/Wiggle";

// Debug logging gate: only log when explicitly enabled via localStorage
const DEV_LOGS = typeof window !== "undefined" && 
  process.env.NODE_ENV !== "production" && 
  localStorage.getItem("spec:debug") === "1";

// STEP 1: Debug - Track THREE instance identity (only in dev with debug flag)
if (typeof window !== "undefined") {
  // Store the first THREE instance we encounter
  const globalKey = "__THREE_INSTANCE__";
  const stored = (globalThis as any)[globalKey];
  
  if (!stored) {
    (globalThis as any)[globalKey] = THREE;
    if (DEV_LOGS) {
      console.log("[RendererCanvas] ✅ First THREE instance registered:", {
        revision: THREE.REVISION,
        instanceId: THREE,
        modulePath: "components/RendererCanvas.tsx -> three",
      });
    }
  } else {
    const isSameInstance = THREE === stored;
    if (DEV_LOGS) {
      console.warn("[RendererCanvas] ⚠️ Multiple THREE instances detected!", {
        revision: THREE.REVISION,
        storedRevision: stored.REVISION,
        isSameInstance,
        currentInstanceId: THREE,
        storedInstanceId: stored,
        modulePath: "components/RendererCanvas.tsx -> three",
      });
    }
    
    if (!isSameInstance) {
      // Critical error - always log
      console.error("[RendererCanvas] ❌ CRITICAL: Different THREE instances! This will break Wiggle and other bone-based libraries.");
    }
  }
}
import type { AudioFeatures } from "./AudioController";
import { getAvatarById, getDefaultAvatar, AVATAR_REGISTRY } from "../lib/avatars/avatarRegistry";
import { getProfile } from "../lib/avatars/profileRegistry";
import type { AvatarProfile } from "../lib/avatars/types";
import { 
  LIGHT_POSITIONS, 
  getTopLightPosition
} from "../lib/lighting/lightingDirector";
import { CameraPublisher, CameraSubscriber, getCameraState, applyCameraState, type CameraState } from "../lib/cameraSync";
import { RenderStatePublisher, RenderStateSubscriber } from "../lib/renderStateSync";
import type { LightConfigs, AudioParameter } from "../lib/lightStorage";
import type { OutfitOption } from "../lib/avatars/outfitTypes";

// Inertial wiggle system (no external library needed)

type FeatureKey = keyof AudioFeatures;

const FEATURE_KEYS: FeatureKey[] = [
  "rms",
  "low",
  "mid",
  "high",
  "centroid",
  "spread",
  "flux",
  "onset",
  "onsetLow",
  "onsetHigh",
  "zcr",
  "envelope",
];

// Map FeatureKey to ParameterId (for ART mode lookup)
const FEATURE_KEY_TO_PARAMETER_ID: Partial<Record<FeatureKey, string>> = {
  rms: "Energy",
  low: "LOW",
  mid: "MID",
  high: "HIGH",
  onsetLow: "Beat",
  onsetHigh: "Kick",
  spread: "Density",
  zcr: "Noise",
  flux: "Motion",
  centroid: "Brightness",
};


const REST_KEY = "__REST__";

type RendererCanvasProps = {
  modelUrl?: string; // DEPRECATED: Use selectedAvatarId instead
  selectedAvatarId?: string; // Avatar ID selected by user (triggers transition with 2s delay)
  onAvatarSwapComplete?: (avatarId: string) => void; // Called after swap phase when new model is loaded
  onAvatarLoadError?: (avatarId: string, error: Error | unknown) => void; // Called when model loading fails (404/error)
  onAvatarLoadStart?: () => void; // Called when avatar load begins (for loading bar)
  onAvatarLoadProgress?: (progress: number) => void; // 0..1, for loading bar
  onAvatarLoadComplete?: () => void; // Called when avatar load finishes (for loading bar)
  enableOrbitControls?: boolean;
  isCanvasOnly?: boolean; // If true, this is the canvas-only window (camera synced from editor)
  logMorphTargets?: boolean;

  features?: AudioFeatures;

  targetHeight?: number;
  positionOffset?: [number, number, number];

  enableAnimation?: boolean;
  enableAutoRotate?: boolean;

  morphIntensity?: Record<string, number>;

  featureToMorph?: Partial<Record<FeatureKey, string[]>>;
  selectedMorphKeys?: string[]; // Flat list of all currently selected morph keys (for deselect detection)
  deselectedEventId?: number; // Event ID that increments when morphs are deselected in UI
  deselectedMorphKeys?: string[]; // Exact morph keys that were deselected (event payload)
  selectedEventId?: number; // Event ID that increments when morphs are selected in UI
  selectedMorphKeysFromEvent?: string[]; // Exact morph keys that were selected (event payload)
  featureGain?: Partial<Record<FeatureKey, number>>;

  disableDefaultRoutingWhenEmpty?: boolean;

  selectedAnimation?: string;
  animationSpeed?: number; // Animation playback speed (0.5-1.5, default 1.0)
  onAnimations?: (names: string[]) => void;
  onMorphKeys?: (keys: string[]) => void;

  restFreezeToken?: number;

  // Per-light configuration (replaces lightingIntensity01/lightingDarkness01)
  lightConfigs?: LightConfigs;
  audioFeatures?: AudioFeatures; // Audio features for modulation (legacy, kept for compatibility)
  computedParameters?: Record<string, number>; // Computed UI parameters (Energy, LOW, MID, etc.) for lighting modulation
  lightingIntensity?: number; // INTENSITY value (0..1) from computeAutoLighting, same as VU meter
  lightingMood?: number; // MOOD value (0..1) from computeAutoLighting, same as VU meter

  // Outfit toggles (editor UI)
  outfitVisibility?: Record<string, boolean>;
  onOutfitOptions?: (avatarId: string, options: OutfitOption[], emptyReason?: string) => void;

  // Wiggle strength (0-100%, replaces enableJiggle toggle)
  wigglePct?: number; // Default: 50 (median)
  onRendererReady?: (renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement) => void; // Callback when renderer is ready
  /** Called each frame after render – use to stream pixels to canvas-only window (one source of truth) */
  onAfterRender?: () => void;
  /** When provided and current is an open window, use continuous render (setInterval when hidden) for Syphon/canvas-only output */
  canvasOnlyWindowRef?: React.MutableRefObject<Window | null>;
  /** When true, use setInterval for render loop (e.g. main window in fullscreen canvas-only view for Syphon – avoids second-window throttling) */
  forceContinuousRender?: boolean;
  /** When set (e.g. [1920,1080] for popup UI mode), render at this size for stream capture so clean output is full HD */
  streamOutputSize?: [number, number];

  // Parameter settings (for ART mode)
  parameterSettings?: Partial<Record<string, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>>;
  
  // Feature triggers (for ART mode) - pulse flags from PlayPage (same as LOOP/RANDOM use)
  featureTriggers?: Partial<Record<FeatureKey, boolean>>;
  /** When provided, used instead of featureTriggers prop to avoid re-renders (PlayPage updates ref every frame) */
  featureTriggersRef?: React.MutableRefObject<Partial<Record<FeatureKey, boolean>> | undefined>;
  
  /** When true, shows wireframe overlay on top of avatar (overlay only, avatar materials unchanged) */
  wireframeEnabled?: boolean;
  /** Rotation speed 0..1: 0 = off, 1 = 1 revolution per second (360° in 1s). Delta-time based. */
  rotationSpeed?: number;
  /** Camera preset: cam1=total, cam2=halvnær, cam3=nært forfra */
  activeCam?: "cam1" | "cam2" | "cam3";
  /** Increments on preset click; when it changes, camera resets to preset (allows free orbit after) */
  presetClickToken?: number;
};

function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

type BoneSnapshot = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 };

// -----------------------------------------------------------------------------
// Outfit discovery (scene scan)
// -----------------------------------------------------------------------------

const OUTFIT_GROUP_KEYWORDS = [
  "outfit",
  "clothes",
  "cloth",
  "clothing",
  "hair",
  "accessories",
  "accessory",
  "wardrobe",
] as const;

const OUTFIT_ITEM_KEYWORDS = [
  "outfit",
  "cloth",
  "clothes",
  "clothing",
  "shirt",
  "pants",
  "jacket",
  "dress",
  "skirt",
  "shoe",
  "shoes",
  "hat",
  "cap",
  "hood",
  "hair",
  "accessory",
  "glasses",
  "bag",
] as const;

const OUTFIT_EXCLUDE_KEYWORDS = [
  // rigging / skeleton
  "armature",
  "skeleton",
  "rig",
  "bone",
  "mixamorig",
  "hips",
  "pelvis",
  "spine",
  "neck",
  "head",
  "ik",
  "ctrl",
  "control",
  // non-render
  "camera",
  "light",
  "helper",
] as const;

const outfitGroupRe = new RegExp(OUTFIT_GROUP_KEYWORDS.join("|"), "i");
const outfitItemRe = new RegExp(OUTFIT_ITEM_KEYWORDS.join("|"), "i");
const outfitExcludeRe = new RegExp(OUTFIT_EXCLUDE_KEYWORDS.join("|"), "i");

const GENERIC_NAME_RE =
  /^(mesh|skinnedmesh|object|group|model|node|scene|root|armature|rig|body|character|avatar|untitled|default|cube|sphere)$/i;

const DEBUG_OUTFIT_DISCOVERY = process.env.NEXT_PUBLIC_DEBUG_OUTFITS === "1";
const DEBUG_LOAD_DETERMINISM = typeof window !== "undefined" && localStorage.getItem("spec:debugLoad") === "1";

type OutfitSceneSummary = {
  meshCount: number;
  skinnedMeshCount: number;
  groupCount: number;
  boneCount: number;
  visibleMeshCount: number;
  visibleSkinnedMeshCount: number;
  nameSamples: string[];
  dotNameCount: number;
  dotNameSamples: string[];
  tree: string;
};

let lastGirl3OutfitDebug: { summary: OutfitSceneSummary; options: OutfitOption[] } | null = null;

function cleanDisplayName(raw: string) {
  const s = String(raw || "")
    .replace(/[_\-\.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || "Unnamed";
}

function stableSegmentName(obj: THREE.Object3D) {
  const nm = (obj.name || "").trim();
  if (nm) return nm;
  const parent = obj.parent;
  const idx = parent ? parent.children.indexOf(obj) : 0;
  return `${obj.type}_${Math.max(0, idx)}`;
}

function stablePathId(root: THREE.Object3D, obj: THREE.Object3D) {
  const parts: string[] = [];
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== root) {
    parts.push(stableSegmentName(cur));
    cur = cur.parent;
  }
  return parts.reverse().join("/");
}

function getMaterialNames(obj: THREE.Object3D): string[] {
  const anyObj = obj as any;
  if (!anyObj.isMesh && !anyObj.isSkinnedMesh) return [];
  const mesh = obj as THREE.Mesh;
  const matAny = (mesh as any).material;
  const mats = Array.isArray(matAny) ? matAny : matAny ? [matAny] : [];
  const names = mats.map((m: any) => String(m?.name || "")).filter((s: string) => s.trim().length > 0);
  return Array.from(new Set(names));
}

function findFirstMaterialName(root: THREE.Object3D): string | null {
  let found: string | null = null;
  root.traverse((o) => {
    if (found) return;
    const names = getMaterialNames(o);
    if (names.length) found = names[0];
  });
  return found;
}

function isExcludedByName(name: string) {
  const n = String(name || "").trim().toLowerCase();
  return !!n && outfitExcludeRe.test(n);
}

function isRenderableMesh(obj: THREE.Object3D) {
  const anyObj = obj as any;
  return !!anyObj.isMesh || !!anyObj.isSkinnedMesh;
}

function hasRenderableDescendant(root: THREE.Object3D) {
  let ok = false;
  root.traverse((o) => {
    if (ok) return;
    if ((o as any).isMesh || (o as any).isSkinnedMesh) ok = true;
  });
  return ok;
}

function summarizeAvatarScene(root: THREE.Object3D): OutfitSceneSummary {
  let meshCount = 0;
  let skinnedMeshCount = 0;
  let groupCount = 0;
  let boneCount = 0;
  let visibleMeshCount = 0;
  let visibleSkinnedMeshCount = 0;

  const names: string[] = [];
  const dotNames: string[] = [];
  const lines: string[] = [];
  const MAX_NAMES = 30;
  const MAX_LINES = 220;
  const MAX_DEPTH = 5;

  const walk = (obj: THREE.Object3D, depth: number) => {
    if (lines.length >= MAX_LINES) return;

    const anyObj = obj as any;
    const type = obj.type || obj.constructor?.name || "Object3D";
    const nm = (obj.name || "").trim();
    const udName = String((obj as any)?.userData?.name || "").trim();
    const rawName = nm || udName;
    if (nm && names.length < MAX_NAMES && !names.includes(nm)) names.push(nm);
    if (rawName.startsWith(".") && dotNames.length < MAX_NAMES && !dotNames.includes(rawName)) dotNames.push(rawName);

    if (anyObj.isBone) boneCount++;
    if (anyObj.isSkinnedMesh) {
      skinnedMeshCount++;
      if (obj.visible) visibleSkinnedMeshCount++;
    } else if (anyObj.isMesh) {
      meshCount++;
      if (obj.visible) visibleMeshCount++;
    }
    if (type === "Group" || anyObj.isGroup) groupCount++;

    const indent = "  ".repeat(Math.max(0, Math.min(depth, MAX_DEPTH)));
    let extra = "";
    if (anyObj.isMesh || anyObj.isSkinnedMesh) {
      const mesh = obj as THREE.Mesh;
      const geomName = String((mesh.geometry as any)?.name || "");
      const mats = getMaterialNames(obj);
      extra = ` | geom=${geomName || "(unnamed)"} | mat=${mats.length ? mats.join(", ") : "(unnamed)"}`;
    }

    lines.push(`${indent}- ${nm || "(no-name)"} | ${type} | visible=${obj.visible}${extra}`);

    if (depth >= MAX_DEPTH) return;
    for (const child of obj.children) walk(child, depth + 1);
  };

  walk(root, 0);

  return {
    meshCount,
    skinnedMeshCount,
    groupCount,
    boneCount,
    visibleMeshCount,
    visibleSkinnedMeshCount,
    nameSamples: names,
    dotNameCount: dotNames.length,
    dotNameSamples: dotNames,
    tree: lines.join("\n"),
  };
}

function makeDisplayName(obj: THREE.Object3D, root: THREE.Object3D) {
  const nm = String(obj.name || "").trim();
  const looksGeneric = !nm || GENERIC_NAME_RE.test(nm);
  if (!looksGeneric) return cleanDisplayName(nm);

  const mat = isRenderableMesh(obj) ? getMaterialNames(obj)[0] : findFirstMaterialName(obj);
  if (mat && !GENERIC_NAME_RE.test(mat)) return cleanDisplayName(mat);

  const baseId = stablePathId(root, obj);
  return cleanDisplayName(baseId.split("/").slice(-1)[0] || "Outfit");
}

function collapseTopMost(root: THREE.Object3D, objs: THREE.Object3D[]) {
  const set = new Set(objs);
  const out: THREE.Object3D[] = [];
  for (const obj of objs) {
    let p = obj.parent;
    let hasAncestor = false;
    while (p) {
      if (set.has(p)) {
        hasAncestor = true;
        break;
      }
      if (p === root) break;
      p = p.parent;
    }
    if (!hasAncestor) out.push(obj);
  }
  return out;
}

function extractOutfitOptions(root: THREE.Object3D): {
  options: OutfitOption[];
  idToObject: Map<string, THREE.Object3D>;
  emptyReason: string;
  debugSummary: OutfitSceneSummary;
} {
  // Always compute a compact summary (used for debug when empty)
  const debugSummary = summarizeAvatarScene(root);

  // STRICT RULE: ONLY include nodes whose name starts with "OUTFIT-"
  // Everything else is ignored (even if it's a mesh/skinnedmesh).
  const dotCandidates: THREE.Object3D[] = [];

  root.traverse((obj) => {
    if (obj === root) return;
    const anyObj = obj as any;
    if (anyObj.isBone) return;
    if (obj instanceof THREE.Light) return;
    if (obj instanceof THREE.Camera) return;

    const rawName = String(obj.name || (obj as any)?.userData?.name || "").trim();
    if (!rawName.startsWith("OUTFIT-")) return;

    // For groups, only include if they actually contain renderable geometry
    if (!isRenderableMesh(obj) && !hasRenderableDescendant(obj)) return;

    dotCandidates.push(obj);
  });

  const candidates = collapseTopMost(root, dotCandidates);

  const idToObject = new Map<string, THREE.Object3D>();
  const options: OutfitOption[] = [];

  for (const obj of candidates) {
    const baseId = stablePathId(root, obj);
    let id = baseId;
    let suffix = 2;
    while (idToObject.has(id)) id = `${baseId}#${suffix++}`;

    const rawName = String(obj.name || (obj as any)?.userData?.name || "").trim();
    const displayName = rawName
      .slice("OUTFIT-".length)
      .replace(/[_-]+/g, " ")
      .trim();
    idToObject.set(id, obj);
    options.push({ id, displayName, defaultEnabled: obj.visible !== false });
  }

  options.sort((a, b) => a.displayName.localeCompare(b.displayName));

  let emptyReason = "";
  if (options.length === 0) emptyReason = "No outfit items defined for this avatar.";

  return { options, idToObject, emptyReason, debugSummary };
}

// -----------------------------------------------------------------------------
// Material tuning (skin-like materials only)
// -----------------------------------------------------------------------------

const SKIN_NAME_KEYWORDS = [
  "skin",
  "body",
  "face",
  "head",
  "neck",
  "ear",
  "torso",
  "arm",
  "leg",
  "hand",
  "foot",
  "lips",
] as const;

const skinNameRe = new RegExp(SKIN_NAME_KEYWORDS.join("|"), "i");

// Chosen constants (minimal matte/natural shift)
const SKIN_ENV_MAP_INTENSITY = 0.5; // ~0.3–0.7 (start 0.5)
const SKIN_ROUGHNESS_ADD = 0.1; // +0.05..+0.15
const SKIN_METALNESS = 0.0;
const SKIN_SPECULAR_INTENSITY_MAX = 0.35; // if present (MeshPhysicalMaterial)

function clamp01f(x: number) {
  return Math.max(0, Math.min(1, x));
}

function isSkinLikeMaterial(meshName: string, materialName: string) {
  return skinNameRe.test(meshName || "") || skinNameRe.test(materialName || "");
}

function snapshotBones(root: THREE.Object3D) {
  const map = new Map<THREE.Bone, BoneSnapshot>();
  root.traverse((o) => {
    if ((o as any).isBone) {
      const b = o as THREE.Bone;
      map.set(b, { pos: b.position.clone(), quat: b.quaternion.clone(), scale: b.scale.clone() });
    }
  });
  return map;
}
function applySnapshot(map: Map<THREE.Bone, BoneSnapshot>) {
  map.forEach((s, b) => {
    b.position.copy(s.pos);
    b.quaternion.copy(s.quat);
    b.scale.copy(s.scale);
  });
}

function getEyePupilMorphSlot(root: THREE.Object3D): { mesh: THREE.Mesh; index: number } | null {
  let out: { mesh: THREE.Mesh; index: number } | null = null;
  root.traverse((o) => {
    if (out) return;
    const anyO = o as any;
    if (!anyO.isMesh && !anyO.isSkinnedMesh) return;
    const mesh = o as THREE.Mesh;
    const dict = (mesh as any).morphTargetDictionary;
    if (!dict || dict["EYE_Pupil"] === undefined) return;
    out = { mesh, index: dict["EYE_Pupil"] };
  });
  return out;
}

function getEyeRMaterial(root: THREE.Object3D): (THREE.MeshStandardMaterial & { emissive: THREE.Color; emissiveIntensity?: number }) | null {
  let out: (THREE.MeshStandardMaterial & { emissive: THREE.Color; emissiveIntensity?: number }) | null = null;
  root.traverse((o) => {
    if (out) return;
    const anyO = o as any;
    if (!anyO.isMesh && !anyO.isSkinnedMesh) return;
    const mesh = o as THREE.Mesh;
    const matAny = (mesh as any).material;
    const mats = Array.isArray(matAny) ? matAny : matAny ? [matAny] : [];
    for (const m of mats) {
      if (m && (m as any).name === "EYE_R" && (m as any).emissive) {
        out = m as THREE.MeshStandardMaterial & { emissive: THREE.Color; emissiveIntensity?: number };
        return;
      }
    }
  });
  return out;
}

let eyeGlowTSmoothed = 0;
const EYE_GLOW_SMOOTH_ALPHA = 0.18;
const PUPIL_MAX = 1.8;

let glowSmoothed = 0;
const GLOW_ATTACK = 18;
const GLOW_RELEASE = 8;
function smoothGlow(target: number, dt: number): number {
  const speed = target > glowSmoothed ? GLOW_ATTACK : GLOW_RELEASE;
  const a = 1 - Math.exp(-speed * dt);
  glowSmoothed = glowSmoothed + a * (target - glowSmoothed);
  return Math.max(0, Math.min(1, glowSmoothed));
}

function updateEyePupilGlow(root: THREE.Object3D | null, bloomPass?: { strength: number }, dt = 1 / 60): void {
  if (!root) {
    const g = smoothGlow(0, dt);
    if (bloomPass) bloomPass.strength = g <= 0.02 ? 0 : g * 1.8;
    return;
  }
  const slot = getEyePupilMorphSlot(root);
  if (!slot || !slot.mesh.morphTargetInfluences) {
    const g = smoothGlow(0, dt);
    if (bloomPass) bloomPass.strength = g <= 0.02 ? 0 : g * 1.8;
    return;
  }
  const raw = slot.mesh.morphTargetInfluences[slot.index] ?? 0;
  const v = Math.max(0, Math.min(1, raw / PUPIL_MAX));
  const mat = getEyeRMaterial(root);
  if (!mat) {
    if (bloomPass) bloomPass.strength = 0;
    return;
  }
  const tTarget = v;
  eyeGlowTSmoothed = Math.max(0, Math.min(1, eyeGlowTSmoothed + (tTarget - eyeGlowTSmoothed) * EYE_GLOW_SMOOTH_ALPHA));
  const e = eyeGlowTSmoothed;
  const i = Math.max(0, Math.min(1, e / 0.5));
  const g = smoothGlow(e, dt);
  if (g <= 0.02) {
    mat.emissive.setRGB(0, 0, 0);
    (mat as any).emissiveIntensity = 0;
    if (bloomPass) bloomPass.strength = 0;
    return;
  }
  (mat as any).toneMapped = false;
  mat.emissive.setRGB(i, i * 0.25, 0);
  (mat as any).emissiveIntensity = i * 1.0;
  if (bloomPass) {
    bloomPass.strength = g * 1.8;
    (bloomPass as { strength: number; radius?: number }).radius = 0.25 + g * (0.9 - 0.25);
  }
}

export default function RendererCanvas({
  modelUrl = "/models/Female.glb",
  selectedAvatarId,
  onAvatarSwapComplete,
  onAvatarLoadError,
  onAvatarLoadStart,
  onAvatarLoadProgress,
  onAvatarLoadComplete,
  enableOrbitControls = true,
  isCanvasOnly = false,
  logMorphTargets = true,
  features,
  targetHeight = 1.6,
  positionOffset = [0, 0, 0],
  enableAnimation = true,
  enableAutoRotate = false,
  morphIntensity,
  featureToMorph,
  selectedMorphKeys = [],
  deselectedEventId = 0,
  deselectedMorphKeys = [],
  selectedEventId = 0,
  selectedMorphKeys: selectedMorphKeysFromEvent = [],
  featureGain,
  disableDefaultRoutingWhenEmpty = false,

  selectedAnimation = REST_KEY,
  animationSpeed = 1.0,
  onAnimations,
  onMorphKeys,
  restFreezeToken = 0,

  lightConfigs = {},
  audioFeatures,
  computedParameters = {},
  lightingIntensity = 0,
  lightingMood = 0,
  outfitVisibility,
  onOutfitOptions,
  wigglePct = 50, // Default: 50% (median)
  onRendererReady,
  onAfterRender,
  canvasOnlyWindowRef,
  forceContinuousRender = false,
  streamOutputSize,
  parameterSettings = {},
  featureTriggers = {},
  featureTriggersRef: featureTriggersRefFromParent,
  wireframeEnabled = false,
  rotationSpeed = 0,
  activeCam = "cam1",
  presetClickToken = 0,
}: RendererCanvasProps) {
  // CRITICAL: Use modelUrl prop directly (from activeAvatar.modelUrl)
  // This is the model that's currently rendered. When it changes, we start a transition.
  // selectedAvatarId is used to determine the target model for transitions.
  const targetModelUrl = modelUrl; // Always use the prop - it represents the active/rendered model
  // ✅ wrapper + inner mount fixes “0x0 size” edge cases
  const mountRef = useRef<HTMLDivElement | null>(null);

  // ✅ visible debug overlay
  // Use modelUrl for initial state to avoid hydration mismatch (server/client localStorage difference)
  // After mount, we'll update it to targetModelUrl in useEffect
  const [dbg, setDbg] = useState({
    phase: "INIT" as "INIT" | "EFFECT" | "LOADING" | "LOADED" | "ERROR",
    url: modelUrl, // Use modelUrl prop directly for initial state to match server render
    w: 0,
    h: 0,
    err: "",
    last: "",
    fps: 0,
    polygons: 0,
  });
  
  // Wiggle strength from prop (0..100)
  // Internal state is managed by PlayPage, passed via prop
  
  
  // Update dbg.url after mount to reflect targetModelUrl (to avoid hydration mismatch)
  useEffect(() => {
    setDbg((prev) => {
      if (prev.url !== targetModelUrl) {
        return { ...prev, url: targetModelUrl };
      }
      return prev;
    });
  }, [targetModelUrl]);

  // ✅ keep callbacks stable inside renderer loop
  const onAnimationsRef = useRef<((names: string[]) => void) | undefined>(onAnimations);
  onAnimationsRef.current = onAnimations;

  const onMorphKeysRef = useRef<((keys: string[]) => void) | undefined>(onMorphKeys);
  onMorphKeysRef.current = onMorphKeys;

  const onAvatarSwapCompleteRef = useRef<((avatarId: string) => void) | undefined>(onAvatarSwapComplete);
  onAvatarSwapCompleteRef.current = onAvatarSwapComplete;

  const onAvatarLoadErrorRef = useRef<((avatarId: string, error: Error | unknown) => void) | undefined>(onAvatarLoadError);
  onAvatarLoadErrorRef.current = onAvatarLoadError;

  const onAvatarLoadStartRef = useRef<(() => void) | undefined>(onAvatarLoadStart);
  onAvatarLoadStartRef.current = onAvatarLoadStart;
  const onAvatarLoadProgressRef = useRef<((progress: number) => void) | undefined>(onAvatarLoadProgress);
  onAvatarLoadProgressRef.current = onAvatarLoadProgress;
  const onAvatarLoadCompleteRef = useRef<(() => void) | undefined>(onAvatarLoadComplete);
  onAvatarLoadCompleteRef.current = onAvatarLoadComplete;

  const onOutfitOptionsRef = useRef<RendererCanvasProps["onOutfitOptions"]>(onOutfitOptions);
  onOutfitOptionsRef.current = onOutfitOptions;

  const onAfterRenderRef = useRef<RendererCanvasProps["onAfterRender"]>(onAfterRender);
  onAfterRenderRef.current = onAfterRender;

  const forceContinuousRenderRef = useRef(forceContinuousRender);
  forceContinuousRenderRef.current = forceContinuousRender;

  const currentProfileRef = useRef<AvatarProfile | null>(null);

  const outfitVisibilityRef = useRef<Record<string, boolean>>({});
  outfitVisibilityRef.current = outfitVisibility ?? {};

  const outfitNodeMapRef = useRef<Map<string, THREE.Object3D>>(new Map());

const featRef = useRef<AudioFeatures>({
  rms: 0,
  low: 0,
  mid: 0,
  high: 0,
  centroid: 0,
  spread: 0,
  flux: 0,
  onset: 0,
  onsetLow: 0,
  onsetHigh: 0,
  zcr: 0,
  envelope: 0,
});

  // CRITICAL: Update featRef continuously (not just on prop change)
  // This ensures audio features are available in both REST and animations
  useEffect(() => {
    if (features) {
      featRef.current = features;
    }
  }, [features]);

  const posOffsetRef = useRef<[number, number, number]>([0, 0, 0]);
  posOffsetRef.current = positionOffset;

  const animOnRef = useRef(enableAnimation);
  animOnRef.current = enableAnimation;

  const autoRotRef = useRef(enableAutoRotate);
  autoRotRef.current = enableAutoRotate;

  const rotationSpeedRef = useRef(rotationSpeed);
  rotationSpeedRef.current = rotationSpeed;

  const userMorphsRef = useRef<Record<string, number>>({});
  userMorphsRef.current = morphIntensity ?? {};

  const featureToMorphRef = useRef<RendererCanvasProps["featureToMorph"]>({});
  featureToMorphRef.current = featureToMorph ?? {};

  // CRITICAL: Ref so animate() always uses latest selected morph keys (avoids stale closure)
  const selectedMorphKeysRef = useRef<string[]>([]);
  selectedMorphKeysRef.current = selectedMorphKeys ?? [];

  const featureGainRef = useRef<RendererCanvasProps["featureGain"]>({});
  featureGainRef.current = featureGain ?? {};

  // Per-light configuration refs (for smooth updates)
  const lightConfigsRef = useRef<LightConfigs>(lightConfigs);
  lightConfigsRef.current = lightConfigs;
  
  const audioFeaturesRef = useRef<AudioFeatures | undefined>(audioFeatures);
  audioFeaturesRef.current = audioFeatures;
  
  // Store computed parameters for lighting modulation
  const computedParametersRef = useRef<Record<string, number>>(computedParameters);
  computedParametersRef.current = computedParameters;
  
  // Store INTENSITY and MOOD values (same as VU meters)
  const lightingIntensityRef = useRef<number>(lightingIntensity);
  lightingIntensityRef.current = lightingIntensity;
  const lightingMoodRef = useRef<number>(lightingMood);
  lightingMoodRef.current = lightingMood;
  
  // Smoothed per-light intensities (for lerp updates)
  const smoothedLightIntensitiesRef = useRef<Record<string, number>>({});

  const disableDefaultRef = useRef(disableDefaultRoutingWhenEmpty);
  disableDefaultRef.current = disableDefaultRoutingWhenEmpty;

  const selectedAnimRef = useRef<string>(selectedAnimation);
  selectedAnimRef.current = selectedAnimation;

  const animationSpeedRef = useRef<number>(animationSpeed);
  animationSpeedRef.current = animationSpeed;

  const restFreezeRef = useRef<number>(restFreezeToken);
  restFreezeRef.current = restFreezeToken;

  const activeCamRef = useRef<"cam1" | "cam2" | "cam3">(activeCam);
  activeCamRef.current = activeCam;
  /** Set when we finish lerping to a preset; only lerp again when user clicks a preset (presetClickToken) */
  const lastPresetReachedRef = useRef<"cam1" | "cam2" | "cam3" | null>(null);
  /** When user switches preset, we save current state to this preset key (in next animate frame) */
  const presetToSaveRef = useRef<"cam1" | "cam2" | "cam3" | null>(null);
  /** Per-preset saved camera state (position, target, fov); null = use default preset. Reset on page reload. */
  const savedCameraStateRef = useRef<Record<"cam1" | "cam2" | "cam3", { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov: number } | null>>({
    cam1: null,
    cam2: null,
    cam3: null,
  });
  const presetClickTokenRef = useRef<number>(presetClickToken);
  if (presetClickTokenRef.current !== presetClickToken) {
    presetClickTokenRef.current = presetClickToken;
    presetToSaveRef.current = lastPresetReachedRef.current;
    lastPresetReachedRef.current = null;
  }
  
  // Parameter settings ref (for ART mode)
  const parameterSettingsRef = useRef<Partial<Record<string, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>>>(parameterSettings);
  parameterSettingsRef.current = parameterSettings;
  
  // Feature triggers: use parent ref when provided (avoids re-renders); otherwise sync from prop
  const internalFeatureTriggersRef = useRef<Partial<Record<FeatureKey, boolean>>>(featureTriggers);
  const featureTriggersRef = featureTriggersRefFromParent ?? internalFeatureTriggersRef;
  if (!featureTriggersRefFromParent) internalFeatureTriggersRef.current = featureTriggers;

  // Store removed morphs to reset at end of tick (after all apply)
  const removedToResetRef = useRef<Set<string>>(new Set());
  
  // Previous deselection event ID (for event-based deselection)
  const prevDeselectedEventIdRef = useRef<number>(0);
  const prevSelectedEventIdRef = useRef<number>(0);
  
  // Previous resolved selected morph keys (for deterministic diff-based deselection)
  // This uses selectedMorphKeys prop (UI universe) filtered by morphSlots key-space
  // to avoid alias/namespace mismatches with deselectedMorphKeys payload
  const prevSelectedResolvedRef = useRef<Set<string>>(new Set());
  
  // Deselection override lock: prevents ART/LOOP/RANDOM from re-writing to deselected morphs
  // Map<morphKey, lockUntilMs> - lock expires after 200ms to allow deselection to "win"
  const deselectedLockRef = useRef<Map<string, number>>(new Map());
  
  // Force-zero set: morphs that must be forced to 0 every frame (until re-selected)
  // This is a failsafe that writes 0 directly to morphTargetInfluences after all other writes
  const forceZeroRef = useRef<Set<string>>(new Set());
  
  // Killed morphs: morphs that were deselected and must never be written to again
  // This is a kill-switch that prevents deselected morphs from being re-initialized in any apply-path
  const killedMorphsRef = useRef<Set<string>>(new Set());

  // Renderer ref for tone mapping/exposure updates
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);


  // Wiggle strength control (0-100%)
  // Initialize ref with prop value immediately (before any effects)
  // Update ref immediately when prop changes (before effects run)
  const wigglePctRef = useRef<number>(wigglePct);
  wigglePctRef.current = wigglePct; // Always keep ref in sync with prop
  const wiggleControllerRef = useRef<WiggleController | null>(null);
  const lastAppliedWigglePctRef = useRef<number | null>(null); // Track what was last applied to controller

  // Track wigglePct changes and update controller immediately
  useEffect(() => {
    wigglePctRef.current = wigglePct;
    if (wiggleControllerRef.current) {
      // Apply immediately when controller is ready
      wiggleControllerRef.current.setParams({ wigglePct });
      lastAppliedWigglePctRef.current = wigglePct;
      
      // Dev-only log for debugging
      if (process.env.NODE_ENV !== "production" && localStorage.getItem("spec:debug") === "1") {
        console.log("[WIGGLE UPDATE] ui=%", wigglePct, "applied to rig");
      }
    }
  }, [wigglePct]);
  
  // Sync wiggle value when controller becomes available (after model load)
  // This ensures persisted value is applied even if controller is created before useEffect runs
  // We use a ref to track if we've synced, and sync whenever controller exists but value doesn't match
  const hasSyncedOnInitRef = useRef<boolean>(false);
  
  // This effect runs after render to catch when controller becomes available
  useEffect(() => {
    const controller = wiggleControllerRef.current;
    const currentValue = wigglePctRef.current;
    
    if (controller && lastAppliedWigglePctRef.current !== currentValue) {
      controller.setParams({ wigglePct: currentValue });
      lastAppliedWigglePctRef.current = currentValue;
      hasSyncedOnInitRef.current = true;
      
      // Dev-only log for debugging
      if (process.env.NODE_ENV !== "production" && localStorage.getItem("spec:debug") === "1") {
        console.log("[WIGGLE SYNC] ui=%", currentValue, "synced to rig (controller available)");
      }
    } else if (!controller) {
      // Reset sync flag when controller is disposed
      hasSyncedOnInitRef.current = false;
      lastAppliedWigglePctRef.current = null;
    }
  });

  const lastModeRef = useRef<string>("");
  const restAppliedRef = useRef(false);
  // Dirty flag: tracks if REST mode needs to recalculate/apply morphs
  const restDirtyRef = useRef(true); // Start dirty to ensure initial apply
  const prevUserMorphsRef = useRef<Record<string, number>>({});
  const prevFeatRef = useRef<AudioFeatures>({ rms: 0, low: 0, mid: 0, high: 0, centroid: 0, spread: 0, flux: 0, onset: 0, onsetLow: 0, onsetHigh: 0, zcr: 0, envelope: 0 });

  // Track current model URL (what's actually rendered)
  const currentModelUrlRef = useRef<string | undefined>(undefined);
  const loadIdRef = useRef(0);
  const currentAnimationRef = useRef<string | undefined>(selectedAnimation);
  
  // Store gltfRoot ref for bone lookup and wireframe toggle
  const gltfRootForBoneLookupRef = useRef<THREE.Object3D | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  // Wireframe overlay only (no material changes to avatar)
  const sharedWireOverlayMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const wireframeEnabledRef = useRef(wireframeEnabled);
  wireframeEnabledRef.current = wireframeEnabled;
  const WIREFRAME_FADE_DURATION_MS = 2000;
  const wireframeTargetRef = useRef<number>(wireframeEnabled ? 0.8 : 0);
  const wireframeOpacityRef = useRef<number>(wireframeEnabled ? 0.8 : 0);
  const wireframeFadeStartRef = useRef<number>(performance.now());
  wireframeTargetRef.current = wireframeEnabled ? 0.8 : 0;

  // NOTE: applyTargetsRef removed - now using applyBoneLRef and applyBoneRRef directly
  
  // Ensure outfit options are always loaded, even if callback was missed
  // This effect re-calls onOutfitOptions whenever selectedAvatarId changes and we have outfit data
  useEffect(() => {
    // Check if we have stored outfit data from a previous load
    const lastOutfitData = (window as any).__lastOutfitData;
    if (lastOutfitData && onOutfitOptions && selectedAvatarId) {
      // Re-call onOutfitOptions to ensure UI always has outfit data
      // This handles cases where the callback was missed or model was already loaded
      const currentAvatarId = selectedAvatarId || lastOutfitData.avatarId;
      if (currentAvatarId === lastOutfitData.avatarId) {
        // Use a small delay to ensure callback is registered
        const timeoutId = setTimeout(() => {
          if (onOutfitOptions) {
            onOutfitOptions(currentAvatarId, lastOutfitData.options, lastOutfitData.emptyReason);
          }
        }, 100);
        return () => clearTimeout(timeoutId);
      }
    }
  }, [selectedAvatarId, onOutfitOptions]);

  // Wireframe toggle: set fade target + start time (animate loop drives opacity)
  useEffect(() => {
    wireframeTargetRef.current = wireframeEnabled ? 0.8 : 0;
    wireframeFadeStartRef.current = performance.now();
    const scene = sceneRef.current;
    if (scene) {
      scene.traverse((obj) => {
        const anyObj = obj as any;
        if (!anyObj.isLight) return;
        const light = obj as THREE.Light;
        if (wireframeEnabled) {
          if ((light.userData as any).__originalIntensity === undefined) {
            (light.userData as any).__originalIntensity = light.intensity;
          }
          light.intensity = 0;
        } else {
          if ((light.userData as any).__originalIntensity !== undefined) {
            light.intensity = (light.userData as any).__originalIntensity;
          }
        }
      });
    }
  }, [wireframeEnabled]);

  // Dispose wireframe overlay material on unmount
  useEffect(() => {
    return () => {
      sharedWireOverlayMatRef.current?.dispose();
      sharedWireOverlayMatRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (DEV_LOGS) console.log("[RendererCanvas] useEffect start", { modelUrl, selectedAvatarId });

    // Initialize on first mount
    const isFirstMount = currentModelUrlRef.current === undefined;
    if (isFirstMount) {
      currentAnimationRef.current = selectedAnimation;
    }
    
    // Load model immediately when modelUrl changes (instant swap, no transitions)
    if (currentModelUrlRef.current !== modelUrl) {
      if (DEV_LOGS) {
      console.log("[RendererCanvas] Avatar change detected - loading new model immediately");
      console.log("[RendererCanvas]   OLD model:", currentModelUrlRef.current);
      console.log("[RendererCanvas]   NEW model:", modelUrl);
      }
      
      // Update ref immediately to prevent duplicate loads
      currentModelUrlRef.current = modelUrl;
    }
    
    // Detect animation change request (instant update, no transitions)
    if (!isFirstMount && currentAnimationRef.current !== undefined && currentAnimationRef.current !== selectedAnimation) {
      currentAnimationRef.current = selectedAnimation;
    }

    // Use current model URL for debug display
    const dbgUrl = currentModelUrlRef.current || modelUrl;
    
    setDbg((d) => ({ ...d, phase: "EFFECT", url: dbgUrl, err: "", last: "effect start" }));

    const mount = mountRef.current;
    if (!mount) {
      if (DEV_LOGS) console.log("[RendererCanvas] mountRef is null");
      setDbg((d) => ({ ...d, phase: "ERROR", err: "mountRef is null", last: "mount null" }));
      return;
    }

    // measure (when streamOutputSize set, mount is sized to that for full-HD capture)
    const w0 = streamOutputSize ? streamOutputSize[0] : mount.clientWidth;
    const h0 = streamOutputSize ? streamOutputSize[1] : mount.clientHeight;
    if (DEV_LOGS) console.log("[RendererCanvas] mount size", w0, h0, streamOutputSize ? "(stream)" : "");
    setDbg((d) => ({ ...d, w: w0, h: h0, last: `mount size ${w0}x${h0}` }));

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(0x07070a);

    const camera = new THREE.PerspectiveCamera(28, w0 / Math.max(1, h0), 0.1, 200);
    camera.position.set(0, 1.4, 2.8);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w0, h0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    renderer.info.autoReset = false;

    rendererRef.current = renderer;

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(w0, h0), 2.5, 0.6, 0.2);
    composer.addPass(bloomPass);

    mount.appendChild(renderer.domElement);
    
    // Notify parent that renderer is ready (for PerfHud)
    if (onRendererReady) {
      onRendererReady(renderer, renderer.domElement);
    }
    

    // one more resize after layout settles
    requestAnimationFrame(() => {
      const w = streamOutputSize ? streamOutputSize[0] : mount.clientWidth;
      const h = streamOutputSize ? streamOutputSize[1] : mount.clientHeight;
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      composer.setSize(w, h);
      composer.setPixelRatio(renderer.getPixelRatio());
      bloomPass.resolution.set(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      if (DEV_LOGS) console.log("[RendererCanvas] post-raf resize", w, h);
      setDbg((d) => ({ ...d, w, h, last: `post-raf resize ${w}x${h}` }));
    });

    // 4-light rig: key, fill, rim, top (no shadows)
    // All positions from lightingDirector.ts
    // Initialize all lights at 0 intensity (will be controlled by per-light configs)
    const key = new THREE.DirectionalLight(0xffffff, 0);
    key.name = "KeyLight";
    key.position.set(LIGHT_POSITIONS.key.x, LIGHT_POSITIONS.key.y, LIGHT_POSITIONS.key.z);
    key.castShadow = false;
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xffffff, 0);
    fill.name = "Fill";
    fill.position.set(LIGHT_POSITIONS.fill.x, LIGHT_POSITIONS.fill.y, LIGHT_POSITIONS.fill.z);
    fill.castShadow = false;
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0);
    rim.name = "Rim";
    rim.position.set(LIGHT_POSITIONS.rim.x, LIGHT_POSITIONS.rim.y, LIGHT_POSITIONS.rim.z);
    rim.castShadow = false;
    scene.add(rim);

    const top = new THREE.DirectionalLight(0xffffff, 0);
    top.name = "Top";
    top.position.set(LIGHT_POSITIONS.top.x, LIGHT_POSITIONS.top.y, LIGHT_POSITIONS.top.z);
    top.castShadow = false;
    scene.add(top);

    const ambient = new THREE.AmbientLight(0xffffff, 0);
    ambient.name = "Ambient";
    scene.add(ambient);
    
    // Light registry: map light IDs to Three.js light objects
    const lights = new Map<string, THREE.Light>([
      ["KeyLight", key],
      ["Fill", fill],
      ["Rim", rim],
      ["Top", top],
      ["Ambient", ambient],
    ]);

    // Light update smoothing (exponential lerp rate per frame at 60fps)
    const LIGHT_SMOOTH_RATE = 0.15; // 0..1, higher = faster
    
    // DEBUG: Enable lighting debug (set to true to enable debug output)
    // Can also enable via URL parameter: ?lightingDebug=true
    const LIGHTING_DEBUG_ENABLED = 
      typeof window !== "undefined" && 
      new URLSearchParams(window.location.search).get("lightingDebug") === "true";
    
    // Initialize smoothed per-light intensities to 0 (dark by default)
    for (const [lightId] of lights) {
      if (!smoothedLightIntensitiesRef.current[lightId]) {
        smoothedLightIntensitiesRef.current[lightId] = 0;
      }
    }
    
    // Ensure all lights start at 0 intensity (dark)
    for (const [, light] of lights) {
      if (light instanceof THREE.DirectionalLight || light instanceof THREE.AmbientLight) {
        light.intensity = 0;
        light.color.setRGB(1, 1, 1); // White color, but intensity 0
      }
    }
    
    // DEBUG: Function to log all lighting information
    const logLightingDebug = () => {
      if (!LIGHTING_DEBUG_ENABLED) return;
      
      console.group("🔍 LIGHTING DEBUG REPORT");
      
      // Count all lights in scene by type
      const lightCounts: Record<string, number> = {};
      const lightDetails: Array<{
        name: string;
        type: string;
        intensity: number;
        color: string;
        visible: boolean;
        uuid: string;
      }> = [];
      
      scene.traverse((obj) => {
        if (obj instanceof THREE.Light) {
          const type = obj.constructor.name;
          lightCounts[type] = (lightCounts[type] || 0) + 1;
          
          const color = obj.color;
          lightDetails.push({
            name: obj.name || "(unnamed)",
            type,
            intensity: obj.intensity,
            color: `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`,
            visible: obj.visible,
            uuid: obj.uuid.substring(0, 8) + "...",
          });
        }
      });
      
      console.log("📊 Light Counts by Type:", lightCounts);
      console.table(lightDetails);
      
      // Renderer settings
      console.log("🎨 Renderer Settings:", {
        toneMapping: renderer.toneMapping,
        toneMappingExposure: renderer.toneMappingExposure,
        physicallyCorrectLights: (renderer as any).physicallyCorrectLights || false,
      });
      
      // Scene environment
      console.log("🌍 Scene Environment:", {
        hasEnvironment: scene.environment !== null,
        environmentType: scene.environment ? scene.environment.constructor.name : "null",
        hasBackground: scene.background !== null,
        backgroundType: scene.background ? scene.background.constructor.name : "null",
      });
      
      // Material emissive check
      let emissiveCount = 0;
      let emissiveDetails: Array<{ mesh: string; emissive: string; emissiveIntensity: number }> = [];
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material) {
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of materials) {
            if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
              const e = mat.emissive;
              const ei = (mat as any).emissiveIntensity || 1.0;
              if (e.r > 0 || e.g > 0 || e.b > 0 || ei > 0) {
                emissiveCount++;
                emissiveDetails.push({
                  mesh: obj.name || obj.uuid.substring(0, 8),
                  emissive: `rgb(${Math.round(e.r * 255)}, ${Math.round(e.g * 255)}, ${Math.round(e.b * 255)})`,
                  emissiveIntensity: ei,
                });
              }
            }
            if (mat instanceof THREE.MeshBasicMaterial) {
              console.warn("⚠️ Found MeshBasicMaterial (unlit):", obj.name || obj.uuid.substring(0, 8));
            }
          }
        }
      });
      
      console.log("💡 Material Emissive:", {
        count: emissiveCount,
        details: emissiveDetails.length > 0 ? emissiveDetails : "none",
      });
      
      // Total fixture intensity
      let totalFixtureIntensity = 0;
      for (const [lightId, light] of lights) {
        totalFixtureIntensity += light.intensity;
      }
      console.log("⚡ Total Fixture Intensity:", totalFixtureIntensity);
      
      console.groupEnd();
    };
    
    // Helper: Map audio parameter to computed parameter value (0..1)
    // Uses computed UI parameters (same values shown in UI) for accurate modulation
    // INTENSITY and MOOD are now included in computedParams, but we also check refs as fallback
    const getAudioModValue = (param: AudioParameter, computedParams: Record<string, number>): number => {
      if (param === "Manual") return 1.0;
      
      // INTENSITY and MOOD: prefer computedParams (from page.tsx), fallback to refs
      if (param === "INTENSITY") {
        const value = computedParams["INTENSITY"];
        if (value !== undefined) {
          return clamp01(value);
        }
        // Fallback to ref (for backwards compatibility)
        return clamp01(lightingIntensityRef.current);
      }
      if (param === "MOOD") {
        const value = computedParams["MOOD"];
        if (value !== undefined) {
          return clamp01(value);
        }
        // Fallback to ref (for backwards compatibility)
        return clamp01(lightingMoodRef.current);
      }
      
      // Map UI parameter name to computed parameter value
      const value = computedParams[param];
      if (value !== undefined) {
        return clamp01(value);
      }
      
      // Fallback: return 1.0 if parameter not found
      return 1.0;
    };

    // Ground/floor removed - model floats in space

    // Create controls (needed for camera sync even in canvas-only mode)
    // In canvas-only mode, disable user interaction (camera is synced from editor)
    const controls = enableOrbitControls || isCanvasOnly ? new OrbitControls(camera, renderer.domElement) : null;
    if (controls) {
      if (isCanvasOnly) {
        // Canvas-only: disable user interaction, camera is synced from editor
        controls.enabled = false;
        // Prevent pointer events from affecting camera
        controls.mouseButtons = {
          LEFT: null,
          MIDDLE: null,
          RIGHT: null,
        };
        controls.touches = {
          ONE: null,
          TWO: null,
        };
      } else {
        // Editor: enable normal controls
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      }
      controls.target.set(0, 1.2, 0);
      controls.update();
    }
    
    // Canvas-only: receive mixer time from main – no local animation driver (pure snapshot)
    const receivedMixerTimeRef = { current: null as number | null };
    
    // Render state synchronization (camera + lights + mixer time)
    let renderStatePublisher: RenderStatePublisher | null = null;
    let renderStateSubscriber: RenderStateSubscriber | null = null;
    
    if (isCanvasOnly) {
      // Canvas-only: subscribe to render state from editor – camera, lights, mixer time
      // Do NOT compute camera, lighting, or animation – only apply received state
      renderStateSubscriber = new RenderStateSubscriber(
        camera,
        controls,
        lights,
        (cameraState: CameraState) => {
          applyCameraState(cameraState, camera, controls);
        },
        (t) => { receivedMixerTimeRef.current = t; }
      );
    } else {
      // Editor: publish render state (camera + lights + mixer time) to canvas-only windows
      renderStatePublisher = new RenderStatePublisher(
        camera,
        controls,
        lights,
        () => getCameraState(camera, controls),
        () => mixer?.time ?? 0
      );
    }

    const characterGroup = new THREE.Group();
    scene.add(characterGroup);
    const basePos = new THREE.Vector3(0, 0, 0);

    type MorphSlot = { mesh: THREE.Mesh; index: number };
    const morphSlots = new Map<string, MorphSlot[]>();

    const morphSmooth = new Map<string, number>();
    
    // ART mode state per morphKey
    type ArtMem = {
      peak: number;
      polarity: 1 | -1;
      prevBase: number;
      isArtTarget: boolean; // Sticky flag: true if this morphKey is an ART target
      artOwnerParamId: string | null; // Which parameter enabled ART for this morphKey (for toggle-off detection)
    };
    const artMem = new Map<string, ArtMem>();
    
    // Health check tracking: track when morphs were last written to/touched (DEV only)
    const lastWriteAt = new Map<string, number>(); // Map<morphKey, timestamp>
    const lastTouchAt = new Map<string, number>(); // Map<morphKey, timestamp>

    // Reused per-frame containers (clear + refill each frame to avoid GC in animate loop)
    const desiredMap = new Map<string, number>();
    const touchedSet = new Set<string>();
    const desiredTriggerMap = new Map<string, boolean>();
    const userKeysSet = new Set<string>();
    const selectedResolvedSet = new Set<string>();
    const allMorphKeysSet = new Set<string>();

    let mixer: THREE.AnimationMixer | null = null;
    let activeAction: THREE.AnimationAction | null = null;
    let gltfRoot: THREE.Object3D | null = null;
    // Cache meshes with emissive materials to avoid scene.traverse every frame when lights off/on
    type EmissiveEntry = { mesh: THREE.Mesh; mats: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial; original: number }> };
    let emissiveMeshesCache: EmissiveEntry[] = [];

    const actions = new Map<string, THREE.AnimationAction>();
    let initialRestSnap: Map<THREE.Bone, BoneSnapshot> | null = null;
    let frozenRestSnap: Map<THREE.Bone, BoneSnapshot> | null = null;
    let lastFreezeToken = restFreezeRef.current;

    // ============================================================================
    // INERTIAL WIGGLE SYSTEM (vector-based, per-axis)
    // ============================================================================
    // - Apply bones: ONLY DEF-breastL and DEF-breastR (write-only, matching vertex groups)
    // - Driver bone: stable body bone for measurement (read-only)
    // - G-vector per axis in local space
    // - Seig spring with high damping for drag
    // - Wiggle OFF = 100% original animation (no bone writing)
    // ============================================================================
    let wiggleAutoDisabled = false;

    lastModeRef.current = "";
    restAppliedRef.current = false;
    restDirtyRef.current = true; // Start dirty

    const disposeObject = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const anyObj = obj as any;
        if (anyObj.isMesh) {
          const mesh = anyObj as THREE.Mesh;
          if ((mesh.userData as any)?.__isWireOverlay) return;
          // Dispose geometry
          if (mesh.geometry) {
            mesh.geometry.dispose();
          }
          // Dispose materials and textures
          const mat: any = (mesh as any).material;
          const materials = Array.isArray(mat) ? mat : (mat ? [mat] : []);
          for (const m of materials) {
            if (!m) continue;
            // Dispose all textures in material
            const textureProps = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap', 'envMap'];
            for (const prop of textureProps) {
              const texture = (m as any)[prop];
              if (texture && texture.isTexture) {
                texture.dispose();
              }
            }
            // Dispose material
            m.dispose();
          }
        }
      });
    };

    const fitToHeightAndGround = (obj: THREE.Object3D, desiredHeight: number) => {
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);

      const h = size.y > 0 ? size.y : 1;
      obj.scale.setScalar(desiredHeight / h);

      const box2 = new THREE.Box3().setFromObject(obj);
      const center = new THREE.Vector3();
      box2.getCenter(center);

      obj.position.x -= center.x;
      obj.position.z -= center.z;

      const minY = box2.min.y;
      obj.position.y -= minY;

      if (controls) {
        controls.target.set(0, desiredHeight * 0.75, 0);
        controls.update();
      }
    };

    const stopAllActionsHard = () => {
      if (!mixer) return;
      mixer.stopAllAction();
      actions.forEach((a) => (a.enabled = false));
      activeAction = null;
    };

    const playByNameHard = (name: string) => {
      if (!mixer) return;
      const next = actions.get(name);
      if (!next) return;

      stopAllActionsHard();

      next.enabled = true;
      next.reset();
      next.setEffectiveTimeScale(animationSpeedRef.current); // Use current animation speed
      next.setEffectiveWeight(1);
      next.play();

      activeAction = next;
    };

    const applyRestOnce = () => {
      if (!gltfRoot) return;
      const snap = frozenRestSnap || initialRestSnap;
      if (!snap) return;
      applySnapshot(snap);
      gltfRoot.updateMatrixWorld(true);
      
      // CRITICAL: Reset ALL morph targets to baseline (0) when entering REST mode
      // This prevents morphs like tits/butt from being locked at max
      for (const [morphKey, slots] of morphSlots.entries()) {
        for (const slot of slots) {
          if (slot.mesh.morphTargetInfluences) {
            slot.mesh.morphTargetInfluences[slot.index] = 0;
          }
        }
        // Also reset smooth state
        morphSmooth.set(morphKey, 0);
      }
      
          // Debug: Log morph reset for tits/butt specifically
          if (process.env.NODE_ENV !== 'production') {
            const titsSlots = morphSlots.get('tits');
            const buttSlots = morphSlots.get('butt');
            if (DEV_LOGS) {
              if (titsSlots && titsSlots.length > 0) {
                const titsValue = titsSlots[0].mesh.morphTargetInfluences?.[titsSlots[0].index] || 0;
                console.log('[REST] ONE-SHOT reset morphs - tits:', titsValue, '(should be 0)');
              }
              if (buttSlots && buttSlots.length > 0) {
                const buttValue = buttSlots[0].mesh.morphTargetInfluences?.[buttSlots[0].index] || 0;
                console.log('[REST] ONE-SHOT reset morphs - butt:', buttValue, '(should be 0)');
              }
              console.log('[REST] Morph reset complete. After this, UI sliders and audio will apply normally.');
            }
          }
      
      restAppliedRef.current = true;
    };

    // Resolver: maps UI key to resolved slot keys (keys that actually exist in morphSlots)
    // This handles case-insensitive matching and ensures we work in the correct key-space
    const resolveMorphKeys = (uiKey: string): string[] => {
      if (!uiKey) return [];
      const profile = currentProfileRef.current;

      // Macro: expand to target keys that exist in morphSlots
      const macro = profile?.macroMorphs?.[uiKey];
      if (macro?.length) {
        const out: string[] = [];
        for (const t of macro) {
          if (morphSlots.has(t.key)) out.push(t.key);
        }
        if (out.length) return out;
      }

      // First try exact match (most common case)
      if (morphSlots.has(uiKey)) return [uiKey];

      // Try case-insensitive match
      const uiKeyLower = uiKey.toLowerCase();
      const resolved: string[] = [];
      for (const slotKey of morphSlots.keys()) {
        if (slotKey.toLowerCase() === uiKeyLower) resolved.push(slotKey);
      }
      return resolved;
    };

    // Writes directly to morph slots (no macro expansion). maxOverride: brukes av macro for targets uten morphConfig.
    const setMorphByKeyDirect = (name: string, value01: number, maxOverride?: number) => {
      const slots = morphSlots.get(name);
      if (!slots || slots.length === 0) return;
      const profile = currentProfileRef.current;
      const max = maxOverride ?? profile?.morphConfig?.[name]?.max ?? 1;
      const v = Math.max(0, Math.min(max, value01 * max));
      for (const slot of slots) {
        const inf = slot.mesh.morphTargetInfluences;
        if (!inf) continue;
        inf[slot.index] = v;
      }
    };

    const setMorphByKey = (name: string, value01: number) => {
      const profile = currentProfileRef.current;

      // Macro: drive multiple shape keys (one level only – targets are written direct, no recursive macro)
      const macro = profile?.macroMorphs?.[name];
      if (macro?.length) {
        for (const t of macro) {
          const w = t.weight ?? 1;
          setMorphByKeyDirect(t.key, value01 * w, t.max);
        }
        return;
      }

      setMorphByKeyDirect(name, value01);
    };

    const getGain = (k: FeatureKey) => {
      const g = featureGainRef.current?.[k];
      return typeof g === "number" ? g : 1;
    };

    // Load model when modelUrl changes (instant swap, no transitions)
    const shouldLoadModel = currentModelUrlRef.current !== undefined;
    
    if (shouldLoadModel) {
      const loader = new GLTFLoader();
      const urlToLoad = currentModelUrlRef.current;
      console.log("[RendererCanvas] ✅ Loading model:", urlToLoad);
      setDbg((d) => ({ ...d, phase: "LOADING", last: "starting GLTFLoader.load()", url: urlToLoad }));

      // Reset wiggle controller on avatar reload
      if (wiggleControllerRef.current) {
        wiggleControllerRef.current.dispose();
        wiggleControllerRef.current = null;
        lastAppliedWigglePctRef.current = null; // Reset tracking when controller is disposed
      }

      const thisLoadId = ++loadIdRef.current;
      onAvatarLoadStartRef.current?.();

      let retryCount = 0;
      const MAX_RETRIES = 8; // large model (100MB+) over slow connections needs many chances, not a quick giveup
      const RETRY_DELAY_MS = 2000;
      let fetchAbortController: { abort: () => void } | null = null;

      const doHandleError = (err: unknown) => {
        if (loadIdRef.current !== thisLoadId) return;
        if (retryCount < MAX_RETRIES) {
          retryCount++;
          console.warn(`[RendererCanvas] ⚠️ Load failed, retry ${retryCount}/${MAX_RETRIES} in ${RETRY_DELAY_MS}ms`);
          setDbg((d) => ({ ...d, last: `retry ${retryCount}/${MAX_RETRIES}...` }));
          setTimeout(() => loadWithRetry(urlToLoad), RETRY_DELAY_MS);
          return;
        }
        console.error("[RendererCanvas] ❌ Failed to load model after retries:", err);
        setDbg((d) => ({
          ...d,
          phase: "ERROR",
          err: String((err as any)?.message ?? err),
          last: "GLTF load ERROR",
        }));
        onAvatarLoadErrorRef.current?.(selectedAvatarId || "unknown", err);
        onAvatarLoadCompleteRef.current?.();
      };

      const loadWithRetry = async (url: string | undefined): Promise<void> => {
        if (!url) { doHandleError(new Error("No URL")); return; }
        if (loadIdRef.current !== thisLoadId) return;

        // Abort any in-flight download before starting a new one (prevents parallel 102MB downloads)
        if (fetchAbortController) fetchAbortController.abort();

        // Per-chunk timeout: if no data arrives for 60s, abort (handles iOS silent XHR stall).
        // Kept generous because the model is 100MB+ and slow/uneven connections can have gaps
        // between chunks even while the download is still progressing.
        let chunkTimeoutId: ReturnType<typeof setTimeout> | null = null;
        let xhrRef: XMLHttpRequest | null = null;
        const resetChunkTimeout = () => {
          if (chunkTimeoutId !== null) clearTimeout(chunkTimeoutId);
          chunkTimeoutId = setTimeout(() => xhrRef?.abort(), 60000);
        };
        const clearChunkTimeout = () => {
          if (chunkTimeoutId !== null) { clearTimeout(chunkTimeoutId); chunkTimeoutId = null; }
        };

        try {
          // The CDN serves this model Brotli-compressed by default (whatever encoding the
          // browser negotiates) and omits Content-Length entirely for compressed responses,
          // so e.lengthComputable/e.total from the download itself can't be trusted — this is
          // why the bar got stuck at the fake-trickle floor. Browsers aren't allowed to force
          // an uncompressed request themselves (Accept-Encoding is a forbidden header), so the
          // real size is fetched via our own server route instead, which isn't subject to that
          // restriction. loaded bytes below are counted pre-decompression, but GLB is already
          // binary and barely compresses further, so this stays visually accurate.
          let knownTotal = 0;
          try {
            const sizeResp = await fetch(`/api/models/size?url=${encodeURIComponent(url)}`);
            const sizeJson = (await sizeResp.json()) as { size: number | null };
            if (sizeJson.size && sizeJson.size > 0) knownTotal = sizeJson.size;
          } catch {
            // Fall back to e.total below if this probe fails — better than no progress at all.
          }
          if (loadIdRef.current !== thisLoadId) return;

          // Use XMLHttpRequest instead of fetch()+ReadableStream: fetch's streaming reader is
          // unreliable for progress across browsers on large downloads — Safari/WebKit often
          // buffers the whole response and delivers it as one late chunk (bar jumps 3%→100%),
          // while Content-Length isn't always readable mid-stream in other browsers (bar never
          // moves past the initial fake trickle). XHR's onprogress (loaded/total) has been
          // consistent across browsers for this for well over a decade.
          const buffer: ArrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhrRef = xhr;
            fetchAbortController = { abort: () => xhr.abort() };
            xhr.open("GET", url, true);
            xhr.responseType = "arraybuffer";
            xhr.onprogress = (e) => {
              resetChunkTimeout();
              const total = knownTotal || (e.lengthComputable ? e.total : 0);
              if (total > 0) {
                onAvatarLoadProgressRef.current?.(Math.min(1, e.loaded / total));
              }
            };
            xhr.onload = () => {
              clearChunkTimeout();
              if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
                resolve(xhr.response as ArrayBuffer);
              } else {
                reject(new Error(`HTTP ${xhr.status}`));
              }
            };
            xhr.onerror = () => { clearChunkTimeout(); reject(new Error("Network error")); };
            xhr.onabort = () => { clearChunkTimeout(); reject(new Error("aborted")); };
            resetChunkTimeout();
            xhr.send();
          });

          if (loadIdRef.current !== thisLoadId) return;

          // Parse GLB — data already in memory, no progress callback needed
          loader.parse(buffer, "",
          (gltf: GLTF) => {
            console.log("[RendererCanvas] ✅ glb loaded:", urlToLoad);
          setDbg((d) => ({ ...d, phase: "LOADED", err: "", last: "gltf loaded ✅" }));

          // Stale-load guard: only apply this result if this load is still the current one
          if (currentModelUrlRef.current !== urlToLoad) {
            disposeObject(gltf.scene);
            if (DEV_LOGS) console.log("[RendererCanvas] Discarded stale load (url changed):", urlToLoad, "current:", currentModelUrlRef.current);
            return;
          }
          // Race guard: another load started (e.g. StrictMode double-invoke). Ignore this result without disposing –
          // gltf.scene may be cached and shared; disposing would corrupt a pending load.
          if (loadIdRef.current !== thisLoadId) {
            if (DEV_LOGS) console.log("[RendererCanvas] Discarded stale load (newer loadId):", urlToLoad, "thisLoadId:", thisLoadId, "current:", loadIdRef.current);
            return;
          }

          const resolvedAvatarId =
            selectedAvatarId || AVATAR_REGISTRY.find((a) => a.modelUrl === urlToLoad)?.id || "unknown";

          currentProfileRef.current = getProfile(resolvedAvatarId) ?? null;

          // cleanup previous (GPU-safe disposal). Skip dispose if gltfRoot === gltf.scene –
          // same cached instance; disposing would corrupt the scene we're about to add.
          if (gltfRoot && gltfRoot !== gltf.scene) {
            characterGroup.remove(gltfRoot);
            disposeObject(gltfRoot);
            emissiveMeshesCache = [];
          }
          gltfRoot = null;

          // Reset outfit map for new model
          outfitNodeMapRef.current = new Map();

          morphSlots.clear();
          morphSmooth.clear();
          actions.clear();
          activeAction = null;

          gltfRoot = gltf.scene;
          characterGroup.add(gltfRoot);
          gltfRootForBoneLookupRef.current = gltfRoot;
          if (DEBUG_LOAD_DETERMINISM) console.log("[Load] model loaded, added to scene, loadId:", thisLoadId);

          // Build cache of meshes with emissive materials (avoids scene.traverse every frame)
          emissiveMeshesCache = [];
          gltfRoot.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh) || !obj.material) return;
            const mesh = obj;
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const mats: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial; original: number }> = [];
            for (const mat of materials) {
              if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
                const original = (mat as any).emissiveIntensity ?? 1.0;
                if (!(mat as any).__originalEmissiveIntensity) (mat as any).__originalEmissiveIntensity = original;
                mats.push({ mat, original });
              }
            }
            if (mats.length > 0) emissiveMeshesCache.push({ mesh, mats });
          });

          // Debug: inspect where dot-prefixed names actually land after GLB import
          // (node.name vs node.userData.name vs parent.name)
          if (DEBUG_OUTFIT_DISCOVERY) {
            const first: Array<{
              name: string;
              type: string;
              userDataName: string;
              parentName: string;
            }> = [];
            const dotHits: Array<{
              which: string[];
              name: string;
              type: string;
              userDataName: string;
              parentName: string;
            }> = [];
            let i = 0;
            gltfRoot.traverse((node) => {
              if (i >= 50) return;
              const nm = String(node.name || "").trim();
              const udName = String((node as any)?.userData?.name || "").trim();
              const parentName = String(node.parent?.name || "").trim();
              const type = String(node.type || node.constructor?.name || "Object3D");

              first.push({ name: nm, type, userDataName: udName, parentName });

              const which: string[] = [];
              if (nm.startsWith(".")) which.push("node.name");
              if (udName.startsWith(".")) which.push("node.userData.name");
              if (parentName.startsWith(".")) which.push("node.parent.name");
              if (which.length) {
                dotHits.push({ which, name: nm, type, userDataName: udName, parentName });
              }
              i++;
            });

            if (DEV_LOGS) {
              console.groupCollapsed(`[OutfitDebug] ${resolvedAvatarId} first50 + dot-hits`);
              console.log("[OutfitDebug] first50:", first);
              console.log("[OutfitDebug] dot-hits:", dotHits);
              console.groupEnd();
            }
          }

          // collect morph targets (multi-mesh)
          // Also ensure materials have no emissive properties (no self-emission)
          // Check for any lights inside the GLB model and disable them
          gltfRoot.traverse((obj) => {
            const anyObj = obj as any;
            
            // Disable any lights found inside the GLB model
            if (obj instanceof THREE.Light) {
              if (DEV_LOGS) {
                console.warn("[RendererCanvas] ⚠️ Found light inside GLB model:", obj.name || obj.uuid.substring(0, 8), "- disabling");
              }
              obj.intensity = 0;
              obj.visible = false;
            }
            
            if (anyObj.isMesh) {
              const mesh = anyObj as THREE.Mesh;
              // Store original emissive intensity for later restoration
              if (mesh.material) {
                const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const mat of materials) {
                  if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
                    // Minimal material tuning for skin-like materials only (reduce "plastic" look)
                    // NOTE: Do not touch texture color spaces here:
                    // - baseColor/emissive maps are sRGB (set by GLTFLoader)
                    // - roughness/metalness/normal maps must stay linear
                    if (isSkinLikeMaterial(String(mesh.name || ""), String(mat.name || ""))) {
                      // Reduce environment reflections
                      (mat as any).envMapIntensity = SKIN_ENV_MAP_INTENSITY;

                      // Skin should not be metallic
                      mat.metalness = SKIN_METALNESS;

                      // Slightly rougher (more matte), clamped
                      mat.roughness = clamp01f((Number.isFinite(mat.roughness) ? mat.roughness : 0.5) + SKIN_ROUGHNESS_ADD);

                      // Physical extras: remove clearcoat + reduce specular if present
                      if (mat instanceof THREE.MeshPhysicalMaterial) {
                        mat.clearcoat = 0;
                        const anyMat = mat as any;
                        if (typeof anyMat.specularIntensity === "number") {
                          anyMat.specularIntensity = Math.min(anyMat.specularIntensity, SKIN_SPECULAR_INTENSITY_MAX);
                        }
                      }
                    }

                    // Store original emissive intensity
                    if (!(mat as any).__originalEmissiveIntensity) {
                      (mat as any).__originalEmissiveIntensity = (mat as any).emissiveIntensity || 1.0;
                    }
                    // Set emissive to black (will be controlled by lighting assertion)
                    mat.emissive.setRGB(0, 0, 0);
                    (mat as any).emissiveIntensity = 0;
                  }
                }
              }
              
              if (mesh.morphTargetInfluences && mesh.morphTargetDictionary) {
                for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
                  const key = String(name);
                  const arr = morphSlots.get(key);
                  if (arr) arr.push({ mesh, index: idx as number });
                  else {
                    morphSlots.set(key, [{ mesh, index: idx as number }]);
                    morphSmooth.set(key, 0);
                  }
                }
              }
            }
          });

          // Create wireframe overlay material and add overlay per mesh/skinnedmesh (overlay only, avatar materials unchanged)
          if (!sharedWireOverlayMatRef.current) {
            const mat = new THREE.MeshBasicMaterial({
              color: 0x999999,
              wireframe: true,
              transparent: true,
              opacity: 0.8,
              depthTest: true,
              depthWrite: false,
              polygonOffset: true,
              polygonOffsetFactor: -2,
              polygonOffsetUnits: -2,
              side: THREE.FrontSide,
            });
            const uWireShellOffset = { value: 0.001 };
            (mat.userData as any).uWireShellOffset = uWireShellOffset;
            mat.onBeforeCompile = (shader) => {
              shader.uniforms.uWireShellOffset = uWireShellOffset;
              shader.vertexShader = shader.vertexShader.replace(
                "#include <common>",
                "#include <common>\nuniform float uWireShellOffset;"
              );
              shader.vertexShader = shader.vertexShader.replace(
                "#include <skinning_vertex>",
                `#include <skinning_vertex>
\t#ifdef USE_SKINNING
\ttransformed += normalize(objectNormal) * uWireShellOffset;
\t#else
\ttransformed += normalize(normal) * uWireShellOffset;
\t#endif
`
              );
            };
            sharedWireOverlayMatRef.current = mat;
          }
          const wireMat = sharedWireOverlayMatRef.current;
          gltfRoot.traverse((obj) => {
            const anyObj = obj as any;
            if ((obj as any).userData?.__isWireOverlay) return;
            if (!anyObj.isMesh && !anyObj.isSkinnedMesh) return;
            const child = obj as THREE.Mesh;
            if (!child.geometry || !child.material || child.userData.wireOverlay != null) return;
            let overlay: THREE.Mesh | THREE.SkinnedMesh;
            if (anyObj.isSkinnedMesh) {
              const skinned = child as THREE.SkinnedMesh;
              const skinnedOverlay = new THREE.SkinnedMesh(skinned.geometry, wireMat);
              skinnedOverlay.bind(skinned.skeleton, skinned.bindMatrix);
              skinnedOverlay.skeleton = skinned.skeleton;
              skinnedOverlay.bindMatrix.copy(skinned.bindMatrix);
              skinnedOverlay.bindMatrixInverse.copy(skinned.bindMatrixInverse);
              skinnedOverlay.morphTargetInfluences = skinned.morphTargetInfluences;
              skinnedOverlay.morphTargetDictionary = skinned.morphTargetDictionary;
              overlay = skinnedOverlay;
            } else {
              overlay = new THREE.Mesh(child.geometry, wireMat);
            }
            overlay.renderOrder = 999;
            overlay.frustumCulled = false;
            overlay.layers.set(0);
            (overlay.userData as any).__isWireOverlay = true;
            overlay.visible = !!wireframeEnabledRef.current;
            child.add(overlay);
            child.userData.wireOverlay = overlay;
          });

          // Discover outfit options from the loaded avatar
          try {
            const res = extractOutfitOptions(gltfRoot);
            outfitNodeMapRef.current = res.idToObject;
            if (DEBUG_LOAD_DETERMINISM) console.log("[Load] outfit nodes count:", res.idToObject.size, "options:", res.options.length);
            // Always call onOutfitOptions when outfits are discovered
            // This ensures outfits are always loaded in all states (REST, ANIM, etc.)
            // Store outfit data for potential re-call if callback was missed
            const outfitData = {
              avatarId: resolvedAvatarId,
              options: res.options,
              emptyReason: res.emptyReason || undefined
            };
            (window as any).__lastOutfitData = outfitData;
            
            // Call callback immediately
            if (onOutfitOptionsRef.current) {
              onOutfitOptionsRef.current(outfitData.avatarId, outfitData.options, outfitData.emptyReason);
            }

            const shouldLog = DEBUG_OUTFIT_DISCOVERY || resolvedAvatarId === "girl3" || res.options.length === 0;
            if (shouldLog) {
              const s = res.debugSummary;
              const visibleTotal = s.visibleMeshCount + s.visibleSkinnedMeshCount;
              console.groupCollapsed(
                `[Outfit] ${resolvedAvatarId} options=${res.options.length} (visibleMeshes=${visibleTotal})`
              );
              if (res.options.length === 0) {
                console.warn("[Outfit] EMPTY:", res.emptyReason);
              }
              console.log("[Outfit] counts:", {
                Mesh: s.meshCount,
                SkinnedMesh: s.skinnedMeshCount,
                Group: s.groupCount,
                Bone: s.boneCount,
                visibleMesh: s.visibleMeshCount,
                visibleSkinnedMesh: s.visibleSkinnedMeshCount,
              });
              console.log("[Outfit] name samples (first ~30):", s.nameSamples);
              console.log("[Outfit] scene tree (compact):\n" + s.tree);
              console.log("[Outfit] candidates:", res.options.map((o) => ({ id: o.id, name: o.displayName, on: o.defaultEnabled })));
              console.groupEnd();
            }

            // Cache Girl 3 for comparison
            if (resolvedAvatarId === "girl3") {
              lastGirl3OutfitDebug = { summary: res.debugSummary, options: res.options };
            } else if (res.options.length === 0 && lastGirl3OutfitDebug) {
              const a = res.debugSummary;
              const b = lastGirl3OutfitDebug.summary;
              console.groupCollapsed(`[Outfit] compare vs girl3 (${resolvedAvatarId} → empty)`);
              console.log("[Outfit] this:", {
                Mesh: a.meshCount,
                SkinnedMesh: a.skinnedMeshCount,
                Group: a.groupCount,
                Bone: a.boneCount,
                visibleMesh: a.visibleMeshCount,
                visibleSkinnedMesh: a.visibleSkinnedMeshCount,
              });
              console.log("[Outfit] girl3:", {
                Mesh: b.meshCount,
                SkinnedMesh: b.skinnedMeshCount,
                Group: b.groupCount,
                Bone: b.boneCount,
                visibleMesh: b.visibleMeshCount,
                visibleSkinnedMesh: b.visibleSkinnedMeshCount,
              });
              console.log("[Outfit] girl3 candidates:", lastGirl3OutfitDebug.options.map((o) => o.displayName));
              console.groupEnd();
            }
          } catch (e) {
            console.warn("[RendererCanvas] Outfit scan failed:", e);
            outfitNodeMapRef.current = new Map();
            // Always call onOutfitOptions even on error, so UI knows to stop showing "Loading..."
            onOutfitOptionsRef.current?.(resolvedAvatarId, [], "Outfit scan error (see console).");
          }
          
          // Ensure outfit options callback is always called, even if extractOutfitOptions somehow didn't
          // This is a safety net to ensure UI always gets updated
          if (!onOutfitOptionsRef.current) {
            if (DEV_LOGS) {
              console.warn("[RendererCanvas] onOutfitOptions callback not available when outfit scan completed");
            }
          }

          const keys = Array.from(morphSlots.keys()).sort();
          onMorphKeysRef.current?.(keys);

          fitToHeightAndGround(characterGroup, targetHeight);
          basePos.copy(characterGroup.position);

          // Offset avatar forward (+Z) so rotation center appears 1.5% further back (-Z)
          gltfRoot.position.z = targetHeight * 0.015;

          initialRestSnap = snapshotBones(gltfRoot);
          frozenRestSnap = null;
          lastFreezeToken = restFreezeRef.current;
          if (DEBUG_LOAD_DETERMINISM) console.log("[Load] init done (morphs, rest snap, outfit map ready)");

          // Mixer is already null from cleanup above, but ensure it's null
          if (mixer) {
            mixer.stopAllAction();
            mixer = null;
            activeAction = null;
          }

          if (gltf.animations && gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(gltfRoot);

            // Filter to only animations starting with "ANIM-" prefix
            const names = gltf.animations
              .map((c) => {
                const rawName = c.name ?? "";
                return rawName.startsWith("ANIM-") ? rawName : null;
              })
              .filter((n): n is string => Boolean(n));
            
            onAnimationsRef.current?.(names);

            // Only create actions for ANIM- prefixed clips
            for (const clip of gltf.animations) {
              const rawName = clip.name ?? "";
              if (rawName.startsWith("ANIM-")) {
              const act = mixer.clipAction(clip);
              act.enabled = false;
              actions.set(clip.name, act);
              }
            }
          } else {
            onAnimationsRef.current?.([]);
          }

          // ============================================================================
          // WIGGLE TRUTH TEST: Find body mesh and verify breastL/R actually deform it
          // ============================================================================
          
          // Step 1: Find the BEST body SkinnedMesh (not just first)
          const bodyMeshCandidates: Array<{
            mesh: THREE.SkinnedMesh;
            name: string;
            vertexCount: number;
            score: number;
          }> = [];
          
          gltfRoot.traverse((obj) => {
            if ((obj as any).isSkinnedMesh) {
              const skinnedMesh = obj as THREE.SkinnedMesh;
              const meshName = skinnedMesh.name?.toLowerCase() || "";
              const geometry = skinnedMesh.geometry;
              const vertexCount = geometry.attributes.position?.count || 0;
              
              // Score: prefer meshes with "body", "torso", "cc_base_body" in name, or largest vertex count
              let score = vertexCount;
              if (meshName.includes("body") || meshName.includes("torso") || meshName.includes("cc_base")) {
                score += 1000000; // Boost body meshes
              }
              
              bodyMeshCandidates.push({
                mesh: skinnedMesh,
                name: skinnedMesh.name || "unnamed",
                vertexCount,
                score,
              });
            }
          });
          
          // Sort by score (highest first)
          bodyMeshCandidates.sort((a, b) => b.score - a.score);
          
          const chosenBodyMesh = bodyMeshCandidates.length > 0 ? bodyMeshCandidates[0].mesh : null;
          const skeleton = chosenBodyMesh?.skeleton || null;
          
          console.log("[Wiggle Truth Test] Body mesh selection:", {
            totalSkinnedMeshes: bodyMeshCandidates.length,
            chosenMesh: chosenBodyMesh ? {
              name: chosenBodyMesh.name,
              vertexCount: chosenBodyMesh.geometry.attributes.position?.count || 0,
              skeletonBonesCount: skeleton?.bones.length || 0,
            } : null,
            topCandidates: bodyMeshCandidates.slice(0, 5).map(c => ({
              name: c.name,
              vertexCount: c.vertexCount,
              score: c.score,
            })),
          });
          
          // Step 2: Find breastL/R from chosen body mesh skeleton
          let breastL: THREE.Bone | null = null;
          let breastR: THREE.Bone | null = null;
          
          if (skeleton && chosenBodyMesh) {
            breastL = skeleton.getBoneByName("breastL") || null;
            breastR = skeleton.getBoneByName("breastR") || null;
            
            if (breastL && breastR) {
              console.log("[Wiggle Truth Test] ✅ Found bones from body mesh skeleton:", {
                chosenMeshName: chosenBodyMesh.name,
                boneL: { name: breastL.name, uuid: breastL.uuid.substring(0, 12), parent: breastL.parent?.name || "none" },
                boneR: { name: breastR.name, uuid: breastR.uuid.substring(0, 12), parent: breastR.parent?.name || "none" },
                skeletonBonesCount: skeleton.bones.length,
                boneLInSkeleton: skeleton.bones.includes(breastL),
                boneRInSkeleton: skeleton.bones.includes(breastR),
              });
              
              // Step 3: Direct deform test (temporary 5cm offset to verify bone affects mesh)
              if (process.env.NODE_ENV !== 'production') {
                const testOffset = 0.05; // 5 cm
                const originalPosL = breastL.position.clone();
                breastL.position.x += testOffset;
                breastL.updateMatrixWorld(true);
                chosenBodyMesh.skeleton.update();
                
                console.log("[Wiggle Truth Test] Applied test offset:", {
                  originalPosL: originalPosL.toArray(),
                  testPosL: breastL.position.toArray(),
                  offset: testOffset,
                  instruction: "VISUALLY CHECK: Does left breast move 5cm to the right?",
                });
                
                // Reset after 1 frame (will be reset in next animate loop)
                setTimeout(() => {
                  if (breastL) {
                    breastL.position.copy(originalPosL);
                    console.log("[Wiggle Truth Test] Test offset reset");
                  }
                }, 100);
              }
              
              // Step 4: Vertex weight audit (find which bones actually affect breast vertices)
              if (process.env.NODE_ENV !== 'production') {
                const geometry = chosenBodyMesh.geometry;
                const skinIndex = geometry.attributes.skinIndex;
                const skinWeight = geometry.attributes.skinWeight;
                const position = geometry.attributes.position;
                
                if (skinIndex && skinWeight && position) {
                  // Find breast region vertices (approximate: vertices with Y > threshold, X near center)
                  const vertexCount = position.count;
                  const breastRegionVertices: number[] = [];
                  
                  // Sample approach: find vertices in upper torso region
                  // (In practice, you'd use a more sophisticated method, but this is a quick test)
                  for (let i = 0; i < Math.min(vertexCount, 10000); i++) {
                    const idx = i * 3;
                    const y = position.array[idx + 1];
                    const x = Math.abs(position.array[idx]);
                    // Approximate breast region: Y between 0.5-1.5, X between -0.3-0.3
                    if (y > 0.5 && y < 1.5 && x < 0.3) {
                      breastRegionVertices.push(i);
                    }
                  }
                  
                  // Count bone influences in breast region
                  const boneInfluences = new Map<number, number>(); // boneIndex -> total weight
                  
                  for (const vertIdx of breastRegionVertices.slice(0, 1000)) { // Sample up to 1000 vertices
                    const skinIdx = vertIdx * 4;
                    for (let j = 0; j < 4; j++) {
                      const boneIdx = skinIndex.array[skinIdx + j];
                      const weight = skinWeight.array[skinIdx + j];
                      if (weight > 0.001) {
                        boneInfluences.set(boneIdx, (boneInfluences.get(boneIdx) || 0) + weight);
                      }
                    }
                  }
                  
                  // Find breastL/R bone indices
                  const breastLIndex = skeleton.bones.indexOf(breastL);
                  const breastRIndex = skeleton.bones.indexOf(breastR);
                  
                  // Rank top 10 bones by influence
                  const topBones = Array.from(boneInfluences.entries())
                    .map(([boneIdx, totalWeight]) => ({
                      boneIdx,
                      boneName: skeleton.bones[boneIdx]?.name || "unknown",
                      totalWeight,
                      isBreastL: boneIdx === breastLIndex,
                      isBreastR: boneIdx === breastRIndex,
                    }))
                    .sort((a, b) => b.totalWeight - a.totalWeight)
                    .slice(0, 10);
                  
                  console.log("[Wiggle Truth Test] Vertex weight audit (breast region):", {
                    breastRegionVertexCount: breastRegionVertices.length,
                    sampledVertices: Math.min(breastRegionVertices.length, 1000),
                    breastLIndex,
                    breastRIndex,
                    top10Bones: topBones,
                    breastLInTop10: topBones.some(b => b.isBreastL),
                    breastRInTop10: topBones.some(b => b.isBreastR),
                    breastLWeight: boneInfluences.get(breastLIndex) || 0,
                    breastRWeight: boneInfluences.get(breastRIndex) || 0,
                  });
                }
              }
            } else {
              console.warn("[Wiggle Truth Test] ⚠️ Bones not found in body mesh skeleton:", {
                chosenMeshName: chosenBodyMesh.name,
                breastL: breastL ? "found" : "NOT FOUND",
                breastR: breastR ? "found" : "NOT FOUND",
                skeletonBonesCount: skeleton.bones.length,
                sampleBoneNames: skeleton.bones.slice(0, 20).map((b: THREE.Bone) => b.name),
              });
            }
          } else {
            console.warn("[Wiggle Truth Test] ⚠️ No body mesh or skeleton found");
          }
          
          // Initialize wiggle controller with skeleton
          // Uses breastL/R directly (no jiggle-child bones required)
          if (skeleton) {
            try {
              // Get current wiggle value from ref (which has the persisted/prop value)
              const initialWiggleValue = wigglePctRef.current;
              
              // Initialize wiggle controller with correct initial value (not hardcoded 50)
              wiggleControllerRef.current = createWiggleController({
                wigglePct: initialWiggleValue,
              });
              
              // Attach with bone names and parent
              if (wiggleControllerRef.current) {
                wiggleControllerRef.current.attach({
                  skeleton,
                  boneNames: ["breastL", "breastR"],
                  parentName: "ORG-spine003",
                  buttBoneNames: ["but_left", "but_right"],
                  buttParentName: "torso",
                });
                
                // Set initial wiggle strength (use ref value, not hardcoded)
                wiggleControllerRef.current.setParams({ wigglePct: initialWiggleValue });
                lastAppliedWigglePctRef.current = initialWiggleValue;
                
                // Dev-only log for debugging
                if (process.env.NODE_ENV !== "production" && localStorage.getItem("spec:debug") === "1") {
                  console.log("[WIGGLE INIT] ui=%", initialWiggleValue, "appliedSensitivity=", initialWiggleValue, "rigReady=", !!wiggleControllerRef.current);
                }
                
                if (DEV_LOGS) {
                  console.log("[RendererCanvas] ✅ Wiggle initialized (always enabled):", {
                    skeletonBonesCount: skeleton.bones.length,
                    initialWigglePct: initialWiggleValue,
                    breastBones: ["breastL", "breastR"],
                    buttBones: ["but_left", "but_right"],
                  });
                }
              }
            } catch (error) {
              console.error("[RendererCanvas] Failed to create wiggle controller:", error);
              wiggleControllerRef.current = null;
            }
          } else {
            console.warn("[RendererCanvas] ⚠️ No skeleton found - cannot initialize wiggle");
          }

          lastModeRef.current = "";
          restAppliedRef.current = false;
          restDirtyRef.current = true; // Mark dirty when model loads

          // Notify parent that avatar swap is complete
          if (onAvatarSwapCompleteRef.current && resolvedAvatarId && resolvedAvatarId !== "unknown") {
            onAvatarSwapCompleteRef.current(resolvedAvatarId);
            if (DEV_LOGS) console.log("[RendererCanvas] Notified parent: avatar swap complete", resolvedAvatarId, "for model", urlToLoad);
          }

          if (logMorphTargets) {
            console.log("✅ Model loaded");
            console.log("Morph slot keys:", keys);
            if (gltf.animations?.length) console.log("Animation clips:", gltf.animations.map((a) => a.name));
          }
          
          // DEBUG: Verify model is in scene (to diagnose white/pink canvas)
          if (DEV_LOGS) {
            const tmpVec = new THREE.Vector3();
            gltfRoot.getWorldPosition(tmpVec);
            console.log("[DEBUG] Model in scene:", {
              sceneChildren: scene.children.map(c => c.name || c.type || c.constructor.name),
              characterGroupChildren: characterGroup.children.map(c => c.name || c.type || c.constructor.name),
              gltfRootInCharacterGroup: characterGroup.children.includes(gltfRoot),
              gltfRootWorldPos: tmpVec.toArray(),
              gltfRootPosition: gltfRoot.position.toArray(),
              gltfRootScale: gltfRoot.scale.toArray(),
              cameraPosition: camera.position.toArray(),
              cameraTarget: controls?.target?.toArray() || "no controls",
              skinnedMeshCount: (() => {
                let count = 0;
                gltfRoot.traverse((obj) => {
                  if ((obj as any).isSkinnedMesh) count++;
                });
                return count;
              })(),
            });
          }
          onAvatarLoadCompleteRef.current?.();
          },
          (err: unknown) => { doHandleError(err); }
          );
        } catch (fetchErr: unknown) {
          clearChunkTimeout();
          if (loadIdRef.current !== thisLoadId) return;
          doHandleError(fetchErr);
        }
      };
      loadWithRetry(urlToLoad);
    } // Close if (shouldLoadModel)

    const clock = new THREE.Clock();
    let rafId = 0;
    let intervalId = 0;
    let debugIntervalId = 0;
    let intervalFallbackActive = false; // when true, setInterval drives loop (for Syphon/canvas-only)
    const SYPHON_FALLBACK_FPS = 60;
    let lastPolygonCount = 0;

    // FPS/dt tracking
    let fpsFrameCount = 0;
    let fpsLastTime = performance.now();
    let fpsSum = 0;
    let dtSum = 0;
    let dtMax = 0;
    let dtMin = Infinity;

    // ============================================================================
    // DETERMINISTIC "UNSELECTED = 0" PASS: Set all unselected morphs to 0 before render
    // ============================================================================
    // CRITICAL: This must run BEFORE renderer.render() to ensure 0 values are
    // actually rendered. This is the single source of truth: if a morph is not
    // selected, it must be 0. No kills, no locks, no forceZero - just this rule.
    // ============================================================================
    const applyUnselectedMorphReset = (selectedSet: Set<string>, userKeys: Set<string>) => {
      // For every morph slot, if it's not selected, set it to 0
      for (const slotKey of morphSlots.keys()) {
        // Skip user sliders (they are always allowed)
        if (userKeys.has(slotKey)) continue;
        
        // If not selected, set to 0 deterministically
        if (!selectedSet.has(slotKey)) {
          // Remove state that could hold values
          artMem.delete(slotKey);
          morphSmooth.delete(slotKey);
          
          // Set to 0 directly
          setMorphByKey(slotKey, 0);
          
          if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
            console.log('[UNSELECTED RESET] Setting unselected morph to 0:', slotKey);
          }
        }
      }
    };

    const doMainRender = () => {
      composer.render();
    };

    const animate = () => {
      try {
      // When stream or fullscreen canvas-only view: use setInterval so we're not throttled when window loses focus or is occluded
      if (shouldUseInterval() && !intervalFallbackActive) {
        intervalFallbackActive = true;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        intervalId = window.setInterval(animate, 1000 / SYPHON_FALLBACK_FPS);
        if (process.env.NODE_ENV !== "production") {
          console.log("[main] scheduler = interval, hidden=" + document.hidden + ", focus=" + document.hasFocus());
        }
      }
      if (intervalFallbackActive && !shouldUseInterval()) {
        intervalFallbackActive = false;
        if (intervalId) { clearInterval(intervalId); intervalId = 0; }
        if (process.env.NODE_ENV !== "production") {
          console.log("[main] scheduler = raf, hidden=" + document.hidden + ", focus=" + document.hasFocus());
        }
        startRafLoop();
      }

      const dt = clock.getDelta();
      controls?.update();

        // Wireframe fade: 1s linear interpolasjon (retarget on toggle)
        const wireMat = sharedWireOverlayMatRef.current;
        if (wireMat) {
          const target = wireframeTargetRef.current;
          const from = wireframeOpacityRef.current;
          const elapsed = performance.now() - wireframeFadeStartRef.current;
          const t = Math.max(0, Math.min(1, elapsed / WIREFRAME_FADE_DURATION_MS));
          const next = from + (target - from) * t;
          const clamped = Math.max(0, Math.min(0.8, next));
          wireframeOpacityRef.current = clamped;
          wireMat.opacity = clamped;
          const root = gltfRootForBoneLookupRef.current;
          if (root) {
            root.traverse((obj) => {
              const anyObj = obj as any;
              if (!anyObj.isMesh && !anyObj.isSkinnedMesh) return;
              const wireOverlay = (obj as THREE.Mesh).userData?.wireOverlay as THREE.Mesh | undefined;
              if (!wireOverlay) return;
              wireOverlay.visible = clamped > 0.001;
            });
          }
        }
        
        // FPS/dt logging and stats update
        fpsFrameCount++;
        const now = performance.now();
        const elapsed = now - fpsLastTime;
        
        // Update FPS and polygon count in dbg state (every second) - dev only to avoid re-renders in prod
        if (elapsed >= 1000 && process.env.NODE_ENV !== "production") {
          const avgFPS = Math.round((fpsFrameCount / elapsed) * 1000);
          const polygonCount = lastPolygonCount || 0;
          setDbg((d) => ({ ...d, fps: avgFPS, polygons: polygonCount }));
          
          if (DEV_LOGS) { // Every ~2 seconds, only if debug enabled
            const avgDt = dtSum / fpsFrameCount;
            console.log('[FPS Debug] Performance (every ~2s):', {
              avgFPS: avgFPS.toFixed(1),
              avgDt: avgDt.toFixed(4),
              minDt: dtMin.toFixed(4),
              maxDt: dtMax.toFixed(4),
              frameCount: fpsFrameCount,
              hasSpikes: dtMax > 0.05, // >50ms is a spike
            });
          }
          
          fpsFrameCount = 0;
          fpsSum = 0;
          dtSum = 0;
          dtMax = 0;
          dtMin = Infinity;
          fpsLastTime = now;
        } else {
          fpsSum += dt;
          dtSum += dt;
          dtMax = Math.max(dtMax, dt);
          dtMin = Math.min(dtMin, dt);
        }
      
      // Render state sync: publisher is called AFTER lighting updates (see below)

      // mode switching (REST vs clip)
      if (gltfRoot) {
        if (restFreezeRef.current !== lastFreezeToken) {
          lastFreezeToken = restFreezeRef.current;
          frozenRestSnap = snapshotBones(gltfRoot);
          restAppliedRef.current = false;
          restDirtyRef.current = true; // Mark dirty when freeze token changes
        }

        // Use current animation
        const animToUse = selectedAnimRef.current || REST_KEY;
        const mode = animToUse;
        const wasMode = lastModeRef.current;

        if (mode !== wasMode) {
          // Reset one-shot flag when mode changes (allows REST reset when entering REST again)
          restAppliedRef.current = false;
          restDirtyRef.current = true; // Mark dirty when mode changes
          lastModeRef.current = mode;
          
          // Debug: Log mode transition (only if DEV_LOGS enabled)
          if (DEV_LOGS) {
            console.log('[Mode] Transition:', wasMode || '(initial)', '→', mode);
          }
          
          // Reset wiggle controller when animation changes
          // WiggleRig.reset() returns bones to original transform immediately
          if (wiggleControllerRef.current) {
            wiggleControllerRef.current.resetHard();
          }

          if (mode === REST_KEY) {
            stopAllActionsHard();
            if (mixer) {
              mixer.timeScale = 0;
              // CRITICAL: Stop all actions and update mixer to commit the stop
              // This ensures any animation clips with morph tracks are stopped
              mixer.update(0);
            }
            applyRestOnce();
          } else {
            // Speed is applied only on the action (setEffectiveTimeScale), not on mixer, to avoid double-apply when switching clips
            if (mixer) mixer.timeScale = 1;
            if (actions.has(mode)) playByNameHard(mode);
          }
        }

        // Handle mode-specific setup (REST vs animation)
        if (mode === REST_KEY) {
          if (!restAppliedRef.current) {
            applyRestOnce();
          }
          // In REST mode, mixer.timeScale is already set to 0 (line 2317)
          // This prevents animation playback but mixer.update() will still run
          // CRITICAL: Morphs are reset to 0 in applyRestOnce() (one-shot when entering REST)
          // After reset, userMorphs and audio→morph mapping will apply normally in REST
          // (they're now applied in the parameter application block that runs for both REST and animations)
        } else {
          // Animation mode: setup action
          if (mixer && activeAction) {
            activeAction.paused = !animOnRef.current;
            // Update animation speed if it changed
            if (activeAction.getEffectiveTimeScale() !== animationSpeedRef.current) {
              activeAction.setEffectiveTimeScale(animationSpeedRef.current);
            }
          }
        }
        
        // CRITICAL: Update pipeline runs for BOTH REST and animations
        // This ensures lighting, skeleton updates, and rendering work in REST mode
        if (mixer && gltfRoot) {
          // ============================================================================
          // ANIMATE LOOP: Simple and correct
          // ============================================================================
          // Order: clamp dt -> mixer.update -> updateMatrixWorld -> skeleton.update -> wiggle.update -> render
          // NOTE: This runs for BOTH REST and animations
          
          // Clamp dt (min 1e-4, max 1/30)
          const clampedDt = Math.max(1e-4, Math.min(dt, 1.0 / 30.0));
          
          // Canvas-only: use mixer time from main – no local driver, pure snapshot
          if (isCanvasOnly && receivedMixerTimeRef.current !== null) {
            mixer.setTime(receivedMixerTimeRef.current);
          } else {
            mixer.update(clampedDt);
          }
          
          // CRITICAL: updateMatrixWorld MUST run even in REST mode
          gltfRoot.updateMatrixWorld(true);
          
          // CRITICAL: skeleton.update() MUST run even in REST mode
          // Find first skinned mesh and update its skeleton
          let skeletonUpdated = false;
          gltfRoot.traverse((obj) => {
            if (!skeletonUpdated && (obj as any).isSkinnedMesh) {
              const skinnedMesh = obj as THREE.SkinnedMesh;
              if (skinnedMesh.skeleton) {
                skinnedMesh.skeleton.update();
                skeletonUpdated = true;
              }
            }
          });
          
          
          // Update wiggle (always enabled, strength controlled by wigglePct slider)
          if (wiggleControllerRef.current) {
            try {
              // Determine mode for wiggle
              const wiggleMode = (!activeAction || selectedAnimation === "REST" || !animOnRef.current) ? "REST" : "ANIM";
              
              // Update wiggle (baseline-relative spring)
              wiggleControllerRef.current.update(clampedDt, { mode: wiggleMode });
              
              // Debug: Verify bone position before/after wiggle (every ~120 frames)
              if (process.env.NODE_ENV !== 'production') {
                if (!(window as any).__wiggleDebugFrameCount) {
                  (window as any).__wiggleDebugFrameCount = 0;
                }
                (window as any).__wiggleDebugFrameCount++;
                
                if ((window as any).__wiggleDebugFrameCount % 120 === 0) {
                  // Find breast bones from skeleton
                  let debugBreastL: THREE.Bone | null = null;
                  let debugBreastR: THREE.Bone | null = null;
                  gltfRoot.traverse((obj) => {
                    if ((obj as any).isSkinnedMesh) {
                      const skel = (obj as THREE.SkinnedMesh).skeleton;
                      if (skel) {
                        if (!debugBreastL) debugBreastL = skel.getBoneByName("breastL") || null;
                        if (!debugBreastR) debugBreastR = skel.getBoneByName("breastR") || null;
                      }
                    }
                  });
                  
                  if (debugBreastL && debugBreastR) {
                    // Read bone position AFTER wiggle.update() (same frame, right before render)
                    const boneL = debugBreastL as THREE.Bone;
                    const boneR = debugBreastR as THREE.Bone;
                    if (DEV_LOGS) {
                      const bonePosAfterWiggleL = boneL.position.clone();
                      const bonePosAfterWiggleR = boneR.position.clone();
                      
                      console.log('[Wiggle Proof] Bone position after wiggle.update() (every 120 frames):', {
                        dt: clampedDt,
                        estimatedFPS: 1.0 / clampedDt,
                        boneL: {
                          name: boneL.name,
                          position: bonePosAfterWiggleL.toArray(),
                          parent: boneL.parent?.name || 'none',
                        },
                        boneR: {
                          name: boneR.name,
                          position: bonePosAfterWiggleR.toArray(),
                          parent: boneR.parent?.name || 'none',
                        },
                        wigglePct,
                      });
                    }
                  }
                }
              }
            } catch (error) {
              // Never let wiggle crash the render loop
              if (process.env.NODE_ENV !== 'production') {
                console.error("[RendererCanvas] Error in wiggle.update():", error);
              }
            }
          }
          
          // ============================================================================
          // PARAMETER APPLICATION: Audio→Morphs + UI Sliders (runs for BOTH REST and animations)
          // ============================================================================
          // CRITICAL: This must run for both REST and animations so that:
          // - Audio parameters work in REST
          // - UI sliders (tits/butt/fitness) work in REST
          // - All morph parameters are controllable regardless of animation state

      // -------- AUDIO -> MORPHS (RAW) --------
      // Skip routing/apply when model has no morph slots (avoids per-frame work when irrelevant)
      if (morphSlots.size > 0) {
      const f = featRef.current;

      const map = featureToMorphRef.current ?? {};
      const hasAnyRoute = FEATURE_KEYS.some((k) => (map[k]?.length ?? 0) > 0);

      const routing: Partial<Record<FeatureKey, string[]>> =
        hasAnyRoute ? map : disableDefaultRef.current ? {} : map;

      const userMorphs = userMorphsRef.current ?? {};
      userKeysSet.clear();
      for (const k of Object.keys(userMorphs)) userKeysSet.add(k);

          // ============================================================================
          // EVENT-BASED DESELECT RESET (diff-based, morphSlots key-space)
          // ============================================================================
          // Handle deselection events from UI using deterministic diff of selectedMorphKeys
          // This avoids alias/namespace mismatches: deselectedMorphKeys payload may not match
          // morphSlots/artMem key-space, so we diff selectedMorphKeys (UI universe) instead
          // ============================================================================
          
          // ============================================================================
          // SELECTED GATE: Build selectedResolvedSet (source of truth, one per frame)
          // ============================================================================
          // This is the single source of truth: only morphs in this set can receive
          // input from routing/ART. Unselected morphs are deterministically set to 0.
          // ============================================================================
          selectedResolvedSet.clear();
          const currentSelectedMorphKeys = selectedMorphKeysRef.current ?? [];
          for (const uiKey of currentSelectedMorphKeys) {
            if (userKeysSet.has(uiKey)) continue; // Skip user sliders
            
            // Resolve UI key to actual slot keys
            const resolved = resolveMorphKeys(uiKey);
            const isMacro = currentProfileRef.current?.macroMorphs?.[uiKey]?.length;
            for (const resolvedKey of resolved) {
              if (morphSlots.has(resolvedKey)) {
                selectedResolvedSet.add(resolvedKey);
              }
            }
            // uiKey (macro or routing key) is used in morphSmooth/touched; include for decay (REST)
            if (resolved.length > 0 || isMacro) selectedResolvedSet.add(uiKey);
          }
          
          // FAIL-OPEN: If selectedResolvedSet is empty, disable Selected Gate to restore baseline
          // This prevents system from dying when resolver returns empty set (key-space mismatch)
          const selectedGateEnabled = selectedResolvedSet.size > 0;
          if (!selectedGateEnabled && currentSelectedMorphKeys.length > 0) {
            // Log warning once per session (throttled)
            if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
              const warningKey = '__selectedGateWarningLogged';
              if (!(window as any)[warningKey]) {
                console.warn('[SELECTED GATE] Disabled because resolved set is empty (resolver mismatch).', {
                  selectedMorphKeys: currentSelectedMorphKeys,
                  selectedMorphKeysLength: currentSelectedMorphKeys.length,
                  selectedResolvedSetSize: selectedResolvedSet.size,
                  morphSlotsKeys: Array.from(morphSlots.keys()).slice(0, 10), // First 10 for debugging
                });
                (window as any)[warningKey] = true;
              }
            }
          }
          
          // ============================================================================
          // ART WRITE GUARD: Helper to check if morph is selected (fail-open)
          // ============================================================================
          // This helper is used ONLY in ART write-path to prevent ART from writing to
          // unselected morphs. It always fails open (returns true) if resolver/prop is empty.
          // ============================================================================
          const isSelectedResolved = (mk: string): boolean => {
            // Fail-open: If selectedMorphKeys is not provided or empty, allow all
            const keys = selectedMorphKeysRef.current ?? [];
            if (keys.length === 0) {
              return true;
            }
            
            // Fail-open: If selectedGateEnabled is false (resolved set was empty), allow all
            if (!selectedGateEnabled) {
              return true;
            }
            
            // Check if mk is in resolved set
            return selectedResolvedSet.has(mk);
          };
          
          // Get current time (used for debug logging)
          const now = performance.now();
          
          // ============================================================================
          // EVENT-BASED DESELECT RESET (diff-based, morphSlots key-space)
          // ============================================================================
          // Handle deselection events from UI using deterministic diff of selectedMorphKeys
          // This avoids alias/namespace mismatches: deselectedMorphKeys payload may not match
          // morphSlots/artMem key-space, so we diff selectedMorphKeys (UI universe) instead
          // ============================================================================
          
          // Diff: find morphs that were removed (in prev but not in current)
          const removedResolved = new Set<string>();
          for (const mk of prevSelectedResolvedRef.current) {
            if (!selectedResolvedSet.has(mk)) {
              removedResolved.add(mk);
            }
          }
          
          // CRITICAL: Deselect is now deterministic and NOT gated on deselectedEventId
          // This ensures deselection works even if event ID is not updated correctly (e.g., in ART mode)
          // Process deselection immediately whenever removedResolved.size > 0 (diff-based detection)
          if (removedResolved.size > 0) {
            // Process deselection: reset morph keys from diff (morphSlots key-space)
            for (const mk of removedResolved) {
              // Double-check: should already be filtered, but be safe
              if (!morphSlots.has(mk)) continue;
              
              // CRITICAL: Hard-kill ART for deselected morph
              // Delete all ART state (isArtTarget, peak, polarity, etc.) to prevent ART from holding value
              artMem.delete(mk);
              
              // Remove from smoothing state immediately
              morphSmooth.delete(mk);
              
              // Hard reset via morphSlots (ground truth) - reset immediately
              const slots = morphSlots.get(mk);
              if (slots) {
                for (const slot of slots) {
                  if (slot.mesh.morphTargetInfluences) {
                    slot.mesh.morphTargetInfluences[slot.index] = 0;
                  }
                }
              }
              setMorphByKey(mk, 0);
            }
            
            // If morphs were removed, force apply (mark dirty) to ensure reset happens this frame
            if (removedResolved.size > 0) {
              restDirtyRef.current = true;
            }
          }
          
          // CRITICAL: Update resolved selected set for next frame AFTER processing
          // This ensures diff works correctly and prevents re-processing the same removals
          prevSelectedResolvedRef.current = new Set(selectedResolvedSet);
          
          // ============================================================================
          // SELECT EVENT HANDLER: Re-enable morphs on explicit UI selection + RESELECT RESET
          // ============================================================================
          const selectEventIdChanged = selectedEventId !== prevSelectedEventIdRef.current;
          if (selectEventIdChanged && selectedMorphKeysFromEvent.length > 0) {
            // Process selection event: re-enable exact morph keys that were selected
            // CRITICAL: Resolve UI keys to actual slot keys (handles case-insensitive matching)
            for (const uiKey of selectedMorphKeysFromEvent) {
              if (userKeysSet.has(uiKey)) continue; // User sliders are always exempt
              
              // Resolve UI key to actual slot keys
              const resolved = resolveMorphKeys(uiKey);
              for (const resolvedKey of resolved) {
                if (!morphSlots.has(resolvedKey)) continue;
                
                // ============================================================================
                // RESELECT RESET: Clear all per-key state for newly selected morph
                // ============================================================================
                // This ensures newly selected morphs start from a fresh, correct state
                // and cannot get stuck in "dead state" (stale refs, locks, uninitialized caches)
                
                // Clear ART state (remove any stale leftovers)
                artMem.delete(resolvedKey);
                
                // Clear smoothing state (will be re-initialized on first write)
                morphSmooth.delete(resolvedKey);
                
                // Clear any locks/killed/forceZero remnants (if they exist)
                killedMorphsRef.current.delete(resolvedKey);
                forceZeroRef.current.delete(resolvedKey);
                deselectedLockRef.current.delete(resolvedKey);
                removedToResetRef.current.delete(resolvedKey);
                
                // Re-bind check: verify slot is valid (mesh + index in range)
                const slots = morphSlots.get(resolvedKey);
                if (slots && slots.length > 0) {
                  for (const slot of slots) {
                    // Verify mesh and index are valid
                    if (!slot.mesh || !slot.mesh.morphTargetInfluences) {
                      if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                        console.warn('[RESELECT RESET] Invalid slot binding for:', resolvedKey, 'mesh missing or influences missing');
                      }
                      continue;
                    }
                    if (slot.index < 0 || slot.index >= (slot.mesh.morphTargetInfluences.length || 0)) {
                      if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                        console.warn('[RESELECT RESET] Invalid slot index for:', resolvedKey, 'index:', slot.index, 'max:', slot.mesh.morphTargetInfluences.length);
                      }
                      continue;
                    }
                    
                    // Seed morphSmooth with current influence (if valid)
                    const currentInfluence = slot.mesh.morphTargetInfluences[slot.index] ?? 0;
                    if (Number.isFinite(currentInfluence)) {
                      morphSmooth.set(resolvedKey, currentInfluence);
                    } else {
                      // If current influence is invalid, start from 0
                      morphSmooth.set(resolvedKey, 0);
                      setMorphByKey(resolvedKey, 0);
                    }
                    
                    // Reset health check tracking
                    lastWriteAt.set(resolvedKey, now);
                    lastTouchAt.set(resolvedKey, now);
                  }
                } else {
                  // No slots found - this shouldn't happen if morphSlots.has() passed
                  if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                    console.warn('[RESELECT RESET] No slots found for:', resolvedKey);
                  }
                }
              }
            }
            
            // Update event ID ref
            prevSelectedEventIdRef.current = selectedEventId;
            
            // If morphs were selected, force apply (mark dirty) to ensure selection takes effect
            if (selectedMorphKeysFromEvent.length > 0) {
              restDirtyRef.current = true;
            }
          }

          // Morph apply runs every frame (identical for REST and animations)
            // MECHANICAL 1:1 APPLY with minimal visual smoothing
            // All analysis, filtering and smoothing happens BEFORE mapped (in audio pipeline)
            // After mapped: direct 1:1 target, with minimal visual smoothing to reduce frame noise
            // No fallback, no peak/hold, no state, no time/trigger-based logic
            
            const SMOOTH = 0.15; // Minimal visual smoothing (0.1-0.2 max), just to dampen frame noise

      const desired = desiredMap;
            desired.clear();
            touchedSet.clear();
            desiredTriggerMap.clear();

      for (const fk of FEATURE_KEYS) {
        const targets = routing[fk];
        if (!targets || targets.length === 0) continue;

              // mapped = clamp01(raw * gain) - this is the final mapped value from audio pipeline
              const mappedRaw = (f[fk] as number) * getGain(fk);
              const mapped01 = clamp01(Number.isFinite(mappedRaw) ? mappedRaw : 0);
              
              // Use external trigger signal from PlayPage (same as LOOP/RANDOM uses)
              const fkTrigger = featureTriggersRef.current?.[fk] === true;
              
              if (mapped01 <= 0) continue;

        for (const uiKey of targets) {
          if (userKeysSet.has(uiKey)) continue;

          const profile = currentProfileRef.current;
          const isMacro = profile?.macroMorphs?.[uiKey]?.length;
          const resolvedKeys = resolveMorphKeys(uiKey);
          if (resolvedKeys.length === 0) continue;

          // For macros: store the macro key in desired/touched so we apply once with weight.
          // For non-macros: store each resolved key (existing behavior).
          const keysToAdd = isMacro ? [uiKey] : resolvedKeys;

          for (const key of keysToAdd) {
            const isSelected = resolvedKeys.some((rk) => selectedResolvedSet.has(rk));
            if (selectedGateEnabled && !isSelected) {
              if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                console.log('[SELECTED GATE] Skipping unselected morph:', key, 'from routing:', fk);
              }
              continue;
            }

            touchedSet.add(key);
            lastTouchAt.set(key, now);
            const prev = desired.get(key) ?? 0;
            desired.set(key, clamp01(prev + mapped01));
            if (fkTrigger) desiredTriggerMap.set(key, true);
          }
        }
            }

            // Apply with minimal visual smoothing (THIS IS THE LAST MILE)
            // ART mode: holds peak value between triggers, alternates polarity
            // Process all morphKeys that were touched, plus ART-targets that weren't touched (for hold)
            // REVERTED: Don't filter allMorphKeys to only selected - process all touched + ART-targets
            allMorphKeysSet.clear();
            for (const mk of touchedSet) {
              // SELECTED GATE: Only process morphs that are selected (fail-open if gate disabled)
              if (selectedGateEnabled && !selectedResolvedSet.has(mk)) continue;
              allMorphKeysSet.add(mk);
            }
            // Also include ART-targets that weren't touched (so they can hold their value)
            for (const [mk, artState] of artMem.entries()) {
              if (artState.isArtTarget) {
                // SELECTED GATE: Only process morphs that are selected (fail-open if gate disabled)
                if (selectedGateEnabled && !selectedResolvedSet.has(mk)) continue;
                allMorphKeysSet.add(mk);
              }
            }
            
            for (const mk of allMorphKeysSet) {
              if (userKeysSet.has(mk)) continue;
              const isMacroKey = currentProfileRef.current?.macroMorphs?.[mk]?.length;
              if (!morphSlots.has(mk) && !isMacroKey) continue; // Skip if not in mesh and not a macro
              
              // SELECTED GATE: Only process morphs that are selected (fail-open if gate disabled)
              if (selectedGateEnabled && !selectedResolvedSet.has(mk)) continue;
              
              const isTouched = touchedSet.has(mk);
              
              // Base value = the same value01 that drives the morph (after gain/clamp)
              // If not touched, base = 0 (but ART-targets will override this)
              const base = isTouched ? clamp01(desired.get(mk) ?? 0) : 0;
              
              let targetToSmooth: number;
              
              // Get or create ART state
              // SELECTED GATE: Only process morphs that are selected (already gated above)
              
              let artState = artMem.get(mk);
              if (!artState) {
                artState = { peak: 0, polarity: 1, prevBase: 0, isArtTarget: false, artOwnerParamId: null };
                artMem.set(mk, artState);
              }
              
              // Determine if ART is enabled for this morphKey
              let artEnabledNowForMk = false;
              let artOwnerParamId: string | null = null;
              
              if (isTouched) {
                // When touched: check routing to find which parameter drives this resolvedKey
                // CRITICAL: Check if any UI key in routing resolves to this resolvedKey
                for (const fk of FEATURE_KEYS) {
                  const targets = routing[fk];
                  if (!targets) continue;
                  
                  // Check if any UI key in targets resolves to this resolvedKey
                  let matches = false;
                  for (const uiKey of targets) {
                    const resolved = resolveMorphKeys(uiKey);
                    if (resolved.includes(mk)) {
                      matches = true;
                      break;
                    }
                  }
                  if (!matches) continue;
                  
                  const paramId = FEATURE_KEY_TO_PARAMETER_ID[fk];
                  if (paramId && parameterSettingsRef.current[paramId]?.art) {
                    artEnabledNowForMk = true;
                    artOwnerParamId = paramId;
                    break;
                  }
                }
                
              } else {
                // When not touched: use sticky membership (don't recalculate from routing)
                // Check if ART is still enabled for the stored owner parameter
                if (artState.isArtTarget && artState.artOwnerParamId) {
                  const ownerSettings = parameterSettingsRef.current[artState.artOwnerParamId];
                  artEnabledNowForMk = ownerSettings?.art === true;
                } else {
                  artEnabledNowForMk = false;
                }
              }
              
              // Edge detect: ART was enabled but is now disabled in settings - reset state immediately
              // Only reset when we can prove ART is actually off (not just because mk wasn't touched)
              if (artState.isArtTarget && !artEnabledNowForMk) {
                // Verify ART is actually off in settings (not just routing context)
                if (artState.artOwnerParamId) {
                  const ownerSettings = parameterSettingsRef.current[artState.artOwnerParamId];
                  if (!ownerSettings || !ownerSettings.art) {
                    // ART was turned off in settings - reset state immediately
                    artState.isArtTarget = false;
                    artState.peak = 0;
                    artState.polarity = 1;
                    artState.prevBase = 0;
                    artState.artOwnerParamId = null;
                  }
                } else {
                  // No owner paramId stored, but isArtTarget is true - reset to be safe
                  artState.isArtTarget = false;
                  artState.peak = 0;
                  artState.polarity = 1;
                  artState.prevBase = 0;
                }
              }
              
              // Mark as ART-target if touched and ART is enabled (sticky flag)
              // Store owner paramId when mk becomes ART-target
              if (isTouched && artEnabledNowForMk) {
                artState.isArtTarget = true;
                if (artOwnerParamId) {
                  artState.artOwnerParamId = artOwnerParamId;
                }
              }
              
              // ============================================================================
              // ART WRITE GUARD: Block ART from writing to unselected morphs
              // ============================================================================
              // CRITICAL: Block ART write if morph is not selected (fail-open if gate disabled)
              if (!isSelectedResolved(mk)) {
                // ART tried to write to unselected morph - block and reset
                artMem.delete(mk);
                morphSmooth.delete(mk);
                setMorphByKey(mk, 0);
                
                if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                  console.log('[ART] blocked write to unselected mk:', mk);
                }
                continue;
              }
              
              // If this morphKey is an ART-target AND ART is currently enabled, use ART logic
              // Critical: "hold when not touched" only applies when ART is actually active
              if (artState.isArtTarget && artEnabledNowForMk) {
                // ART mode: hold peak, alternate polarity on trigger
                if (isTouched) {
                  // Update peak (highest base value since last trigger)
                  artState.peak = Math.max(artState.peak, base);
                  
                  // Use external trigger signal from PlayPage (same as LOOP/RANDOM uses)
                  // This ensures ART uses the exact same trigger as LOOP/RANDOM
                  const mkTrigger = desiredTriggerMap.get(mk) === true;
                  
                  if (mkTrigger) {
                    // Flip polarity on trigger
                    artState.polarity = (artState.polarity === 1 ? -1 : 1) as 1 | -1;
                    // Reset peak to 0 for next interval (don't use base which might be spike/clamped/1.0)
                    artState.peak = 0;
                  }
                  
                  // Update prevBase for next frame
                  artState.prevBase = base;
                }
                // If not touched: keep existing peak and polarity (hold behavior)
                
                // Calculate artTarget based on polarity
                // Positive: artTarget = peak, Negative: artTarget = 0
                targetToSmooth = artState.polarity === 1 ? artState.peak : 0;
              } else {
                // Normal mode: use base value directly
                // (ART is either not enabled, or was just turned off and state was reset above)
                targetToSmooth = base;
              }
              
              // Apply same smoothing as before (unchanged)
              const target = clamp01(targetToSmooth);
              
              // SELECTED GATE: Only process morphs that are selected (already gated above)
              
              const prevApplied = morphSmooth.get(mk) ?? 0;
              const applied = prevApplied + (target - prevApplied) * SMOOTH;
              
              // Track for next frame
              morphSmooth.set(mk, applied);
              
              // Update health check tracking
              lastWriteAt.set(mk, now);
              
              // DEBUG: Log ART writes (top 5 per frame, throttled)
              if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
                if (!(window as any).__artDebugFrameCount) {
                  (window as any).__artDebugFrameCount = 0;
                  (window as any).__artDebugWrites = [];
                }
                (window as any).__artDebugFrameCount++;
                if ((window as any).__artDebugFrameCount % 60 === 0) {
                  const writes = (window as any).__artDebugWrites.slice(0, 5);
                  console.log('[ART DEBUG] Top 5 writes:', writes);
                  (window as any).__artDebugWrites = [];
                } else {
                  const slots = morphSlots.get(mk);
                  if (slots && slots.length > 0) {
                    const slot = slots[0];
                    (window as any).__artDebugWrites.push({
                      resolvedKey: mk,
                      meshName: slot.mesh.name || 'unnamed',
                      index: slot.index,
                      value: clamp01(applied)
                    });
                  }
                }
              }
              
              // Apply to morph/bone
              setMorphByKey(mk, clamp01(applied));
            }

            // ============================================================================
            // DECAY PASS: Always fall back to 0 for morphs not in desired this frame
            // ============================================================================
            // This prevents "freeze" when morphs are deactivated or LOOP hops quickly
            // Morphs that don't get contributions this frame will decay towards 0
            // ============================================================================
            for (const mk of morphSmooth.keys()) {
              // Skip user sliders (they are always exempt)
              if (userKeysSet.has(mk)) continue;
              
              // SELECTED GATE: Only decay morphs that are selected (fail-open if gate disabled)
              if (selectedGateEnabled && !selectedResolvedSet.has(mk)) continue;
              
              // Skip if not in mesh and not a macro (macro keys drive targets via setMorphByKey)
              const isMacroKey = currentProfileRef.current?.macroMorphs?.[mk]?.length;
              if (!morphSlots.has(mk) && !isMacroKey) continue;
              
              // Skip if morph is in desired this frame (it's being actively driven)
              if (desired.has(mk)) continue;
              
              // SELECTED GATE: Only process morphs that are selected (fail-open if gate disabled)
              const isUnselected = selectedGateEnabled && !selectedResolvedSet.has(mk);
              
              // Skip if morph is an ART-target that's holding (ART handles its own decay)
              // BUT: unselected morphs must always decay, even if they were ART-targets
              if (!isUnselected) {
                const artState = artMem.get(mk);
                if (artState?.isArtTarget) continue;
              }
              
              // Decay towards 0 (same constant for all modes)
              const decaySmooth = SMOOTH;
              const current = morphSmooth.get(mk) ?? 0;
              const decayed = current + (0 - current) * decaySmooth;
              
              // If value is very small, set to 0 and delete to avoid accumulation
              if (Math.abs(decayed) < 0.0005) {
                morphSmooth.delete(mk);
                // Update health check tracking (even when deleting)
                lastWriteAt.set(mk, now);
                setMorphByKey(mk, 0);
              } else {
                // Update smooth state and write to mesh
                morphSmooth.set(mk, decayed);
                setMorphByKey(mk, clamp01(decayed));
              }
            }

            // Apply UI sliders (userMorphs) - works in both REST and animations
            // CRITICAL: This must run AFTER audio→morph mapping so userMorphs can override audio
            // BUT: Deselected/killed morphs must NEVER be written by sliders - deselection wins
      for (const [name, val] of Object.entries(userMorphsRef.current)) {
        const isMacro = currentProfileRef.current?.macroMorphs?.[name];
        if (!morphSlots.has(name) && !isMacro) continue;

        // SELECTED GATE: User sliders can only control selected morphs
        // (Unselected morphs are reset to 0 before render)
        // Note: userKeys are already exempt from selectedResolvedSet, so this is just for clarity
        
        setMorphByKey(name, clamp01(val));
        
        // Update health check tracking
        lastWriteAt.set(name, now);
      }
      
          // Apply unselected morph reset BEFORE leaving this block (deterministic: unselected = 0)
          if (selectedGateEnabled) {
            applyUnselectedMorphReset(selectedResolvedSet, userKeysSet);
          }
      }

          
          // ============================================================================
          // Debug: Log REST apply (throttled, dev-only)
          if (process.env.NODE_ENV !== 'production' && mode === REST_KEY) {
            // Use a simple frame counter (increment each frame, reset at 60)
            if (!(window as any).__restDebugFrameCount) {
              (window as any).__restDebugFrameCount = 0;
            }
            (window as any).__restDebugFrameCount++;
            
            if ((window as any).__restDebugFrameCount % 60 === 0 && DEV_LOGS) {
              const titsSlots = morphSlots.get('tits');
              const buttSlots = morphSlots.get('butt');
              const fitnessSlots = morphSlots.get('fitness');
              
              const titsSlider = userMorphsRef.current['tits'] ?? 0;
              const buttSlider = userMorphsRef.current['butt'] ?? 0;
              const fitnessSlider = userMorphsRef.current['fitness'] ?? 0;
              
              const titsActual = titsSlots?.[0]?.mesh.morphTargetInfluences?.[titsSlots[0].index] ?? 0;
              const buttActual = buttSlots?.[0]?.mesh.morphTargetInfluences?.[buttSlots[0].index] ?? 0;
              const fitnessActual = fitnessSlots?.[0]?.mesh.morphTargetInfluences?.[fitnessSlots[0].index] ?? 0;
              
              // Check if values match (slider should match actual if working correctly)
              const titsMatch = Math.abs(titsSlider - titsActual) < 0.01;
              const buttMatch = Math.abs(buttSlider - buttActual) < 0.01;
              const fitnessMatch = Math.abs(fitnessSlider - fitnessActual) < 0.01;
              
              // Check audio features
              const feat = featRef.current;
              const featRms = feat?.rms ?? 0;
              const featLow = feat?.low ?? 0;
              const featMid = feat?.mid ?? 0;
              const featHigh = feat?.high ?? 0;
              const featRefValid = featRms > 0 || featLow > 0 || featMid > 0 || featHigh > 0;
              
              const mapForDebug = featureToMorphRef.current ?? {};
              const hasAnyRouteDebug = FEATURE_KEYS.some((k) => (mapForDebug[k]?.length ?? 0) > 0);
              const routingCountDebug = hasAnyRouteDebug ? Object.keys(mapForDebug).length : 0;
              
              console.log('[REST] Apply tick (every 60 frames):', {
                tits: { slider: titsSlider, actual: titsActual, match: titsMatch ? '✓' : '✗' },
                butt: { slider: buttSlider, actual: buttActual, match: buttMatch ? '✓' : '✗' },
                fitness: { slider: fitnessSlider, actual: fitnessActual, match: fitnessMatch ? '✓' : '✗' },
                audioActive: hasAnyRouteDebug,
                audioFeatures: routingCountDebug,
                featRef: { rms: featRms, low: featLow, mid: featMid, high: featHigh },
                featRefValid: featRefValid,
              });
              
              // Warn if sliders don't match actual values (indicates something is overwriting)
              if (!titsMatch || !buttMatch || !fitnessMatch) {
                console.warn('[REST] WARNING: Slider values do not match actual morph values! Something may be overwriting them.');
              }
              
              // Warn if featRef is stale (all zeros) when audio should be active
              if (hasAnyRouteDebug && !featRefValid) {
                console.warn('[REST] WARNING: featRef appears stale (all zeros) but audio routing is active! Audio features may not be updating.');
              }
            }
          }
          
          // Animation-specific updates (positioning, autorotate) - only for animations
          if (mode !== REST_KEY && activeAction && animOnRef.current) {
            // positioning + autorotate
            const off = posOffsetRef.current;
            characterGroup.position.set(basePos.x + off[0], basePos.y + off[1], basePos.z + off[2]);
            if (autoRotRef.current) characterGroup.rotation.y += 0.35 * dt;
          } // End of animation-specific positioning/autorotate

          // Rotation slider: 0 = off, 1 = 1 rps (360° in 1s). Delta-time based, no snap-back.
          const rps = rotationSpeedRef.current;
          if (rps > 0 && gltfRoot) {
            characterGroup.rotation.y += rps * (2 * Math.PI) * dt;
          }
          
          // CRITICAL: Lighting and skeleton updates run for BOTH REST and animations
          // This ensures REST mode gets proper lighting
          
          // Update skeleton (required for proper rendering in both REST and animation modes)
          // Find first skinned mesh and update its skeleton (already done above in wiggle section)
          
          // Update per-light intensities based on configs (ONLY in editor, NOT in canvas-only)
          // Canvas-only receives final intensities via render state sync
          // CRITICAL: This runs for BOTH REST and animations
          if (!isCanvasOnly) {
            const configs = lightConfigsRef.current;
            const computedParams = computedParametersRef.current;
            
            // Calculate total fixture intensity (for assertion)
            let totalFixtureIntensityRaw = 0;
            
            for (const [lightId, light] of lights) {
              const config = configs[lightId] || { baseIntensity: 50, modSource: "Manual" };
              
              // DEFINITIVE INTENSITY MODEL (NON-NEGOTIABLE):
              // If Manual: finalIntensity = clamp(manualSlider, 0, 1)
              // If audio-mapped: finalIntensity = clamp(audioParamNormalized, 0, 1)
              // NO MULTIPLICATION - audio mode completely overrides manual slider
              
              let targetIntensity01: number;
              if (config.modSource === "Manual") {
                // Manual mode: use slider value directly
                const sliderNormalized = clamp01(config.baseIntensity / 100);
                targetIntensity01 = sliderNormalized;
              } else {
                // Audio-mapped mode: use audio parameter value directly (no multiplication by slider)
                const audioNormalized = clamp01(getAudioModValue(config.modSource, computedParams));
                targetIntensity01 = audioNormalized;
              }
              
              // Accumulate for total intensity check
              totalFixtureIntensityRaw += targetIntensity01;
              
              // Smooth intensity (optional UI smoothing, but target is linear)
              const prev = smoothedLightIntensitiesRef.current[lightId] || 0;
              const smoothed = lerp(prev, targetIntensity01, LIGHT_SMOOTH_RATE);
              smoothedLightIntensitiesRef.current[lightId] = smoothed;
              
              // Apply to light: DIRECT LINEAR INTENSITY (NO MULTIPLIERS, NO DEFAULTS)
              // This is the ONLY place where we set light.intensity (in editor)
              const LIGHT_MAX = 1.5;
              light.intensity = Math.min(smoothed * LIGHT_MAX, LIGHT_MAX);
              
              // Top light: update position (position logic is separate from intensity)
              if (lightId === "Top") {
      const cameraForward = new THREE.Vector3();
      camera.getWorldDirection(cameraForward);
                const topPos = getTopLightPosition(smoothed, { x: cameraForward.x, y: cameraForward.y, z: cameraForward.z });
      top.position.set(topPos[0], topPos[1], topPos[2]);
              }
              
              // Keep light color white (no color/saturation/hue changes)
              if (light instanceof THREE.DirectionalLight || light instanceof THREE.AmbientLight) {
                light.color.setRGB(1, 1, 1); // Pure white, no color modulation
              }
            }
            
            // Publish render state update (camera + final light intensities)
            // Send updates frequently enough to follow audio (throttled to 30fps in publisher)
            if (renderStatePublisher) {
              renderStatePublisher.publishIfChanged();
            }
          }
          
          // CHECK 3: Canvas-only must NOT compute or overwrite light intensities
          // (Light intensities are ONLY set from received render state via subscriber)
          
          // ASSERTION: If all fixture intensities are effectively 0, enforce complete darkness
          // ONLY in editor (canvas-only receives final intensities via sync, no computation)
          // CRITICAL: This runs for BOTH REST and animations
          if (!isCanvasOnly) {
            const EPSILON = 0.001; // Threshold for "effectively zero"
            const totalFixtureIntensity = Object.values(smoothedLightIntensitiesRef.current).reduce((a, b) => a + b, 0);
            
            if (totalFixtureIntensity <= EPSILON) {
              // Enforce: all scene lights intensity = 0
              for (const [, light] of lights) {
                if (light instanceof THREE.DirectionalLight || light instanceof THREE.AmbientLight) {
                  light.intensity = 0;
                }
              }
              
              // Enforce: disable environment lighting (if it exists)
              // Keep scene.background for visual background, but remove environment lighting
              if (scene.environment) {
                scene.environment = null;
              }
              
              // Enforce: disable material emissive (use cached list instead of scene.traverse)
              for (const { mats } of emissiveMeshesCache) {
                for (const { mat } of mats) (mat as any).emissiveIntensity = 0;
              }
            } else {
              // Restore original emissive intensity when lights are on
              for (const { mats } of emissiveMeshesCache) {
                for (const { mat } of mats) {
                  if ((mat as any).__originalEmissiveIntensity !== undefined) {
                    (mat as any).emissiveIntensity = (mat as any).__originalEmissiveIntensity;
                  }
                }
              }
            }
          }
          
          // DEBUG: Log lighting state (only when enabled)
          if (LIGHTING_DEBUG_ENABLED && Math.random() < 0.01) {
            // Log ~1% of frames to avoid spam
            logLightingDebug();
          }

          // Apply outfit visibility toggles (instant)
          // Only affects object.visible (no materials/colors/lighting changes).
          if (gltfRoot && outfitNodeMapRef.current.size > 0) {
            const vis = outfitVisibilityRef.current;
            for (const [id, obj] of outfitNodeMapRef.current.entries()) {
              const desired = vis[id];
              if (typeof desired === "boolean") obj.visible = desired;
            }
          }

          // DEBUG: Log render calls (throttled to every ~120 frames ≈ 2 seconds at 60fps)
          if (DEV_LOGS && typeof window !== "undefined") {
            const frameCount = (window as any).__renderFrameCount || 0;
            (window as any).__renderFrameCount = frameCount + 1;
            if (frameCount % 120 === 0) {
              console.log("[DEBUG] Render loop active:", {
                frame: frameCount,
                mode: mode === REST_KEY ? "REST" : mode,
                sceneChildren: scene.children.length,
                gltfRootExists: !!gltfRoot,
                gltfRootInScene: gltfRoot ? scene.children.some(c => c === gltfRoot || (c as any).children?.includes(gltfRoot)) : false,
                mixerExists: !!mixer,
                mixerTime: mixer?.time || 0,
                activeAction: activeAction?.getClip().name || "none",
                lightIntensities: Array.from(lights.entries()).map(([id, light]) => ({
                  id,
                  intensity: light.intensity,
                })),
              });
            }
          }
          
          // Apply unselected morph reset runs inside morphSlots.size > 0 block above
          // HEALTH CHECK: Detect morphs that are selected but not reacting (DEV only)
          // ============================================================================
          // NOTE: This runs after apply, so desired/touched are from previous frame
          // We track lastWriteAt/lastTouchAt to detect when morphs stop reacting
          if (process.env.NODE_ENV !== 'production' && DEV_LOGS) {
            const HEALTH_CHECK_THRESHOLD_MS = 2000; // 2 seconds
            const AUDIO_THRESHOLD = 0.1; // Minimum audio level to expect reaction
            
            // Check if audio is active (any feature above threshold)
            const f = featRef.current;
            const hasActiveAudio = Math.max(
              f.rms || 0,
              f.low || 0,
              f.mid || 0,
              f.high || 0
            ) > AUDIO_THRESHOLD;
            
            if (hasActiveAudio && selectedResolvedSet.size > 0) {
              // Check each selected morph for health
              for (const mk of selectedResolvedSet) {
                const lastWrite = lastWriteAt.get(mk) ?? 0;
                const lastTouch = lastTouchAt.get(mk) ?? 0;
                const timeSinceWrite = now - lastWrite;
                const timeSinceTouch = now - lastTouch;
                
                // If morph hasn't been written to in 2+ seconds but audio is active
                if (timeSinceWrite > HEALTH_CHECK_THRESHOLD_MS) {
                  // Gather health check data
                  const slots = morphSlots.get(mk);
                  const slotInfo = slots?.map(s => {
                    const inf = s.mesh.morphTargetInfluences;
                    const currentInfluence = (inf && inf[s.index] !== undefined) ? inf[s.index] : null;
                    const isValidIndex = inf && s.index >= 0 && s.index < inf.length;
                    return {
                      meshName: s.mesh.name || 'unnamed',
                      meshUuid: s.mesh.uuid.substring(0, 8),
                      index: s.index,
                      isValidIndex,
                      currentInfluence,
                      influencesLength: inf?.length ?? 0,
                    };
                  }) || [];
                  
                  const inArtMem = artMem.has(mk);
                  const inMorphSmooth = morphSmooth.has(mk);
                  const artState = artMem.get(mk);
                  const smoothValue = morphSmooth.get(mk);
                  
                  // Check if it was skipped by guards (gate enabled = selectedResolvedSet was populated this frame, i.e. morphSlots.size > 0)
                  const wasSkippedByGate = selectedResolvedSet.size > 0 && !selectedResolvedSet.has(mk);
                  const isKilled = killedMorphsRef.current.has(mk);
                  const isForceZero = forceZeroRef.current.has(mk);
                  const isLocked = deselectedLockRef.current.has(mk);
                  
                  // Log health check (throttled to once per morph per 10 seconds)
                  const healthCheckKey = `__healthCheck_${mk}`;
                  const lastHealthCheck = (window as any)[healthCheckKey] ?? 0;
                  if (now - lastHealthCheck > 10000) {
                    console.warn('[HEALTH CHECK] Morph not reacting:', {
                      morphKey: mk,
                      isSelected: true,
                      existsInMorphSlots: morphSlots.has(mk),
                      slotInfo,
                      inArtMem,
                      inMorphSmooth,
                      artState: artState ? {
                        isArtTarget: artState.isArtTarget,
                        peak: artState.peak,
                        polarity: artState.polarity,
                      } : null,
                      smoothValue,
                      timeSinceWrite: Math.round(timeSinceWrite),
                      timeSinceTouch: Math.round(timeSinceTouch),
                      wasSkippedByGate,
                      isKilled,
                      isForceZero,
                      isLocked,
                      currentInfluence: slotInfo[0]?.currentInfluence ?? null,
                    });
                    (window as any)[healthCheckKey] = now;
                  }
                }
              }
            }
          }
          
          // Camera preset: save/restore per-preset state; lerp only when user just clicked a preset (editor only)
          if (!isCanvasOnly && controls) {
            const FOV_50MM = 40;
            const DEFAULT_PRESETS: Record<string, { pos: { x: number; y: number; z: number }; targetY: number }> = {
              cam1: { pos: { x: 0, y: 1.25, z: 3.2 }, targetY: 0.9 },
              cam2: { pos: { x: 0, y: 1.42, z: 1.0 }, targetY: 1.3 },
              cam3: { pos: { x: 0, y: 1.46, z: 0.4 }, targetY: 1.46 },
            };

            if (presetToSaveRef.current) {
              const key = presetToSaveRef.current;
              savedCameraStateRef.current[key] = {
                position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
                target: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
                fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : FOV_50MM,
              };
              presetToSaveRef.current = null;
            }

            const cam = activeCamRef.current;
            const shouldLerp = lastPresetReachedRef.current !== cam;
            const saved = savedCameraStateRef.current[cam];
            const defaultPreset = DEFAULT_PRESETS[cam];
            const targetPos = saved
              ? saved.position
              : defaultPreset
                ? { x: defaultPreset.pos.x, y: defaultPreset.pos.y, z: defaultPreset.pos.z }
                : null;
            const targetLook = saved
              ? saved.target
              : defaultPreset
                ? { x: 0, y: defaultPreset.targetY, z: 0 }
                : null;
            const targetFov = saved ? saved.fov : FOV_50MM;

            if (targetPos && targetLook && shouldLerp) {
              camera.position.set(targetPos.x, targetPos.y, targetPos.z);
              controls.target.set(targetLook.x, targetLook.y, targetLook.z);
              if (camera instanceof THREE.PerspectiveCamera) {
                camera.fov = targetFov;
                camera.updateProjectionMatrix();
              }
              controls.update();
              lastPresetReachedRef.current = cam;
            }
          }
          
          if (gltfRoot) updateEyePupilGlow(gltfRoot, bloomPass, dt); else updateEyePupilGlow(null, bloomPass, dt);
          // CRITICAL: Always render (for both REST and animations)
          doMainRender();
          lastPolygonCount = renderer.info.render.triangles || 0;
          renderer.info.reset();
          onAfterRenderRef.current?.();
        } // End of if (mixer && gltfRoot) - update pipeline
      } // End of if (gltfRoot) - animation handling
      
      // CRITICAL: Always render, even if conditions above aren't met
      // This prevents white/pink canvas when model isn't loaded yet
      if (!gltfRoot || !mixer || !activeAction || !animOnRef.current) {
        // Build selectedResolvedSet for unselected reset (even when model not loaded)
        const selectedResolvedSetForReset = new Set<string>();
        const userMorphsForReset = userMorphsRef.current ?? {};
        const userKeysForReset = new Set(Object.keys(userMorphsForReset));
        for (const uiKey of (selectedMorphKeysRef.current ?? [])) {
          if (userKeysForReset.has(uiKey)) continue;
          const resolved = resolveMorphKeys(uiKey);
          for (const resolvedKey of resolved) {
            if (morphSlots.has(resolvedKey)) {
              selectedResolvedSetForReset.add(resolvedKey);
            }
          }
        }
        // FAIL-OPEN: Only apply reset if Selected Gate is enabled
        if (selectedResolvedSetForReset.size > 0) {
          applyUnselectedMorphReset(selectedResolvedSetForReset, userKeysForReset);
        }
        if (gltfRoot) updateEyePupilGlow(gltfRoot, bloomPass, dt); else updateEyePupilGlow(null, bloomPass, dt);
        doMainRender();
        lastPolygonCount = renderer.info.render.triangles || 0;
        renderer.info.reset();
        onAfterRenderRef.current?.();
      }
    } catch (error) {
        // Never let animate loop crash - always continue rendering
        console.error("[RendererCanvas] Error in animate loop:", error);
        try {
          // Build selectedResolvedSet for unselected reset (even in error case)
          const selectedResolvedSetForReset = new Set<string>();
          const userMorphsForReset = userMorphsRef.current ?? {};
          const userKeysForReset = new Set(Object.keys(userMorphsForReset));
          for (const uiKey of (selectedMorphKeysRef.current ?? [])) {
            if (userKeysForReset.has(uiKey)) continue;
            const resolved = resolveMorphKeys(uiKey);
            for (const resolvedKey of resolved) {
              if (morphSlots.has(resolvedKey)) {
                selectedResolvedSetForReset.add(resolvedKey);
              }
            }
          }
          // FAIL-OPEN: Only apply reset if Selected Gate is enabled
          if (selectedResolvedSetForReset.size > 0) {
            applyUnselectedMorphReset(selectedResolvedSetForReset, userKeysForReset);
          }
          if (gltfRoot) updateEyePupilGlow(gltfRoot, bloomPass, 1 / 60); else updateEyePupilGlow(null, bloomPass, 1 / 60);
          doMainRender();
          lastPolygonCount = renderer.info.render.triangles || 0;
          renderer.info.reset();
          onAfterRenderRef.current?.();
        } catch (renderError) {
          console.error("[RendererCanvas] Error in renderer.render():", renderError);
        }
      }

      // Schedule next: rAF normally; when using interval fallback (Syphon), interval drives us
      if (!intervalFallbackActive) rafId = requestAnimationFrame(animate);
    };

    const startRafLoop = () => {
      rafId = requestAnimationFrame(animate);
    };

    const streamOutputActive = () =>
      typeof document !== "undefined" &&
      canvasOnlyWindowRef?.current &&
      !canvasOnlyWindowRef.current.closed;
    const shouldUseInterval = () => streamOutputActive() || forceContinuousRenderRef.current;

    const logScheduler = () => {
      if (process.env.NODE_ENV !== "production") {
        const hidden = typeof document !== "undefined" ? document.hidden : false;
        const focus = typeof document !== "undefined" ? document.hasFocus() : false;
        console.log("[main] scheduler = " + (intervalFallbackActive ? "interval" : "raf") + ", hidden=" + hidden + ", focus=" + focus);
      }
    };

    const onVisibilityChange = () => { logScheduler(); };
    const onFocus = () => { logScheduler(); };
    const onBlur = () => { logScheduler(); };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("focus", onFocus);
      window.addEventListener("blur", onBlur);
      if (process.env.NODE_ENV !== "production") {
        debugIntervalId = window.setInterval(logScheduler, 1000);
      }
      if (shouldUseInterval()) {
        intervalFallbackActive = true;
        intervalId = window.setInterval(animate, 1000 / SYPHON_FALLBACK_FPS);
        if (process.env.NODE_ENV !== "production") {
          console.log("[main] scheduler = interval (stream/canvas-only view), hidden=" + document.hidden + ", focus=" + document.hasFocus());
        }
      } else {
        animate();
      }
    } else {
      animate();
    }

    const onResize = () => {
      const w = streamOutputSize ? streamOutputSize[0] : mount.clientWidth;
      const h = streamOutputSize ? streamOutputSize[1] : mount.clientHeight;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      composer.setSize(w, h);
      composer.setPixelRatio(renderer.getPixelRatio());
      bloomPass.resolution.set(w, h);
      setDbg((d) => ({ ...d, w, h, last: `resize ${w}x${h}` }));
    };

    window.addEventListener("resize", onResize);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (intervalId) clearInterval(intervalId);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("blur", onBlur);
        if (debugIntervalId) clearInterval(debugIntervalId);
      }
      window.removeEventListener("resize", onResize);
      controls?.dispose();
        
        // Cleanup render state sync
        renderStatePublisher?.destroy();
        renderStateSubscriber?.destroy();

      if (mixer) {
        mixer.stopAllAction();
        mixer = null;
        activeAction = null;
      }

      if (gltfRoot) {
        characterGroup.remove(gltfRoot);
        disposeObject(gltfRoot);
        gltfRoot = null;
        emissiveMeshesCache = [];
        gltfRootForBoneLookupRef.current = null;
      }

      scene.remove(characterGroup);
      sceneRef.current = null;

      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [enableOrbitControls, isCanvasOnly, logMorphTargets, modelUrl, selectedAvatarId, targetHeight, streamOutputSize?.[0], streamOutputSize?.[1]]);

  return (
    <div
      style={{
        position: "relative",
        width: streamOutputSize ? streamOutputSize[0] : "100%",
        height: streamOutputSize ? streamOutputSize[1] : "100%",
        overflow: "hidden",
        background: "#c0abb2ff",
      }}
    >
      <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />

      {/* ✅ Visible model debug (hidden in canvas-only window + mobile) */}
      {!isCanvasOnly && (
      <div
        className="rendererDebugOverlay"
        style={{
          position: "absolute",
          left: 12,
          bottom: 12,
          padding: "8px 10px",
          borderRadius: 10,
          border: "1px solid rgba(255,255,255,0.12)",
          background: "rgba(0,0,0,0.50)",
          color: "white",
          fontFamily: "monospace",
          fontSize: 11,
          pointerEvents: "auto",
          maxWidth: 420,
        }}
      >
        <div style={{ fontWeight: 700, opacity: 0.9 }}>
          MODEL {dbg.phase}
          <span style={{ opacity: 0.6, marginLeft: 8 }}>{dbg.w}×{dbg.h}</span>
        </div>
        <div style={{ opacity: 0.75, marginTop: 6, wordBreak: "break-all" }}>url: {dbg.url}</div>
        <div style={{ opacity: 0.6, marginTop: 6 }}>last: {dbg.last}</div>
        <div style={{ opacity: 0.75, marginTop: 6, display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span>FPS: {dbg.fps}</span>
          <span>POLYGON: {dbg.polygons.toLocaleString()}</span>
        </div>
        {dbg.phase === "ERROR" && dbg.err ? (
          <div style={{ opacity: 0.95, marginTop: 8, color: "rgba(255,78,66,1)" }}>err: {dbg.err}</div>
        ) : null}
        
      </div>
      )}
    </div>
  );
}
