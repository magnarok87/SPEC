"use client";

import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import { AUDIO_TUNING, FeatureTuning, LegacyOnsetTuning } from "../lib/audioTuning";
import { initSlowBrain, runSlowBrain, resetSlowBrain, type AiFeatures } from "../lib/slowBrain";
import WorldDataList from "./panels/WorldDataList";
import { createInputGain, updateInputGain } from "../lib/autoGain";

/**
 * ✅ Features include:
 * onsetLow + onsetHigh (band-limited onsets) in addition to onset
 */
export type AudioFeatures = {
  rms: number;
  low: number;
  mid: number;
  high: number;
  centroid: number;
  spread: number;
  flux: number;
  onset: number;
  onsetLow: number;
  onsetHigh: number;
  zcr: number;
  envelope: number;
  /** Overall energy and tone of the music. Added by the page, from the lighting analysis. */
  intensity?: number;
  mood?: number;
};

/**
 * Raw lighting features: truly raw values BEFORE any shaping/gating/normalization
 * These are used ONLY for lighting and are independent of the avatar's input gain
 */
export type LightingRawFeatures = {
  rmsRaw: number;      // True RMS from time domain
  envRaw: number;      // Mean absolute value (envelope)
  lowRaw: number;      // Low band energy (raw)
  midRaw: number;      // Mid band energy (raw)
  highRaw: number;    // High band energy (raw)
  fluxRaw: number;     // Raw spectral flux (before shaping)
  centroidRaw: number; // Raw spectral centroid
  sub70Raw: number;    // Energy 0-70 Hz (for COLOR mapping, positive)
  band70_200Raw: number; // Energy 70-200 Hz (for COLOR mapping, neutral)
  hi200PlusRaw: number; // Energy >200 Hz (for COLOR mapping, negative)
  hi500PlusRaw: number; // Energy >500 Hz (for COLOR mapping, extra penalty)
  zcrRaw: number;      // Zero-crossing rate (for intensity noise detection)
  sub20_120Raw: number; // Energy 20-120 Hz (for kick detection)
  mid200_2000Raw: number; // Energy 200-2000 Hz (for mid flux)
  high2000_8000Raw: number; // Energy 2000-8000 Hz (for high flux)
  flatnessRaw: number; // Spectral flatness 200-8000 Hz (for noise detection)
};

export type InputSource = "audio" | "world";

type Status = "starting" | "running" | "waiting" | "blocked" | "missing" | "stopped";

/** Shown on top of the spectrum when no sound comes in. Pressing it tries again. */
const STATUS_TEXT: Record<Exclude<Status, "running">, string> = {
  starting: "Allow the microphone to let sound in",
  waiting: "Tap to start",
  blocked: "Microphone is blocked. Allow it in the browser, then tap here",
  missing: "No sound input found. Connect one, then tap here",
  stopped: "Sound input stopped. Tap to start again",
};

type Props = {
  onFeatures: (f: AudioFeatures, analysisGain?: number, auto?: AudioFeatures, raw?: LightingRawFeatures, ai?: AiFeatures) => void; // Hot features + analysisGain + optional auto + optional raw (lighting) + optional AI features (World Data)
  onPlayState?: (playing: boolean) => void;
  /** What drives the avatar. The sound input keeps running in "world" too, so lights can follow it. */
  source: InputSource;
  onSourceChange: (source: InputSource) => void;
  /** World Data: reads the values sent to parameters (source id → 0..1) */
  getWorldParameterValues: () => Record<string, number>;
};

