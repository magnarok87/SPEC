"use client";

import React from "react";

type MorphName = "mouth" | "eyes" | "ears" | "tits";

export default function MorphDebugger({
  value,
  onChange,
}: {
  value: Partial<Record<MorphName, number>>; // <-- allow partial safely
  onChange: (next: Record<MorphName, number>) => void;
}) {
  // Ensure defaults even if parent passes partial/undefined values
  const safe: Record<MorphName, number> = {
    mouth: value.mouth ?? 1,
    eyes: value.eyes ?? 1,
    ears: value.ears ?? 1,
    tits: value.tits ?? 1,
  };

  const set = (k: MorphName, v: number) => {
    onChange({ ...safe, [k]: v });
  };

  const Row = ({ k }: { k: MorphName }) => {
    const current = safe[k] ?? 0;

    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "80px 1fr 60px",
          gap: 10,
          alignItems: "center",
        }}
      >
        <div style={{ fontFamily: "monospace", opacity: 0.9 }}>{k}</div>
        <input
          type="range"
          min={0}
          max={2}
          step={0.01}
          value={current}
          onChange={(e) => set(k, Number(e.target.value))}
        />
        <div
          style={{
            fontFamily: "monospace",
            textAlign: "right",
            opacity: 0.8,
          }}
        >
          {Number.isFinite(current) ? current.toFixed(2) : "0.00"}
        </div>
      </div>
    );
  };

  return (
    <section
      style={{
        padding: 12,
        borderRadius: 12,
        background: "rgba(0,0,0,0.25)",
        border: "1px solid rgba(255,255,255,0.08)",
        display: "grid",
        gap: 10,
      }}
    >
      <div style={{ fontWeight: 600, opacity: 0.9 }}>Morph intensity</div>
      <Row k="mouth" />
      <Row k="eyes" />
      <Row k="ears" />
      <Row k="tits" />
    </section>
  );
}
