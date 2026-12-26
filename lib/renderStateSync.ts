/**
 * Render State Synchronization Module
 * 
 * Syncs camera and lighting state between editor window (authority) and canvas-only window (follower).
 * Uses BroadcastChannel for cross-window communication.
 */

import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { CameraState } from "./cameraSync";

export type RenderState = {
  camera: CameraState;
  lights: Record<string, number>; // { [lightId]: finalIntensity01 }
  mixerTime?: number; // Animation mixer time – canvas-only uses this instead of local dt
  timestamp: number;
};

export type RenderStateMessage =
  | { type: "REQUEST_STATE"; senderId: string }
  | { type: "PUBLISHER_READY"; senderId: string }
  | { type: "STATE_SNAPSHOT"; payload: RenderState; senderId: string }
  | { type: "STATE_UPDATE"; payload: RenderState; senderId: string };

const RENDER_STATE_CHANNEL = "spec_render_state";
const MAX_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / MAX_FPS;

// DEBUG: Enable debug logging (set to true to enable)
const DEBUG_LIGHT_SYNC = false;

/**
 * Render State Publisher (Editor Window - Authority)
 * Publishes camera and lighting state changes to canvas-only windows
 */
export class RenderStatePublisher {
  private channel: BroadcastChannel;
  private senderId: string;
  private lastPublishTime: number = 0;
  private hasSubscriber = false; // publish nothing until a window has asked for state
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls | null;
  private lights: Map<string, THREE.Light>;
  private getCameraState: () => CameraState;
  private getMixerTime: (() => number) | null;
  private onControlsChange: (() => void) | null = null;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    controls: OrbitControls | null,
    lights: Map<string, THREE.Light>,
    getCameraState: () => CameraState,
    getMixerTime?: () => number
  ) {
    this.camera = camera;
    this.controls = controls;
    this.lights = lights;
    this.getCameraState = getCameraState;
    this.getMixerTime = getMixerTime ?? null;
    this.senderId = `editor_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    try {
      this.channel = new BroadcastChannel(RENDER_STATE_CHANNEL);

      // Listen for state requests
      this.channel.onmessage = (event) => {
        const msg = event.data as RenderStateMessage;
        if (msg.type === "REQUEST_STATE" && msg.senderId !== this.senderId) {
          this.hasSubscriber = true;
          // Immediately send current state snapshot
          this.publishSnapshot();
        }
      };

      // Windows opened before this publisher (e.g. editor reload) ask again when they see this
      this.channel.postMessage({ type: "PUBLISHER_READY", senderId: this.senderId });

      // Listen for controls change events
      if (controls) {
        this.onControlsChange = () => {
          this.publishIfChanged();
        };

        controls.addEventListener("change", this.onControlsChange);

        const domElement = (controls as any).domElement;
        if (domElement) {
          const onPointerUp = () => this.publishImmediate();
          const onWheel = () => this.publishImmediate();

          domElement.addEventListener("pointerup", onPointerUp);
          domElement.addEventListener("wheel", onWheel);

          (this as any)._onPointerUp = onPointerUp;
          (this as any)._onWheel = onWheel;
          (this as any)._domElement = domElement;
        }
      }
    } catch (err) {
      console.warn("[RenderStatePublisher] BroadcastChannel not supported:", err);
      this.channel = null as any;
    }
  }

  /**
   * Get current render state (camera + final light intensities)
   */
  private getRenderState(): RenderState {
    const cameraState = this.getCameraState();
    const lights: Record<string, number> = {};

    // Collect final intensities from all lights (use light.name as stable ID)
    // IMPORTANT: lightId in Map must match light.name
    for (const [lightId, light] of this.lights) {
      // Use light.name as the key (stable ID across windows)
      const stableId = light.name || lightId;
      lights[stableId] = light.intensity;
    }

    // DEBUG: Log sent light levels
    if (DEBUG_LIGHT_SYNC) {
      const keys = Object.keys(lights);
      const entries = Object.entries(lights).slice(0, 3);
      const preview = entries.map(([id, val]) => `${id}=${val.toFixed(2)}`).join(", ");
      console.log(`[SYNC] send lights: ${keys.length}, ${preview}`);
    }

    const state: RenderState = {
      camera: cameraState,
      lights,
      timestamp: performance.now(),
    };
    if (this.getMixerTime) {
      const t = this.getMixerTime();
      if (typeof t === "number") state.mixerTime = t;
    }
    return state;
  }

  /**
   * Publish state snapshot (for handshake)
   */
  publishSnapshot(): void {
    if (!this.channel) return;
    const state = this.getRenderState();
    this.channel.postMessage({
      type: "STATE_SNAPSHOT",
      payload: state,
      senderId: this.senderId,
    });
    this.lastPublishTime = performance.now();
  }

  /**
   * Publish state update if changed (throttled)
   */
  publishIfChanged(): void {
    if (!this.channel || !this.hasSubscriber) return;

    const now = performance.now();
    if (now - this.lastPublishTime < FRAME_INTERVAL_MS) {
      return; // Throttle
    }

    const state = this.getRenderState();
    this.channel.postMessage({
      type: "STATE_UPDATE",
      payload: state,
      senderId: this.senderId,
    });
    this.lastPublishTime = now;
  }

  /**
   * Force immediate publish
   */
  publishImmediate(): void {
    if (!this.channel || !this.hasSubscriber) return;
    const state = this.getRenderState();
    this.channel.postMessage({
      type: "STATE_UPDATE",
      payload: state,
      senderId: this.senderId,
    });
    this.lastPublishTime = performance.now();
  }

  /**
   * Cleanup
   */
  destroy(): void {
    if (this.controls && this.onControlsChange) {
      this.controls.removeEventListener("change", this.onControlsChange);
      const domElement = (this as any)._domElement;
      const onPointerUp = (this as any)._onPointerUp;
      const onWheel = (this as any)._onWheel;
      if (domElement && onPointerUp) {
        domElement.removeEventListener("pointerup", onPointerUp);
      }
      if (domElement && onWheel) {
        domElement.removeEventListener("wheel", onWheel);
      }
    }
    if (this.channel) {
      this.channel.close();
    }
  }
}

/**
 * Render State Subscriber (Canvas-Only Window - Follower)
 * Subscribes to render state changes and applies them (no computation)
 */
export class RenderStateSubscriber {
  private channel: BroadcastChannel;
  private senderId: string;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls | null;
  private lights: Map<string, THREE.Light>;
  private applyCameraState: (state: CameraState) => void;
  private onMixerTime: ((t: number) => void) | null;
  private onMessage: ((event: MessageEvent) => void) | null = null;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    controls: OrbitControls | null,
    lights: Map<string, THREE.Light>,
    applyCameraState: (state: CameraState) => void,
    onMixerTime?: (t: number) => void
  ) {
    this.camera = camera;
    this.controls = controls;
    this.lights = lights;
    this.applyCameraState = applyCameraState;
    this.onMixerTime = onMixerTime ?? null;
    this.senderId = `canvas_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    try {
      this.channel = new BroadcastChannel(RENDER_STATE_CHANNEL);

      this.onMessage = (event: MessageEvent) => {
        const msg = event.data as RenderStateMessage;

        if (msg.type === "PUBLISHER_READY") this.requestState();
        if (msg.type === "STATE_SNAPSHOT" || msg.type === "STATE_UPDATE") {
          if (msg.senderId !== this.senderId) {
            this.applyRenderState(msg.payload);
          }
        }
      };

      this.channel.onmessage = this.onMessage;

      // Request initial state on load
      this.requestState();
    } catch (err) {
      console.warn("[RenderStateSubscriber] BroadcastChannel not supported:", err);
      this.channel = null as any;
    }
  }

  /**
   * Apply render state (camera + lights)
   */
  private applyRenderState(state: RenderState): void {
    // Apply camera state
    this.applyCameraState(state.camera);

    // DEBUG: Log received light levels
    if (DEBUG_LIGHT_SYNC) {
      const receivedKeys = Object.keys(state.lights);
      const receivedEntries = Object.entries(state.lights).slice(0, 3);
      const preview = receivedEntries.map(([id, val]) => `${id}=${val.toFixed(2)}`).join(", ");
      console.log(`[SYNC] recv lights: ${receivedKeys.length}, ${preview}`);
      
      // Log scene lights
      const sceneLights: Array<{ name: string; type: string; intensity: number }> = [];
      for (const [lightId, light] of this.lights) {
        sceneLights.push({
          name: light.name || lightId,
          type: light.constructor.name,
          intensity: light.intensity,
        });
      }
      console.log(`[SYNC] scene lights:`, sceneLights);
    }

    // Apply mixer time (canvas-only uses main's animation time – no local driver)
    if (typeof state.mixerTime === "number" && this.onMixerTime) {
      this.onMixerTime(state.mixerTime);
    }

    // Apply light intensities (direct assignment, no computation)
    // Match by light.name (stable ID across windows)
    for (const [receivedId, intensity] of Object.entries(state.lights)) {
      // Find light by name (preferred) or by Map key
      let light: THREE.Light | undefined;
      for (const [mapKey, mapLight] of this.lights) {
        if (mapLight.name === receivedId || mapKey === receivedId) {
          light = mapLight;
          break;
        }
      }
      
      if (light) {
        light.intensity = Math.max(0, Math.min(1.5, intensity)); // Clamp 0..LIGHT_MAX
      } else if (DEBUG_LIGHT_SYNC) {
        console.warn(`[SYNC] light not found: ${receivedId}`);
      }
    }
  }

  /**
   * Request current state from editor window
   */
  requestState(): void {
    if (!this.channel) return;
    this.channel.postMessage({
      type: "REQUEST_STATE",
      senderId: this.senderId,
    });
  }

  /**
   * Cleanup
   */
  destroy(): void {
    if (this.channel) {
      this.channel.close();
    }
  }
}
