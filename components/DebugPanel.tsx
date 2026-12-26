"use client";

import React, { useEffect, useRef, useState } from "react";
import { DataDrivers } from "../lib/drivers/DataDrivers";
import { computeInfluences } from "../lib/drivers/influence";
import type { AllSnapshots } from "../lib/drivers/types";
import type { CalibrationBounds } from "../lib/drivers/influence";

const UPDATE_INTERVAL_MS = 200; // 5x/sec
const INFLUENCE_KEYS = ["nature", "btc", "gold", "wiki", "gdelt", "atmosphere", "cybermap"] as const;

const SOURCE_LABEL: Record<string, string> = {
  nature: "Nature",
  btc: "BTC",
  gold: "Gold",
  wiki: "Wiki",
  gdelt: "GDELT",
  atmosphere: "Atmosphere",
  cybermap: "Cybermap",
};

/** Static source id → tooltip (vises ved hover over "?"). */
const SOURCE_DESCRIPTIONS: Record<string, string> = {
  btc: "BTC – Bitcoin\nRealtime markedsstress og risikovilje.",
  gold: "Gold – Gold\nLavfrekvent global usikkerhet.",
  wiki: "Wikimedia EventStreams – Wikimedia\nKollektiv informasjonsaktivitet.",
  gdelt: "GDELT – GDELT\nGlobal narrativ spenning.",
  nature: "NatureEvent – USGS / NOAA\nFysisk planetarisk energi.",
  atmosphere: "Flight Traffic – ADS-B\nAtmosfærisk stress via maskinavvik.",
  cybermap: "Cybermap: Realtime global cyberthreat pressure.",
};

function influenceBar(v: number, len = 5): string {
  const n = Math.round(v * len);
  return "█".repeat(Math.max(0, n)) + "░".repeat(Math.max(0, len - n));
}

const CALIBRATED_KEYS = ["btc", "gold", "wiki", "gdelt", "atmosphere", "cybermap"] as const;

