// lib/audioTuning.ts
// ✅ BINARY / PUNCH preset

import type { ParameterId, ParameterSettings, ParameterSettingsMap } from "./parameterStorage";
import type { AudioFeatures } from "../components/AudioController";
import { mapParameter } from "./parameterMapping";
import { levelSource } from "./autoGain";

/**
 * Unified parameter computation: single source of truth for all 10 UI parameters
 * Applies sensitivity shaping, gate/pulse shaping, and invert to produce final outputs
 */

export type FeatureTuning = {
  gain: number;
  threshold: number;
  knee: number;
  curve: number;
  attackHz: number;
  releaseHz: number;
};

export type BandRange = { minHz: number; maxHz: number };

export type OnsetDetectorTuning = {
  diffGain: number;
  baseFollowHz: number;
  peakDecayPerSec: number; // kept for compat
  thresh: number; // 0..1
  cooldownMs: number; // ms
};

export type LegacyOnsetTuning = {
  fluxGain: number;
  fluxAttackHz: number;
  threshFollowHz: number;
  margin: number;
  rmsGate: number;
  onsetGain: number;
  onsetCurve: number;
  peakDecayPerSec: number;
};

export type AudioTuning = {
  analyser: { fftSize: 1024 | 2048 | 4096; smoothingTimeConstant: number };
  bands: { low: BandRange; mid: BandRange; high: BandRange };
  features: {
    rms: FeatureTuning;
    low: FeatureTuning;
    mid: FeatureTuning;
    high: FeatureTuning;
    centroid: FeatureTuning;
    spread: FeatureTuning;
    flux: FeatureTuning;
    zcr: FeatureTuning;
    envelope: FeatureTuning;

    onset: OnsetDetectorTuning; // (kept for compat)
    onsetLow: OnsetDetectorTuning;
    onsetHigh: OnsetDetectorTuning;

    legacyOnset?: {
      onset: LegacyOnsetTuning;
      onsetLow: LegacyOnsetTuning;
      onsetHigh: LegacyOnsetTuning;
    };
  };

  onsetTrigger: { threshNorm: number; minGapMs: number; peakDecayPerSec: number; flashMs: number };

  ui: { defaultAnalysisGain: number; defaultOutputVol: number };
  
  lighting: {
    inputTrim: number;        // Manual multiplier for lighting input (before AGC)
    agc: {
      targetRms: number;     // RMS level AGC tries to achieve
      minGain: number;        // Minimum AGC gain
      maxGain: number;        // Maximum AGC gain
      attackHz: number;       // Fast attack for gain changes
      releaseHz: number;     // Slow release for gain changes
    };
    inputGain: number;        // Manual multiplier for lighting input (before processing)
    intensity: {
      wSlow: number;          // Weight for slow component (stable energy/mood)
      wFast: number;          // Weight for fast component (transients)
      wCalm: number;          // Weight for sustainedness penalty (negative)
      pulseHit: number;       // Pulse envelope hit value when onset detected
      pulseDecayTau: number;  // Pulse envelope decay time constant (seconds)
      slewRise: number;        // Max rise per second (slew rate limiter)
      slewFall: number;        // Max fall per second (slow fallback)
      attackHz: number;        // Attack smoothing rate (Hz)
      releaseHz: number;       // Release smoothing rate (Hz) - slow fallback
      autoGain: {
        enabled: boolean;     // Enable adaptive auto-gain
        targetMean: number;   // Target mean value for auto-gain
        emaTau: number;       // EMA time constant for error tracking (seconds)
        speed: number;        // Gain adjustment speed
        min: number;          // Minimum gain
        max: number;          // Maximum gain
      };
      motionCountRef: number; // Reference for motion count normalization (if used)
      motionEps: number;      // Threshold for detecting parameter motion (if used)
      motionEnergyGain: number; // Gain for motion energy normalization (if used)
    };
    color: {
      darkBias: number;       // Bias toward dark (0..1, 0.5 = neutral)
      dynGain: number;       // Gain for color dynamics/motion
      pulseDecayTau: number; // Pulse envelope decay time constant (seconds)
      slewRise: number;      // Max rise per second (slew rate limiter)
      slewFall: number;      // Max fall per second (slow fallback)
      attackHz: number;      // Attack smoothing rate (Hz)
      releaseHz: number;     // Release smoothing rate (Hz) - slow fallback
      autoGain: {
        enabled: boolean;    // Enable adaptive auto-gain
        targetMean: number;  // Target mean value for auto-gain
        emaTau: number;      // EMA time constant for error tracking (seconds)
        speed: number;       // Gain adjustment speed (slower than intensity)
        min: number;         // Minimum gain
        max: number;         // Maximum gain
      };
    };
    silence: {
      rms: number;          // RMS threshold for silence detection
      env: number;          // Envelope threshold for silence detection
      holdMs: number;         // Hold time before considering silent
    };
    aiMix: {
      intensityAiWeight: number;      // Weight for AI energy in intensity (0..1)
      intensityOnsetWeight: number;    // Weight for DSP onset in intensity (0..1)
      colorAiWeight: number;          // Weight for AI darkness in color (0..1)
      colorCentroidWeight: number;    // Weight for DSP centroid in color (0..1)
      updateIntervalMs: number;      // How often AI brain updates (ms)
    };
  };
};

