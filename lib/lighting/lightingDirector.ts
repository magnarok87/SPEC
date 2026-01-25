/**
 * LightingDirector: Simple AUTO lighting computation
 *
 * SIMPLE RULES:
 * 1) INTENSITY (0..1) controls HUE across the full spectrum:
 *    - intensity01 = 0.0 -> YELLOW (HSL hue: 60°)
 *    - intensity01 = 1.0 -> RED (HSL hue: 0°/360°)
 *    - Smooth, monotonic progression through full spectrum
 *
 * 2) COLOR (0..1) controls ONLY SATURATION:
 *    - colour01 = 0.0 -> fully desaturated (grey/white)
 *    - colour01 = 1.0 -> fully saturated
 *    - Applies equally at ALL intensities and for ALL hues
 *
 * 3) INTENSITY also drives light rig morph (key/fill/rim/top) as before
 *
 * 4) INTENSITY sensitivity: high for fast hard techno (onset rates + flux)
 *
 * 5) INDEPENDENT AUTO-LEVELING: Lighting analysis is completely independent of global analysis gain
 *    All drivers (rates, flux, centroid, bands, zcr) use internal normalization that adapts automatically
 */

import type { LightingRawFeatures } from "../../components/AudioController";
import { AUDIO_TUNING } from "../audioTuning";

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const EPS = 1e-6;

// Helper: Exponential moving average smoothing
function arSmooth(prev: number, next: number, dtSec: number, attackHz: number, releaseHz: number): number {
  const rising = next > prev;
  const hz = Math.max(0.001, rising ? attackHz : releaseHz);
  const alpha = 1.0 - Math.exp(-2 * Math.PI * hz * Math.max(0.0005, dtSec));
  return prev + (next - prev) * alpha;
}

// Helper: Slew rate limiter (max change per second)
function slewLimit(prev: number, target: number, dtSec: number, maxRisePerSec: number, maxFallPerSec: number): number {
  const rise = maxRisePerSec * dtSec;
  const fall = maxFallPerSec * dtSec;
  if (target > prev) {
    return Math.min(prev + rise, target);
  }
  return Math.max(prev - fall, target);
}

// ============================================================================
// CONSTANTS
// ============================================================================

// INTENSITY: Transient rate tracking
const INTENSITY_WINDOW_SEC = 3.0; // Time window for event rate calculation (seconds)
const INTENSITY_WINDOW_MS = INTENSITY_WINDOW_SEC * 1000;

// INTENSITY: Rate thresholds (sensitive for fast techno)
const INTENSITY_IDLE_THRESHOLD = 0.75; // Below this: idle/calm (0.0-0.2 intensity)
const INTENSITY_RISE_START = 1.0; // Start of rapid climb (1/s -> 0.4 intensity)
const INTENSITY_RISE_END = 2.0; // End of rapid climb (2/s -> 0.7 intensity)
const INTENSITY_SATURATE_START = 2.5; // Start of saturation (2.5/s -> 0.85 intensity)
const INTENSITY_SATURATE_END = 4.0; // Full saturation (4/s -> 1.0 intensity)

// INTENSITY: Smoothing (faster attack/release for smooth, responsive movement)
const INTENSITY_ATTACK_TIME_SEC = 0.6; // Faster attack (0.45-0.8s) - responds quickly but smoothly
const INTENSITY_RELEASE_TIME_SEC = 2.5; // Faster release (1.8-3.2s) - smooth drift down
const INTENSITY_DEADBAND = 0.002; // Minimal deadband (≤0.003) - ignore tiny changes only
const INTENSITY_MAX_SLEW_PER_SEC = 0.38; // Max slew rate (0.30-0.45) - smooth but responsive
const INTENSITY_CONTRAST_EXPONENT = 1.35; // Contrast curve exponent - pushes mid values down, keeps highs
const INTENSITY_LOW_ENERGY_SUPPRESSION = 0.5; // Suppression multiplier for low-energy/sustained sounds
const INTENSITY_LOW_ENERGY_MAX = 0.35; // Max intensity when low-energy/sustained (hard clamp)

// COLOR: Smoothing (faster attack/release for smooth, responsive movement)
const COLOR_ATTACK_TIME_SEC = 0.6; // Faster attack (0.45-0.8s) - responds quickly but smoothly
const COLOR_RELEASE_TIME_SEC = 2.5; // Faster release (1.8-3.2s) - smooth drift down
const COLOR_DEADBAND = 0.002; // Minimal deadband (≤0.003) - ignore tiny changes only
const COLOR_MAX_SLEW_PER_SEC = 0.35; // Max slew rate (0.28-0.42) - smooth but responsive
const COLOR_CONTRAST_EXPONENT = 1.25; // Contrast curve exponent - increases separation
const COLOR_LOW_ENERGY_SUPPRESSION = 0.6; // Suppression multiplier for low-energy/sustained sounds

// INTENSITY: Feature weights (transient rates dominate for intensity detection)
const W_HIGH_RATE = 0.45; // High-frequency transient rate (sharp highs/hats)
const W_LOW_RATE = 0.45; // Low-frequency transient rate (kicks/beats) - combined rates = 90%
const W_FLUX = 0.10; // Spectral flux (secondary support, 10%)

// INTENSITY: Activity boost (increases intensity when many features are active simultaneously)
const ACTIVITY_THRESHOLD = 0.6; // Threshold for each activity indicator (0..1)
const ACTIVITY_BOOST = 0.4; // Boost multiplier (0.25-0.45 range, increased for better top-end)

// INTENSITY: High-end boost curve (expands upper range for intense tracks)
const INTENSITY_CURVE_EXPONENT = 0.55; // Exponent < 1 boosts high end (0.5 = aggressive, 0.7 = moderate)

// INTENSITY: Kick boost (increases intensity for rapid deep kicks - primary signal for hard techno)
const KICK_WINDOW_SEC = 3.0; // Time window for kick rate calculation (seconds) - same as INTENSITY_WINDOW_SEC
const KICK_RATE_MIN = 1.5; // Minimum kick rate (events/sec) - below this: no boost
const KICK_RATE_MAX = 10.0; // Maximum kick rate (events/sec) - above this: full boost
const KICK_BOOST = 0.35; // Kick boost multiplier (0.25-0.50 range, strong boost for deep kicks)
const DEEP_KICK_BONUS = 0.15; // Extra boost when deep kicks confirmed (lowShare > 0.45 AND kickRate01 high)
const DEEP_KICK_LOWSHARE_THRESHOLD = 0.45; // Low band share threshold for deep kick confirmation
const DEEP_KICK_RATE_THRESHOLD = 0.6; // Kick rate threshold (normalized 0..1) for deep kick bonus

// ENERGY CONFIRMATION: Prevents intensity/color from rising on calm tracks with fast rhythm only
const ENERGY_GATE_LOW = 0.15; // Energy threshold (0..1) - below this: intensity/color strongly suppressed (~0)
const ENERGY_GATE_HIGH = 0.35; // Energy threshold (0..1) - above this: intensity/color full (~1)
const ENERGY_SPECTRAL_WEIGHT = 0.3; // Weight for spectral fullness factor (0.2-0.4 range)
const ENERGY_ENVELOPE_WEIGHT = 0.7; // Weight for normalized envelope/RMS (0.6-0.8 range)

// SUSTAIN SUPPRESSION: Prevents intensity from rising on long, smooth sustained sounds (pads/tones)
const SUSTAIN_WEIGHT = 0.9; // Sustain suppression strength (0.8-0.95 range, strong suppression)
const SUSTAIN_ENVELOPE_SMOOTH_TIME_SEC = 2.5; // Time constant for envelope smoothness detection (2-3s)
const MIN_TRANSIENT_RATE = 0.15; // Minimum normalized onset rate (0..1) - below this: hard clamp down
const MIN_FLUX = 0.12; // Minimum normalized flux (0..1) - below this: hard clamp down
const TRANSIENT_GATE_MULT = 0.15; // Hard clamp multiplier when transient activity is too low
const LOW_ENERGY_THRESHOLD = 0.25; // Energy threshold (0..1) - below this: apply low-energy suppression
const HIGH_SUSTAIN_THRESHOLD = 0.6; // Sustain threshold (0..1) - above this: apply sustained sound suppression

// COLOR: Activity gate
const COLOR_MIN_ACTIVITY_RATE = 1.5; // Minimum combined onset rate for color to rise

// Silence detection (gain-invariant via noise floor tracking)
const SILENCE_NOISE_FLOOR_MULT = 1.5; // Silence if rms < noiseFloor * this
const SILENCE_DURATION_MS = 600; // Duration to confirm silence
const NOISE_FLOOR_TIME_CONSTANT_SEC = 10.0; // Slow tracking of noise floor

// HUE: Color spectrum mapping
const HUE_YELLOW = 60.0; // Yellow hue in degrees (HSL: 60°)
const HUE_RED = 0.0; // Red hue in degrees (HSL: 0°/360°)

// SATURATION: Direct mapping
const SATURATION_MIN = 0.0; // Minimum saturation (grayscale)
const SATURATION_MAX = 1.0; // Maximum saturation (fully saturated)

