"use client";

import React from "react";
import Popover from "./Popover";

/** Label, fader and value on one line. */
export function SliderRow({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  text,
  disabled = false,
  onChange,
  children,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Value as shown to the user. Left out when `children` fill that place. */
  text?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  children?: React.ReactNode;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="row">
      <label className="rowMain">
        <span className="rowLabel">{label}</span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={text}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ "--fill": `${Math.max(0, Math.min(100, fill))}%` } as React.CSSProperties}
        />
      </label>
      {children ?? <span className="rowValue">{text}</span>}
    </div>
  );
}

export function Switch({
  label,
  hint,
  hideLabel,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  /** Only the switch is seen. The label is still read aloud, and shown when the mouse rests on it. */
  hideLabel?: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch" title={hideLabel ? label : undefined}>
      {!hideLabel && (
        <span className="switchText">
          {label}
          {hint && <small>{hint}</small>}
        </span>
      )}
      <input type="checkbox" role="switch" aria-label={hideLabel ? label : undefined} checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** One selectable option in a grid. */
export function Choice({
  selected,
  disabled,
  onClick,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" className="choice" aria-pressed={selected} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** The closed look of every dropdown: current value and an arrow. */
export function Dropdown({
  label,
  text,
  empty = false,
  width,
  align,
  children,
}: {
  label: string;
  text: string;
  /** Nothing chosen yet: shown dimmed */
  empty?: boolean;
  width?: number;
  align?: "start" | "end";
  children: (close: () => void) => React.ReactNode;
}) {
  return (
    <Popover
      label={label}
      triggerLabel={`${label}: ${text}`}
      className={`dropdown${empty ? " isEmpty" : ""}`}
      width={width}
      align={align}
      trigger={
        <>
          <span className="dropdownText">{text}</span>
          <svg className="dropdownArrow" width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
            <path d="M0.5 0.5 4 4 7.5 0.5" fill="none" stroke="currentColor" />
          </svg>
        </>
      }
    >
      {children}
    </Popover>
  );
}
