# SOURCE OF TRUTH — SPEC v1.1 (Cursor)

## Project goal
Audio-reactive 3D avatar in Next.js/Three.js with tight latency and strong visual contrast.
Performance-first: browser-friendly, minimal CPU/RAM.

---

## 1) Avatar: 20 audio params (user-facing)
- Exactly 20 audio parameters are exposed to the user for realtime audio-reactive control of the avatar.
- Internal features may be many, but UI exposes only these 20.
- These audio params drive only avatar reactivity (morph/material/etc), not avatar selection.

## 2) Avatar: manual body tweaks (NOT audio-driven)
- User can tweak static avatar morphs (e.g. body shape).
- These are never affected by audio.

## 3) Animation
- Auto mode: system selects animation based on LEVEL 1–6 (UI shows only LEVEL 1–6).
- Manual mode: user selects animation via dropdown.
- Global animation speed slider: 0.5x–1.5x (default 1.0), always available.

Dip-to-black:
- Used ONLY to mask unnatural switching when:
  - animation changes
  - avatar changes
- Not used for lighting.

Dip trigger strategy: "C"
- Default: energy-distance threshold between animations
- Overrides: allowlist + blocklist transitions

## 4) Lighting
Lighting has AUTO and MANUAL.

AUTO lighting:
- Continuous realtime adjustment (no scene switching, no discrete crossfade events, no dip).
- Two UI readouts only:
  - INTENSITY 1–6
  - COLOR 1–6

MANUAL lighting:
- Full user control over lighting parameters.
- Audio has zero influence when manual is enabled.
- Switching AUTO <-> MANUAL should be smooth/continuous (lerp), never dip.

## 5) Overlays
- Deferred for now (do not implement yet).

## 6) Avatar selection (dropdown)
- User selects avatar via dropdown.
- Selection is NOT audio-driven.
- No preload (energy saving).
- Persist selection in localStorage.
- Avatars share the same morph target names and animation clip names.
- Current assets: /public/models/girl*.glb

---

## Performance constraints
- No shadows.
- Avoid heavy postprocessing.
- Avoid excessive React rerenders for realtime values (prefer refs/stores).
- Minimal refactor: add modules + wire into existing files.