// AUTO-LEVELING: Internal normalization for lighting (independent of global gain)
const AUTOLEVEL_TIME_CONSTANT_SEC = 15.0; // 15s memory for auto-leveling (slow adaptation)
const AUTOLEVEL_MIN_RANGE = 0.05; // Minimum range to prevent collapse

// LIGHTING-SPECIFIC AUTO-GAIN CONTROL (AGC): Faster, more aggressive peak tracking for intensity/color
const LIGHTING_PEAK_DECAY_TAU_SEC = 2.5; // Peak decay time constant (1.5-4s range) - faster than general auto-level
const LIGHTING_PEAK_MIN = 0.05; // Minimum peak floor (raised from 0.01 to prevent over-normalization)
const LIGHTING_SHAPE_EXPONENT = 0.75; // Post-normalization shaping curve (0.6-0.9) - lifts low levels
const LIGHTING_SOFT_GATE_THRESHOLD = 0.02; // Soft gate threshold - suppress very low noise
const LIGHTING_SOFT_GATE_MULT = 0.3; // Soft gate multiplier for noise suppression
const LIGHTING_CEILING_GUARD = 0.95; // Ceiling guard - prevent constant pinning at 1.0

// LIGHTING AGC (AUTO-GAIN CONTROL): Target-based automatic leveling
const LIGHTING_AGC_TARGET = 0.6; // Target level (0.55-0.6 range) - AGC tries to bring signal to this level
const LIGHTING_AGC_ATTACK_HZ = 10.0; // Fast attack (6-12 Hz) - quickly responds to level changes
const LIGHTING_AGC_RELEASE_HZ = 0.6; // Slow release (0.4-1.2 Hz) - slowly releases gain
const LIGHTING_AGC_MIN_GAIN = 1.0; // Minimum gain (never reduce below 1.0)
const LIGHTING_AGC_MAX_GAIN = 30.0; // Maximum gain (increased from 20.0 for stronger leveling of low input)
const LIGHTING_AGC_SILENCE_GATE = 0.015; // Silence gate (0.01-0.02) - below this, release gain and output 0

// Onset detection (gain-invariant via relative threshold)
const ONSET_RELATIVE_THRESHOLD = 0.15; // Onset if value > envelope * this (relative, not absolute)

// ============================================================================
// MODULE-SCOPED STATE
// ============================================================================

// Smoothing state
let smoothedIntensity = 0.0;
let smoothedColor = 0.0;
let smoothedFinalIntensity = 0.0; // Final intensity after hybrid fusion and perceptual shaping
let prevIntensity01 = 0.0; // Previous intensity for slew-rate limiting

// Rolling average buffer for INTENSITY (2-3 seconds at ~60fps = 120-180 samples)
type IntensitySample = { t: number; value: number };
let intensityRollingBuffer: IntensitySample[] = [];
const INTENSITY_ROLLING_WINDOW_MS = 4500; // 4.5 seconds rolling average (increased for much smoother response)

// New lighting metrics state
let smoothedSustainedness = 0.0;
let fluxBaseline = 0.0;
let prevFluxNorm = 0.0; // Previous fluxNorm for spike detection

// Pulse envelope (decaying impulse, replaces binary pulses)
let pulseEnv = 0.0; // Continuous pulse envelope 0..1

// Adaptive auto-gain state (replaces peak normalization)
let intensitySlowGain = 1.0; // Slow adaptive gain for intensity
let intensityEma = 0.45; // EMA of intensity raw for auto-gain error tracking
let colorSlowGain = 1.0; // Slow adaptive gain for color
let colorEma = 0.55; // EMA of color raw for auto-gain error tracking

// Windowed aggregator state (for intensity/color drivers)
type EnergySample = {
  t: number; // Timestamp in milliseconds
  energy: number; // Energy value (RMS or flux-based)
  flux: number; // Flux value for change detection
};

// Rolling window size in seconds
const WINDOW_SEC = 2.5;
// ✅ FIX: must be *1000 (was *500) — the old value silently broke window trimming + dynamics
const WINDOW_MS = WINDOW_SEC * 1000;
let energyWindow: EnergySample[] = []; // Ring buffer of energy samples (time-bounded queue)

// Fixed reference normalization (NOT peak-based - peak normalization is wrong for window means)
// ✅ Tweaked refs: energy needs to matter more; change needs slightly more sensitivity
const ENERGY_REF = 0.4; // was 0.5
const CHANGE_REF = 0.05; // was 0.1

// Sustain detection state (for envelope smoothness tracking)
let smoothedEnvelopeForSustain = 0.0;

// Transient event tracking (legacy, kept for compatibility)
let onsetHighEvents: number[] = [];
let onsetLowEvents: number[] = [];
let lastOnsetHighUpdate = 0;
let lastOnsetLowUpdate = 0;
const ONSET_DEBOUNCE_MS = 80;

// Silence detection (gain-invariant via noise floor)
let silenceStartTime: number | null = null;
let noiseFloor = 0.001; // Track noise floor for relative silence detection

// AUTO-LEVELING: Internal normalization state (independent of global analysis gain)
// Each driver has its own min/max bounds that adapt automatically
let fluxLo = 0.0;
let fluxHi = 1.0;
let centroidLo = 0.0;
let centroidHi = 1.0;
let lowLo = 0.0;
let lowHi = 1.0;
let midLo = 0.0;
let midHi = 1.0;
let highLo = 0.0;
let highHi = 1.0;
let zcrLo = 0.0;
let zcrHi = 1.0;
let rateHighLo = 0.0;
let rateHighHi = 10.0; // Events per second
let rateLowLo = 0.0;
let rateLowHi = 10.0; // Events per second
// RMS/envelope for silence detection (must be auto-leveled to be gain-invariant)
let rmsLo = 0.0;
let rmsHi = 1.0;
let envelopeLo = 0.0;
let envelopeHi = 1.0;

// LIGHTING-SPECIFIC PEAK TRACKING (faster AGC for intensity/color drivers)
let intensityDriverPeak = 0.02; // Peak tracker for intensity driver (baseTransient01)
let colorDriverPeak = 0.10; // Peak tracker for color driver (adaptive normalization, 4s decay)

// LIGHTING AGC STATE: Target-based auto-gain control for intensity and color
let intensityAgcGain = 1.0; // Current AGC gain for intensity (starts at 1.0, adapts to signal level)
let colorAgcGain = 1.0; // Current AGC gain for color (starts at 1.0, adapts to signal level)

// ============================================================================
// NEW INTENSITY ANALYSIS STATE (for aggression tracking)
// ============================================================================

// Multi-band flux tracking (previous band energies for flux computation)
let prevSub20_120 = 0.0;
let prevMid200_2000 = 0.0;
let prevHigh2000_8000 = 0.0;

// Multi-band flux peak trackers (slow peak normalization)
const FLUX_PEAK_TAU = 4.0; // ~4 seconds decay
const FLUX_MIN_PEAK = 0.001; // Minimum peak to prevent blow-up
let fluxSubPeak = FLUX_MIN_PEAK;
let fluxMidPeak = FLUX_MIN_PEAK;
let fluxHighPeak = FLUX_MIN_PEAK;

// Spectral flatness EMA smoothing
let flatnessEma = 0.5;
const FLATNESS_EMA_TAU = 0.75; // ~0.75 seconds

// Sub-band envelope for kick detection
let subEnv01 = 0.0;
let subEnvPrev = 0.0;
let subEnvPeak = FLUX_MIN_PEAK;
const SUB_ENV_PEAK_TAU = 4.0; // ~4 seconds decay

// Kick pulse envelope (decaying impulse)
let kickPulse = 0.0;
const KICK_DIFF_GAIN = 18.0; // Increased from 12.0 for more sensitivity to deep beats
const KICK_DECAY_SEC = 0.30; // Slightly longer decay (0.30s) for smoother deep beat response

// Sub sustain detection (EMA of sub envelope and deviation)
let subEma = 0.5;
let subDevEma = 0.01;
const SUB_EMA_TAU = 1.2; // ~1.2 seconds
const SUB_DEV_EMA_TAU = 1.8; // ~1.8 seconds
const SUSTAIN_DEV_LOW = 0.01; // Low deviation = high sustain
const SUSTAIN_DEV_HIGH = 0.08; // High deviation = low sustain


// ============================================================================
// AUTO-LEVELING HELPERS (Internal normalization, independent of global gain)
// ============================================================================

/**
 * Auto-level a value using EMA min/max tracking
 * Freezes during silence to prevent drift
 * This makes the lighting system independent of global analysis gain
 */
