import * as THREE from "three";

// ============================================================================
// TYPES
// ============================================================================

export interface WiggleParams {
  wigglePct?: number; // Wiggle strength 0..100 (0=off, 50=median, 100=2x median)
  // Legacy params (kept for backward compatibility, but not used in new UI)
  sensitivity?: number;
  smoothness?: number;
  maxOffset?: number;
  reactivity?: number;
}

export interface WiggleUpdateOptions {
  mode?: "REST" | "ANIM"; // Mode for baseline handling
}

export interface WiggleController {
  attach(options: {
    skeleton: THREE.Skeleton;
    boneNames: [string, string]; // [breastL, breastR]
    parentName: string; // ORG-spine003
    buttBoneNames?: [string, string]; // [but_left, but_right] (optional)
    buttParentName?: string; // torso (optional)
  }): void;
  setEnabled(enabled: boolean): void;
  setParams(params: WiggleParams): void;
  update(dt: number, options?: WiggleUpdateOptions): void;
  resetHard(): void;
  dispose(): void;
}

// ============================================================================
// WIGGLE CONTROLLER IMPLEMENTATION (Baseline-relative WiggleSpring-style)
// ============================================================================

// ============================================================================
// MEDIAN DEFAULTS (50% - center of slider range)
// ============================================================================
const REACTIVITY_MEDIAN = 0.15;
const SENSITIVITY_MEDIAN = 0.060;
const SMOOTHNESS_MEDIAN = 0.90;
const MAX_OFFSET_MEDIAN = 0.075; // meters (increased by 50% from 0.05)

// Legacy defaults (for backward compatibility)
const DEFAULT_SENSITIVITY = SENSITIVITY_MEDIAN;
const DEFAULT_SMOOTHNESS = SMOOTHNESS_MEDIAN;
const DEFAULT_MAX_OFFSET = MAX_OFFSET_MEDIAN;
const DEFAULT_REACTIVITY = REACTIVITY_MEDIAN;

// ============================================================================
// PARAMETER MAPPING: Percent [-100..+100] → Actual Value
// ============================================================================

/**
 * Maps percent slider value [-100..+100] to actual reactivity [0..0.30]
 * Median (0%) = 0.15
 */
export function mapReactivityFromPercent(pct: number): number {
  const pct01 = Math.max(-1, Math.min(1, pct / 100)); // Clamp to [-1, +1]
  return Math.max(0, Math.min(1, REACTIVITY_MEDIAN * (1 + pct01)));
}

/**
 * Maps percent slider value [-100..+100] to actual sensitivity [0..0.12]
 * Median (0%) = 0.060
 */
export function mapSensitivityFromPercent(pct: number): number {
  const pct01 = Math.max(-1, Math.min(1, pct / 100)); // Clamp to [-1, +1]
  return Math.max(0, SENSITIVITY_MEDIAN * (1 + pct01));
}

/**
 * Maps percent slider value [-100..+100] to actual smoothness [0.80..1.00]
 * Median (0%) = 0.90
 */
export function mapSmoothnessFromPercent(pct: number): number {
  const pct01 = Math.max(-1, Math.min(1, pct / 100)); // Clamp to [-1, +1]
  const smoothMin = Math.max(0, SMOOTHNESS_MEDIAN - (1 - SMOOTHNESS_MEDIAN)); // 0.80
  const smoothMax = Math.min(1, SMOOTHNESS_MEDIAN + (1 - SMOOTHNESS_MEDIAN)); // 1.00
  const t = (pct01 + 1) / 2; // Map [-1, +1] to [0, 1]
  return smoothMin + (smoothMax - smoothMin) * t; // Linear interpolation
}

/**
 * Maps percent slider value [-100..+100] to actual maxOffset [0.005..0.10] meters
 * Median (0%) = 0.05
 */
export function mapMaxOffsetFromPercent(pct: number): number {
  const pct01 = Math.max(-1, Math.min(1, pct / 100)); // Clamp to [-1, +1]
  const min = MAX_OFFSET_MEDIAN * 0.1; // 0.005 m
  const max = MAX_OFFSET_MEDIAN * 2.0; // 0.10 m
  const t = (pct01 + 1) / 2; // Map [-1, +1] to [0, 1]
  return min + (max - min) * t; // Linear interpolation
}

// ============================================================================
// INVERSE MAPPING: Actual Value → Percent [-100..+100]
// ============================================================================

/**
 * Maps actual reactivity [0..0.30] to percent slider value [-100..+100]
 */
export function mapReactivityToPercent(reactivity: number): number {
  if (reactivity <= 0) return -100;
  const pct01 = (reactivity / REACTIVITY_MEDIAN) - 1;
  return Math.max(-100, Math.min(100, pct01 * 100));
}

/**
 * Maps actual sensitivity [0..0.12] to percent slider value [-100..+100]
 */
export function mapSensitivityToPercent(sensitivity: number): number {
  if (sensitivity <= 0) return -100;
  const pct01 = (sensitivity / SENSITIVITY_MEDIAN) - 1;
  return Math.max(-100, Math.min(100, pct01 * 100));
}

/**
 * Maps actual smoothness [0.80..1.00] to percent slider value [-100..+100]
 */
export function mapSmoothnessToPercent(smoothness: number): number {
  const smoothMin = Math.max(0, SMOOTHNESS_MEDIAN - (1 - SMOOTHNESS_MEDIAN)); // 0.80
  const smoothMax = Math.min(1, SMOOTHNESS_MEDIAN + (1 - SMOOTHNESS_MEDIAN)); // 1.00
  if (smoothness <= smoothMin) return -100;
  if (smoothness >= smoothMax) return 100;
  const t = (smoothness - smoothMin) / (smoothMax - smoothMin); // [0, 1]
  const pct01 = t * 2 - 1; // [0, 1] → [-1, +1]
  return pct01 * 100;
}

