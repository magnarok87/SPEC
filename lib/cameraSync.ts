/**
 * Camera Synchronization Module
 * 
 * Syncs camera state between editor window (authority) and canvas-only window (follower).
 * Uses BroadcastChannel for cross-window communication.
 */

import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

export type CameraState = {
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  target: { x: number; y: number; z: number };
  fov: number;
  near: number;
  far: number;
  zoom: number;
  projectionType: "perspective" | "orthographic";
  timestamp: number;
  dampingEnabled?: boolean;
  dampingFactor?: number;
};

export type CameraSyncMessage = 
  | { type: "CAMERA_STATE"; state: CameraState; senderId: string }
  | { type: "REQUEST_CAMERA_STATE"; senderId: string };

const CAMERA_SYNC_CHANNEL = "spec_camera_sync";
const POSITION_EPSILON = 1e-4;
const QUATERNION_EPSILON = 1e-4;
const TARGET_EPSILON = 1e-4;
const FOV_EPSILON = 0.1;
const MAX_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / MAX_FPS;

/**
 * Get current camera state from camera and controls
 */
export function getCameraState(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  controls: OrbitControls | null
): CameraState {
  const isPerspective = camera instanceof THREE.PerspectiveCamera;
  
  return {
    position: {
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
    },
    quaternion: {
      x: camera.quaternion.x,
      y: camera.quaternion.y,
      z: camera.quaternion.z,
      w: camera.quaternion.w,
    },
    target: controls
      ? {
          x: controls.target.x,
          y: controls.target.y,
          z: controls.target.z,
        }
      : { x: 0, y: 0, z: 0 },
    fov: isPerspective ? camera.fov : 0,
    near: camera.near,
    far: camera.far,
    zoom: camera.zoom,
    projectionType: isPerspective ? "perspective" : "orthographic",
    timestamp: performance.now(),
    dampingEnabled: controls?.enableDamping ?? false,
    dampingFactor: controls?.dampingFactor ?? 0,
  };
}

/**
 * Apply camera state to camera and controls
 */
export function applyCameraState(
  state: CameraState,
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  controls: OrbitControls | null
): void {
  // Apply position
  camera.position.set(state.position.x, state.position.y, state.position.z);
  
  // Apply rotation (quaternion)
  camera.quaternion.set(
    state.quaternion.x,
    state.quaternion.y,
    state.quaternion.z,
    state.quaternion.w
  );
  
  // Apply projection parameters
  if (camera instanceof THREE.PerspectiveCamera && state.projectionType === "perspective") {
    camera.fov = state.fov;
  }
  camera.near = state.near;
  camera.far = state.far;
  camera.zoom = state.zoom;
  camera.updateProjectionMatrix();
  
  // Apply controls target
  if (controls) {
    controls.target.set(state.target.x, state.target.y, state.target.z);
    controls.update();
  }
}

/**
 * Check if camera state has changed meaningfully
 */
export function hasCameraChanged(
  prev: CameraState | null,
  current: CameraState
): boolean {
  if (!prev) return true;
  
  // Check position
  const posDelta = Math.sqrt(
    Math.pow(current.position.x - prev.position.x, 2) +
    Math.pow(current.position.y - prev.position.y, 2) +
    Math.pow(current.position.z - prev.position.z, 2)
  );
  if (posDelta > POSITION_EPSILON) return true;
  
  // Check quaternion (dot product)
  const q1 = new THREE.Quaternion(
    prev.quaternion.x,
    prev.quaternion.y,
    prev.quaternion.z,
    prev.quaternion.w
  );
  const q2 = new THREE.Quaternion(
    current.quaternion.x,
    current.quaternion.y,
    current.quaternion.z,
    current.quaternion.w
  );
  const dot = Math.abs(q1.dot(q2));
  if (dot < 1.0 - QUATERNION_EPSILON) return true;
  
  // Check target
  const targetDelta = Math.sqrt(
    Math.pow(current.target.x - prev.target.x, 2) +
    Math.pow(current.target.y - prev.target.y, 2) +
    Math.pow(current.target.z - prev.target.z, 2)
  );
  if (targetDelta > TARGET_EPSILON) return true;
  
  // Check FOV (for perspective cameras)
  if (current.projectionType === "perspective" && prev.projectionType === "perspective") {
    if (Math.abs(current.fov - prev.fov) > FOV_EPSILON) return true;
  }
  
  // Check zoom
  if (Math.abs(current.zoom - prev.zoom) > 0.001) return true;
  
  return false;
}

