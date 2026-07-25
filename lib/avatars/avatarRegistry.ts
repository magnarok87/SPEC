// lib/avatars/avatarRegistry.ts

export type AvatarEntry = {
  id: string;
  label: string;
  modelUrl: string;
};

// Legacy: kept for backward compatibility but not used in dynamic mode
export const AVATAR_REGISTRY: AvatarEntry[] = [];

export type DiscoveredModel = { id: string; name: string; url: string };

let discoveredCache: AvatarEntry[] = [];

/**
 * Fetch models from /api/models (client-side) and return them.
 * If the API fails, returns empty array (no fallback to hardcoded list).
 */
export async function loadAvatarRegistry(): Promise<AvatarEntry[]> {
  if (typeof window === "undefined") return [];

  try {
    const isMobile = window.innerWidth <= 768;
    const res = await fetch(`/api/models?mobile=${isMobile ? "1" : "0"}`, { cache: "no-store" });
    if (!res.ok) {
      if (process.env.NEXT_PUBLIC_DEBUG_MODELS === "1") {
        console.warn("[models] API failed:", res.status, res.statusText);
      }
      return [];
    }
    const data = (await res.json()) as unknown;
    if (process.env.NEXT_PUBLIC_DEBUG_MODELS === "1") {
      console.log("[models] fetched", data);
    }
    if (!Array.isArray(data)) return [];

    const discovered: AvatarEntry[] = [];
    for (const item of data as any[]) {
      const id = typeof item?.id === "string" ? item.id : null;
      const name = typeof item?.name === "string" ? item.name : null;
      const url = typeof item?.url === "string" ? item.url : null;
      if (!id || !url) continue;
      discovered.push({
        id, // filename (.glb or .gltf)
        label: name ?? id,
        modelUrl: url,
      });
    }

    discoveredCache = discovered;
    return discovered;
  } catch (err) {
    if (process.env.NEXT_PUBLIC_DEBUG_MODELS === "1") {
      console.warn("[models] loadAvatarRegistry failed:", err);
    }
    return [];
  }
}

export function getAvatarList(): AvatarEntry[] {
  return discoveredCache;
}

export function getAvatarById(id: string): AvatarEntry | undefined {
  return getAvatarList().find((a) => a.id === id);
}

export function getDefaultAvatar(): AvatarEntry {
  // Return first discovered model, or fallback to an existing model if none found
  const list = getAvatarList();
  if (list.length > 0) return list[0];
  // Fallback når API ikke har returnert modeller – bruk en modell som finnes (ikke default.glb)
  const isMobile = typeof window !== "undefined" && window.innerWidth <= 768;
  const fallbackUrl = isMobile
    ? "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com/models/Female-mobile-v2.glb"
    : "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com/models/Female-Gn0elB8y2vMHtx8R8mC1Z5uVfhAIJN.glb";
  return { id: "female", label: "Female", modelUrl: fallbackUrl };
}