function InfoIcon({ sourceId }: { sourceId: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const text = SOURCE_DESCRIPTIONS[sourceId] ?? "";
  if (!text) return null;

  return (
    <span
      ref={ref}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      style={{ position: "relative", display: "inline-flex", alignItems: "center" }}
    >
      <span
        role="button"
        tabIndex={0}
        aria-label="Hva er denne kilden?"
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 14,
          height: 14,
          borderRadius: "50%",
          border: "1px solid rgba(255,255,255,0.35)",
          background: "rgba(255,255,255,0.1)",
          color: "#a0a0a0",
          fontSize: 10,
          fontWeight: "bold",
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        ?
      </span>
      {open && (
        <span
          style={{
            position: "absolute",
            left: "100%",
            top: 0,
            marginLeft: 6,
            padding: "4px 8px",
            background: "rgba(0,0,0,0.9)",
            border: "1px solid rgba(255,255,255,0.2)",
            borderRadius: 4,
            fontSize: 10,
            color: "#e0e0e0",
            whiteSpace: "pre-line",
            maxWidth: 260,
            width: "max-content",
            zIndex: 10000,
            boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
          }}
        >
          {text}
        </span>
      )}
    </span>
  );
}

function getLastDescriptor(snapshots: AllSnapshots, key: (typeof INFLUENCE_KEYS)[number]): string {
  const s = snapshots[key];
  if (!s || typeof s !== "object") return "—";
  const d = (s as { lastDescriptor?: string }).lastDescriptor;
  if (d != null && d !== "") return d;
  // Fallback: vis status + raw når lastDescriptor tom (f.eks. Atmosphere/Cybermap før første poll)
  const snap = s as { status?: string; stressRaw?: number; flowPerSecond?: number; rawCount?: number; aircraftCount?: number };
  const st = snap.status ?? "?";
  if (key === "atmosphere") return `${st} stress=${(snap.stressRaw ?? 0).toFixed(2)} ac=${snap.aircraftCount ?? "?"}`;
  if (key === "cybermap") return `${st} flow=${(snap.flowPerSecond ?? 0).toFixed(2)} raw=${snap.rawCount ?? "?"}`;
  return "—";
}

export default function DebugPanel({
  docked = false,
  /** When provided (World Data): reads the values sent to parameters – display these so they match the parameter panel to the right. */
  getParameterValues,
}: {
  docked?: boolean;
  getParameterValues?: () => Record<string, number>;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [lastResult, setLastResult] = useState<{
    influences: Record<string, number>;
    calibrationBounds?: Record<string, CalibrationBounds>;
    snapshots: AllSnapshots | null;
    parameterValues?: Record<string, number>;
  } | null>(null);

  useEffect(() => {
    const tickFn = () => {
      const snapshots = DataDrivers.getAllSnapshots();
      const result = computeInfluences(snapshots);
      setLastResult({
        influences: result.influences,
        calibrationBounds: result.calibrationBounds,
        snapshots,
        parameterValues: getParameterValues?.(),
      });
    };
    tickFn();

    // The page mounts this panel several times (desktop, mobile, layout measurement).
    // Only the one that can be seen keeps updating.
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const setTicking = (on: boolean) => {
      if (on && intervalId === null) intervalId = setInterval(tickFn, UPDATE_INTERVAL_MS);
      if (!on && intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") {
      setTicking(true);
      return () => setTicking(false);
    }
    const observer = new IntersectionObserver((entries) => {
      setTicking(entries[entries.length - 1].isIntersecting);
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      setTicking(false);
    };
  }, [getParameterValues]);

  // When parameterValues provided (World Data): show those so they match the parameter panel. Else: raw influences.
  const displayValues = lastResult?.parameterValues ?? lastResult?.influences ?? {};

  const baseStyle: React.CSSProperties = {
    fontFamily: "ui-monospace, monospace",
    fontSize: 11,
    lineHeight: 1.35,
    padding: "8px 10px",
    borderRadius: 6,
    background: "rgba(0,0,0,0.85)",
    color: "#c0c0c0",
    maxWidth: docked ? "100%" : 520,
    border: "1px solid rgba(255,255,255,0.15)",
    pointerEvents: "auto",
  };
  const outerStyle: React.CSSProperties = docked
    ? { ...baseStyle, position: "relative", zIndex: 0, minHeight: "100%", height: "100%", boxSizing: "border-box" }
    : { ...baseStyle, position: "fixed", bottom: 12, left: 12, zIndex: 9999 };

  return (
    <div ref={rootRef} style={outerStyle}>
      <div style={{ marginBottom: 4, fontSize: 10, color: "#888" }}>
        {getParameterValues ? "=== Parametere (tilsvarer høyre panel) ===" : "=== Calibration ==="}
      </div>
      {INFLUENCE_KEYS.map((key) => {
        const v = displayValues[key] ?? 0;
        const bounds = lastResult?.calibrationBounds?.[key];
        const showLoHi = bounds != null && CALIBRATED_KEYS.includes(key as (typeof CALIBRATED_KEYS)[number]);
        const loHi = showLoHi ? `  lo=${bounds!.lo.toFixed(2)} hi=${bounds!.hi.toFixed(2)}` : "";
        const last = lastResult?.snapshots ? getLastDescriptor(lastResult.snapshots!, key) : "—";
        const label = SOURCE_LABEL[key] ?? key;
        const value01 = v.toFixed(3);
        return (
          <div
            key={key}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              marginBottom: 2,
              flexWrap: "nowrap",
            }}
          >
            <InfoIcon sourceId={key} />
            <span style={{ flexShrink: 0, width: 72 }}>{label}</span>
            <span style={{ flexShrink: 0 }}>{value01}</span>
            <span style={{ flexShrink: 0 }}>[{influenceBar(v)}]</span>
            {showLoHi && <span style={{ flexShrink: 0, color: "#888", fontSize: 10 }}>{loHi}</span>}
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 10, color: "#a0a0a0" }}>
              Last: {last}
            </span>
          </div>
        );
      })}
    </div>
  );
}
