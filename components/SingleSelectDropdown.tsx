"use client";

import React, { useMemo, useState } from "react";

export type SingleSelectOption = { value: string; label: string; disabled?: boolean };

type Props = {
  value: string;
  options: SingleSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
};

export default function SingleSelectDropdown({ value, options, onChange, placeholder = "Select…" }: Props) {
  const [open, setOpen] = useState(false);

  const selectedLabel = useMemo(() => {
    const hit = options.find((o) => o.value === value);
    return hit?.label ?? placeholder;
  }, [options, placeholder, value]);

  return (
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
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          boxSizing: "border-box",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11 }}>{selectedLabel}</span>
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
          maxHeight: 240,
          overflowY: "auto",
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={opt.disabled}
                onClick={(e) => {
                  if (opt.disabled) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                  }
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={{
                  textAlign: "left",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "6px 8px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.08)",
                  background: selected ? "rgba(255,78,66,0.12)" : "rgba(255,255,255,0.03)",
                  color: "white",
                  cursor: opt.disabled ? "not-allowed" : "pointer",
                  fontFamily: "monospace",
                  fontSize: 11,
                  opacity: opt.disabled ? 0.5 : (selected ? 1 : 0.92),
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11 }}>{opt.label}</span>
                <span style={{ opacity: selected ? 0.85 : 0, fontSize: 12, lineHeight: "12px" }}>✓</span>
              </button>
            );
          })}
        </div>
      </div>
    </details>
  );
}