/**
 * Maps actual maxOffset [0.005..0.10] to percent slider value [-100..+100]
 */
export function mapMaxOffsetToPercent(maxOffset: number): number {
  const min = MAX_OFFSET_MEDIAN * 0.1; // 0.005 m
  const max = MAX_OFFSET_MEDIAN * 2.0; // 0.10 m
  if (maxOffset <= min) return -100;
  if (maxOffset >= max) return 100;
  const t = (maxOffset - min) / (max - min); // [0, 1]
  const pct01 = t * 2 - 1; // [0, 1] → [-1, +1]
  return pct01 * 100;
}

// ============================================================================
// SPRING PARAMETERS
// ============================================================================

// Spring parameters derived from reactivity
// reactivity=0 → low stiffness, high damping (soft)
// reactivity=0.30 → high stiffness, low damping (snappy/punchy)
function getSpringParams(reactivity: number): { stiffness: number; damping: number } {
  // Map reactivity [0..0.30] to spring params
  const reactivityNorm = Math.max(0, Math.min(1, reactivity / 0.30)); // Normalize to [0, 1]
  const stiffness = 40 + reactivityNorm * 140; // Range: 40-180
  const damping = 0.85 - reactivityNorm * 0.3; // Range: 0.85-0.55
  return { stiffness, damping };
}