function autoLevel(
  value: number,
  currentLo: number,
  currentHi: number,
  dtSec: number,
  isSilent: boolean
): { normalized: number; newLo: number; newHi: number } {
  // Freeze auto-leveling during silence (prevents drift from noise)
  if (isSilent) {
    const range = Math.max(EPS, currentHi - currentLo);
    const normalized = clamp01((value - currentLo) / range);
    return { normalized, newLo: currentLo, newHi: currentHi };
  }

  // Update bounds using EMA (slow adaptation)
  const alpha = 1.0 - Math.exp(-dtSec / AUTOLEVEL_TIME_CONSTANT_SEC);
  let newLo = currentLo;
  let newHi = currentHi;

  // Update min (faster down, slower up)
  if (value < currentLo) {
    newLo = currentLo + (value - currentLo) * alpha * 2.0; // Faster down
  } else {
    newLo = currentLo + (value - currentLo) * alpha * 0.1; // Slower up
  }

  // Update max (faster up, slower down)
  if (value > currentHi) {
    newHi = currentHi + (value - currentHi) * alpha * 2.0; // Faster up
  } else {
    newHi = currentHi + (value - currentHi) * alpha * 0.1; // Slower down
  }

  // Ensure bounds don't collapse
  const range = newHi - newLo;
  if (range < AUTOLEVEL_MIN_RANGE) {
    const center = (newLo + newHi) / 2.0;
    newLo = Math.max(0.0, center - AUTOLEVEL_MIN_RANGE / 2.0);
    newHi = Math.min(newLo + AUTOLEVEL_MIN_RANGE, newLo + AUTOLEVEL_MIN_RANGE);
  }

  // Normalize with EPS guard
  const safeRange = Math.max(EPS, newHi - newLo);
  const normalized = clamp01((value - newLo) / safeRange);

  return { normalized, newLo, newHi };
}

// ============================================================================
// MAIN COMPUTE FUNCTION
// ============================================================================

/**
 * Compute AUTO lighting values from audio features
 *
 * ROOT-CAUSE GAIN INDEPENDENCE (CRITICAL):
 * 1) CANCEL ANALYSIS GAIN: All amplitude features (rms/envelope/flux/bands/centroid/zcr)
 *    are divided by analysisGain BEFORE auto-leveling, removing gain dependency.
 * 2) RELATIVE ONSET DETECTION: Onset thresholds are relative to signal envelope,
 *    not absolute values, making detection gain-invariant.
 * 3) NOISE FLOOR SILENCE: Silence detection uses noise floor tracking (relative to signal),
 *    not absolute thresholds, making it gain-invariant.
 *
 * This ensures lighting outputs (intensity01, colour01) are completely independent
 * of global analysisGain changes (except when there is truly near-zero audio).
 */
