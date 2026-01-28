"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from "react";
import * as THREE from "three";
import RendererCanvas from "../../components/RendererCanvas";
import AudioController, { AudioFeatures, type LightingRawFeatures } from "../../components/AudioController";
import OutfitDropdown from "../../components/OutfitDropdown";
import SingleSelectDropdown, { type SingleSelectOption } from "../../components/SingleSelectDropdown";
import { AVATAR_REGISTRY, getDefaultAvatar, loadAvatarRegistry, type AvatarEntry } from "../../lib/avatars/avatarRegistry";
import { getStoredAvatarId, setStoredAvatarId } from "../../lib/avatars/avatarStorage";
import type { OutfitOption } from "../../lib/avatars/outfitTypes";
import {
  ParameterId,
  getParameterSettings,
  saveParameterSetting,
  ParameterSettingsMap,
} from "../../lib/parameterStorage";
import { computeUiParameters } from "../../lib/audioTuning";
import { initCanvasStateSync, broadcastCanvasState, openCanvasOnlyWindow } from "../../lib/canvasStateSync";
import VuMeter from "../../components/VuMeter";
import { getLightConfigs, setLightConfig, type LightConfigs, type AudioParameter } from "../../lib/lightStorage";
import { computeAutoLighting } from "../../lib/lighting/lightingDirector";

type FeatureKey = keyof AudioFeatures;

/**
 * New 10 audio-reactive parameters
 */
const PARAMETER_IDS: ParameterId[] = [
  "Energy",
  "LOW",
  "MID",
  "HIGH",
  "Beat",
  "Kick",
  "Density",
  "Noise",
  "Motion",
  "Brightness",
];

const PARAMETER_LABELS: Record<ParameterId, string> = {
  Energy: "Energy",
  LOW: "LOW",
  MID: "MID",
  HIGH: "HIGH",
  Beat: "Beat",
  Kick: "Kick",
  Density: "Density",
  Noise: "Noise",
  Motion: "Motion",
  Brightness: "Brightness",
};

// Parameter-to-feature mapping is now handled in lib/audioTuning.ts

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

const USER_MORPHS = ["tits", "butt", "fitness"] as const;

const RANDOM_KEY = "__RANDOM__";
const LOOP_KEY = "__LOOP__";
const REST_KEY = "__REST__";

const FEATURE_LABELS: Partial<Record<FeatureKey, string>> = {
  rms: "RMS",
  low: "LOW",
  mid: "MID",
  high: "HIGH",
  centroid: "CENTROID",
  spread: "SPREAD",
  flux: "FLUX",
  onsetLow: "ONSET LOW",
  onsetHigh: "ONSET HIGH",
  zcr: "ZCR",
  envelope: "ENVELOPE",
};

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

/** ---------- Mini histogram ---------- */
function drawKickHistogram(
  ctx: CanvasRenderingContext2D,
  values: number[],
  w: number,
  h: number,
  wrapperElement: HTMLElement | null = null
) {
  ctx.clearRect(0, 0, w, h);

  // Helper to read CSS variable
  const getCSSVar = (varName: string, fallback: string): string => {
    if (!wrapperElement) return fallback;
    const value = getComputedStyle(wrapperElement).getPropertyValue(varName).trim();
    return value || fallback;
  };

  // Read theme variables
  const bgColor = getCSSVar("--wf-bg", "rgba(255,255,255,0.04)");
  const borderColor = getCSSVar("--wf-border", "rgba(255,255,255,0.06)");
  const barColor = getCSSVar("--wf-bar-color", "rgba(255,78,66,0.95)");
  const barThickness = parseFloat(getCSSVar("--wf-bar-thickness", "1"));

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = borderColor;
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

  const n = values.length;
  if (n <= 1) return;

  const pad = 2;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const barW = innerW / n;

  ctx.fillStyle = barColor;
  for (let i = 0; i < n; i++) {
    const v = clamp01(values[i]);
    const bh = v * innerH;
    const x = pad + i * barW;
    const y = pad + (innerH - bh);
    const width = Math.max(barThickness, barW * 0.75);
    ctx.fillRect(x, y, width, bh);
  }
}

const MiniKick = memo(function MiniKick({
  featureKey,
  canvasMapRef,
  height = 16,
}: {
  featureKey: FeatureKey;
  canvasMapRef: React.MutableRefObject<Partial<Record<FeatureKey, HTMLCanvasElement | null>>>;
  height?: number;
}) {
  return (
    <div className="ui-waveform-param" style={{ width: "100%", height, display: "block" }}>
      <canvas
        ref={(el) => {
          canvasMapRef.current[featureKey] = el;
        }}
        width={260}
        height={height * 2}
        style={{ width: "100%", height: "100%", display: "block", borderRadius: "var(--ui-radius-xs, 8px)" }}
      />
    </div>
  );
});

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