export const AUDIO_TUNING: AudioTuning = {
  analyser: {
    fftSize: 4096,
    smoothingTimeConstant: 0.0,
  },

  bands: {
    low: { minHz: 20, maxHz: 80 },
    mid: { minHz: 100, maxHz: 400 },
    high: { minHz: 500, maxHz: 10000 },
  },

  features: {
    rms: { gain: 2.0, threshold: 0.0, knee: 0.0, curve: 0.8, attackHz: 0.6, releaseHz: 0.6 }, // Reduced gain since we now have headroom in normalization

    low: { gain: 1.2, threshold: 0.4, knee: 0.0, curve: 10.0, attackHz: 10.0, releaseHz: 1 },
    mid: { gain: 1.2, threshold: 0.3, knee: 2.0, curve: 5.0, attackHz: 10, releaseHz: 1 },
    high: { gain: 1.6, threshold: 0.2, knee: 3.0, curve: 2.0, attackHz: 10, releaseHz: 5 },

    centroid: { gain: 3.5, threshold: 0.0, knee: 10.0, curve: 0.0, attackHz: 1, releaseHz: 0.5 }, // Increased gain for more reactivity
    spread: { gain: 4.5, threshold: 0.1, knee: 0.0, curve: 5.0, attackHz: 100, releaseHz: 10 },

    flux: { gain: 6.0, threshold: 0.1, knee: 20.0, curve: 0.0, attackHz: 1, releaseHz: 1 }, // Increased gain for more reactivity
    zcr: { gain: 5, threshold: 0.5, knee: 0.0, curve: 5.0, attackHz: 100, releaseHz: 30 },

    envelope: { gain: 10.0, threshold: 0.0, knee: 10.0, curve: 0.0, attackHz: 0.5, releaseHz: 0.5 },

    // ---------------------------------------------------
    // ✅ ONSET SETTINGS (ONLY CHANGES BELOW)
    //
    // Goal:
    // - onsetLow = heavy beats: rarer triggers + long "tail"
    // - onsetHigh = transients: frequent + snappy
    // - Keep "onset" object for compat but neutralized
    // ---------------------------------------------------

    // ✅ onset (normal) disabled / neutral (kept for compat)
    onset: {
      diffGain: 0.0,
      baseFollowHz: 0.25,
      peakDecayPerSec: 5.5,
      thresh: 0.4,
      cooldownMs: 50,
    },

    // ✅ LOW = heavy beats (rare + long feedback)
    onsetLow: {
      diffGain: 7.0,        // Reduced from 10.0 - less sensitive to kicks
      baseFollowHz: 10.35,   // keep your number
      peakDecayPerSec: 0.2, // LONGER tail (smaller = slower decay in your current engine usage)
      thresh: 0.8,          // Higher threshold - rarer triggers (was 0.7)
      cooldownMs: 1200,       // Longer cooldown - less frequent (was 1000)
    },

    // ✅ HIGH = snappy transients (often + short feedback)
    onsetHigh: {
      diffGain: 7.0,        // Reduced from 10.0 - less sensitive
      baseFollowHz: 1.6,     // keep your number
      peakDecayPerSec: 4.0,  // SHORTER tail (bigger = faster decay in your current engine usage)
      thresh: 0.3,          // Higher threshold - less sensitive (was 0.2)
      cooldownMs: 50,        // Longer cooldown - less frequent (was 30)
    },

    // ✅ Legacy engine: tune tails + selectivity while keeping your other numbers
    legacyOnset: {
      onset: {
        fluxGain: 0.0, // keep disabled
        fluxAttackHz: 30,
        threshFollowHz: 1.8,
        margin: 0.07,
        rmsGate: 0.03,
        onsetGain: 2.8,
        onsetCurve: 2.5,
        peakDecayPerSec: 10.9,
      },

      // ✅ legacy LOW = heavy + long tail + rarer
      onsetLow: {
        fluxGain: 1.5,        // Extremely reduced from 9.0 - very minimal sensitivity
        fluxAttackHz: 1,      // keep your number
        threshFollowHz: 1.8,  // keep your number
        margin: 0.35,         // Extremely increased from 0.07 - extremely high margin (extremely rare)
        rmsGate: 0.30,        // Extremely increased from 0.08 - extremely strict gate (extremely rare)
        onsetGain: 0.7,       // Extremely reduced from 2.0 - extremely low output
        onsetCurve: 8.0,      // Increased from 5.5 - very steep curve (very binary)
        peakDecayPerSec: 3.0, // longer tail (bigger = slower decay in legacy engine)
      },

      // ✅ legacy HIGH = snappy + frequent
      onsetHigh: {
        fluxGain: 9.0,        // keep your number
        fluxAttackHz: 100,    // keep your number
        threshFollowHz: 1.8,  // keep your number
        margin: 0.07,         // keep your number
        rmsGate: 0.02,        // keep your number
        onsetGain: 2.0,       // keep your number
        onsetCurve: 1.5,      // keep your number
        peakDecayPerSec: 0.2 // snappy tail (smaller implying faster decay in your earlier usage)
      },
    },
  },

  onsetTrigger: {
    threshNorm: 0.8,
    minGapMs: 400,
    peakDecayPerSec: 10.8,
    flashMs: 250,
  },

  ui: {
    defaultAnalysisGain: 2.0,
    defaultOutputVol: 0.5,
  },
  
  lighting: {
    inputTrim: 1.0,        // Manual multiplier for lighting input (before AGC)
    agc: {
      targetRms: 0.10,     // RMS level AGC tries to achieve
      minGain: 0.5,        // Minimum AGC gain
      maxGain: 30.0,       // Maximum AGC gain
      attackHz: 8.0,       // Fast attack for gain changes
      releaseHz: 0.6,      // Slow release for gain changes
    },
    inputGain: 1.0,        // Manual multiplier for lighting input (before processing)
    intensity: {
      wSlow: 0.70,          // Weight for slow component (stable energy/mood)
      wFast: 0.45,          // Weight for fast component (transients)
      wCalm: 0.55,          // Weight for sustainedness penalty (negative)
      pulseHit: 0.6,        // Pulse envelope hit value when onset detected
      pulseDecayTau: 0.35,  // Pulse envelope decay time constant (seconds) - increased for smoother pulses
      slewRise: 1.5,        // Max rise per second (slew rate limiter) - fast attack, responsive
      slewFall: 0.15,       // Max fall per second (slow fallback) - much slower falloff
      attackHz: 4.0,        // Attack smoothing rate (Hz) - fast attack, responsive
      releaseHz: 0.20,      // Release smoothing rate (Hz) - much slower fallback (~5s time constant)
      autoGain: {
        enabled: true,      // Enable adaptive auto-gain
        targetMean: 0.45,   // Target mean value for auto-gain
        emaTau: 1.2,        // EMA time constant for error tracking (seconds)
        speed: 0.4,         // Gain adjustment speed - reduced for slower, more stable gain
        min: 0.6,           // Minimum gain
        max: 2.2,           // Maximum gain
      },
      motionCountRef: 8.0,  // Reference for motion count normalization (if used)
      motionEps: 0.02,      // Threshold for detecting parameter motion (if used)
      motionEnergyGain: 15.0, // Gain for motion energy normalization (if used)
    },
    color: {
      darkBias: 0.5,        // Bias toward dark (0..1, 0.5 = neutral)
      dynGain: 0.35,        // Gain for color dynamics/motion
      pulseDecayTau: 0.40,  // Pulse envelope decay time constant (seconds) - increased for smoother pulses
      slewRise: 1.2,        // Max rise per second (slew rate limiter) - fast attack, responsive
      slewFall: 0.12,       // Max fall per second (slow fallback) - much slower falloff
      attackHz: 3.5,        // Attack smoothing rate (Hz) - fast attack, responsive
      releaseHz: 0.15,      // Release smoothing rate (Hz) - much slower fallback (~6.7s time constant)
      autoGain: {
        enabled: true,      // Enable adaptive auto-gain
        targetMean: 0.55,   // Target mean value for auto-gain
        emaTau: 1.6,        // EMA time constant for error tracking (seconds)
        speed: 0.25,        // Gain adjustment speed - reduced for slower, more stable gain
        min: 0.7,           // Minimum gain
        max: 1.6,           // Maximum gain
      },
    },
    silence: {
      rms: 0.015,          // RMS threshold for silence detection
      env: 0.012,          // Envelope threshold for silence detection
      holdMs: 200,        // Hold time before considering silent
    },
    aiMix: {
      intensityAiWeight: 0.75,      // Weight for AI energy in intensity (0..1)
      intensityOnsetWeight: 0.25,   // Weight for DSP onset in intensity (0..1)
      colorAiWeight: 0.85,          // Weight for AI darkness in color (0..1)
      colorCentroidWeight: 0.15,    // Weight for DSP centroid in color (0..1)
      updateIntervalMs: 1000,       // How often AI brain updates (ms, default 1000ms)
    },
  },
};