export function computeAutoLighting(
  raw: LightingRawFeatures,
  nowMs: number,
  dtSec: number,
  aiFeatures?: { energy: number; darkness: number; density: number } | null,
  motionData?: { motionCount: number; motionEnergy: number } | null
): {
  INTENSITY: number;
  MOOD: number; // API compatibility: represents saturation
  debug?: {
    windowLen: number;
    windowAvgEnergy: number;
    windowChange: number;
    windowChangeScore: number;
    energyN: number;
    changeN: number;
    transientCount: number;
    normalizedAvgEnergy: number;
    normalizedChangeScore: number;
    avgEnergyPeak: number;
    changeScorePeak: number;
    intensityTargetRaw: number;
    intensityTarget: number;
    intensityFinal: number;
    changeComponent: number;
    noiseComponent: number;
    energyComponent: number;
    // New aggression-based INTENSITY debug fields
    fluxSub01: number;
    fluxMid01: number;
    fluxHigh01: number;
    flatness01: number;
    zcr01: number;
    subEnv01: number;
    dSub: number;
    kick01: number;
    sustain01: number;
    kickComponent: number;
    energy01: number;
    gate: number;
    intensityShaped: number;
    intensityRaw: number;
    // Elite intensity detection debug fields
    transientRate: number;
    spectralFlux: number;
    highBandActivity: number;
    noiseScore: number;
    kickRate: number;
    sustainedness: number;
    calmScore: number;
    calmSuppression: number;
    signalIntensityRaw: number;
    intensitySignal: number;
    intensityAfterGain: number;
    intensityAfterSlew: number;
    intensityNorm: number;
    intensityLo: number;
    intensityHi: number;
    intensityBeforeSmooth: number;
    intensityAfterSmooth: number;
    onsetRateAll: number;
    onsetRateHigh: number;
    onsetRateLow: number;
    fluxNorm: number;
    fluxRaw: number;
    fluxLo: number;
    fluxHi: number;
    rms: number;
    isSilent: boolean;
    brightnessScore: number;
    lowDominance: number;
    noisiness: number;
    darkConfirm: boolean;
    // New middle-ground driver debug fields
    sub70Raw: number; // Debug: energy 0-70 Hz (raw)
    hi200PlusRaw: number; // Debug: energy >200 Hz (raw)
    hi500PlusRaw: number; // Debug: energy >500 Hz (raw, extra penalty)
    timbreBase: number; // Debug: timbre base (centroid + highRatio)
    timbreDyn: number; // Debug: timbre dynamics (changeN * dynGain)
    timbre: number; // Debug: timbre driver (base + dynamics)
    sub: number; // Debug: sub-bass boost (curved)
    hi200: number; // Debug: high-frequency penalty 200+ (curved)
    hi500: number; // Debug: high-frequency penalty 500+ (raw, extra)
    colorRaw: number; // Debug: raw color (baseline + boost - penalty - extra penalty)
    colorDriverPeak: number; // Debug: peak tracker for color driver
    colorNorm: number; // Debug: normalized color (after peak normalization)
    colorShaped: number; // Debug: shaped color (after pow curve)
    colorTarget: number; // Debug: color target (after silence gate, before smoothing)
    colorFinal: number; // Debug: final color after smoothing
    // Backward compatibility aliases
    rawColor: number; // Backward compatibility: alias for colorRaw
    colorBase: number; // Backward compatibility: alias for timbre
    colorAfterGain: number; // Backward compatibility: alias for colorShaped
    colorAfterSlew: number; // Backward compatibility: alias for colorTarget
    colorDriverRaw: number; // Backward compatibility: alias for colorRaw
    colorDriverNorm: number; // Backward compatibility: alias for colorNorm
    colorInputGain: number;
    timbreRatio: number;
    centroid: number;
    centroidRaw: number;
    darknessRaw: number;
    darknessLo: number;
    darknessHi: number;
    darknessNorm: number;
    centroidNorm: number;
    centroidLo: number;
    centroidHi: number;
    lowRaw: number;
    lowNorm: number;
    midRaw: number;
    midNorm: number;
    highRaw: number;
    highNorm: number;
    zcrRaw: number;
    zcrNorm: number;
    rateHighRaw: number;
    rateHighNorm: number;
    rateLowRaw: number;
    rateLowNorm: number;
    kickRateRaw: number;
    kickRate01: number;
    rmsRaw: number;
    envRaw: number;
    pulseEnv: number;
    intensitySlowGain: number;
    colorSlowGain: number;
    rmsLo: number;
    rmsHi: number;
    envelopeNorm: number;
    envelopeRaw: number;
    envelopeLo: number;
    envelopeHi: number;
    noiseFloor: number;
    silenceThreshold: number;
    silenceThresholdRms: number;
    silenceThresholdEnv: number;
    silenceHoldMs: number;
    energyMul: number;
    spectralFullness: number;
  };
} {
  // ============================================================================
  // STEP 1: EXTRACT LIGHTING VALUES (from analyserLight, after AGC)
  // ============================================================================

  // CRITICAL: These values come from analyserLight (after inputTrim + AGC)
  const rmsLight = raw.rmsRaw;
  const envLight = raw.envRaw;
  const lowLight = raw.lowRaw;
  const midLight = raw.midRaw;
  const highLight = raw.highRaw;
  const fluxLight = raw.fluxRaw;
  const centroidLight = raw.centroidRaw;

  // ============================================================================
  // STEP 2: SILENCE DETECTION (using raw values)
  // ============================================================================

  const lightingTuning = AUDIO_TUNING.lighting;
  const silenceRmsThreshold = lightingTuning.silence.rms;
  const silenceEnvThreshold = lightingTuning.silence.env;
  const silenceHoldMs = lightingTuning.silence.holdMs;

  const isCurrentlySilent = rmsLight < silenceRmsThreshold && envLight < silenceEnvThreshold;

  if (isCurrentlySilent) {
    if (silenceStartTime === null) silenceStartTime = nowMs;
  } else {
    silenceStartTime = null;
  }

  const isSilent = silenceStartTime !== null && nowMs - silenceStartTime >= silenceHoldMs;

  // ============================================================================
  // STEP 3: NORMALIZE RAW FEATURES (for lighting-specific metrics)
  // ============================================================================

  const rmsNorm = clamp01(rmsLight);
  const envNorm = clamp01(envLight);
  const lowNorm = clamp01(lowLight);
  const midNorm = clamp01(midLight);
  const highNorm = clamp01(highLight);
  const fluxNorm = clamp01(fluxLight);
  const centroidNorm = clamp01(centroidLight);

  // ============================================================================
  // STEP 4: WINDOWED AGGREGATOR (replaces accumulation-based driver)
  // ============================================================================

  const intensityTuning = lightingTuning.intensity;

  // Energy feature (mix RMS + flux), then apply lighting inputGain
  const energyFeatureRaw = 0.60 * rmsNorm + 0.40 * fluxNorm;
  const energyFeature = clamp01(energyFeatureRaw * lightingTuning.inputGain);

  // ============================================================================
  // WINDOW MANAGEMENT
  // ============================================================================

  energyWindow.push({ t: nowMs, energy: energyFeature, flux: fluxNorm });

  const windowCutoff = nowMs - WINDOW_MS;
  while (energyWindow.length > 0 && energyWindow[0].t < windowCutoff) {
    energyWindow.shift();
  }

  // ============================================================================
  // WINDOW AGGREGATION: Use MEAN, never SUM
  // ============================================================================

  let windowAvgEnergy = 0.0;
  let windowChange = 0.0;
  let windowChangeScore = 0.0;
  let transientCount = 0;
  const windowLen = energyWindow.length;

  if (windowLen > 1) {
    const sumEnergy = energyWindow.reduce((sum, s) => sum + s.energy, 0);
    windowAvgEnergy = sumEnergy / windowLen;

    let sumDelta = 0.0;
    const DELTA_THRESHOLD = 0.08;
    const TRANSIENT_WEIGHT = 0.02;

    for (let i = 1; i < windowLen; i++) {
      const delta = Math.abs(energyWindow[i].energy - energyWindow[i - 1].energy);
      sumDelta += delta;
      if (delta > DELTA_THRESHOLD) transientCount++;
    }

    windowChange = sumDelta / (windowLen - 1);

    const normalizedTransientCount = transientCount / Math.max(1, windowLen);
    windowChangeScore = windowChange + normalizedTransientCount * TRANSIENT_WEIGHT;
  } else if (windowLen === 1) {
    windowAvgEnergy = energyWindow[0].energy;
    windowChangeScore = 0.0;
  }

  // ============================================================================
  // FIXED REFERENCE NORMALIZATION
  // ============================================================================

  const energyN = clamp01(windowAvgEnergy / ENERGY_REF);
  const changeN = clamp01(windowChangeScore / CHANGE_REF);

  // Calculate features needed for COLOR (available early)
  const hi200PlusRaw = clamp01(raw.hi200PlusRaw); // High frequency energy (>200 Hz)
  const total = Math.max(EPS, lowNorm + midNorm + highNorm);
  const highRatio = highNorm / total; // High frequency ratio (noisiness indicator)

  // ============================================================================
  // ELITE INTENSITY DETECTION: HYBRID SIGNAL + AI (CALM vs HARD/NOISY)
  // ============================================================================
  // Architecture: SignalIntensity (fast) + AIIntensity (semantic) + Anti-Calm Suppression
  // Goal: LOW for calm/ambient, HIGH only for noisy/aggressive/percussive music
  // ============================================================================

  // ────────────────────────────────────────────────────────────────────────────
  // 1) SIGNAL INTENSITY (FAST, FRAME-BASED)
  // ────────────────────────────────────────────────────────────────────────────
  // Compute: TransientRate, SpectralFlux, HighBandActivity, NoiseScore, KickRate
  // DO NOT USE: Raw RMS, Long low-frequency energy

  // (1.1) TRANSIENT RATE (onsets/sec, 2-4s window)
  // Use windowChangeScore as proxy for transient rate (already computed above)
  // Normalize to 0..1 range (assume max ~4 onsets/sec)
  const transientRateRaw = Math.min(1.0, windowChangeScore * 0.25); // Scale to 0..1
  const transientRate = clamp01(transientRateRaw);

  // (1.2) SPECTRAL FLUX (change, not loudness)
  // Use multi-band flux (sub, mid, high) - already computed
  const sub20_120Raw = clamp01(raw.sub20_120Raw);
  const mid200_2000Raw = clamp01(raw.mid200_2000Raw);
  const high2000_8000Raw = clamp01(raw.high2000_8000Raw);

  // Flux = max(0, current - previous) normalized by peak tracker
  const fluxSub = Math.max(0, sub20_120Raw - prevSub20_120);
  const fluxMid = Math.max(0, mid200_2000Raw - prevMid200_2000);
  const fluxHigh = Math.max(0, high2000_8000Raw - prevHigh2000_8000);

  // Update peak trackers (slow decay, SLOW rise to prevent habituation)
  // Use asymmetric tracking: fast decay, very slow rise (prevents peaks from "learning away" intensity)
  const PEAK_RISE_TAU = 30.0; // Very slow rise (30s) - prevents habituation on constant hard music
  const PEAK_DECAY_TAU = 4.0; // Fast decay (4s) - allows peaks to drop quickly when music changes
  
  // Asymmetric peak tracking: slow rise, fast decay
  if (fluxSub > fluxSubPeak) {
    // Rising: use slow rise tau to prevent habituation
    fluxSubPeak = fluxSubPeak + (fluxSub - fluxSubPeak) * (1.0 - Math.exp(-dtSec / PEAK_RISE_TAU));
  } else {
    // Falling: use fast decay tau
    fluxSubPeak = Math.max(FLUX_MIN_PEAK, fluxSubPeak * Math.exp(-dtSec / PEAK_DECAY_TAU));
  }
  fluxSubPeak = Math.max(FLUX_MIN_PEAK, fluxSubPeak);
  
  if (fluxMid > fluxMidPeak) {
    fluxMidPeak = fluxMidPeak + (fluxMid - fluxMidPeak) * (1.0 - Math.exp(-dtSec / PEAK_RISE_TAU));
  } else {
    fluxMidPeak = Math.max(FLUX_MIN_PEAK, fluxMidPeak * Math.exp(-dtSec / PEAK_DECAY_TAU));
  }
  fluxMidPeak = Math.max(FLUX_MIN_PEAK, fluxMidPeak);
  
  if (fluxHigh > fluxHighPeak) {
    fluxHighPeak = fluxHighPeak + (fluxHigh - fluxHighPeak) * (1.0 - Math.exp(-dtSec / PEAK_RISE_TAU));
  } else {
    fluxHighPeak = Math.max(FLUX_MIN_PEAK, fluxHighPeak * Math.exp(-dtSec / PEAK_DECAY_TAU));
  }
  fluxHighPeak = Math.max(FLUX_MIN_PEAK, fluxHighPeak);

  // Normalize flux bands
  const fluxSub01 = clamp01(fluxSub / fluxSubPeak);
  const fluxMid01 = clamp01(fluxMid / fluxMidPeak);
  const fluxHigh01 = clamp01(fluxHigh / fluxHighPeak);

  // Overall spectral flux (weighted average)
  const spectralFlux = clamp01(0.25 * fluxSub01 + 0.35 * fluxMid01 + 0.40 * fluxHigh01);

  // Update previous values for next frame
  prevSub20_120 = sub20_120Raw;
  prevMid200_2000 = mid200_2000Raw;
  prevHigh2000_8000 = high2000_8000Raw;

  // (1.3) HIGH-BAND ACTIVITY (>2kHz)
  const highBandActivity = clamp01(high2000_8000Raw);

  // (1.4) NOISE SCORE (flatness + ZCR)
  const flatnessRaw = clamp01(raw.flatnessRaw);
  const flatnessRemapped = clamp01((flatnessRaw - 0.05) / (0.50 - 0.05));
  // Smooth with EMA
  const flatnessAlpha = 1.0 - Math.exp(-dtSec / FLATNESS_EMA_TAU);
  flatnessEma = flatnessEma + (flatnessRemapped - flatnessEma) * flatnessAlpha;
  const flatness01 = clamp01(flatnessEma);
  const zcrRaw = clamp01(raw.zcrRaw);
  const zcr01 = zcrRaw;
  const noiseScore = clamp01(0.70 * flatness01 + 0.30 * zcr01);

  // (1.5) KICK RATE (short LF impulses, NOT sustained bass)
  subEnvPeak = Math.max(FLUX_MIN_PEAK, Math.max(sub20_120Raw, subEnvPeak * Math.exp(-dtSec / SUB_ENV_PEAK_TAU)));
  const subEnv01Raw = clamp01(sub20_120Raw / subEnvPeak);
  const SUB_ENV_ATTACK_HZ = 15.0;
  const SUB_ENV_RELEASE_HZ = 2.0;
  subEnv01 = arSmooth(subEnv01, subEnv01Raw, dtSec, SUB_ENV_ATTACK_HZ, SUB_ENV_RELEASE_HZ);
  const dSub = Math.max(0, subEnv01 - subEnvPrev);
  const kickImpulse = clamp01(dSub * KICK_DIFF_GAIN);
  kickPulse = Math.max(kickImpulse, kickPulse * Math.exp(-dtSec / KICK_DECAY_SEC));
  const kick01 = clamp01(kickPulse);
  subEnvPrev = subEnv01;

  // Reject sustained bass (sustain detection)
  const subEmaAlpha = 1.0 - Math.exp(-dtSec / SUB_EMA_TAU);
  subEma = subEma + (subEnv01 - subEma) * subEmaAlpha;
  const subDev = Math.abs(subEnv01 - subEma);
  const subDevAlpha = 1.0 - Math.exp(-dtSec / SUB_DEV_EMA_TAU);
  subDevEma = subDevEma + (subDev - subDevEma) * subDevAlpha;
  const sustain01 = clamp01((subDevEma - SUSTAIN_DEV_LOW) / (SUSTAIN_DEV_HIGH - SUSTAIN_DEV_LOW));
  const sustain = 1.0 - sustain01;
  const kickRate = kick01 * (1.0 - sustain);

  // (1.6) BUILD SIGNAL INTENSITY (increased weights for micro-variation metrics)
  // Increased weights for flux, highBandActivity, noiseScore to boost micro-variation sensitivity
  let signalIntensityRaw = clamp01(
    0.25 * transientRate +      // Reduced from 0.35
    0.30 * spectralFlux +       // Increased from 0.25 (micro-variation)
    0.25 * highBandActivity +   // Increased from 0.20 (micro-variation)
    0.20 * noiseScore           // Kept at 0.20 (micro-variation)
  );

  // (1.7) MICRO-VARIATION BOOSTER (INCREASED SENSITIVITY)
  // Combine flux, frame-to-frame change (changeN), and high-band activity
  // This specifically boosts tracks with lots of micro-variations/noisiness
  // INCREASED weights to be more sensitive to small, fast variations
  const MICRO_FLUX_WEIGHT = 0.50;      // Spectral flux weight (increased from 0.40)
  const MICRO_CHANGE_WEIGHT = 0.35;   // Frame-to-frame change weight (changeN proxy)
  const MICRO_HIGH_WEIGHT = 0.15;     // High-band activity weight (reduced, already in flux)
  const microVariation = clamp01(
    MICRO_FLUX_WEIGHT * spectralFlux +
    MICRO_CHANGE_WEIGHT * changeN +
    MICRO_HIGH_WEIGHT * highBandActivity
  );
  
  // (1.8) SUSTAINED NOISINESS TERM (prevents habituation on constant hard/noisy music)
  // This term stays high on sustained broadband noise, independent of flux peak tracking
  // Uses high-band activity (raw, not normalized by peak) + spectral flatness (noise proxy)
  // This prevents INTENSITY from fading when music stays consistently hard/noisy
  const SUSTAINED_HIGH_WEIGHT = 0.60;  // High-band activity weight (raw, not peak-normalized)
  const SUSTAINED_FLATNESS_WEIGHT = 0.40; // Spectral flatness weight (noise proxy)
  const sustainedNoisiness = clamp01(
    SUSTAINED_HIGH_WEIGHT * high2000_8000Raw +  // Use raw high-band, not peak-normalized
    SUSTAINED_FLATNESS_WEIGHT * flatness01      // Spectral flatness (already smoothed)
  );
  
  // Combine micro-variation (spikes) with sustained noisiness (constant harshness) and deep beats
  // INCREASED micro-variation weight to be more sensitive to fast variations
  // ADDED deep beat (kickRate) weight to be more sensitive to low-frequency beats
  const MICRO_WEIGHT = 0.50;        // Micro-variation weight (reduced to make room for deep beats)
  const SUSTAINED_WEIGHT = 0.20;    // Sustained noisiness weight (reduced from 0.25)
  const BASE_WEIGHT = 0.15;         // Base intensity weight (transient rate)
  const DEEP_BEAT_WEIGHT = 0.15;    // Deep beat (kickRate) weight (NEW - increased sensitivity to low-freq beats)
  signalIntensityRaw = clamp01(
    BASE_WEIGHT * transientRate +
    MICRO_WEIGHT * microVariation +
    SUSTAINED_WEIGHT * sustainedNoisiness +
    DEEP_BEAT_WEIGHT * kickRate
  );

  // Apply contrast curve (gamma ~1.25)
  const CONTRAST_EXPONENT = 1.25;
  signalIntensityRaw = Math.pow(signalIntensityRaw, CONTRAST_EXPONENT);

  // ────────────────────────────────────────────────────────────────────────────
  // 2) CALM / SUSTAIN SUPPRESSION (STRENGTHENED FOR PADS/DRONES)
  // ────────────────────────────────────────────────────────────────────────────
  // Detect CALMNESS: Low TransientRate, Low Flux, High Sustainedness, Low NoiseScore

  // Compute sustainedness (slow envelope variance)
  // Use envelope variance as sustainedness indicator
  const envVariance = Math.abs(envNorm - smoothedEnvelopeForSustain);
  const sustainAlpha = 1.0 - Math.exp(-dtSec / 2.0); // ~2s smoothing
  smoothedEnvelopeForSustain = smoothedEnvelopeForSustain + (envNorm - smoothedEnvelopeForSustain) * sustainAlpha;
  const sustainedness = clamp01(1.0 - Math.min(1.0, envVariance * 10.0)); // Low variance = high sustainedness

  // STEADY TONE DETECTION: Detect long, calm sustained tones (pads/drones)
  // Steady = (low variation) AND (sustained energy) AND (low high-band change)
  const lowVariation = clamp01(1.0 - changeN); // Low change = high steadiness
  const lowHighBandChange = clamp01(1.0 - fluxHigh01); // Low high-band flux = steady tone
  const steadyToneScore = clamp01(
    0.40 * sustainedness +      // Sustained envelope
    0.35 * lowVariation +        // Low variation
    0.25 * lowHighBandChange     // Low high-band change
  );

  // CalmScore = 0.40*Sustainedness + 0.35*LowFlux + 0.25*LowTransientRate
  const lowFlux = clamp01(1.0 - spectralFlux);
  const lowTransientRate = clamp01(1.0 - transientRate);
  const calmScore = clamp01(
    0.40 * sustainedness +
    0.35 * lowFlux +
    0.25 * lowTransientRate
  );

  // Apply STRONG suppression for steady tones (pads/drones)
  // BUT: Only suppress if noisiness is LOW (don't suppress steady noise)
  // Steady tones get stronger suppression than general calm
  const STEADY_SUPPRESSION_STRENGTH = 0.90; // Suppress up to 90% for very steady tones
  const NOISY_STEADY_THRESHOLD = 0.35; // If noisiness above this, don't suppress (it's steady noise, not calm tone)
  if (steadyToneScore > 0.55 && sustainedNoisiness < NOISY_STEADY_THRESHOLD) {
    // Only suppress if steady AND not noisy (calm pads/drones, not steady noise)
    const steadySuppress = (steadyToneScore - 0.55) / 0.45; // 0.55 → 0.0, 1.0 → 1.0
    const suppressionFactor = 1.0 - (steadySuppress * STEADY_SUPPRESSION_STRENGTH);
    signalIntensityRaw *= Math.max(0.10, suppressionFactor);
  }

  // Apply HARD suppression for general calm: If CalmScore > 0.6, lerp(1.0 → 0.15, CalmScore)
  if (calmScore > 0.6) {
    const suppressionFactor = 1.0 - (calmScore - 0.6) / 0.4 * 0.85; // Lerp from 1.0 to 0.15
    signalIntensityRaw *= Math.max(0.15, suppressionFactor);
  }

  // ────────────────────────────────────────────────────────────────────────────
  // 3) SUSTAINED BASS / CALM SUPPRESSION
  // ────────────────────────────────────────────────────────────────────────────
  // Prevent false highs from sustained bass/pads and calm/steady music
  const totalBass = Math.max(EPS, lowNorm + midNorm + highNorm);
  const lowDominanceBass = (lowNorm + 0.5 * midNorm) / totalBass;
  
  // Suppress sustained bass (high lowFreqDominance + low flux)
  if (lowDominanceBass > 0.62 && changeN < 0.35) {
    // High low-frequency dominance + low change = sustained bass/pads
    signalIntensityRaw *= 0.35;
  }
  
  // Suppress calm/steady music (low RMS OR high lowFreqDominance with low flux)
  const LOW_RMS_THRESHOLD = 0.15; // Low RMS threshold
  const LOW_FLUX_THRESHOLD = 0.20; // Low flux threshold for calm detection
  if (rmsNorm < LOW_RMS_THRESHOLD) {
    // Low RMS = calm/quiet music, suppress intensity
    signalIntensityRaw *= 0.30;
  } else if (lowDominanceBass > 0.55 && spectralFlux < LOW_FLUX_THRESHOLD) {
    // High low-frequency dominance + low flux = steady bass without variation
    signalIntensityRaw *= 0.40;
  }

  // Silence gate
  if (isSilent) signalIntensityRaw = 0.0;

  // ────────────────────────────────────────────────────────────────────────────
  // 3.5) SENSITIVITY BOOST (noise floor + remap + curve + gain)
  // ────────────────────────────────────────────────────────────────────────────
  // Apply adaptive sensitivity: boost mid/high values while keeping calm music low
  // Constants (tuned for: calm stays 0-0.2, groovy 0.3-0.6, hard reaches 0.7-1.0)
  // STRENGTHENED: Lower floor (0.05), stronger gain (1.75), adjusted curve (0.80)
  const INTENSITY_NOISE_FLOOR = 0.05;  // Gate: values below this map to 0 (suppress calm) - lowered from 0.12
  const INTENSITY_CURVE = 0.80;        // Curve < 1 boosts mid/high range (0.7-0.85 range) - adjusted from 0.75
  const INTENSITY_GAIN = 1.75;         // Stronger gain after remap+curve (1.5-2.0 range) - increased from 1.15
  
  // Step 1: Apply noise floor gate (suppress calm signals)
  if (signalIntensityRaw < INTENSITY_NOISE_FLOOR) {
    signalIntensityRaw = 0.0;
  } else {
    // Step 2: Remap to full range (0..1) after floor removal
    signalIntensityRaw = clamp01((signalIntensityRaw - INTENSITY_NOISE_FLOOR) / (1.0 - INTENSITY_NOISE_FLOOR));
    
    // Step 3: Apply curve to boost mid/high values (exponent < 1 expands upper range)
    signalIntensityRaw = Math.pow(signalIntensityRaw, INTENSITY_CURVE);
    
    // Step 4: Apply stronger gain then clamp
    signalIntensityRaw = clamp01(signalIntensityRaw * INTENSITY_GAIN);
  }
  
  // Note: Major boost (500%) will be applied AFTER rolling average + smoothing
  // This ensures the boost is applied to the smoothed value, keeping it stable

  // ────────────────────────────────────────────────────────────────────────────
  // 4) ROLLING AVERAGE (2-3 seconds) + FINAL SMOOTHING
  // ────────────────────────────────────────────────────────────────────────────
  // Step 1: Add current sample to rolling buffer (keep all operations on float 0..1)
  // Use the strengthened signalIntensityRaw (after floor/remap/curve/gain)
  const intensitySample: IntensitySample = { t: nowMs, value: clamp01(signalIntensityRaw) };
  intensityRollingBuffer.push(intensitySample);
  
  // Step 2: Remove samples older than window
  const rollingCutoff = nowMs - INTENSITY_ROLLING_WINDOW_MS;
  while (intensityRollingBuffer.length > 0 && intensityRollingBuffer[0].t < rollingCutoff) {
    intensityRollingBuffer.shift();
  }
  
  // Step 3: Compute rolling mean (MEAN, never SUM)
  let intensityRollingMean = 0.0;
  if (intensityRollingBuffer.length > 0) {
    const sum = intensityRollingBuffer.reduce((acc: number, s: IntensitySample) => acc + s.value, 0.0);
    intensityRollingMean = sum / intensityRollingBuffer.length;
  } else {
    intensityRollingMean = clamp01(signalIntensityRaw);
  }
  
  // Step 4: Apply final smoothing on rolling mean with adaptive release
  // Adaptive release: slower when noisy (holds steady noisy content), faster when calm
  // MUCH slower attack/release for very smooth, stable response (no jumping)
  const FINAL_ATTACK_HZ = 1.0 / 1.2;  // ~1.2s attack (much slower for very smooth response)
  const FINAL_RELEASE_FAST_HZ = 1.0 / 5.0; // ~5.0s release for calm content (slower)
  const FINAL_RELEASE_SLOW_HZ = 1.0 / 10.0; // ~10.0s release for noisy content (very slow)
  
  // Use sustainedNoisiness to determine release speed (computed earlier in the function)
  // If noisiness is high, use slow release to hold intensity up
  const NOISY_THRESHOLD = 0.4; // Threshold for "noisy" content
  const releaseHz = sustainedNoisiness > NOISY_THRESHOLD 
    ? FINAL_RELEASE_SLOW_HZ  // Slow release for noisy content (holds it up)
    : FINAL_RELEASE_FAST_HZ; // Normal release for calm content
  
  smoothedFinalIntensity = arSmooth(smoothedFinalIntensity, intensityRollingMean, dtSec, FINAL_ATTACK_HZ, releaseHz);
  let intensity01 = clamp01(smoothedFinalIntensity);
  
  // Step 4.5: Apply noise hold floor (prevents steady noisy content from drifting down)
  // When noisiness is high, maintain a minimum floor
  const HOLD_STRENGTH = 0.65; // Hold floor strength (0.65 = 65% of noisiness becomes minimum)
  if (sustainedNoisiness > NOISY_THRESHOLD) {
    const noiseFloor = sustainedNoisiness * HOLD_STRENGTH;
    intensity01 = Math.max(intensity01, noiseFloor);
  }
  
  // Hard guard against NaN/Infinity (CRITICAL: prevents crashes)
  if (!Number.isFinite(intensity01)) {
    intensity01 = 0;
  }
  intensity01 = Math.max(0, Math.min(1, intensity01)); // Double-clamp for safety
  
  // ────────────────────────────────────────────────────────────────────────────
  // 5) MAJOR BOOST (reduced by 200% - now ~167% / 1.67x) - Applied AFTER smoothing for stability
  // ────────────────────────────────────────────────────────────────────────────
  // Boost hard/noisy/percussive music while keeping calm music low
  // Structure: curve (lifts mid/high) → gain (reduced) → clamp
  const BOOST_CURVE = 0.65;  // Curve < 1 boosts mid/high range (0.6-0.7 range)
  const BOOST_GAIN = 1.67;   // Reduced from 5.0 to 1.67 (~67% boost, down from 500%)
  
  // Apply curve to lift mid/high values (ensure base is non-negative and finite)
  const safeBase = Math.max(0, Math.min(1, intensity01));
  const curved = Number.isFinite(safeBase) ? Math.pow(safeBase, BOOST_CURVE) : 0;
  
  // Apply 5x gain
  const boosted = Number.isFinite(curved) ? curved * BOOST_GAIN : 0;
  
  // Clamp to 0..1 (ensures calm music stays low, hard music reaches high)
  let INTENSITY = clamp01(boosted);
  
  // Final guard against NaN/Infinity (CRITICAL: prevents crashes)
  if (!Number.isFinite(INTENSITY)) {
    INTENSITY = 0;
  }
  INTENSITY = Math.max(0, Math.min(1, INTENSITY)); // Final clamp
  
  // ────────────────────────────────────────────────────────────────────────────
  // 6) SLEW-RATE LIMITER (prevents jumping - max 10 points per second on 0-100 scale)
  // ────────────────────────────────────────────────────────────────────────────
  // Enforce maximum change rate: 10 points per second = 0.10 per second in 0..1 space
  // Applied as LAST step to ensure smooth output motion (after all analysis/boost)
  const MAX_DELTA_PER_SEC_100 = 10; // Maximum change per second on 0-100 scale
  const MAX_DELTA_PER_SEC_01 = 0.10; // Maximum change per second in 0..1 space
  
  // Guard dtSec (must be positive and reasonable)
  const safeDtSec = Math.max(0.001, Math.min(0.1, dtSec));
  const maxStep = MAX_DELTA_PER_SEC_01 * safeDtSec;
  
  // Clamp INTENSITY to max change rate from previous value
  INTENSITY = Math.max(
    prevIntensity01 - maxStep,
    Math.min(prevIntensity01 + maxStep, INTENSITY)
  );
  
  // Store for next frame
  prevIntensity01 = INTENSITY;

  // ============================================================================
  // STEP 5: COLOR MAPPING (baseline + boost - penalty, stable and tunable)
  // ============================================================================

  // COLOR frequency response rules (MIDDLE GROUND):
  // - Baseline from timbre (centroid + highRatio + changeN)
  // - Boost from sub-bass below 70 Hz (sub70Raw)
  // - Penalty from high frequencies above 200 Hz (hi200PlusRaw)
  // - NOT inverted: sub-bass raises, highs reduce (but don't flip)
  // - Stable and tunable: does not peg at 0 or 1
  // - Gain-invariant and bounded (no accumulation)
  // - CRITICAL: DO NOT apply lightingTuning.inputGain to color (removed to prevent early saturation)

  const colorTuning = lightingTuning.color;

  // ============================================================================
  // PART A: INPUTS (normalized bands and timbre signals)
  // ============================================================================

  // Use normalized bands (0..1) from LightingRawFeatures
  const sub70Raw = clamp01(raw.sub70Raw);      // 0-70 Hz
  // Note: hi200PlusRaw, highRatio, and total are already calculated above for INTENSITY
  // band70_200Raw is neutral, not used

  // Compute timbre signals from existing norms (highRatio and total already calculated above)
  const timbreBase = clamp01(0.50 * centroidNorm + 0.30 * highRatio);
  const timbreDyn = clamp01(changeN * colorTuning.dynGain);
  const timbre = clamp01(timbreBase + timbreDyn * 0.35); // small dynamic lift only

  // ============================================================================
  // PART B: MIDDLE-GROUND MAPPING (baseline + boost - penalty)
  // ============================================================================

  // Constants (tunable weights) - REDUCED SENSITIVITY
  const BASE_W = 0.40;      // timbre baseline influence (reduced from 0.55)
  const SUB_BOOST_W = 0.40; // sub70 boost influence (reduced from 0.65)
  const HI_PEN_W = 0.6;    // hi200+ penalty influence (reduced from 0.55)
  const HI_500_PEN_W = 1.9; // hi500+ extra penalty (stronger penalty for very high frequencies)
  const HI_PEN_CURVE = 1.9; // make penalty kick in stronger when highs are really present
  const SUB_CURVE = 0.94;   // sub boost curve (increased from 0.85 to reduce sensitivity)

  // Apply curves to bands
  const sub = clamp01(Math.pow(sub70Raw, SUB_CURVE));
  const hi200 = clamp01(Math.pow(hi200PlusRaw, HI_PEN_CURVE));
  const hi500 = clamp01(raw.hi500PlusRaw); // 500+ Hz penalty (no curve, direct)

  // Baseline + boost - penalty - extra penalty for 500+ Hz
  // Extra penalty for 500+ Hz is applied in addition to 200+ Hz penalty
  let colorRaw = BASE_W * timbre + SUB_BOOST_W * sub - HI_PEN_W * hi200 - HI_500_PEN_W * hi500;

  // Clamp ONLY once at the end
  colorRaw = clamp01(colorRaw);

  // ============================================================================
  // PART C: STABILIZE RANGE (avoid pegging)
  // ============================================================================

  // Gentle normalization + shaping WITHOUT flipping meaning
  const decay = Math.exp(-dtSec / 4.0); // slower decay (4s instead of 3s)
  colorDriverPeak = Math.max(0.10, Math.max(colorRaw, colorDriverPeak * decay));
  const colorNorm = clamp01(colorRaw / colorDriverPeak);

  // Shaping: slightly compresses highs so it doesn't hit 1 too easily
  const colorShaped = clamp01(Math.pow(colorNorm, 1.15));

  // ============================================================================
  // PART D: SILENCE GATE + SMOOTHING
  // ============================================================================

  let colorTarget = isSilent ? 0.0 : colorShaped;

  // Apply smoothing (slower than intensity for smoother, more gradual response)
  const COLOR_ATTACK_HZ = 0.03;   // Slower attack (was 0.15, now 0.10 for smoother response)
  const COLOR_RELEASE_HZ = 0.03;  // Slower release (was 0.15, now 0.10 for smoother falloff)
  smoothedColor = arSmooth(smoothedColor, colorTarget, dtSec, COLOR_ATTACK_HZ, COLOR_RELEASE_HZ);
  const color01 = clamp01(smoothedColor);

  const totalBandsNorm = lowNorm + midNorm + highNorm;
  const ratio = totalBandsNorm > EPS ? highNorm / (totalBandsNorm + 1e-6) : 0.5;
  const rawC = color01;

  const brightnessScore = clamp01(centroidNorm * 0.65 + ratio * 0.35);
  const lowDominance = totalBandsNorm > EPS
    ? clamp01((lowNorm + midNorm * 0.5) / (totalBandsNorm + 1e-6))
    : 0.5;

  const hasDarkTimbre = brightnessScore < 0.42;
  const hasLowDominanceConfirm = lowDominance > 0.55;
  const conditionCount = (hasDarkTimbre ? 1 : 0) + (hasLowDominanceConfirm ? 1 : 0);
  const darkConfirm = conditionCount >= 2;

  const MOOD = color01;

  return {
    INTENSITY,
    MOOD,
    debug: {
      rmsRaw: rmsLight,
      envRaw: envLight,
      lowRaw: lowLight,
      midRaw: midLight,
      highRaw: highLight,
      fluxRaw: fluxLight,

      windowLen,
      windowAvgEnergy,
      windowChange,
      windowChangeScore,
      energyN,
      changeN,
      transientCount,

      normalizedAvgEnergy: energyN,
      normalizedChangeScore: changeN,
      avgEnergyPeak: ENERGY_REF,
      changeScorePeak: CHANGE_REF,

      intensityTargetRaw: signalIntensityRaw,
      intensityTarget: intensityRollingMean,
      intensityFinal: INTENSITY,
      intensityLo: 0.0,
      intensityHi: 1.0,
      intensityBeforeSmooth: intensityRollingMean,
      intensityAfterSmooth: INTENSITY,
      intensityNorm: changeN,

      intensityRaw: signalIntensityRaw,
      intensityAfterGain: intensityRollingMean,
      intensityAfterSlew: intensityRollingMean,
      // Old debug fields (kept for compatibility, set to 0)
      changeComponent: 0.0,
      energyComponent: 0.0,
      // New aggression-based INTENSITY debug fields
      fluxSub01,
      fluxMid01,
      fluxHigh01,
      flatness01,
      zcr01,
      subEnv01,
      dSub,
      kick01,
      sustain01,
      kickComponent: kickRate,
      energy01: clamp01(0.6 * rmsNorm + 0.4 * envNorm),
      gate: 1.0, // Gate removed in new implementation (handled by calm suppression)
      intensityShaped: signalIntensityRaw, // After contrast curve
      noiseComponent: noiseScore, // Legacy alias for noiseScore
      // Elite intensity detection debug fields
      transientRate,
      spectralFlux,
      highBandActivity,
      noiseScore,
      kickRate,
      sustainedness,
      calmScore,
      calmSuppression: calmScore > 0.6 ? (1.0 - (calmScore - 0.6) / 0.4 * 0.85) : 1.0,
      signalIntensityRaw: signalIntensityRaw,
      intensitySignal: intensityRollingMean,
      lowDominance: lowDominanceBass,

      // New middle-ground driver debug fields
      sub70Raw: raw.sub70Raw,
      hi200PlusRaw: raw.hi200PlusRaw,
      hi500PlusRaw: raw.hi500PlusRaw,
      timbreBase: timbreBase,
      timbreDyn: timbreDyn,
      timbre: timbre,
      sub: sub,
      hi200: hi200,
      hi500: hi500,
      colorRaw: colorRaw,
      colorDriverPeak: colorDriverPeak,
      colorNorm: colorNorm,
      colorShaped: colorShaped,
      colorTarget: colorTarget,
      colorFinal: color01,
      // Backward compatibility aliases
      rawColor: colorRaw, // Backward compatibility: alias for colorRaw
      colorBase: timbre, // Backward compatibility: alias for timbre
      colorAfterGain: colorShaped, // Backward compatibility: alias for colorShaped (no inputGain applied)
      colorAfterSlew: colorTarget, // Backward compatibility: alias for colorTarget
      colorDriverRaw: colorRaw, // Backward compatibility: alias for colorRaw
      colorDriverNorm: colorNorm, // Backward compatibility: alias for colorNorm

      pulseEnv: 0.0,

      intensitySlowGain: 1.0,
      colorSlowGain: 1.0,

      colorInputGain: lightingTuning.inputGain,
      timbreRatio: ratio,
      centroid: centroidNorm,
      centroidRaw: centroidLight,

      isSilent,
      silenceThreshold: silenceRmsThreshold,
      silenceThresholdRms: silenceRmsThreshold,
      silenceThresholdEnv: silenceEnvThreshold,
      silenceHoldMs,

      darknessRaw: rawC,
      darknessLo: 0.0,
      darknessHi: 1.0,
      darknessNorm: colorNorm, // Backward compatibility: alias for colorNorm (after peak normalization)

      brightnessScore,
      noisiness: noiseScore,
      darkConfirm,

      centroidNorm: centroidLight,
      centroidLo: 0.0,
      centroidHi: 1.0,

      lowNorm: lowLight,
      midNorm: midLight,
      highNorm: highLight,

      rms: rmsLight,
      envelopeRaw: envLight,
      envelopeNorm: envLight,
      envelopeLo: 0.0,
      envelopeHi: 1.0,

      fluxNorm: fluxLight,
      fluxLo: 0.0,
      fluxHi: 1.0,

      onsetRateAll: 0.0,
      onsetRateHigh: 0.0,
      onsetRateLow: 0.0,

      rateHighRaw: 0.0,
      rateHighNorm: 0.0,
      rateLowRaw: 0.0,
      rateLowNorm: 0.0,
      kickRateRaw: 0.0,
      kickRate01: 0.0,

      rmsLo: 0.0,
      rmsHi: 1.0,

      noiseFloor: 0.0,

      energyMul: 0.0,
      spectralFullness: 0.0,

      zcrRaw: raw.zcrRaw,
      zcrNorm: zcr01,
    },
  };
}

