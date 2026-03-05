/**
 * GDELT driver: polling via /api/gdelt proxy. Measures flow = new unique URLs per poll.
 */
import type { GDELTSnapshot, DriverError, DriverMeta } from "./types";

const POLL_MS = 12000; // 12s for more frequent updates (was 15s)
const SEEN_MAX = 2000;
const FLOW_FAST_ALPHA = 0.35;
const FLOW_SLOW_ALPHA = 0.05;

const seenUrls: string[] = [];
const seenSet = new Set<string>();

const LAST_MAX = 50;
let lastHeadline: string | null = null;
let lastSource: string | null = null;
let lastDescriptor = "";
let docsCountWindow = 0;
let newPerPoll = 0;
let flowFast = 0;
let flowSlow = 0;
let lastUpdateMs: number | null = null;
let status: GDELTSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let meta: DriverMeta | undefined;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollCount = 0;
let userDisabled = false;

function addSeen(url: string | null): void {
  if (url == null || typeof url !== "string" || !url.trim()) return;
  if (seenSet.has(url)) return;
  seenSet.add(url);
  seenUrls.push(url);
  while (seenUrls.length > SEEN_MAX) {
    const old = seenUrls.shift()!;
    seenSet.delete(old);
  }
}

function getSnapshot(): GDELTSnapshot {
  return {
    name: "gdelt",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    meta,
    lastHeadline: lastHeadline ? (lastHeadline.length > 60 ? lastHeadline.slice(0, 57) + "..." : lastHeadline) : null,
    lastSource: lastSource ?? undefined,
    docsCountWindow,
    flowFast: Math.round(flowFast * 100) / 100,
    flowSlow: Math.round(flowSlow * 100) / 100,
    newPerPoll,
    lastDescriptor: lastDescriptor || undefined,
  };
}

async function poll() {
  if (userDisabled) return;
  try {
    const res = await fetch("/api/gdelt", { signal: AbortSignal.timeout(12000) });
    const data = (await res.json()) as {
      ok?: boolean;
      httpStatus?: number;
      upstream?: string;
      cached?: boolean;
      items?: Array<{ title?: string; url?: string; date?: string; source?: string }>;
      count?: number;
      error?: string;
    };
    if (!res.ok) {
      error = { code: res.status, message: data.error ?? `HTTP ${res.status}` };
      status = "error";
      meta = { upstream: data.upstream, httpStatus: res.status };
      return;
    }
    error = undefined;
    status = data.ok ? "ok" : "error";
    meta = {
      upstream: data.upstream,
      httpStatus: data.httpStatus ?? res.status,
      cached: data.cached,
    };
    if (data.ok && Array.isArray(data.items)) {
      lastUpdateMs = Date.now();
      pollCount++;
      const items = data.items;
      docsCountWindow = items.length;
      const newItems: typeof items = [];
      for (const it of items) {
        const url = it.url ?? null;
        if (url != null && typeof url === "string" && !seenSet.has(url)) {
          newItems.push(it);
          addSeen(url);
        }
      }
      const newCount = newItems.length;
      newPerPoll = newCount;
      const flowPerSec = newCount / (POLL_MS / 1000);
      flowFast = flowFast + FLOW_FAST_ALPHA * (flowPerSec - flowFast);
      flowSlow = flowSlow + FLOW_SLOW_ALPHA * (flowPerSec - flowSlow);
      const pick = (it: (typeof items)[0]) => {
        const title = it?.title ?? null;
        const src = it?.source ?? (it?.url ? (() => {
          try {
            return new URL(it.url as string).hostname;
          } catch {
            return null;
          }
        })() : null) ?? null;
        lastSource = src;
        return title != null ? (src ? `${title} - ${src}` : title) : null;
      };
      if (newItems.length > 0) {
        lastHeadline = pick(newItems[0]);
      } else if (items.length > 0) {
        const idx = pollCount % items.length;
        lastHeadline = pick(items[idx]);
      } else {
        lastHeadline = null;
        lastSource = null;
      }
      const h = lastHeadline ?? "";
      const src = lastSource ?? "";
      const s = src ? `headline: "${h.slice(0, 20)}…" - source: ${src}` : (h ? `headline: ${h}` : "");
      lastDescriptor = s.length > LAST_MAX ? s.slice(0, LAST_MAX - 1) + "…" : s;
    } else {
      error = { message: data.error ?? "upstream error" };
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

export const GDELTDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
