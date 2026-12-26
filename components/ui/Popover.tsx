"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Props = {
  /** Accessible name of the opened box */
  label: string;
  className?: string;
  triggerLabel?: string;
  trigger: React.ReactNode;
  /** Preferred width; never narrower than the trigger, never wider than the screen */
  width?: number;
  align?: "start" | "end";
  children: (close: () => void) => React.ReactNode;
};

const EDGE = 8;
const GAP = 4;

/**
 * A button that opens a small box next to itself.
 *
 * The box is drawn at the top of the document, so scrolling panels never cut it off. It picks
 * the side with room, and closes on outside press, Escape, or when what it points at moves.
 */
export default function Popover({ label, className = "", triggerLabel, trigger, width = 240, align = "start", children }: Props) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<React.CSSProperties>({ visibility: "hidden" });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const at = triggerRef.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = Math.min(Math.max(width, at.width), vw - EDGE * 2);
    const wantedLeft = align === "end" ? at.right - w : at.left;
    const left = Math.max(EDGE, Math.min(wantedLeft, vw - EDGE - w));
    const below = vh - at.bottom - GAP - EDGE;
    const above = at.top - GAP - EDGE;
    const needed = boxRef.current?.scrollHeight ?? 0;
    const useAbove = needed > below && above > below;
    setPlace({
      left,
      width: w,
      maxHeight: Math.min(440, useAbove ? above : below),
      ...(useAbove ? { bottom: vh - at.top + GAP } : { top: at.bottom + GAP }),
    });
  }, [open, width, align]);

  useEffect(() => {
    if (!open) return;
    boxRef.current?.focus({ preventScroll: true });
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (boxRef.current?.contains(target) || triggerRef.current?.contains(target));
    const onPress = (e: PointerEvent) => {
      if (!inside(e.target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      triggerRef.current?.focus();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) close();
    };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={triggerLabel}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div ref={boxRef} className="popover" role="dialog" aria-label={label} tabIndex={-1} style={place}>
            {children(close)}
          </div>,
          document.body
        )}
    </>
  );
}
