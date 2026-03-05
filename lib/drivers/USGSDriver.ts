/**
 * USGS Earthquakes driver: polling GeoJSON every 60s.
 * Meta: upstream URL, httpStatus. Timeout handled; staleness decay for display count.
 */
import type { USGSSnapshot, DriverError, DriverMeta } from "./types";

const URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson";
const POLL_MS = 60000;
const STALE_DECAY_AFTER_MS = POLL_MS * 2;
const DECAY_ALPHA = 0.05;

let lastMag: number | null = null;
let lastPlace: string | null = null;
let lastTime: string | null = null;
let countLastHour = 0;
let lastUpdateMs: number | null = null;
let status: USGSSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let userDisabled = false;

function getSnapshot(): USGSSnapshot {
  let count = countLastHour;
  if (status === "ok" && lastUpdateMs != null) {
    const stale = Date.now() - lastUpdateMs > STALE_DECAY_AFTER_MS;
    if (stale) count = Math.round(count * (1 - DECAY_ALPHA));
  }
  return {
    name: "usgs",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    lastMag,
    lastPlace: lastPlace ? (lastPlace.length > 60 ? lastPlace.slice(0, 57) + "..." : lastPlace) : null,
    lastTime,
    countLastHour: count,
  };
}

async function poll() {
  if (userDisabled) return;
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(15000) });
    meta = { upstream: URL, httpStatus: res.status };
    if (!res.ok) {
      error = { code: res.status, message: `HTTP ${res.status}` };
      status = "error";
      return;
    }
    const data = (await res.json()) as {
      features?: Array<{
        properties?: { mag?: number; place?: string; time?: number };
        geometry?: unknown;
      }>;
    };
    error = undefined;
    status = "ok";
    lastUpdateMs = Date.now();
    const features = Array.isArray(data.features) ? data.features : [];
    countLastHour = features.length;
    const last = features[0];
    if (last?.properties) {
      lastMag = typeof last.properties.mag === "number" ? last.properties.mag : null;
      lastPlace = typeof last.properties.place === "string" ? last.properties.place : null;
      lastTime =
        typeof last.properties.time === "number"
          ? new Date(last.properties.time).toISOString()
          : null;
    } else {
      lastMag = null;
      lastPlace = null;
      lastTime = null;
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

export const USGSDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
