"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AUDIO_TUNING, FeatureTuning, LegacyOnsetTuning } from "../lib/audioTuning";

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
};

type Props = {
  demoUrl: string;
  onFeatures: (f: AudioFeatures) => void;
  onPlayState?: (playing: boolean) => void;
};

type SourceMode = "mic" | "tab" | "demo";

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

function shapeFeature(v01: number, t: FeatureTuning) {
  const g = clamp01(v01 * (t.gain ?? 1));
  const gated = softGate(g, t.threshold ?? 0, t.knee ?? 0);
  const c = t.curve ?? 1;
  if (c <= 0) return gated;
  return clamp01(Math.pow(clamp01(gated), c));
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

export default function AudioController({ demoUrl, onFeatures, onPlayState }: Props) {
  // WebAudio
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | MediaElementAudioSourceNode | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);

  // Separate gains
  const analysisGainRef = useRef<GainNode | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);

  // ✅ Non-generic typed arrays (fixes ArrayBufferLike TS issue)
  const timeDataRef = useRef<Float32Array | null>(null);
  const freqDataRef = useRef<Uint8Array | null>(null);
  const prevMagRef = useRef<Float32Array | null>(null);

  // runtime state
  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number>(0);
  const isRunningRef = useRef<boolean>(false);

  // UI
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<SourceMode>("mic");

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("default");

  // defaults from tuning
  const [analysisGainUI, setAnalysisGainUI] = useState(AUDIO_TUNING.ui.defaultAnalysisGain);
  const [outputVolUI, setOutputVolUI] = useState(AUDIO_TUNING.ui.defaultOutputVol);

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

  // flux baseline (so it doesn't stay "always on")
  const fluxBaselineRef = useRef(0);
  const fluxPeakRef = useRef(0);

  // ✅ RMS auto-normalize (Fix A)
  const rmsPeakRef = useRef(0.02);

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

    const w = Math.max(1, wrap.clientWidth);
    const h = Math.max(1, wrap.clientHeight);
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

  const drawSpectrum = useCallback((mag: Uint8Array, sampleRate: number, fftSize: number) => {
    const canvas = spectrumCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    // background
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, 0, w, h);

    // frame
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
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
    const marks = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter((f) => f <= fMax);
    ctx.font = `${Math.max(10, Math.floor(h * 0.12))}px monospace`;
    ctx.textBaseline = "top";

    for (const f of marks) {
      const x = xFromHz(f);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();

      const label = f >= 1000 ? `${(f / 1000).toFixed(f === 1000 ? 0 : 1)}k` : `${f}`;
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fillText(label, x + 4, 4);
    }

    const binCount = mag.length;
    const barCount = Math.min(240, Math.floor(w / 6));
    const barW = w / barCount;

    ctx.fillStyle = "rgba(255,78,66,0.92)";

    for (let i = 0; i < barCount; i++) {
      const x0 = i * barW;
      const tMid = (x0 + barW * 0.5) / w;
      const hz = Math.pow(10, logMin + tMid * (logMax - logMin));
      const bin = hzToBin(hz, sampleRate, fftSize);

      const v = (mag[Math.max(0, Math.min(binCount - 1, bin))] ?? 0) / 255;
      const vv = Math.pow(v, 1.6);

      const bh = vv * (h * 0.88);
      const y = h - bh;

      ctx.fillRect(x0 + 1, y, Math.max(1, barW - 2), bh);
    }

    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.stroke();
  }, []);

  // ---------- Device enumeration ----------
  const refreshDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === "audioinput"));
    } catch {}
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
  }, [refreshDevices]);

  // Resize spectrum when layout changes
  useEffect(() => {
    ensureSpectrumCanvasSize();
    const onResize = () => ensureSpectrumCanvasSize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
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
    } catch {}
    sourceNodeRef.current = null;

    const ms = mediaStreamRef.current;
    if (ms) ms.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;

    try {
      audioElRef.current?.pause();
    } catch {}

    // reset adaptive trackers
    rmsPeakRef.current = 0.02;
    onsetHoldRef.current = { t: 0, low: 0, high: 0 };

    setRunning(false);
    onPlayState?.(false);
  }, [onPlayState]);

  const buildGraphWithNode = useCallback(
    async (sourceNode: MediaStreamAudioSourceNode | MediaElementAudioSourceNode) => {
      const ctx = await ensureContext();

      const analyser = ctx.createAnalyser();
      analyser.fftSize = analyserCfg.fftSize;
      analyser.smoothingTimeConstant = analyserCfg.smoothingTimeConstant;
      analyserRef.current = analyser;

      const analysisGain = ctx.createGain();
      analysisGain.gain.value = analysisGainUI;
      analysisGainRef.current = analysisGain;

      const outputGain = ctx.createGain();
      outputGain.gain.value = outputVolUI;
      outputGainRef.current = outputGain;

      // Graph:
      // src -> analysisGain -> analyser
      // src -> outputGain -> destination
      sourceNode.connect(analysisGain);
      analysisGain.connect(analyser);

      sourceNode.connect(outputGain);
      outputGain.connect(ctx.destination);

      timeDataRef.current = new Float32Array(analyser.fftSize);
      freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
      prevMagRef.current = new Float32Array(analyser.frequencyBinCount);

      sourceNodeRef.current = sourceNode;

      setReady(true);
      ensureSpectrumCanvasSize();
    },
    [ensureContext, analyserCfg.fftSize, analyserCfg.smoothingTimeConstant, analysisGainUI, outputVolUI, ensureSpectrumCanvasSize]
  );

  const startMic = useCallback(async () => {
    await teardownSource();
    const ctx = await ensureContext();
    if (ctx.state !== "running") await ctx.resume();

    const constraints: MediaStreamConstraints = {
      audio: {
        deviceId: selectedDeviceId && selectedDeviceId !== "default" ? { exact: selectedDeviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as any,
      video: false,
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    mediaStreamRef.current = stream;

    const src = ctx.createMediaStreamSource(stream);
    await buildGraphWithNode(src);
  }, [buildGraphWithNode, ensureContext, selectedDeviceId, teardownSource]);

  const startTabAudio = useCallback(async () => {
    await teardownSource();
    const ctx = await ensureContext();
    if (ctx.state !== "running") await ctx.resume();

    const stream = await (navigator.mediaDevices as any).getDisplayMedia({
      audio: true,
      video: true,
    });

    // keep audio, kill video
    stream.getVideoTracks().forEach((t: MediaStreamTrack) => t.stop());
    mediaStreamRef.current = stream;

    const src = ctx.createMediaStreamSource(stream);
    await buildGraphWithNode(src);
  }, [buildGraphWithNode, ensureContext, teardownSource]);

  const startDemo = useCallback(async () => {
    await teardownSource();
    const ctx = await ensureContext();
    if (ctx.state !== "running") await ctx.resume();

    const audio = audioElRef.current;
    if (!audio) return;

    const anyAudio = audio as any;
    if (!anyAudio._mediaNode) anyAudio._mediaNode = ctx.createMediaElementSource(audio);
    const src = anyAudio._mediaNode as MediaElementAudioSourceNode;

    await buildGraphWithNode(src);
    await audio.play();
  }, [buildGraphWithNode, ensureContext, teardownSource]);

  // keep gains in sync
  useEffect(() => {
    const g = analysisGainRef.current;
    if (g) g.gain.value = analysisGainUI;
  }, [analysisGainUI]);

  useEffect(() => {
    const g = outputGainRef.current;
    if (g) g.gain.value = outputVolUI;
  }, [outputVolUI]);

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

  const tick = useCallback(() => {
    const analyser = analyserRef.current;
    const ctx = ctxRef.current;
    const time = timeDataRef.current;
    const freq = freqDataRef.current;
    const prevMag = prevMagRef.current;

    if (!analyser || !ctx || !time || !freq || !prevMag) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }

    const now = performance.now();
    const prevTs = lastTsRef.current || now;
    lastTsRef.current = now;
    const dt = Math.max(0.001, (now - prevTs) / 1000);

    analyser.getFloatTimeDomainData(time);
    analyser.getByteFrequencyData(freq);

    // ✅ spectrum draw throttled
    const SPECTRUM_FPS = 30;
    if (now - lastSpectrumDrawRef.current >= 1000 / SPECTRUM_FPS) {
      lastSpectrumDrawRef.current = now;
      drawSpectrum(freq, ctx.sampleRate, analyser.fftSize);
    }

    const sr = ctx.sampleRate;
    const fftSize = analyser.fftSize;

    const rmsRaw = computeRMS(time);
    const envRaw = computeEnvelope(time);
    const zcrRaw = computeZCR(time);

    // ✅ Fix A: auto-normalize RMS
    const RMS_FALL_TAU = 2.5; // seconds
    const rmsPeakPrev = rmsPeakRef.current;
    const rmsPeakNext = Math.max(rmsRaw, rmsPeakPrev * Math.exp(-dt / Math.max(0.001, RMS_FALL_TAU)));
    rmsPeakRef.current = Math.max(0.0015, rmsPeakNext);
    const rmsNorm = clamp01(rmsRaw / rmsPeakRef.current);

    const lowRaw = computeBandEnergy(freq, sr, fftSize, bands.low.minHz, bands.low.maxHz);
    const midRaw = computeBandEnergy(freq, sr, fftSize, bands.mid.minHz, bands.mid.maxHz);
    const highRaw = computeBandEnergy(freq, sr, fftSize, bands.high.minHz, bands.high.maxHz);

    const { centroid: centroidRaw, spread: spreadRaw } = computeCentroidSpread(freq, sr);

    // flux normalize (non-constant)
    const full0 = 0;
    const full1 = freq.length - 1;
    const rawFluxFull = computeSpectralFlux(freq, prevMag, full0, full1);

    const baseHz = 1.2;
    fluxBaselineRef.current = arSmooth(fluxBaselineRef.current, rawFluxFull, dt, baseHz, baseHz);
    const fluxTransient = Math.max(0, rawFluxFull - fluxBaselineRef.current);

    const peakTc = 0.65;
    fluxPeakRef.current = Math.max(fluxTransient, fluxPeakRef.current * Math.exp(-dt / Math.max(0.001, peakTc)));
    const fluxNorm = fluxPeakRef.current > 1e-6 ? clamp01(fluxTransient / fluxPeakRef.current) : 0;

    // band flux for onsets – use separate prev buffers
    const low0 = hzToBin(bands.low.minHz, sr, fftSize);
    const low1 = hzToBin(bands.low.maxHz, sr, fftSize);
    const hi0 = hzToBin(bands.high.minHz, sr, fftSize);
    const hi1 = hzToBin(bands.high.maxHz, sr, fftSize);

    const anyTick = tick as any;
    if (!anyTick._prevLow) anyTick._prevLow = new Float32Array(freq.length);
    if (!anyTick._prevHigh) anyTick._prevHigh = new Float32Array(freq.length);
    const prevLow = anyTick._prevLow as Float32Array;
    const prevHigh = anyTick._prevHigh as Float32Array;

    const rawFluxLow = computeSpectralFlux(freq, prevLow, low0, low1);
    const rawFluxHigh = computeSpectralFlux(freq, prevHigh, hi0, hi1);

    const fT = AUDIO_TUNING.features;

    const nextUnsmoothed: AudioFeatures = {
      rms: shapeFeature(rmsNorm, fT.rms),
      low: shapeFeature(lowRaw, fT.low),
      mid: shapeFeature(midRaw, fT.mid),
      high: shapeFeature(highRaw, fT.high),
      centroid: shapeFeature(centroidRaw, fT.centroid),
      spread: shapeFeature(spreadRaw, fT.spread),
      flux: shapeFeature(fluxNorm, fT.flux),
      onset: 0,
      onsetLow: 0,
      onsetHigh: 0,
      zcr: shapeFeature(zcrRaw, fT.zcr),
      envelope: shapeFeature(envRaw, fT.envelope),
    };

    // ✅ legacy onset config (safe fallback if undefined)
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
    const fullOut = runLegacyOnsetEngine(rawFluxFull, rmsRaw, dt, fullState, legacy.onset);
    os.fluxEma = fullState.fluxEma;
    os.threshEma = fullState.threshEma;
    os.peak = fullState.peak;

    const lowState = { fluxEma: os.fluxEmaLow, threshEma: os.threshEmaLow, peak: os.peakLow };
    const lowOut = runLegacyOnsetEngine(rawFluxLow, rmsRaw, dt, lowState, legacy.onsetLow);
    os.fluxEmaLow = lowState.fluxEma;
    os.threshEmaLow = lowState.threshEma;
    os.peakLow = lowState.peak;

    const highState = { fluxEma: os.fluxEmaHigh, threshEma: os.threshEmaHigh, peak: os.peakHigh };
    const highOut = runLegacyOnsetEngine(rawFluxHigh, rmsRaw, dt, highState, legacy.onsetHigh);
    os.fluxEmaHigh = highState.fluxEma;
    os.threshEmaHigh = highState.threshEma;
    os.peakHigh = highState.peak;

    // ✅ More ON/OFF onset shaping
    let onsetBin = binaryPulse(fullOut, 0.55, 7.5);
    let onsetLowBin = binaryPulse(lowOut, 0.60, 8.0);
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

    nextUnsmoothed.onset = onsetBin;
    nextUnsmoothed.onsetLow = onsetLowBin;
    nextUnsmoothed.onsetHigh = onsetHighBin;

    // smoothing stage (keep)
    const prevF = featStateRef.current;
    const smoothed: AudioFeatures = { ...prevF };

    const smoothOne = (key: keyof AudioFeatures, t: FeatureTuning | null, v: number) => {
      if (!t) {
        smoothed[key] = clamp01(v);
        return;
      }
      smoothed[key] = clamp01(arSmooth(prevF[key] as number, v, dt, t.attackHz, t.releaseHz));
    };

    smoothOne("rms", fT.rms, nextUnsmoothed.rms);
    smoothOne("low", fT.low, nextUnsmoothed.low);
    smoothOne("mid", fT.mid, nextUnsmoothed.mid);
    smoothOne("high", fT.high, nextUnsmoothed.high);
    smoothOne("centroid", fT.centroid, nextUnsmoothed.centroid);
    smoothOne("spread", fT.spread, nextUnsmoothed.spread);
    smoothOne("flux", fT.flux, nextUnsmoothed.flux);

// ✅ DO NOT smooth pulse-based onsets (keeps hard edges for triggering)
smoothed.onset = nextUnsmoothed.onset;
smoothed.onsetLow = nextUnsmoothed.onsetLow;
smoothed.onsetHigh = nextUnsmoothed.onsetHigh;


    smoothOne("zcr", fT.zcr, nextUnsmoothed.zcr);
    smoothOne("envelope", fT.envelope, nextUnsmoothed.envelope);

    featStateRef.current = smoothed;

    if (isRunningRef.current) onFeatures(smoothed);

    rafRef.current = requestAnimationFrame(tick);
  }, [bands, analyserCfg, computeBandEnergy, computeCentroidSpread, computeSpectralFlux, drawSpectrum, onFeatures]);

  const start = useCallback(async () => {
    try {
      await teardownSource();

      const ctx = await ensureContext();
      if (ctx.state !== "running") await ctx.resume();

      if (mode === "mic") await startMic();
      else if (mode === "tab") await startTabAudio();
      else await startDemo();

      lastTsRef.current = performance.now();
      isRunningRef.current = true;
      setRunning(true);
      onPlayState?.(true);

      rafRef.current = requestAnimationFrame(tick);

      await refreshDevices();
    } catch (e: any) {
      console.error(e);
      alert(e?.message ?? String(e));
    }
  }, [ensureContext, mode, onPlayState, refreshDevices, startDemo, startMic, startTabAudio, teardownSource, tick]);

  const stop = useCallback(async () => {
    await teardownSource();
  }, [teardownSource]);

  useEffect(() => {
    return () => {
      teardownSource();
      try {
        sourceNodeRef.current?.disconnect();
        analyserRef.current?.disconnect();
        analysisGainRef.current?.disconnect();
        outputGainRef.current?.disconnect();
      } catch {}
      try {
        ctxRef.current?.close();
      } catch {}
      ctxRef.current = null;
      sourceNodeRef.current = null;
      analyserRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // UX: mic mode -> avoid feedback
  useEffect(() => {
    if (mode === "mic" && outputVolUI > 0.2) setOutputVolUI(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const deviceOptions = useMemo(() => {
    return devices.map((d) => ({
      id: d.deviceId,
      label: d.label || `Audio Input (${d.deviceId.slice(0, 6)}…)`,
    }));
  }, [devices]);

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <audio ref={audioElRef} src={demoUrl} preload="auto" />

      {/* ✅ Spectrum */}
      <div
        ref={spectrumWrapRef}
        style={{
          height: 130,
          borderRadius: 12,
          border: "1px solid rgba(255,255,255,0.10)",
          background: "rgba(255,255,255,0.03)",
          overflow: "hidden",
        }}
      >
        <canvas ref={spectrumCanvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.7 }}>source</div>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as SourceMode)}
            disabled={running}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.06)",
              color: "white",
              fontFamily: "monospace",
              fontSize: 12,
              outline: "none",
            }}
          >
            <option value="mic">mic / audio input</option>
            <option value="tab">tab/screen audio (share)</option>
            <option value="demo">demo file (legacy)</option>
          </select>
          <div style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.55 }}>
            {mode === "tab"
              ? "Chrome: velg “Chrome Tab” + “Share audio”."
              : mode === "mic"
              ? "BlackHole: velg BlackHole 2ch som input."
              : "Demo bruker audiofil."}
          </div>
        </div>

        <div style={{ display: "grid", gap: 6, opacity: mode === "mic" ? 1 : 0.55 }}>
          <div style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.7 }}>input device</div>
          <select
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            disabled={running || mode !== "mic"}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.06)",
              color: "white",
              fontFamily: "monospace",
              fontSize: 12,
              outline: "none",
            }}
          >
            <option value="default">default</option>
            {deviceOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <button
          onClick={async () => {
            if (running) await stop();
            else await start();
          }}
          style={{
            padding: "8px 12px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.14)",
            background: "rgba(255,255,255,0.06)",
            color: "white",
            cursor: "pointer",
            fontFamily: "monospace",
            fontSize: 12,
            minWidth: 90,
          }}
        >
          {running ? "Stop" : "Start"}
        </button>

        <div style={{ fontFamily: "monospace", fontSize: 11, opacity: 0.75 }}>
          {ready ? "WebAudio ready" : "(Start for å initialisere)"}
        </div>

        <div style={{ flex: 1 }} />

        <div style={{ display: "grid", gap: 4, minWidth: 220 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "monospace", fontSize: 10, opacity: 0.7 }}>
            <span>analysis gain</span>
            <span>{analysisGainUI.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={0.05}
            value={analysisGainUI}
            onChange={(e) => setAnalysisGainUI(Number(e.target.value))}
            style={{ width: "100%", accentColor: "rgb(255,78,66)" }}
          />
        </div>

        <div style={{ display: "grid", gap: 4, minWidth: 220 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "monospace", fontSize: 10, opacity: 0.7 }}>
            <span>output vol</span>
            <span>{outputVolUI.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={outputVolUI}
            onChange={(e) => setOutputVolUI(Number(e.target.value))}
            style={{ width: "100%", accentColor: "rgb(255,78,66)" }}
          />
        </div>
      </div>

      <div style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.55 }}>
        RMS auto-normalize + binary onset pulses (flash hold). Mic/BlackHole: sett output vol = 0 for å unngå feedback.
      </div>
    </div>
  );
}