export default function PlayPage() {
  /** Global gain (affects waveform + avatar, not volume) */
  const GLOBAL_GAIN = 1.25;


  const DEBUG_TRIG = false;

  const [uiFeatures, setUiFeatures] = useState<AudioFeatures>(ZERO_FEATURES);
  const [avatarFeatures, setAvatarFeatures] = useState<AudioFeatures>(ZERO_FEATURES);
  
  // Computed UI parameters (for lighting modulation)
  const [computedParameters, setComputedParameters] = useState<Record<ParameterId, number>>({
    Energy: 0,
    LOW: 0,
    MID: 0,
    HIGH: 0,
    Beat: 0,
    Kick: 0,
    Density: 0,
    Noise: 0,
    Motion: 0,
    Brightness: 0,
  });
  
  // VU meter values (computed from audio for display only, not used for lighting)
  const [vuIntensity, setVuIntensity] = useState(0);
  const [vuMood, setVuMood] = useState(0);
  const lastVuUpdateRef = useRef<number>(0);
  
  // View mode toggle: RAW shows raw analysis, MAPPED shows post-processed parameter values
  // Default to MAPPED so waveform preview matches parameter transforms by default
  const [viewMode, setViewMode] = useState<"raw" | "mapped">("mapped");

  // Filmic toggle: makes render more cinematic with tone mapping + overlays
  const [filmicOn, setFilmicOn] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const saved = localStorage.getItem("spec:filmic");
    return saved === "1";
  });

  // Update body class for CSS overlays when filmicOn changes
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (filmicOn) {
      document.body.classList.add("filmic-on");
    } else {
      document.body.classList.remove("filmic-on");
    }
  }, [filmicOn]);

  // routes selected in UI (includes RANDOM/LOOP + explicit morph keys)
  // Still uses FeatureKey for backwards compatibility with RendererCanvas
  const [featureToMorph, setFeatureToMorph] = useState<Partial<Record<FeatureKey, string[]>>>({});
  
  // Event-based deselection: emit exact morph keys that were deselected
  // This is more reliable than diffing in RendererCanvas
  const [deselectedEventId, setDeselectedEventId] = useState(0);
  const [deselectedMorphKeys, setDeselectedMorphKeys] = useState<string[]>([]);
  
  // Event-based selection: emit exact morph keys that were selected
  // This ensures unkill only happens on explicit UI selection, not stale routing
  const [selectedEventId, setSelectedEventId] = useState(0);
  const [selectedMorphKeysFromEvent, setSelectedMorphKeysFromEvent] = useState<string[]>([]);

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
        sensitivity: saved.sensitivity,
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
  
  // HIG uses INTENSITY from lighting system (vuIntensity) - this is the actual INTENSITY value
  // Defined as a regular function to access current state values
  const getCurrentIntensityForHIG = () => {
    // Always use vuIntensity (INTENSITY from computeAutoLighting) - this is the actual intensity value
    // vuIntensity is computed from computeAutoLighting and represents the real-time INTENSITY
    return clamp01(vuIntensity);
  };
  
  // Ref to store the freshly computed intensity for HIG (updated in audio loop before mapParametersToFeatures)
  const currentIntensityRef = useRef<number>(0);

  // Load parameter settings from localStorage on mount
  useEffect(() => {
    const loaded: Partial<Record<ParameterId, { sensitivity: number; invert: boolean; HIG: boolean; art: boolean }>> = {};
    for (const paramId of PARAMETER_IDS) {
      const saved = getParameterSettings(paramId);
      loaded[paramId] = {
        sensitivity: saved.sensitivity,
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
    for (const paramId of PARAMETER_IDS) {
      const settings = parameterSettings[paramId];
      if (settings) {
        saveParameterSetting(paramId, settings);
      }
    }
  }, [parameterSettings]);



  /**
   * Map ParameterId to FeatureKey for routing (backwards compatibility)
   * Since routing still uses FeatureKey, we map parameters to legacy features
   */
  const PARAMETER_TO_FEATURE_KEY: Record<ParameterId, FeatureKey> = {
    Energy: "rms",
    LOW: "low",
    MID: "mid",
    HIGH: "high",
    Beat: "onsetLow",
    Kick: "onsetHigh",
    Density: "spread", // Temporary: use spread for density
    Noise: "zcr",
    Motion: "flux",
    Brightness: "centroid",
  };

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

  // user sliders
  const [titsUI, setTitsUI] = useState(0);
  const [buttUI, setButtUI] = useState(0);
  const [fitnessUI, setFitnessUI] = useState(0);

  // morph keys discovered from model
  const [availableMorphKeys, setAvailableMorphKeys] = useState<string[]>([]);
  const availableMorphKeysRef = useRef<string[]>([]);
  useEffect(() => {
    availableMorphKeysRef.current = availableMorphKeys;
  }, [availableMorphKeys]);

  const AUDIO_MORPH_OPTIONS = useMemo(() => {
    const userSet = new Set<string>(USER_MORPHS as unknown as string[]);
    return (availableMorphKeys ?? []).filter((k) => !userSet.has(k));
  }, [availableMorphKeys]);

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
  const [featureTriggers, setFeatureTriggers] = useState<Partial<Record<FeatureKey, boolean>>>({});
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

  const [open, setOpen] = useState<Partial<Record<FeatureKey, boolean>>>({});
  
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
    for (const [lightId, config] of Object.entries(lightConfigs)) {
      setLightConfig(lightId, config);
    }
  }, [lightConfigs]);
  
  // Available audio parameters for dropdown
  // Audio parameters for lighting dropdown - matches UI parameter names exactly
  const audioParameters: AudioParameter[] = [
    "Manual",
    "INTENSITY",
    "MOOD",
    "Energy",
    "LOW",
    "MID",
    "HIGH",
    "Beat",
    "Kick",
    "Density",
    "Noise",
    "Motion",
    "Brightness",
  ];
  
  // Light display names
  const lightDisplayNames: Record<string, string> = {
    KeyLight: "Key Light",
    Fill: "Fill",
    Rim: "Rim",
    Top: "Top",
    Ambient: "Ambient",
  };
  
  // Update a specific light's config
  const updateLightConfig = useCallback((lightId: string, updates: Partial<LightConfigs[string]>) => {
    setLightConfigsState((prev) => ({
      ...prev,
      [lightId]: { ...prev[lightId], ...updates },
    }));
  }, []);

  // playing ref (AudioController tells us start/stop)
  const isPlayingRef = useRef(false);

  // histogram history - track both RAW and MAPPED values
  const HISTORY = 40;
  const rawHistoryRef = useRef<Record<FeatureKey, number[]>>({} as any);
  const mappedHistoryRef = useRef<Record<FeatureKey, number[]>>({} as any);
  useEffect(() => {
    const rawH = {} as Record<FeatureKey, number[]>;
    const mappedH = {} as Record<FeatureKey, number[]>;
    for (const k of FEATURE_KEYS) {
      rawH[k] = new Array(HISTORY).fill(0);
      mappedH[k] = new Array(HISTORY).fill(0);
    }
    rawHistoryRef.current = rawH;
    mappedHistoryRef.current = mappedH;
  }, []);

  const canvasMapRef = useRef<Partial<Record<FeatureKey, HTMLCanvasElement | null>>>({});

  // smooth fade-out
  const decayActiveRef = useRef(false);
  const decayStartRef = useRef(0);
  const lastTickRef = useRef<number>(0);
  const fadeFromFeaturesRef = useRef<AudioFeatures>(ZERO_FEATURES);

  const hardZeroHistories = () => {
    const rawH = rawHistoryRef.current;
    const mappedH = mappedHistoryRef.current;
    for (const k of FEATURE_KEYS) {
      rawH[k]?.fill(0);
      mappedH[k]?.fill(0);
    }
  };

  const applyInvertValue = (k: FeatureKey, v: number) => {
    const inv = !!invertRef.current[k];
    return inv ? 1 - v : v;
  };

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
    const computedParams = computeUiParameters(f, uiParamSettings, now, dt, currentIntensity);
    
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
  }, []); // Empty deps - reads from refs, no stale closures

  const applyInvertAndGain = (f: AudioFeatures): AudioFeatures => {
    // First map parameters to features with sensitivity/invert
    const mapped = mapParametersToFeatures(f);
    
    // Then apply legacy invert/gain for backwards compatibility
    const out: AudioFeatures = { ...mapped };
    for (const k of FEATURE_KEYS) {
      const raw = clamp01((out[k] as number) ?? 0);
      const gained = clamp01(raw * GLOBAL_GAIN);
      out[k] = clamp01(applyInvertValue(k, gained)) as any;
    }
    return out;
  };

  const startSmoothDecay = useCallback(() => {
    fadeFromFeaturesRef.current = avatarFeatures;
    decayActiveRef.current = true;
    decayStartRef.current = performance.now();
  }, [avatarFeatures]);

  // throttles
  const UI_FPS = 12;
  const HIST_FPS = 28;
  const lastUiTsRef = useRef(0);
  const lastHistTsRef = useRef(0);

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
  const lastTrigAtRef = useRef<Partial<Record<FeatureKey, number>>>({});

  // ✅ thresholds
  const PEAK_THRESH: Partial<Record<FeatureKey, number>> = useMemo(
    () => ({
      // pulses (binary) should use rising-edge, so threshold is mostly for non-pulse features
      low: 0.35,
      mid: 0.35,
      high: 0.35,
      flux: 0.35,
      zcr: 0.45,
      envelope: 0.35,
      rms: 0.35,
      centroid: 0.35,
      spread: 0.35,

      // if user routes random/loop to onsetLow/onsetHigh, we use rising-edge anyway
      onsetLow: 0.5,
      onsetHigh: 0.5,
    }),
    []
  );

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

  // turning-point trigger for continuous values
  const isTurningPointTrigger = useCallback(
    (key: FeatureKey, v: number) => {
      const prev = prevValueRef.current[key] ?? v;
      const delta = v - prev;
      const prevDelta = prevDeltaRef.current[key] ?? 0;

      const thr = PEAK_THRESH[key] ?? 0.35;

      const isPeak = prevDelta > 0 && delta <= 0 && prev >= thr;
      const isTrough = prevDelta < 0 && delta >= 0 && prev >= thr;

      prevValueRef.current[key] = v;
      prevDeltaRef.current[key] = delta;

      return isPeak || isTrough;
    },
    [PEAK_THRESH]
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
    
    // When stopped, continue histogram sampling with zero input (decay handled by RAF loop)
    // This ensures AudioCard waveforms continue updating and can fade smoothly
    if (!isPlayingRef.current) {
      // Continue histogram sampling loop, but push zeros instead of audio values
      // The RAF loop decay will handle the smooth fade-to-zero
      if (now - lastHistTsRef.current >= 1000 / HIST_FPS) {
        lastHistTsRef.current = now;
        
        const rawH = rawHistoryRef.current;
        const mappedH = mappedHistoryRef.current;
        for (const k of FEATURE_KEYS) {
          // Push zero values when stopped (decay will be applied by RAF loop)
          const rawArr = rawH[k];
          const mappedArr = mappedH[k];
          if (rawArr) {
            rawArr.push(0);
            if (rawArr.length > HISTORY) rawArr.shift();
          }
          if (mappedArr) {
            mappedArr.push(0);
            if (mappedArr.length > HISTORY) mappedArr.shift();
          }
        }
      }
      return; // Skip other processing when stopped
    }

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

    // ✅ Trigger random/loop on beats/turning-points
    // Use MAPPED values (after parameter processing) instead of RAW
    const mappedFeatures = mapParametersToFeatures(f);
    
    // First, detect triggers for ALL FeatureKeys that have routing (for ART mode)
    // This ensures ART gets trigger signals even when LOOP/RANDOM is not active
    for (const fk of FEATURE_KEYS) {
      const sel = liveFeatureToMorph[fk] ?? [];
      if (sel.length === 0) continue; // No routing for this FeatureKey

      const v = clamp01((mappedFeatures[fk] as number) ?? 0);

      // decide trigger type
      const trig = isPulseKey(fk) ? isRisingEdgePulse(fk, v) : isTurningPointTrigger(fk, v);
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
    
    // Update state with current triggers (only true ones)
    setFeatureTriggers(currentTriggers);
    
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

    // stop any decay if playing
    if (decayActiveRef.current) decayActiveRef.current = false;

    // histogram sampling - track both RAW and MAPPED values
    if (now - lastHistTsRef.current >= 1000 / HIST_FPS) {
      lastHistTsRef.current = now;
      
      // Get mapped values (after sensitivity + invert)
      const mapped = applyInvertAndGain(f);
      
      // For RAW mode: compute raw parameter values and map to FeatureKeys
      // This ensures RAW mode uses the same parameter-to-feature mapping as MAPPED mode
      // RAW = parameter values after PARAMETER_TO_FEATURE + PARAMETER_GAIN, before sensitivity/gate/invert
      const dt = Math.max(0.001, Math.min(0.1, (now - (lastParameterUpdateTimeRef.current || now)) / 1000));
      const settingsMap = paramSettingsRef.current;
      const uiParamSettings: ParameterSettingsMap = {};
      for (const paramId of PARAMETER_IDS) {
        const saved = settingsMap[paramId];
        uiParamSettings[paramId] = saved 
          ? { sensitivity: saved.sensitivity, invert: saved.invert, HIG: saved.HIG ?? false }
          : { sensitivity: 0.5, invert: false, HIG: false };
      }
      // Compute parameters with sensitivity=0.5 and invert=false to get raw values (before user settings)
      // But we need values after PARAMETER_TO_FEATURE + PARAMETER_GAIN
      // Since computeUiParameters applies sensitivity/gate, we'll use it but note that for the 6 bypassed params,
      // they skip sensitivity/gate anyway, so the result is effectively raw after gain
      const rawParams = computeUiParameters(f, uiParamSettings, now, dt, undefined);
      
      // Map raw parameters to FeatureKeys (same mapping as MAPPED mode)
      const rawMapped: AudioFeatures = { ...f };
      rawMapped.rms = rawParams.Energy;
      rawMapped.low = rawParams.LOW;
      rawMapped.mid = rawParams.MID;
      rawMapped.high = rawParams.HIGH;
      rawMapped.onsetLow = rawParams.Beat;  // Fix: Beat → onsetLow (was using f.onsetLow directly)
      rawMapped.onsetHigh = rawParams.Kick; // Fix: Kick → onsetHigh (was using f.onsetHigh directly)
      rawMapped.spread = rawParams.Density;
      rawMapped.zcr = rawParams.Noise;
      rawMapped.flux = rawParams.Motion;
      rawMapped.centroid = rawParams.Brightness;
      
      const rawH = rawHistoryRef.current;
      const mappedH = mappedHistoryRef.current;
      for (const k of FEATURE_KEYS) {
        // RAW: raw parameter value mapped to FeatureKey (same mapping as MAPPED mode)
        // This ensures kick waveform shows Kick parameter, not raw f.onsetHigh
        const rawValue = clamp01((rawMapped[k] as number) ?? 0);
        const rawArr = rawH[k];
        rawArr.push(rawValue);
        if (rawArr.length > HISTORY) rawArr.shift();
        
        // MAPPED: post-processed parameter value (after sensitivity + invert)
        const mappedValue = clamp01((mapped[k] as number) ?? 0);
        const mappedArr = mappedH[k];
        mappedArr.push(mappedValue);
        if (mappedArr.length > HISTORY) mappedArr.shift();
      }
    }

    // UI + avatar driving
    if (now - lastUiTsRef.current >= 1000 / UI_FPS) {
      lastUiTsRef.current = now;
      setUiFeatures(f);
      setAvatarFeatures(applyInvertAndGain(f));
      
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
          setVuIntensity(intensity);
          setVuMood(mood);
        } catch (err) {
          console.error("[PlayPage] Error computing lighting:", err);
          setVuIntensity(0);
          setVuMood(0);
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
          ? { sensitivity: saved.sensitivity, invert: saved.invert, HIG: saved.HIG ?? false }
          : { sensitivity: 0.5, invert: false, HIG: false };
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
      
      const computedParams = computeUiParameters(f, uiParamSettings, now, dt, currentIntensity);
      
      // CRITICAL: Add INTENSITY and MOOD to computedParameters so they're available for light routing
      // These are derived parameters (not in ParameterId type), but needed for lighting modulation
      const computedParamsWithLighting = {
        ...computedParams,
        INTENSITY: intensity,
        MOOD: mood,
      } as Record<ParameterId | "INTENSITY" | "MOOD", number>;
      
      setComputedParameters(computedParamsWithLighting as Record<ParameterId, number>);
    }
  }, [HISTORY, HIST_FPS, UI_FPS, applyInvertAndGain, isTurningPointTrigger, MIN_GAP_MS, mapParametersToFeatures]);

  // RAF: decay + draw
  useEffect(() => {
    let raf = 0;

    const tick = () => {
      const now = performance.now();
      const prev = lastTickRef.current || now;
      lastTickRef.current = now;
      const dt = Math.max(0.001, (now - prev) / 1000);

      // When stopped, apply decay to waveform histories (smooth fade-to-zero)
      // This ensures AudioCard waveforms fade smoothly instead of freezing
      // The decay runs continuously while stopped, matching parameter waveform behavior
      if (!isPlayingRef.current) {
        // Apply exponential decay to both RAW and MAPPED histories (same as parameter waveforms)
        const kExp = Math.pow(0.001, dt / 1.0); // Same decay constant as parameter waveforms (~1s decay time)
        const rawH = rawHistoryRef.current;
        const mappedH = mappedHistoryRef.current;
        for (const fk of FEATURE_KEYS) {
          const rawArr = rawH[fk];
          const mappedArr = mappedH[fk];
          if (rawArr) {
            for (let i = 0; i < rawArr.length; i++) {
              rawArr[i] *= kExp;
              if (rawArr[i] < 0.001) rawArr[i] = 0; // Clamp near-zero to 0
            }
          }
          if (mappedArr) {
            for (let i = 0; i < mappedArr.length; i++) {
              mappedArr[i] *= kExp;
              if (mappedArr[i] < 0.001) mappedArr[i] = 0; // Clamp near-zero to 0
            }
          }
        }
      }

      if (decayActiveRef.current) {
        const t = (now - decayStartRef.current) / 1000;

        // waveform exp decay - apply to both RAW and MAPPED histories
        const kExp = Math.pow(0.001, dt / 1.0);
        const rawH = rawHistoryRef.current;
        const mappedH = mappedHistoryRef.current;
        for (const fk of FEATURE_KEYS) {
          const rawArr = rawH[fk];
          const mappedArr = mappedH[fk];
          if (rawArr) {
            for (let i = 0; i < rawArr.length; i++) rawArr[i] *= kExp;
          }
          if (mappedArr) {
            for (let i = 0; i < mappedArr.length; i++) mappedArr[i] *= kExp;
          }
        }

        // avatar easeOutCubic
        const x = clamp01(t / 1.0);
        const ease = 1 - Math.pow(1 - x, 3);
        setAvatarFeatures(lerpFeatures(fadeFromFeaturesRef.current, ZERO_FEATURES, ease));

        if (t >= 1.0) {
          hardZeroHistories();
          setAvatarFeatures(ZERO_FEATURES);
          decayActiveRef.current = false;
        }
      }

      // draw histograms - use RAW or MAPPED history based on viewMode
      const rawH = rawHistoryRef.current;
      const mappedH = mappedHistoryRef.current;
      const activeHistory = viewMode === "raw" ? rawH : mappedH;
        const map = canvasMapRef.current;
        for (const k of FEATURE_KEYS) {
          const canvas = map[k];
          if (!canvas) continue;
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          const wrapper = canvas.closest(".ui-waveform-param") as HTMLElement | null;
          drawKickHistogram(ctx, activeHistory[k] || [], canvas.width, canvas.height, wrapper);
        }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [viewMode]); // Re-run when viewMode changes to update drawings

  // -------- UI actions (CRITICAL: update refs immediately) --------

  // Parameter toggle (maps to FeatureKey for routing)
  const toggleParameterTarget = (paramId: ParameterId, target: string) => {
    const k = PARAMETER_TO_FEATURE_KEY[paramId];
    toggleFeatureTarget(k, target);
  };

  const toggleFeatureTarget = (k: FeatureKey, target: string) => {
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
      
      // Emit deselection event if morph was removed
      if (isCurrentlySelected && target !== LOOP_KEY && target !== RANDOM_KEY) {
        setDeselectedMorphKeys([target]);
        setDeselectedEventId((v) => v + 1);
      }
      
      // Emit selection event if morph was added (explicit UI selection)
      if (!isCurrentlySelected && target !== LOOP_KEY && target !== RANDOM_KEY) {
        setSelectedMorphKeysFromEvent([target]);
        setSelectedEventId((v) => v + 1);
      }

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
  };

  const clearParameterTargets = (paramId: ParameterId) => {
    const k = PARAMETER_TO_FEATURE_KEY[paramId];
    clearFeatureTargets(k);
  };

  const clearFeatureTargets = (k: FeatureKey) => {
    const cur = featureToMorph[k] ?? [];
    // Filter out LOOP_KEY and RANDOM_KEY (they are mode keys, not morph keys)
    const morphKeysRemoved = cur.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
    
    // Emit deselection event for all removed morph keys
    if (morphKeysRemoved.length > 0) {
      setDeselectedMorphKeys(morphKeysRemoved);
      setDeselectedEventId((v) => v + 1);
    }
    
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
  };

  const selectionLabelForParameter = (paramId: ParameterId) => {
    const k = PARAMETER_TO_FEATURE_KEY[paramId];
    return selectionLabelForFeature(k);
  };

  const selectionLabelForFeature = (k: FeatureKey) => {
    const sel = featureToMorph[k] ?? [];

    if (sel.includes(RANDOM_KEY)) {
      const cur = randomRoutes[k]?.[0];
      return cur ? `random → ${cur}` : "random";
    }

    if (sel.includes(LOOP_KEY)) {
      const cur = loopRoutes[k]?.[0];
      const pool = sel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
      if (!pool.length) return "loop (none)";
      return cur ? `loop → ${cur}` : "loop";
    }

    const concrete = sel.filter((x) => x !== RANDOM_KEY && x !== LOOP_KEY);
    if (!concrete.length) return "none";
    if (concrete.length === 1) return concrete[0];
    return `${concrete[0]} +${concrete.length - 1}`;
  };

  const glassCard: React.CSSProperties = {
    padding: 8,
    borderRadius: "var(--ui-radius-sm)",
    border: "1px solid var(--ui-border)",
    background: "var(--ui-panel-bg)",
    backdropFilter: "blur(10px)",
    WebkitBackdropFilter: "blur(10px)",
    boxShadow: "var(--ui-shadow)",
  };


  const handleAnimations = useCallback((names: string[]) => {
    setClipNames(names);
    setSelectedAnimation((cur) => {
      if (cur === REST_KEY) return cur;
      if (names.includes(cur)) return cur;
      return names.length ? names[0] : REST_KEY;
    });
  }, []);

  const DEBUG_MODEL_DISCOVERY = false;

  // UI Style (themes)
  const UI_STYLE_STORAGE_KEY = "spec_ui_style";
  const [uiStyle, setUiStyle] = useState<string>("BASE");

  // Restore persisted UI style on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(UI_STYLE_STORAGE_KEY);
      if (stored && typeof stored === "string") {
        setUiStyle(stored);
      }
    } catch {}
  }, []);

  // Persist + apply UI style via body class (single source of truth)
  useLayoutEffect(() => {
    const styleValue = (uiStyle || "BASE").toString();
    try {
      localStorage.setItem(UI_STYLE_STORAGE_KEY, styleValue);
    } catch {}

    const cls = `ui-style-${styleValue.toLowerCase()}`;
    const body = document.body;
    // Remove prior ui-style-* classes, keep everything else
    for (const c of Array.from(body.classList)) {
      if (c.startsWith("ui-style-")) body.classList.remove(c);
    }
    body.classList.add(cls);
  }, [uiStyle]);

  // Avatar options (dynamically loaded from /api/models - no hardcoded fallback)
  const [avatarOptions, setAvatarOptions] = useState<AvatarEntry[]>([]);
  const [avatarOptionsError, setAvatarOptionsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setAvatarOptionsError(null);
    loadAvatarRegistry()
      .then((list) => {
        if (cancelled) return;
        if (DEBUG_MODEL_DISCOVERY) console.log("[models] loaded avatarOptions:", list);
        setAvatarOptions(list);
        if (list.length === 0) {
          setAvatarOptionsError("No models found");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (DEBUG_MODEL_DISCOVERY) console.warn("[models] loadAvatarRegistry failed:", err);
        setAvatarOptionsError("Failed to load models");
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

  // Avatar selection with localStorage persistence
  // CRITICAL: Separate "selected" (what user clicked) from "active" (what's actually rendered)
  // Active avatar only changes after 2s fadeOut completes (in swap phase)
  
  // Initialize to default to avoid hydration mismatch, then update from localStorage after mount
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(getDefaultAvatar().id);
  
  // Active avatar is what's actually rendered (only changes after transition completes)
  // Initialize to default to avoid hydration mismatch, then update from localStorage after mount
  const [activeAvatarId, setActiveAvatarId] = useState<string>(getDefaultAvatar().id);
  
  // Update both selectedAvatarId and activeAvatarId from localStorage after mount (client-only, avoids hydration mismatch)
  useEffect(() => {
    const stored = getStoredAvatarId();
    if (stored) {
      setSelectedAvatarId(stored);
      setActiveAvatarId(stored);
    }
    // Initialize canvas state sync
    initCanvasStateSync();
  }, []); // Empty deps - only run once on mount

  // Broadcast state to canvas-only window whenever relevant state changes
  useEffect(() => {
    broadcastCanvasState({
      avatarFeatures,
      activeAvatarId,
      selectedAvatarId,
      featureToMorph: effectiveFeatureToMorph,
      morphIntensity: { tits: titsUI, butt: buttUI, fitness: fitnessUI },
      selectedAnimation,
      animationSpeed,
      lightConfigs,
      filmicOn,
    });
  }, [
    avatarFeatures,
    activeAvatarId,
    selectedAvatarId,
    effectiveFeatureToMorph,
    titsUI,
    buttUI,
    fitnessUI,
    selectedAnimation,
    animationSpeed,
    lightConfigs,
    filmicOn,
  ]);

  const selectedAvatar = useMemo(() => {
    return avatarById.get(selectedAvatarId) || getDefaultAvatar();
  }, [avatarById, selectedAvatarId]);

  const activeAvatar = useMemo(() => {
    return avatarById.get(activeAvatarId) || getDefaultAvatar();
  }, [avatarById, activeAvatarId]);

  const handleAvatarChange = useCallback((newId: string) => {
    // Update selected (for dropdown display) and store it
    setSelectedAvatarId(newId);
    setStoredAvatarId(newId);
    // CRITICAL: Update activeAvatarId immediately so modelUrl prop changes and triggers transition
    // The transition system will handle the 2s delay before actually swapping the model
    const newAvatar = avatarById.get(newId);
    if (newAvatar && newAvatar.modelUrl !== activeAvatar.modelUrl) {
      // Only update if it's actually different to avoid unnecessary transitions
      setActiveAvatarId(newId);
    }
  }, [activeAvatar.modelUrl, avatarById]);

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

  return (
    <div className="appRoot">
      {/* Full-screen 3D canvas */}
      <div className="mainCanvas">
        <RendererCanvas
          modelUrl={activeAvatar.modelUrl}
          selectedAvatarId={selectedAvatarId}
          onAvatarLoadError={handleAvatarLoadError}
          onAvatarSwapComplete={(newId: string) => {
            // Called by RendererCanvas after swap phase completes (model loaded)
            // This updates the active avatar that's actually rendered
            setActiveAvatarId(newId);
          }}
          onRendererReady={(renderer, canvas) => {
            rendererRef.current = renderer;
            canvasRef.current = canvas;
          }}
          features={avatarFeatures}
          targetHeight={1.6}
          positionOffset={[0, 0, 0]}
          enableAnimation={true}
          enableAutoRotate={false}
          featureToMorph={effectiveFeatureToMorph}
          selectedMorphKeys={selectedMorphKeys}
          deselectedEventId={deselectedEventId}
          deselectedMorphKeys={deselectedMorphKeys}
          selectedEventId={selectedEventId}
          selectedMorphKeysFromEvent={selectedMorphKeysFromEvent}
          featureGain={featureGain}
          morphIntensity={{ tits: titsUI, butt: buttUI, fitness: fitnessUI }}
          disableDefaultRoutingWhenEmpty={true}
          selectedAnimation={selectedAnimation}
          animationSpeed={animationSpeed}
          restFreezeToken={restFreezeToken}
          onAnimations={handleAnimations}
          onMorphKeys={setAvailableMorphKeys}
          wigglePct={wigglePct}
          lightConfigs={lightConfigs}
          audioFeatures={uiFeatures}
          computedParameters={computedParameters}
          lightingIntensity={vuIntensity}
          lightingMood={vuMood}
          outfitVisibility={outfitVisibility}
          onOutfitOptions={handleOutfitOptions}
          parameterSettings={parameterSettings}
          featureTriggers={featureTriggers}
          filmicOn={filmicOn}
        />
      </div>

      {/* UI overlay container - all UI panels positioned with pure CSS */}
      <div className="uiOverlay">
        {/* Top-center: VU Meters for INTENSITY and MOOD */}
        <div className="uiTopCenter">
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              gap: 16,
              padding: "10px 14px",
              borderRadius: 10,
              border: "1px solid var(--ui-border)",
              background: "var(--ui-panel-bg)",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
              boxShadow: "var(--ui-shadow)",
            }}
          >
            <VuMeter
              label="INTENSITY"
              value={vuIntensity}
              isIntensity={true}
            />
            <VuMeter
              label="MOOD"
              value={vuMood}
              isIntensity={false}
            />
          </div>
        </div>

        {/* Top-left panel: Avatar + Animation + User Controls + Lighting */}
        <div className="uiTopLeft">
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              border: "1px solid var(--ui-border)",
              background: "var(--ui-panel-bg)",
              backdropFilter: "blur(10px)",
              WebkitBackdropFilter: "blur(10px)",
              boxShadow: "var(--ui-shadow)",
              display: "flex",
              flexDirection: "column",
              boxSizing: "border-box",
              minWidth: 0,
              minHeight: 0,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0, minHeight: 0 }}>
                {/* Canvas Only Window Button */}
                <button
                  onClick={openCanvasOnlyWindow}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,78,66,0.3)",
                    background: "rgba(255,78,66,0.1)",
                    color: "white",
                    outline: "none",
                    fontFamily: "monospace",
                    fontSize: 11,
                    cursor: "pointer",
                    fontWeight: 600,
                    transition: "all 0.2s",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(255,78,66,0.2)";
                    e.currentTarget.style.borderColor = "rgba(255,78,66,0.5)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "rgba(255,78,66,0.1)";
                    e.currentTarget.style.borderColor = "rgba(255,78,66,0.3)";
                  }}
                  title="Open canvas-only window (no UI)"
                >
                  📺 Canvas Only
                </button>

                {/* Avatar Selector */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 12, borderTop: "1px solid var(--ui-border-3)" }}>
                  <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9 }}>Avatar</div>
                  {avatarOptions.length > 0 ? (
                    <SingleSelectDropdown
                      value={selectedAvatarId}
                      onChange={(v) => handleAvatarChange(v)}
                      options={avatarOptions.map((avatar) => ({ value: avatar.id, label: avatar.label }))}
                    />
                  ) : (
                    <div style={{ fontSize: 11, opacity: 0.6, padding: "8px 12px", fontStyle: "italic" }}>
                      {avatarOptionsError || "No models found"}
                    </div>
                  )}
                </div>

                {/* Outfit Selector */}
                <div style={{ paddingTop: 12, borderTop: "1px solid var(--ui-border-3)" }}>
                  <OutfitDropdown
                    options={outfitOptions}
                    valueById={outfitVisibility}
                    onToggle={toggleOutfit}
                    onSelectAll={selectAllOutfits}
                    onClear={clearOutfits}
                    emptyReason={outfitEmptyReason}
                    isLoading={outfitLoading}
                  />
                </div>

                {/* Animation Controls */}
                <div className="avatar-section-compact" style={{ paddingTop: 12, borderTop: "1px solid var(--ui-border-3)", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9, flexShrink: 0 }}>Animation</div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <SingleSelectDropdown
                      value={selectedAnimation}
                      onChange={(v) => setSelectedAnimation(v)}
                      options={(() => {
                        if (clipNames.length === 0) {
                          return [{ value: REST_KEY, label: "No animations found", disabled: true }] as SingleSelectOption[];
                        }
                        return [
                          { value: REST_KEY, label: "REST" },
                          ...clipNames.map((n) => {
                            // Strip "ANIM-" prefix and clean up label
                            const displayName = n.startsWith("ANIM-")
                              ? n.slice(5).replace(/[_-]+/g, " ").trim()
                              : n;
                            return { value: n, label: displayName };
                          }),
                        ];
                      })()}
                    />
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 11, opacity: 0.75, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span>Speed</span>
                      <span style={{ fontFamily: "monospace", fontSize: 11 }}>{animationSpeed.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min="0.5"
                      max="1.5"
                      step="0.01"
                      value={animationSpeed}
                      onChange={(e) => setAnimationSpeed(parseFloat(e.target.value))}
                      style={{
                        width: "100%",
                        height: 4,
                        borderRadius: 2,
                        background: "rgba(255,255,255,0.1)",
                        outline: "none",
                        cursor: "pointer",
                        accentColor: "rgb(255,78,66)",
                      }}
                    />
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, opacity: 0.6 }}>
                      <span>0.5x</span>
                      <button
                        onClick={() => setAnimationSpeed(1.0)}
                        style={{
                          fontSize: 10,
                          padding: "2px 6px",
                          borderRadius: 4,
                          border: "1px solid rgba(255,255,255,0.2)",
                          background: "rgba(255,255,255,0.05)",
                          color: "white",
                          cursor: "pointer",
                        }}
                      >
                        Reset
                      </button>
                      <span>1.5x</span>
                    </div>
                  </div>

                  {/* Wiggle Slider (replaces Jiggle ON/OFF toggle) */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                    <div style={{ fontSize: 11, opacity: 0.75, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span>Wiggle</span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={wigglePct}
                        onChange={(e) => setWigglePct(parseFloat(e.target.value))}
                        style={{
                          flex: 1,
                          marginLeft: 8,
                          marginRight: 8,
                          accentColor: "rgb(255,78,66)",
                          cursor: "pointer",
                        }}
                      />
                      <span style={{ fontSize: 10, fontFamily: "monospace", minWidth: 35, textAlign: "right" }}>
                        {wigglePct.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                </div>

              {/* Lighting Section */}
              <div style={{ paddingTop: 16, borderTop: "1px solid var(--ui-border-3)", display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9, color: "var(--ui-text)" }}>Lighting</div>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      cursor: "pointer",
                      fontSize: 11,
                      opacity: 0.85,
                    }}
                    title="Filmic: Makes render more cinematic with tone mapping + overlays"
                  >
                    <input
                      type="checkbox"
                      className="ui-toggle"
                      checked={filmicOn}
                      onChange={(e) => {
                        const newValue = e.target.checked;
                        setFilmicOn(newValue);
                        localStorage.setItem("spec:filmic", newValue ? "1" : "0");
                        // Body class is updated by useEffect hook
                      }}
                    />
                    <span>Filmic</span>
                  </label>
                </div>
                
                {/* Per-light rows */}
                {Object.entries(lightConfigs).map(([lightId, config]) => {
                  // Single source of truth: isAudioMapped derived directly from current mapping value
                  const isAudioMapped = config?.modSource !== "Manual";
                  
                  // Compute slider display value: show live audio value in audio mode, manual value in manual mode
                  // INTENSITY and MOOD are now in computedParameters (as string keys, not ParameterId)
                  const sliderDisplayValue = isAudioMapped
                    ? Math.round(((computedParameters as any)[config.modSource] || 0) * 100)
                    : (config?.baseIntensity ?? 50);
                  
                  return (
                    <div key={lightId} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ fontSize: 10, opacity: 0.85, minWidth: 60 }}>
                          {lightDisplayNames[lightId] || lightId}
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={sliderDisplayValue}
                          onChange={(e) => {
                            // Only allow changes in Manual mode
                            if (!isAudioMapped) {
                              updateLightConfig(lightId, { baseIntensity: Number(e.target.value) });
                            }
                          }}
                          disabled={isAudioMapped}
                          style={{ 
                            flex: 1, 
                            accentColor: "var(--ui-accent)",
                            opacity: isAudioMapped ? 0.5 : 1,
                            cursor: isAudioMapped ? "not-allowed" : "pointer",
                          }}
                        />
                      <select
                        value={config.modSource}
                        onChange={(e) => updateLightConfig(lightId, { modSource: e.target.value as AudioParameter })}
                        style={{
                          fontSize: 9,
                          padding: "2px 6px",
                          borderRadius: "var(--ui-radius-xs)",
                          border: "1px solid var(--ui-border-2)",
                          background: "var(--ui-panel-bg-2)",
                          color: "var(--ui-text)",
                          fontFamily: "monospace",
                          minWidth: 80,
                        }}
                      >
                        {audioParameters.map((param) => (
                          <option key={param} value={param}>
                            {param}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  );
                })}

                {/* UI Style */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 12, borderTop: "1px solid var(--ui-border-3)" }}>
                  <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9, color: "var(--ui-text)" }}>UI Style</div>
                  <SingleSelectDropdown
                    value={uiStyle}
                    onChange={(v) => setUiStyle(v)}
                    options={[
                      { value: "BASE", label: "BASE" },
                      { value: "FUTURE", label: "FUTURE" },
                      { value: "RETRO", label: "RETRO" },
                    ]}
                  />
                </div>
              </div>


            </div>
          </div>
        </div>

        {/* Bottom-center panel: Audio Card */}
        <div className="uiBottomCenter">
          <div style={{ ...glassCard, display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
            <div style={{ fontWeight: 700, fontSize: 12, textAlign: "center", opacity: 0.9, marginBottom: 6, flexShrink: 0 }}>Audio</div>

            <AudioController
              demoUrl="/audio/demo1.mp3"
              onFeatures={onFeatures}
              onPlayState={(p) => {
                isPlayingRef.current = p;
                if (!p) {
                  startSmoothDecay();
                  setUiFeatures(ZERO_FEATURES);
                }
              }}
            />
          </div>
        </div>

        {/* Right panel: Parameters Card - full height, docked right */}
        <div className="uiRight">
          <div className="uiRightInner">
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                border: "1px solid var(--ui-border)",
                background: "var(--ui-panel-bg)",
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
                boxShadow: "var(--ui-shadow)",
                height: "100%",
                display: "flex",
                flexDirection: "column",
                boxSizing: "border-box",
                minWidth: 0,
                minHeight: 0,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexShrink: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, opacity: 0.9 }}>Parameters</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  {/* View mode toggle: RAW | MAPPED */}
                  <div style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 10, fontFamily: "monospace", opacity: 0.8 }}>
                    <button
                      onClick={() => setViewMode("raw")}
                      style={{
                        fontSize: 10,
                        padding: "3px 8px",
                        borderRadius: 4,
                        border: viewMode === "raw" ? "1px solid rgba(255,78,66,0.6)" : "1px solid rgba(255,255,255,0.15)",
                        background: viewMode === "raw" ? "rgba(255,78,66,0.15)" : "rgba(255,255,255,0.05)",
                        color: "white",
                        cursor: "pointer",
                        fontFamily: "monospace",
                        opacity: viewMode === "raw" ? 1 : 0.6,
                        transition: "opacity 0.2s",
                      }}
                      title="Show raw analysis values (pre-transform)"
                    >
                      RAW
                    </button>
                    <button
                      onClick={() => setViewMode("mapped")}
                      style={{
                        fontSize: 10,
                        padding: "3px 8px",
                        borderRadius: 4,
                        border: viewMode === "mapped" ? "1px solid rgba(255,78,66,0.6)" : "1px solid rgba(255,255,255,0.15)",
                        background: viewMode === "mapped" ? "rgba(255,78,66,0.15)" : "rgba(255,255,255,0.05)",
                        color: "white",
                        cursor: "pointer",
                        fontFamily: "monospace",
                        opacity: viewMode === "mapped" ? 1 : 0.6,
                        transition: "opacity 0.2s",
                      }}
                      title="Show post-processed parameter values (after sensitivity + invert)"
                    >
                      MAPPED
                    </button>
                  </div>
                </div>
              </div>
              
              <div className="param-feature-grid" style={{ display: "grid", gap: 10, flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto" }}>
                {PARAMETER_IDS.map((paramId) => {
                  const label = PARAMETER_LABELS[paramId];
                  const featureKey = PARAMETER_TO_FEATURE_KEY[paramId];
                  const selected = featureToMorph[featureKey] ?? [];
                  const isOpen = !!open[featureKey];
                  const settings = parameterSettings[paramId] || { sensitivity: 0.5, invert: false, HIG: false, art: false };
                  const isEnergy = paramId === "Energy";
                  
                  // Debug: Show HIG status and intensity value (temporary)
                  const currentIntensityForHIG = getCurrentIntensityForHIG();
                  const higGateOpen = !settings.HIG || currentIntensityForHIG >= 0.5;
                  
                  return (
                    <div
                      key={paramId}
                      className="param-feature-item"
                      style={{
                        padding: 10,
                        borderRadius: 12,
                        border: "1px solid rgba(255,255,255,0.08)",
                        background: "rgba(0,0,0,0.25)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div 
                        className="param-label-row"
                        style={{ 
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 12, minWidth: 0 }}>{label}</div>
                        
                        {/* Sensitivity slider - between label and inv */}
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, maxWidth: 120 }}>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={settings.sensitivity}
                            onChange={(e) => {
                              const newSensitivity = Number(e.target.value);
                              setParameterSettings((prev) => ({
                                ...prev,
                                [paramId]: { ...(prev[paramId] || { sensitivity: 0.5, invert: false, HIG: false, art: false }), sensitivity: newSensitivity },
                              }));
                            }}
                            style={{ 
                              width: "100%",
                              accentColor: "rgb(255,78,66)",
                              cursor: "pointer",
                            }}
                            title={`Sensitivity: ${(settings.sensitivity * 100).toFixed(0)}%`}
                          />
                        </div>
                        
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            cursor: "pointer",
                            userSelect: "none",
                            opacity: 0.9,
                            flexShrink: 0,
                          }}
                          title="Invert: 0 lyd => 1 signal, 1 lyd => 0 signal"
                        >
                          <input
                            type="checkbox"
                            className="ui-toggle"
                            checked={settings.invert}
                            onChange={() => {
                              setParameterSettings((prev) => ({
                                ...prev,
                                [paramId]: { ...(prev[paramId] || { sensitivity: 0.5, invert: false, HIG: false, art: false }), invert: !settings.invert },
                              }));
                            }}
                          />
                          <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.75 }}>inv</span>
                        </label>
                        
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            cursor: "pointer",
                            userSelect: "none",
                            opacity: 0.9,
                            flexShrink: 0,
                          }}
                          title="HIG: Mutes parameter when Intensity < 0.5"
                        >
                          <input
                            type="checkbox"
                            className="ui-toggle"
                            checked={settings.HIG ?? false}
                            onChange={() => {
                              setParameterSettings((prev) => ({
                                ...prev,
                                [paramId]: { ...(prev[paramId] || { sensitivity: 0.5, invert: false, HIG: false, art: false }), HIG: !(settings.HIG ?? false) },
                              }));
                            }}
                          />
                          <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.75 }}>hig</span>
                        </label>
                        
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            cursor: "pointer",
                            userSelect: "none",
                            opacity: 0.9,
                            flexShrink: 0,
                          }}
                          title="ART: Holds peak value between triggers, alternates polarity"
                        >
                          <input
                            type="checkbox"
                            className="ui-toggle"
                            checked={settings.art ?? false}
                            onChange={() => {
                              setParameterSettings((prev) => ({
                                ...prev,
                                [paramId]: { ...(prev[paramId] || { sensitivity: 0.5, invert: false, HIG: false, art: false }), art: !(settings.art ?? false) },
                              }));
                            }}
                          />
                          <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.75 }}>art</span>
                        </label>
                      </div>
                      
                      {/* Debug: Show HIG status (temporary) - appears under the parameter box */}
                      {settings.HIG && (
                        <div style={{ 
                          fontSize: 9, 
                          fontFamily: "monospace", 
                          opacity: 0.6,
                          color: higGateOpen ? "rgb(100,255,100)" : "rgb(255,100,100)",
                          padding: "2px 4px",
                          background: "rgba(0,0,0,0.3)",
                          borderRadius: 4,
                          marginTop: -4,
                          textAlign: "right",
                          alignSelf: "flex-end",
                        }}>
                          {getCurrentIntensityForHIG().toFixed(2)} {higGateOpen ? "OPEN" : "MUTED"}
                        </div>
                      )}
                      
                      {/* Debug readout for Energy parameter */}
                      {isEnergy && (
                        <div style={{
                          fontSize: 9,
                          fontFamily: "monospace",
                          opacity: 0.6,
                          padding: "4px 6px",
                          background: "rgba(0,0,0,0.3)",
                          borderRadius: 4,
                          border: "1px solid rgba(255,255,255,0.05)",
                        }}>
                          raw: {(uiFeatures.rms || 0).toFixed(3)} | sens: {settings.sensitivity.toFixed(2)} | inv: {settings.invert ? "1" : "0"} | final: {(avatarFeatures.rms || 0).toFixed(3)}
                        </div>
                      )}
                      
                      <MiniKick featureKey={featureKey} canvasMapRef={canvasMapRef} height={16} />

                      <div style={{ marginTop: 8 }}>
                        <button
                          className="param-route-button"
                          onClick={() => setOpen((prev) => ({ ...prev, [featureKey]: !prev[featureKey] }))}
                          style={{
                            width: "100%",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                            padding: "8px 10px",
                            borderRadius: 10,
                            border: "1px solid rgba(255,255,255,0.10)",
                            background: "rgba(255,255,255,0.04)",
                            color: "white",
                            cursor: "pointer",
                            fontSize: 11,
                          }}
                        >
                          <span style={{ fontSize: 11, opacity: 0.7 }}>Route</span>
                          <span style={{ fontFamily: "monospace", fontSize: 11, opacity: 0.9 }}>
                            {selectionLabelForFeature(featureKey)}
                            <span style={{ opacity: 0.7, marginLeft: 8 }}>{isOpen ? "▴" : "▾"}</span>
                          </span>
                        </button>

                        {isOpen && (
                          <div
                            style={{
                              marginTop: 8,
                              padding: 10,
                              borderRadius: 10,
                              border: "1px solid rgba(255,255,255,0.10)",
                              background: "rgba(0,0,0,0.35)",
                            }}
                          >
                            {/* RANDOM */}
                            <label
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                padding: "6px 8px",
                                borderRadius: 10,
                                border: "1px solid rgba(255,255,255,0.10)",
                                background: selected.includes(RANDOM_KEY) ? "rgba(255,78,66,0.16)" : "rgba(255,255,255,0.03)",
                                cursor: "pointer",
                                userSelect: "none",
                                marginBottom: 8,
                              }}
                            >
                              <input
                                type="checkbox"
                                className="ui-toggle"
                                checked={selected.includes(RANDOM_KEY)}
                                onChange={() => toggleParameterTarget(paramId, RANDOM_KEY)}
                              />
                              <span style={{ fontFamily: "monospace", fontSize: 11 }}>random</span>
                              <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.6, marginLeft: "auto" }}>
                                trigger
                              </span>
                            </label>

                            {/* LOOP */}
                            <label
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                padding: "6px 8px",
                                borderRadius: 10,
                                border: "1px solid rgba(255,255,255,0.10)",
                                background: selected.includes(LOOP_KEY) ? "rgba(255,78,66,0.12)" : "rgba(255,255,255,0.03)",
                                cursor: "pointer",
                                userSelect: "none",
                                marginBottom: 10,
                              }}
                            >
                              <input
                                type="checkbox"
                                className="ui-toggle"
                                checked={selected.includes(LOOP_KEY)}
                                onChange={() => toggleParameterTarget(paramId, LOOP_KEY)}
                              />
                              <span style={{ fontFamily: "monospace", fontSize: 11 }}>loop</span>
                              <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.6, marginLeft: "auto" }}>
                                trigger
                              </span>
                            </label>

                            <div style={{ height: 1, background: "rgba(255,255,255,0.08)", marginBottom: 10 }} />

                            {AUDIO_MORPH_OPTIONS.length === 0 ? (
                              <div style={{ fontSize: 11, opacity: 0.7 }}>No morph keys found yet. (Model loading?)</div>
                            ) : (
                              <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 6 }}>
                                {AUDIO_MORPH_OPTIONS.map((m) => {
                                  const checked = selected.includes(m);
                                  return (
                                    <label
                                      key={m}
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 8,
                                        padding: "6px 8px",
                                        borderRadius: 10,
                                        border: "1px solid rgba(255,255,255,0.08)",
                                        background: checked ? "rgba(255,78,66,0.14)" : "rgba(255,255,255,0.03)",
                                        cursor: "pointer",
                                        userSelect: "none",
                                        opacity: selected.includes(RANDOM_KEY) ? 0.5 : 1,
                                      }}
                                      title={selected.includes(RANDOM_KEY) ? "Disable random to select specific morphs" : ""}
                                    >
                                      <input
                                        type="checkbox"
                                        className="ui-toggle"
                                        checked={checked}
                                        onChange={() => toggleParameterTarget(paramId, m)}
                                        disabled={selected.includes(RANDOM_KEY)}
                                      />
                                      <span style={{ fontFamily: "monospace", fontSize: 11 }}>{m}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}

                            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12 }}>
                              <button
                                onClick={() => clearParameterTargets(paramId)}
                                style={{
                                  fontSize: 11,
                                  padding: "6px 10px",
                                  borderRadius: 10,
                                  border: "1px solid rgba(255,255,255,0.10)",
                                  background: "rgba(255,255,255,0.04)",
                                  color: "white",
                                  cursor: "pointer",
                                }}
                              >
                                Clear
                              </button>

                              <button
                                onClick={() => setOpen((prev) => ({ ...prev, [featureKey]: false }))}
                                style={{
                                  fontSize: 11,
                                  padding: "6px 10px",
                                  borderRadius: 10,
                                  border: "1px solid rgba(255,255,255,0.10)",
                                  background: "rgba(255,255,255,0.04)",
                                  color: "white",
                                  cursor: "pointer",
                                }}
                              >
                                Done
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

                {/* User Controls */}
                <div style={{ paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: 12 }}>
                  <div className="user-controls-compact" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {/* tits */}
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ fontSize: 12, opacity: 0.85, minWidth: 50 }}>tits</div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={titsUI}
                        onChange={(e) => setTitsUI(Number(e.target.value))}
                        style={{ flex: 1, accentColor: "rgb(255,78,66)" }}
                      />
                      <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11, flexShrink: 0, minWidth: 40, textAlign: "right" }}>{titsUI.toFixed(2)}</div>
                    </div>

                    {/* butt */}
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ fontSize: 12, opacity: 0.85, minWidth: 50 }}>butt</div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={buttUI}
                        onChange={(e) => setButtUI(Number(e.target.value))}
                        style={{ flex: 1, accentColor: "rgb(255,78,66)" }}
                      />
                      <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11, flexShrink: 0, minWidth: 40, textAlign: "right" }}>{buttUI.toFixed(2)}</div>
                    </div>

                    {/* fitness */}
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ fontSize: 12, opacity: 0.85, minWidth: 50 }}>fitness</div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={fitnessUI}
                        onChange={(e) => setFitnessUI(Number(e.target.value))}
                        style={{ flex: 1, accentColor: "rgb(255,78,66)" }}
                      />
                      <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11, flexShrink: 0, minWidth: 40, textAlign: "right" }}>{fitnessUI.toFixed(2)}</div>
                    </div>
                  </div>
                </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
