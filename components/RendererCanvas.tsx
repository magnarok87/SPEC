"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { AudioFeatures } from "./AudioController";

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


const REST_KEY = "__REST__";

type RendererCanvasProps = {
  modelUrl?: string;
  enableOrbitControls?: boolean;
  logMorphTargets?: boolean;

  features?: AudioFeatures;

  targetHeight?: number;
  positionOffset?: [number, number, number];

  enableAnimation?: boolean;
  enableAutoRotate?: boolean;

  morphIntensity?: Record<string, number>;

  featureToMorph?: Partial<Record<FeatureKey, string[]>>;
  featureGain?: Partial<Record<FeatureKey, number>>;

  disableDefaultRoutingWhenEmpty?: boolean;

  selectedAnimation?: string;
  onAnimations?: (names: string[]) => void;
  onMorphKeys?: (keys: string[]) => void;

  restFreezeToken?: number;
};

function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

type BoneSnapshot = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 };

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

export default function RendererCanvas({
  modelUrl = "/models/girl.glb",
  enableOrbitControls = true,
  logMorphTargets = true,
  features,
  targetHeight = 1.6,
  positionOffset = [0, 0, 0],
  enableAnimation = true,
  enableAutoRotate = false,
  morphIntensity,
  featureToMorph,
  featureGain,
  disableDefaultRoutingWhenEmpty = false,

  selectedAnimation = REST_KEY,
  onAnimations,
  onMorphKeys,
  restFreezeToken = 0,
}: RendererCanvasProps) {
  // ✅ wrapper + inner mount fixes “0x0 size” edge cases
  const mountRef = useRef<HTMLDivElement | null>(null);

  // ✅ visible debug overlay
  const [dbg, setDbg] = useState({
    phase: "INIT" as "INIT" | "EFFECT" | "LOADING" | "LOADED" | "ERROR",
    url: modelUrl,
    w: 0,
    h: 0,
    err: "",
    last: "",
  });

  // ✅ keep callbacks stable inside renderer loop
  const onAnimationsRef = useRef<((names: string[]) => void) | undefined>(onAnimations);
  onAnimationsRef.current = onAnimations;

  const onMorphKeysRef = useRef<((keys: string[]) => void) | undefined>(onMorphKeys);
  onMorphKeysRef.current = onMorphKeys;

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

  if (features) featRef.current = features;

  const posOffsetRef = useRef<[number, number, number]>([0, 0, 0]);
  posOffsetRef.current = positionOffset;

  const animOnRef = useRef(enableAnimation);
  animOnRef.current = enableAnimation;

  const autoRotRef = useRef(enableAutoRotate);
  autoRotRef.current = enableAutoRotate;

  const userMorphsRef = useRef<Record<string, number>>({});
  userMorphsRef.current = morphIntensity ?? {};

  const featureToMorphRef = useRef<RendererCanvasProps["featureToMorph"]>({});
  featureToMorphRef.current = featureToMorph ?? {};

  const featureGainRef = useRef<RendererCanvasProps["featureGain"]>({});
  featureGainRef.current = featureGain ?? {};

  const disableDefaultRef = useRef(disableDefaultRoutingWhenEmpty);
  disableDefaultRef.current = disableDefaultRoutingWhenEmpty;

  const selectedAnimRef = useRef<string>(selectedAnimation);
  selectedAnimRef.current = selectedAnimation;

  const restFreezeRef = useRef<number>(restFreezeToken);
  restFreezeRef.current = restFreezeToken;

  const lastModeRef = useRef<string>("");
  const restAppliedRef = useRef(false);

  useEffect(() => {
    console.log("[RendererCanvas] useEffect start", { modelUrl });

    setDbg((d) => ({ ...d, phase: "EFFECT", url: modelUrl, err: "", last: "effect start" }));

    const mount = mountRef.current;
    if (!mount) {
      console.log("[RendererCanvas] mountRef is null");
      setDbg((d) => ({ ...d, phase: "ERROR", err: "mountRef is null", last: "mount null" }));
      return;
    }

    // measure
    const w0 = mount.clientWidth;
    const h0 = mount.clientHeight;
    console.log("[RendererCanvas] mount size", w0, h0);
    setDbg((d) => ({ ...d, w: w0, h: h0, last: `mount size ${w0}x${h0}` }));

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07070a);

    const camera = new THREE.PerspectiveCamera(35, w0 / Math.max(1, h0), 0.1, 200);
    camera.position.set(0, 1.4, 2.8);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w0, h0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    mount.appendChild(renderer.domElement);

    // one more resize after layout settles
    requestAnimationFrame(() => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      console.log("[RendererCanvas] post-raf resize", w, h);
      setDbg((d) => ({ ...d, w, h, last: `post-raf resize ${w}x${h}` }));
    });

    const key = new THREE.DirectionalLight(0xffffff, 1.25);
    key.position.set(2.2, 3.2, 2.0);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(-2.0, 1.2, 2.2);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0.85);
    rim.position.set(-2.2, 2.8, -2.2);
    scene.add(rim);

    scene.add(new THREE.AmbientLight(0xffffff, 0.18));

    const groundGeo = new THREE.PlaneGeometry(12, 12);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x0b0b10, roughness: 0.95, metalness: 0 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const controls = enableOrbitControls ? new OrbitControls(camera, renderer.domElement) : null;
    if (controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.target.set(0, 1.2, 0);
      controls.update();
    }

    const characterGroup = new THREE.Group();
    scene.add(characterGroup);
    const basePos = new THREE.Vector3(0, 0, 0);

    type MorphSlot = { mesh: THREE.Mesh; index: number };
    const morphSlots = new Map<string, MorphSlot[]>();

    const morphSmooth = new Map<string, number>();

    let mixer: THREE.AnimationMixer | null = null;
    let activeAction: THREE.AnimationAction | null = null;
    let gltfRoot: THREE.Object3D | null = null;

    const actions = new Map<string, THREE.AnimationAction>();
    let initialRestSnap: Map<THREE.Bone, BoneSnapshot> | null = null;
    let frozenRestSnap: Map<THREE.Bone, BoneSnapshot> | null = null;
    let lastFreezeToken = restFreezeRef.current;

    lastModeRef.current = "";
    restAppliedRef.current = false;

    const disposeObject = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const anyObj = obj as any;
        if (anyObj.isMesh) {
          const mesh = anyObj as THREE.Mesh;
          mesh.geometry?.dispose?.();
          const mat: any = (mesh as any).material;
          if (Array.isArray(mat)) mat.forEach((m) => m?.dispose?.());
          else mat?.dispose?.();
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
      next.setEffectiveTimeScale(1);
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
      restAppliedRef.current = true;
    };

    const setMorphByKey = (name: string, value01: number) => {
      const slots = morphSlots.get(name);
      if (!slots || slots.length === 0) return;
      const v = clamp01(value01);
      for (const slot of slots) {
        const inf = slot.mesh.morphTargetInfluences;
        if (!inf) continue;
        inf[slot.index] = v;
      }
    };

    const getGain = (k: FeatureKey) => {
      const g = featureGainRef.current?.[k];
      return typeof g === "number" ? g : 1;
    };

    const loader = new GLTFLoader();

    console.log("[RendererCanvas] starting GLTF load", modelUrl);
    setDbg((d) => ({ ...d, phase: "LOADING", last: "starting GLTFLoader.load()" }));

    loader.load(
      modelUrl,
      (gltf: GLTF) => {
        console.log("[RendererCanvas] ✅ glb loaded");
        setDbg((d) => ({ ...d, phase: "LOADED", err: "", last: "gltf loaded ✅" }));

        // cleanup previous
        if (gltfRoot) {
          characterGroup.remove(gltfRoot);
          disposeObject(gltfRoot);
          gltfRoot = null;
        }

        morphSlots.clear();
        morphSmooth.clear();
        actions.clear();
        activeAction = null;

        gltfRoot = gltf.scene;
        characterGroup.add(gltfRoot);

        // collect morph targets (multi-mesh)
        gltfRoot.traverse((obj) => {
          const anyObj = obj as any;
          if (anyObj.isMesh) {
            const mesh = anyObj as THREE.Mesh;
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

        const keys = Array.from(morphSlots.keys()).sort();
        onMorphKeysRef.current?.(keys);

        fitToHeightAndGround(characterGroup, targetHeight);
        basePos.copy(characterGroup.position);

        initialRestSnap = snapshotBones(gltfRoot);
        frozenRestSnap = null;
        lastFreezeToken = restFreezeRef.current;

        if (mixer) {
          mixer.stopAllAction();
          mixer = null;
          activeAction = null;
        }

        if (gltf.animations && gltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(gltfRoot);

          const names = gltf.animations.map((c) => c.name).filter(Boolean);
          onAnimationsRef.current?.(names);

          for (const clip of gltf.animations) {
            const act = mixer.clipAction(clip);
            act.enabled = false;
            actions.set(clip.name, act);
          }
        } else {
          onAnimationsRef.current?.([]);
        }

        lastModeRef.current = "";
        restAppliedRef.current = false;

        if (logMorphTargets) {
          console.log("✅ Model loaded");
          console.log("Morph slot keys:", keys);
          if (gltf.animations?.length) console.log("Animation clips:", gltf.animations.map((a) => a.name));
        }
      },
      undefined,
      (err) => {
        console.error("[RendererCanvas] ❌ Failed to load model:", err);
        setDbg((d) => ({
          ...d,
          phase: "ERROR",
          err: String((err as any)?.message ?? err),
          last: "GLTF load ERROR",
        }));
      }
    );

    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      const dt = clock.getDelta();
      controls?.update();

      // mode switching (REST vs clip)
      if (gltfRoot) {
        if (restFreezeRef.current !== lastFreezeToken) {
          lastFreezeToken = restFreezeRef.current;
          frozenRestSnap = snapshotBones(gltfRoot);
          restAppliedRef.current = false;
        }

        const mode = selectedAnimRef.current || REST_KEY;
        const wasMode = lastModeRef.current;

        if (mode !== wasMode) {
          restAppliedRef.current = false;
          lastModeRef.current = mode;

          if (mode === REST_KEY) {
            stopAllActionsHard();
            if (mixer) mixer.timeScale = 0;
            applyRestOnce();
          } else {
            if (mixer) mixer.timeScale = 1;
            if (actions.has(mode)) playByNameHard(mode);
          }
        }

        if (mode === REST_KEY) {
          if (!restAppliedRef.current) applyRestOnce();
        } else {
          if (mixer && activeAction) {
            activeAction.paused = !animOnRef.current;
            if (animOnRef.current) mixer.update(dt);
          }
        }
      }

      // positioning + autorotate
      const off = posOffsetRef.current;
      characterGroup.position.set(basePos.x + off[0], basePos.y + off[1], basePos.z + off[2]);
      if (autoRotRef.current) characterGroup.rotation.y += 0.35 * dt;

      // -------- AUDIO -> MORPHS (RAW) --------
      const f = featRef.current;

      const map = featureToMorphRef.current ?? {};
      const hasAnyRoute = FEATURE_KEYS.some((k) => (map[k]?.length ?? 0) > 0);

      const routing: Partial<Record<FeatureKey, string[]>> =
        hasAnyRoute ? map : disableDefaultRef.current ? {} : map;

      const userMorphs = userMorphsRef.current ?? {};
      const userKeys = new Set(Object.keys(userMorphs));

      const desired = new Map<string, number>();
      for (const k of morphSmooth.keys()) desired.set(k, 0);

      for (const fk of FEATURE_KEYS) {
        const targets = routing[fk];
        if (!targets || targets.length === 0) continue;

        const v = clamp01((f[fk] as number) * getGain(fk));
        if (v <= 0) continue;

        for (const mk of targets) {
          if (userKeys.has(mk)) continue;
          if (!morphSlots.has(mk)) continue;

          const prev = desired.get(mk) ?? 0;
          const add = Math.pow(v, 2.0);
          desired.set(mk, clamp01(prev + add));
        }
      }

      const kSmooth = 1 - Math.pow(1 - 0.35, dt * 60);

      for (const [mk, targetVal] of desired.entries()) {
        const prev = morphSmooth.get(mk) ?? 0;
        const next = lerp(prev, clamp01(targetVal), kSmooth);
        morphSmooth.set(mk, next);
        if (!userKeys.has(mk)) setMorphByKey(mk, next);
      }

      for (const [name, val] of Object.entries(userMorphs)) {
        if (!morphSlots.has(name)) continue;
        setMorphByKey(name, clamp01(val));
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    animate();

    const onResize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      setDbg((d) => ({ ...d, w, h, last: `resize ${w}x${h}` }));
    };

    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      controls?.dispose();

      if (mixer) {
        mixer.stopAllAction();
        mixer = null;
        activeAction = null;
      }

      if (gltfRoot) {
        characterGroup.remove(gltfRoot);
        disposeObject(gltfRoot);
        gltfRoot = null;
      }

      scene.remove(characterGroup);

      scene.remove(ground);
      groundGeo.dispose();
      groundMat.dispose();

      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [enableOrbitControls, logMorphTargets, modelUrl, targetHeight]);

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "78vh",
        borderRadius: 14,
        overflow: "hidden",
        background: "#c0abb2ff",
      }}
    >
      <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />

      {/* ✅ Visible model debug */}
      <div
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
          pointerEvents: "none",
          maxWidth: 420,
        }}
      >
        <div style={{ fontWeight: 700, opacity: 0.9 }}>
          MODEL {dbg.phase}
          <span style={{ opacity: 0.6, marginLeft: 8 }}>{dbg.w}×{dbg.h}</span>
        </div>
        <div style={{ opacity: 0.75, marginTop: 6, wordBreak: "break-all" }}>url: {dbg.url}</div>
        <div style={{ opacity: 0.6, marginTop: 6 }}>last: {dbg.last}</div>
        {dbg.phase === "ERROR" && dbg.err ? (
          <div style={{ opacity: 0.95, marginTop: 8, color: "rgba(255,78,66,1)" }}>err: {dbg.err}</div>
        ) : null}
      </div>
    </div>
  );
}
