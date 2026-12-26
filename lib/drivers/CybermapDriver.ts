/**
 * Cybermap driver: poll /api/cybermap (BruteSight honeypot stats).
 * rawCount = total hits last 24h; flow = d(rawCount)/dt; flow variance = pressure.
 */
import type { CybermapSnapshot, DriverError, DriverMeta } from "./types";

const POLL_MS = 1_000; // 1s holder
const FETCH_TIMEOUT_MS = 8_000;
const FLOW_EWMA_ALPHA = 0.35;
const VARIANCE_WINDOW = 20; // samples for rolling variance
const LAST_MAX = 55;

let status: CybermapSnapshot["status"] = "connecting";
let lastUpdateMs: number | null = null;
let rawCount = 0;
let lastRawCount: number | null = null;
let lastTs: number | null = null;
let flowPerSecond = 0;
let flowPerSecondEWMA = 0;
const flowHistory: number[] = [];
let flowVariance = 0;
let lastDescriptor = "";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let userDisabled = false;
let pollInFlight = false; // a slow response must not pile up overlapping requests

function varianceOf(arr: number[]): number {
  if (arr.length < 2) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return arr.reduce((s, x) => s + (x - mean) ** 2, 0) / (arr.length - 1);
}

function getSnapshot(): CybermapSnapshot {
  return {
    name: "cybermap",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    flowPerSecond: Math.round(flowPerSecond * 100) / 100,
    flowVariance: Math.round(flowVariance * 1000) / 1000,
    rawCount,
    lastDescriptor: lastDescriptor || undefined,
  };
}

async function poll() {
  if (userDisabled || pollInFlight) return;
  pollInFlight = true;
  try {
    const res = await fetch("/api/cybermap", { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok?: boolean;
      rawCount?: number;
      timestamp?: number;
      error?: string;
      cached?: boolean;
      parsed?: boolean;
      parseError?: string;
    };
    meta = { upstream: "/api/cybermap", httpStatus: res.status, cached: data.cached ?? false };
    if (!res.ok || !data.ok) {
      error = { code: res.status, message: data.error ?? `HTTP ${res.status}` };
      status = "error";
      lastDescriptor = `error: ${data.error ?? res.status}`;
      return;
    }
    error = undefined;
    status = "ok";
    const now = data.timestamp ?? Date.now();
    lastUpdateMs = now;
    const count = typeof data.rawCount === "number" && Number.isFinite(data.rawCount) ? Math.max(0, data.rawCount) : 0;

    // Flow = d(rawCount)/dt; handle daily reset (count drops)
    let flow = 0;
    if (lastRawCount != null && lastTs != null && lastTs < now) {
      const dtSec = (now - lastTs) / 1000;
      if (dtSec > 0) {
        if (count >= lastRawCount) {
          flow = (count - lastRawCount) / dtSec;
        }
      }
    }
    // Baseline når flow=0: rawCount = hits + topC*2 + recent*3 (større tall)
    const BASELINE_SCALE = 20000;
    const flowWithBaseline = Math.max(flow, count > 0 ? count / BASELINE_SCALE : 0);
    lastRawCount = count;
    rawCount = count;
    lastTs = now;

    flowPerSecondEWMA = flowPerSecondEWMA
      ? flowPerSecondEWMA + FLOW_EWMA_ALPHA * (flowWithBaseline - flowPerSecondEWMA)
      : flowWithBaseline;
    flowPerSecond = flowPerSecondEWMA;

    flowHistory.push(flowPerSecond);
    while (flowHistory.length > VARIANCE_WINDOW) flowHistory.shift();
    flowVariance = varianceOf(flowHistory);

    const parseFailed = data.parsed === false && count === 0 && !data.cached;
    lastDescriptor = parseFailed && data.parseError
      ? `parse fail: ${data.parseError.slice(0, 35)}…`
      : `flow/s=${flowPerSecond.toFixed(2)} var=${flowVariance.toFixed(2)} raw=${rawCount}`;
    if (lastDescriptor.length > LAST_MAX) lastDescriptor = lastDescriptor.slice(0, LAST_MAX - 1) + "…";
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

export const CybermapDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
