/**
 * Utility for persisting card layout (position and size) to localStorage
 */

export interface CardLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  userPlaced?: boolean; // If true, card is user-positioned (not anchored)
}

export interface Layouts {
  [cardId: string]: CardLayout;
}

export type CardAnchor = "top-left" | "bottom-center" | "right";

const STORAGE_KEY = "ui-card-layouts";

/**
 * Get all saved layouts from localStorage
 */
export function getSavedLayouts(): Layouts {
  if (typeof window === "undefined") return {};
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
}

/**
 * Save a single card layout
 */
export function saveCardLayout(cardId: string, layout: CardLayout): void {
  if (typeof window === "undefined") return;
  try {
    const layouts = getSavedLayouts();
    layouts[cardId] = layout;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Get saved layout for a specific card, or return null if not found
 */
export function getCardLayout(
  cardId: string,
  defaultLayout: CardLayout | null = null
): CardLayout | null {
  const saved = getSavedLayouts();
  return saved[cardId] || defaultLayout;
}

/**
 * Clear all saved layouts (useful for reset)
 */
export function clearLayouts(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
