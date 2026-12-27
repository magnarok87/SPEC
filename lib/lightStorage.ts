/**
 * Per-light configuration storage
 * Stores slider value (0-100) and selected audio parameter for each light fixture
 */

export type AudioParameter = 
  | "Manual"
  | "INTENSITY"
  | "MOOD"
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

export type LightConfig = {
  baseIntensity: number; // 0-100
  modSource: AudioParameter;
};

export type LightConfigs = Record<string, LightConfig>; // key: lightId

/** What a visitor sees with the wireframe off, until they change it */
export const DEFAULT_LIGHT_CONFIGS: LightConfigs = {
  KeyLight: { baseIntensity: 60, modSource: "Manual" },
  Fill: { baseIntensity: 50, modSource: "Manual" },
  Rim: { baseIntensity: 50, modSource: "Manual" },
  Top: { baseIntensity: 50, modSource: "Manual" },
  Ambient: { baseIntensity: 10, modSource: "Manual" },
};

/** v2: new defaults, so levels saved under the old key do not count */
const STORAGE_KEY = "spec_light_configs:v2";

const DEFAULT_CONFIG: LightConfig = {
  baseIntensity: 50,
  modSource: "Manual",
};

/**
 * Get all light configurations from localStorage
 */
export function getLightConfigs(): LightConfigs {
  if (typeof window === "undefined") return {};
  
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return {};
    return JSON.parse(stored);
  } catch {
    return {};
  }
}

/**
 * Get configuration for a specific light (with defaults)
 */
export function getLightConfig(lightId: string): LightConfig {
  const configs = getLightConfigs();
  return configs[lightId] || { ...DEFAULT_CONFIG };
}

/**
 * Save configuration for a specific light
 */
export function setLightConfig(lightId: string, config: LightConfig): void {
  if (typeof window === "undefined") return;
  
  const configs = getLightConfigs();
  configs[lightId] = config;
  
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configs));
  } catch (err) {
    console.warn("[lightStorage] Failed to save light config:", err);
  }
}

/**
 * Save all light configurations at once
 */
export function setLightConfigs(configs: LightConfigs): void {
  if (typeof window === "undefined") return;
  
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configs));
  } catch (err) {
    console.warn("[lightStorage] Failed to save light configs:", err);
  }
}
