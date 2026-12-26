"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import RendererCanvas from "../../components/RendererCanvas";
import AudioController, { AudioFeatures, type InputSource, type LightingRawFeatures } from "../../components/AudioController";
import { getDefaultAvatar, loadAvatarRegistry, type AvatarEntry } from "../../lib/avatars/avatarRegistry";
import { getProfile } from "../../lib/avatars/profileRegistry";
import { setStoredAvatarId } from "../../lib/avatars/avatarStorage";
import type { OutfitOption } from "../../lib/avatars/outfitTypes";
import {
  ParameterId,
  getParameterSettings,
  getSavedParameterSettings,
  saveParameterSettings,
  ParameterSettingsMap,
} from "../../lib/parameterStorage";
import { computeUiParameters } from "../../lib/audioTuning";
import { initCanvasStateSync, openCanvasOnlyWindow } from "../../lib/canvasStateSync";
import VuMeter from "../../components/VuMeter";
import AvatarLoadingBar from "../../components/AvatarLoadingBar";
import { getLightConfigs, setLightConfigs, type LightConfigs } from "../../lib/lightStorage";
import { computeAutoLighting } from "../../lib/lighting/lightingDirector";
import { DataDrivers } from "../../lib/drivers/DataDrivers";
import { createLiveValue } from "../../lib/liveValue";
import { computeInfluences } from "../../lib/drivers/influence";

import SignalPanel, { type SignalSettings, type SignalToggle } from "../../components/panels/SignalPanel";
import AvatarSection from "../../components/panels/AvatarSection";
import AnimationSection from "../../components/panels/AnimationSection";
import LightingSection from "../../components/panels/LightingSection";
import { LOOP_KEY, PARAMETER_IDS, PARAMETER_TO_FEATURE_KEY, RANDOM_KEY, REST_KEY, WORLD_SIGNALS, type FeatureKey } from "../../lib/signals";

/** World Data: which feature each source drives, and whose settings apply to it */
const WORLD_ROUTES = WORLD_SIGNALS.map(({ id, source }) => ({ id, source, featureKey: PARAMETER_TO_FEATURE_KEY[id] }));

/** Gain is automatic, so every source uses the middle of the old slider's range */
const FIXED_SENSITIVITY = 0.5;

const CAMS = [
  { id: "cam1", label: "Full" },
  { id: "cam2", label: "Half" },
  { id: "cam3", label: "Face" },
] as const;
type CamId = (typeof CAMS)[number]["id"];

const TABS = [
  { id: "input", label: "Input" },
  { id: "avatar", label: "Avatar" },
  { id: "ani", label: "Ani" },
  { id: "lighting", label: "Lightning" },
] as const;
type TabId = (typeof TABS)[number]["id"];

// Keep FEATURE_KEYS for backwards compatibility with routing/visualization
// This maps to the old system for now - we'll use parameter IDs in the UI
const FEATURE_KEYS: FeatureKey[] = [
  "rms",
  "low",
  "mid",
  "high",
  "centroid",
  "spread",
  "flux",
  "onsetLow",
  "onsetHigh",
  "zcr",
  "envelope",
];

/** Epsilon for skipping redundant setState in onFeatures (reduces React churn) */
const UI_UPDATE_EPSILON = 1e-6;
function featuresDiffAboveEpsilon(prev: AudioFeatures | null, next: AudioFeatures): boolean {
  if (!prev) return true;
  for (const k of FEATURE_KEYS) {
    const a = (prev[k] as number) ?? 0;
    const b = (next[k] as number) ?? 0;
    if (Math.abs(a - b) > UI_UPDATE_EPSILON) return true;
  }
  return false;
}
function computedParamsDiffAboveEpsilon(prev: Record<string, number> | null, next: Record<string, number>): boolean {
  if (!prev) return true;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const id of keys) {
    const a = prev[id] ?? 0;
    const b = next[id] ?? 0;
    if (Math.abs(a - b) > UI_UPDATE_EPSILON) return true;
  }
  return false;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

const ZERO_FEATURES: AudioFeatures = {
  rms: 0,
  low: 0,
  mid: 0,
  high: 0,
  centroid: 0,
  spread: 0,
  flux: 0,
  onset: 0, // still exists in AudioFeatures type, but not used in routing/UI
  onsetLow: 0,
  onsetHigh: 0,
  zcr: 0,
  envelope: 0,
};

function lerpFeatures(a: AudioFeatures, b: AudioFeatures, t: number): AudioFeatures {
  const tt = clamp01(t);
  const out: AudioFeatures = { ...a };
  for (const k of Object.keys(out) as (keyof AudioFeatures)[]) {
    const av = (a[k] as number) ?? 0;
    const bv = (b[k] as number) ?? 0;
    out[k] = (av + (bv - av) * tt) as any;
  }
  return out;
}

/** v2: the default changed to on, so choices saved under the old key do not count */
const WIREFRAME_KEY = "spec:wireframe:v2";

