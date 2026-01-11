"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import RendererCanvas from "../../components/RendererCanvas";
import AudioController, { AudioFeatures } from "../../components/AudioController";

type FeatureKey = keyof AudioFeatures;

/**
 * ✅ We remove "onset" (normal) from the UI/routing set.
 * Keep onsetLow + onsetHigh as your beat/pulse sources.
 */
const FEATURE_KEYS: FeatureKey[] = [
  "rms",
  "low",
  "mid",
  "high",
  "centroid",
  "spread",
  "flux",
  "onsetLow",
  "onsetHigh",
  "zcr",
  "envelope",
];

const USER_MORPHS = ["tits", "butt", "fitness"] as const;

const RANDOM_KEY = "__RANDOM__";
const LOOP_KEY = "__LOOP__";
const REST_KEY = "__REST__";

const FEATURE_LABELS: Partial<Record<FeatureKey, string>> = {
  rms: "RMS",
  low: "LOW",
  mid: "MID",
  high: "HIGH",
  centroid: "CENTROID",
  spread: "SPREAD",
  flux: "FLUX",
  onsetLow: "ONSET LOW",
  onsetHigh: "ONSET HIGH",
  zcr: "ZCR",
  envelope: "ENVELOPE",
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

const ZERO_FEATURES: AudioFeatures = {
  rms: 0,
  low: 0,
  mid: 0,
  high: 0,
  centroid: 0,
  spread: 0,
  flux: 0,
  onset: 0, // still exists in AudioFeatures type, but not used in routing/UI
  onsetLow: 0,
  onsetHigh: 0,
  zcr: 0,
  envelope: 0,
};

/** ---------- Mini histogram ---------- */
function drawKickHistogram(ctx: CanvasRenderingContext2D, values: number[], w: number, h: number) {
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = "rgba(255,255,255,0.04)";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

  const n = values.length;
  if (n <= 1) return;

  const pad = 2;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const barW = innerW / n;

  ctx.fillStyle = "rgba(255,78,66,0.95)";
  for (let i = 0; i < n; i++) {
    const v = clamp01(values[i]);
    const bh = v * innerH;
    const x = pad + i * barW;
    const y = pad + (innerH - bh);
    ctx.fillRect(x, y, Math.max(1, barW * 0.75), bh);
  }
}

const MiniKick = memo(function MiniKick({
  featureKey,
  canvasMapRef,
  height = 16,
}: {
  featureKey: FeatureKey;
  canvasMapRef: React.MutableRefObject<Partial<Record<FeatureKey, HTMLCanvasElement | null>>>;
  height?: number;
}) {
  return (
    <canvas
      ref={(el) => {
        canvasMapRef.current[featureKey] = el;
      }}
      width={260}
      height={height * 2}
      style={{ width: "100%", height, display: "block", borderRadius: 8 }}
    />
  );
});

function lerpFeatures(a: AudioFeatures, b: AudioFeatures, t: number): AudioFeatures {
  const tt = clamp01(t);
  const out: AudioFeatures = { ...a };
  for (const k of Object.keys(out) as (keyof AudioFeatures)[]) {
    const av = (a[k] as number) ?? 0;
    const bv = (b[k] as number) ?? 0;
    out[k] = (av + (bv - av) * tt) as any;
  }
  return out;
}

export default function PlayPage() {
  /** Global gain (affects waveform + avatar, not volume) */
  const GLOBAL_GAIN = 1.25;

  const DEBUG_TRIG = false;

  const [uiFeatures, setUiFeatures] = useState<AudioFeatures>(ZERO_FEATURES);
  const [avatarFeatures, setAvatarFeatures] = useState<AudioFeatures>(ZERO_FEATURES);

  // routes selected in UI (includes RANDOM/LOOP + explicit morph keys)
  const [featureToMorph, setFeatureToMorph] = useState<Partial<Record<FeatureKey, string[]>>>({});

  // invert per feature
  const [invert, setInvert] = useState<Partial<Record<FeatureKey, boolean>>>({});
  const invertRef = useRef<Partial<Record<FeatureKey, boolean>>>({});
  useEffect(() => {
    invertRef.current = invert;
  }, [invert]);

  // feature gain (unused UI atm, but kept for compatibility)
  const featureGain = useMemo(() => ({} as Partial<Record<FeatureKey, number>>), []);
  const featureGainRef = useRef<Partial<Record<FeatureKey, number>>>({});
  featureGainRef.current = featureGain;

  // user sliders
  const [titsUI, setTitsUI] = useState(0);
  const [buttUI, setButtUI] = useState(0);
  const [fitnessUI, setFitnessUI] = useState(0);

  // morph keys discovered from model
  const [availableMorphKeys, setAvailableMorphKeys] = useState<string[]>([]);
  const availableMorphKeysRef = useRef<string[]>([]);
  useEffect(() => {
    availableMorphKeysRef.current = availableMorphKeys;
  }, [availableMorphKeys]);

  const AUDIO_MORPH_OPTIONS = useMemo(() => {
    const userSet = new Set<string>(USER_MORPHS as unknown as string[]);
    return (availableMorphKeys ?? []).filter((k) => !userSet.has(k));
  }, [availableMorphKeys]);

  const AUDIO_MORPH_OPTIONS_REF = useRef<string[]>([]);
  useEffect(() => {
    AUDIO_MORPH_OPTIONS_REF.current = AUDIO_MORPH_OPTIONS;
  }, [AUDIO_MORPH_OPTIONS]);

  // random/loop active picks (what actually routes when RANDOM/LOOP selected)
  const [randomRoutes, setRandomRoutes] = useState<Partial<Record<FeatureKey, string[]>>>({});
  const [loopRoutes, setLoopRoutes] = useState<Partial<Record<FeatureKey, string[]>>>({});

  // ✅ refs mirroring state — critical for “works even if toggled after start”
  const featureToMorphRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const randomRoutesRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const loopRoutesRef = useRef<Partial<Record<FeatureKey, string[]>>>({});
  const loopIndexRef = useRef<Partial<Record<FeatureKey, number>>>({});

  useEffect(() => {
    featureToMorphRef.current = featureToMorph ?? {};
  }, [featureToMorph]);
  useEffect(() => {
    randomRoutesRef.current = randomRoutes ?? {};
  }, [randomRoutes]);
  useEffect(() => {
    loopRoutesRef.current = loopRoutes ?? {};
  }, [loopRoutes]);

  // effective routing for RendererCanvas (state-driven, for UI display)
  const effectiveFeatureToMorph = useMemo(() => {
    const out: Partial<Record<FeatureKey, string[]>> = {};
    for (const fk of FEATURE_KEYS) {
      const sel = featureToMorph[fk] ?? [];

      if (sel.includes(RANDOM_KEY)) {
        out[fk] = randomRoutes[fk] ?? [];
        continue;
      }
      if (sel.includes(LOOP_KEY)) {
        out[fk] = loopRoutes[fk] ?? [];
        continue;
      }
      out[fk] = sel.filter((x) => x !== RANDOM_KEY && x !== LOOP_KEY);
    }
    return out;
  }, [featureToMorph, randomRoutes, loopRoutes]);

  // animations
  const [clipNames, setClipNames] = useState<string[]>([]);
  const [selectedAnimation, setSelectedAnimation] = useState<string>(REST_KEY);
  const [restFreezeToken, setRestFreezeToken] = useState(0);

  const [open, setOpen] = useState<Partial<Record<FeatureKey, boolean>>>({});

  // playing ref (AudioController tells us start/stop)
  const isPlayingRef = useRef(false);

  // histogram history
  const HISTORY = 40;
  const historyRef = useRef<Record<FeatureKey, number[]>>({} as any);
  useEffect(() => {
    const h = {} as Record<FeatureKey, number[]>;
    for (const k of FEATURE_KEYS) h[k] = new Array(HISTORY).fill(0);
    historyRef.current = h;
  }, []);

  const canvasMapRef = useRef<Partial<Record<FeatureKey, HTMLCanvasElement | null>>>({});

  // smooth fade-out
  const decayActiveRef = useRef(false);
  const decayStartRef = useRef(0);
  const lastTickRef = useRef<number>(0);
  const fadeFromFeaturesRef = useRef<AudioFeatures>(ZERO_FEATURES);

  const hardZeroHistories = () => {
    const h = historyRef.current;
    for (const k of FEATURE_KEYS) h[k]?.fill(0);
  };

  const applyInvertValue = (k: FeatureKey, v: number) => {
    const inv = !!invertRef.current[k];
    return inv ? 1 - v : v;
  };

  const applyInvertAndGain = (f: AudioFeatures): AudioFeatures => {
    const out: AudioFeatures = { ...f };
    for (const k of FEATURE_KEYS) {
      const raw = clamp01((out[k] as number) ?? 0);
      const gained = clamp01(raw * GLOBAL_GAIN);
      out[k] = clamp01(applyInvertValue(k, gained)) as any;
    }
    return out;
  };

  const startSmoothDecay = useCallback(() => {
    fadeFromFeaturesRef.current = avatarFeatures;
    decayActiveRef.current = true;
    decayStartRef.current = performance.now();
  }, [avatarFeatures]);

  // throttles
  const UI_FPS = 12;
  const HIST_FPS = 28;
  const lastUiTsRef = useRef(0);
  const lastHistTsRef = useRef(0);

  const pickRandomFromPool = (pool: string[], prevPick?: string) => {
    if (!pool.length) return null;
    let pick = pool[(Math.random() * pool.length) | 0];
    for (let i = 0; i < 6 && pick === prevPick && pool.length > 1; i++) {
      pick = pool[(Math.random() * pool.length) | 0];
    }
    return pick ?? null;
  };

  // ✅ Trigger state per feature
  const prevValueRef = useRef<Partial<Record<FeatureKey, number>>>({});
  const prevDeltaRef = useRef<Partial<Record<FeatureKey, number>>>({});
  const lastTrigAtRef = useRef<Partial<Record<FeatureKey, number>>>({});

  // ✅ thresholds
  const PEAK_THRESH: Partial<Record<FeatureKey, number>> = useMemo(
    () => ({
      // pulses (binary) should use rising-edge, so threshold is mostly for non-pulse features
      low: 0.35,
      mid: 0.35,
      high: 0.35,
      flux: 0.35,
      zcr: 0.45,
      envelope: 0.35,
      rms: 0.35,
      centroid: 0.35,
      spread: 0.35,

      // if user routes random/loop to onsetLow/onsetHigh, we use rising-edge anyway
      onsetLow: 0.5,
      onsetHigh: 0.5,
    }),
    []
  );

  // ✅ cooldown per feature
  const MIN_GAP_MS: Partial<Record<FeatureKey, number>> = useMemo(
    () => ({
      onsetLow: 220,
      onsetHigh: 90,
      low: 150,
      mid: 150,
      high: 90,
      flux: 120,
      zcr: 120,
      envelope: 140,
      rms: 160,
      centroid: 160,
      spread: 160,
    }),
    []
  );

  const isPulseKey = (k: FeatureKey) => k === "onsetLow" || k === "onsetHigh";

  // turning-point trigger for continuous values
  const isTurningPointTrigger = useCallback(
    (key: FeatureKey, v: number) => {
      const prev = prevValueRef.current[key] ?? v;
      const delta = v - prev;
      const prevDelta = prevDeltaRef.current[key] ?? 0;

      const thr = PEAK_THRESH[key] ?? 0.35;

      const isPeak = prevDelta > 0 && delta <= 0 && prev >= thr;
      const isTrough = prevDelta < 0 && delta >= 0 && prev >= thr;

      prevValueRef.current[key] = v;
      prevDeltaRef.current[key] = delta;

      return isPeak || isTrough;
    },
    [PEAK_THRESH]
  );

  // rising-edge trigger for pulse (0/1) values
  const isRisingEdgePulse = (key: FeatureKey, v: number) => {
    const prev = prevValueRef.current[key] ?? 0;
    prevValueRef.current[key] = v;
    return v > 0.5 && prev <= 0.5;
  };

  /**
   * ✅ IMPORTANT: onFeatures must be stable while audio is running.
   * We read live routing state from refs, so toggles after start work.
   */
  const onFeatures = useCallback((f: AudioFeatures) => {
    const now = performance.now();
    if (!isPlayingRef.current) return;

    // ✅ Read latest routing selections live
    const liveFeatureToMorph = featureToMorphRef.current ?? {};
    const liveRandomRoutes = randomRoutesRef.current ?? {};
    const liveLoopRoutes = loopRoutesRef.current ?? {};
    const poolAll = AUDIO_MORPH_OPTIONS_REF.current ?? [];

    // ✅ Trigger random/loop on beats/turning-points
    for (const fk of FEATURE_KEYS) {
      const sel = liveFeatureToMorph[fk] ?? [];
      const wantsRandom = sel.includes(RANDOM_KEY);
      const wantsLoop = sel.includes(LOOP_KEY);
      if (!wantsRandom && !wantsLoop) continue;

      const v = clamp01((f[fk] as number) ?? 0);

      // decide trigger type
      const trig = isPulseKey(fk) ? isRisingEdgePulse(fk, v) : isTurningPointTrigger(fk, v);
      if (!trig) continue;

      // cooldown
      const gap = MIN_GAP_MS[fk] ?? 140;
      const lastAt = lastTrigAtRef.current[fk] ?? 0;
      if (now - lastAt < gap) continue;
      lastTrigAtRef.current[fk] = now;

      if (DEBUG_TRIG) console.log(`[TRIG] ${String(fk)} v=${v.toFixed(3)} sel=${sel.join(",")}`);

      // RANDOM: pick from full pool (excluding user morphs already excluded)
      if (wantsRandom && poolAll.length > 0) {
        const prevPick = liveRandomRoutes[fk]?.[0];
        const pick = pickRandomFromPool(poolAll, prevPick);
        if (pick) {
          // update both state + ref (instant)
          randomRoutesRef.current = { ...liveRandomRoutes, [fk]: [pick] };
          setRandomRoutes((prev) => ({ ...prev, [fk]: [pick] }));
        }
      }

      // LOOP: loop ONLY through the explicit keys user has chosen (excluding LOOP/RANDOM tags)
      if (wantsLoop) {
        const pool = sel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
        if (pool.length > 0) {
          const idx0 = loopIndexRef.current[fk] ?? -1;
          const idx = (idx0 + 1) % pool.length;
          loopIndexRef.current[fk] = idx;

          const pick = pool[idx];
          loopRoutesRef.current = { ...liveLoopRoutes, [fk]: [pick] };
          setLoopRoutes((prev) => ({ ...prev, [fk]: [pick] }));
        }
      }
    }

    // stop any decay if playing
    if (decayActiveRef.current) decayActiveRef.current = false;

    // histogram sampling (gain+invert visible)
    if (now - lastHistTsRef.current >= 1000 / HIST_FPS) {
      lastHistTsRef.current = now;
      const h = historyRef.current;
      for (const k of FEATURE_KEYS) {
        const raw = clamp01((f[k] as number) ?? 0);
        const gained = clamp01(raw * GLOBAL_GAIN);
        const vv = clamp01(applyInvertValue(k, gained));
        const arr = h[k];
        arr.push(vv);
        if (arr.length > HISTORY) arr.shift();
      }
    }

    // UI + avatar driving
    if (now - lastUiTsRef.current >= 1000 / UI_FPS) {
      lastUiTsRef.current = now;
      setUiFeatures(f);
      setAvatarFeatures(applyInvertAndGain(f));
    }
  }, [HISTORY, HIST_FPS, UI_FPS, applyInvertAndGain, isTurningPointTrigger, MIN_GAP_MS]);

  // RAF: decay + draw
  useEffect(() => {
    let raf = 0;

    const tick = () => {
      const now = performance.now();
      const prev = lastTickRef.current || now;
      lastTickRef.current = now;

      if (decayActiveRef.current) {
        const t = (now - decayStartRef.current) / 1000;
        const dt = Math.max(0.001, (now - prev) / 1000);

        // waveform exp decay
        const kExp = Math.pow(0.001, dt / 1.0);
        const h = historyRef.current;
        for (const fk of FEATURE_KEYS) {
          const arr = h[fk];
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) arr[i] *= kExp;
        }

        // avatar easeOutCubic
        const x = clamp01(t / 1.0);
        const ease = 1 - Math.pow(1 - x, 3);
        setAvatarFeatures(lerpFeatures(fadeFromFeaturesRef.current, ZERO_FEATURES, ease));

        if (t >= 1.0) {
          hardZeroHistories();
          setAvatarFeatures(ZERO_FEATURES);
          decayActiveRef.current = false;
        }
      }

      // draw histograms
      const h = historyRef.current;
      const map = canvasMapRef.current;
      for (const k of FEATURE_KEYS) {
        const canvas = map[k];
        if (!canvas) continue;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        drawKickHistogram(ctx, h[k], canvas.width, canvas.height);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // -------- UI actions (CRITICAL: update refs immediately) --------

  const toggleTarget = (k: FeatureKey, target: string) => {
    setFeatureToMorph((prev) => {
      const cur = prev[k] ?? [];

      // RANDOM (exclusive)
      if (target === RANDOM_KEY) {
        const isOn = cur.includes(RANDOM_KEY);
        const nextSel = isOn ? [] : [RANDOM_KEY];

        // ✅ update ref immediately so it works mid-play
        featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: nextSel };

        if (!isOn) {
          const pool = AUDIO_MORPH_OPTIONS_REF.current ?? [];
          const pick = pickRandomFromPool(pool, randomRoutesRef.current?.[k]?.[0]);
          if (pick) {
            randomRoutesRef.current = { ...(randomRoutesRef.current ?? {}), [k]: [pick] };
            setRandomRoutes((r) => ({ ...r, [k]: [pick] }));
          }
        } else {
          const nr = { ...(randomRoutesRef.current ?? {}) };
          delete (nr as any)[k];
          randomRoutesRef.current = nr;
          setRandomRoutes(nr);
        }

        // clear loop state
        const nl = { ...(loopRoutesRef.current ?? {}) };
        delete (nl as any)[k];
        loopRoutesRef.current = nl;
        setLoopRoutes(nl);
        loopIndexRef.current[k] = 0;

        return { ...prev, [k]: nextSel };
      }

      // LOOP (exclusive vs RANDOM, but keeps chosen morphs)
      if (target === LOOP_KEY) {
        const isOn = cur.includes(LOOP_KEY);
        const withoutRandom = cur.filter((x) => x !== RANDOM_KEY);
        const nextSel = isOn ? withoutRandom.filter((x) => x !== LOOP_KEY) : [...withoutRandom, LOOP_KEY];

        featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: nextSel };

        if (!isOn) {
          const pool = nextSel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
          loopIndexRef.current[k] = -1;
          if (pool.length > 0) {
            loopRoutesRef.current = { ...(loopRoutesRef.current ?? {}), [k]: [pool[0]] };
            setLoopRoutes((r) => ({ ...r, [k]: [pool[0]] }));
          } else {
            const nl = { ...(loopRoutesRef.current ?? {}) };
            delete (nl as any)[k];
            loopRoutesRef.current = nl;
            setLoopRoutes(nl);
          }

          const nr = { ...(randomRoutesRef.current ?? {}) };
          delete (nr as any)[k];
          randomRoutesRef.current = nr;
          setRandomRoutes(nr);
        } else {
          const nl = { ...(loopRoutesRef.current ?? {}) };
          delete (nl as any)[k];
          loopRoutesRef.current = nl;
          setLoopRoutes(nl);
          loopIndexRef.current[k] = 0;
        }

        return { ...prev, [k]: nextSel };
      }

      // NORMAL MORPH KEY (multi select)
      const curNoRandom = cur.filter((x) => x !== RANDOM_KEY);
      const next = curNoRandom.includes(target) ? curNoRandom.filter((x) => x !== target) : [...curNoRandom, target];

      featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: next };

      // keep loopRoutes aligned if loop is on
      if (next.includes(LOOP_KEY)) {
        const pool = next.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
        const current = loopRoutesRef.current?.[k]?.[0];
        if (!current || !pool.includes(current)) {
          loopIndexRef.current[k] = -1;
          if (pool.length > 0) {
            loopRoutesRef.current = { ...(loopRoutesRef.current ?? {}), [k]: [pool[0]] };
            setLoopRoutes((r) => ({ ...r, [k]: [pool[0]] }));
          } else {
            const nl = { ...(loopRoutesRef.current ?? {}) };
            delete (nl as any)[k];
            loopRoutesRef.current = nl;
            setLoopRoutes(nl);
          }
        }
      }

      return { ...prev, [k]: next };
    });
  };

  const clearTargets = (k: FeatureKey) => {
    setFeatureToMorph((prev) => ({ ...prev, [k]: [] }));
    featureToMorphRef.current = { ...(featureToMorphRef.current ?? {}), [k]: [] };

    const nr = { ...(randomRoutesRef.current ?? {}) };
    delete (nr as any)[k];
    randomRoutesRef.current = nr;
    setRandomRoutes(nr);

    const nl = { ...(loopRoutesRef.current ?? {}) };
    delete (nl as any)[k];
    loopRoutesRef.current = nl;
    setLoopRoutes(nl);

    loopIndexRef.current[k] = 0;
  };

  const selectionLabel = (k: FeatureKey) => {
    const sel = featureToMorph[k] ?? [];

    if (sel.includes(RANDOM_KEY)) {
      const cur = randomRoutes[k]?.[0];
      return cur ? `random → ${cur}` : "random";
    }

    if (sel.includes(LOOP_KEY)) {
      const cur = loopRoutes[k]?.[0];
      const pool = sel.filter((x) => x !== LOOP_KEY && x !== RANDOM_KEY);
      if (!pool.length) return "loop (none)";
      return cur ? `loop → ${cur}` : "loop";
    }

    const concrete = sel.filter((x) => x !== RANDOM_KEY && x !== LOOP_KEY);
    if (!concrete.length) return "none";
    if (concrete.length === 1) return concrete[0];
    return `${concrete[0]} +${concrete.length - 1}`;
  };

  const glassCard: React.CSSProperties = {
    padding: 10,
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.10)",
    background: "rgba(255,255,255,0.03)",
    backdropFilter: "blur(10px)",
    WebkitBackdropFilter: "blur(10px)",
    boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
  };

  const BOTTOM_BAR_H = 148;
  const SAFE_BOTTOM = "max(env(safe-area-inset-bottom), 8px)";

  const handleAnimations = useCallback((names: string[]) => {
    setClipNames(names);
    setSelectedAnimation((cur) => {
      if (cur === REST_KEY) return cur;
      if (names.includes(cur)) return cur;
      return names.length ? names[0] : REST_KEY;
    });
  }, []);

  return (
    <main
      style={{
        height: "100vh",
        width: "100%",
        overflow: "hidden",
        background: "#07070a",
        color: "white",
        paddingBottom: `calc(${BOTTOM_BAR_H}px + ${SAFE_BOTTOM})`,
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", height: "100%" }}>
        <div style={{ padding: 12 }}>
          <div style={{ height: "calc(100vh - 24px)" }}>
            <RendererCanvas
              modelUrl="/models/girl.glb"
              features={avatarFeatures}
              targetHeight={1.6}
              positionOffset={[0, 0, 0]}
              enableAnimation={true}
              enableAutoRotate={false}
              featureToMorph={effectiveFeatureToMorph}
              featureGain={featureGain}
              morphIntensity={{ tits: titsUI, butt: buttUI, fitness: fitnessUI }}
              disableDefaultRoutingWhenEmpty={true}
              selectedAnimation={selectedAnimation}
              restFreezeToken={restFreezeToken}
              onAnimations={handleAnimations}
              onMorphKeys={setAvailableMorphKeys}
            />
          </div>
        </div>

        {/* RIGHT */}
        <aside
          style={{
            borderLeft: "1px solid rgba(255,255,255,0.08)",
            padding: 12,
            overflow: "auto",
            background: "radial-gradient(1200px 900px at 30% 10%, rgba(255,78,66,0.10), rgba(7,7,10,0.0) 55%), #07070a",
          }}
        >
          <div style={{ display: "grid", gap: 10 }}>
            {FEATURE_KEYS.map((k) => {
              const label = FEATURE_LABELS[k] ?? String(k).toUpperCase();
              const selected = featureToMorph[k] ?? [];
              const isOpen = !!open[k];
              const inv = !!invert[k];

              return (
                <div
                  key={k}
                  style={{
                    padding: 10,
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.08)",
                    background: "rgba(0,0,0,0.25)",
                  }}
                >
                  <div style={{ display: "grid", gridTemplateColumns: "90px 1fr 44px", alignItems: "center", gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 12 }}>{label}</div>
                    <MiniKick featureKey={k} canvasMapRef={canvasMapRef} height={16} />

                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        gap: 6,
                        cursor: "pointer",
                        userSelect: "none",
                        opacity: 0.9,
                      }}
                      title="Invert: 0 lyd => 1 signal, 1 lyd => 0 signal"
                    >
                      <input
                        type="checkbox"
                        checked={inv}
                        onChange={() => setInvert((prev) => ({ ...prev, [k]: !prev[k] }))}
                        style={{ accentColor: "rgb(255,78,66)" }}
                      />
                      <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.75 }}>inv</span>
                    </label>
                  </div>

                  <div style={{ marginTop: 8 }}>
                    <button
                      onClick={() => setOpen((prev) => ({ ...prev, [k]: !prev[k] }))}
                      style={{
                        width: "100%",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 10px",
                        borderRadius: 10,
                        border: "1px solid rgba(255,255,255,0.10)",
                        background: "rgba(255,255,255,0.04)",
                        color: "white",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ fontSize: 11, opacity: 0.7 }}>Route</span>
                      <span style={{ fontFamily: "monospace", fontSize: 11, opacity: 0.9 }}>
                        {selectionLabel(k)}
                        <span style={{ opacity: 0.7, marginLeft: 8 }}>{isOpen ? "▴" : "▾"}</span>
                      </span>
                    </button>

                    {isOpen && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: 10,
                          borderRadius: 10,
                          border: "1px solid rgba(255,255,255,0.10)",
                          background: "rgba(0,0,0,0.35)",
                          maxHeight: 320,
                          overflow: "auto",
                        }}
                      >
                        {/* RANDOM */}
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "6px 8px",
                            borderRadius: 10,
                            border: "1px solid rgba(255,255,255,0.10)",
                            background: selected.includes(RANDOM_KEY) ? "rgba(255,78,66,0.16)" : "rgba(255,255,255,0.03)",
                            cursor: "pointer",
                            userSelect: "none",
                            marginBottom: 8,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selected.includes(RANDOM_KEY)}
                            onChange={() => toggleTarget(k, RANDOM_KEY)}
                            style={{ accentColor: "rgb(255,78,66)" }}
                          />
                          <span style={{ fontFamily: "monospace", fontSize: 11 }}>random</span>
                          <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.6, marginLeft: "auto" }}>
                            trigger
                          </span>
                        </label>

                        {/* LOOP */}
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "6px 8px",
                            borderRadius: 10,
                            border: "1px solid rgba(255,255,255,0.10)",
                            background: selected.includes(LOOP_KEY) ? "rgba(255,78,66,0.12)" : "rgba(255,255,255,0.03)",
                            cursor: "pointer",
                            userSelect: "none",
                            marginBottom: 10,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selected.includes(LOOP_KEY)}
                            onChange={() => toggleTarget(k, LOOP_KEY)}
                            style={{ accentColor: "rgb(255,78,66)" }}
                          />
                          <span style={{ fontFamily: "monospace", fontSize: 11 }}>loop</span>
                          <span style={{ fontFamily: "monospace", fontSize: 10, opacity: 0.6, marginLeft: "auto" }}>
                            trigger
                          </span>
                        </label>

                        <div style={{ height: 1, background: "rgba(255,255,255,0.08)", marginBottom: 10 }} />

                        {AUDIO_MORPH_OPTIONS.length === 0 ? (
                          <div style={{ fontSize: 11, opacity: 0.7 }}>No morph keys found yet. (Model loading?)</div>
                        ) : (
                          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 6 }}>
                            {AUDIO_MORPH_OPTIONS.map((m) => {
                              const checked = selected.includes(m);
                              return (
                                <label
                                  key={m}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 8,
                                    padding: "6px 8px",
                                    borderRadius: 10,
                                    border: "1px solid rgba(255,255,255,0.08)",
                                    background: checked ? "rgba(255,78,66,0.14)" : "rgba(255,255,255,0.03)",
                                    cursor: "pointer",
                                    userSelect: "none",
                                    opacity: selected.includes(RANDOM_KEY) ? 0.5 : 1,
                                  }}
                                  title={selected.includes(RANDOM_KEY) ? "Disable random to select specific morphs" : ""}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleTarget(k, m)}
                                    disabled={selected.includes(RANDOM_KEY)}
                                    style={{ accentColor: "rgb(255,78,66)" }}
                                  />
                                  <span style={{ fontFamily: "monospace", fontSize: 11 }}>{m}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12 }}>
                          <button
                            onClick={() => clearTargets(k)}
                            style={{
                              fontSize: 11,
                              padding: "6px 10px",
                              borderRadius: 10,
                              border: "1px solid rgba(255,255,255,0.10)",
                              background: "rgba(255,255,255,0.04)",
                              color: "white",
                              cursor: "pointer",
                            }}
                          >
                            Clear
                          </button>

                          <button
                            onClick={() => setOpen((prev) => ({ ...prev, [k]: false }))}
                            style={{
                              fontSize: 11,
                              padding: "6px 10px",
                              borderRadius: 10,
                              border: "1px solid rgba(255,255,255,0.10)",
                              background: "rgba(255,255,255,0.04)",
                              color: "white",
                              cursor: "pointer",
                            }}
                          >
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Bottom HUD */}
      <div
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          padding: `12px 12px calc(12px + max(env(safe-area-inset-bottom), 8px))`,
          display: "grid",
          gridTemplateColumns: "360px 1fr 360px",
          gap: 12,
          alignItems: "end",
          zIndex: 50,
          pointerEvents: "none",
          background: "transparent",
          borderTop: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        {/* User Controls */}
        <div
          style={{
            padding: 10,
            borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.10)",
            background: "rgba(255,255,255,0.03)",
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
            boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            pointerEvents: "auto",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9, marginBottom: 8 }}>User Controls</div>

          <div style={{ display: "grid", gap: 12 }}>
            {/* tits */}
            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div style={{ fontSize: 12, opacity: 0.85 }}>tits</div>
                <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11 }}>{titsUI.toFixed(2)}</div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={titsUI}
                onChange={(e) => setTitsUI(Number(e.target.value))}
                style={{ width: "100%", accentColor: "rgb(255,78,66)" }}
              />
            </div>

            {/* butt */}
            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div style={{ fontSize: 12, opacity: 0.85 }}>butt</div>
                <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11 }}>{buttUI.toFixed(2)}</div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={buttUI}
                onChange={(e) => setButtUI(Number(e.target.value))}
                style={{ width: "100%", accentColor: "rgb(255,78,66)" }}
              />
            </div>

            {/* fitness */}
            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div style={{ fontSize: 12, opacity: 0.85 }}>fitness</div>
                <div style={{ fontFamily: "monospace", opacity: 0.8, fontSize: 11 }}>{fitnessUI.toFixed(2)}</div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={fitnessUI}
                onChange={(e) => setFitnessUI(Number(e.target.value))}
                style={{ width: "100%", accentColor: "rgb(255,78,66)" }}
              />
            </div>

            {/* Avatar dropdown */}
            <div style={{ paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)", display: "grid", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9 }}>Avatar</div>

              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ fontSize: 11, opacity: 0.75 }}>Animation</div>
                <select
                  value={selectedAnimation}
                  onChange={(e) => setSelectedAnimation(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,255,255,0.10)",
                    background: "rgba(255,255,255,0.04)",
                    color: "white",
                    outline: "none",
                    fontFamily: "monospace",
                    fontSize: 11,
                  }}
                >
                  <option value={REST_KEY}>REST</option>
                  {clipNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={() => setRestFreezeToken((t) => t + 1)}
                style={{
                  fontSize: 11,
                  padding: "7px 10px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.10)",
                  background: "rgba(255,255,255,0.04)",
                  color: "white",
                  cursor: "pointer",
                  fontFamily: "monospace",
                  textAlign: "left",
                }}
                title="Frys nåværende pose som ny hvileposisjon (REST)"
              >
                Set current as rest
              </button>
            </div>
          </div>
        </div>

        {/* Audio */}
        <div style={{ ...glassCard, pointerEvents: "auto", maxWidth: 720, margin: "0 auto", width: "100%" }}>
          <div style={{ fontWeight: 700, fontSize: 12, textAlign: "center", opacity: 0.9, marginBottom: 8 }}>Audio</div>

          <AudioController
            demoUrl="/audio/demo1.mp3"
            onFeatures={onFeatures}
            onPlayState={(p) => {
              isPlayingRef.current = p;
              if (!p) {
                startSmoothDecay();
                setUiFeatures(ZERO_FEATURES);
              }
            }}
          />
        </div>

        <div />
      </div>
    </main>
  );
}
