# Elite Intensity Detection Implementation

## Overview

Complete hybrid intensity system that reliably separates calm/ambient music from intense/noisy/aggressive music using signal analysis + optional YAMNet AI with mandatory calm suppression.

## Architecture

```
HYBRID INTENSITY = SignalIntensity (fast, physical)
                + AIIntensity (semantic confirmation)
                + Anti-Calm Suppression (critical)
```

## Components

### 1. Signal Intensity (Fast, Frame-Based)

**Computed from:**
- **TransientRate** (0.35 weight): Onsets/sec from windowChangeScore, normalized to 0..1
- **SpectralFlux** (0.25 weight): Multi-band flux (sub, mid, high), weighted average
- **HighBandActivity** (0.20 weight): Energy >2kHz (high2000_8000Raw)
- **NoiseScore** (0.20 weight): 70% flatness + 30% ZCR

**Formula:**
```
SignalIntensityRaw = clamp01(
  0.35 * TransientRate +
  0.25 * SpectralFlux +
  0.20 * HighBandActivity +
  0.20 * NoiseScore
)
```

**Contrast curve:** `gamma = 1.3` (pushes mid values down, preserves highs)

**DO NOT USE:**
- ❌ Raw RMS as intensity driver
- ❌ Long low-frequency energy as positive signal

### 2. Calm / Sustain Suppression (MANDATORY)

**Detects CALMNESS:**
- Low TransientRate
- Low Flux (spectralFlux)
- High Sustainedness (slow envelope variance)
- Low NoiseScore

**CalmScore Formula:**
```
CalmScore = clamp01(
  0.45 * Sustainedness +
  0.30 * LowFlux +
  0.25 * LowTransientRate
)
```

**HARD Suppression:**
```
If CalmScore > 0.6:
  SignalIntensityRaw *= lerp(1.0 → 0.15, CalmScore)
```

**Result:**
- ✅ Pads NEVER look intense
- ✅ Long bass NEVER looks intense
- ✅ Calm music stays calm

### 3. Optional AI Intensity (YAMNET, SLOW)

**This is NOT a replacement — it is confirmation.**

**Run YAMNet at 2–4 Hz only** (already handled in AudioController)

**Class Mapping:**
- **POSITIVE (aggression):** Drum, Bass drum, Percussion, Hi-hat, Noise, Distortion, Electronic music
- **NEGATIVE (calm):** Silence, Ambient music, Background music, Speech, Nature sounds

**Formula:**
```
IntensityAIraw = clamp01(0.55*drumScore + 0.35*noiseScore - 0.25*silenceScore)
```

**Smoothing:**
- Attack: ~0.8s
- Release: ~3.5s

**If YAMNet unavailable → AIIntensity = null**

### 4. Hybrid Fusion (CRITICAL LOGIC)

**Rules:**
- If SignalIntensity < 0.3 → AI has NO EFFECT
- If SignalIntensity >= 0.3 → AI may boost

**Fusion Formula:**
```
If AIIntensity exists AND SignalIntensity >= 0.3:
  IntensityHybrid = clamp01(
    SignalIntensity * (1 - AI_WEIGHT) +
    max(SignalIntensity, AIIntensity) * AI_WEIGHT
  )
Else:
  IntensityHybrid = SignalIntensity
```

**AI_WEIGHT = 0.2** (20% contribution)

**Key Point:** AI can only BOOST or CONFIRM signal intensity. It can NEVER force intensity high alone.

### 5. Final Perceptual Shaping

**Applied:**
- Soft floor at 0.05
- Ceiling guard at 0.95
- Attack: 0.5–0.8s (using 0.65s)
- Release: 2.5–4.0s (using 3.0s)

**Final Formula:**
```
intensityFinal = clamp01(intensityHybrid)
intensityFinal = max(0.05, min(0.95, intensityFinal))  // Soft floor/ceiling
INTENSITY = smooth(intensityFinal, attack=0.65s, release=3.0s)
```

## Debug Fields Exposed

All components are exposed for UI graphs:

**Signal Components:**
- `transientRate` - Onsets/sec (0..1)
- `spectralFlux` - Overall spectral flux (0..1)
- `highBandActivity` - High-band energy >2kHz (0..1)
- `noiseScore` - Noise score (flatness + ZCR) (0..1)
- `kickRate` - Kick rate (short LF impulses) (0..1)

**Calm Detection:**
- `sustainedness` - Sustainedness indicator (0..1)
- `calmScore` - Calm score (0..1)
- `calmSuppression` - Suppression factor applied (0.15..1.0)

**Intensity Pipeline:**
- `signalIntensityRaw` - Raw signal intensity before calm suppression
- `intensitySignal` - Signal intensity after smoothing
- `intensityAI` - AI intensity (after smoothing)
- `intensityHybrid` - Hybrid fusion result
- `intensityFinal` - Final intensity after perceptual shaping
- `aiWeight` - Current AI blend weight (0.0 if disabled)

## Guarantees

This system MUST ensure:

✅ **Ambient / drone / calm music → Intensity < 0.25**
✅ **Deep bass pads → LOW intensity**
✅ **Slow techno → medium only**
✅ **Hard techno / noisy / distorted → high intensity**
✅ **No accumulation bugs**
✅ **No RMS cheating**
✅ **No false highs from bass**
✅ **Stable, perceptually correct behavior**

## Status

✅ **Elite intensity detection fully implemented:**
- ✅ Signal-based intensity (transient rate, flux, high-band, noise)
- ✅ Calm/sustain suppression (mandatory, hard suppression)
- ✅ Optional AI intensity (YAMNet, semantic confirmation)
- ✅ Hybrid fusion (AI only boosts when signal >= 0.3)
- ✅ Final perceptual shaping (soft floor/ceiling, proper smoothing)
- ✅ All debug fields exposed
- ✅ YAMNet fully optional, runtime-only

The intensity system now reliably separates calm from intense music using a hybrid approach that combines fast signal analysis with optional semantic AI confirmation, with mandatory calm suppression to prevent false highs.
