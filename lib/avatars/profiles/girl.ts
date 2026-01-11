// lib/avatars/profiles/girl.ts
import type { AvatarProfile } from "../types";

export const GIRL_AVATAR_PROFILE: AvatarProfile = {
  id: "girl_v1",
  label: "Girl v1",

  // ✅ “Offisiell” liste over alle morph keys i denne avataren
  morphKeys: [
    "Brow_Drop_L",
    "Brow_Drop_R",
    "Brow_Raise_Outer_L",
    "Brow_Raise_Outer_R",
    "Cheek_Puff_L",
    "Cheek_Puff_R",
    "Cheek_Raise_L",
    "Cheek_Raise_R",
    "Dead_eye",
    "Eye_Blink_L",
    "Eye_Blink_R",
    "Eye_Pupil_Dilate",
    "Eye_Wide_L",
    "Eye_Wide_R",
    "Eye_look right",
    "Eye_look_left",
    "Jaw_Down",
    "Mouth_Drop_Lower",
    "Mouth_Roll_In_Lower_R",
    "Mouth_Shrug_Upper",
    "Mouth_Smile_Sharp_L",
    "Mouth_Smile_Sharp_R",
    "Mouth_Up",
    "Tongue_In",
    "Tongue_Out",
    "V_Affricate",
    "butt",
    "eye_ticks",
    "eyebrows_ticks",
    "fitness",
    "head_ticks",
    "mouth_open",
    "mouth_ticks",
    "teeth_open",
    "tits",
  ],

  /**
   * ✅ Aliases (for UI + routing)
   * Du kan bruke alias i routing (low/mid/high -> alias), og RendererCanvas mapper til ekte keys.
   */
  morphAliases: {
    // “semantic” aliases (valgfritt, men nyttig)
    mouth: ["mouth_open", "Jaw_Down", "Mouth_Drop_Lower", "Mouth_Up"],
    eyes: ["Eye_Blink_L", "Eye_Blink_R", "Eye_Wide_L", "Eye_Wide_R", "Dead_eye"],
    brows: ["Brow_Drop_L", "Brow_Drop_R", "Brow_Raise_Outer_L", "Brow_Raise_Outer_R"],

    // UI aliases (her peker alias direkte på ekte keys)
    tits: ["tits"],
    butt: ["butt"],
    fitness: ["fitness"],
  },

  /**
   * ✅ UI sliders for denne avataren (avatar-drevet, ikke page-drevet)
   */
  uiMorphs: [
    { key: "tits", label: "tits", default: 0, excludeFromAudioOptions: true },
    { key: "butt", label: "butt", default: 0, excludeFromAudioOptions: true },
    { key: "fitness", label: "fitness", default: 0, excludeFromAudioOptions: true },
  ],

  /**
   * ✅ Default routing når UI ikke har valgt noe.
   * Du kan bruke alias her.
   */
  defaultRouting: {
    low: ["butt"],
    mid: ["tits"],
    high: ["mouth"],
  },

  /**
   * ✅ Per-key tuning (ALLE keys ligger her).
   * Default: max: 1 (endre fritt)
   *
   * Tips:
   * - Hvis en shape key i Blender går til 3 → sett max: 3
   * - gain øker sensitivitet
   * - curve > 1 gjør respons mer punchy
   */
  morphConfig: {
    "Brow_Drop_L": { max: 1 },
    "Brow_Drop_R": { max: 1 },
    "Brow_Raise_Outer_L": { max: 1 },
    "Brow_Raise_Outer_R": { max: 1 },
    "Cheek_Puff_L": { max: 1 },
    "Cheek_Puff_R": { max: 1 },
    "Cheek_Raise_L": { max: 1 },
    "Cheek_Raise_R": { max: 1 },
    "Dead_eye": { max: 1 },
    "Eye_Blink_L": { max: 1 },
    "Eye_Blink_R": { max: 1 },
    "Eye_Pupil_Dilate": { max: 1.8 },
    "Eye_Wide_L": { max: 1 },
    "Eye_Wide_R": { max: 1 },
    "Eye_look right": { max: 1 },
    "Eye_look_left": { max: 1 },
    "Jaw_Down": { max: 1 },
    "Mouth_Drop_Lower": { max: 1 },
    "Mouth_Roll_In_Lower_R": { max: 1 },
    "Mouth_Shrug_Upper": { max: 1 },
    "Mouth_Smile_Sharp_L": { max: 1 },
    "Mouth_Smile_Sharp_R": { max: 1 },
    "Mouth_Up": { max: 1 },
    "Tongue_In": { max: 1 },
    "Tongue_Out": { max: 1 },
    "V_Affricate": { max: 1 },
    "butt": { max: 1 },
    "eye_ticks": { max: 1 },
    "eyebrows_ticks": { max: 1 },
    "fitness": { max: 1 },
    "head_ticks": { max: 1 },
    "mouth_open": { max: 1 },
    "mouth_ticks": { max: 1 },
    "teeth_open": { max: 1 },
    "tits": { max: 1 },

    // --- VALGFRITT: alias-level tuning (påvirker alle keys alias mapper til) ---
    // Hvis du vil tune “mouth” som helhet:
    // mouth: { max: 0.8, gain: 1.2, curve: 1.3 },
    // eyes: { max: 0.5 },
  },
};
