/**
 * Utility for persisting parameter settings (sensitivity and invert) to localStorage
 */

export type ParameterId =
  | "Energy"
  | "LOW"
  | "MID"
  | "HIGH"
  | "Beat"
  | "Kick"
  | "Density"
  | "Noise"
  | "Motion"
  | "Brightness";

/** Everything that can be connected in the Signal panel. Uses the same ids as the light sources. */
export type SignalId = ParameterId | "INTENSITY" | "MOOD";

export interface ParameterSettings {
  sensitivity: number; // 0.0 to 1.0, default 0.5
  invert: boolean;
  HIG: boolean; // High Intensity Gate: mutes parameter when Intensity < 0.5
  art: boolean; // Art mode: holds peak value between triggers, alternates polarity
}

export interface ParameterSettingsMap {
  [paramId: string]: ParameterSettings;
}

const STORAGE_KEY = "ui-parameter-settings";
const DEFAULT_SENSITIVITY = 0.5;

/**
 * Get all saved parameter settings from localStorage
 */
export function getSavedParameterSettings(): ParameterSettingsMap {
  if (typeof window === "undefined") return {};
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
}

/**
 * Save parameter settings
 */
export function saveParameterSettings(settings: ParameterSettingsMap): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Get settings for a specific parameter, or return defaults
 */
export function getParameterSettings(
  paramId: SignalId,
  defaults: ParameterSettings | null = null
): ParameterSettings {
  const saved = getSavedParameterSettings();
  const savedSettings = saved[paramId];
  
  if (savedSettings && typeof savedSettings.sensitivity === "number" && typeof savedSettings.invert === "boolean") {
    // Ensure HIG and art exist (for backwards compatibility)
    return {
      sensitivity: savedSettings.sensitivity,
      invert: savedSettings.invert,
      HIG: savedSettings.HIG ?? false,
      art: savedSettings.art ?? false,
    };
  }
  
  return defaults || {
    sensitivity: DEFAULT_SENSITIVITY,
    invert: false,
    HIG: false,
    art: false,
  };
}

/**
 * Save settings for a specific parameter
 */
export function saveParameterSetting(paramId: ParameterId, settings: ParameterSettings): void {
  if (typeof window === "undefined") return;
  const all = getSavedParameterSettings();
  all[paramId] = settings;
  saveParameterSettings(all);
}

/**
 * Apply sensitivity mapping: converts raw value using sensitivity-based threshold
 * Higher sensitivity = lower threshold = easier to trigger
 */
export function applySensitivity(rawValue: number, sensitivity: number): number {
  // Normalize sensitivity to threshold: 0.0 sensitivity = 1.0 threshold (hard to trigger)
  // 1.0 sensitivity = 0.0 threshold (easy to trigger)
  // 0.5 sensitivity = 0.5 threshold (medium)
  const threshold = 1.0 - sensitivity;
  
  // If value is below threshold, return 0
  // If value is above threshold, normalize to 0-1 range above threshold
  if (rawValue <= threshold) return 0;
  
  // Normalize remaining range
  const range = 1.0 - threshold;
  if (range <= 1e-6) return 1.0;
  
  return Math.min(1.0, (rawValue - threshold) / range);
}
