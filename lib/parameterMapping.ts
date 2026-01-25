/**
 * Parameter Mapping Layer
 * 
 * Maps RAW parameter values (0..1) to MAPPED values (0..1) with per-parameter configuration.
 * This layer sits between raw feature extraction and sensitivity/gate processing.
 * 
 * Architecture:
 * - RAW: Source signal from audio analysis (0..1)
 * - MAPPED: User-facing tunable signal (defaults to RAW, but can be customized per-parameter)
 * - All downstream processing (sensitivity, gates, etc.) reads from MAPPED
 */

import type { ParameterId } from "./parameterStorage";

export type MappingConfig = {
  enabled: boolean;      // If false, pass-through (mapped = raw)
  gain: number;          // Gain multiplier (default 1.0)
  curve: number;         // Power curve exponent (default 1.0 = linear)
  attackHz: number | null; // Attack smoothing rate in Hz (null = no smoothing, match raw)
  releaseHz: number | null; // Release smoothing rate in Hz (null = no smoothing, match raw)
  clampMin: number;      // Minimum output value (default 0)
  clampMax: number;      // Maximum output value (default 1)
};

// Per-parameter mapping configuration
// For parameters not listed, defaults to identity (pass-through)
export const PARAMETER_MAPPING_CONFIG: Partial<Record<ParameterId, MappingConfig>> = {
  // Beat, Kick, Density, Noise, Motion, Brightness: identity mapping (MAPPED = RAW)
  Beat: {
    enabled: true,
    gain: 1.0,
    curve: 1.0, // Linear (no curve)
    attackHz: null, // No smoothing (match raw responsiveness)
    releaseHz: null, // No smoothing (match raw responsiveness)
    clampMin: 0,
    clampMax: 1,
  },
  Kick: {
    enabled: true,
    gain: 1.0,
    curve: 1.0,
    attackHz: null,
    releaseHz: null,
    clampMin: 0,
    clampMax: 1,
  },
  Density: {
    enabled: true,
    gain: 1.0,
    curve: 1.0,
    attackHz: null,
    releaseHz: null,
    clampMin: 0,
    clampMax: 1,
  },
  Noise: {
    enabled: true,
    gain: 1.0,
    curve: 1.0,
    attackHz: null,
    releaseHz: null,
    clampMin: 0,
    clampMax: 1,
  },
  Motion: {
    enabled: true,
    gain: 1.0,
    curve: 1.0,
    attackHz: null,
    releaseHz: null,
    clampMin: 0,
    clampMax: 1,
  },
  Brightness: {
    enabled: true,
    gain: 1.0,
    curve: 1.0,
    attackHz: null,
    releaseHz: null,
    clampMin: 0,
    clampMax: 1,
  },
};

// Smoothing state per parameter (for attack/release)
const mappingSmoothState = new Map<ParameterId, number>();

/**
 * Map a raw parameter value to a mapped value using the parameter's mapping config
 * 
 * @param paramId - Parameter ID
 * @param rawValue - Raw value from audio analysis (0..1)
 * @param dtSec - Delta time in seconds (for smoothing)
 * @returns Mapped value (0..1)
 */
export function mapParameter(
  paramId: ParameterId,
  rawValue: number,
  dtSec: number
): number {
  const config = PARAMETER_MAPPING_CONFIG[paramId];
  
  // If no config or disabled, pass-through (identity)
  if (!config || !config.enabled) {
    return Math.max(0, Math.min(1, rawValue));
  }
  
  // Apply gain
  let mapped = rawValue * config.gain;
  
  // Apply curve (power curve)
  if (config.curve !== 1.0) {
    mapped = Math.pow(Math.max(0, Math.min(1, mapped)), config.curve);
  }
  
  // Apply smoothing (attack/release) if configured
  if (config.attackHz !== null || config.releaseHz !== null) {
    const prev = mappingSmoothState.get(paramId) ?? mapped;
    const attackHz = config.attackHz ?? 1000; // Very fast if not specified
    const releaseHz = config.releaseHz ?? 1000; // Very fast if not specified
    
    const rising = mapped > prev;
    const hz = rising ? (config.attackHz ?? 1000) : (config.releaseHz ?? 1000);
    
    // Exponential smoothing: alpha = 1 - exp(-2π * hz * dt)
    const alpha = 1.0 - Math.exp(-2 * Math.PI * hz * Math.max(0.0005, dtSec));
    mapped = prev + (mapped - prev) * alpha;
    
    mappingSmoothState.set(paramId, mapped);
  } else {
    // No smoothing: update state directly
    mappingSmoothState.set(paramId, mapped);
  }
  
  // Clamp to configured range
  mapped = Math.max(config.clampMin, Math.min(config.clampMax, mapped));
  
  return Math.max(0, Math.min(1, mapped));
}

/**
 * Reset mapping state (useful for testing or reset)
 */
export function resetMappingState(): void {
  mappingSmoothState.clear();
}
