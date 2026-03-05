/**
 * Canvas State Sync
 * 
 * Syncs state from main window to canvas-only window using BroadcastChannel
 * with localStorage fallback for cross-origin or unsupported scenarios.
 */

const CANVAS_STATE_CHANNEL = "canvas-state-sync";

import type { LightConfigs } from "./lightStorage";

export type CanvasState = {
  activeCam?: "cam1" | "cam2" | "cam3";
  avatarFeatures: {
    rms: number;
    low: number;
    mid: number;
    high: number;
    centroid: number;
    spread: number;
    flux: number;
    onset: number;
    onsetLow: number;
    onsetHigh: number;
    zcr: number;
    envelope: number;
  };
  /** Same shape as avatarFeatures; main uses uiFeatures for morph/lighting. Canvas must use this. */
  audioFeatures?: {
    rms: number;
    low: number;
    mid: number;
    high: number;
    centroid: number;
    spread: number;
    flux: number;
    onset: number;
    onsetLow: number;
    onsetHigh: number;
    zcr: number;
    envelope: number;
  };
  activeAvatarId: string;
  selectedAvatarId: string;
  featureToMorph: Partial<Record<string, string[]>>;
  morphIntensity: Record<string, number>;
  selectedMorphKeys?: string[];
  selectedAnimation: string;
  animationSpeed: number;
  restFreezeToken?: number;
  lightConfigs: LightConfigs;
  computedParameters?: Record<string, number>;
  lightingIntensity?: number;
  lightingMood?: number;
  wireframeEnabled?: boolean;
  outfitVisibility: Record<string, boolean>;
  wigglePct?: number;
};

let channel: BroadcastChannel | null = null;

export function initCanvasStateSync() {
  try {
    channel = new BroadcastChannel(CANVAS_STATE_CHANNEL);
  } catch (err) {
    console.warn("[CanvasStateSync] BroadcastChannel not supported, using localStorage fallback", err);
  }
}

export function broadcastCanvasState(state: CanvasState) {
  // Try BroadcastChannel first (fast, real-time)
  if (channel) {
    try {
      channel.postMessage(state);
    } catch (err) {
      console.warn("[CanvasStateSync] BroadcastChannel postMessage failed", err);
    }
  }

  // Fallback: localStorage (works across origins, but slower)
  try {
    localStorage.setItem(
      "canvas-state-sync",
      JSON.stringify({
        state,
        timestamp: Date.now(),
      })
    );
  } catch (err) {
    // Ignore localStorage errors (private browsing, quota, etc.)
  }
}

/** Opens canvas-only window as a normal window (not fullscreen). */
export function openCanvasOnlyWindow(): Window | null {
  const width = 1280;
  const height = 720;
  const left = window.screen.width / 2 - width / 2;
  const top = window.screen.height / 2 - height / 2;

  return window.open(
    "/canvas?stream=1",
    "canvas-only",
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes`
  );
}