/**
 * Camera Publisher (Editor Window - Authority)
 * Publishes camera state changes to canvas-only windows
 */
export class CameraPublisher {
  private channel: BroadcastChannel;
  private senderId: string;
  private lastState: CameraState | null = null;
  private lastPublishTime: number = 0;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls | null;
  private onControlsChange: (() => void) | null = null;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    controls: OrbitControls | null
  ) {
    this.camera = camera;
    this.controls = controls;
    this.senderId = `editor_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    try {
      this.channel = new BroadcastChannel(CAMERA_SYNC_CHANNEL);
      
      // Listen for camera state requests
      this.channel.onmessage = (event) => {
        const msg = event.data as CameraSyncMessage;
        if (msg.type === "REQUEST_CAMERA_STATE" && msg.senderId !== this.senderId) {
          // Immediately send current camera state
          const state = getCameraState(this.camera, this.controls);
          this.channel.postMessage({
            type: "CAMERA_STATE",
            state,
            senderId: this.senderId,
          });
        }
      };
      
      // Listen for controls change events
      if (controls) {
        this.onControlsChange = () => {
          this.publishIfChanged();
        };
        
        // Listen to controls change event (fires on every update)
        controls.addEventListener("change", this.onControlsChange);
        
        // Also listen to pointerup and wheel for immediate sync
        const domElement = (controls as any).domElement;
        if (domElement) {
          const onPointerUp = () => {
            // Immediate sync on pointer release
            this.publishImmediate();
          };
          const onWheel = () => {
            // Immediate sync on zoom
            this.publishImmediate();
          };
          
          domElement.addEventListener("pointerup", onPointerUp);
          domElement.addEventListener("wheel", onWheel);
          
          // Store cleanup functions
          (this as any)._onPointerUp = onPointerUp;
          (this as any)._onWheel = onWheel;
          (this as any)._domElement = domElement;
        }
      }
    } catch (err) {
      console.warn("[CameraPublisher] BroadcastChannel not supported:", err);
      // Create a dummy channel that does nothing
      this.channel = null as any;
    }
  }

  /**
   * Publish camera state if it has changed meaningfully
   * Should be called from animation loop or on controls change
   */
  publishIfChanged(): void {
    if (!this.channel) return;
    
    const now = performance.now();
    const state = getCameraState(this.camera, this.controls);
    
    // Throttle to max 30 fps
    if (now - this.lastPublishTime < FRAME_INTERVAL_MS && this.lastState !== null) {
      // Still check if changed, but only publish if significant change
      if (!hasCameraChanged(this.lastState, state)) {
        return;
      }
    }
    
    // Check if state changed meaningfully
    if (hasCameraChanged(this.lastState, state)) {
      this.channel.postMessage({
        type: "CAMERA_STATE",
        state,
        senderId: this.senderId,
      });
      this.lastState = state;
      this.lastPublishTime = now;
    }
  }

  /**
   * Force immediate publish (e.g., on controls end)
   */
  publishImmediate(): void {
    if (!this.channel) return;
    const state = getCameraState(this.camera, this.controls);
    this.channel.postMessage({
      type: "CAMERA_STATE",
      state,
      senderId: this.senderId,
    });
    this.lastState = state;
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
 * Camera Subscriber (Canvas-Only Window - Follower)
 * Subscribes to camera state changes and applies them
 */
export class CameraSubscriber {
  private channel: BroadcastChannel;
  private senderId: string;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls | null;
  private onMessage: ((event: MessageEvent) => void) | null = null;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    controls: OrbitControls | null
  ) {
    this.camera = camera;
    this.controls = controls;
    this.senderId = `canvas_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    try {
      this.channel = new BroadcastChannel(CAMERA_SYNC_CHANNEL);
      
      this.onMessage = (event: MessageEvent) => {
        const msg = event.data as CameraSyncMessage;
        
        if (msg.type === "CAMERA_STATE" && msg.senderId !== this.senderId) {
          // Apply camera state immediately (locked, no smoothing)
          applyCameraState(msg.state, this.camera, this.controls);
        }
      };
      
      this.channel.onmessage = this.onMessage;
      
      // Request initial camera state
      this.requestCameraState();
    } catch (err) {
      console.warn("[CameraSubscriber] BroadcastChannel not supported:", err);
      this.channel = null as any;
    }
  }

  /**
   * Request current camera state from editor window
   */
  requestCameraState(): void {
    if (!this.channel) return;
    this.channel.postMessage({
      type: "REQUEST_CAMERA_STATE",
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
