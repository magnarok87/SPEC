"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CardLayout, getCardLayout, saveCardLayout, CardAnchor } from "../lib/layoutStorage";

/**
 * Hook to get viewport dimensions, updated on window resize and layout changes
 * Uses ResizeObserver to catch layout changes that don't trigger window resize
 */
function useViewport() {
  const [viewport, setViewport] = useState({
    width: typeof window !== "undefined" ? window.innerWidth : 1920,
    height: typeof window !== "undefined" ? window.innerHeight : 1080,
  });

  const rafRef = useRef<number | null>(null);

  // Use useLayoutEffect to measure before paint, ensuring correct initial dimensions
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;

    const updateViewport = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    // Initial measurement before paint
    updateViewport();

    // Observe document.documentElement (html element) for layout changes
    // This catches viewport size changes, CSS changes, content shifts, etc.
    // document.documentElement reflects the actual viewport dimensions
    const htmlElement = document.documentElement;
    if (htmlElement) {
      const ro = new ResizeObserver(() => {
        // Debounce with RAF to avoid excessive updates
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          updateViewport();
        });
      });

      ro.observe(htmlElement);

      // Also listen to window resize as primary trigger
      window.addEventListener("resize", updateViewport);

      return () => {
        ro.disconnect();
        window.removeEventListener("resize", updateViewport);
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };
    } else {
      // Fallback to window resize only if html element not available
      window.addEventListener("resize", updateViewport);
      return () => window.removeEventListener("resize", updateViewport);
    }
  }, []);

  return viewport;
}

interface DraggableResizableCardProps {
  cardId: string;
  defaultLayout: CardLayout & { anchor?: CardAnchor };
  children: React.ReactNode;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  disableResize?: boolean;
  zIndex?: number;
}

/**
 * Wrapper component that makes any child component draggable and resizable.
 * Positions and sizes persist to localStorage.
 */