/**
 * Convert RGB to HSL
 * Returns [h, s, l] where h in [0..360), s in [0..1], l in [0..1]
 */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r = clamp01(r);
  g = clamp01(g);
  b = clamp01(b);

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        break;
      case g:
        h = ((b - r) / d + 2) / 6;
        break;
      case b:
        h = ((r - g) / d + 4) / 6;
        break;
    }
  }

  return [h * 360, s, l];
}

/**
 * Convert HSL to RGB
 * h in [0..360), s in [0..1], l in [0..1]
 * Returns [r, g, b] each in [0..1]
 */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = h % 360;
  s = clamp01(s);
  l = clamp01(l);

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0, g = 0, b = 0;

  if (h < 60) {
    r = c; g = x; b = 0;
  } else if (h < 120) {
    r = x; g = c; b = 0;
  } else if (h < 180) {
    r = 0; g = c; b = x;
  } else if (h < 240) {
    r = 0; g = x; b = c;
  } else if (h < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }

  return [clamp01(r + m), clamp01(g + m), clamp01(b + m)];
}

/**
 * Compute perceived luminance from RGB
 */
function computeLuminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Normalize RGB to constant target luminance
 */
function normalizeToLuminance(
  r: number,
  g: number,
  b: number,
  targetLuminance: number
): [number, number, number] {
  const currentLum = computeLuminance(r, g, b);
  if (currentLum < EPS) {
    return [r, g, b];
  }

  const scale = targetLuminance / currentLum;
  const newR = clamp01(r * scale);
  const newG = clamp01(g * scale);
  const newB = clamp01(b * scale);

  return [newR, newG, newB];
}