// ============================================================================
// UI Parameter Computation (Single Source of Truth)
// ============================================================================

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Gate state for per-parameter hysteresis and pulse tracking
 * Stored in module scope to persist across React rerenders
 */
interface ParameterGateState {
  // For gate-style params
  gateValue: number; // 0 or 1
  // For event-style params
  lastPulseTime: number;
  lastPulseEndTime: number;
  lastRawValue: number;
}

// Module-scoped gate state map (persists across calls, outside React lifecycle)
const parameterGateStates = new Map<ParameterId, ParameterGateState>();

// Density counter tracking (managed internally, reset when needed)
let densityOnsetTimes: number[] = [];
let lastDensityUpdate = 0;

/**
 * ============================================================================
 * PARAMETER GAIN CONFIGURATION
 * ============================================================================
 * Easy-to-tweak gain multipliers for each parameter.
 * Applied BEFORE sensitivity shaping, so sensitivity slider still works on top.
 * 
 * Default: 1.0 (no gain change)
 * Increase for more sensitivity: 1.5, 2.0, etc.
 * Decrease for less sensitivity: 0.5, 0.75, etc.
 */
const PARAMETER_GAIN: Record<ParameterId, number> = {
  Energy: 1.2,  // Increased for more reactivity (rms was too suppressed)
  LOW: 1.0,
  MID: 1.0,
  HIGH: 1.0,
  Beat: 1.3,    // Increase for stronger beat detection (e.g., 1.5, 2.0)
  Kick: 2.5,    // Increased for more kick in MAPPED mode (raw is reduced, but mapped is boosted)
  Density: 1.0,
  Noise: 1.5,
  Motion: 1.0,
  Brightness: 0.5,
};