export default function DraggableResizableCard({
  cardId,
  defaultLayout,
  children,
  minWidth = 200,
  minHeight = 150,
  maxWidth,
  maxHeight,
  disableResize = false,
  zIndex = 1000,
}: DraggableResizableCardProps) {
  const viewport = useViewport();
  
  // Helper to clamp layout values - ensure card stays within viewport
  // Defined as regular function (not useCallback) so it can be used in useState initializer
  const clampLayout = (l: CardLayout): CardLayout => {
    const width = Math.max(minWidth, maxWidth ? Math.min(l.width, maxWidth) : l.width);
    const height = Math.max(minHeight, maxHeight ? Math.min(l.height, maxHeight) : l.height);
    
    // Constrain to viewport bounds (account for card dimensions)
    const maxX = typeof window !== "undefined" ? Math.max(0, window.innerWidth - width) : l.x;
    const maxY = typeof window !== "undefined" ? Math.max(0, window.innerHeight - height) : l.y;
    
    return {
      ...l,
      width,
      height,
      x: Math.max(0, Math.min(maxX, l.x)),
      y: Math.max(0, Math.min(maxY, l.y)),
    };
  };
  
  // Helper to calculate position from anchor
  // Defined as regular function so it can be used in useState initializer
  const calculatePositionFromAnchor = (
    anchor: CardAnchor | undefined,
    defaultL: CardLayout & { anchor?: CardAnchor },
    vp: { width: number; height: number }
  ): CardLayout => {
    let x = defaultL.x;
    let y = defaultL.y;
    let width = defaultL.width;
    let height = defaultL.height;

    if (anchor === "top-left") {
      x = 16;
      y = 16;
    } else if (anchor === "bottom-center") {
      width = defaultL.width || 800;
      height = defaultL.height || 214; // Use actual default height
      x = (vp.width - width) / 2;
      y = vp.height - height - 16;
    } else if (anchor === "right") {
      width = defaultL.width || 320;
      // Full height for right-anchored cards (viewport height minus top/bottom margins)
      // Always use calculated height, ignore defaultL.height for right anchor
      height = vp.height - 32; // 16px top + 16px bottom
      x = vp.width - width - 16;
      y = 16;
    }

    const result = {
      x: Math.max(0, x),
      y: Math.max(0, y),
      width: Math.max(minWidth, width),
      height: Math.max(minHeight, height),
      userPlaced: false,
    };
    
    // Clamp to viewport bounds
    return clampLayout(result);
  };

  // Helper to calculate absolute position from viewport-relative defaults (legacy support)
  // Defined as regular function so it can be used in useState initializer
  const calculateAbsoluteLayout = (defaultL: CardLayout, vp: { width: number; height: number }): CardLayout => {
    let x = defaultL.x;
    let y = defaultL.y;
    let width = defaultL.width;
    let height = defaultL.height;

    if (defaultL.x === -9999) {
      x = Math.max(0, (vp.width - width) / 2);
    } else if (defaultL.x < 0) {
      x = Math.max(0, vp.width + defaultL.x);
    }

    if (defaultL.y === -9999) {
      y = Math.max(0, (vp.height - height) / 2);
    } else if (defaultL.y < 0) {
      y = Math.max(0, vp.height + defaultL.y);
    }

    // Handle viewport-relative height (negative means from bottom)
    if (height < 0) {
      height = Math.max(minHeight, vp.height + height - y);
    }

    const result = {
      x: Math.max(0, x),
      y: Math.max(0, y),
      width: Math.max(minWidth, width),
      height: Math.max(minHeight, height),
    };
    
    // Clamp to viewport bounds
    return clampLayout(result);
  };

  // Initial state: use DEFAULT_LAYOUT values (non-zero, correct positions)
  // Will be recalculated on mount with accurate viewport dimensions
  const [layout, setLayout] = useState<CardLayout>(() => {
    // On SSR, use defaultLayout values (non-zero where possible)
    // On client, try saved layout first, otherwise use defaultLayout
    const saved = typeof window !== "undefined" ? getCardLayout(cardId, null) : null;
    
    // If we have a valid saved layout with userPlaced=true, use it
    if (saved && saved.userPlaced === true &&
        typeof saved.x === "number" && saved.x >= 0 &&
        typeof saved.y === "number" && saved.y >= 0 &&
        typeof saved.width === "number" && saved.width >= minWidth &&
        typeof saved.height === "number" && saved.height >= minHeight) {
      return saved;
    }
    
    // For anchored cards, use a safe initial position that will be corrected on mount
    if (defaultLayout.anchor === "bottom-center") {
      // For bottom-center, calculate y from viewport
      return {
        x: 0,
        y: typeof window !== "undefined" ? Math.max(0, window.innerHeight - (defaultLayout.height || 214) - 16) : 1000,
        width: defaultLayout.width || 800,
        height: defaultLayout.height >= 0 ? defaultLayout.height : 214,
        userPlaced: false,
      };
    } else if (defaultLayout.anchor === "right") {
      // For right, always calculate full height from viewport (ignore defaultLayout.height)
      const calcHeight = typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight - 32 : 200;
      return {
        x: typeof window !== "undefined" && window.innerWidth > 0 ? Math.max(0, window.innerWidth - (defaultLayout.width || 320) - 16) : 1000,
        y: 16,
        width: defaultLayout.width || 320,
        height: calcHeight, // Always use calculated full height for right anchor
        userPlaced: false,
      };
    }
    
    // Fallback: use defaultLayout values (will be recalculated from anchor on mount)
    return {
      x: defaultLayout.x >= 0 ? defaultLayout.x : (defaultLayout.anchor === "top-left" ? 16 : 0),
      y: defaultLayout.y >= 0 ? defaultLayout.y : (defaultLayout.anchor === "top-left" ? 16 : 0),
      width: defaultLayout.width || 320,
      height: defaultLayout.height >= 0 ? defaultLayout.height : 200,
      userPlaced: false,
    };
  });

  // Single recomputeLayout function used by both mount and resize
  const recomputeLayout = useCallback((reason: string) => {
    if (typeof window === "undefined") return;
    
    const vp = { width: window.innerWidth, height: window.innerHeight };
    console.log(`[DraggableResizableCard] recomputeLayout(${reason}): ${cardId}, viewport: ${vp.width}x${vp.height}`);
    
    const saved = getCardLayout(cardId, null);
    
    // If user has placed this card, use saved layout (just clamp it)
    // Only use saved layout if it's explicitly userPlaced=true
    if (saved && saved.userPlaced === true &&
        typeof saved.x === "number" && saved.x >= 0 &&
        typeof saved.y === "number" && saved.y >= 0 &&
        typeof saved.width === "number" && saved.width >= minWidth &&
        typeof saved.height === "number" && saved.height >= minHeight) {
      setLayout(clampLayout(saved));
      return;
    }
    
    // Otherwise, always calculate from anchor (ignore any saved layout that's not userPlaced)
    let adjusted: CardLayout;
    if (defaultLayout.anchor) {
      adjusted = calculatePositionFromAnchor(defaultLayout.anchor, defaultLayout, vp);
    } else {
      adjusted = calculateAbsoluteLayout(defaultLayout, vp);
      adjusted = { ...adjusted, userPlaced: false };
    }
    
    // Update layout state
    setLayout(adjusted);
  }, [cardId, defaultLayout, minWidth, minHeight]);

  // Recalculate on initial mount - use useLayoutEffect to measure before paint
  // Then use triple RAF to ensure all layout calculations are complete
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    
    // Triple RAF to ensure:
    // 1. DOM is laid out
    // 2. CSS has been applied
    // 3. All other layout effects have run
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // Use recomputeLayout which has the correct logic (same as resize handler)
          // This reads window.innerWidth/innerHeight directly, ensuring fresh measurements
          recomputeLayout("mount");
        });
      });
    });
  }, []); // Empty deps - run only once on mount

  // Update layout when viewport changes (only for anchored cards)
  useEffect(() => {
    if (typeof window === "undefined") return;
    
    const saved = getCardLayout(cardId, null);
    // Only recalculate if card is anchored (not userPlaced)
    if (!saved || !saved.userPlaced) {
      recomputeLayout("resize");
    }
  }, [cardId, viewport.width, viewport.height, recomputeLayout]);

  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [resizeHandle, setResizeHandle] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const resizeStartRef = useRef<{
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    startLeft: number;
    startTop: number;
  } | null>(null);

  // Save to localStorage whenever layout changes
  useEffect(() => {
    saveCardLayout(cardId, layout);
  }, [cardId, layout]);

  // Handle mouse down on drag handle
  const handleDragStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return; // Only left mouse button
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX - layout.x,
      y: e.clientY - layout.y,
    };
  }, [layout]);

  // Handle mouse down on resize handle
  const handleResizeStart = useCallback(
    (e: React.MouseEvent, handle: string) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      setIsResizing(true);
      setResizeHandle(handle);
      resizeStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startWidth: layout.width,
        startHeight: layout.height,
        startLeft: layout.x,
        startTop: layout.y,
      };
    },
    [layout]
  );

  // Global mouse move handler
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging && dragStartRef.current) {
        const newX = e.clientX - dragStartRef.current.x;
        const newY = e.clientY - dragStartRef.current.y;
        setLayout((prev) => {
          const clamped = clampLayout({
            ...prev,
            x: newX,
            y: newY,
          });
          // Mark as userPlaced when user drags
          return { ...clamped, userPlaced: true };
        });
      } else if (isResizing && resizeStartRef.current && resizeHandle) {
        const deltaX = e.clientX - resizeStartRef.current.startX;
        const deltaY = e.clientY - resizeStartRef.current.startY;

        let newWidth = resizeStartRef.current.startWidth;
        let newHeight = resizeStartRef.current.startHeight;
        let newX = resizeStartRef.current.startLeft;
        let newY = resizeStartRef.current.startTop;

        // Handle different resize directions
        if (resizeHandle.includes("right")) {
          newWidth = resizeStartRef.current.startWidth + deltaX;
        }
        if (resizeHandle.includes("left")) {
          newWidth = resizeStartRef.current.startWidth - deltaX;
          newX = resizeStartRef.current.startLeft + deltaX;
        }
        if (resizeHandle.includes("bottom")) {
          newHeight = resizeStartRef.current.startHeight + deltaY;
        }
        if (resizeHandle.includes("top")) {
          newHeight = resizeStartRef.current.startHeight - deltaY;
          newY = resizeStartRef.current.startTop + deltaY;
        }

        setLayout((prev) => {
          const clamped = clampLayout({
            ...prev,
            x: newX,
            y: newY,
            width: newWidth,
            height: newHeight,
          });
          // Mark as userPlaced when user resizes
          return { ...clamped, userPlaced: true };
        });
      }
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      setIsResizing(false);
      setResizeHandle(null);
      dragStartRef.current = null;
      resizeStartRef.current = null;
    };

    if (isDragging || isResizing) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }
  }, [isDragging, isResizing, resizeHandle, layout, clampLayout]);

  return (
    <div
      ref={containerRef}
      style={{
        position: "fixed",
        left: layout.x,
        top: layout.y,
        width: layout.width,
        height: layout.height,
        zIndex: zIndex + (isDragging || isResizing ? 1 : 0),
        pointerEvents: "auto", // Cards have pointer-events enabled (overlay container has pointer-events: none)
      }}
      suppressHydrationWarning
    >
      {/* Small drag handle icon in top-right corner */}
      <div
        onMouseDown={handleDragStart}
        style={{
          position: "absolute",
          top: 4,
          right: 4,
          width: 24,
          height: 24,
          cursor: isDragging ? "grabbing" : "grab",
          userSelect: "none",
          zIndex: 100,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          opacity: 0.3,
          transition: "opacity 0.2s",
          borderRadius: 4,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.opacity = "0.7";
          e.currentTarget.style.background = "rgba(255,255,255,0.05)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.opacity = "0.3";
          e.currentTarget.style.background = "transparent";
        }}
        title="Drag to move"
      >
        {/* Grip icon: 3x2 dots */}
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{ pointerEvents: "none" }}
        >
          <circle cx="4" cy="4" r="1.5" fill="rgba(255,255,255,0.6)" />
          <circle cx="8" cy="4" r="1.5" fill="rgba(255,255,255,0.6)" />
          <circle cx="12" cy="4" r="1.5" fill="rgba(255,255,255,0.6)" />
          <circle cx="4" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
          <circle cx="8" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
          <circle cx="12" cy="8" r="1.5" fill="rgba(255,255,255,0.6)" />
        </svg>
      </div>

      {/* Content area - uses container queries for responsive layout */}
      <div
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          position: "relative",
          boxSizing: "border-box",
          containerType: "inline-size",
        } as React.CSSProperties}
      >
        {children}
      </div>

      {/* Resize handles */}
      {!disableResize && (
        <>
          {/* Corner handles */}
          <div
            onMouseDown={(e) => handleResizeStart(e, "bottom-right")}
            style={{
              position: "absolute",
              right: 0,
              bottom: 0,
              width: 16,
              height: 16,
              cursor: "nwse-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "bottom-left")}
            style={{
              position: "absolute",
              left: 0,
              bottom: 0,
              width: 16,
              height: 16,
              cursor: "nesw-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "top-right")}
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              width: 16,
              height: 16,
              cursor: "nesw-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "top-left")}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: 16,
              height: 16,
              cursor: "nwse-resize",
              zIndex: 1,
            }}
          />

          {/* Edge handles */}
          <div
            onMouseDown={(e) => handleResizeStart(e, "right")}
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              bottom: 0,
              width: 8,
              cursor: "ew-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "left")}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: 8,
              cursor: "ew-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "bottom")}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 8,
              cursor: "ns-resize",
              zIndex: 1,
            }}
          />
          <div
            onMouseDown={(e) => handleResizeStart(e, "top")}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 0,
              height: 8,
              cursor: "ns-resize",
              zIndex: 1,
            }}
          />
        </>
      )}
    </div>
  );
}
