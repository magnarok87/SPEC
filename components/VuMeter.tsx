"use client";

import React, { useEffect, useRef, useState } from "react";

type VuMeterProps = {
  label: string;
  valueRef: { readonly current: number }; // Live 0..1 normalized OR 0..100 linear value (will be normalized to 0-100)
  isIntensity?: boolean; // true for INTENSITY (more aggressive), false for MOOD (calmer)
  active?: boolean; // when false, needle sinks to 0
};

// ============================================================================
// ANGULAR COORDINATE SYSTEM (SINGLE SOURCE OF TRUTH)
// ============================================================================

// Angular offset: -90° to correct rotation (arc was 90° too late/clockwise)
const ANGLE_OFFSET_DEG = -90;

// Base angles for value mapping (before offset)
// value 0 → -90°, value 50 → 0°, value 100 → +90°
const valueToBaseAngle = (val: number): number => -90 + (val / 100) * 180;

// Apply offset to get final angle for rendering (arc, ticks, labels)
const valueToAngle = (val: number): number => valueToBaseAngle(val) + ANGLE_OFFSET_DEG;

// Needle-specific offset: +90° clockwise to match corrected scale
const NEEDLE_OFFSET_DEG = +90;
const needleAngle = (val: number): number => valueToAngle(val) + NEEDLE_OFFSET_DEG;

/**
 * Professional Analog VU Meter Component
 * 
 * Studio-grade analog power meter with:
 * - Deep dark background matching SPEC canvas
 * - Needle indicator pointing to current value (0-100)
 * - Gradient arc: amber (left) → off-white (center) → orange/red (right)
 * - Mechanical motion with inertia
 * - Instrumental typography
 * 
 * IMPORTANT: Values are linear 0-100, NOT decibels. Scale shows 0-100.
 * Only the needle indicates the value; no inner fill.
 */
