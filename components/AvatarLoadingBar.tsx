"use client";

import React from "react";

type Props = {
  visible: boolean;
  progress: number; // 0..1
};

const SEGMENTS = 16;
const SEGMENT_WIDTH = 6;
const SEGMENT_GAP = 2;
const BAR_COLOR = "rgba(255, 255, 255, 0.8)"; // 80% lysstyrke

/** Retro 8-bit loading bar for avatar load progress. */
export default function AvatarLoadingBar({ visible, progress }: Props) {
  if (!visible) return null;

  const pct = Math.round(progress * 100);
  const filledCount = Math.round((progress * SEGMENTS));
  const barInnerWidth = SEGMENTS * SEGMENT_WIDTH + (SEGMENTS - 1) * SEGMENT_GAP;

  return (
    <div
      style={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        padding: "12px 14px",
        background: "#000",
        border: "none",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 6,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            width: barInnerWidth + 4,
            fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace",
            fontSize: 11,
            color: BAR_COLOR,
            letterSpacing: "0.05em",
          }}
        >
          <span>LOADING...</span>
          <span>{pct}%</span>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: SEGMENT_GAP,
            width: barInnerWidth,
            height: 10,
            border: `2px solid ${BAR_COLOR}`,
            padding: 2,
            boxSizing: "content-box",
          }}
        >
          {Array.from({ length: SEGMENTS }, (_, i) => (
            <div
              key={i}
              style={{
                width: SEGMENT_WIDTH,
                height: "100%",
                background: i < filledCount ? BAR_COLOR : "transparent",
                flexShrink: 0,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