type SpectrumTheme = {
  key: string;
  bg: string;
  border: string;
  line: string;
  grid: string;
  gridVisible: boolean;
  label: string;
  barThickness: number;
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Smoothstep 0..1 */
function smoothstep01(x: number) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/**
 * Soft gate around threshold with knee (0..1):
 * - threshold: where signal starts opening
 * - knee: width of soft region around threshold
 */
function softGate(v01: number, threshold: number, knee: number) {
  const v = clamp01(v01);
  const t = clamp01(threshold);
  const k = clamp01(knee);

  if (k <= 1e-6) {
    if (v <= t) return 0;
    return clamp01((v - t) / Math.max(1e-6, 1 - t));
  }

  const lo = Math.max(0, t - k);
  const hi = Math.min(1, t + k);

  const open = smoothstep01((v - lo) / Math.max(1e-6, hi - lo));
  const above = v <= t ? 0 : clamp01((v - t) / Math.max(1e-6, 1 - t));

  return clamp01(above * open);
}

/**
 * Attack/Release smoothing using hz as "corner speed".
 * Higher hz => faster response.
 */
function arSmooth(prev: number, next: number, dt: number, attackHz: number, releaseHz: number) {
  const rising = next > prev;
  const hz = Math.max(0.001, rising ? attackHz : releaseHz);
  const a = 1 - Math.exp(-2 * Math.PI * hz * Math.max(0.0005, dt));
  return prev + (next - prev) * a;
}

function shapeFeature(v01: number, t: FeatureTuning, featureName?: string) {
  const g = clamp01(v01 * (t.gain ?? 1));
  const gated = softGate(g, t.threshold ?? 0, t.knee ?? 0);
  const c = t.curve ?? 1;
  let shaped = c <= 0 ? gated : clamp01(Math.pow(clamp01(gated), c));
  
  // Apply contrast curves for Motion (flux) and Brightness (centroid) in raw mode
  if (featureName === "flux") {
    // Contrast curve for Motion: pushes lows down, highs up
    const contrast = 2.2; // Strong contrast for more dynamics
    shaped = Math.pow(clamp01(shaped), contrast);
  } else if (featureName === "centroid") {
    // Contrast curve for Brightness: pushes lows down, highs up
    const contrast = 2.5; // Strong contrast for more dynamics
    shaped = Math.pow(clamp01(shaped), contrast);
  }
  
  return clamp01(shaped);
}

function hzToBin(hz: number, sampleRate: number, fftSize: number) {
  const nyq = sampleRate / 2;
  const clamped = Math.max(0, Math.min(nyq, hz));
  const frac = nyq > 0 ? clamped / nyq : 0;
  const binMax = Math.floor(fftSize / 2);
  return Math.max(0, Math.min(binMax - 1, Math.floor(frac * binMax)));
}

/** ✅ Typed-safe: accept ArrayLike<number> */
function computeRMS(time: ArrayLike<number>) {
  let s = 0;
  const n = time.length;
  for (let i = 0; i < n; i++) {
    const x = time[i];
    s += x * x;
  }
  return Math.sqrt(s / Math.max(1, n));
}

function computeEnvelope(time: ArrayLike<number>) {
  let s = 0;
  const n = time.length;
  for (let i = 0; i < n; i++) s += Math.abs(time[i]);
  return s / Math.max(1, n);
}

function computeZCR(time: ArrayLike<number>) {
  let zc = 0;
  let prev = time[0] >= 0 ? 1 : -1;
  for (let i = 1; i < time.length; i++) {
    const s = time[i] >= 0 ? 1 : -1;
    if (s !== prev) zc++;
    prev = s;
  }
  return clamp01(zc / Math.max(1, time.length - 1));
}

/**
 * ✅ Harder ON/OFF shaping for onset-like signals
 * - thresh: gate point
 * - curve: higher => more switch-like
 * - floor: tiny minimum if you want (usually 0)
 */
function binaryPulse(v: number, thresh: number, curve: number, floor = 0) {
  const vv = clamp01(v);
  const g = vv >= thresh ? (vv - thresh) / Math.max(1e-6, 1 - thresh) : 0;
  const shaped = Math.pow(clamp01(g), Math.max(0.01, curve));
  return clamp01(floor + (1 - floor) * shaped);
}

/**
 * Legacy onset engine (your current project uses this)
 */
function runLegacyOnsetEngine(
  rawFlux: number,
  rms: number,
  dt: number,
  state: { fluxEma: number; threshEma: number; peak: number },
  cfg: LegacyOnsetTuning
) {
  if (rms < cfg.rmsGate) {
    state.fluxEma = arSmooth(state.fluxEma, 0, dt, cfg.fluxAttackHz, cfg.fluxAttackHz);
    state.threshEma = arSmooth(state.threshEma, 0, dt, cfg.threshFollowHz, cfg.threshFollowHz);
    state.peak = state.peak * Math.exp(-dt / Math.max(0.001, cfg.peakDecayPerSec));
    return 0;
  }

  const fluxIn = clamp01(rawFlux * cfg.fluxGain);

  state.fluxEma = arSmooth(state.fluxEma, fluxIn, dt, cfg.fluxAttackHz, cfg.fluxAttackHz);
  state.threshEma = arSmooth(state.threshEma, state.fluxEma, dt, cfg.threshFollowHz, cfg.threshFollowHz);

  const onsetRaw = Math.max(0, state.fluxEma - (state.threshEma + cfg.margin));

  state.peak = Math.max(onsetRaw, state.peak * Math.exp(-dt / Math.max(0.001, cfg.peakDecayPerSec)));

  const norm = state.peak > 1e-6 ? clamp01(onsetRaw / state.peak) : 0;

  const shaped = clamp01(Math.pow(clamp01(norm * cfg.onsetGain), cfg.onsetCurve));
  return shaped;
}

function AudioController({ onFeatures, onPlayState, source, onSourceChange, getWorldParameterValues }: Props) {
  // WebAudio
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserHotRef = useRef<AnalyserNode | null>(null); // Hot analyser (after analysisGain, for parameters/avatar)
  const analyserLightRef = useRef<AnalyserNode | null>(null); // Light analyser (after lightInputTrimGain + lightAgcGain, for lighting only)

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);

  // Separate gains
  const analysisGainRef = useRef<GainNode | null>(null); // For avatar/parameters (Pipeline A)
  const lightInputTrimGainRef = useRef<GainNode | null>(null); // Manual trim for lighting input (Pipeline B)
  const lightAgcGainRef = useRef<GainNode | null>(null); // AGC gain for lighting (Pipeline B)
  
  // AGC state for lighting
  const lightAgcGainCurrentRef = useRef<number>(1.0); // Current AGC gain value (for smoothing)
  
  // Slow AI brain state
  const aiFeaturesRef = useRef<AiFeatures | null>(null); // Current AI features
  const lastAiUpdateRef = useRef<number>(0);
  const aiInitializedRef = useRef<boolean>(false); // Whether AI brain is initialized

  // ✅ Non-generic typed arrays (fixes ArrayBufferLike TS issue)
  // Hot analyser buffers (for parameters)
  const timeDataHotRef = useRef<Float32Array | null>(null);
  const freqDataHotRef = useRef<Uint8Array | null>(null);
  const prevMagHotRef = useRef<Float32Array | null>(null);
  const prevMagLowHotRef = useRef<Float32Array | null>(null);
  const prevMagHighHotRef = useRef<Float32Array | null>(null);
  
  // Light analyser buffers (for lighting only, after AGC)
  const timeDataLightRef = useRef<Float32Array | null>(null);
  const freqDataLightRef = useRef<Uint8Array | null>(null);
  const prevMagLightRef = useRef<Float32Array | null>(null);

  // runtime state
  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number>(0);
  const isRunningRef = useRef<boolean>(false);

  // UI
  const [status, setStatus] = useState<Status>("starting");
  const sourceRef = useRef(source);
  useEffect(() => {
    sourceRef.current = source;
  }, [source]);
  const onFeaturesRef = useRef(onFeatures);
  useEffect(() => {
    onFeaturesRef.current = onFeatures;
  }, [onFeatures]);

  // Automatic gain for avatar/parameters
  const inputGainRef = useRef(createInputGain(AUDIO_TUNING.ui.defaultAnalysisGain));

  // ✅ Spectrum canvas
  const spectrumWrapRef = useRef<HTMLDivElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastSpectrumDrawRef = useRef<number>(0);

  // internal smoothed features
  const featStateRef = useRef<AudioFeatures>({
    rms: 0,
    low: 0,
    mid: 0,
    high: 0,
    centroid: 0,
    spread: 0,
    flux: 0,
    onset: 0,
    onsetLow: 0,
    onsetHigh: 0,
    zcr: 0,
    envelope: 0,
  });

  // legacy onset engines (3 separate)
  const onsetStateRef = useRef({
    fluxEma: 0,
    threshEma: 0,
    peak: 0,

    fluxEmaLow: 0,
    threshEmaLow: 0,
    peakLow: 0,

    fluxEmaHigh: 0,
    threshEmaHigh: 0,
    peakHigh: 0,
  });

  // flux baseline (so it doesn't stay "always on") - for HOT features
  const fluxBaselineRef = useRef(0);
  const fluxPeakRef = useRef(0);

  // ✅ RMS auto-normalize (Fix A) - for HOT features
  const rmsPeakRef = useRef(0.01); // Start lower to allow dynamic range
  
  // AUTO feature tracking (separate from HOT, for gain-independent lighting)
  const rmsPeakAutoRef = useRef(0.02);
  const fluxBaselineAutoRef = useRef(0);
  const fluxPeakAutoRef = useRef(0);
  
  // Debug logging (dev only; avoid hot-path overhead in production)
  const DEBUG_AUDIO = process.env.NODE_ENV !== "production";
  const lastDebugLogRef = useRef(0);

  const uiSpectrumFadeRef = useRef(0);
  const uiSpectrumFadeTargetRef = useRef(0);

  const uiFadeRef = useRef(1);
  const uiFadeRafRef = useRef<number | null>(null);
  const lastSpectrumSampleRateRef = useRef(44100);
  const lastSpectrumFftSizeRef = useRef(2048);

  // ✅ ONSET flash-hold (for very visible pulses)
  const onsetHoldRef = useRef<{ t: number; low: number; high: number }>({ t: 0, low: 0, high: 0 });

  const bands = AUDIO_TUNING.bands;
  const analyserCfg = AUDIO_TUNING.analyser;

  // ✅ Rising-edge pulse state (stable ON/OFF triggers)
const onsetPulseRef = useRef({
  prev: 0,
  prevLow: 0,
  prevHigh: 0,
  until: 0,
  untilLow: 0,
  untilHigh: 0,
  lastTrig: 0,
  lastTrigLow: 0,
  lastTrigHigh: 0,
});


  // ---------- Spectrum helpers ----------
  const ensureSpectrumCanvasSize = useCallback(() => {
    const wrap = spectrumWrapRef.current;
    const canvas = spectrumCanvasRef.current;
    if (!wrap || !canvas) return;

    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (!w || !h) return; // hidden tab
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const needW = Math.floor(w * dpr);
    const needH = Math.floor(h * dpr);

    if (canvas.width !== needW || canvas.height !== needH) {
      canvas.width = needW;
      canvas.height = needH;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
  }, []);

  // Spectrum colors come from CSS variables. Reading computed style is expensive, so it is done
  // only when the theme (body class) or window size changes, not on every draw.
  const spectrumThemeRef = useRef<SpectrumTheme | null>(null);
  const getSpectrumTheme = useCallback((wrapper: HTMLElement | null): SpectrumTheme => {
    const key = `${document.body.className}|${window.innerWidth}x${window.innerHeight}`;
    const cached = spectrumThemeRef.current;
    if (cached && cached.key === key) return cached;
    const style = wrapper ? getComputedStyle(wrapper) : null;
    const read = (varName: string, fallback: string) => style?.getPropertyValue(varName).trim() || fallback;
    const theme: SpectrumTheme = {
      key,
      bg: read("--wf-bg", "rgba(0,0,0,0.28)"),
      border: read("--wf-border", "rgba(255,255,255,0.08)"),
      line: read("--wf-line-color", "rgba(255,78,66,0.92)"),
      grid: read("--wf-grid-color", "rgba(255,255,255,0.06)"),
      gridVisible: parseFloat(read("--wf-grid-visible", "1")) > 0.5,
      label: read("--ui-muted", "rgba(255,255,255,0.35)"),
      barThickness: parseFloat(read("--wf-bar-thickness", "1")),
    };
    spectrumThemeRef.current = theme;
    return theme;
  }, []);

  const drawSpectrum = useCallback((mag: Uint8Array, sampleRate: number, fftSize: number, fadeAlpha: number = 1) => {
    const canvas = spectrumCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const wrapper = canvas.closest(".inputView") as HTMLElement | null;
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    // Read theme variables
    const theme = getSpectrumTheme(wrapper);
    const { bg: bgColor, border: borderColor, line: lineColor, grid: gridColor, gridVisible, barThickness } = theme;

    // background
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, w, h);

    // frame
    ctx.strokeStyle = borderColor;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    // log frequency axis
    const fMin = 20;
    const nyq = sampleRate / 2;
    const fMax = Math.min(20000, nyq);

    const logMin = Math.log10(fMin);
    const logMax = Math.log10(Math.max(fMin + 1, fMax));

    const xFromHz = (hz: number) => {
      const clamped = Math.max(fMin, Math.min(hz, fMax));
      const t = (Math.log10(clamped) - logMin) / Math.max(1e-6, logMax - logMin);
      return t * w;
    };

    // grid labels
    const marks = [50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((f) => f <= fMax);
    const px = w / Math.max(1, canvas.clientWidth); // canvas pixels per screen pixel
    ctx.font = `${10 * px}px ui-monospace, Menlo, monospace`;
    ctx.textBaseline = "top";

    for (const f of marks) {
      const x = xFromHz(f);
      if (gridVisible) {
        ctx.strokeStyle = gridColor;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
      ctx.fillStyle = theme.label;
      ctx.fillText(label, x + 4 * px, 5 * px);
    }

    const binCount = mag.length;
    const barCount = Math.min(240, Math.floor(w / (4 * px)));
    const barW = w / barCount;

    const a = Math.max(0, Math.min(1, fadeAlpha));

    ctx.fillStyle = lineColor;

    for (let i = 0; i < barCount; i++) {
      const x0 = i * barW;
      const tMid = (x0 + barW * 0.5) / w;
      const hz = Math.pow(10, logMin + tMid * (logMax - logMin));
      const bin = hzToBin(hz, sampleRate, fftSize);

      const v = (mag[Math.max(0, Math.min(binCount - 1, bin))] ?? 0) / 255;
      const vv = Math.pow(v, 1.6);

      const bh = vv * (h * 0.88) * a;
      const y = h - bh;

      const barWidth = Math.max(barThickness, barW - 2);
      ctx.fillRect(x0 + 1, y, barWidth, bh);
    }

    if (gridVisible) {
      ctx.strokeStyle = gridColor;
      ctx.beginPath();
      ctx.moveTo(0, h - 0.5);
      ctx.lineTo(w, h - 0.5);
      ctx.stroke();
    }
  }, [getSpectrumTheme]);

  // Resize spectrum when its box changes size or becomes visible
  useEffect(() => {
    ensureSpectrumCanvasSize();
    const wrap = spectrumWrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(ensureSpectrumCanvasSize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [ensureSpectrumCanvasSize]);

  const ensureContext = useCallback(async () => {
    if (ctxRef.current) return ctxRef.current;
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    ctxRef.current = ctx;
    return ctx;
  }, []);

  const teardownSource = useCallback(async () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    isRunningRef.current = false;

    try {
      sourceNodeRef.current?.disconnect();
      analyserHotRef.current?.disconnect();
      analyserLightRef.current?.disconnect();
      analysisGainRef.current?.disconnect();
      lightInputTrimGainRef.current?.disconnect();
      lightAgcGainRef.current?.disconnect();
    } catch (e) {
      if (process.env.NODE_ENV !== "production") console.warn("[AudioController] teardownSource disconnect", e);
    }
    sourceNodeRef.current = null;
    analyserHotRef.current = null;
    analyserLightRef.current = null;
    analysisGainRef.current = null;
    lightInputTrimGainRef.current = null;
    lightAgcGainRef.current = null;

    // Null analyser buffer refs so they are reallocated on next start (avoids stale refs / leaks)
    timeDataHotRef.current = null;
    freqDataHotRef.current = null;
    prevMagHotRef.current = null;
    prevMagLowHotRef.current = null;
    prevMagHighHotRef.current = null;
    timeDataLightRef.current = null;
    freqDataLightRef.current = null;
    prevMagLightRef.current = null;
    lastTsRef.current = 0;
    lastSpectrumDrawRef.current = 0;

    const ms = mediaStreamRef.current;
    if (ms) ms.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;

    // reset adaptive trackers
    rmsPeakRef.current = 0.01; // Start lower to allow more headroom
    rmsPeakAutoRef.current = 0.02;
    fluxBaselineAutoRef.current = 0;
    fluxPeakAutoRef.current = 0;
    onsetHoldRef.current = { t: 0, low: 0, high: 0 };

    uiSpectrumFadeTargetRef.current = 0;
    onPlayState?.(false);

    if (uiFadeRafRef.current == null) {
      const FADE_TAU = 0.25;
      let lastTime = performance.now();
      const step = () => {
        const now = performance.now();
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;
        uiFadeRef.current = uiFadeRef.current * Math.exp(-dt / FADE_TAU);
        if (sourceRef.current !== "world") {
          const mag = freqDataHotRef.current;
          const sr = lastSpectrumSampleRateRef.current;
          const fft = lastSpectrumFftSizeRef.current;
          if (mag != null && sr != null && fft != null) drawSpectrum(mag, sr, fft, uiFadeRef.current);
        }
        if (uiFadeRef.current > 0.001) {
          uiFadeRafRef.current = requestAnimationFrame(step);
        } else {
          uiFadeRef.current = 0;
          uiFadeRafRef.current = null;
        }
      };
      uiFadeRafRef.current = requestAnimationFrame(step);
    }
  }, [onPlayState, drawSpectrum]);

  const buildGraphWithNode = useCallback(
    async (sourceNode: MediaStreamAudioSourceNode) => {
      // Use the sourceNode's context to ensure all nodes are from the same context
      const ctx = sourceNode.context;

      // Pipeline A (avatar/parameters): source -> analysisGain -> analyserHot
      const analyserHot = ctx.createAnalyser();
      analyserHot.fftSize = analyserCfg.fftSize;
      analyserHot.smoothingTimeConstant = analyserCfg.smoothingTimeConstant;
      analyserHotRef.current = analyserHot;

      const analysisGain = ctx.createGain();
      analysisGain.gain.value = inputGainRef.current.gain;
      analysisGainRef.current = analysisGain;

      // Pipeline B (lighting only): source -> lightInputTrimGain -> lightAgcGain -> analyserLight
      const lightInputTrimGain = ctx.createGain();
      lightInputTrimGain.gain.value = AUDIO_TUNING.lighting.inputTrim;
      lightInputTrimGainRef.current = lightInputTrimGain;

      const lightAgcGain = ctx.createGain();
      lightAgcGain.gain.value = 1.0;
      lightAgcGainRef.current = lightAgcGain;
      lightAgcGainCurrentRef.current = 1.0;

      const analyserLight = ctx.createAnalyser();
      analyserLight.fftSize = analyserCfg.fftSize;
      analyserLight.smoothingTimeConstant = analyserCfg.smoothingTimeConstant;
      analyserLightRef.current = analyserLight;

      // Graph:
      // Pipeline A (avatar/parameters): src -> analysisGain -> analyserHot
      // Pipeline B (lighting): src -> lightInputTrimGain -> lightAgcGain -> analyserLight
      // All nodes are created from sourceNode.context, so they're guaranteed to match
      sourceNode.connect(analysisGain);
      analysisGain.connect(analyserHot);
      
      sourceNode.connect(lightInputTrimGain);
      lightInputTrimGain.connect(lightAgcGain);
      lightAgcGain.connect(analyserLight);

      // Hot analyser buffers (for parameters/avatar)
      timeDataHotRef.current = new Float32Array(analyserHot.fftSize);
      freqDataHotRef.current = new Uint8Array(analyserHot.frequencyBinCount);
      prevMagHotRef.current = new Float32Array(analyserHot.frequencyBinCount);
      prevMagLowHotRef.current = new Float32Array(analyserHot.frequencyBinCount);
      prevMagHighHotRef.current = new Float32Array(analyserHot.frequencyBinCount);

      // Light analyser buffers (for lighting only, after AGC)
      timeDataLightRef.current = new Float32Array(analyserLight.fftSize);
      freqDataLightRef.current = new Uint8Array(analyserLight.frequencyBinCount);
      prevMagLightRef.current = new Float32Array(analyserLight.frequencyBinCount);
      
      // Initialize AUTO feature tracking (legacy, may be removed later)
      rmsPeakAutoRef.current = 0.02;
      fluxBaselineAutoRef.current = 0;
      fluxPeakAutoRef.current = 0;
      
      // Initialize slow AI brain
      if (!aiInitializedRef.current) {
        initSlowBrain().then(() => {
          aiInitializedRef.current = true;
        });
        resetSlowBrain();
        aiFeaturesRef.current = null;
        lastAiUpdateRef.current = 0;
      }

      sourceNodeRef.current = sourceNode;

      ensureSpectrumCanvasSize();
    },
    [ensureContext, analyserCfg.fftSize, analyserCfg.smoothingTimeConstant, ensureSpectrumCanvasSize, AUDIO_TUNING.lighting.inputTrim]
  );

  // Every start or teardown gets a new number, so a microphone that is granted late is released
  const sessionRef = useRef(0);

  const start = useCallback(async () => {
    const session = ++sessionRef.current;
    const isStale = () => session !== sessionRef.current;
    setStatus("starting");
    try {
      await teardownSource();
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("No sound input", "NotFoundError");

      // The system's default input. Browser voice processing would flatten the music.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      if (isStale()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      // Input unplugged or revoked while running: stop cleanly instead of freezing on the last values
      stream.getAudioTracks()[0]?.addEventListener("ended", () => {
        if (mediaStreamRef.current !== stream) return;
        void teardownSource();
        setStatus("stopped");
      });

      const ctx = await ensureContext();
      await buildGraphWithNode(ctx.createMediaStreamSource(stream));

      // Reset timestamp to prevent a huge dt jump, AGC spikes and state jumps
      lastTsRef.current = performance.now();
      isRunningRef.current = true;
      uiSpectrumFadeTargetRef.current = 1;
      uiFadeRef.current = 1;
      if (uiFadeRafRef.current != null) {
        cancelAnimationFrame(uiFadeRafRef.current);
        uiFadeRafRef.current = null;
      }
      onPlayState?.(true);
      rafRef.current = requestAnimationFrame(tickRef.current);

      // Some browsers hold sound back until the first press. Not awaited: it may never settle.
      const syncStatus = () => {
        if (!isStale() && isRunningRef.current) setStatus(ctx.state === "running" ? "running" : "waiting");
      };
      ctx.onstatechange = syncStatus;
      void ctx.resume().catch(() => {});
      syncStatus();
    } catch (e) {
      if (isStale()) return;
      const name = e instanceof DOMException ? e.name : "";
      if (process.env.NODE_ENV !== "production") console.warn("[AudioController] start", e);
      setStatus(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : name === "NotFoundError" ? "missing" : "stopped");
    }
  }, [buildGraphWithNode, ensureContext, onPlayState, teardownSource]);

  // Update lightInputTrimGain when tuning changes
  useEffect(() => {
    const g = lightInputTrimGainRef.current;
    if (g) g.gain.value = AUDIO_TUNING.lighting.inputTrim;
  }, [AUDIO_TUNING.lighting.inputTrim]);

  const computeBandEnergy = useCallback(
    (mag: Uint8Array, sampleRate: number, fftSize: number, minHz: number, maxHz: number) => {
      const i0 = hzToBin(minHz, sampleRate, fftSize);
      const i1 = hzToBin(maxHz, sampleRate, fftSize);
      const a = Math.min(i0, i1);
      const b = Math.max(i0, i1);
      const n = Math.max(1, b - a + 1);

      // RMS-like band energy (less “bleed”)
      let s = 0;
      for (let i = a; i <= b; i++) {
        const x = mag[i] / 255;
        s += x * x;
      }
      const mean = s / n;
      return clamp01(Math.sqrt(mean));
    },
    []
  );

  const computeCentroidSpread = useCallback((mag: Uint8Array, sampleRate: number) => {
    const n = mag.length;
    if (n <= 1) return { centroid: 0, spread: 0 };

    let wsum = 0;
    let csum = 0;
    const nyq = sampleRate / 2;

    for (let i = 0; i < n; i++) {
      const w = mag[i] / 255;
      const ww = w * w;
      wsum += ww;
      const f = (i / (n - 1)) * nyq;
      csum += ww * f;
    }
    if (wsum <= 1e-6) return { centroid: 0, spread: 0 };

    const centroidHz = csum / wsum;

    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const w = mag[i] / 255;
      const ww = w * w;
      const f = (i / (n - 1)) * nyq;
      const d = f - centroidHz;
      varSum += ww * d * d;
    }
    const spreadHz = Math.sqrt(varSum / wsum);

    return { centroid: clamp01(centroidHz / nyq), spread: clamp01(spreadHz / nyq) };
  }, []);

  const computeSpectralFlux = useCallback((mag: Uint8Array, prev: Float32Array, i0: number, i1: number) => {
    const a = Math.min(i0, i1);
    const b = Math.max(i0, i1);

    let sPos = 0;
    let sTot = 0;

    for (let i = a; i <= b; i++) {
      const m = mag[i] / 255;
      const p = prev[i] || 0;
      const d = m - p;
      if (d > 0) sPos += d;
      sTot += m;
    }

    for (let i = a; i <= b; i++) prev[i] = mag[i] / 255;

    const norm = sPos / Math.max(1e-6, sTot);
    return clamp01(norm * 2.0);
  }, []);

  const computeSpectralFlatness = useCallback((mag: Uint8Array, sampleRate: number, fftSize: number, minHz: number, maxHz: number) => {
    const i0 = hzToBin(minHz, sampleRate, fftSize);
    const i1 = hzToBin(maxHz, sampleRate, fftSize);
    const a = Math.min(i0, i1);
    const b = Math.max(i0, i1);
    const n = Math.max(1, b - a + 1);

    if (n <= 1) return 0.0;

    const EPS = 1e-8;
    let logSum = 0.0;
    let sum = 0.0;

    for (let i = a; i <= b; i++) {
      const m = Math.max(EPS, mag[i] / 255);
      logSum += Math.log(m);
      sum += m;
    }

    const geometricMean = Math.exp(logSum / n);
    const arithmeticMean = sum / n;

    if (arithmeticMean <= EPS) return 0.0;

    // Spectral flatness = geometric_mean / arithmetic_mean
    return Math.max(0.0, Math.min(1.0, geometricMean / arithmeticMean));
  }, []);

  const tick = useCallback(() => {
    const analyserHot = analyserHotRef.current;
    const analyserLight = analyserLightRef.current;
    const lightAgcGain = lightAgcGainRef.current;
    const ctx = ctxRef.current;
    const timeHot = timeDataHotRef.current;
    const freqHot = freqDataHotRef.current;
    const prevMagHot = prevMagHotRef.current;
    const timeLight = timeDataLightRef.current;
    const freqLight = freqDataLightRef.current;
    const prevMagLight = prevMagLightRef.current;

    if (!analyserHot || !analyserLight || !ctx || !timeHot || !freqHot || !prevMagHot || !prevMagLowHotRef.current || !prevMagHighHotRef.current || !timeLight || !freqLight || !prevMagLight) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }

    const now = performance.now();
    const prevTs = lastTsRef.current || now;
    lastTsRef.current = now;
    // Clamp dt to prevent huge jumps when tab resumes (max 0.1 seconds)
    // This prevents AGC gain spikes and state jumps when tab is hidden for a while
    const dt = Math.max(0.001, Math.min(0.1, (now - prevTs) / 1000));

    const tau = 0.25;
    const alpha = 1 - Math.exp(-dt / tau);
    const target = isRunningRef.current ? 1 : uiSpectrumFadeTargetRef.current;
    uiSpectrumFadeRef.current = uiSpectrumFadeRef.current + (target - uiSpectrumFadeRef.current) * alpha;

    // Read from hot analyser (for parameters/avatar)
    // Type assertion needed for TypeScript strictness (ArrayBufferLike vs ArrayBuffer)
    if (isRunningRef.current) {
      analyserHot.getFloatTimeDomainData(timeHot as any);
      analyserHot.getByteFrequencyData(freqHot as any);
    }

    // Read from light analyser (for lighting only, after AGC)
    analyserLight.getFloatTimeDomainData(timeLight as any);
    analyserLight.getByteFrequencyData(freqLight as any);
    
    // ============================================================================
    // LIGHTING AGC: Compute and apply auto-gain control for lighting pipeline
    // ============================================================================
    if (lightAgcGain && isRunningRef.current) {
      const lightingTuning = AUDIO_TUNING.lighting;
      const agcConfig = lightingTuning.agc;
      
      // Compute RMS from light analyser (after inputTrim, before AGC)
      const rmsLightRaw = computeRMS(timeLight);
      
      // Compute desired gain: targetRms / rmsLightRaw
      const desiredGain = agcConfig.targetRms / Math.max(1e-4, rmsLightRaw);
      const clampedDesiredGain = Math.max(agcConfig.minGain, Math.min(agcConfig.maxGain, desiredGain));
      
      // Smooth gain changes using attack/release (prevents pumping)
      const isRising = clampedDesiredGain > lightAgcGainCurrentRef.current;
      const smoothHz = isRising ? agcConfig.attackHz : agcConfig.releaseHz;
      const smoothAlpha = 1.0 - Math.exp(-dt * smoothHz);
      lightAgcGainCurrentRef.current = lightAgcGainCurrentRef.current + (clampedDesiredGain - lightAgcGainCurrentRef.current) * smoothAlpha;
      
      // Apply to gain node
      lightAgcGain.gain.value = lightAgcGainCurrentRef.current;
    }

    // Spectrum: only draw audio when NOT World Data. In World Data mode only DebugPanel is shown.
    const SPECTRUM_FPS = 30;
    if (now - lastSpectrumDrawRef.current >= 1000 / SPECTRUM_FPS) {
      lastSpectrumDrawRef.current = now;
      if (sourceRef.current !== "world") {
        lastSpectrumSampleRateRef.current = ctx.sampleRate;
        lastSpectrumFftSizeRef.current = analyserHot.fftSize;
        drawSpectrum(freqHot, ctx.sampleRate, analyserHot.fftSize, uiSpectrumFadeRef.current);
      } else {
        const canvas = spectrumCanvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext("2d");
          if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
    }

    const sr = ctx.sampleRate;
    const fftSize = analyserHot.fftSize;

    // Compute hot features (from analyserHot, after analysisGain, for parameters)
    // IMPORTANT: HOT features must NOT be auto-normalized in a way that cancels gain
    // They should visibly change when analysisGain changes
    const rmsRawHot = computeRMS(timeHot);
    const envRawHot = computeEnvelope(timeHot);

    // Automatic input gain: measured after the gain node, so divide it out first
    const gainNode = analysisGainRef.current;
    if (gainNode && isRunningRef.current) {
      gainNode.gain.value = updateInputGain(inputGainRef.current, rmsRawHot / Math.max(1e-3, gainNode.gain.value), dt);
    }
    const zcrRawHot = computeZCR(timeHot);

    // HOT RMS: Use normalization with headroom to preserve dynamic range
    // Track peak dynamically and add headroom so signal doesn't max out at 1.0
    const RMS_PEAK_DECAY = 0.999; // Peak decay per frame (slowly forget old peaks)
    const RMS_HEADROOM = 3.0; // Multiplier to create headroom (higher = more dynamic range)
    
    // Update peak tracking (slowly decay, quickly rise)
    if (rmsRawHot > rmsPeakRef.current) {
      rmsPeakRef.current = rmsRawHot; // Quick rise to new peak
    } else {
      rmsPeakRef.current *= RMS_PEAK_DECAY; // Slow decay
      rmsPeakRef.current = Math.max(0.001, rmsPeakRef.current); // Floor
    }
    
    // Normalize with headroom to preserve dynamic range
    const rmsHot = clamp01((rmsRawHot / Math.max(0.001, rmsPeakRef.current)) / RMS_HEADROOM);

    const lowRawHot = computeBandEnergy(freqHot, sr, fftSize, bands.low.minHz, bands.low.maxHz);
    const midRawHot = computeBandEnergy(freqHot, sr, fftSize, bands.mid.minHz, bands.mid.maxHz);
    const highRawHot = computeBandEnergy(freqHot, sr, fftSize, bands.high.minHz, bands.high.maxHz);

    const { centroid: centroidRawHot, spread: spreadRawHot } = computeCentroidSpread(freqHot, sr);

    // HOT flux: Minimal normalization (let gain affect values)
    const full0 = 0;
    const full1 = freqHot.length - 1;
    const rawFluxFullHot = computeSpectralFlux(freqHot, prevMagHot, full0, full1);

    const baseHz = 1.2;
    // Use baseline tracking but don't let it cancel gain effect
    fluxBaselineRef.current = arSmooth(fluxBaselineRef.current, rawFluxFullHot, dt, baseHz, baseHz);
    const fluxTransientHot = Math.max(0, rawFluxFullHot - fluxBaselineRef.current);
    // Use peak as safety floor, not strong normalization
    const peakTc = 0.65;
    fluxPeakRef.current = Math.max(fluxTransientHot, fluxPeakRef.current * Math.exp(-dt / Math.max(0.001, peakTc)));
    const fluxNormHot = fluxPeakRef.current > 1e-6 ? clamp01(fluxTransientHot / Math.max(fluxPeakRef.current, 0.01)) : clamp01(fluxTransientHot * 10); // Fallback scaling if peak too small

    // band flux for onsets – use separate prev buffers (refs to avoid per-frame allocation)
    const low0 = hzToBin(bands.low.minHz, sr, fftSize);
    const low1 = hzToBin(bands.low.maxHz, sr, fftSize);
    const hi0 = hzToBin(bands.high.minHz, sr, fftSize);
    const hi1 = hzToBin(bands.high.maxHz, sr, fftSize);

    const prevLow = prevMagLowHotRef.current!;
    const prevHigh = prevMagHighHotRef.current!;

    const rawFluxLowHot = computeSpectralFlux(freqHot, prevLow, low0, low1);
    const rawFluxHighHot = computeSpectralFlux(freqHot, prevHigh, hi0, hi1);

    const fT = AUDIO_TUNING.features;

    // HOT features: compute shaped values and smooth in-place into featStateRef (no per-frame object allocation)
    const cur = featStateRef.current;
    const smoothOne = (key: keyof AudioFeatures, t: FeatureTuning | null, v: number) => {
      if (!t) {
        cur[key] = clamp01(v) as number;
        return;
      }
      (cur as Record<keyof AudioFeatures, number>)[key] = clamp01(arSmooth(cur[key] as number, v, dt, t.attackHz, t.releaseHz));
    };

    smoothOne("rms", fT.rms, shapeFeature(rmsHot, fT.rms));
    smoothOne("low", fT.low, shapeFeature(lowRawHot, fT.low));
    smoothOne("mid", fT.mid, shapeFeature(midRawHot, fT.mid));
    smoothOne("high", fT.high, shapeFeature(highRawHot, fT.high));
    smoothOne("centroid", fT.centroid, shapeFeature(centroidRawHot, fT.centroid, "centroid"));
    smoothOne("spread", fT.spread, shapeFeature(spreadRawHot, fT.spread));
    smoothOne("flux", fT.flux, shapeFeature(fluxNormHot, fT.flux, "flux"));
    const legacy = AUDIO_TUNING.features.legacyOnset ?? {
      onset: {
        fluxGain: 8.0,
        fluxAttackHz: 30,
        threshFollowHz: 1.8,
        margin: 0.07,
        rmsGate: 0.03,
        onsetGain: 2.8,
        onsetCurve: 2.5,
        peakDecayPerSec: 10.9,
      },
      onsetLow: {
        fluxGain: 8.0,
        fluxAttackHz: 30,
        threshFollowHz: 1.8,
        margin: 0.07,
        rmsGate: 0.03,
        onsetGain: 2.8,
        onsetCurve: 2.5,
        peakDecayPerSec: 0.9,
      },
      onsetHigh: {
        fluxGain: 8.0,
        fluxAttackHz: 30,
        threshFollowHz: 1.8,
        margin: 0.07,
        rmsGate: 0.03,
        onsetGain: 2.8,
        onsetCurve: 2.5,
        peakDecayPerSec: 0.9,
      },
    };

    // legacy onset states
    const os = onsetStateRef.current;

    const fullState = { fluxEma: os.fluxEma, threshEma: os.threshEma, peak: os.peak };
    const fullOut = runLegacyOnsetEngine(rawFluxFullHot, rmsRawHot, dt, fullState, legacy.onset);
    os.fluxEma = fullState.fluxEma;
    os.threshEma = fullState.threshEma;
    os.peak = fullState.peak;

    const lowState = { fluxEma: os.fluxEmaLow, threshEma: os.threshEmaLow, peak: os.peakLow };
    const lowOut = runLegacyOnsetEngine(rawFluxLowHot, rmsRawHot, dt, lowState, legacy.onsetLow);
    os.fluxEmaLow = lowState.fluxEma;
    os.threshEmaLow = lowState.threshEma;
    os.peakLow = lowState.peak;

    const highState = { fluxEma: os.fluxEmaHigh, threshEma: os.threshEmaHigh, peak: os.peakHigh };
    const highOut = runLegacyOnsetEngine(rawFluxHighHot, rmsRawHot, dt, highState, legacy.onsetHigh);
    os.fluxEmaHigh = highState.fluxEma;
    os.threshEmaHigh = highState.threshEma;
    os.peakHigh = highState.peak;

    // ✅ More ON/OFF onset shaping
    let onsetBin = binaryPulse(fullOut, 0.55, 7.5);
    let onsetLowBin = binaryPulse(lowOut, 0.95, 8.0); // Extremely high threshold from 0.60 to 0.95 - extremely rare kicks
    let onsetHighBin = binaryPulse(highOut, 0.50, 7.0);

    // ✅ Flash-hold
    const HOLD_MS = 90;
    const hold = onsetHoldRef.current;

    if (onsetBin > 0.5) hold.t = now + HOLD_MS;
    if (onsetLowBin > 0.5) hold.low = now + HOLD_MS;
    if (onsetHighBin > 0.5) hold.high = now + HOLD_MS;

    if (now < hold.t) onsetBin = 1;
    if (now < hold.low) onsetLowBin = 1;
    if (now < hold.high) onsetHighBin = 1;

    // Write pulse-based onsets directly (no smoothing); then smooth zcr/envelope in-place
    cur.onset = onsetBin;
    cur.onsetLow = onsetLowBin;
    cur.onsetHigh = onsetHighBin;
    smoothOne("zcr", fT.zcr, shapeFeature(zcrRawHot, fT.zcr));
    smoothOne("envelope", fT.envelope, shapeFeature(envRawHot, fT.envelope));

    // ============================================================================
    // Compute LIGHTING features (from analyserLight, after AGC, for lighting only)
    // ============================================================================
    let rawLighting: LightingRawFeatures | undefined = undefined;
    if (isRunningRef.current && analyserLight) {
      // Compute raw features from light analyser (after inputTrim + AGC)
      // These are already AGC-leveled, so they should be stable and usable
      const rmsLight = computeRMS(timeLight);
      const envLight = computeEnvelope(timeLight);
      const zcrLight = computeZCR(timeLight);
      
      const lowLight = computeBandEnergy(freqLight, sr, fftSize, bands.low.minHz, bands.low.maxHz);
      const midLight = computeBandEnergy(freqLight, sr, fftSize, bands.mid.minHz, bands.mid.maxHz);
      const highLight = computeBandEnergy(freqLight, sr, fftSize, bands.high.minHz, bands.high.maxHz);
      
      // Compute frequency bands for COLOR mapping
      const sub70Light = computeBandEnergy(freqLight, sr, fftSize, 0, 70);
      const band70_200Light = computeBandEnergy(freqLight, sr, fftSize, 70, 200);
      const hi200PlusLight = computeBandEnergy(freqLight, sr, fftSize, 200, sr / 2);
      const hi500PlusLight = computeBandEnergy(freqLight, sr, fftSize, 500, sr / 2);
      
      // Compute frequency bands for INTENSITY analysis (multi-band flux and kick detection)
      const sub20_120Light = computeBandEnergy(freqLight, sr, fftSize, 20, 120);
      const mid200_2000Light = computeBandEnergy(freqLight, sr, fftSize, 200, 2000);
      const high2000_8000Light = computeBandEnergy(freqLight, sr, fftSize, 2000, 8000);
      
      // Compute spectral flatness for noise detection (200-8000 Hz)
      const flatnessLight = computeSpectralFlatness(freqLight, sr, fftSize, 200, 8000);
      
      const { centroid: centroidLight, spread: spreadLight } = computeCentroidSpread(freqLight, sr);
      
      const fluxLight = computeSpectralFlux(freqLight, prevMagLight, full0, full1);
      
      // Create lighting features (raw values from AGC-leveled analyser)
      rawLighting = {
        rmsRaw: rmsLight,           // RMS from light analyser (after AGC)
        envRaw: envLight,           // Envelope from light analyser (after AGC)
        lowRaw: lowLight,           // Low band energy from light analyser
        midRaw: midLight,           // Mid band energy from light analyser
        highRaw: highLight,         // High band energy from light analyser
        fluxRaw: fluxLight,         // Spectral flux from light analyser
        centroidRaw: centroidLight, // Spectral centroid from light analyser
        sub70Raw: sub70Light,       // Energy 0-70 Hz (for COLOR mapping, positive)
        band70_200Raw: band70_200Light, // Energy 70-200 Hz (for COLOR mapping, neutral)
        hi200PlusRaw: hi200PlusLight, // Energy >200 Hz (for COLOR mapping, negative)
        hi500PlusRaw: hi500PlusLight, // Energy >500 Hz (for COLOR mapping, extra penalty)
        zcrRaw: zcrLight,           // Zero-crossing rate (for intensity noise detection)
        sub20_120Raw: sub20_120Light, // Energy 20-120 Hz (for kick detection)
        mid200_2000Raw: mid200_2000Light, // Energy 200-2000 Hz (for mid flux)
        high2000_8000Raw: high2000_8000Light, // Energy 2000-8000 Hz (for high flux)
        flatnessRaw: flatnessLight, // Spectral flatness 200-8000 Hz (for noise detection)
      };
      
      // ============================================================================
      // SLOW AI BRAIN: update periodically from DSP features
      // ============================================================================
      // Check if it's time to update AI brain
      const updateIntervalMs = AUDIO_TUNING.lighting.aiMix.updateIntervalMs;
      const timeSinceLastUpdate = now - lastAiUpdateRef.current;
      
      if (timeSinceLastUpdate >= updateIntervalMs) {
        // Compute DSP features for fallback heuristic
        const dspFeatures = {
          rms: rmsLight,
          low: lowLight,
          mid: midLight,
          high: highLight,
          flux: fluxLight,
          centroid: centroidLight,
          onsetRate: (featStateRef.current.onsetLow + featStateRef.current.onsetHigh) * 10.0, // Approximate pulses/sec
        };
        
        // Run slow brain inference
        const aiFeatures = runSlowBrain(dspFeatures);
        aiFeaturesRef.current = aiFeatures;
        lastAiUpdateRef.current = now;
      }
    }

    // Debug logging (throttled to ~500ms)
    if (DEBUG_AUDIO && isRunningRef.current && now - lastDebugLogRef.current >= 500) {
      lastDebugLogRef.current = now;
      const hot = featStateRef.current;
      console.log(`[AUDIO] gain=${inputGainRef.current.gain.toFixed(2)} | HOT: rms=${hot.rms.toFixed(3)} flux=${hot.flux.toFixed(3)} | LIGHT: rms=${rawLighting?.rmsRaw.toFixed(3) ?? 'N/A'} flux=${rawLighting?.fluxRaw.toFixed(3) ?? 'N/A'} agcGain=${lightAgcGainCurrentRef.current.toFixed(2)}`);
    }

    // Call onFeatures with hot features (for parameters/avatar), lighting features (for lighting only), and AI features (for slow macro control)
    // When World Data: world tick drives params/avatar/triggers; we still pass rawLighting so "react to audio" lighting keeps working
    // Pipeline A (avatar): featStateRef.current from analyserHot (after analysisGain)
    // Pipeline B (lighting): rawLighting features from analyserLight (after inputTrim + AGC)
    // Slow AI Brain: aiFeaturesRef.current (updated every updateIntervalMs)
    if (isRunningRef.current) {
      if (sourceRef.current !== "world") {
        onFeaturesRef.current?.(featStateRef.current, inputGainRef.current.gain, undefined, rawLighting);
      } else {
        // World Data: send lighting-only (raw + f for LOW/MID/HIGH) – parent will skip params/avatar/triggers
        onFeaturesRef.current?.(featStateRef.current, inputGainRef.current.gain, undefined, rawLighting, aiFeaturesRef.current ?? undefined);
      }
    }


    rafRef.current = requestAnimationFrame(tick);
  }, [DEBUG_AUDIO, bands, computeBandEnergy, computeCentroidSpread, computeSpectralFlatness, computeSpectralFlux, drawSpectrum]);

  const tickRef = useRef(tick);
  useEffect(() => {
    tickRef.current = tick;
  }, [tick]);

  // Sound is on from the start. Unmount releases the microphone and closes the context.
  useEffect(() => {
    void start();
    return () => {
      sessionRef.current++;
      void teardownSource();
      if (uiFadeRafRef.current != null) cancelAnimationFrame(uiFadeRafRef.current);
      uiFadeRafRef.current = null;
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
    };
  }, [start, teardownSource]);

  // First press anywhere wakes sound that the browser held back
  useEffect(() => {
    if (status !== "waiting") return;
    const wake = () => void ctxRef.current?.resume().catch(() => {});
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [status]);

  // Phones stop the microphone when the page is in the background; a new input may also be plugged in
  useEffect(() => {
    if (status !== "stopped" && status !== "missing") return;
    const retry = () => {
      if (document.visibilityState === "visible") void start();
    };
    document.addEventListener("visibilitychange", retry);
    navigator.mediaDevices?.addEventListener?.("devicechange", retry);
    return () => {
      document.removeEventListener("visibilitychange", retry);
      navigator.mediaDevices?.removeEventListener?.("devicechange", retry);
    };
  }, [status, start]);

  const world = source === "world";
  return (
    <section className="panel inputPanel" aria-label="Input">
      <h2>
        <button
          type="button"
          className="sourceSwitch"
          title={world ? "Switch to audio" : "Switch to world data"}
          onClick={() => onSourceChange(world ? "audio" : "world")}
        >
          <span className={world ? "" : "isOn"}>Audio</span>
          <span className={world ? "isOn" : ""}>World data</span>
        </button>
      </h2>
      <div ref={spectrumWrapRef} className="inputView">
        <canvas ref={spectrumCanvasRef} hidden={world} />
        {world && <WorldDataList getValues={getWorldParameterValues} />}
        {!world && status !== "running" && (
          <button type="button" className="inputStatus" onClick={() => void (status === "waiting" ? ctxRef.current?.resume() : start())}>
            {STATUS_TEXT[status]}
          </button>
        )}
      </div>
    </section>
  );
}

// Memoized: its props are stable, and the page around it renders on every random/loop step
export default memo(AudioController);
