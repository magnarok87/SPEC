/**
 * Wiki driver: Wikimedia EventStreams SSE (recentchange).
 * Reconnect: jittered exponential backoff, thrash guard.
 */
import type { WikiSnapshot, DriverError } from "./types";

const SSE_URL = "https://stream.wikimedia.org/v2/stream/recentchange";
const EWMA_ALPHA = 0.1;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_FACTOR = 2;
const BACKOFF_MAX_MS = 30000;
const JITTER_FRAC = 0.2;
const THRASH_WINDOW_MS = 60_000;
const THRASH_MAX_ATTEMPTS = 5;
const THRASH_COOLDOWN_MS = 60_000;

let es: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = BACKOFF_BASE_MS;
let reconnectAttemptsInWindow = 0;
let thrashWindowStartMs = 0;
let thrashCooldownUntilMs = 0;
let eventsPerSecEWMA = 0;
let eventCountWindow = 0;
let windowStartMs = 0;
let anonCountWindow = 0;
let anonCountPerMinEWMA = 0;
let anonWindowStartMs = 0;
const LAST_MAX = 50;
let lastTitle: string | null = null;
let lastWiki: string | null = null;
let lastDescriptor = "";
let lastUpdateMs: number | null = null;
let status: WikiSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let userDisabled = false;

function jitteredDelay(baseMs: number): number {
  const j = 1 + (Math.random() * 2 - 1) * JITTER_FRAC;
  return Math.round(baseMs * j);
}

function getSnapshot(): WikiSnapshot {
  return {
    name: "wiki",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    connected: status === "ok",
    eventsPerSec: Math.round(eventsPerSecEWMA * 100) / 100,
    eventsPerSecEWMA,
    lastTitle: lastTitle ? (lastTitle.length > 60 ? lastTitle.slice(0, 57) + "..." : lastTitle) : null,
    lastWiki,
    anonCountPerMin: Math.round(anonCountPerMinEWMA * 10) / 10,
    lastDescriptor: lastDescriptor || undefined,
  };
}

function scheduleReconnect() {
  if (reconnectTimer || userDisabled) return;
  status = "connecting";
  const now = Date.now();
  if (now - thrashWindowStartMs > THRASH_WINDOW_MS) {
    thrashWindowStartMs = now;
    reconnectAttemptsInWindow = 0;
  }
  reconnectAttemptsInWindow++;
  if (reconnectAttemptsInWindow >= THRASH_MAX_ATTEMPTS) {
    reconnectDelayMs = BACKOFF_MAX_MS;
    thrashCooldownUntilMs = now + THRASH_COOLDOWN_MS;
  }
  const delay = now < thrashCooldownUntilMs
    ? BACKOFF_MAX_MS
    : jitteredDelay(reconnectDelayMs);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
    reconnectDelayMs = Math.min(reconnectDelayMs * BACKOFF_FACTOR, BACKOFF_MAX_MS);
  }, delay);
}

function connect() {
  if (userDisabled) return;
  try {
    status = "connecting";
    error = undefined;
    es = new EventSource(SSE_URL);
    es.onopen = () => {
      status = "ok";
      error = undefined;
      reconnectDelayMs = BACKOFF_BASE_MS;
    };
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as { title?: string; server_name?: string; user?: string; bot?: boolean };
        const now = Date.now();
        lastUpdateMs = now;
        lastTitle = data.title ?? null;
        lastWiki = data.server_name ?? null;
        const t = "file: " + (lastTitle ?? "");
        lastDescriptor = t.length > LAST_MAX ? t.slice(0, LAST_MAX - 1) + "…" : t;
        if (data.user === undefined || data.user === "" || data.bot === true) {
          anonCountWindow++;
        }
        if (anonWindowStartMs === 0) anonWindowStartMs = now;
        const elapsedMin = (now - anonWindowStartMs) / 60000;
        if (elapsedMin >= 1) {
          const perMin = anonCountWindow / elapsedMin;
          anonCountPerMinEWMA = anonCountPerMinEWMA
            ? anonCountPerMinEWMA + EWMA_ALPHA * (perMin - anonCountPerMinEWMA)
            : perMin;
          anonCountWindow = 0;
          anonWindowStartMs = now;
        }
        eventCountWindow++;
        if (windowStartMs === 0) windowStartMs = now;
        const elapsedSec = (now - windowStartMs) / 1000;
        if (elapsedSec >= 1) {
          const eps = eventCountWindow / elapsedSec;
          eventsPerSecEWMA = eventsPerSecEWMA ? eventsPerSecEWMA + EWMA_ALPHA * (eps - eventsPerSecEWMA) : eps;
          eventCountWindow = 0;
          windowStartMs = now;
        }
      } catch {
        // ignore
      }
    };
    es.onerror = () => {
      error = { message: "SSE error" };
      status = "error";
      es?.close();
      es = null;
      scheduleReconnect();
    };
  } catch (e) {
    error = { message: e instanceof Error ? e.message : String(e) };
    status = "error";
    scheduleReconnect();
  }
}

function stop() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (es) {
    es.close();
    es = null;
  }
  status = "connecting";
  reconnectDelayMs = BACKOFF_BASE_MS;
}

function start() {
  if (userDisabled || es != null) return;
  connect();
}

function enable() {
  userDisabled = false;
  start();
}

function disable() {
  userDisabled = true;
  stop();
}

function isEnabled(): boolean {
  return !userDisabled;
}

export const WikiDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