/**
 * Map intensity01 to HUE and color01 to SATURATION + VIBRANCE + CONTRAST
 *
 * HUE PATH (STRICT): Keyframe-based piecewise linear interpolation
 * - t=0.00 : YELLOW (hue 60°)
 * - t=0.25 : GREEN (hue 120°)
 * - t=0.50 : BLUE (hue 240°)
 * - t=0.75 : MAGENTA (hue 300°)
 * - t=1.00 : RED (hue 0°)
 * Smooth, monotonic, evenly distributed across 0..1
 *
 * COLOUR CONTROL (STRICT):
 * - Saturation: 0-100% (colour01 directly)
 * - Vibrance: 0-100% (boosts low-saturation colors more)
 * - Contrast: 0-50% (small contrast boost, doesn't destroy hue)
 * All apply equally at ALL hues (yellow, green, blue, magenta, red)
 *
 * @param intensity01 - Intensity value 0..1 (controls HUE via keyframe path)
 * @param color01 - Color value 0..1 (controls SATURATION + VIBRANCE + CONTRAST)
 * @returns RGB color [r, g, b] each 0..1
 */
export function mapDarknessToColor(intensity01: number, color01: number = 0.5): [number, number, number] {
  const i = clamp01(intensity01);
  const c = clamp01(color01);

  const KEYFRAMES: Array<{ t: number; hue: number }> = [
    { t: 0.00, hue: 60.0 },   // YELLOW
    { t: 0.25, hue: 120.0 },  // GREEN
    { t: 0.50, hue: 240.0 },  // BLUE
    { t: 0.75, hue: 300.0 },  // MAGENTA
    { t: 1.00, hue: 0.0 },    // RED
  ];

  let hueDegrees: number;

  if (i <= 0.0) {
    hueDegrees = KEYFRAMES[0].hue;
  } else if (i >= 1.0) {
    hueDegrees = KEYFRAMES[4].hue;
  } else {
    let keyframeIndex = 0;
    for (let k = 0; k < KEYFRAMES.length - 1; k++) {
      if (i >= KEYFRAMES[k].t && i <= KEYFRAMES[k + 1].t) {
        keyframeIndex = k;
        break;
      }
    }

    const k0 = KEYFRAMES[keyframeIndex];
    const k1 = KEYFRAMES[keyframeIndex + 1];

    const segmentRange = k1.t - k0.t;
    const segmentPos = (i - k0.t) / Math.max(EPS, segmentRange);
    const hueRange = k1.hue - k0.hue;

    if (Math.abs(hueRange) > 180.0) {
      if (hueRange < 0) {
        hueDegrees = k0.hue + segmentPos * (360.0 + hueRange);
        if (hueDegrees >= 360.0) hueDegrees -= 360.0;
      } else {
        hueDegrees = k0.hue + segmentPos * (hueRange - 360.0);
        if (hueDegrees < 0.0) hueDegrees += 360.0;
      }
    } else {
      hueDegrees = k0.hue + segmentPos * hueRange;
    }
  }

  // Apply shaped curves to color01 for gradual saturation ramp
  // Use exponents > 1 so saturation ramps slowly across 0..1 range
  const cSat = clamp01(Math.pow(c, 1.8));  // Saturation curve (exponent 1.8)
  const cVib = clamp01(Math.pow(c, 2.2));  // Vibrance curve (exponent 2.2, slower/weaker)

  // Base saturation from shaped curve
  const satBase = cSat;
  
  // Vibrance: weaker and slower than base saturation
  // Only adds 25% of the vibrance boost (reduced from 60%)
  const satWithVibrance = clamp01(satBase + cVib * (1.0 - satBase) * 0.25);

  const valueBase = 0.5;

  const rgbBase = hslToRgb(hueDegrees, satWithVibrance, valueBase);

  // Contrast: also slow-start with exponent 1.4, reduced max amount to 0.35 (from 0.5)
  const contrastAmt = clamp01(Math.pow(c, 1.4)) * 0.35;
  const rgbContrasted: [number, number, number] = [
    clamp01((rgbBase[0] - 0.5) * (1.0 + contrastAmt) + 0.5),
    clamp01((rgbBase[1] - 0.5) * (1.0 + contrastAmt) + 0.5),
    clamp01((rgbBase[2] - 0.5) * (1.0 + contrastAmt) + 0.5),
  ];

  return rgbContrasted;
}