function CamButtons({ active, onPick }: { active: CamId; onPick: (cam: CamId) => void }) {
  return (
    <div className="cams" role="group" aria-label="Camera">
      {CAMS.map(({ id, label }) => (
        <button key={id} type="button" aria-pressed={active === id} onClick={() => onPick(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default function PlayPage() {
  /** Global gain (affects waveform + avatar, not volume) */
  const GLOBAL_GAIN = 1.25;


  const DEBUG_TRIG = false;

  // Live audio values. Deliberately not React state: they change many times per second, and
  // only the renderer and a few small components need them (see lib/liveValue.ts).
  const [avatarFeaturesLive] = useState(() => createLiveValue<AudioFeatures>(ZERO_FEATURES));
  // Computed UI parameters + INTENSITY and MOOD (for lighting modulation)
  const [computedParametersLive] = useState(() => createLiveValue<Record<string, number>>({}));
  // VU meter values (INTENSITY also drives HIG)
  const [vuIntensityLive] = useState(() => createLiveValue(0));
  const [vuMoodLive] = useState(() => createLiveValue(0));
  const lastVuUpdateRef = useRef<number>(0);
  
  // Camera preset: cam1 | cam2 | cam3 (total, halvnær, nært forfra)
  const [activeCam, setActiveCam] = useState<CamId>("cam1");
  /** Increments on every preset click so renderer resets camera to preset (also when re-clicking same preset) */
  const [presetClickToken, setPresetClickToken] = useState(0);
  /** Phone layout: which tab is open. The desktop layout shows everything at once. */
  const [activeTab, setActiveTab] = useState<TabId>("input");

  // Wireframe toggle: render avatar as wireframe only (materials stored in mesh.userData.originalMaterial)
  // Initialize with default; load from localStorage after mount (prevents hydration mismatch)
  const [wireframeEnabled, setWireframeEnabled] = useState<boolean>(false);

  // Wireframe is on unless the user has turned it off. Turning it on for the first time also dims
  // the lights; a stored choice already has its light levels saved, so those are left alone.
  const wireframeRestoredRef = useRef(false);
  const [wireframeLoaded, setWireframeLoaded] = useState(false);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(WIREFRAME_KEY);
    } catch {}
    if (stored !== "0") {
      wireframeRestoredRef.current = stored === "1";
      setWireframeEnabled(true);
    }
    setWireframeLoaded(true);
  }, []);

  // Persist wireframe to localStorage when it changes
  useEffect(() => {
    if (!wireframeLoaded) return;
    try {
      localStorage.setItem(WIREFRAME_KEY, wireframeEnabled ? "1" : "0");
    } catch {}
  }, [wireframeEnabled, wireframeLoaded]);

  /** Avatar loading bar: shown during page reload + avatar switch */
  const [isAvatarLoading, setIsAvatarLoading] = useState(false);
  const [avatarLoadProgress, setAvatarLoadProgress] = useState(0);
  const avatarLoadFakeProgressRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** Rotation slider 0..1: 0 = off, 1 = 1 revolution per second (360° in 1s). Replaces 360° toggle. */
  // Initialize with default; load from localStorage after mount (prevents hydration mismatch)
  const [rotationSpeed, setRotationSpeed] = useState<number>(0);

  // Load rotation from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem("spec:rotationSpeed");
      if (stored !== null) {
        const parsed = parseFloat(stored);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) setRotationSpeed(parsed);
      }
    } catch {}
  }, []);

  // Persist rotation to localStorage when it changes
  useEffect(() => {
    try {
      localStorage.setItem("spec:rotationSpeed", String(rotationSpeed));
    } catch {}
  }, [rotationSpeed]);

  // Avatar loading bar: fake progress when no real progress events, cleanup on unmount
  useEffect(() => {
    return () => {
      if (avatarLoadFakeProgressRef.current) {
        clearInterval(avatarLoadFakeProgressRef.current);
        avatarLoadFakeProgressRef.current = null;
      }
    };
  }, []);

  const onAvatarLoadStart = useCallback(() => {
    setIsAvatarLoading(true);
    setAvatarLoadProgress(0);
    if (avatarLoadFakeProgressRef.current) {
      clearInterval(avatarLoadFakeProgressRef.current);
    }
    // Model is 100MB+ and can take minutes on a slow connection. Real byte progress
    // (via content-length) arrives within the first chunk, so this only needs to cover
    // the brief gap before that — it must never outrun the real download, or the bar
    // jumps backwards once real progress takes over.
    avatarLoadFakeProgressRef.current = setInterval(() => {
      setAvatarLoadProgress((p) => Math.min(0.03, p + 0.005));
    }, 300);
  }, []);

  const onAvatarLoadProgress = useCallback((progress: number) => {
    if (avatarLoadFakeProgressRef.current) {
      clearInterval(avatarLoadFakeProgressRef.current);
      avatarLoadFakeProgressRef.current = null;
    }
    // Whole percent only: a 100MB+ download reports progress many times per second,
    // and every new value re-renders the page while the model is loading.
    setAvatarLoadProgress(Math.floor(progress * 100) / 100);
  }, []);

  const onAvatarLoadComplete = useCallback(() => {
    if (avatarLoadFakeProgressRef.current) {
      clearInterval(avatarLoadFakeProgressRef.current);
      avatarLoadFakeProgressRef.current = null;
    }
    setAvatarLoadProgress(1);
    setTimeout(() => setIsAvatarLoading(false), 120);
  }, []);

  // routes selected in UI (includes RANDOM/LOOP + explicit morph keys)
  // Still uses FeatureKey for backwards compatibility with RendererCanvas
  const [featureToMorph, setFeatureToMorph] = useState<Partial<Record<FeatureKey, string[]>>>({});
  
  // Parameter settings: sensitivity and invert per parameter (React state for UI)
  // Initialize with empty object to avoid hydration mismatch (load from localStorage in useEffect)
  const [parameterSettings, setParameterSettings] = useState<Partial<Record<ParameterId, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>>>({});

  // Parameter settings ref for realtime audio loop (always has latest values)
  const paramSettingsRef = useRef<Partial<Record<ParameterId, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>>>({});
  
  // Initialize ref with default settings
  useEffect(() => {
    const settings: Partial<Record<ParameterId, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>> = {};
    for (const paramId of PARAMETER_IDS) {
      const saved = getParameterSettings(paramId);
      settings[paramId] = {
        sensitivity: FIXED_SENSITIVITY,
        invert: saved.invert,
        HIG: saved.HIG ?? false, // Ensure HIG exists (backwards compatibility)
        art: saved.art ?? false, // Ensure art exists (backwards compatibility)
      };
    }
    paramSettingsRef.current = settings;
  }, []);

  // Update ref whenever state changes (so realtime loop has latest settings)
  useEffect(() => {
    paramSettingsRef.current = parameterSettings;
  }, [parameterSettings]);

  // Track last parameter update time for dt calculation
  const lastParameterUpdateTimeRef = useRef<number>(0);
  
  // Track last lighting update time for dt calculation
  const lastLightingUpdateRef = useRef<number>(0);
  
  // Refs for renderer (used for callbacks)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Canvas-only: stream main window pixels – one source of truth
  const canvasOnlyWindowRef = useRef<Window | null>(null);
  const canvasStreamCapturePendingRef = useRef(false);
  const framesSentCountRef = useRef(0);
  // HIG uses INTENSITY from computeAutoLighting (the same value as the VU meter)
  const getCurrentIntensityForHIG = useCallback(() => clamp01(vuIntensityLive.current), [vuIntensityLive]);

  // Ref to store the freshly computed intensity for HIG (updated in audio loop before mapParametersToFeatures)
  const currentIntensityRef = useRef<number>(0);

  // Load parameter settings from localStorage on mount
  useEffect(() => {
    const loaded: Partial<Record<ParameterId, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>> = {};
    for (const paramId of PARAMETER_IDS) {
      const saved = getParameterSettings(paramId);
      loaded[paramId] = {
        sensitivity: FIXED_SENSITIVITY,
        invert: saved.invert,
        HIG: saved.HIG ?? false, // Ensure HIG exists (backwards compatibility)
        art: saved.art ?? false, // Ensure art exists (backwards compatibility)
      };
    }
    setParameterSettings(loaded);
    paramSettingsRef.current = loaded; // Also update ref immediately (before mapParametersToFeatures is called)
  }, []);

  // Save parameter settings to localStorage when they change
  useEffect(() => {
    if (Object.keys(parameterSettings).length === 0) return; // not loaded yet
    saveParameterSettings({ ...getSavedParameterSettings(), ...parameterSettings });
  }, [parameterSettings]);

  // Legacy invert state (kept for backwards compatibility, but we'll use parameterSettings.invert)
  const [invert, setInvert] = useState<Partial<Record<FeatureKey, boolean>>>({});
  const invertRef = useRef<Partial<Record<FeatureKey, boolean>>>({});
  useEffect(() => {
    invertRef.current = invert;
  }, [invert]);

  // feature gain (unused UI atm, but kept for compatibility)
  const featureGain = useMemo(() => ({} as Partial<Record<FeatureKey, number>>), []);
  const featureGainRef = useRef<Partial<Record<FeatureKey, number>>>({});
  featureGainRef.current = featureGain;

  // Avatar id for profile lookup (must be before user morph code that uses profile)
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(getDefaultAvatar().id);
  const [activeAvatarId, setActiveAvatarId] = useState<string>(getDefaultAvatar().id);
  useEffect(() => {
    initCanvasStateSync();
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const id = setInterval(() => {
      const n = framesSentCountRef.current;
      if (n > 0) console.log("[main] framesSent/s =", n);
      framesSentCountRef.current = 0;
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const profile = getProfile(activeAvatarId);
  const userMorphKeys = useMemo(() => new Set(profile?.uiMorphs?.map((u) => u.key) ?? []), [profile]);

  // User morph sliders (styrt av profil: uiMorphs; persisted per key i localStorage)
  const [userMorphValues, setUserMorphValues] = useState<Record<string, number>>({});

  // Init user morph values from profile + localStorage when profile is available
  useEffect(() => {
    const uiMorphs = profile?.uiMorphs;
    if (!uiMorphs?.length) return;
    setUserMorphValues((prev) => {
      let next = { ...prev };
      for (const u of uiMorphs) {
        if (next[u.key] !== undefined) continue;
        if (u.hidden) {
          next[u.key] = u.default ?? 0; // no slider, so an old saved value could never be undone
          continue;
        }
        try {
          const stored = localStorage.getItem("spec:userMorph:" + u.key);
          const val = stored !== null ? parseFloat(stored) : (u.default ?? 0);
          next[u.key] = !isNaN(val) && val >= 0 && val <= 1 ? val : (u.default ?? 0);
        } catch {
          next[u.key] = u.default ?? 0;
        }
      }
      return next;
    });
  }, [profile?.uiMorphs]);

  // Persist user morph values to localStorage when they change
  useEffect(() => {
    const uiMorphs = profile?.uiMorphs;
    if (!uiMorphs?.length) return;
    try {
      for (const u of uiMorphs) {
        if (u.hidden) continue;
        const v = userMorphValues[u.key];
        if (typeof v === "number") localStorage.setItem("spec:userMorph:" + u.key, String(v));
      }
    } catch {
      // Ignore localStorage errors
    }
  }, [profile?.uiMorphs, userMorphValues]);

  // morph keys discovered from model
  const [availableMorphKeys, setAvailableMorphKeys] = useState<string[]>([]);
  const availableMorphKeysRef = useRef<string[]>([]);
  useEffect(() => {
    availableMorphKeysRef.current = availableMorphKeys;
  }, [availableMorphKeys]);

  // Kun morphs fra morphConfig under "øvrige morphs" (ekskluderer Kun bruker)
  const AUDIO_MORPH_OPTIONS = useMemo(() => {
    const cfg = profile?.morphConfig;
    if (!cfg) return [];
    return Object.keys(cfg)
      .filter((k) => !userMorphKeys.has(k))
      .sort();
  }, [profile?.morphConfig, userMorphKeys]);

  const AUDIO_MORPH_OPTIONS_REF = useRef<string[]>([]);
  useEffect(() => {
    AUDIO_MORPH_OPTIONS_REF.current = AUDIO_MORPH_OPTIONS;
  }, [AUDIO_MORPH_OPTIONS]);

  // random/loop active picks (what actually routes when RANDOM/LOOP selected)
  const [randomRoutes, setRandomRoutes] = useState<Partial<Record<FeatureKey, string[]>>>({});
  const [loopRoutes, setLoopRoutes] = useState<Partial<Record<FeatureKey, string[]>>>({});

  // ✅ refs mirroring state — critical for “works even if toggled after start”
  const featureToMorphRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const randomRoutesRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const loopRoutesRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const loopIndexRef = useRef<Partial<Record<FeatureKey, number>>>({});
  
  // Feature triggers (for ART mode) - pulse flag that lives for one frame
  // Triggers live in ref only (updated every frame in onFeatures) to avoid re-renders; passed to RendererCanvas via ref
  const featureTriggersRef = useRef<Partial<Record<FeatureKey, boolean>>>({});

  useEffect(() => {
    featureToMorphRef.current = featureToMorph ?? {};
  }, [featureToMorph]);
  useEffect(() => {
    randomRoutesRef.current = randomRoutes ?? {};
  }, [randomRoutes]);
  useEffect(() => {
    loopRoutesRef.current = loopRoutes ?? {};
  }, [loopRoutes]);

  // effective routing for RendererCanvas (state-driven, for UI display)
  const effectiveFeatureToMorph = useMemo(() => {
    const out: Partial<Record<FeatureKey, string[]>> = {};
    for (const fk of FEATURE_KEYS) {
      const sel = featureToMorph[fk] ?? [];

      if (sel.includes(RANDOM_KEY)) {
        out[fk] = randomRoutes[fk] ?? [];
        continue;
      }
      if (sel.includes(LOOP_KEY)) {
        out[fk] = loopRoutes[fk] ?? [];
        continue;
      }
      out[fk] = sel.filter((x) => x !== RANDOM_KEY && x !== LOOP_KEY);
    }
    return out;
  }, [featureToMorph, randomRoutes, loopRoutes]);

  // Flat list of all selected morph keys from UI (for deselect detection in RendererCanvas)
  // Built from actual UI checkbox state (featureToMorph), NOT from effective routing
  // This ensures deselected morphs are immediately removed, even if they exist in loop/random routing
  const selectedMorphKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const fk of FEATURE_KEYS) {
      const targets = featureToMorph[fk] ?? [];
      // Filter out RANDOM_KEY and LOOP_KEY - only include actual morph keys
      for (const mk of targets) {
        if (mk !== RANDOM_KEY && mk !== LOOP_KEY) {
          keys.add(mk);
        }
      }
    }
    return Array.from(keys);
  }, [featureToMorph]);

  // animations
  const [clipNames, setClipNames] = useState<string[]>([]);
  // Load selectedAnimation from localStorage after mount (prevents hydration mismatch)
  const [selectedAnimation, setSelectedAnimation] = useState<string>(REST_KEY);
  
  // Load persisted animation selection after mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("spec:selectedAnimation");
      if (stored !== null && stored !== "") {
        setSelectedAnimation(stored);
      }
    }
  }, []);
  
  // Persist animation selection to localStorage when it changes
  useEffect(() => {
    if (typeof window !== "undefined" && selectedAnimation) {
      localStorage.setItem("spec:selectedAnimation", selectedAnimation);
    }
  }, [selectedAnimation]);
  const [animationSpeed, setAnimationSpeed] = useState<number>(1.0);

  // Wiggle strength (0-100%, persisted in localStorage)
  // Initialize with default value to avoid hydration mismatch
  // Will be updated from localStorage in useEffect after mount
  const [wigglePct, setWigglePct] = useState<number>(50); // Default: 50% (median)

  // Load from localStorage after mount (prevents hydration mismatch)
  useEffect(() => {
    const stored = localStorage.getItem("wigglePct");
    if (stored !== null) {
      const parsed = parseFloat(stored);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
        setWigglePct(parsed);
      }
    }
  }, []);

  // Persist to localStorage when value changes
  useEffect(() => {
    localStorage.setItem("wigglePct", String(wigglePct));
  }, [wigglePct]);
  const [restFreezeToken, setRestFreezeToken] = useState(0);

  // Per-light configuration state
  // Always start with defaults to avoid SSR/client hydration mismatch
  // Load from localStorage in useEffect after mount
  const defaultLightConfigs: LightConfigs = {
    KeyLight: { baseIntensity: 50, modSource: "Manual" },
    Fill: { baseIntensity: 50, modSource: "Manual" },
    Rim: { baseIntensity: 50, modSource: "Manual" },
    Top: { baseIntensity: 50, modSource: "Manual" },
    Ambient: { baseIntensity: 50, modSource: "Manual" },
  };
  
  const [lightConfigs, setLightConfigsState] = useState<LightConfigs>(defaultLightConfigs);
  
  // Load from localStorage after mount (prevents hydration mismatch)
  useEffect(() => {
    const stored = getLightConfigs();
    if (Object.keys(stored).length > 0) {
      // Merge: stored values override defaults (deep merge per light)
      const merged: LightConfigs = { ...defaultLightConfigs };
      for (const [lightId, storedConfig] of Object.entries(stored)) {
        if (storedConfig && typeof storedConfig === "object" && defaultLightConfigs[lightId]) {
          merged[lightId] = {
            ...defaultLightConfigs[lightId],
            ...storedConfig,
          };
        }
      }
      setLightConfigsState(merged);
    }
  }, []); // Run once on mount
  
  // Update localStorage when configs change
  useEffect(() => {
    setLightConfigs({ ...getLightConfigs(), ...lightConfigs });
  }, [lightConfigs]);
  
  // Update a specific light's config
  const updateLightConfig = useCallback((lightId: string, updates: Partial<LightConfigs[string]>) => {
    setLightConfigsState((prev) => ({
      ...prev,
      [lightId]: { ...prev[lightId], ...updates },
    }));
  }, []);

  const LIGHT_IDS = ["KeyLight", "Fill", "Rim", "Top", "Ambient"] as const;
  const prevWireframeRef = useRef<boolean | null>(null);
  const prevLightingRef = useRef<Partial<Record<(typeof LIGHT_IDS)[number], number>> | null>(null);

  const WIREFRAME_PREV_LIGHTING_KEY = "spec:wireframePrevLighting";
  const WIREFRAME_FADE_DURATION_MS = 500;

  // Ref for current light values (avoids stale closure when retargeting mid-fade)
  const lightConfigsRef = useRef<LightConfigs>(lightConfigs);
  lightConfigsRef.current = lightConfigs;

  // Fade state: interpolate from->to over duration. Retarget on new toggle (no jump).
  type WireframeFade = { from: Record<string, number>; to: Record<string, number>; startTime: number; duration: number };
  const wireframeFadeRef = useRef<WireframeFade | null>(null);
  const wireframeFadeRafRef = useRef(0);

  // RAF: drive wireframe light fade (delta-time, framerate-independent). Runs only during a fade.
  const runWireframeFade = useCallback(() => {
    cancelAnimationFrame(wireframeFadeRafRef.current);
    const tick = () => {
      const fade = wireframeFadeRef.current;
      if (!fade) return;
      const t = Math.max(0, Math.min(1, (performance.now() - fade.startTime) / fade.duration));

      setLightConfigsState((prev) => {
        const next = { ...prev };
        for (const id of Object.keys(fade.from)) {
          if (!prev[id]) continue;
          const v = fade.from[id] + ((fade.to[id] ?? fade.from[id]) - fade.from[id]) * t;
          next[id] = { ...prev[id], baseIntensity: Math.max(0, Math.min(100, v)) };
        }
        return next;
      });

      if (t >= 1) {
        wireframeFadeRef.current = null;
        return;
      }
      wireframeFadeRafRef.current = requestAnimationFrame(tick);
    };
    wireframeFadeRafRef.current = requestAnimationFrame(tick);
  }, []);
  useEffect(() => () => cancelAnimationFrame(wireframeFadeRafRef.current), []);

  // Wireframe toggle: start 1s fade (replace instant set)
  useEffect(() => {
    const wasOn = prevWireframeRef.current;
    const isOn = wireframeEnabled;

    // Initial mount: only sync ref, don't snapshot/restore (avoids overwriting persisted snapshot on reload)
    if (wasOn === null) {
      prevWireframeRef.current = isOn || wireframeRestoredRef.current;
      return;
    }

    prevWireframeRef.current = isOn;

    const now = performance.now();
    const current = lightConfigsRef.current;
    const from: Record<string, number> = {};
    for (const id of LIGHT_IDS) {
      from[id] = Math.max(0, Math.min(100, current[id]?.baseIntensity ?? 50));
    }

    if (isOn && wasOn === false) {
      const snapshot: Partial<Record<(typeof LIGHT_IDS)[number], number>> = {};
      let allZero = true;
      for (const id of LIGHT_IDS) {
        snapshot[id] = from[id];
        if (from[id] !== 0) allZero = false;
      }
      if (!allZero) {
        prevLightingRef.current = snapshot;
        try {
          localStorage.setItem(WIREFRAME_PREV_LIGHTING_KEY, JSON.stringify(snapshot));
        } catch {}
      }
      const to: Record<string, number> = {};
      for (const id of LIGHT_IDS) to[id] = 0;
      wireframeFadeRef.current = { from, to, startTime: now, duration: WIREFRAME_FADE_DURATION_MS };
      runWireframeFade();
    } else if (!isOn && wasOn === true) {
      let snap = prevLightingRef.current;
      if (!snap) {
        try {
          const stored = localStorage.getItem(WIREFRAME_PREV_LIGHTING_KEY);
          if (stored) {
            const parsed = JSON.parse(stored) as Partial<Record<(typeof LIGHT_IDS)[number], number>>;
            if (parsed && typeof parsed === "object") snap = parsed;
            localStorage.removeItem(WIREFRAME_PREV_LIGHTING_KEY);
          }
        } catch {}
      }
      if (snap) {
        const to: Record<string, number> = {};
        for (const id of LIGHT_IDS) {
          to[id] = Math.max(0, Math.min(100, snap![id] ?? 50));
        }
        wireframeFadeRef.current = { from, to, startTime: now, duration: WIREFRAME_FADE_DURATION_MS };
        runWireframeFade();
      }
    }
  }, [wireframeEnabled, runWireframeFade]);

  // The sound input runs from the start. World Data has its own clock and needs no sound.
  const [inputSource, setInputSource] = useState<InputSource>("audio");
  const isWorldData = inputSource === "world";
  const [audioRunning, setAudioRunning] = useState(false);
  const isPlaying = audioRunning || isWorldData;
  const isPlayingRef = useRef(false);
  const isWorldDataRef = useRef(false);
  const onFeaturesRef = useRef<(f: AudioFeatures, analysisGain?: number, auto?: AudioFeatures, raw?: LightingRawFeatures, ai?: { energy: number; darkness: number; density: number }) => void>(() => {});
  useEffect(() => {
    isWorldDataRef.current = isWorldData;
  }, [isWorldData]);

  // World Data: values sent to parameters, keyed by source id – passed to DebugPanel so it matches parameter panel
  const getWorldParameterValues = useCallback(() => {
    const out: Record<string, number> = {};
    for (const { source, featureKey } of WORLD_ROUTES) {
      out[source] = clamp01(avatarFeaturesLive.current[featureKey] ?? 0);
    }
    return out;
  }, [avatarFeaturesLive]);

  const prevAvatarFeaturesRef = useRef<AudioFeatures | null>(null);
  const prevComputedParametersRef = useRef<Record<string, number> | null>(null);
  // World Data drives morphs, triggers and levels (same path as audio)
  useEffect(() => {
    if (!isWorldData) return;
    const WORLD_UPDATE_MS = 60;
    const id = setInterval(() => {
      const influences = computeInfluences(DataDrivers.getAllSnapshots()).influences;
      const out: AudioFeatures = { ...ZERO_FEATURES };
      for (const { id: paramId, source, featureKey } of WORLD_ROUTES) {
        const v = clamp01(influences[source] ?? 0);
        out[featureKey] = paramSettingsRef.current[paramId]?.invert ? 1 - v : v;
      }
      if (featuresDiffAboveEpsilon(prevAvatarFeaturesRef.current, out)) {
        prevAvatarFeaturesRef.current = out;
        avatarFeaturesLive.set(out);
      }
      onFeaturesRef.current(out, 1.0);
    }, WORLD_UPDATE_MS);
    return () => clearInterval(id);
  }, [isWorldData, avatarFeaturesLive]);

  /**
   * Map parameters to features using unified computation from audioTuning.ts
   * Then map back to FeatureKey for backwards compatibility with RendererCanvas
   * 
   * IMPORTANT: Reads from paramSettingsRef (not state) to avoid stale closures
   */
  const mapParametersToFeatures = useCallback((f: AudioFeatures): AudioFeatures => {
    const now = performance.now();
    const prevTime = lastParameterUpdateTimeRef.current || now;
    const dt = Math.max(0.001, (now - prevTime) / 1000); // Delta time in seconds
    lastParameterUpdateTimeRef.current = now;
    
    // Get settings from ref (always has latest values, no stale closure)
    const settingsMap = paramSettingsRef.current;
    
    // Convert to ParameterSettingsMap format (ensure all parameters have settings)
    const uiParamSettings: ParameterSettingsMap = {};
    for (const paramId of PARAMETER_IDS) {
      const saved = settingsMap[paramId];
      uiParamSettings[paramId] = saved 
        ? { sensitivity: saved.sensitivity, invert: saved.invert, HIG: saved.HIG ?? false, art: saved.art ?? false }
        : { sensitivity: 0.5, invert: false, HIG: false, art: false };
    }
    
    // Compute all parameters using unified function (single source of truth)
    // Pass current lighting Intensity for HIG (High Intensity Gate)
    // CRITICAL: Use ref value (freshly computed in audio loop) instead of state (which may be stale)
    const currentIntensity = currentIntensityRef.current > 0 ? currentIntensityRef.current : getCurrentIntensityForHIG();
    const computedParams = computeUiParameters(f, uiParamSettings, now, dt, currentIntensity, isWorldDataRef.current);
    
    // Map parameters back to FeatureKey for backwards compatibility
    // This mapping allows the UI to use new parameters while RendererCanvas uses old FeatureKeys
    const out: AudioFeatures = { ...f };
    
    // Map each parameter to its corresponding legacy FeatureKey
    out.rms = computedParams.Energy;
    out.low = computedParams.LOW;
    out.mid = computedParams.MID;
    out.high = computedParams.HIGH;
    out.onsetLow = computedParams.Beat;
    out.onsetHigh = computedParams.Kick;
    // For density, noise, motion, brightness - map to existing features
    out.spread = computedParams.Density; // Temporary: use spread for density
    out.zcr = computedParams.Noise;
    out.flux = computedParams.Motion;
    out.centroid = computedParams.Brightness;
    
    return out;
  }, [getCurrentIntensityForHIG]); // Reads from refs, no stale closures

  const applyInvertAndGain = useCallback((f: AudioFeatures): AudioFeatures => {
    // First map parameters to features with sensitivity/invert
    const mapped = mapParametersToFeatures(f);
    
    // Then apply legacy invert/gain for backwards compatibility
    const out: AudioFeatures = { ...mapped };
    for (const k of FEATURE_KEYS) {
      const raw = clamp01((out[k] as number) ?? 0);
      const gained = clamp01(raw * GLOBAL_GAIN);
      out[k] = clamp01(invertRef.current[k] ? 1 - gained : gained);
    }
    return out;
  }, [mapParametersToFeatures]);

  // When everything stops, ease the avatar back to rest instead of freezing it mid-expression
  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (isPlaying) return;
    const from = avatarFeaturesLive.current;
    const startedAt = performance.now();
    let raf = 0;
    const step = () => {
      const x = clamp01((performance.now() - startedAt) / 1000);
      const next = x < 1 ? lerpFeatures(from, ZERO_FEATURES, 1 - Math.pow(1 - x, 3)) : ZERO_FEATURES;
      prevAvatarFeaturesRef.current = next;
      avatarFeaturesLive.set(next);
      if (x < 1) raf = requestAnimationFrame(step);
    };
    if (from !== ZERO_FEATURES) raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, avatarFeaturesLive]);

  // throttles
  const UI_FPS = 12;
  const lastUiTsRef = useRef(0);

  const pickRandomFromPool = (pool: string[], prevPick?: string) => {
    if (!pool.length) return null;
    let pick = pool[(Math.random() * pool.length) | 0];
    for (let i = 0; i < 6 && pick === prevPick && pool.length > 1; i++) {
      pick = pool[(Math.random() * pool.length) | 0];
    }
    return pick ?? null;
  };

  // ✅ Trigger state per feature
  const prevValueRef = useRef<Partial<Record<FeatureKey, number>>>({});
  const prevDeltaRef = useRef<Partial<Record<FeatureKey, number>>>({});
  const runningMinRef = useRef<Partial<Record<FeatureKey, number>>>({}); // laveste verdi siden sist trigger
  const lastTrigAtRef = useRef<Partial<Record<FeatureKey, number>>>({});

  // ✅ cooldown per feature
  const MIN_GAP_MS: Partial<Record<FeatureKey, number>> = useMemo(
    () => ({
      onsetLow: 220,
      onsetHigh: 90,
      low: 150,
      mid: 150,
      high: 90,
      flux: 120,
      zcr: 120,
      envelope: 140,
      rms: 160,
      centroid: 160,
      spread: 160,
    }),
    []
  );

  const isPulseKey = (k: FeatureKey) => k === "onsetLow" || k === "onsetHigh";

  // Peak-only trigger – KUN når signalet har >0.2 bevegelse fra bunn til topp (siden sist trigger)
  const MIN_PEAK_PROMINENCE = 0.1;
  const isTurningPointTrigger = useCallback(
    (key: FeatureKey, v: number) => {
      const prev = prevValueRef.current[key] ?? v;
      const delta = v - prev;
      const prevDelta = prevDeltaRef.current[key] ?? 0;
      const runningMin = runningMinRef.current[key] ?? 1;

      // Hold løpende minimum (laveste verdi siden sist trigger)
      runningMinRef.current[key] = Math.min(runningMin, v);

      // Topp: stigning stoppet, prominence > 0.1 (uavhengig av absolutt nivå)
      const prominence = prev - runningMin;
      const isPeak = prevDelta > 0 && delta <= 0 && prominence > MIN_PEAK_PROMINENCE;

      if (isPeak) {
        runningMinRef.current[key] = prev; // Reset for neste syklus
      }

      prevValueRef.current[key] = v;
      prevDeltaRef.current[key] = delta;

      return isPeak;
    },
    []
  );

  // rising-edge trigger for pulse (0/1) values
  const isRisingEdgePulse = (key: FeatureKey, v: number) => {
    const prev = prevValueRef.current[key] ?? 0;
    prevValueRef.current[key] = v;
    return v > 0.5 && prev <= 0.5;
  };

  /**
   * ✅ IMPORTANT: onFeatures must be stable while audio is running.
   * We read live routing state from refs, so toggles after start work.
   */
  const onFeatures = useCallback((f: AudioFeatures, analysisGain: number = 1.0, auto?: AudioFeatures, raw?: LightingRawFeatures, ai?: { energy: number; darkness: number; density: number }) => {
    // Hot features (from analyserHot, after analysisGain) - used for parameters/avatar
    // Raw features (from analyserRaw, before any normalization) - used for lighting
    // This callback handles parameters/avatar (unchanged behavior)
    const now = performance.now();
    
    if (!isPlayingRef.current) return;

    // World Data + raw = lighting-only call from AudioController (audio->light must work); skip params/avatar/triggers
    const isLightingOnlyCall = isWorldDataRef.current && !!raw;

    // ✅ Read latest routing selections live
    const liveFeatureToMorph = featureToMorphRef.current ?? {};
    const liveRandomRoutes = randomRoutesRef.current ?? {};
    const liveLoopRoutes = loopRoutesRef.current ?? {};
    const poolAll = AUDIO_MORPH_OPTIONS_REF.current ?? [];

    // Clear all trigger flags at start of frame (pulse flags live for one frame only)
    for (const fk of FEATURE_KEYS) {
      featureTriggersRef.current[fk] = false;
    }
    const currentTriggers: Partial<Record<FeatureKey, boolean>> = {};

    // ✅ Trigger random/loop on beats/turning-points (skip when lighting-only – world tick drives triggers)
    if (!isLightingOnlyCall) {
    // Use MAPPED values (after parameter processing) instead of RAW
    const mappedFeatures = mapParametersToFeatures(f);
    
    // First, detect triggers for ALL FeatureKeys that have routing (for ART mode)
    // This ensures ART gets trigger signals even when LOOP/RANDOM is not active
    for (const fk of FEATURE_KEYS) {
      const sel = liveFeatureToMorph[fk] ?? [];
      if (sel.length === 0) continue; // No routing for this FeatureKey

      const v = clamp01((mappedFeatures[fk] as number) ?? 0);

      // decide trigger type: World Data bruker alltid prominence-basert (identisk struktur som andre params)
      const useProminenceForAll = isWorldDataRef.current;
      const trig = useProminenceForAll || !isPulseKey(fk)
        ? isTurningPointTrigger(fk, v)
        : isRisingEdgePulse(fk, v);
      if (!trig) continue;

      // cooldown
      const gap = MIN_GAP_MS[fk] ?? 140;
      const lastAt = lastTrigAtRef.current[fk] ?? 0;
      if (now - lastAt < gap) continue;
      lastTrigAtRef.current[fk] = now;

      // Set trigger flag for ART mode (pulse flag that lives for one frame)
      featureTriggersRef.current[fk] = true;
      currentTriggers[fk] = true;

      if (DEBUG_TRIG) console.log(`[TRIG] ${String(fk)} v=${v.toFixed(3)} sel=${sel.join(",")}`);
    }
    
    // Ref already updated per-key above (all cleared false, then true for triggered); no setState to avoid re-renders every frame

    // Then, handle LOOP/RANDOM routing (uses same trigger signals)
    for (const fk of FEATURE_KEYS) {
      const sel = liveFeatureToMorph[fk] ?? [];
      const wantsRandom = sel.includes(RANDOM_KEY);
      const wantsLoop = sel.includes(LOOP_KEY);
      if (!wantsRandom && !wantsLoop) continue;

      // RANDOM: pick from full pool (excluding user morphs already excluded)
      if (wantsRandom && poolAll.length > 0 && featureTriggersRef.current[fk] === true) {
        const prevPick = liveRandomRoutes[fk]?.[0];
        const pick = pickRandomFromPool(poolAll, prevPick);
        if (pick) {
          // update both state + ref (instant)
          randomRoutesRef.current = { ...liveRandomRoutes, [fk]: [pick] };
          setRandomRoutes((prev) => ({ ...prev, [fk]: [pick] }));
        }
      }

      // LOOP: loop ONLY through the explicit keys user has chosen (excluding LOOP/RANDOM tags)
      if (wantsLoop && featureTriggersRef.current[fk] === true) {
        const pool = sel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
        if (pool.length > 0) {
          const idx0 = loopIndexRef.current[fk] ?? -1;
          const idx = (idx0 + 1) % pool.length;
          loopIndexRef.current[fk] = idx;

          const pick = pool[idx];
        loopRoutesRef.current = { ...liveLoopRoutes, [fk]: [pick] };
        setLoopRoutes((prev) => ({ ...prev, [fk]: [pick] }));
        }
      }
    }
    }

    // UI + avatar driving (in World Data mode avatarFeatures is driven by world tick, not audio)
    if (now - lastUiTsRef.current >= 1000 / UI_FPS) {
      lastUiTsRef.current = now;
      if (!isWorldDataRef.current) {
        const avatarF = applyInvertAndGain(f);
        if (featuresDiffAboveEpsilon(prevAvatarFeaturesRef.current, avatarF)) {
          prevAvatarFeaturesRef.current = avatarF;
          avatarFeaturesLive.set(avatarF);
        }
      }
      
      // Compute INTENSITY and MOOD FIRST (needed for HIG gate)
      let intensity = 0;
      let mood = 0;
      if (raw) {
        try {
          const dtLighting = Math.max(0.001, Math.min(0.1, (now - (lastVuUpdateRef.current || now)) / 1000));
          lastVuUpdateRef.current = now;
          const lighting = computeAutoLighting(raw, now, dtLighting, ai);
          // Guard against NaN/Infinity
          intensity = Number.isFinite(lighting.INTENSITY) ? lighting.INTENSITY : 0;
          mood = Number.isFinite(lighting.MOOD) ? lighting.MOOD : 0;
          vuIntensityLive.set(intensity);
          vuMoodLive.set(mood);
        } catch (err) {
          console.error("[PlayPage] Error computing lighting:", err);
          vuIntensityLive.set(0);
          vuMoodLive.set(0);
        }
      }
      
      // Compute UI parameters for lighting modulation
      // CRITICAL: Use freshly computed intensity for HIG gate (not stale state)
      const dt = Math.max(0.001, Math.min(0.1, (now - (lastParameterUpdateTimeRef.current || now)) / 1000));
      lastParameterUpdateTimeRef.current = now;
      const settingsMap = paramSettingsRef.current;
      const uiParamSettings: ParameterSettingsMap = {};
      for (const paramId of PARAMETER_IDS) {
        const saved = settingsMap[paramId];
        uiParamSettings[paramId] = saved 
          ? { sensitivity: saved.sensitivity, invert: saved.invert, HIG: saved.HIG ?? false, art: saved.art ?? false }
          : { sensitivity: 0.5, invert: false, HIG: false, art: false };
      }
      // Use freshly computed intensity instead of getCurrentIntensityForHIG() (which reads stale state)
      // Always use the freshly computed intensity if available, otherwise fallback to state
      // CRITICAL: Use intensity value directly (even if 0) if it was computed, to ensure HIG gets correct value
      const currentIntensity = raw ? intensity : getCurrentIntensityForHIG();
      
      // CRITICAL: Store intensity in ref so mapParametersToFeatures can use it for waveform
      // This ensures waveform shows correct HIG-gated values
      currentIntensityRef.current = currentIntensity;
      
      // Debug: Log HIG intensity value (DEV only, throttled)
      if (process.env.NODE_ENV !== 'production') {
        const hasHIG = Object.values(uiParamSettings).some(s => s?.HIG);
        if (hasHIG && (window as any).__lastHigDebugLog === undefined || now - (window as any).__lastHigDebugLog > 1000) {
          console.log(`[HIG DEBUG] currentIntensity=${currentIntensity.toFixed(3)}, raw=${raw}, intensity=${intensity.toFixed(3)}`);
          (window as any).__lastHigDebugLog = now;
        }
      }
      
      const computedParams = computeUiParameters(f, uiParamSettings, now, dt, currentIntensity, isWorldDataRef.current);
      
      // CRITICAL: Add INTENSITY and MOOD to computedParameters so they're available for light routing
      // When World Data + no raw: world tick – do NOT overwrite computedParams (lighting uses audio from lighting-only calls)
      const computedParamsWithLighting = {
        ...computedParams,
        INTENSITY: intensity,
        MOOD: mood,
      } as Record<ParameterId | "INTENSITY" | "MOOD", number>;
      
      if (!(isWorldDataRef.current && !raw)) {
        if (computedParamsDiffAboveEpsilon(prevComputedParametersRef.current, computedParamsWithLighting as Record<string, number>)) {
          prevComputedParametersRef.current = computedParamsWithLighting as Record<string, number>;
          computedParametersLive.set(computedParamsWithLighting);
        }
      }
    }
  }, [UI_FPS, applyInvertAndGain, isTurningPointTrigger, MIN_GAP_MS, mapParametersToFeatures, getCurrentIntensityForHIG, avatarFeaturesLive, computedParametersLive, vuIntensityLive, vuMoodLive]);

  useEffect(() => {
    onFeaturesRef.current = onFeatures;
  }, [onFeatures]);

  // -------- UI actions (CRITICAL: update refs immediately) --------

  const toggleTarget = useCallback((paramId: ParameterId, target: string) => {
    const k = PARAMETER_TO_FEATURE_KEY[paramId];
    setFeatureToMorph((prev) => {
      const cur = prev[k] ?? [];

      // RANDOM (exclusive)
      if (target === RANDOM_KEY) {
        const isOn = cur.includes(RANDOM_KEY);
        const nextSel = isOn ? [] : [RANDOM_KEY];

        // ✅ update ref immediately so it works mid-play
        featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: nextSel };

        if (!isOn) {
          const pool = AUDIO_MORPH_OPTIONS_REF.current ?? [];
          const pick = pickRandomFromPool(pool, randomRoutesRef.current?.[k]?.[0]);
          if (pick) {
            randomRoutesRef.current = { ...(randomRoutesRef.current ?? {}), [k]: [pick] };
            setRandomRoutes((r) => ({ ...r, [k]: [pick] }));
          }
        } else {
          const nr = { ...(randomRoutesRef.current ?? {}) };
          delete (nr as any)[k];
          randomRoutesRef.current = nr;
          setRandomRoutes(nr);
        }

        // clear loop state
        const nl = { ...(loopRoutesRef.current ?? {}) };
        delete (nl as any)[k];
        loopRoutesRef.current = nl;
        setLoopRoutes(nl);
        loopIndexRef.current[k] = 0;

        return { ...prev, [k]: nextSel };
      }

      // LOOP (exclusive vs RANDOM, but keeps chosen morphs)
      if (target === LOOP_KEY) {
        const isOn = cur.includes(LOOP_KEY);
        const withoutRandom = cur.filter((x) => x !== RANDOM_KEY);
        const nextSel = isOn ? withoutRandom.filter((x) => x !== LOOP_KEY) : [...withoutRandom, LOOP_KEY];

        featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: nextSel };

        if (!isOn) {
          const pool = nextSel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
          loopIndexRef.current[k] = -1;
          if (pool.length > 0) {
            loopRoutesRef.current = { ...(loopRoutesRef.current ?? {}), [k]: [pool[0]] };
            setLoopRoutes((r) => ({ ...r, [k]: [pool[0]] }));
          } else {
            const nl = { ...(loopRoutesRef.current ?? {}) };
            delete (nl as any)[k];
            loopRoutesRef.current = nl;
            setLoopRoutes(nl);
          }

          const nr = { ...(randomRoutesRef.current ?? {}) };
          delete (nr as any)[k];
          randomRoutesRef.current = nr;
          setRandomRoutes(nr);
        } else {
          const nl = { ...(loopRoutesRef.current ?? {}) };
          delete (nl as any)[k];
          loopRoutesRef.current = nl;
          setLoopRoutes(nl);
          loopIndexRef.current[k] = 0;
        }

        return { ...prev, [k]: nextSel };
      }

      // NORMAL MORPH KEY (multi select)
      const curNoRandom = cur.filter((x) => x !== RANDOM_KEY);
      const isCurrentlySelected = curNoRandom.includes(target);
      const next = isCurrentlySelected ? curNoRandom.filter((x) => x !== target) : [...curNoRandom, target];
      
      featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: next };

      // keep loopRoutes aligned if loop is on
      if (next.includes(LOOP_KEY)) {
        const pool = next.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
        const current = loopRoutesRef.current?.[k]?.[0];
        if (!current || !pool.includes(current)) {
          loopIndexRef.current[k] = -1;
          if (pool.length > 0) {
            loopRoutesRef.current = { ...(loopRoutesRef.current ?? {}), [k]: [pool[0]] };
            setLoopRoutes((r) => ({ ...r, [k]: [pool[0]] }));
          } else {
            const nl = { ...(loopRoutesRef.current ?? {}) };
            delete (nl as any)[k];
            loopRoutesRef.current = nl;
            setLoopRoutes(nl);
          }
        }
      }

      return { ...prev, [k]: next };
    });
  }, []);

  const clearTargets = useCallback((paramId: ParameterId) => {
    const k = PARAMETER_TO_FEATURE_KEY[paramId];
    setFeatureToMorph((prev) => ({ ...prev, [k]: [] }));
    featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: [] };

    const nr = { ...(randomRoutesRef.current ?? {}) };
    delete (nr as any)[k];
    randomRoutesRef.current = nr;
    setRandomRoutes(nr);

    const nl = { ...(loopRoutesRef.current ?? {}) };
    delete (nl as any)[k];
    loopRoutesRef.current = nl;
    setLoopRoutes(nl);

    loopIndexRef.current[k] = 0;
  }, []);

  const toggleMode = useCallback((paramId: ParameterId, mode: SignalToggle) => {
    setParameterSettings((prev) => {
      const cur: SignalSettings = prev[paramId] ?? { sensitivity: FIXED_SENSITIVITY, invert: false, HIG: false, art: false };
      return { ...prev, [paramId]: { ...cur, [mode]: !cur[mode] } };
    });
  }, []);

  const handleAnimations = useCallback((names: string[]) => {
    setClipNames(names);
    setSelectedAnimation((cur) => {
      if (cur === REST_KEY) return cur;
      if (names.includes(cur)) return cur;
      return names.length ? names[0] : REST_KEY;
    });
  }, []);

  const DEBUG_MODEL_DISCOVERY = false;

  // Avatar options (dynamically loaded from /api/models - no hardcoded fallback)
  const [avatarOptions, setAvatarOptions] = useState<AvatarEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadAvatarRegistry()
      .then((list) => {
        if (cancelled) return;
        if (DEBUG_MODEL_DISCOVERY) console.log("[models] loaded avatarOptions:", list);
        setAvatarOptions(list);
      })
      .catch((err) => {
        if (cancelled) return;
        if (DEBUG_MODEL_DISCOVERY) console.warn("[models] loadAvatarRegistry failed:", err);
        setAvatarOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (DEBUG_MODEL_DISCOVERY) console.log("[avatars] options", avatarOptions);
  }, [avatarOptions]);

  const avatarById = useMemo(() => {
    const map = new Map<string, AvatarEntry>();
    for (const a of avatarOptions) map.set(a.id, a);
    return map;
  }, [avatarOptions]);

  // Avatar selection (selected/active; profile + userMorphKeys declared earlier for user morph code)
  const activeAvatar = useMemo(() => {
    return avatarById.get(activeAvatarId) || getDefaultAvatar();
  }, [avatarById, activeAvatarId]);

  // Store previous avatar ID for error recovery
  const previousAvatarIdRef = useRef<string>(selectedAvatarId);
  useEffect(() => {
    previousAvatarIdRef.current = selectedAvatarId;
  }, [selectedAvatarId]);

  const handleAvatarLoadError = useCallback((avatarId: string, error: Error | unknown) => {
    console.warn("[PlayPage] Avatar load error, reverting to previous selection:", {
      failedAvatarId: avatarId,
      previousAvatarId: previousAvatarIdRef.current,
      error,
    });
    
    // Revert to previous avatar selection
    if (previousAvatarIdRef.current && avatarById.has(previousAvatarIdRef.current)) {
      setSelectedAvatarId(previousAvatarIdRef.current);
      setStoredAvatarId(previousAvatarIdRef.current);
      setActiveAvatarId(previousAvatarIdRef.current);
    } else {
      // Fallback: use first available avatar
      const firstAvatar = avatarOptions[0];
      if (firstAvatar) {
        setSelectedAvatarId(firstAvatar.id);
        setStoredAvatarId(firstAvatar.id);
        setActiveAvatarId(firstAvatar.id);
      }
    }
  }, [avatarById, avatarOptions]);

  // -----------------------------------------------------------------------------
  // Outfit toggles (per avatar, persisted)
  // -----------------------------------------------------------------------------

  const [outfitOptions, setOutfitOptions] = useState<OutfitOption[]>([]);
  const [outfitVisibility, setOutfitVisibility] = useState<Record<string, boolean>>({});
  const [outfitEmptyReason, setOutfitEmptyReason] = useState<string>("");
  const [outfitLoading, setOutfitLoading] = useState<boolean>(false);

  const outfitStorageKey = useCallback((avatarId: string) => `spec_outfit_visibility:${avatarId}`, []);

  // Clear UI when avatar changes (options will be re-discovered on load)
  useEffect(() => {
    setOutfitOptions([]);
    setOutfitVisibility({});
    setOutfitEmptyReason("");
    setOutfitLoading(true); // Mark as loading when avatar changes
  }, [activeAvatarId]);

  const handleOutfitOptions = useCallback(
    (avatarId: string, options: OutfitOption[], emptyReason?: string) => {
      // Always accept ALL outfit callbacks - no filtering whatsoever
      // This ensures outfits always load regardless of:
      // - Animation state (REST or ANIM)
      // - Timing issues with avatar state
      // - Avatar ID mismatches
      // Only reject if avatarId is completely missing
      if (!avatarId) return;

      // Always accept and update outfit options
      setOutfitOptions(options);
      setOutfitEmptyReason(options.length === 0 ? (emptyReason || "No toggleable outfit nodes were detected in this avatar.") : "");
      setOutfitLoading(false); // Mark as loaded
      
      // Dev-only log for debugging
      if (process.env.NODE_ENV !== "production" && localStorage.getItem("spec:debug") === "1") {
        console.log(`[Outfit] outfits discovered = ${options.length} for avatar ${avatarId}`, {
          activeAvatarId,
          selectedAvatarId,
          avatarByIdSize: avatarById.size,
          accepted: true
        });
      }

      let saved: unknown = null;
      try {
        const raw = localStorage.getItem(outfitStorageKey(avatarId));
        saved = raw ? JSON.parse(raw) : null;
      } catch {
        saved = null;
      }

      const savedMap = (saved && typeof saved === "object") ? (saved as Record<string, unknown>) : null;
      const next: Record<string, boolean> = {};
      for (const opt of options) {
        const v = savedMap ? savedMap[opt.id] : undefined;
        next[opt.id] = typeof v === "boolean" ? v : opt.defaultEnabled;
      }

      setOutfitVisibility(next);
    },
    [activeAvatarId, selectedAvatarId, avatarById, outfitStorageKey]
  );
  
  // Force outfit reload when model is loaded (safety net)
  // This ensures outfits are always loaded even if callback was missed
  useEffect(() => {
    // If we have an active avatar but no outfit options after a delay, 
    // it might mean the callback was missed - but we can't force reload from here
    // Instead, we rely on RendererCanvas always calling onOutfitOptions
    // This effect just ensures loading state doesn't get stuck
    if (activeAvatarId && outfitOptions.length === 0 && !outfitLoading) {
      // If we've been waiting too long without options, reset loading state
      // This prevents "Loading..." from showing forever
      const timeout = setTimeout(() => {
        if (outfitOptions.length === 0) {
          setOutfitLoading(false);
          setOutfitEmptyReason("Outfit discovery timed out. Please reload the page.");
        }
      }, 10000); // 10 second timeout
      return () => clearTimeout(timeout);
    }
  }, [activeAvatarId, outfitOptions.length, outfitLoading]);

  useEffect(() => {
    if (!activeAvatarId || outfitOptions.length === 0) return;
    try {
      localStorage.setItem(outfitStorageKey(activeAvatarId), JSON.stringify(outfitVisibility));
    } catch {}
  }, [activeAvatarId, outfitOptions.length, outfitStorageKey, outfitVisibility]);

  const toggleOutfit = useCallback((id: string) => {
    setOutfitVisibility((prev) => {
      const cur = !!prev[id];
      return { ...prev, [id]: !cur };
    });
  }, []);

  const selectAllOutfits = useCallback(() => {
    setOutfitVisibility(() => {
      const next: Record<string, boolean> = {};
      for (const o of outfitOptions) next[o.id] = true;
      return next;
    });
  }, [outfitOptions]);

  const clearOutfits = useCallback(() => {
    setOutfitVisibility(() => {
      const next: Record<string, boolean> = {};
      for (const o of outfitOptions) next[o.id] = false;
      return next;
    });
  }, [outfitOptions]);

  // Data Drivers Debug: start on mount, stop on unmount
  useEffect(() => {
    DataDrivers.start();
    return () => {
      DataDrivers.stop();
    };
  }, []);

  // Technical read-out in the corner: add ?debug to the address
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("debug")) document.documentElement.dataset.debug = "";
  }, []);

  const pickCam = useCallback((cam: CamId) => {
    setActiveCam(cam);
    setPresetClickToken((n) => n + 1);
  }, []);
  const setMorph = useCallback((key: string, value: number) => setUserMorphValues((prev) => ({ ...prev, [key]: value })), []);
  const visibleMorphs = useMemo(() => (profile?.uiMorphs ?? []).filter((m) => !m.hidden), [profile?.uiMorphs]);

  return (
    <main className="app">
      <div className="stage">
        <AvatarLoadingBar visible={isAvatarLoading} progress={avatarLoadProgress} />
        <RendererCanvas
          modelUrl={activeAvatar.modelUrl}
          selectedAvatarId={selectedAvatarId}
          onAvatarLoadError={handleAvatarLoadError}
          onAvatarLoadStart={onAvatarLoadStart}
          onAvatarLoadProgress={onAvatarLoadProgress}
          onAvatarLoadComplete={onAvatarLoadComplete}
          onAvatarSwapComplete={(newId: string) => {
            setActiveAvatarId(newId);
          }}
          onRendererReady={(renderer, canvas) => {
            rendererRef.current = renderer;
            canvasRef.current = canvas;
          }}
          canvasOnlyWindowRef={canvasOnlyWindowRef}
          onAfterRender={() => {
            const win = canvasOnlyWindowRef.current;
            if (!win || !canvasRef.current) return;
            if (typeof (win as Window).closed === "boolean" && (win as Window).closed) return;
            if (canvasStreamCapturePendingRef.current) return;
            canvasStreamCapturePendingRef.current = true;
            createImageBitmap(canvasRef.current)
              .then((bitmap) => {
                if (win.closed) {
                  bitmap.close();
                  return;
                }
                win.postMessage({ type: "canvas-frame", bitmap }, "*", [bitmap]);
                framesSentCountRef.current++;
              })
              .catch(() => {})
              .finally(() => {
                canvasStreamCapturePendingRef.current = false;
              });
          }}
          featuresRef={avatarFeaturesLive}
          targetHeight={1.6}
          positionOffset={[0, 0, 0]}
          enableAnimation={true}
          enableAutoRotate={false}
          featureToMorph={effectiveFeatureToMorph}
          selectedMorphKeys={selectedMorphKeys}
          featureGain={featureGain}
          morphIntensity={userMorphValues}
          disableDefaultRoutingWhenEmpty={true}
          selectedAnimation={selectedAnimation}
          animationSpeed={animationSpeed}
          restFreezeToken={restFreezeToken}
          onAnimations={handleAnimations}
          onMorphKeys={setAvailableMorphKeys}
          wigglePct={wigglePct}
          lightConfigs={lightConfigs}
          computedParametersRef={computedParametersLive}
          outfitVisibility={outfitVisibility}
          onOutfitOptions={handleOutfitOptions}
          parameterSettings={parameterSettings}
          featureTriggersRef={featureTriggersRef}
          wireframeEnabled={wireframeEnabled}
          rotationSpeed={rotationSpeed}
          activeCam={activeCam}
          presetClickToken={presetClickToken}
        />
        <CamButtons active={activeCam} onPick={pickCam} />
      </div>

      <div className="meters">
        <VuMeter label="Intensity" valueRef={vuIntensityLive} isIntensity={true} active={isPlaying} />
        <VuMeter label="Mood" valueRef={vuMoodLive} isIntensity={false} active={isPlaying} />
      </div>

      <SignalPanel
        world={isWorldData}
        routes={featureToMorph}
        settings={parameterSettings}
        morphKeys={AUDIO_MORPH_OPTIONS}
        live={avatarFeaturesLive}
        onToggleTarget={toggleTarget}
        onClearTargets={clearTargets}
        onToggleMode={toggleMode}
      />

      {/* Phone: one tab at a time under the avatar. Desktop: the same panels, all open (see globals.css). */}
      <div className="dock" data-tab={activeTab}>
        <AudioController
          onFeatures={onFeatures}
          onPlayState={setAudioRunning}
          source={inputSource}
          onSourceChange={setInputSource}
          getWorldParameterValues={getWorldParameterValues}
        />
        <div className="panel controlPanel">
          <CamButtons active={activeCam} onPick={pickCam} />
          <AvatarSection
            outfits={outfitOptions}
            outfitVisibility={outfitVisibility}
            outfitLoading={outfitLoading}
            onToggleOutfit={toggleOutfit}
            onAllOutfits={selectAllOutfits}
            onNoOutfits={clearOutfits}
            morphs={visibleMorphs}
            morphValues={userMorphValues}
            onMorph={setMorph}
            speed={animationSpeed}
            onSpeed={setAnimationSpeed}
            wiggle={wigglePct}
            onWiggle={setWigglePct}
            rotation={rotationSpeed}
            onRotation={setRotationSpeed}
          />
          <AnimationSection clips={clipNames} selected={selectedAnimation} onSelect={setSelectedAnimation} />
          <LightingSection
            lights={lightConfigs}
            computed={computedParametersLive}
            onUpdate={updateLightConfig}
            wireframe={wireframeEnabled}
            onWireframe={setWireframeEnabled}
          />
          <button
            type="button"
            className="canvasOnly"
            title="Open a window with only the picture, for Syphon or Resolume"
            onClick={() => {
              const win = openCanvasOnlyWindow();
              if (win) canvasOnlyWindowRef.current = win;
            }}
          >
            Canvas only
          </button>
        </div>
        <nav className="tabs" aria-label="Panels">
          {TABS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={activeTab === id} onClick={() => setActiveTab(id)}>
              {label}
            </button>
          ))}
        </nav>
      </div>
    </main>
  );
}
