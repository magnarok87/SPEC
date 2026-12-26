/**
 * BTC driver: Binance public WebSocket aggTrade stream.
 * Reconnect: jittered exponential backoff, thrash guard.
 */
import type { BTCSnapshot, DriverError } from "./types";

const WS_URL = "wss://stream.binance.com:9443/ws/btcusdt@aggTrade";
const EWMA_ALPHA = 0.1;
const SIGNED_RET_ALPHA = 0.4; // raskere respons på prisretning
const BACKOFF_BASE_MS = 1000;
const BACKOFF_FACTOR = 2;
const BACKOFF_MAX_MS = 30000;
const JITTER_FRAC = 0.2;
const THRASH_WINDOW_MS = 60_000;
const THRASH_MAX_ATTEMPTS = 5;
const THRASH_COOLDOWN_MS = 60_000;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = BACKOFF_BASE_MS;
let reconnectAttemptsInWindow = 0;
let thrashWindowStartMs = 0;
let thrashCooldownUntilMs = 0;
const LAST_MAX = 50;
let lastPrice: number | null = null;
let lastDescriptor = "";
let tradesPerSecEWMA = 0;
let volProxyEWMA = 0;
let volAbsEWMA = 0;
let signedRetEwma = 0;
let lastUpdateMs: number | null = null;
let tradeCountWindow = 0;
let windowStartMs = 0;
let status: BTCSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let userDisabled = false;

function jitteredDelay(baseMs: number): number {
  const j = 1 + (Math.random() * 2 - 1) * JITTER_FRAC;
  return Math.round(baseMs * j);
}

function getSnapshot(): BTCSnapshot {
  const base: BTCSnapshot = {
    name: "btc",
    status: userDisabled ? "error" : status,
    lastUpdateMs,
    error: userDisabled ? { message: "disabled" } : error,
    connected: status === "ok",
    lastPrice,
    tradesPerSec: Math.round(tradesPerSecEWMA * 100) / 100,
    tradesPerSecEWMA,
    volProxy: Math.round(volProxyEWMA * 1e8) / 1e8,
    volAbsEWMA,
    signedRetEwma,
    lastDescriptor: lastDescriptor || undefined,
  };
  return base;
}

function setLast(p: number, now: number) {
  const time = new Date(now).toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const s = `trade: ${p} @ ${time}`;
  lastDescriptor = s.length > LAST_MAX ? s.slice(0, LAST_MAX - 1) + "…" : s;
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
    ws = new WebSocket(WS_URL);
    ws.onopen = () => {
      status = "ok";
      error = undefined;
      reconnectDelayMs = BACKOFF_BASE_MS;
    };
    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data as string) as { p?: string; q?: string; E?: number };
        const p = data.p != null ? parseFloat(String(data.p)) : NaN;
        if (!Number.isFinite(p)) return;
        const now = Date.now();
        lastUpdateMs = now;
        if (lastPrice != null && Number.isFinite(lastPrice) && lastPrice > 0) {
          const ret = Math.abs(p - lastPrice);
          volProxyEWMA = volProxyEWMA ? volProxyEWMA + EWMA_ALPHA * (ret - volProxyEWMA) : ret;
          const logRet = Math.log(p / lastPrice); // negativ når pris går ned (p < lastPrice)
          signedRetEwma = signedRetEwma + SIGNED_RET_ALPHA * (logRet - signedRetEwma);
          const absLogRet = Math.abs(logRet);
          volAbsEWMA = volAbsEWMA ? volAbsEWMA + SIGNED_RET_ALPHA * (absLogRet - volAbsEWMA) : absLogRet;
        }
        lastPrice = p;
        setLast(p, now);
        tradeCountWindow++;
        if (windowStartMs === 0) windowStartMs = now;
        const elapsedSec = (now - windowStartMs) / 1000;
        if (elapsedSec >= 1) {
          const tps = tradeCountWindow / elapsedSec;
          tradesPerSecEWMA = tradesPerSecEWMA ? tradesPerSecEWMA + EWMA_ALPHA * (tps - tradesPerSecEWMA) : tps;
          tradeCountWindow = 0;
          windowStartMs = now;
        }
      } catch {
        // ignore parse errors
      }
    };
    ws.onerror = () => {
      error = { message: "WebSocket error" };
      status = "error";
    };
    ws.onclose = () => {
      ws = null;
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
  if (ws) {
    // Detach first: close() fires onclose later, which would reconnect after stop
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    ws.close();
    ws = null;
  }
  status = "connecting";
  reconnectDelayMs = BACKOFF_BASE_MS;
}

function start() {
  if (userDisabled || ws != null) return;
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

export const BTCDriver = {
  start,
  stop,
  enable,
  disable,
  isEnabled,
  getSnapshot,
};