// ============================================================================
// LIGHT CONFIGURATION (All settings editable here)
// ============================================================================

// Light positions (initial/static positions)
export const LIGHT_POSITIONS = {
  key: { x: 2.2, y: 3.2, z: 2.0 },
  fill: { x: -2.0, y: 1.2, z: 2.2 },
  rim: { x: -2.2, y: 2.8, z: -2.2 },
  top: { x: 0, y: 5.0, z: -1.0 },
} as const;

// Light intensity configuration
export const LIGHT_INTENSITY_CONFIG = {
  keyLow: 0.94,
  keyHigh: 2.56,
  fillLow: 1.1,
  fillHigh: 0.52,
  rimLow: 0.5,
  rimHigh: 1.52,
  fillCurve: 1.6,
  morphEnd: 0.8,

  peakStart: 0.85,
  topMaxIntensity: 1.8,
  keyAtPeakStart: 2.16,
  fillAtPeakStart: 0.12,
  rimAtPeakStart: 1.02,

  topForwardStartIntensity: 0.95,
  topForwardOffset: -1.5,
  topIntensityBoost: 0.8,
} as const;

// Ambient light intensity
export const AMBIENT_LIGHT_INTENSITY = 0.216;

/**
 * Apply intensity to lighting rig morph
 */
export function applyIntensityToLights(intensity01: number): {
  key: number;
  fill: number;
  rim: number;
  top: number;
} {
  const i = clamp01(intensity01);
  const cfg = LIGHT_INTENSITY_CONFIG;

  if (i >= cfg.peakStart) {
    const peakT = (i - cfg.peakStart) / (1.0 - cfg.peakStart);
    const topIntensity = cfg.topMaxIntensity * peakT;
    const mainFade = 1.0 - peakT;

    return {
      key: cfg.keyAtPeakStart * mainFade,
      fill: cfg.fillAtPeakStart * mainFade,
      rim: cfg.rimAtPeakStart * mainFade,
      top: topIntensity,
    };
  }

  const morphT = i / cfg.morphEnd;
  const morphTClamped = clamp01(morphT);

  const keyIntensity = cfg.keyLow + (cfg.keyHigh - cfg.keyLow) * morphTClamped;
  const rimIntensity = cfg.rimLow + (cfg.rimHigh - cfg.rimLow) * morphTClamped;

  const fillCurve = Math.pow(morphTClamped, cfg.fillCurve);
  const fillIntensity = cfg.fillLow + (cfg.fillHigh - cfg.fillLow) * fillCurve;

  return {
    key: keyIntensity,
    fill: fillIntensity,
    rim: rimIntensity,
    top: 0.0,
  };
}

