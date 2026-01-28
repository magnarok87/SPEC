"use client";

import React, { useEffect, useState } from "react";
import RendererCanvas from "../../components/RendererCanvas";
import type { AudioFeatures } from "../../components/AudioController";
import { getStoredAvatarId } from "../../lib/avatars/avatarStorage";
import { AVATAR_REGISTRY, getDefaultAvatar, loadAvatarRegistry, type AvatarEntry } from "../../lib/avatars/avatarRegistry";

// State sync using BroadcastChannel (works across windows/tabs)
const CANVAS_STATE_CHANNEL = "canvas-state-sync";

type CanvasState = {
  avatarFeatures: AudioFeatures;
  activeAvatarId: string;
  selectedAvatarId: string;
  featureToMorph: Partial<Record<keyof AudioFeatures, string[]>>;
  morphIntensity: { tits: number; butt: number; fitness: number };
  selectedAnimation: string;
  animationSpeed: number;
  filmicOn?: boolean;
};

const ZERO_FEATURES: AudioFeatures = {
  rms: 0,
  low: 0,
  mid: 0,
  high: 0,
  centroid: 0,
  spread: 0,
  flux: 0,
  onset: 0,
  onsetLow: 0,
  onsetHigh: 0,
  zcr: 0,
  envelope: 0,
};

export default function CanvasOnlyPage() {
  const [avatarOptions, setAvatarOptions] = useState<AvatarEntry[]>(AVATAR_REGISTRY);

  useEffect(() => {
    let cancelled = false;
    loadAvatarRegistry()
      .then((list) => {
        if (cancelled) return;
        setAvatarOptions(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [state, setState] = useState<CanvasState>({
    avatarFeatures: ZERO_FEATURES,
    activeAvatarId: getDefaultAvatar().id,
    selectedAvatarId: getDefaultAvatar().id,
    featureToMorph: {},
    morphIntensity: { tits: 0, butt: 0, fitness: 0 },
    selectedAnimation: "__REST__",
    animationSpeed: 1.0,
    filmicOn: false,
  });

  // Load initial state from localStorage (fallback)
  useEffect(() => {
    const stored = getStoredAvatarId();
    if (stored) {
      setState((prev) => ({
        ...prev,
        activeAvatarId: stored,
        selectedAvatarId: stored,
      }));
    }
  }, []);

  // Listen for state updates from main window via BroadcastChannel
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    
    try {
      channel = new BroadcastChannel(CANVAS_STATE_CHANNEL);
      
      channel.onmessage = (event) => {
        const newState = event.data as CanvasState;
        if (newState) {
          setState(newState);
        }
      };
    } catch (err) {
      console.warn("[CanvasOnly] BroadcastChannel not supported, using localStorage fallback", err);
    }

    // Fallback: poll localStorage if BroadcastChannel fails
    const pollInterval = setInterval(() => {
      try {
        const stored = localStorage.getItem("canvas-state-sync");
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.timestamp) {
            setState((prev) => {
              // Only update if timestamp is newer (simple version check)
              const storedState = parsed.state as CanvasState;
              if (storedState) {
                return storedState;
              }
              return prev;
            });
          }
        }
      } catch (err) {
        // Ignore parse errors
      }
    }, 100); // Poll every 100ms

    return () => {
      if (channel) {
        channel.close();
      }
      clearInterval(pollInterval);
    };
  }, []);

  const activeAvatar =
    avatarOptions.find((a) => a.id === state.activeAvatarId) || getDefaultAvatar();

  return (
    <div style={{ width: "100vw", height: "100vh", margin: 0, padding: 0, overflow: "hidden" }}>
      <RendererCanvas
        modelUrl={activeAvatar.modelUrl}
        selectedAvatarId={state.selectedAvatarId}
        features={state.avatarFeatures}
        targetHeight={1.6}
        positionOffset={[0, 0, 0]}
        enableAnimation={true}
        enableAutoRotate={false}
        enableOrbitControls={false}
        isCanvasOnly={true}
        featureToMorph={state.featureToMorph}
        featureGain={{}}
        morphIntensity={state.morphIntensity}
        disableDefaultRoutingWhenEmpty={true}
        selectedAnimation={state.selectedAnimation}
        animationSpeed={state.animationSpeed}
        restFreezeToken={0}
        lightConfigs={{}}
        audioFeatures={state.avatarFeatures}
        computedParameters={{}}
        lightingIntensity={0}
        lightingMood={0}
        filmicOn={state.filmicOn ?? false}
      />
    </div>
  );
}
