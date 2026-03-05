// lib/avatars/profiles/girl.ts – profil for girl.glb. Rediger max (evt. gain/curve) under morphConfig.
import type { AvatarProfile } from "../types";

export const GIRL_AVATAR_PROFILE: AvatarProfile = {
  id: "girl",
  label: "Girl",

  morphAliases: {
    mouth: ["mouth_open", "Jaw_Down", "Mouth_Drop_Lower", "Mouth_Up"],
    eyes: ["Eye_Blink_L", "Eye_Blink_R", "Eye_Wide_L", "Eye_Wide_R", "Dead_eye"],
    brows: ["Brow_Drop_L", "Brow_Drop_R", "Brow_Raise_Outer_L", "Brow_Raise_Outer_R"],
    tits: ["tits"],
    butt: ["butt"],
    fitness: ["fitness"],
    devil: ["devil"],

  },

  // Kun styrt av bruker – ikke i dropmeny for audiometer.
  uiMorphs: [
    { key: "tits", label: "tits", default: 0, excludeFromAudioOptions: true },
    { key: "butt", label: "butt", default: 0, excludeFromAudioOptions: true },
    { key: "fitness", label: "fitness", default: 0, excludeFromAudioOptions: true },
    { key: "devil", label: "devil", default: 0, excludeFromAudioOptions: true },
  ],

  defaultRouting: { low: ["butt"], mid: ["tits"], high: ["mouth"] },

  // Macro-morphs: én kontroll styrer flere shape keys. Bruk max per target for keys som kan gå > 1.
  macroMorphs: {
    MOUTH_open: [
      { key: "MOUTH_open", weight: 1, max: 3 },
      { key: "Mouth_Shrug_Upper", weight: 1, max: 3 },
    ],

    BROW_Drop: [
      { key: "BROW_Drop", weight: 1, max: 2 },
      { key: "Brow_Drop_R", weight: 1, max: 2 },
    ],

    EYE_Squint: [
      { key: "EYE_Squint", weight: 1, max: 1.5 },
      { key: "Nose_Sneer_L", weight: 1, max: 1.5 },
    ],

    EYE_Wide: [
      { key: "EYE_Wide", weight: 1, max: 2 },
      { key: "Eye_Wide_R", weight: 1, max: 2 },
      { key: "Eyelash_Upper_Up_L", weight: 1, max: 2 },
      { key: "Eyelash_Upper_Up_R", weight: 1, max: 2 },
    ],

    MOUTH_Smile: [
      { key: "MOUTH_Smile", weight: 1, max: 2 },
      { key: "HEAD_Mouth_Smile_R", weight: 1, max: 2 },
    ],
  },

  // Juster max per morph (evt. gain, curve).
  morphConfig: {
    // Kun bruker (ikke i audiometer-dropdown)
    tits: { max: 1 },
    butt: { max: 1 },
    fitness: { max: 1 },
    devil: { max: 1 },

    // Øvrige morphs (kan brukes i audiometer)
    MOUTH_DuckFace: { max: 2.5 },
    BROW_Raise_L: { max: 2 },
    BROW_Raise_R: { max: 2 },
    BROW_Drop: { max: 2 },
    EYE_Wide: { max: 2 },
    EYE_Squint: { max: 1.5 },
    CHEEK_Puff_L: { max: 2 },
    CHEEK_Puff_R: { max: 2 },
    MOUTH_Smile: { max: 2 },
    EYE_Blink_L: { max: 1.5 },
    EYE_Blink_R: { max: 1.5 },
    MOUTH_Bite: { max: 1.5 },
    MOUTH_Up: { max: 3 },
    MOUTH_open: { max: 3 },
    BODY_Arm_left: { max: 1 },
    BODY_Arm_right: { max: 1 },
    EYE_dead: { max: 1 },
    EYE_Pupil: { max: 1.8 },
    EYE_Right: { max: 1 },
    EYE_Left: { max: 1 },
    HEAD_Ahego: { max: 1 },
    HEAD_Ticks_01: { max: 1 },
    HEAD_Ticks_02: { max: 1 },
    HEAD_Ticks_03: { max: 1 },
    HEAD_Ticks_04: { max: 1 },
    BODY_Arm_fly: { max: 1 },
    

  },
};
