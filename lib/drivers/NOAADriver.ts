/**
 * NOAA NWS Alerts driver: polling via /api/noaa proxy every 60s.
 * Meta: upstream, httpStatus, cached from proxy response.
 */
import type { NOAASnapshot, DriverError, DriverMeta } from "./types";

const POLL_MS = 60000;

let activeCount = 0;
let lastEventType: string | null = null;
let lastArea: string | null = null;
let lastUpdateMs: number | null = null;
let status: NOAASnapshot["status"] = "connecting";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let userDisabled = false;

function getSnapshot(): NOAASnapshot {
  return {
    name: "noaa",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    activeCount,
    lastEventType,
    lastArea: lastArea ? (lastArea.length > 60 ? lastArea.slice(0, 57) + "..." : lastArea) : null,
  };
}

async function poll() {
  if (userDisabled) return;
  try {
    const res = await fetch("/api/noaa", { signal: AbortSignal.timeout(15000) });
    const data = (await res.json()) as {
      features?: Array<{ properties?: { eventType?: string; areaDesc?: string } }>;
      meta?: { upstream?: string; httpStatus?: number; cached?: boolean };
    };
    meta = data.meta ?? { upstream: "api.weather.gov", httpStatus: res.status };
    if (!res.ok) {
      error = { code: res.status, message: `HTTP ${res.status}` };
      status = "error";
      return;
    }
    error = undefined;
    status = "ok";
    lastUpdateMs = Date.now();
    const features = Array.isArray(data.features) ? data.features : [];
    activeCount = features.length;
    const last = features[0];
    if (last?.properties) {
      lastEventType =
        typeof last.properties.eventType === "string" ? last.properties.eventType : null;
      lastArea = typeof last.properties.areaDesc === "string" ? last.properties.areaDesc : null;
    } else {
      lastEventType = null;
      lastArea = null;
    }
  } catch (e) {
    error = { message: e instanceof Error ? e.message : String(e) };
    status = "error";
  }
}

function start() {
  if (pollTimer || userDisabled) return;
  status = "connecting";
  poll();
  pollTimer = setInterval(poll, POLL_MS);
}

function stop() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  status = "connecting";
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

export const NOAADriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
