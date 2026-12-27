// lib/avatars/types.ts
import type { AudioFeatures } from "@/components/AudioController";

export type FeatureKey = keyof AudioFeatures;

export type MorphConfig = {
  /** Max verdi denne morphen kan nå (default 1) */
  max?: number;

  /** Ekstra gain før clamp (default 1) */
  gain?: number;

  /** Curve shaping (1 = lineær, >1 = punchy) */
  curve?: number;
};

export type MorphUIControl = {
  /** Alias-key som brukes i UI og routing (f.eks "tits") */
  key: string;
  /** Label i UI */
  label: string;
  /** Default sliderverdi 0..1 */
  default?: number;
  /** Om den skal skjules fra audio-route listen */
  excludeFromAudioOptions?: boolean;
  /** Ikke vis spaken i UI; morphen holdes på default */
  hidden?: boolean;
};

export type AvatarProfile = {
  /** Garments worn (nodes named "OUTFIT-<name>"); the rest are left out. Not set = everything. */
  outfit?: string[];

  /** Material names that get skin shading and wet-eye reflections. The first skin material is the head. */
  materials?: { skin: string[]; eyes: string[] };
  id: string;
  label: string;

  /**
   * Alias → faktiske morph keys i modellen.
   * Routing/UI bruker alias, renderer mapper til ekte keys.
   */
  morphAliases: Record<string, string[]>;

  /**
   * Per morph tuning.
   * Nøkkel kan være alias (f.eks "tits") eller ekte morph key (f.eks "Jaw_Down").
   */
  morphConfig?: Record<string, MorphConfig>;

  /**
   * Optional default routing (hvis du ikke har valgt noe i UI)
   */
  defaultRouting?: Partial<Record<FeatureKey, string[]>>;

  /**
   * Hvilke UI sliders finnes for denne avataren.
   */
  uiMorphs?: MorphUIControl[];

  /**
   * (valgfritt) komplette morph keys-lista for modellen (nyttig for tuning/debug)
   */
  morphKeys?: string[];

  /**
   * Macro-morphs: én kontroll som styrer flere shape keys (erstatning for Blender Drivers).
   * Nøkkel = makro-navn (brukes i UI/routing); verdi = liste over { key, weight?, max? }.
   * max per target overstyrer morphConfig – nødvendig for targets som ikke har egen morphConfig.
   */
  macroMorphs?: Record<string, Array<{ key: string; weight?: number; max?: number }>>;
};
