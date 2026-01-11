# TASKS (Cursor)

Rules:
- Minimal refactor.
- Keep existing audio->avatar functionality intact.
- Avoid unnecessary changes outside required files.

## Task 1: Avatar dropdown + localStorage (no preload)
DoD:
- Add dropdown in left UI to select avatar (use existing /public/models/girl*.glb).
- Persist selection in localStorage.
- RendererCanvas loads the selected avatar and disposes previous avatar (GPU safe).
- Dip-to-black triggers on avatar switch.

Files:
- New: lib/avatars/avatarRegistry.ts
- New: lib/avatars/avatarStorage.ts
- Modify: app/play/page.tsx
- Modify: components/RendererCanvas.tsx

## Task 2: LightingDirector (AUTO + MANUAL)
DoD:
- AUTO: continuous realtime lighting, outputs INTENSITY 1–6 + COLOR 1–6 (readout).
- MANUAL: user fully controls lights, audio has zero influence.
- Smooth transitions when toggling mode.
- No dip-to-black for lighting.

Files:
- New: lib/lighting/lightingDirector.ts
- Modify: app/play/page.tsx
- Modify: components/RendererCanvas.tsx

## Task 3: AnimationController (AUTO + MANUAL + speed + dip C)
DoD:
- AUTO: animation derived from LEVEL 1–6 (existing heuristic output).
- MANUAL: dropdown selects animation clip.
- Speed slider: 0.5–1.5 always active.
- Dip-to-black used only when switching animations (and avatar switch), per "C" rules.

Files:
- New: lib/animation/animationController.ts
- Modify: app/play/page.tsx
- Modify: components/RendererCanvas.tsx
