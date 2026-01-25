"use client";

import React, { useMemo, useState } from "react";
import type { OutfitOption } from "../lib/avatars/outfitTypes";

type Props = {
  options: OutfitOption[];
  valueById: Record<string, boolean>;
  onToggle: (id: string) => void;
  onSelectAll?: () => void;
  onClear?: () => void;
  emptyReason?: string;
  isLoading?: boolean;
};

function countEnabled(options: OutfitOption[], valueById: Record<string, boolean>) {
  let n = 0;
  for (const o of options) if (valueById[o.id]) n++;
  return n;
}

export default function OutfitDropdown({ options, valueById, onToggle, onSelectAll, onClear, emptyReason, isLoading = false }: Props) {
  const [open, setOpen] = useState(false);

  const enabledCount = useMemo(() => countEnabled(options, valueById), [options, valueById]);
  const summaryText = isLoading 
    ? "Loading outfits..." 
    : options.length === 0 
      ? (emptyReason || "No outfit options found") 
      : `${enabledCount}/${options.length} enabled`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.9 }}>Outfit</div>

      <details
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
        style={{ width: "100%", boxSizing: "border-box" }}
      >
        <summary
          style={{
            width: "100%",
            padding: "8px 10px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.10)",
            background: "rgba(255,255,255,0.04)",
            color: "white",
            outline: "none",
            fontFamily: "monospace",
            fontSize: 11,
            cursor: "pointer",
            userSelect: "none",
            listStyle: "none",
            display: "block",
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summaryText}</span>
          <span
            aria-hidden="true"
            style={{
              flexShrink: 0,
              opacity: 0.75,
              fontSize: 14,
              lineHeight: "14px",
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 120ms ease",
            }}
          >
            ▾
          </span>
        </summary>

        <div
          style={{
            marginTop: 8,
            padding: 10,
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.10)",
            background: "rgba(0,0,0,0.35)",
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
            maxHeight: 220,
            overflowY: "auto",
            boxSizing: "border-box",
          }}
        >
          {options.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 11, opacity: 0.7, fontFamily: "monospace" }}>No outfit options found</div>
              {emptyReason ? (
                <div style={{ fontSize: 10, opacity: 0.6, fontFamily: "monospace", fontStyle: "italic" }}>
                  {emptyReason}
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectAll?.();
                  }}
                  style={{
                    fontSize: 10,
                    padding: "4px 8px",
                    borderRadius: 8,
                    border: "1px solid rgba(255,255,255,0.18)",
                    background: "rgba(255,255,255,0.06)",
                    color: "white",
                    cursor: "pointer",
                    fontFamily: "monospace",
                  }}
                >
                  Select all
                </button>

                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onClear?.();
                  }}
                  style={{
                    fontSize: 10,
                    padding: "4px 8px",
                    borderRadius: 8,
                    border: "1px solid rgba(255,255,255,0.18)",
                    background: "rgba(255,255,255,0.06)",
                    color: "white",
                    cursor: "pointer",
                    fontFamily: "monospace",
                  }}
                >
                  Clear
                </button>
              </div>

              <div style={{ height: 1, background: "rgba(255,255,255,0.08)", margin: "10px 0" }} />

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {options.map((opt) => {
                  const checked = !!valueById[opt.id];
                  return (
                    <label
                      key={opt.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 8px",
                        borderRadius: 10,
                        border: "1px solid rgba(255,255,255,0.08)",
                        background: checked ? "rgba(255,78,66,0.12)" : "rgba(255,255,255,0.03)",
                        cursor: "pointer",
                        userSelect: "none",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggle(opt.id)}
                        style={{ accentColor: "rgb(255,78,66)" }}
                      />
                      <span style={{ fontFamily: "monospace", fontSize: 11, opacity: 0.92 }}>{opt.displayName}</span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </details>
    </div>
  );
}