export default function VuMeter({ label, valueRef, isIntensity = false, active = true }: VuMeterProps) {
  // The needle moves every frame, so it is written straight to the DOM instead of React state
  const needleRef = useRef<SVGGElement | null>(null);
  const numberRef = useRef<HTMLDivElement | null>(null);
  const needleValueRef = useRef(0);
  const needleVelocityRef = useRef(0);
  const lastUpdateRef = useRef<number>(0);
  const animationFrameRef = useRef<number | null>(null);

  // Mechanical motion: single continuous RAF loop; reads target from ref so we don't restart on every value change
  useEffect(() => {
    let shownAngle = "";
    let shownNumber = "";
    const update = () => {
      const now = performance.now();
      const dt = (now - lastUpdateRef.current) / 1000; // Convert to seconds
      lastUpdateRef.current = now;

      if (dt <= 0 || dt > 0.1) {
        animationFrameRef.current = requestAnimationFrame(update);
        return;
      }

      // Normalize input: if value is 0..1, scale to 0..100; if already 0..100, use as-is
      const raw = valueRef.current;
      const desired = active ? (raw > 1.0 ? raw : raw * 100) : 0;
      const clampedValue = Math.max(0, Math.min(100, desired));

      // Motion parameters: INTENSITY is more aggressive, MOOD is calmer
      const needleAttackHz = isIntensity ? 15.0 : 10.0; // Needle attack (faster)
      const needleReleaseHz = isIntensity ? 2.0 : 1.5; // Needle release
      const needleDamping = isIntensity ? 0.85 : 0.90; // Needle inertia damping
      const needleOvershootFactor = isIntensity ? 0.10 : 0.06; // Needle overshoot

      // Needle: faster, with inertia and overshoot; max 10% per second so it doesn't jump
      const MAX_NEEDLE_RATE_PER_SEC = 10; // 10 units (10%) per second on 0–100 scale
      const maxStep = MAX_NEEDLE_RATE_PER_SEC * dt;

      const step = (prev: number) => {
        const target = clampedValue;
        const error = target - prev;
        const isRising = error > 0;

        // Spring-damper system for mechanical feel
        const hz = isRising ? needleAttackHz : needleReleaseHz;
        const springForce = error * (2 * Math.PI * hz) ** 2;

        // Update velocity
        needleVelocityRef.current = needleVelocityRef.current * needleDamping + springForce * dt;

        // Apply exponential smoothing with velocity contribution
        const alpha = 1.0 - Math.exp(-2 * Math.PI * hz * Math.max(0.0005, dt));
        let newValue = prev + error * alpha;

        // Add velocity contribution for inertia
        newValue += needleVelocityRef.current * dt;

        // Overshoot on rising peaks
        if (isRising && error > 10) {
          const overshoot = error * needleOvershootFactor;
          newValue = Math.min(newValue, target + overshoot);
        }

        // Gentle settling when very close to target
        if (Math.abs(error) < 0.5) {
          newValue = prev + (target - prev) * 0.2;
          needleVelocityRef.current *= 0.9; // Dampen velocity when settling
        }

        // Clamp to 0–100
        newValue = Math.max(0, Math.min(100, newValue));

        // Limit rate: max 10% per second so needle doesn't jump
        const clampedStep = Math.max(-maxStep, Math.min(maxStep, newValue - prev));
        newValue = prev + clampedStep;
        needleVelocityRef.current = clampedStep / dt; // keep velocity in sync with actual motion

        return newValue;
      };
      needleValueRef.current = step(needleValueRef.current);

      // Touch the DOM only when something visible changed (the needle has a costly glow filter)
      const angle = needleAngle(needleValueRef.current).toFixed(2);
      if (angle !== shownAngle) {
        shownAngle = angle;
        needleRef.current?.setAttribute("transform", `rotate(${angle})`);
      }
      const number = String(Math.round(needleValueRef.current));
      if (number !== shownNumber) {
        shownNumber = number;
        if (numberRef.current) numberRef.current.textContent = number;
      }

      animationFrameRef.current = requestAnimationFrame(update);
    };

    animationFrameRef.current = requestAnimationFrame(update);

    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [isIntensity, active, valueRef]); // Only restart loop when isIntensity or active changes, not on every value change

  // Avoid SSR/client hydration mismatches from tiny float differences (Node vs browser Math trig).
  // Round SVG coordinates to a stable precision.
  const r = (n: number) => Math.round(n * 10000) / 10000;

  // Arc start/end angles (with offset applied)
  const arcStart = valueToAngle(0);   // Left endpoint (value 0)
  const arcEnd = valueToAngle(100);   // Right endpoint (value 100)
  const arcMid = valueToAngle(50);    // Top center (value 50)

  // Scale markings: 0-100 scale
  // Major labels: 0, 25, 50, 75, 100
  // Minor ticks: every 10 (10, 20, 30, 40, 60, 70, 80, 90)
  const majorMarks = [0, 25, 50, 75, 100];
  const minorMarks = [10, 20, 30, 40, 60, 70, 80, 90];
  const allMarks = [...majorMarks, ...minorMarks].sort((a, b) => a - b);

  const size = 160; // Overall meter size
  const height = size * 0.65;
  const centerX = size / 2;
  const centerY = height * 0.75; // Position center dot lower (above label)
  const radius = size * 0.35; // Arc radius

  // Needle length: must stay inside arc bounds
  const needleLength = radius * 0.9; // Slightly shorter than radius to stay inside

  // Read theme colors from CSS variables (client-side only to avoid hydration mismatch)
  const meterRef = useRef<HTMLDivElement | null>(null);
  const [themeColors, setThemeColors] = useState<{
    arc0: string;
    arc50: string;
    arc100: string;
    needle: string;
    label: string;
    value: string;
    tickMajor: string;
    tickMinor: string;
    bg: string;
  }>({
    arc0: "rgba(120, 120, 120, 0.4)",
    arc50: "rgba(180, 180, 180, 0.6)",
    arc100: "rgba(220, 220, 220, 0.8)",
    needle: "rgba(240, 240, 240, 0.95)",
    label: "rgba(160, 160, 160, 0.7)",
    value: "rgba(220, 220, 220, 0.9)",
    tickMajor: "rgba(180, 180, 180, 0.5)",
    tickMinor: "rgba(120, 120, 120, 0.3)",
    bg: "rgba(15, 15, 18, 0.95)",
  });
  
  const arcGradientId = `arcGradient-${label.replace(/\s+/g, '-')}`;
  const needleGlowId = `needleGlow-${label.replace(/\s+/g, '-')}`;
  
  // Read CSS variables and watch for theme changes
  useEffect(() => {
    if (typeof document === 'undefined') return;
    
    const getCSSVar = (varName: string, fallback: string): string => {
      const value = getComputedStyle(document.body).getPropertyValue(varName).trim();
      return value || fallback;
    };
    
    const updateThemeColors = () => {
      setThemeColors({
        arc0: getCSSVar("--vu-arc-color-0", "rgba(120, 120, 120, 0.4)"),
        arc50: getCSSVar("--vu-arc-color-50", "rgba(180, 180, 180, 0.6)"),
        arc100: getCSSVar("--vu-arc-color-100", "rgba(220, 220, 220, 0.8)"),
        needle: getCSSVar("--vu-needle-color", "rgba(240, 240, 240, 0.95)"),
        label: getCSSVar("--vu-label-color", "rgba(160, 160, 160, 0.7)"),
        value: getCSSVar("--vu-value-color", "rgba(220, 220, 220, 0.9)"),
        tickMajor: getCSSVar("--vu-tick-color-major", "rgba(180, 180, 180, 0.5)"),
        tickMinor: getCSSVar("--vu-tick-color-minor", "rgba(120, 120, 120, 0.3)"),
        bg: getCSSVar("--vu-bg", "rgba(15, 15, 18, 0.95)"),
      });
    };
    
    // Initial read
    updateThemeColors();
    
    // Watch for class changes on body (UI style changes)
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
          // UI style class changed, re-read CSS variables
          updateThemeColors();
          break;
        }
      }
    });
    
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
    
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={meterRef}
      className="ui-vu-meter"
      style={{
        position: "relative",
        width: size,
        height: height,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      {/* Deep dark background matching SPEC canvas */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "var(--vu-bg, #07070a)",
          borderRadius: 4,
        }}
      />

      {/* SVG for meter scale and needle */}
      <svg
        width={size}
        height={height}
        style={{
          position: "relative",
          zIndex: 1,
        }}
      >
        <defs>
          {/* Arc gradient: theme-aware colors */}
          <linearGradient id={arcGradientId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={themeColors.arc0} />
            <stop offset="30%" stopColor={themeColors.arc0} />
            <stop offset="50%" stopColor={themeColors.arc50} />
            <stop offset="70%" stopColor={themeColors.arc100} />
            <stop offset="100%" stopColor={themeColors.arc100} />
          </linearGradient>
          
          {/* Needle glow filter */}
          <filter id={needleGlowId}>
            <feGaussianBlur stdDeviation="1.5" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        
        {/* Base arc (outline only, no fill) */}
        <path
          d={`M ${r(centerX + radius * Math.cos((arcStart * Math.PI) / 180))} ${r(
            centerY + radius * Math.sin((arcStart * Math.PI) / 180)
          )} A ${radius} ${radius} 0 0 1 ${r(centerX + radius * Math.cos((arcEnd * Math.PI) / 180))} ${r(
            centerY + radius * Math.sin((arcEnd * Math.PI) / 180)
          )}`}
          stroke={`url(#${arcGradientId})`}
          strokeWidth={3}
          fill="none"
          strokeLinecap="round"
        />

        {/* Tick marks and labels (0-100 scale) */}
        {allMarks.map((markValue) => {
          const angle = valueToAngle(markValue);
          const isMajor = majorMarks.includes(markValue);
          const tickLength = isMajor ? 6 : 3;
          const angleRad = (angle * Math.PI) / 180;
          const x1 = r(centerX + radius * Math.cos(angleRad));
          const y1 = r(centerY + radius * Math.sin(angleRad));
          const x2 = r(centerX + (radius + tickLength) * Math.cos(angleRad));
          const y2 = r(centerY + (radius + tickLength) * Math.sin(angleRad));

          return (
            <g key={markValue}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isMajor ? themeColors.tickMajor : themeColors.tickMinor}
                strokeWidth={isMajor ? 1 : 0.5}
              />
              {/* Only show labels for major marks */}
              {isMajor && (
                <text
                  x={r(centerX + (radius + tickLength + 6) * Math.cos(angleRad))}
                  y={r(centerY + (radius + tickLength + 6) * Math.sin(angleRad))}
                  fill={themeColors.label}
                  fontSize={8}
                  fontFamily="monospace"
                  fontWeight={500}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  transform={`rotate(${angle} ${r(centerX + (radius + tickLength + 6) * Math.cos(angleRad))} ${r(
                    centerY + (radius + tickLength + 6) * Math.sin(angleRad)
                  )})`}
                  style={{
                    textRendering: "geometricPrecision",
                  }}
                >
                  {markValue}
                </text>
              )}
            </g>
          );
        })}

        {/* Center hub (pivot point for needle) */}
        <circle
          cx={centerX}
          cy={centerY}
          r={4}
          fill={themeColors.bg}
          stroke={themeColors.tickMinor}
          strokeWidth={0.5}
        />

        {/* Needle: rotates around center hub, extends outward */}
        <g transform={`translate(${centerX}, ${centerY})`}>
          <g
            ref={needleRef}
            transform={`rotate(${needleAngle(0)})`} // start position; moved by the loop above
            style={{
              transformOrigin: "0 0", // Pivot at center (0,0 relative to translate)
            }}
          >
            {/* Needle shadow for depth */}
            <line
              x1={0.5}
              y1={0.5}
              x2={0.5}
              y2={-needleLength}
              stroke="rgba(0,0,0,0.4)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
            {/* Main needle */}
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={-needleLength}
              stroke={themeColors.needle}
              strokeWidth={2}
              strokeLinecap="round"
              filter={`url(#${needleGlowId})`}
            />
            {/* Needle highlight */}
            <line
              x1={-0.3}
              y1={0}
              x2={-0.3}
              y2={-needleLength}
              stroke={themeColors.needle}
              strokeWidth={1}
              strokeLinecap="round"
              opacity={0.6}
            />
          </g>
        </g>
      </svg>

      {/* Label and live value display */}
      <div
        style={{
          position: "absolute",
          bottom: 6,
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 2,
        }}
      >
        <div
          className="vu-meter-label"
          style={{
            fontSize: 14,
            fontWeight: 200,
            fontFamily: "monospace",
            color: themeColors.label,
            textTransform: "uppercase",
            letterSpacing: 2,
            textRendering: "geometricPrecision",
          }}
        >
          {label}
        </div>
        {/* Live value display (0-100 integer) */}
        <div
          ref={numberRef}
          style={{
            fontSize: 14,
            fontWeight: 600,
            fontFamily: "monospace",
            color: themeColors.value,
            textRendering: "geometricPrecision",
          }}
        >
          0
        </div>
      </div>
    </div>
  );
}