/**
 * ============================================================================
 * PARAMETER CONTRAST CURVE CONFIGURATION
 * ============================================================================
 * Contrast curves for parameters (applied after gain, before sensitivity).
 * 
 * Exponent > 1.0: More contrast (higher highs, lower lows)
 * Exponent < 1.0: Less contrast (compressed range)
 * Exponent = 1.0: No curve (linear)
 * 
 * Example: 2.0 = strong contrast, 0.5 = compressed, 1.0 = no change
 */
const PARAMETER_CONTRAST: Partial<Record<ParameterId, number>> = {
  Energy: 3.5,  // Very strong contrast: extreme highs, extreme lows for maximum dynamics
  Density: 2.0,  // Higher contrast: pushes lows down, highs up
  // Kick: no contrast curve - let it use full range for maximum impact in MAPPED
  // Add other parameters as needed
};

/**
 * Map raw audio features to parameter raw values
 */
type ParameterToFeatureMapper = (features: AudioFeatures, densityCounter: number) => number;

const PARAMETER_TO_FEATURE: Record<ParameterId, ParameterToFeatureMapper> = {
  Energy: (f) => f.rms || f.envelope || 0,
  LOW: (f) => f.low,
  MID: (f) => f.mid,
  HIGH: (f) => f.high,
  Beat: (f) => f.onsetLow || f.onsetHigh || f.onset || 0,
  Kick: (f) => {
    // Extremely reduced sensitivity: extremely high threshold and extremely low multiplier
    if (f.onsetLow > 0.4) return f.onsetLow * 0.3; // Extremely high threshold (was 0.25), extremely reduced output (was 0.5)
    const beat = f.onsetLow || f.onsetHigh || f.onset || 0;
    return beat > 0.8 && f.low > 0.8 ? Math.min(1, beat * f.low * 0.7) : 0; // Extremely high thresholds (was 0.6), extremely low multiplier (was 1.0)
  },
  Density: (f, counter) => clamp01(counter / 30), // Normalized density counter
  Noise: (f) => f.zcr,
  Motion: (f) => f.flux,
  Brightness: (f) => f.centroid,
};

