// lib/avatars/profiles/female.ts – profil for Female.glb. Rediger max (evt. gain/curve) under morphConfig.
import type { AvatarProfile } from "../types";

export const FEMALE_AVATAR_PROFILE: AvatarProfile = {
  id: "female",
  label: "Female",

  morphAliases: {
    mouth: ["mouth_open", "Jaw_Down", "Mouth_Drop_Lower", "Mouth_Up"],
    eyes: ["Eye_Blink_L", "Eye_Blink_R", "Eye_Wide_L", "Eye_Wide_R", "Dead_eye"],
    brows: ["Brow_Drop_L", "Brow_Drop_R", "Brow_Raise_Outer_L", "Brow_Raise_Outer_R"],
    tits: ["Chest"],
    butt: ["Butt"],
    fitness: ["Fitness"],
    devil: ["Devil"],
    alien: ["Alien"],
    fat: ["Fat"],
    male: ["Male"],
  },

  // Kun styrt av bruker – ikke i dropmeny for audiometer.
  // Dress is on while the site is being worked on. Final outfit: Tapes and Underwear only.
  outfit: ["Dress", "Tapes", "Underwear"],
  uiMorphs: [
    { key: "Chest", label: "Chest", default: 0, excludeFromAudioOptions: true },
    { key: "Butt", label: "Butt", default: 0, excludeFromAudioOptions: true },
    { key: "Fitness", label: "Fitness", default: 0, excludeFromAudioOptions: true },
    { key: "Devil", label: "Devil", default: 0, excludeFromAudioOptions: true, hidden: true },
    { key: "Alien", label: "Alien", default: 0, excludeFromAudioOptions: true, hidden: true },
    { key: "Fat", label: "Fat", default: 0, excludeFromAudioOptions: true },
    { key: "Male", label: "Male", default: 0, excludeFromAudioOptions: true, hidden: true },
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
    Chest: { max: 1 },
    Butt: { max: 1 },
    Fitness: { max: 1 },
    Devil: { max: 1 },
    Alien: { max: 1 },
    Fat: { max: 1 },
    Male: { max: 1 },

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
    EYE_dead: { max: 1 },
    EYE_Pupil: { max: 1.8 },
    EYE_Right: { max: 1 },
    EYE_Left: { max: 1 },
    HEAD_Ahego: { max: 1 },
    HEAD_Ticks_01: { max: 1 },
    HEAD_Ticks_02: { max: 1 },
    HEAD_Ticks_03: { max: 1 },
    HEAD_Ticks_04: { max: 1 },
  },
};
