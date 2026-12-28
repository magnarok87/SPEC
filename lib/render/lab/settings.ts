/**
 * Realism lab: how the avatar is drawn and moved (see docs/REALISM_LAB.md).
 * Every effect has its own switch, so each one can be judged against the picture without it.
 */

export type LabEffect =
  | "wrinkles" | "scatter" | "pores" | "eyes" | "mouth" | "light" | "tone" | "lens" | "film"
  | "expressions" | "timing" | "alive" | "body";

export const LAB_EFFECTS: { id: LabEffect; label: string; hint: string; on: boolean }[] = [
  { id: "wrinkles", label: "Wrinkles", hint: "Folds in the skin that follow the expression", on: true },
  { id: "scatter", label: "Skin scattering", hint: "Light spreading inside the skin of the head", on: true },
  { id: "pores", label: "Pores", hint: "Fine skin relief and uneven shine. Only seen when very close", on: true },
  { id: "eyes", label: "Eyes", hint: "Depth in the iris, wet edge, shadow from the lids", on: true },
  { id: "mouth", label: "Mouth", hint: "Darker towards the back of the mouth", on: true },
  { id: "light", label: "Contact light", hint: "Sharp shadows near the face and light from below", on: true },
  { id: "tone", label: "Film tones", hint: "Softer highlights (AgX instead of ACES)", on: false },
  { id: "lens", label: "Portrait lens", hint: "Longer lens close up, same framing", on: false },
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

/** Phones get the same avatar with smaller pictures. Settled once, so turning or resizing changes nothing. */
let phone: boolean | null = null;
const isPhone = () => (phone ??= window.innerWidth <= 768 || Math.min(window.screen.width, window.screen.height) < 600);

/**
 * What the avatar is drawn with. No ?lab: the defaults.
 * ?lab = the defaults with the panel, ?lab=none = all off, ?lab=eyes,wrinkles = only those, ?lab=old = the earlier version.
 */
export function readLabState(search: string): LabState | null {
  const value = new URLSearchParams(search).get("lab");
  if (value === "old") return null;
  const state = labDefaults();
  if (!value || value === "1") return state;
  const wanted = new Set(value.split(","));
  for (const { id } of LAB_EFFECTS) state[id] = wanted.has(id);
  return state;
}

/** The switches are only shown with ?lab in the address */
export const labPanelWanted = (search: string) => new URLSearchParams(search).has("lab");

/** The model it needs. ?labModel=today shows the lab with the model in use before. */
export function labModelUrl(): string {
  if (process.env.NEXT_PUBLIC_LAB_MODEL_URL) return process.env.NEXT_PUBLIC_LAB_MODEL_URL;
  const file = isPhone() ? "Female-realism-v3-phone.glb" : "Female-realism-v3.glb";
  const folder = process.env.NODE_ENV === "production" ? "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com" : "";
  return `${folder}/models/${file}`;
}
