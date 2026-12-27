/**
 * Realism lab: a test version of the avatar, off unless the address has ?lab (see docs/REALISM_LAB.md).
 * Every effect has its own switch, so each one can be judged against the picture without it.
 */

export type LabEffect =
  | "wrinkles" | "scatter" | "pores" | "eyes" | "mouth" | "light" | "tone" | "lens" | "film"
  | "expressions" | "timing" | "alive" | "body";

export const LAB_EFFECTS: { id: LabEffect; label: string; hint: string; on: boolean }[] = [
  { id: "wrinkles", label: "Wrinkles", hint: "Folds in the skin that follow the expression", on: true },
  { id: "scatter", label: "Skin scattering", hint: "Light spreading inside the skin of the head", on: true },
  { id: "pores", label: "Pores", hint: "Fine skin relief and uneven shine. Only seen when very close", on: false },
  { id: "eyes", label: "Eyes", hint: "Depth in the iris, wet edge, shadow from the lids", on: true },
  { id: "mouth", label: "Mouth", hint: "Darker towards the back of the mouth", on: true },
  { id: "light", label: "Contact light", hint: "Sharp shadows near the face and light from below", on: true },
  { id: "tone", label: "Film tones", hint: "Softer highlights (AgX instead of ACES)", on: false },
  { id: "lens", label: "Portrait lens", hint: "Longer lens close up, same framing", on: true },
  { id: "film", label: "Focus and grain", hint: "Shallow focus close up and fine grain", on: false },
  { id: "expressions", label: "Whole-face expressions", hint: "Both sides, jaw and cheeks take part", on: true },
  { id: "timing", label: "Muscle timing", hint: "Quick attack, slow release, per part of the face", on: true },
  { id: "alive", label: "Alive", hint: "Small eye movements and head sway. Not in REST", on: true },
  { id: "body", label: "Body moves", hint: "Adds Body to the Connect menus, next to the face", on: true },
];

/** Moves of the body that sound can be connected to, as BODY_<name> (see body.ts) */
export const BODY_MOVES = [
  "Bounce", "Hips", "Step", "Twist", "Lean", "Chest_pop", "Wave", "Shoulders", "Arms_up", "Arms_pump", "Nod", "Head_tilt",
] as const;
export type BodyMove = (typeof BODY_MOVES)[number];

export type LabState = Record<LabEffect, boolean>;

export const labDefaults = (): LabState =>
  Object.fromEntries(LAB_EFFECTS.map((e) => [e.id, e.on])) as LabState;

/** ?lab = best combination, ?lab=none = all off, ?lab=eyes,wrinkles = only those. null = not a lab visit. */
export function readLabState(search: string): LabState | null {
  const value = new URLSearchParams(search).get("lab");
  if (value === null) return null;
  const state = labDefaults();
  if (value === "" || value === "1") return state;
  const wanted = new Set(value.split(","));
  for (const { id } of LAB_EFFECTS) state[id] = wanted.has(id);
  return state;
}

/** Where the test model lives. ?labModel=today shows the lab with the model in use today. */
export const LAB_MODEL_URL =
  process.env.NEXT_PUBLIC_LAB_MODEL_URL ||
  (process.env.NODE_ENV === "production"
    ? "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com/models/Female-realism-v1.glb"
    : "/models/Female-realism-v1.glb");
