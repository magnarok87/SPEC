# Asset and performance recommendations

This document summarizes current static asset usage and optional improvements for loading performance and caching. No code changes are required for app correctness; these are recommendations when you want to reduce first-load time or bandwidth.

## Current assets

- **public/models:** ~102 MB total (e.g. `Female.glb` ~106 MB). GLB models are loaded on demand when the user selects an avatar.
- **public/audio:** ~38 MB total (demo MP3s ~9–15 MB each). Used for demo playback.

## Recommendations

### GLB models

- **Compression:** Use [glTF-Transform](https://gltf-transform.donmccurdy.com/) or [gltfpack](https://github.com/nicodanko/gltfpack) (meshopt) to compress GLBs. Draco compression can reduce size significantly but requires runtime decoder; meshopt is often a good tradeoff without extra runtime deps.
- **Lazy loading:** The app already loads the selected model on demand. Keep loading models only when the user picks an avatar; avoid preloading all avatars.
- **Caching:** Ensure `/models/*` are served with long-lived Cache-Control so repeat visits don’t re-download. See `next.config.ts` headers for `/models` and `/audio`.

### Audio

- **Formats:** MP3 is fine for demos. Consider lower bitrate or shorter demos if first-load size is critical.
- **Preload:** Use `preload="metadata"` or `preload="none"` on `<audio>` unless you need immediate playback; the app already uses `preload="auto"` where appropriate.

### Next.js

- **Headers:** Optional `headers()` in `next.config.ts` can set Cache-Control for `/models` and `/audio` so the browser caches these static assets. In production, Next.js may still apply its own caching for static files; the config is useful when you want explicit values (e.g. long max-age for immutable assets).

## Not done in this pass

- **Adaptive pixel ratio:** Renderer already uses `Math.min(devicePixelRatio, 2)`. Further FPS-based scaling (e.g. lower DPR when frame time is high) was left as a future enhancement.
- **StreamOutputSize ref stability:** Avoiding remount of the Three.js scene when `streamOutputSize` gets a new array reference would require passing a stable ref from the parent; not changed here.
