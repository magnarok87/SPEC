import type { AudioFeatures } from "../components/AudioController";
import type { ParameterId, SignalId } from "./parameterStorage";

export type FeatureKey = keyof AudioFeatures;

export const PARAMETER_IDS: ParameterId[] = [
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

/** The sources listed while the input is sound */
export const AUDIO_SIGNAL_IDS: SignalId[] = ["INTENSITY", "MOOD", ...PARAMETER_IDS];

/** Routing and the renderer still speak FeatureKey; this maps each parameter to its key. */
export const PARAMETER_TO_FEATURE_KEY: Record<SignalId, FeatureKey> = {
  INTENSITY: "intensity",
  MOOD: "mood",
  Energy: "rms",
  LOW: "low",
  MID: "mid",
  HIGH: "high",
  Beat: "onsetLow",
  Kick: "onsetHigh",
  Density: "spread",
  Noise: "zcr",
  Motion: "flux",
  Brightness: "centroid",
};

export const AUDIO_SIGNAL_LABELS: Record<SignalId, string> = {
  INTENSITY: "Intensity",
  MOOD: "Mood",
  Energy: "Energy",
  LOW: "Low",
  MID: "Mid",
  HIGH: "High",
  Beat: "Beat",
  Kick: "Kick",
  Density: "Density",
  Noise: "Noise",
  Motion: "Motion",
  Brightness: "Brightness",
};

/** World Data drives the first seven parameters, one source each. */
export const WORLD_SIGNALS: { id: ParameterId; source: string; label: string; about: string }[] = [
  { id: "Energy", source: "nature", label: "Nature", about: "Earthquakes and weather alerts (USGS, NOAA)" },
  { id: "LOW", source: "btc", label: "BTC", about: "Bitcoin market stress, live" },
  { id: "MID", source: "gold", label: "Gold", about: "Gold price, slow global uncertainty" },
  { id: "HIGH", source: "wiki", label: "Wiki", about: "Edits on Wikimedia right now" },
  { id: "Beat", source: "gdelt", label: "GDELT", about: "Tension in world news" },
  { id: "Kick", source: "atmosphere", label: "Atmosphere", about: "Flight traffic deviation (ADS-B)" },
  { id: "Density", source: "cybermap", label: "Cybermap", about: "Global cyber threat pressure" },
];

/** What a source is connected to */
export const RANDOM_KEY = "__RANDOM__";
export const LOOP_KEY = "__LOOP__";
export const REST_KEY = "__REST__";