/**
 * Get top light position based on intensity
 */
export function getTopLightPosition(
  intensity01: number,
  cameraForward: { x: number; y: number; z: number }
): [number, number, number] {
  const i = clamp01(intensity01);
  const cfg = LIGHT_INTENSITY_CONFIG;
  const basePos = LIGHT_POSITIONS.top;

  if (i >= cfg.topForwardStartIntensity) {
    const maxIntensityT = (i - cfg.topForwardStartIntensity) / (1.0 - cfg.topForwardStartIntensity);
    const forwardOffset = cfg.topForwardOffset * maxIntensityT;

    return [
      basePos.x + cameraForward.x * forwardOffset,
      basePos.y + cameraForward.y * forwardOffset,
      basePos.z + cameraForward.z * forwardOffset,
    ];
  }

  return [basePos.x, basePos.y, basePos.z];
}

/**
 * Get top light intensity with boost at max intensity
 */
export function getTopLightIntensity(baseIntensity: number, intensity01: number): number {
  const i = clamp01(intensity01);
  const cfg = LIGHT_INTENSITY_CONFIG;

  if (i >= cfg.topForwardStartIntensity) {
    const maxIntensityT = (i - cfg.topForwardStartIntensity) / (1.0 - cfg.topForwardStartIntensity);
    return baseIntensity * (1.0 + cfg.topIntensityBoost * maxIntensityT);
  }

  return baseIntensity;
}

/**
 * Reset lighting state
 */
export function resetLightingState(): void {
  smoothedFinalIntensity = 0.0;
  smoothedIntensity = 0.0;
  intensityRollingBuffer = [];
  prevIntensity01 = 0.0;
  smoothedColor = 0.0;
  energyWindow = [];
  onsetHighEvents = [];
  onsetLowEvents = [];
  lastOnsetHighUpdate = 0;
  lastOnsetLowUpdate = 0;
  silenceStartTime = null;

  fluxLo = 0.0;
  fluxHi = 1.0;
  centroidLo = 0.0;
  centroidHi = 1.0;
  lowLo = 0.0;
  lowHi = 1.0;
  
  // Reset color driver peak tracker
  colorDriverPeak = 0.10;
  midLo = 0.0;
  midHi = 1.0;
  highLo = 0.0;
  highHi = 1.0;
  zcrLo = 0.0;
  zcrHi = 1.0;
  rateHighLo = 0.0;
  rateHighHi = 10.0;
  rateLowLo = 0.0;
  rateLowHi = 10.0;
  rmsLo = 0.0;
  rmsHi = 1.0;
  envelopeLo = 0.0;
  envelopeHi = 1.0;
  noiseFloor = 0.001;
  smoothedEnvelopeForSustain = 0.0;

  energyWindow = [];

  fluxBaseline = 0.0;
  prevFluxNorm = 0.0;

  intensityAgcGain = 1.0;
  colorAgcGain = 1.0;
}