/**
 * Apply sensitivity shaping: gain + curve
 * Higher sensitivity = higher gain + lower curve = easier to trigger
 * 
 * NOTE: For continuous parameters (ENERGY, LOW, MID, HIGH, Density), the curve is gentler
 * to avoid binary behavior in MAPPED mode.
 */
function applySensitivityMapping(raw: number, sensitivity: number, isContinuous: boolean = false, paramId?: ParameterId): number {
  // Apply gain: lerp(0.5, 2.5, sensitivity)
  const gain = 0.5 + (2.5 - 0.5) * sensitivity;
  let gained = clamp01(raw * gain);
  
  // Apply curve
  if (isContinuous) {
    // For Energy, use steeper curve for more dynamics (even before contrast)
    if (paramId === "Energy") {
      // Steeper curve for Energy: 0.6-1.4 range (more dynamic than other continuous params)
      const curve = 1.4 - (1.4 - 0.6) * sensitivity; // Range: 0.6-1.4 (steeper for dynamics)
      gained = Math.pow(clamp01(gained), curve);
    } else {
      // CONTINUOUS MODE: Gentler curve (0.8-1.2 range) for organic motion
      // Higher sensitivity = slightly steeper curve, but still gentle
      const curve = 1.2 - (1.2 - 0.8) * sensitivity; // Range: 0.8-1.2 (gentler than binary mode)
      gained = Math.pow(clamp01(gained), curve);
    }
  } else {
    // BINARY MODE: Original aggressive curve for on/off behavior
    // Apply curve to make it more "on/off": v ** lerp(1.6, 0.6, sensitivity)
    const curve = 1.6 - (1.6 - 0.6) * sensitivity;
    gained = Math.pow(clamp01(gained), curve);
  }
  
  return clamp01(gained);
}

/**
 * Gate-style parameters: Energy, LOW, MID, HIGH, Density, Noise, Motion, Brightness
 * Uses hysteresis to avoid flicker
 */
function applyGateStyle(raw: number, sensitivity: number): { threshold: number; low: number; high: number } {
  // Compute threshold: high sensitivity => lower threshold (easier to trigger)
  // lerp(0.75, 0.15, sensitivity)
  const threshold = 0.75 - (0.75 - 0.15) * sensitivity;
  
  // Hysteresis: high and low thresholds
  const high = threshold;
  const low = Math.max(0, threshold - 0.08);
  
  return { threshold, low, high };
}

/**
 * Event-style parameters: Beat, Kick
 * Outputs pulses on rising edge
 */
function applyEventStyle(raw: number, sensitivity: number, paramId?: ParameterId): { threshold: number; cooldownMs: number } {
  // For Kick, use lower threshold and shorter cooldown for more reactivity in MAPPED mode
  if (paramId === "Kick") {
    // Lower threshold for Kick = easier to trigger
    const threshold = 0.65 - (0.65 - 0.10) * sensitivity; // Was 0.75-0.15, now 0.65-0.10
    // Shorter cooldown for Kick = more frequent pulses
    const cooldownMs = 80 + (180 - 80) * (1 - sensitivity); // Was 120-220, now 80-180
    return { threshold, cooldownMs };
  }
  
  // Default for Beat
  // Compute threshold: high sensitivity => lower threshold (easier to trigger)
  const threshold = 0.75 - (0.75 - 0.15) * sensitivity;
  
  // Cooldown: range 120-220ms
  const cooldownMs = 120 + (220 - 120) * (1 - sensitivity);
  
  return { threshold, cooldownMs };
}

