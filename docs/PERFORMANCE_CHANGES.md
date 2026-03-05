# Performance and stability changes – summary

## 1) Findings addressed (status)

### H (High) – done

- **AudioController prevLow/prevHigh:** Replaced `(tick as any)._prevLow/_prevHigh` with `prevMagLowHotRef` and `prevMagHighHotRef`; buffers initialized in `buildGraphWithNode`. No per-frame allocation or ad-hoc function properties.
- **DEBUG_AUDIO:** Set to `process.env.NODE_ENV !== "production"` so production hot path has no console.log.
- **Analyser buffers `as any`:** Left as-is (required for TypeScript/Web Audio typings); no extra casting added.
- **RendererCanvas logging:** Mount/load and post-raf resize `console.log` calls gated behind `DEV_LOGS`.
- **play/page setState:** Already throttled to UI_FPS (12 fps); no change (plan noted optional batching).

### M (Medium) – done

- **featStateRef mutation:** HOT features are written in-place to `featStateRef.current`; no per-frame `nextUnsmoothedHot` or `smoothedHot` object allocation. `onFeatures` receives `featStateRef.current` (read-only contract for parent).
- **onFeaturesRef:** `onFeatures` is stored in `onFeaturesRef` and invoked from tick via `onFeaturesRef.current?.(...)`; `onFeatures` removed from `tick` dependency array so tick reference is stable.
- **teardownSource / unmount catch:** Empty `catch {}` replaced with dev-only `console.warn` (e.g. `if (process.env.NODE_ENV !== "production") console.warn(...)`).

### M – not done (optional)

- **Legacy onset fullState/lowState/highState:** Still allocates three small objects per frame and copies back to `os`. Could be refactored to mutate `os` directly with a different engine API; left for later.
- **RendererCanvas streamOutputSize deps:** No change; stabilizing would require parent to pass a ref or stable tuple.

### L (Low)

- **as any in RendererCanvas:** No new casts; existing ones kept for Three.js compatibility.
- **Assets:** See `docs/PERFORMANCE_ASSETS.md` for recommendations (meshopt/draco, lazy load, Cache-Control). Next config: added `headers()` for `/models` and `/audio` with long-lived Cache-Control.

---

## 2) Patch summary

- **components/AudioController.tsx**
  - Refs: `prevMagLowHotRef`, `prevMagHighHotRef`; initialized in `buildGraphWithNode`; used in tick instead of `anyTick._prevLow/_prevHigh`.
  - `DEBUG_AUDIO` only true in development.
  - HOT features: single in-place object in `featStateRef`; `smoothOne` mutates it; no `nextUnsmoothedHot`/`smoothedHot` allocation.
  - `onFeaturesRef` + `useEffect` to keep it updated; tick calls `onFeaturesRef.current?.(...)`; `onFeatures` removed from tick deps.
  - Props type: `onFeatures` extended with optional 5th parameter `ai?: AiFeatures`.
  - Teardown/unmount: catch blocks log with `console.warn` in development only.
- **components/RendererCanvas.tsx**
  - Mount/load and post-raf resize logs wrapped in `if (DEV_LOGS)`.
- **next.config.ts**
  - `async headers()` added: Cache-Control for `/models/:path*` and `/audio/:path*` (public, max-age=31536000, immutable).
- **docs/PERFORMANCE_ASSETS.md**
  - New: asset sizes, GLB/audio recommendations, caching note.
- **docs/PERFORMANCE_CHANGES.md**
  - This file.

---

## 3) Verification

- **Build:** `npm run build` succeeds (Next.js 16.1.1, Turbopack).
- **Lint:** `npm run lint` was run; project-level lint config may point at a non-existent directory (`lint`); no code changes were made for that. ESLint reports no issues in the modified files.
- **Runtime:** No functional or visual changes; behavior preserved (throttling, UI_FPS, waveform, parameters, lighting, World Data).

---

## 4) Remaining recommendations

- **Adaptive pixel ratio:** Not implemented; could lower DPR when frame time exceeds a threshold (e.g. in RendererCanvas animate loop).
- **Legacy onset state:** Remove the three per-frame temp objects by mutating `onsetStateRef.current` directly in a variant of `runLegacyOnsetEngine` (e.g. pass prefix or separate state refs).
- **streamOutputSize stability:** If the parent often passes a new array reference, consider passing a ref or stable tuple to avoid unnecessary RendererCanvas remounts.
- **Frame-time / commit metrics:** Optional dev-only instrumentation (e.g. `performance.now()` around render, or React DevTools) can be added later for before/after comparison.