export function createWiggleController(options?: WiggleParams): WiggleController {
  // State
  let enabled = true; // Always enabled - 0% wigglePct = no effect, not disabled
  let wigglePct = options?.wigglePct ?? 50; // Default 50% (median)
  
  // Hardcoded median values (not exposed in UI)
  const reactivity = REACTIVITY_MEDIAN; // 0.15
  const smoothness = SMOOTHNESS_MEDIAN; // 0.90
  const maxOffsetMedian = MAX_OFFSET_MEDIAN; // 0.05 m
  const sensitivityMedian = SENSITIVITY_MEDIAN; // 0.060
  
  // Legacy params (for backward compatibility)
  let sensitivity = options?.sensitivity ?? sensitivityMedian;
  let maxOffset = options?.maxOffset ?? maxOffsetMedian;
  
  // Bone references (breast)
  let boneL: THREE.Bone | null = null;
  let boneR: THREE.Bone | null = null;
  let parentBone: THREE.Bone | null = null;
  
  // Bone references (butt)
  let butLeft: THREE.Bone | null = null;
  let butRight: THREE.Bone | null = null;
  let butParentBone: THREE.Bone | null = null;
  
  // Rest base (for OFF reset only) - breast
  const restBaseLocalPosL = new THREE.Vector3();
  const restBaseLocalPosR = new THREE.Vector3();
  const restBaseLocalQuatL = new THREE.Quaternion();
  const restBaseLocalQuatR = new THREE.Quaternion();
  
  // Rest base (for OFF reset only) - butt
  const restBaseLocalPosButLeft = new THREE.Vector3();
  const restBaseLocalPosButRight = new THREE.Vector3();
  const restBaseLocalQuatButLeft = new THREE.Quaternion();
  const restBaseLocalQuatButRight = new THREE.Quaternion();
  
  // Spring state per side - breast
  const currentOffsetLocalL = new THREE.Vector3(0, 0, 0);
  const currentOffsetLocalR = new THREE.Vector3(0, 0, 0);
  const velocityLocalL = new THREE.Vector3(0, 0, 0);
  const velocityLocalR = new THREE.Vector3(0, 0, 0);
  
  // Spring state per side - butt
  const currentOffsetLocalButLeft = new THREE.Vector3(0, 0, 0);
  const currentOffsetLocalButRight = new THREE.Vector3(0, 0, 0);
  const velocityLocalButLeft = new THREE.Vector3(0, 0, 0);
  const velocityLocalButRight = new THREE.Vector3(0, 0, 0);
  
  // Last applied offset (for undo/restore to clean anim pose) - breast
  const lastAppliedOffsetLocalL = new THREE.Vector3(0, 0, 0);
  const lastAppliedOffsetLocalR = new THREE.Vector3(0, 0, 0);
  
  // Last applied offset (for undo/restore to clean anim pose) - butt
  const lastAppliedOffsetLocalButLeft = new THREE.Vector3(0, 0, 0);
  const lastAppliedOffsetLocalButRight = new THREE.Vector3(0, 0, 0);
  
  // Parent motion tracking (breast)
  const prevParentWorldPos = new THREE.Vector3();
  let prevParentVelMag = 0;
  let hasPrevFrame = false;
  
  // Parent motion tracking (butt)
  const prevButParentWorldPos = new THREE.Vector3();
  let prevButParentVelMag = 0;
  let hasButPrevFrame = false;
  
  // Temp vectors (breast)
  const tempParentWorldPos = new THREE.Vector3();
  const tempParentWorldVel = new THREE.Vector3();
  const tempParentLocalVel = new THREE.Vector3();
  const tempTargetOffsetLocalL = new THREE.Vector3();
  const tempTargetOffsetLocalR = new THREE.Vector3();
  const tempParentInvQuat = new THREE.Quaternion();
  
  // Temp vectors (butt)
  const tempButParentWorldPos = new THREE.Vector3();
  const tempButParentWorldVel = new THREE.Vector3();
  const tempButParentLocalVel = new THREE.Vector3();
  const tempTargetOffsetLocalButLeft = new THREE.Vector3();
  const tempTargetOffsetLocalButRight = new THREE.Vector3();
  const tempButParentInvQuat = new THREE.Quaternion();
  
  let frameCount = 0;
  
  // ============================================================================
  // PUBLIC API
  // ============================================================================
  
  function attach(options: {
    skeleton: THREE.Skeleton;
    boneNames: [string, string];
    parentName: string;
    buttBoneNames?: [string, string];
    buttParentName?: string;
  }): void {
    const { skeleton, boneNames, parentName, buttBoneNames, buttParentName } = options;
    
    // Find breast bones
    boneL = skeleton.getBoneByName(boneNames[0]) || null;
    boneR = skeleton.getBoneByName(boneNames[1]) || null;
    parentBone = skeleton.getBoneByName(parentName) || null;
    
    if (!boneL || !boneR) {
      console.warn('[Wiggle] Breast bones not found:', {
        boneL: boneNames[0],
        boneR: boneNames[1],
        foundL: !!boneL,
        foundR: !!boneR,
      });
      return;
    }
    
    if (!parentBone) {
      console.warn('[Wiggle] Breast parent bone not found:', parentName);
    }
    
    // Find butt bones (optional)
    if (buttBoneNames && buttParentName) {
      butLeft = skeleton.getBoneByName(buttBoneNames[0]) || null;
      butRight = skeleton.getBoneByName(buttBoneNames[1]) || null;
      butParentBone = skeleton.getBoneByName(buttParentName) || null;
      
      if (!butLeft || !butRight) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Butt bones not found (will skip):', {
            butLeft: buttBoneNames[0],
            butRight: buttBoneNames[1],
            foundButLeft: !!butLeft,
            foundButRight: !!butRight,
          });
        }
        // Don't return - continue with breast bones only
        butLeft = null;
        butRight = null;
        butParentBone = null;
      } else if (!butParentBone) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Butt parent bone not found (will skip):', buttParentName);
        }
        butLeft = null;
        butRight = null;
        butParentBone = null;
      } else {
        // Snapshot rest base for butt bones
        restBaseLocalPosButLeft.copy(butLeft.position);
        restBaseLocalPosButRight.copy(butRight.position);
        restBaseLocalQuatButLeft.copy(butLeft.quaternion);
        restBaseLocalQuatButRight.copy(butRight.quaternion);
      }
    }
    
    // Snapshot rest base (for OFF reset only) - breast
    restBaseLocalPosL.copy(boneL.position);
    restBaseLocalPosR.copy(boneR.position);
    restBaseLocalQuatL.copy(boneL.quaternion);
    restBaseLocalQuatR.copy(boneR.quaternion);
    
    // Reset state
    currentOffsetLocalL.set(0, 0, 0);
    currentOffsetLocalR.set(0, 0, 0);
    velocityLocalL.set(0, 0, 0);
    velocityLocalR.set(0, 0, 0);
    lastAppliedOffsetLocalL.set(0, 0, 0);
    lastAppliedOffsetLocalR.set(0, 0, 0);
    prevParentVelMag = 0;
    hasPrevFrame = false;
    frameCount = 0;
    
    if (process.env.NODE_ENV !== 'production') {
      console.log('[Wiggle] ✅ Attached:', {
        breastL: boneL.name,
        breastR: boneR.name,
        breastParent: parentBone?.name || 'null',
        butLeft: butLeft?.name || 'not found',
        butRight: butRight?.name || 'not found',
        butParent: butParentBone?.name || 'not found',
      });
    }
  }
  
  function setEnabled(newEnabled: boolean): void {
    if (enabled === newEnabled) return;
    
    enabled = newEnabled;
    
    if (!enabled) {
      // OFF: Hard reset to rest base
      resetHard();
    }
    
    if (process.env.NODE_ENV !== 'production') {
      console.log('[Wiggle] setEnabled:', enabled);
    }
  }
  
  function setParams(params: WiggleParams): void {
    // New UI: single wigglePct slider (0..100)
    if (params.wigglePct !== undefined) {
      wigglePct = Math.max(0, Math.min(100, params.wigglePct));
    }
    
    // Legacy params (for backward compatibility)
    if (params.sensitivity !== undefined) sensitivity = params.sensitivity;
    if (params.maxOffset !== undefined) maxOffset = params.maxOffset;
  }
  
  // Helper: Map wigglePct (0..100) to effectiveSensitivity
  // 0% → 0, 50% → median (0.060), 100% → 2x median (0.120)
  function getEffectiveSensitivity(): number {
    const t = wigglePct / 100; // 0..1
    if (t <= 0.5) {
      // 0..50%: linear from 0 to median
      return sensitivityMedian * (t / 0.5);
    } else {
      // 50..100%: linear from median to 2x median
      return sensitivityMedian * (1 + (t - 0.5) / 0.5);
    }
  }
  
  // Helper: Map wigglePct (0..100) to effectiveMaxOffset
  // Scales maxOffset with t so 0% = no wiggle at all
  function getEffectiveMaxOffset(): number {
    const t = wigglePct / 100; // 0..1
    return maxOffsetMedian * t;
  }
  
  function resetHard(): void {
    // First: undo last applied offset to restore clean anim pose - breast
    if (boneL && boneR && (lastAppliedOffsetLocalL.length() > 0.0001 || lastAppliedOffsetLocalR.length() > 0.0001)) {
      try {
        boneL.position.sub(lastAppliedOffsetLocalL);
        boneR.position.sub(lastAppliedOffsetLocalR);
      } catch (e) {
        // Ignore
      }
    }
    
    // First: undo last applied offset to restore clean anim pose - butt
    if (butLeft && butRight && (lastAppliedOffsetLocalButLeft.length() > 0.0001 || lastAppliedOffsetLocalButRight.length() > 0.0001)) {
      try {
        butLeft.position.sub(lastAppliedOffsetLocalButLeft);
        butRight.position.sub(lastAppliedOffsetLocalButRight);
      } catch (e) {
        // Ignore
      }
    }
    
    // Reset spring state - breast
    currentOffsetLocalL.set(0, 0, 0);
    currentOffsetLocalR.set(0, 0, 0);
    velocityLocalL.set(0, 0, 0);
    velocityLocalR.set(0, 0, 0);
    lastAppliedOffsetLocalL.set(0, 0, 0);
    lastAppliedOffsetLocalR.set(0, 0, 0);
    prevParentVelMag = 0;
    hasPrevFrame = false;
    
    // Reset spring state - butt
    currentOffsetLocalButLeft.set(0, 0, 0);
    currentOffsetLocalButRight.set(0, 0, 0);
    velocityLocalButLeft.set(0, 0, 0);
    velocityLocalButRight.set(0, 0, 0);
    lastAppliedOffsetLocalButLeft.set(0, 0, 0);
    lastAppliedOffsetLocalButRight.set(0, 0, 0);
    prevButParentVelMag = 0;
    hasButPrevFrame = false;
    
    // Hard reset bones to rest base - breast
    if (boneL && boneR) {
      try {
        boneL.position.copy(restBaseLocalPosL);
        boneL.quaternion.copy(restBaseLocalQuatL);
        boneR.position.copy(restBaseLocalPosR);
        boneR.quaternion.copy(restBaseLocalQuatR);
      } catch (e) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Error in resetHard (breast):', e);
        }
      }
    }
    
    // Hard reset bones to rest base - butt
    if (butLeft && butRight) {
      try {
        butLeft.position.copy(restBaseLocalPosButLeft);
        butLeft.quaternion.copy(restBaseLocalQuatButLeft);
        butRight.position.copy(restBaseLocalPosButRight);
        butRight.quaternion.copy(restBaseLocalQuatButRight);
      } catch (e) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Error in resetHard (butt):', e);
        }
      }
    }
  }
  
  function dispose(): void {
    setEnabled(false);
    boneL = null;
    boneR = null;
    parentBone = null;
    butLeft = null;
    butRight = null;
    butParentBone = null;
  }
  
  function update(dt: number, updateOptions?: WiggleUpdateOptions): void {
    try {
      // Guards
      if (!enabled || !boneL || !boneR) {
        return;
      }
      
      if (!Number.isFinite(dt) || dt <= 0 || dt > 1) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Invalid dt:', dt);
        }
        return;
      }
      
      const dtStable = Math.max(1 / 120, Math.min(dt, 1 / 30));
      const mode = updateOptions?.mode || "ANIM";
      const isRest = mode === "REST";
      
      // ========================================================================
      // PRE-WIGGLE RESTORE: Undo last frame's offset to get clean anim pose
      // ========================================================================
      // This prevents feedback-loop: we restore bone to "clean" anim pose before snapshot
      
      // Breast bones
      if (lastAppliedOffsetLocalL.length() > 0.0001 || lastAppliedOffsetLocalR.length() > 0.0001) {
        try {
          boneL.position.sub(lastAppliedOffsetLocalL);
          boneR.position.sub(lastAppliedOffsetLocalR);
        } catch (e) {
          if (process.env.NODE_ENV !== 'production') {
            console.warn('[Wiggle] Error undoing last offset (breast):', e);
          }
        }
      }
      
      // Butt bones
      if (butLeft && butRight && (lastAppliedOffsetLocalButLeft.length() > 0.0001 || lastAppliedOffsetLocalButRight.length() > 0.0001)) {
        try {
          butLeft.position.sub(lastAppliedOffsetLocalButLeft);
          butRight.position.sub(lastAppliedOffsetLocalButRight);
        } catch (e) {
          if (process.env.NODE_ENV !== 'production') {
            console.warn('[Wiggle] Error undoing last offset (butt):', e);
          }
        }
      }
      
      // ========================================================================
      // READ ANIM BASE (clean animation output, after undo)
      // ========================================================================
      // This is the clean bone position AFTER mixer.update + skeleton.update
      // (with previous wiggle offset removed)
      // We always work relative to this (never restBase when enabled)
      
      // Breast bones
      const animPoseLocalPosL = boneL.position.clone();
      const animPoseLocalPosR = boneR.position.clone();
      const animPoseLocalQuatL = boneL.quaternion.clone();
      const animPoseLocalQuatR = boneR.quaternion.clone();
      
      // Butt bones
      const animPoseLocalPosButLeft = butLeft ? butLeft.position.clone() : new THREE.Vector3();
      const animPoseLocalPosButRight = butRight ? butRight.position.clone() : new THREE.Vector3();
      const animPoseLocalQuatButLeft = butLeft ? butLeft.quaternion.clone() : new THREE.Quaternion();
      const animPoseLocalQuatButRight = butRight ? butRight.quaternion.clone() : new THREE.Quaternion();
    
    // ========================================================================
      // MEASURE PARENT MOTION (for drive)
    // ========================================================================
      let parentVelMag = 0;
      
      if (isRest || !parentBone) {
        // REST mode or no parent: no motion
        parentVelMag = 0;
        tempTargetOffsetLocalL.set(0, 0, 0);
        tempTargetOffsetLocalR.set(0, 0, 0);
      } else if (hasPrevFrame) {
        // ANIM mode: measure parent world velocity
        parentBone.getWorldPosition(tempParentWorldPos);
        tempParentWorldVel.subVectors(tempParentWorldPos, prevParentWorldPos).divideScalar(dtStable);
        parentVelMag = tempParentWorldVel.length();
        
        // Convert parent world velocity to parent-local space
        if (parentBone.parent) {
          const parentParent = parentBone.parent;
          parentParent.updateMatrixWorld(true);
          tempParentInvQuat.setFromRotationMatrix(parentParent.matrixWorld).invert();
          tempParentLocalVel.copy(tempParentWorldVel).applyQuaternion(tempParentInvQuat);
        } else {
          tempParentLocalVel.copy(tempParentWorldVel);
        }
        
        // Get effective sensitivity from wigglePct (0..100)
        const effectiveSensitivity = getEffectiveSensitivity();
        const effectiveMaxOffset = getEffectiveMaxOffset();
        
        // Create target offset from parent velocity (inverted for inertial lag)
        // Weight axes: X=20%, Y=60%, Z=100% (most visible)
        tempTargetOffsetLocalL.set(
          tempParentLocalVel.x * -effectiveSensitivity * 0.2,
          tempParentLocalVel.y * -effectiveSensitivity * 0.6,
          tempParentLocalVel.z * -effectiveSensitivity * 1.0
        );
        
        // R-side: mirror only X
        tempTargetOffsetLocalR.set(
          -tempTargetOffsetLocalL.x,
          tempTargetOffsetLocalL.y,
          tempTargetOffsetLocalL.z
        );
        
        // Impact boost: add transient on velocity spikes (for more "kick" on fast moves)
        const velDelta = Math.max(0, parentVelMag - prevParentVelMag);
        if (velDelta > 0.01 && parentVelMag > 0.001) { // Only on significant spikes
          const boostDirection = tempParentLocalVel.clone().normalize();
          const boostAmount = velDelta * (effectiveSensitivity * 0.6);
          const boostL = boostDirection.clone().multiplyScalar(-boostAmount);
          const boostR = boostDirection.clone().multiplyScalar(-boostAmount);
          // Mirror X for R-side
          boostR.x *= -1;
          tempTargetOffsetLocalL.add(boostL);
          tempTargetOffsetLocalR.add(boostR);
        }
        prevParentVelMag = parentVelMag;
        
        // Per-axis clamps (different limits per axis for penetration safety)
        // Use effectiveMaxOffset (scaled by wigglePct)
        const xClamp = effectiveMaxOffset * 0.35; // X: 35% (sideways - less)
        const yClamp = effectiveMaxOffset * 0.75; // Y: 75% (up/down - moderate)
        const zClamp = effectiveMaxOffset * 0.7;  // Z: 70% (forward/back - most visible, but prevent penetration)
        
        tempTargetOffsetLocalL.x = Math.max(-xClamp, Math.min(xClamp, tempTargetOffsetLocalL.x));
        tempTargetOffsetLocalL.y = Math.max(-yClamp, Math.min(yClamp, tempTargetOffsetLocalL.y));
        tempTargetOffsetLocalL.z = Math.max(-zClamp, Math.min(zClamp, tempTargetOffsetLocalL.z));
        tempTargetOffsetLocalR.x = Math.max(-xClamp, Math.min(xClamp, tempTargetOffsetLocalR.x));
        tempTargetOffsetLocalR.y = Math.max(-yClamp, Math.min(yClamp, tempTargetOffsetLocalR.y));
        tempTargetOffsetLocalR.z = Math.max(-zClamp, Math.min(zClamp, tempTargetOffsetLocalR.z));
      } else {
        // First frame: initialize
        hasPrevFrame = true;
        tempTargetOffsetLocalL.set(0, 0, 0);
        tempTargetOffsetLocalR.set(0, 0, 0);
      }
      
      // Store parent world pos for next frame - breast
      if (parentBone && !isRest) {
        prevParentWorldPos.copy(tempParentWorldPos);
      }
    
    // ========================================================================
      // MEASURE BUTT PARENT MOTION (for drive) - same logic as breast
    // ========================================================================
      let butParentVelMag = 0;
      
      if (butLeft && butRight && butParentBone) {
        if (isRest) {
          // REST mode: no motion
          butParentVelMag = 0;
          tempTargetOffsetLocalButLeft.set(0, 0, 0);
          tempTargetOffsetLocalButRight.set(0, 0, 0);
        } else if (hasButPrevFrame) {
          // ANIM mode: measure butt parent world velocity
          butParentBone.getWorldPosition(tempButParentWorldPos);
          tempButParentWorldVel.subVectors(tempButParentWorldPos, prevButParentWorldPos).divideScalar(dtStable);
          butParentVelMag = tempButParentWorldVel.length();
          
          // Convert parent world velocity to parent-local space
          if (butParentBone.parent) {
            const butParentParent = butParentBone.parent;
            butParentParent.updateMatrixWorld(true);
            tempButParentInvQuat.setFromRotationMatrix(butParentParent.matrixWorld).invert();
            tempButParentLocalVel.copy(tempButParentWorldVel).applyQuaternion(tempButParentInvQuat);
          } else {
            tempButParentLocalVel.copy(tempButParentWorldVel);
          }
          
          // Get effective sensitivity from wigglePct (same as breast)
          const effectiveSensitivity = getEffectiveSensitivity();
          const effectiveMaxOffset = getEffectiveMaxOffset();
          
          // Create target offset from parent velocity (inverted for inertial lag)
          // Weight axes: X=20%, Y=60%, Z=100% (most visible) - same as breast
          tempTargetOffsetLocalButLeft.set(
            tempButParentLocalVel.x * -effectiveSensitivity * 0.2,
            tempButParentLocalVel.y * -effectiveSensitivity * 0.6,
            tempButParentLocalVel.z * -effectiveSensitivity * 1.0
          );
          
          // R-side: mirror only X
          tempTargetOffsetLocalButRight.set(
            -tempTargetOffsetLocalButLeft.x,
            tempTargetOffsetLocalButLeft.y,
            tempTargetOffsetLocalButLeft.z
          );
          
          // Impact boost: add transient on velocity spikes (same as breast)
          const butVelDelta = Math.max(0, butParentVelMag - prevButParentVelMag);
          if (butVelDelta > 0.01 && butParentVelMag > 0.001) {
            const boostDirection = tempButParentLocalVel.clone().normalize();
            const boostAmount = butVelDelta * (effectiveSensitivity * 0.6);
            const boostButLeft = boostDirection.clone().multiplyScalar(-boostAmount);
            const boostButRight = boostDirection.clone().multiplyScalar(-boostAmount);
            // Mirror X for R-side
            boostButRight.x *= -1;
            tempTargetOffsetLocalButLeft.add(boostButLeft);
            tempTargetOffsetLocalButRight.add(boostButRight);
          }
          prevButParentVelMag = butParentVelMag;
          
          // Per-axis clamps (same as breast)
          const xClamp = effectiveMaxOffset * 0.35;
          const yClamp = effectiveMaxOffset * 0.75;
          const zClamp = effectiveMaxOffset * 0.7;
          
          tempTargetOffsetLocalButLeft.x = Math.max(-xClamp, Math.min(xClamp, tempTargetOffsetLocalButLeft.x));
          tempTargetOffsetLocalButLeft.y = Math.max(-yClamp, Math.min(yClamp, tempTargetOffsetLocalButLeft.y));
          tempTargetOffsetLocalButLeft.z = Math.max(-zClamp, Math.min(zClamp, tempTargetOffsetLocalButLeft.z));
          tempTargetOffsetLocalButRight.x = Math.max(-xClamp, Math.min(xClamp, tempTargetOffsetLocalButRight.x));
          tempTargetOffsetLocalButRight.y = Math.max(-yClamp, Math.min(yClamp, tempTargetOffsetLocalButRight.y));
          tempTargetOffsetLocalButRight.z = Math.max(-zClamp, Math.min(zClamp, tempTargetOffsetLocalButRight.z));
        } else {
          // First frame: initialize
          hasButPrevFrame = true;
          tempTargetOffsetLocalButLeft.set(0, 0, 0);
          tempTargetOffsetLocalButRight.set(0, 0, 0);
        }
        
        // Store butt parent world pos for next frame
        if (butParentBone && !isRest) {
          prevButParentWorldPos.copy(tempButParentWorldPos);
        }
      }
    
    // ========================================================================
      // SPRING INTEGRATION (WiggleSpring-style)
    // ========================================================================
      const { stiffness, damping } = getSpringParams(reactivity);
      
      // Spring force: F = -k * (current - target) - c * velocity
      // Update velocity: v += F * dt
      // Update position: x += v * dt
      
      // L side
      const errorL = tempTargetOffsetLocalL.clone().sub(currentOffsetLocalL);
      const springForceL = errorL.multiplyScalar(stiffness);
      const dampingForceL = velocityLocalL.clone().multiplyScalar(damping);
      const totalForceL = springForceL.sub(dampingForceL);
      velocityLocalL.add(totalForceL.multiplyScalar(dtStable));
      currentOffsetLocalL.add(velocityLocalL.clone().multiplyScalar(dtStable));
      
      // R side
      const errorR = tempTargetOffsetLocalR.clone().sub(currentOffsetLocalR);
      const springForceR = errorR.multiplyScalar(stiffness);
      const dampingForceR = velocityLocalR.clone().multiplyScalar(damping);
      const totalForceR = springForceR.sub(dampingForceR);
      velocityLocalR.add(totalForceR.multiplyScalar(dtStable));
      currentOffsetLocalR.add(velocityLocalR.clone().multiplyScalar(dtStable));
      
      // Butt bones spring integration (same logic as breast)
      if (butLeft && butRight) {
        // ButLeft side
        const errorButLeft = tempTargetOffsetLocalButLeft.clone().sub(currentOffsetLocalButLeft);
        const springForceButLeft = errorButLeft.multiplyScalar(stiffness);
        const dampingForceButLeft = velocityLocalButLeft.clone().multiplyScalar(damping);
        const totalForceButLeft = springForceButLeft.sub(dampingForceButLeft);
        velocityLocalButLeft.add(totalForceButLeft.multiplyScalar(dtStable));
        currentOffsetLocalButLeft.add(velocityLocalButLeft.clone().multiplyScalar(dtStable));
        
        // ButRight side
        const errorButRight = tempTargetOffsetLocalButRight.clone().sub(currentOffsetLocalButRight);
        const springForceButRight = errorButRight.multiplyScalar(stiffness);
        const dampingForceButRight = velocityLocalButRight.clone().multiplyScalar(damping);
        const totalForceButRight = springForceButRight.sub(dampingForceButRight);
        velocityLocalButRight.add(totalForceButRight.multiplyScalar(dtStable));
        currentOffsetLocalButRight.add(velocityLocalButRight.clone().multiplyScalar(dtStable));
      }
      
      // Clamp current offset (safety) - same per-axis limits as target
      const effectiveMaxOffset = getEffectiveMaxOffset();
      const xClamp = effectiveMaxOffset * 0.35;
      const yClamp = effectiveMaxOffset * 0.75;
      const zClamp = effectiveMaxOffset * 0.7;
      
      // Breast bones
      currentOffsetLocalL.x = Math.max(-xClamp, Math.min(xClamp, currentOffsetLocalL.x));
      currentOffsetLocalL.y = Math.max(-yClamp, Math.min(yClamp, currentOffsetLocalL.y));
      currentOffsetLocalL.z = Math.max(-zClamp, Math.min(zClamp, currentOffsetLocalL.z));
      currentOffsetLocalR.x = Math.max(-xClamp, Math.min(xClamp, currentOffsetLocalR.x));
      currentOffsetLocalR.y = Math.max(-yClamp, Math.min(yClamp, currentOffsetLocalR.y));
      currentOffsetLocalR.z = Math.max(-zClamp, Math.min(zClamp, currentOffsetLocalR.z));
      
      // Butt bones
      if (butLeft && butRight) {
        currentOffsetLocalButLeft.x = Math.max(-xClamp, Math.min(xClamp, currentOffsetLocalButLeft.x));
        currentOffsetLocalButLeft.y = Math.max(-yClamp, Math.min(yClamp, currentOffsetLocalButLeft.y));
        currentOffsetLocalButLeft.z = Math.max(-zClamp, Math.min(zClamp, currentOffsetLocalButLeft.z));
        currentOffsetLocalButRight.x = Math.max(-xClamp, Math.min(xClamp, currentOffsetLocalButRight.x));
        currentOffsetLocalButRight.y = Math.max(-yClamp, Math.min(yClamp, currentOffsetLocalButRight.y));
        currentOffsetLocalButRight.z = Math.max(-zClamp, Math.min(zClamp, currentOffsetLocalButRight.z));
      }
      
      // Total magnitude clamp (safety net) - breast
      const offsetMagL = currentOffsetLocalL.length();
      const offsetMagR = currentOffsetLocalR.length();
      if (offsetMagL > maxOffset * 1.5) {
        currentOffsetLocalL.normalize().multiplyScalar(maxOffset * 1.5);
      }
      if (offsetMagR > maxOffset * 1.5) {
        currentOffsetLocalR.normalize().multiplyScalar(maxOffset * 1.5);
      }
      
      // Total magnitude clamp (safety net) - butt
      if (butLeft && butRight) {
        const offsetMagButLeft = currentOffsetLocalButLeft.length();
        const offsetMagButRight = currentOffsetLocalButRight.length();
        if (offsetMagButLeft > maxOffset * 1.5) {
          currentOffsetLocalButLeft.normalize().multiplyScalar(maxOffset * 1.5);
        }
        if (offsetMagButRight > maxOffset * 1.5) {
          currentOffsetLocalButRight.normalize().multiplyScalar(maxOffset * 1.5);
      }
    }
    
    // ========================================================================
      // APPLY TO BONES (relative to animPose)
    // ========================================================================
      try {
        // Clean NaN/Inf - breast
        if (!Number.isFinite(currentOffsetLocalL.x)) currentOffsetLocalL.x = 0;
        if (!Number.isFinite(currentOffsetLocalL.y)) currentOffsetLocalL.y = 0;
        if (!Number.isFinite(currentOffsetLocalL.z)) currentOffsetLocalL.z = 0;
        if (!Number.isFinite(currentOffsetLocalR.x)) currentOffsetLocalR.x = 0;
        if (!Number.isFinite(currentOffsetLocalR.y)) currentOffsetLocalR.y = 0;
        if (!Number.isFinite(currentOffsetLocalR.z)) currentOffsetLocalR.z = 0;
        
        // Clean NaN/Inf - butt
        if (butLeft && butRight) {
          if (!Number.isFinite(currentOffsetLocalButLeft.x)) currentOffsetLocalButLeft.x = 0;
          if (!Number.isFinite(currentOffsetLocalButLeft.y)) currentOffsetLocalButLeft.y = 0;
          if (!Number.isFinite(currentOffsetLocalButLeft.z)) currentOffsetLocalButLeft.z = 0;
          if (!Number.isFinite(currentOffsetLocalButRight.x)) currentOffsetLocalButRight.x = 0;
          if (!Number.isFinite(currentOffsetLocalButRight.y)) currentOffsetLocalButRight.y = 0;
          if (!Number.isFinite(currentOffsetLocalButRight.z)) currentOffsetLocalButRight.z = 0;
        }
        
        // Final = animPose + offset (ALWAYS relative to clean animPose, never restBase when enabled) - breast
        const finalPosL = animPoseLocalPosL.clone().add(currentOffsetLocalL);
        const finalPosR = animPoseLocalPosR.clone().add(currentOffsetLocalR);
        
        // Final = animPose + offset - butt
        const finalPosButLeft = butLeft ? animPoseLocalPosButLeft.clone().add(currentOffsetLocalButLeft) : new THREE.Vector3();
        const finalPosButRight = butRight ? animPoseLocalPosButRight.clone().add(currentOffsetLocalButRight) : new THREE.Vector3();
        
        // Safety: check distance from animPose (not absolute position)
        const distFromAnimPoseL = finalPosL.distanceTo(animPoseLocalPosL);
        const distFromAnimPoseR = finalPosR.distanceTo(animPoseLocalPosR);
        const effectiveMaxOffset = getEffectiveMaxOffset();
        const safetyThreshold = effectiveMaxOffset * 1.5;
        
        let safetyResetL = false;
        let safetyResetR = false;
        let safetyResetButLeft = false;
        let safetyResetButRight = false;
        
        // Breast safety checks
        if (!Number.isFinite(finalPosL.x) || !Number.isFinite(finalPosL.y) || !Number.isFinite(finalPosL.z) ||
            distFromAnimPoseL > safetyThreshold) {
          safetyResetL = true;
        }
        
        if (!Number.isFinite(finalPosR.x) || !Number.isFinite(finalPosR.y) || !Number.isFinite(finalPosR.z) ||
            distFromAnimPoseR > safetyThreshold) {
          safetyResetR = true;
        }
        
        // Butt safety checks
        if (butLeft && butRight) {
          const distFromAnimPoseButLeft = finalPosButLeft.distanceTo(animPoseLocalPosButLeft);
          const distFromAnimPoseButRight = finalPosButRight.distanceTo(animPoseLocalPosButRight);
          
          if (!Number.isFinite(finalPosButLeft.x) || !Number.isFinite(finalPosButLeft.y) || !Number.isFinite(finalPosButLeft.z) ||
              distFromAnimPoseButLeft > safetyThreshold) {
            safetyResetButLeft = true;
          }
          
          if (!Number.isFinite(finalPosButRight.x) || !Number.isFinite(finalPosButRight.y) || !Number.isFinite(finalPosButRight.z) ||
              distFromAnimPoseButRight > safetyThreshold) {
            safetyResetButRight = true;
          }
        }
        
        if (safetyResetL || safetyResetR || safetyResetButLeft || safetyResetButRight) {
          if (process.env.NODE_ENV !== 'production' && frameCount % 120 === 0) {
            console.warn('[Wiggle] Safety reset triggered:', {
              safetyResetL,
              safetyResetR,
              safetyResetButLeft,
              safetyResetButRight,
              distFromAnimPoseL,
              distFromAnimPoseR,
              threshold: safetyThreshold,
            });
          }
          
          // Breast safety resets
          if (safetyResetL) {
            boneL.position.copy(animPoseLocalPosL);
            currentOffsetLocalL.set(0, 0, 0);
            velocityLocalL.set(0, 0, 0);
    } else {
            boneL.position.copy(finalPosL);
          }
          
          if (safetyResetR) {
            boneR.position.copy(animPoseLocalPosR);
            currentOffsetLocalR.set(0, 0, 0);
            velocityLocalR.set(0, 0, 0);
      } else {
            boneR.position.copy(finalPosR);
          }
          
          // Butt safety resets
          if (butLeft && butRight) {
            if (safetyResetButLeft) {
              butLeft.position.copy(animPoseLocalPosButLeft);
              currentOffsetLocalButLeft.set(0, 0, 0);
              velocityLocalButLeft.set(0, 0, 0);
            } else {
              butLeft.position.copy(finalPosButLeft);
            }
            
            if (safetyResetButRight) {
              butRight.position.copy(animPoseLocalPosButRight);
              currentOffsetLocalButRight.set(0, 0, 0);
              velocityLocalButRight.set(0, 0, 0);
    } else {
              butRight.position.copy(finalPosButRight);
            }
          }
      } else {
          // Normal apply - breast
          boneL.position.copy(finalPosL);
          boneR.position.copy(finalPosR);
          
          // Normal apply - butt
          if (butLeft && butRight) {
            butLeft.position.copy(finalPosButLeft);
            butRight.position.copy(finalPosButRight);
          }
        }
        
        // Reset quaternion to animPose (NO ROTATION) - breast
        boneL.quaternion.copy(animPoseLocalQuatL);
        boneR.quaternion.copy(animPoseLocalQuatR);
        
        // Reset quaternion to animPose (NO ROTATION) - butt
        if (butLeft && butRight) {
          butLeft.quaternion.copy(animPoseLocalQuatButLeft);
          butRight.quaternion.copy(animPoseLocalQuatButRight);
        }
        
        // Store applied offset for next frame's undo - breast
        lastAppliedOffsetLocalL.copy(currentOffsetLocalL);
        lastAppliedOffsetLocalR.copy(currentOffsetLocalR);
        
        // Store applied offset for next frame's undo - butt
        if (butLeft && butRight) {
          lastAppliedOffsetLocalButLeft.copy(currentOffsetLocalButLeft);
          lastAppliedOffsetLocalButRight.copy(currentOffsetLocalButRight);
        }
        
        // Debug logging (throttled)
        if (process.env.NODE_ENV !== 'production' && frameCount % 120 === 0) {
          const finalPosL = boneL.position.clone();
          const finalPosR = boneR.position.clone();
          const appliedOffsetL = finalPosL.clone().sub(animPoseLocalPosL);
          const appliedOffsetR = finalPosR.clone().sub(animPoseLocalPosR);
          
          const targetOffsetMagL = tempTargetOffsetLocalL.length();
          const currentOffsetMagL = currentOffsetLocalL.length();
          const appliedOffsetMagL = appliedOffsetL.length();
          const effectiveMaxOffset = getEffectiveMaxOffset();
          
          console.log('[Wiggle] Active (every 120 frames):', {
            enabled: true,
            mode,
            wigglePct,
            effectiveSensitivity: getEffectiveSensitivity(),
            effectiveMaxOffset,
            spring: { stiffness, damping },
            parentVelMag,
            targetOffsetMagL,
            currentOffsetMagL,
            appliedOffsetMagL,
            distFromAnimPoseL: appliedOffsetL.length(),
            animPoseLocalPosL: animPoseLocalPosL.toArray(),
            finalPosL: finalPosL.toArray(),
            targetOffsetLocalL: tempTargetOffsetLocalL.toArray(),
            currentOffsetLocalL: currentOffsetLocalL.toArray(),
            appliedOffsetL: appliedOffsetL.toArray(),
            match: appliedOffsetL.distanceTo(currentOffsetLocalL) < 0.0001,
            parentName: boneL.parent?.name || 'none',
            kpi: {
              targetReached: currentOffsetMagL / Math.max(0.0001, targetOffsetMagL),
              withinLimit: appliedOffsetMagL <= effectiveMaxOffset * 1.2,
            },
          });
        }
        
        frameCount++;
        
      } catch (e) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[Wiggle] Error applying offsets:', e);
        }
        // Fallback to animPose
        try {
          boneL.position.copy(animPoseLocalPosL);
          boneR.position.copy(animPoseLocalPosR);
          lastAppliedOffsetLocalL.set(0, 0, 0);
          lastAppliedOffsetLocalR.set(0, 0, 0);
          
          if (butLeft && butRight) {
            butLeft.position.copy(animPoseLocalPosButLeft);
            butRight.position.copy(animPoseLocalPosButRight);
            lastAppliedOffsetLocalButLeft.set(0, 0, 0);
            lastAppliedOffsetLocalButRight.set(0, 0, 0);
          }
        } catch (e2) {
          // Ignore
        }
      }
      
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('[Wiggle] Unexpected error:', error);
      }
    }
  }
  
  return {
    attach,
    setEnabled,
    setParams,
    update,
    resetHard,
    dispose,
  };
}
