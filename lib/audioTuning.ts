// lib/audioTuning.ts
// ✅ BINARY / PUNCH preset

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
    rms: { gain: 1.0, threshold: 0.0, knee: 10.0, curve: 0.0, attackHz: 1, releaseHz: 1 },

    low: { gain: 1.8, threshold: 0.4, knee: 0.0, curve: 10.0, attackHz: 10.0, releaseHz: 1 },
    mid: { gain: 1.7, threshold: 0.3, knee: 2.0, curve: 5.0, attackHz: 10, releaseHz: 1 },
    high: { gain: 2.5, threshold: 0.2, knee: 3.0, curve: 2.0, attackHz: 10, releaseHz: 5 },

    centroid: { gain: 3.0, threshold: 0.0, knee: 10.0, curve: 0.0, attackHz: 1, releaseHz: 0.5 },
    spread: { gain: 4.5, threshold: 0.1, knee: 0.0, curve: 5.0, attackHz: 100, releaseHz: 10 },

    flux: { gain: 5, threshold: 0.1, knee: 20.0, curve: 0.0, attackHz: 1, releaseHz: 1 },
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
      diffGain: 10.0,        // keep your number
      baseFollowHz: 10.35,   // keep your number
      peakDecayPerSec: 0.2, // LONGER tail (smaller = slower decay in your current engine usage)
      thresh: 0.7,          // rarer (higher)
      cooldownMs: 1000,       // rarer (longer gap)
    },

    // ✅ HIGH = snappy transients (often + short feedback)
    onsetHigh: {
      diffGain: 10.0,        // keep your number
      baseFollowHz: 1.6,     // keep your number
      peakDecayPerSec: 4.0,  // SHORTER tail (bigger = faster decay in your current engine usage)
      thresh: 0.2,          // easier (lower)
      cooldownMs: 30,        // more frequent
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
        fluxGain: 9.0,        // keep your number
        fluxAttackHz: 1,      // keep your number
        threshFollowHz: 1.8,  // keep your number
        margin: 0.07,         // keep your number
        rmsGate: 0.08,        // slightly stricter gate (rarer)
        onsetGain: 2.0,       // keep your number
        onsetCurve: 5.5,      // keep your number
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
    defaultAnalysisGain: 3.0,
    defaultOutputVol: 0.5,
  },
};
