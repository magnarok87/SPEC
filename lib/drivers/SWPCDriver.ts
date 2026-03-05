/**
 * NOAA SWPC Space Weather driver: polling via /api/swpc every 60s.
 * Meta: upstream, httpStatus, cached from proxy response.
 */
import type { SWPCSnapshot, DriverError, DriverMeta } from "./types";

const POLL_MS = 60000;

let kpIndex: number | null = null;
let lastUpdateMs: number | null = null;
let status: SWPCSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let userDisabled = false;

function getSnapshot(): SWPCSnapshot {
  return {
    name: "swpc",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    kpIndex,
  };
}

async function poll() {
  if (userDisabled) return;
  try {
    const res = await fetch("/api/swpc", { signal: AbortSignal.timeout(15000) });
    const data = (await res.json()) as {
      kpIndex?: number;
      meta?: { upstream?: string; httpStatus?: number; cached?: boolean };
      error?: string;
    };
    meta = data.meta ?? { upstream: "services.swpc.noaa.gov", httpStatus: res.status };
    if (!res.ok) {
      error = { code: res.status, message: data.error ?? `HTTP ${res.status}` };
      status = "error";
      return;
    }
    error = undefined;
    status = "ok";
    lastUpdateMs = Date.now();
    const k = data.kpIndex;
    kpIndex = typeof k === "number" && Number.isFinite(k) ? k : null;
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

export const SWPCDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
