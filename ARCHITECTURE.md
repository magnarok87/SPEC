# ARCHITECTURE — SPEC repo

## Current structure (observed)
- app/play/page.tsx (main page + UI)
- components/RendererCanvas.tsx (Three scene)
- components/AudioController.tsx (audio analysis)
- lib/audioTuning.ts (tuning)
- public/models/*.glb (avatars)
- lib/avatars/* (existing avatar profile/types)

## Target (minimal refactor)
Keep renderer "dumb": it receives final states.

RendererCanvas should receive:
- avatarUrl (string) or avatarId (string -> resolved to url)
- animState: { animName, speed, dipMultiplier }
- lightState: { ...final light params..., intensityLevel, colorLevel }

New modules (small, isolated):
- lib/avatars/avatarRegistry.ts (list avatars)
- lib/avatars/avatarStorage.ts (localStorage)
- lib/animation/animationController.ts (auto/manual anim, speed, dip rules)
- lib/lighting/lightingDirector.ts (auto/manual lighting, continuous)

Wiring:
- page.tsx owns UI and mode toggles and passes final props to RendererCanvas.
- AudioController continues to produce features; it should not be refactored heavily now.
