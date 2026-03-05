/**
 * Influence computation: bruker signalEngine for stabil, forutsigbar respons.
 * Verdier [0, 1]. Framerate-uavhengig. Ingen jitter.
 */
import type { AllSnapshots } from "./types";
import { clamp01 } from "./normalize";
import { computeSignals } from "./signalEngine";

const INFLUENCE_KEYS_LIST = ["nature", "btc", "gold", "wiki", "gdelt", "atmosphere", "cybermap"] as const;

let lastComputeMs = 0;

export interface InfluenceStats {
  min: number;
  avg: number;
  max: number;
}

export interface CalibrationBounds {
  lo: number;
  hi: number;
}

export interface ExplainEntry {
  rawInputs: Record<string, number | string | null>;
  forceSignal: { name: string; value: number };
  calibrator: { lo: number; hi: number; windowSeconds: number; sampleCount: number } | null;
  mappedPreClip: number;
  clipped01: number;
  smoothing: { dt: number; tau: number; alphaEffective: number };
  final01: number;
  reasonLine: string;
}

export interface InfluenceResult {
  influences: Record<string, number>;
  stats: Record<string, InfluenceStats>;
  calibrationBounds?: Record<string, CalibrationBounds>;
  explain?: Record<string, ExplainEntry>;
}

export function computeInfluences(snapshots: AllSnapshots): InfluenceResult {
  const s = snapshots;
  const now = Date.now();
  const dtSec = lastComputeMs > 0 ? (now - lastComputeMs) / 1000 : 0.03;
  lastComputeMs = now;

  const signals = computeSignals({
    nowMs: now,
    dtSec,
    nature: {
      lastTriggerMs: s.nature.lastTriggerMs ?? null,
      status: s.nature.status,
    },
    wiki: {
      lastUpdateMs: s.wiki.lastUpdateMs ?? null,
      status: s.wiki.status,
    },
    btc: {
      lastPrice: s.btc.lastPrice,
      signedRetEwma: s.btc.signedRetEwma ?? 0,
      status: s.btc.status,
    },
    gold: {
      lastPrice: s.gold.lastPrice,
      signedRetEwma: s.gold.signedRetEwma ?? 0,
      status: s.gold.status,
    },
    gdelt: {
      flowFast: s.gdelt.flowFast ?? 0,
      status: s.gdelt.status,
    },
    atmosphere: {
      stressRaw: s.atmosphere.stressRaw ?? 0,
      status: s.atmosphere.status,
    },
    cybermap: {
      flowPerSecond: s.cybermap.flowPerSecond ?? 0,
      status: s.cybermap.status,
    },
  });

  const influences: Record<string, number> = {
    nature: clamp01(signals.nature),
    btc: clamp01(signals.btc),
    gold: clamp01(signals.gold),
    wiki: clamp01(signals.wiki),
    gdelt: clamp01(signals.gdelt),
    atmosphere: clamp01(signals.atmosphere),
    cybermap: clamp01(signals.cybermap),
    usgs: 0,
    noaa: 0,
    swpc: 0,
  };

  const calibrationBounds: Record<string, CalibrationBounds> = {
    nature: { lo: 0, hi: 1 },
    btc: { lo: 0, hi: 1 },
    gold: { lo: 0, hi: 1 },
    wiki: { lo: 0, hi: 1 },
    gdelt: { lo: 0, hi: 1 },
    atmosphere: { lo: 0, hi: 1 },
    cybermap: { lo: 0, hi: 1 },
  };

  const explain: Record<string, ExplainEntry> = {
    nature: {
      rawInputs: { lastTriggerMs: s.nature.lastTriggerMs, energy: s.nature.energy },
      forceSignal: { name: "event", value: signals.nature },
      calibrator: null,
      mappedPreClip: signals.nature,
      clipped01: signals.nature,
      smoothing: { dt: dtSec, tau: 10, alphaEffective: 0 },
      final01: influences.nature,
      reasonLine: "Event → 1, decay 10s",
    },
    btc: {
      rawInputs: { signedRetEwma: s.btc.signedRetEwma, lastPrice: s.btc.lastPrice },
      forceSignal: { name: "pct", value: signals.btc },
      calibrator: null,
      mappedPreClip: signals.btc,
      clipped01: signals.btc,
      smoothing: { dt: dtSec, tau: 1, alphaEffective: 1 - Math.exp(-dtSec) },
      final01: influences.btc,
      reasonLine: "pct → target, smooth τ=1s",
    },
    gold: {
      rawInputs: { signedRetEwma: s.gold.signedRetEwma, lastPrice: s.gold.lastPrice },
      forceSignal: { name: "pct", value: signals.gold },
      calibrator: null,
      mappedPreClip: signals.gold,
      clipped01: signals.gold,
      smoothing: { dt: dtSec, tau: 1, alphaEffective: 1 - Math.exp(-dtSec) },
      final01: influences.gold,
      reasonLine: "pct → target, smooth τ=1s",
    },
    wiki: {
      rawInputs: { lastUpdateMs: s.wiki.lastUpdateMs, eventsPerSec: s.wiki.eventsPerSec },
      forceSignal: { name: "event", value: signals.wiki },
      calibrator: null,
      mappedPreClip: signals.wiki,
      clipped01: signals.wiki,
      smoothing: { dt: dtSec, tau: 1, alphaEffective: 0 },
      final01: influences.wiki,
      reasonLine: "Event → 1, decay 1s",
    },
    gdelt: {
      rawInputs: { flowFast: s.gdelt.flowFast, newPerPoll: s.gdelt.newPerPoll },
      forceSignal: { name: "flowFast", value: signals.gdelt },
      calibrator: null,
      mappedPreClip: signals.gdelt,
      clipped01: signals.gdelt,
      smoothing: { dt: dtSec, tau: 2, alphaEffective: 1 - Math.exp(-dtSec / 2) },
      final01: influences.gdelt,
      reasonLine: "flowFast → norm, smooth τ=2s",
    },
    atmosphere: {
      rawInputs: { stressRaw: s.atmosphere.stressRaw, aircraftCount: s.atmosphere.aircraftCount },
      forceSignal: { name: "stressRaw", value: signals.atmosphere },
      calibrator: null,
      mappedPreClip: signals.atmosphere,
      clipped01: signals.atmosphere,
      smoothing: { dt: dtSec, tau: 1.5, alphaEffective: 1 - Math.exp(-dtSec / 1.5) },
      final01: influences.atmosphere,
      reasonLine: "60s rate → norm, smooth τ=1.5s",
    },
    cybermap: {
      rawInputs: { flowPerSecond: s.cybermap.flowPerSecond, flowVariance: s.cybermap.flowVariance },
      forceSignal: { name: "flowPerSecond", value: signals.cybermap },
      calibrator: null,
      mappedPreClip: signals.cybermap,
      clipped01: signals.cybermap,
      smoothing: { dt: dtSec, tau: 1.5, alphaEffective: 1 - Math.exp(-dtSec / 1.5) },
      final01: influences.cybermap,
      reasonLine: "60s rate → norm, smooth τ=1.5s",
    },
  };

  const stats: Record<string, InfluenceStats> = {};
  for (const key of INFLUENCE_KEYS_LIST) {
    stats[key] = { min: 0, avg: 0.5, max: 1 };
  }
  stats.usgs = stats.noaa = stats.swpc = { min: 0, avg: 0, max: 0 };

  return { influences, stats, calibrationBounds, explain };
}
