/**
 * Parameter gating and sensitivity mapping
 * Converts raw audio feature values to ON/OFF style outputs based on sensitivity
 */

export type ParameterId =
  | "Energy"
  | "LOW"
  | "MID"
  | "HIGH"
  | "Beat"
  | "Kick"
  | "Density"
  | "Noise"
  | "Motion"
  | "Brightness";

export type ParameterGateState = {
  // For gate-style params
  gateValue: number; // 0 or 1
  // For event-style params
  lastPulseTime: number;
  lastPulseEndTime: number; // When the current pulse should end
  lastRawValue: number;
};

export interface ParameterGateConfig {
  raw: number; // Raw value 0..1
  sensitivity: number; // 0.0 to 1.0
  invert: boolean;
  paramId: ParameterId;
  dt: number; // Delta time in seconds
  now: number; // Current time in milliseconds
}

export interface ParameterGateResult {
  value: number; // Output value 0..1
  state: ParameterGateState; // Updated state to store
}

/**
 * Gate-style parameters: Energy, LOW, MID, HIGH, Noise, Motion, Brightness, Density
 * Uses hysteresis to avoid flicker
 */
function applyGateStyle(paramId: ParameterId, raw: number, sensitivity: number): { threshold: number; low: number; high: number } {
  // Compute threshold: high sensitivity => lower threshold (easier to trigger)
  // lerp(0.75, 0.15, sensitivity)
  const threshold = 0.75 - (0.75 - 0.15) * sensitivity;
  
  // Hysteresis: high and low thresholds
  const high = threshold;
  const low = Math.max(0, threshold - 0.08);
  
  return { threshold, low, high };
}

/**
 * Event-style parameters: Beat, Kick
 * Outputs pulses on rising edge
 */
function applyEventStyle(paramId: ParameterId, raw: number, sensitivity: number): { threshold: number; cooldownMs: number } {
  // Compute threshold: high sensitivity => lower threshold (easier to trigger)
  const threshold = 0.75 - (0.75 - 0.15) * sensitivity;
  
  // Cooldown: higher sensitivity can have slightly longer cooldown to prevent spam
  // but generally keep it consistent
  const cooldownMs = 120 + (220 - 120) * (1 - sensitivity); // Range: 120-220ms
  
  return { threshold, cooldownMs };
}

/**
 * Main gating function - applies sensitivity and converts to ON/OFF style output
 */
export function applyParameterGate(
  config: ParameterGateConfig,
  currentState: ParameterGateState
): ParameterGateResult {
  const { raw, sensitivity, invert, paramId, dt, now } = config;
  const clampedRaw = Math.max(0, Math.min(1, raw));
  
  // Determine if this is a gate-style or event-style parameter
  const isEventStyle = paramId === "Beat" || paramId === "Kick";
  
  let outputValue: number;
  let newState: ParameterGateState;
  
  if (isEventStyle) {
    // Event-style: Beat, Kick
    const { threshold, cooldownMs } = applyEventStyle(paramId, clampedRaw, sensitivity);
    
    // Check if we're in the middle of a pulse
    const pulseEndTime = currentState.lastPulseEndTime ?? 0;
    const isPulseActive = now < pulseEndTime;
    
    // Check if rising edge (crossing threshold from below)
    const prevRaw = currentState.lastRawValue ?? 0;
    const isRisingEdge = clampedRaw >= threshold && prevRaw < threshold;
    
    // Check cooldown (only if not already in a pulse)
    const timeSinceLastPulse = now - (currentState.lastPulseTime ?? 0);
    const canTrigger = !isPulseActive && timeSinceLastPulse >= cooldownMs;
    
    // Output pulse if rising edge and cooldown expired, or if pulse is still active
    if (isPulseActive) {
      // Pulse is still active
      outputValue = 1.0;
      newState = {
        ...currentState,
        lastRawValue: clampedRaw,
      };
    } else if (isRisingEdge && canTrigger) {
      // New pulse triggered
      const pulseDurationMs = 80; // ~80ms pulse duration
      outputValue = 1.0;
      newState = {
        ...currentState,
        lastPulseTime: now,
        lastPulseEndTime: now + pulseDurationMs,
        lastRawValue: clampedRaw,
      };
    } else {
      // No pulse
      outputValue = 0.0;
      newState = {
        ...currentState,
        lastRawValue: clampedRaw,
      };
    }
  } else {
    // Gate-style: Energy, LOW, MID, HIGH, Noise, Motion, Brightness, Density
    const { low, high } = applyGateStyle(paramId, clampedRaw, sensitivity);
    const currentGateValue = currentState.gateValue ?? 0;
    
    let newGateValue: number;
    
    // Hysteresis logic
    if (currentGateValue === 0) {
      // Gate is OFF: switch ON only if value crosses high threshold
      newGateValue = clampedRaw >= high ? 1 : 0;
    } else {
      // Gate is ON: switch OFF only if value drops below low threshold
      newGateValue = clampedRaw <= low ? 0 : 1;
    }
    
    outputValue = newGateValue;
    newState = {
      ...currentState,
      gateValue: newGateValue,
    };
  }
  
  // Apply invert after gating
  const finalValue = invert ? 1.0 - outputValue : outputValue;
  
  return {
    value: Math.max(0, Math.min(1, finalValue)),
    state: newState,
  };
}
