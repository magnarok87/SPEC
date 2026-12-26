/**
 * Slow AI "Music Brain" Module
 * 
 * Updates at low frequency (0.5-2s) and outputs stable music descriptors:
 * - aiEnergy: 0..1 (calm -> intense)
 * - aiDarkness: 0..1 (bright -> dark)
 * - aiRhythmDensity: 0..1 (sparse -> dense)
 * 
 * This is slow macro control; DSP remains the fast reflex.
 */

import { AUDIO_TUNING } from "./audioTuning";

export type AiFeatures = {
  energy: number;      // 0..1, calm -> intense
  darkness: number;   // 0..1, bright -> dark
  density: number;    // 0..1, sparse -> dense
};

// State for fallback heuristic
let fallbackState = {
  darknessSmoothed: 0.5,  // Smoothed darkness (from centroid)
  lastUpdateMs: 0,
};

// ONNX model state (for future use)
let onnxModel: any = null;
let modelLoaded = false;

/**
 * Initialize the slow brain (load ONNX model if available)
 * Currently a stub - will load model when available
 */
export async function initSlowBrain(): Promise<boolean> {
  // TODO: Load ONNX model from public/models/musicBrain.onnx
  // For now, always use fallback
  modelLoaded = false;
  return false;
}

/**
 * Run slow brain inference.
 * Uses DSP features only. A future ONNX model will also need ~1 second of 16kHz mono samples;
 * collecting those costs work on every frame, so add it together with the model.
 * @param dspFeatures - Optional DSP features for fallback heuristic
 * @returns AI features {energy, darkness, density}
 */
export function runSlowBrain(
  dspFeatures?: {
    rms: number;
    low: number;
    mid: number;
    high: number;
    flux: number;
    centroid: number;
    onsetRate: number; // pulses per second
  }
): AiFeatures {
  // If model is loaded, use it
  if (modelLoaded && onnxModel) {
    // TODO: Run ONNX inference
    // const output = await onnxModel.run({ input: pcm16kMono });
    // return { energy: output.energy, darkness: output.darkness, density: output.density };
  }

  // Fallback heuristic using DSP features
  return runFallbackHeuristic(dspFeatures);
}

/**
 * Fallback heuristic using DSP features
 * This provides reasonable defaults until ONNX model is available
 */
function runFallbackHeuristic(
  dspFeatures?: {
    rms: number;
    low: number;
    mid: number;
    high: number;
    flux: number;
    centroid: number;
    onsetRate: number;
  }
): AiFeatures {
  if (!dspFeatures) {
    // No features available, return neutral values
    return {
      energy: 0.5,
      darkness: 0.5,
      density: 0.5,
    };
  }

  const { rms, low, mid, high, flux, centroid, onsetRate } = dspFeatures;

  // Energy: combination of RMS, low-band energy, and flux
  // Higher RMS + low + flux => higher energy
  const energyRaw = Math.min(1.0, (rms * 0.4 + low * 0.35 + flux * 0.25) * 2.0);
  const energy = clamp01(energyRaw);

  // Darkness: inverse of centroid (higher centroid = brighter)
  // Smooth darkness over time to avoid jitter
  const darknessRaw = 1.0 - clamp01(centroid);
  const now = performance.now();
  // Clamp dt to prevent huge jumps when tab resumes (max 0.1 seconds)
  // This prevents darkness smoothing from jumping when tab is hidden for a while
  const dt = Math.max(0.001, Math.min(0.1, (now - fallbackState.lastUpdateMs) / 1000));
  fallbackState.lastUpdateMs = now;
  
  // Smooth darkness with slow attack/release (2-4s time constant)
  const darknessTau = 3.0; // seconds
  const darknessAlpha = 1.0 - Math.exp(-dt / darknessTau);
  fallbackState.darknessSmoothed = fallbackState.darknessSmoothed + 
    (darknessRaw - fallbackState.darknessSmoothed) * darknessAlpha;
  const darkness = clamp01(fallbackState.darknessSmoothed);

  // Density: onset rate normalized to 0..1
  // Higher onset rate => denser rhythm
  // Normalize: 0-10 pulses/sec maps to 0-1
  const densityRaw = Math.min(1.0, onsetRate / 10.0);
  const density = clamp01(densityRaw);

  return {
    energy,
    darkness,
    density,
  };
}

/**
 * Clamp value to [0, 1]
 */
function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/**
 * Reset fallback state (call on audio restart)
 */
export function resetSlowBrain(): void {
  fallbackState = {
    darknessSmoothed: 0.5,
    lastUpdateMs: 0,
  };
}
