/**
 * Avatar profile registry: lookup profile by avatar ID (e.g. from selectedAvatarId or filename).
 * Profiles define morphConfig (max/gain/curve), uiMorphs, morphAliases per avatar.
 *
 * To add a new avatar: 1) Create lib/avatars/profiles/<avatarId>.ts with id matching filename (no .glb, lowercase).
 * 2) Add import and one line in ALL_PROFILES below.
 */

import type { AvatarProfile } from "./types";

const profiles = new Map<string, AvatarProfile>();

function normalizeAvatarId(avatarId: string): string {
  const trimmed = (avatarId || "").trim();
  if (!trimmed) return "";
  const withoutExt = trimmed.replace(/\.(glb|gltf)$/i, "");
  return withoutExt.toLowerCase();
}

export function registerProfile(id: string, profile: AvatarProfile): void {
  const key = normalizeAvatarId(id);
  profiles.set(key, profile);
}

export function getProfile(avatarId: string): AvatarProfile | undefined {
  const key = normalizeAvatarId(avatarId);
  return profiles.get(key);
}

// --- Registered profiles: add new avatar import + one line in array ---
import { FEMALE_AVATAR_PROFILE } from "./profiles/female";
import { RAPTOR_AVATAR_PROFILE } from "./profiles/raptor";

const ALL_PROFILES = [FEMALE_AVATAR_PROFILE, RAPTOR_AVATAR_PROFILE];

ALL_PROFILES.forEach((p) => registerProfile(p.id, p));
