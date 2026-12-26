/**
 * Flight Traffic Atmospheric Signal: poll /api/flight-atmosphere (adsb.lol / OpenSky).
 * Raw stress = variance in ground speed, vertical rate, track. EWMA on client.
 */
import type { AtmosphereSnapshot, DriverError, DriverMeta } from "./types";

const POLL_MS = 2_500; // 2.5s – svært hyppig
const API_URL = "/api/flight-atmosphere";
const FETCH_TIMEOUT_MS = 12_000;
const RAW_EWMA_ALPHA = 0.15;

const LAST_MAX = 50;
let status: AtmosphereSnapshot["status"] = "connecting";
let lastUpdateMs: number | null = null;
let stressRaw = 0;
let aircraftCount = 0;
let trackVar: number | null = null;
let lastDescriptor = "";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let userDisabled = false;
let pollInFlight = false; // a slow response must not pile up overlapping requests

function getSnapshot(): AtmosphereSnapshot {
  return {
    name: "atmosphere",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    stressRaw: Math.round(stressRaw * 1000) / 1000,
    aircraftCount,
    lastDescriptor: lastDescriptor || undefined,
  };
}

async function poll() {
  if (userDisabled || pollInFlight) return;
  pollInFlight = true;
  try {
    const res = await fetch(API_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok?: boolean;
      raw?: number;
      aircraftCount?: number;
      upstream?: string;
      cached?: boolean;
      error?: string;
      meta?: { velVar?: number; vertVar?: number; trackVar?: number };
    };
    meta = {
      upstream: data.upstream ?? API_URL,
      httpStatus: res.status,
      cached: data.cached ?? false,
    };
    if (!res.ok || !data.ok) {
      error = { code: res.status, message: data.error ?? `HTTP ${res.status}` };
      status = "error";
      lastDescriptor = `error: ${data.error ?? res.status}`;
      return;
    }
    error = undefined;
    status = "ok";
    lastUpdateMs = Date.now();
    const raw = typeof data.raw === "number" && Number.isFinite(data.raw) ? data.raw : 0;
    aircraftCount = typeof data.aircraftCount === "number" ? data.aircraftCount : 0;
    const tv = data.meta?.trackVar;
    trackVar = typeof tv === "number" && Number.isFinite(tv) ? tv : null;
    stressRaw = stressRaw ? stressRaw + RAW_EWMA_ALPHA * (raw - stressRaw) : raw;
    const drift = trackVar != null ? trackVar.toFixed(2) : "—";
    const s = `aircraft: ${aircraftCount}, driftVar: ${drift}`;
    lastDescriptor = s.length > LAST_MAX ? s.slice(0, LAST_MAX - 1) + "…" : s;
  } catch (e) {
    error = { message: e instanceof Error ? e.message : String(e) };
    status = "error";
    lastDescriptor = `error: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    pollInFlight = false;
  }
}

function start() {
  if (pollTimer || userDisabled) return;
  status = "connecting";
  lastDescriptor = "connecting…";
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

export const AtmosphereDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