/**
 * Compute final parameter outputs from raw audio features
 * 
 * @param rawFeatures - Raw audio analysis values (0..1)
 * @param uiParamSettings - Per-parameter sensitivity and invert settings
 * @param nowMs - Current time in milliseconds
 * @param dtSec - Delta time in seconds (for decay/state updates)
 * @returns Object with 10 computed parameters (0..1 or 0/1)
 */
export function computeUiParameters(
  rawFeatures: AudioFeatures,
  uiParamSettings: ParameterSettingsMap,
  nowMs: number,
  dtSec: number,
  lightingIntensity?: number, // Optional: lighting Intensity for HIG (High Intensity Gate)
  isWorldData?: boolean // When true: Kick=onsetHigh (Atmosphere), Density=spread (Cybermap) - direct source mapping
): Record<ParameterId, number> {
  // Update density counter: count onsets over rolling window (1.5 seconds) - only for audio mode
  const WINDOW_MS = 1000;
  const validTimes = densityOnsetTimes.filter((t) => nowMs - t <= WINDOW_MS);
  if (!isWorldData) {
    const beat = rawFeatures.onsetLow || rawFeatures.onsetHigh || rawFeatures.onset || 0;
    if (beat > 0.5 && nowMs - lastDensityUpdate > 80) {
      validTimes.push(nowMs);
      lastDensityUpdate = nowMs;
    }
  }
  densityOnsetTimes = validTimes;
  const densityCounter = validTimes.length;
  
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
  
  const results: Record<ParameterId, number> = {} as Record<ParameterId, number>;
  
  // Parameters that should bypass sensitivity/gate processing in MAPPED mode (MAPPED = RAW)
  const BYPASS_MAPPED_PROCESSING: Set<ParameterId> = new Set([
    "Beat",
    "Kick",
    "Density",
    "Noise",
    "Motion",
    "Brightness",
  ]);
  
  for (const paramId of PARAMETER_IDS) {
    // Get raw value from audio features (World Data: use direct source mapping for Kick/Density)
    let rawValue: number;
    if (isWorldData && paramId === "Kick") {
      rawValue = rawFeatures.onsetHigh ?? 0; // Atmosphere
    } else if (isWorldData && paramId === "Density") {
      rawValue = rawFeatures.spread ?? 0; // Cybermap
    } else {
      rawValue = PARAMETER_TO_FEATURE[paramId](rawFeatures, densityCounter);
    }
    
    // Apply parameter-specific gain multiplier (easy to tweak)
    // NOTE: World Data – bruk gain 1.0 så kildedata ikkje blir forstørra og låst (f.eks. 0.35*2.5=0.875)
    const gain = isWorldData ? 1.0 : (PARAMETER_GAIN[paramId] ?? 1.0);
    let raw = clamp01(rawValue * gain);
    
    // Apply mapping layer: RAW -> MAPPED
    // For Beat, Kick, Density, Noise, Motion, Brightness: identity mapping (MAPPED = RAW)
    // For other parameters: uses their mapping config (or identity if not configured)
    let mapped = mapParameter(paramId, raw, dtSec);

    // Automatic gain: recent peaks of each source reach the top of its range after the fixed
    // gain below (1.5 for the first four, 1.75 for the rest). Beat and Kick are on/off pulses,
    // and World Data is already calibrated per source, so those keep their level.
    if (!isWorldData && paramId !== "Beat" && paramId !== "Kick") {
      mapped = levelSource(paramId, mapped, BYPASS_MAPPED_PROCESSING.has(paramId) ? 0.57 : 0.66, nowMs);
    }
    
    // Get settings (default to sensitivity 0.5, invert false, HIG false)
    const settings = uiParamSettings[paramId] || { sensitivity: 0.5, invert: false, HIG: false };
    
    // Debug logging for HIG parameters (DEV only, throttled)
    if (process.env.NODE_ENV !== 'production' && settings.HIG) {
      const debugKey = `__higDebugEarly_${paramId}`;
      const lastLog = (window as any)[debugKey];
      if (!lastLog || nowMs - lastLog > 2000) {
        console.log(`[HIG EARLY] ${paramId}: rawValue=${rawValue.toFixed(3)}, raw=${raw.toFixed(3)}, mapped=${mapped.toFixed(3)}, lightingIntensity=${lightingIntensity !== undefined ? clamp01(lightingIntensity).toFixed(3) : 'undefined'}`);
        (window as any)[debugKey] = nowMs;
      }
    }
    
    // Apply HIG (High Intensity Gate) EARLY - before all other processing
    // If HIG is enabled and Intensity < 0.5, mute the parameter completely
    // Use the SAME intensity value that drives the lighting graph
    let higGateOpen = true; // Track HIG gate state for debugging
    if (settings.HIG && lightingIntensity !== undefined) {
      const intensity = clamp01(lightingIntensity);
      higGateOpen = intensity >= 0.5;
      if (!higGateOpen) {
        results[paramId] = 0.0;
        continue; // Skip all other processing for this parameter
      }
      // Gate is open - continue with normal processing
    }
    // If HIG is disabled OR lightingIntensity is undefined, skip HIG check and continue normally
    
    // For parameters that should match RAW: bypass sensitivity/gate processing, but apply sensitivity gain
    if (BYPASS_MAPPED_PROCESSING.has(paramId)) {
      // Apply sensitivity as a gain multiplier (0.5..3.0 range)
      // sensitivity 0.0 → gain 0.5 (reduce weak signals)
      // sensitivity 0.5 → gain 1.0 (no change, matches RAW)
      // sensitivity 1.0 → gain 3.0 (boost weak signals)
      const sensitivityGain = 0.5 + (3.0 - 0.5) * settings.sensitivity; // lerp(0.5, 3.0, sensitivity)
      let sensitivityMapped = clamp01(mapped * sensitivityGain);
      
      // Apply invert only (if configured)
      const final = settings.invert ? 1.0 - sensitivityMapped : sensitivityMapped;
      results[paramId] = clamp01(final);
      continue; // Skip sensitivity/gate processing
    }
    
    // For other parameters: continue with normal processing using mapped value
    raw = mapped;
    
    // Determine if this parameter should be continuous (for MAPPED mode organic behavior)
    const isContinuousParam = paramId === "Energy" || paramId === "LOW" || paramId === "MID" || paramId === "HIGH" || paramId === "Density";
    
    // Apply sensitivity shaping (gain + curve)
    // Use gentler curve for continuous parameters to avoid binary behavior
    let sensitivityValue = applySensitivityMapping(raw, settings.sensitivity, isContinuousParam, paramId);
    
    // Apply contrast curve AFTER sensitivity (so it's not flattened by gentle continuous curves)
    const contrast = PARAMETER_CONTRAST[paramId];
    if (contrast !== undefined && contrast !== 1.0) {
      sensitivityValue = Math.pow(clamp01(sensitivityValue), contrast);
    }
    
    // For Energy: Add dynamic range expansion (stretch the middle range)
    if (paramId === "Energy") {
      // Expand dynamic range: compress lows, expand highs
      // This makes quiet parts quieter and loud parts louder
      const expanded = sensitivityValue < 0.5 
        ? sensitivityValue * 0.7  // Compress lows (make quieter parts even quieter)
        : 0.35 + (sensitivityValue - 0.5) * 1.3; // Expand highs (make loud parts even louder)
      sensitivityValue = clamp01(expanded);
    }
    
    // Apply gate/pulse shaping based on parameter type
    const isEventStyle = paramId === "Beat" || paramId === "Kick";
    let gatedValue: number;
    
    // Get or initialize gate state for this parameter
    let gateState = parameterGateStates.get(paramId);
    if (!gateState) {
      gateState = {
        gateValue: 0,
        lastPulseTime: 0,
        lastPulseEndTime: 0,
        lastRawValue: 0,
      };
      parameterGateStates.set(paramId, gateState);
    }
    
    if (isEventStyle) {
      // Event-style: Beat, Kick - output pulses on rising edge
      const { threshold, cooldownMs } = applyEventStyle(sensitivityValue, settings.sensitivity, paramId);
      
      // Check if we're in the middle of a pulse
      const isPulseActive = nowMs < gateState.lastPulseEndTime;
      
      // Check if rising edge (crossing threshold from below)
      const prevRaw = gateState.lastRawValue ?? 0;
      const isRisingEdge = sensitivityValue >= threshold && prevRaw < threshold;
      
      // Check cooldown (only if not already in a pulse)
      const timeSinceLastPulse = nowMs - (gateState.lastPulseTime ?? 0);
      const canTrigger = !isPulseActive && timeSinceLastPulse >= cooldownMs;
      
      if (isPulseActive) {
        // Pulse is still active
        gatedValue = 1.0;
        gateState.lastRawValue = sensitivityValue;
      } else if (isRisingEdge && canTrigger) {
        // New pulse triggered
        // Longer pulse duration for Kick in MAPPED mode
        const pulseDurationMs = paramId === "Kick" ? 150 : 100; // 150ms for Kick, 100ms for Beat
        gatedValue = 1.0;
        gateState.lastPulseTime = nowMs;
        gateState.lastPulseEndTime = nowMs + pulseDurationMs;
        gateState.lastRawValue = sensitivityValue;
      } else {
        // No pulse
        gatedValue = 0.0;
        gateState.lastRawValue = sensitivityValue;
      }
    } else {
      // Gate-style: Energy, LOW, MID, HIGH, Density, Noise, Motion, Brightness
      // SPECIAL HANDLING: Make ENERGY, LOW, MID, HIGH, Density continuous (not binary) for organic MAPPED mode
      const isContinuousParam = paramId === "Energy" || paramId === "LOW" || paramId === "MID" || paramId === "HIGH" || paramId === "Density";
      
      if (isContinuousParam) {
        // CONTINUOUS MODE: Use sensitivityValue directly (already has gain + gentle curve applied)
        // No binary gate - values flow continuously for organic MAPPED mode behavior
        // The sensitivityValue already has:
        //   - Gain applied (0.5-2.5x based on sensitivity)
        //   - Gentle curve applied (0.8-1.2 exponent, not aggressive 0.6-1.6)
        // So we can use it directly without additional binary gating
        gatedValue = sensitivityValue; // Use continuous value directly
        
        // Update gate state for tracking (but don't use binary logic)
        gateState.lastRawValue = sensitivityValue;
        // Keep gateValue updated for potential future use, but use continuous value
        gateState.gateValue = gatedValue;
      } else {
        // BINARY MODE: Noise, Motion, Brightness - keep original binary gate behavior
        const { low, high } = applyGateStyle(sensitivityValue, settings.sensitivity);
        const currentGateValue = gateState.gateValue ?? 0;
        
        let newGateValue: number;
        
        // Hysteresis logic
        if (currentGateValue === 0) {
          // Gate is OFF: switch ON only if value crosses high threshold
          newGateValue = sensitivityValue >= high ? 1 : 0;
        } else {
          // Gate is ON: switch OFF only if value drops below low threshold
          newGateValue = sensitivityValue <= low ? 0 : 1;
        }
        
        gatedValue = newGateValue;
        gateState.gateValue = newGateValue;
        gateState.lastRawValue = sensitivityValue;
      }
    }
    
    // Store updated state
    parameterGateStates.set(paramId, gateState);
    
    // Apply invert LAST
    const final = settings.invert ? 1.0 - gatedValue : gatedValue;
    const resultValue = clamp01(final);
    
    // Debug logging for HIG (DEV only, throttled)
    if (process.env.NODE_ENV !== 'production' && settings.HIG) {
      const debugKey = `__higDebug_${paramId}`;
      const lastLog = (window as any)[debugKey];
      if (!lastLog || nowMs - lastLog > 2000) {
        console.log(`[HIG DEBUG] ${paramId}: higGateOpen=${higGateOpen}, gatedValue=${gatedValue.toFixed(3)}, final=${resultValue.toFixed(3)}, intensity=${lightingIntensity !== undefined ? clamp01(lightingIntensity).toFixed(3) : 'undefined'}`);
        (window as any)[debugKey] = nowMs;
      }
    }
    
    results[paramId] = resultValue;
  }
  
  return results;
}

/**
 * Reset all parameter gate states (useful for testing or reset)
 */
export function resetParameterStates(): void {
  parameterGateStates.clear();
  densityOnsetTimes = [];
  lastDensityUpdate = 0;
}
