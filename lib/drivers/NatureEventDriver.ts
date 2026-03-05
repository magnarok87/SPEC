/**
 * NatureEventDriver: aggregates USGS, NOAA, SWPC into natureEnergy + natureTurbulence.
 * 10Hz decay loop; impulses from quakes and NWS alerts; SWPC adds slow baseline.
 */
import type { DriverError, NatureEventSnapshot } from "./types";
import { USGSDriver } from "./USGSDriver";
import { NOAADriver } from "./NOAADriver";
import { SWPCDriver } from "./SWPCDriver";

const TICK_MS = 100; // 10Hz
const ENERGY_DECAY_PER_TICK = 0.997; // slower decay = events linger longer, more perceived activity
const TURB_DECAY_PER_TICK = 0.98;

const MAG_MIN = 3.0;
const MAG_MAX = 7.0;

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function severityFromEventType(eventType: string | null): number {
  if (!eventType) return 0.4;
  const u = eventType.toUpperCase();
  if (u.includes("EXTREME")) return 1.0;
  if (u.includes("SEVERE")) return 0.8;
  if (u.includes("MODERATE")) return 0.5;
  if (u.includes("MINOR")) return 0.3;
  return 0.4;
}

function truncate(str: string | null, len: number): string | null {
  if (str == null) return null;
  return str.length <= len ? str : str.slice(0, len - 3) + "...";
}

let energy = 0;
let turbulence = 0;
let lastTriggerMs: number | null = null;
let lastEventText: string | null = null;
let lastUpdateMs: number | null = null;
let status: NatureEventSnapshot["status"] = "connecting";
let error: DriverError | undefined;
let tickTimer: ReturnType<typeof setInterval> | null = null;

let prevUsgsTime: string | null = null;
let prevNwsActiveCount = 0;
let prevNwsSignature = "";

function applyDecay() {
  energy *= ENERGY_DECAY_PER_TICK;
  turbulence *= TURB_DECAY_PER_TICK;
  energy = clamp01(energy);
  turbulence = clamp01(turbulence);
}

function tick() {
  applyDecay();
  const now = Date.now();

  try {
    const u = USGSDriver.getSnapshot();
    const n = NOAADriver.getSnapshot();
    const sw = SWPCDriver.getSnapshot();

    const anyOk = u.status === "ok" || n.status === "ok" || sw.status === "ok";
    if (anyOk) {
      status = "ok";
      error = undefined;
      lastUpdateMs = now;
    }

    if (u.status === "ok" && u.lastTime != null && u.lastTime !== prevUsgsTime) {
      prevUsgsTime = u.lastTime;
      const mag = u.lastMag ?? 0;
      const magN = clamp01((mag - MAG_MIN) / (MAG_MAX - MAG_MIN));
      const impulse = magN;
      energy = clamp01(Math.max(energy, impulse));
      turbulence = clamp01(Math.max(turbulence, impulse * 0.6));
      const placeShort = truncate(u.lastPlace, 30) ?? "—";
      lastEventText = `QUAKE M${mag.toFixed(1)} | ${placeShort}`;
      lastTriggerMs = now;
    }

    if (n.status === "ok") {
      const isNew = n.activeCount > prevNwsActiveCount;
      if (isNew && (n.lastEventType != null || n.lastArea != null)) {
        prevNwsActiveCount = n.activeCount;
        prevNwsSignature = `${n.lastEventType ?? ""}|${n.lastArea ?? ""}`;
        const impulse = severityFromEventType(n.lastEventType);
        energy = clamp01(Math.max(energy, impulse));
        turbulence = clamp01(Math.max(turbulence, impulse));
        const eventTypeUpper = (n.lastEventType ?? "Alert").toUpperCase();
        const areaShort = truncate(n.lastArea, 30) ?? "—";
        lastEventText = `${eventTypeUpper} | ${areaShort}`;
        lastTriggerMs = now;
      }
    }

    if (sw.status === "ok" && sw.kpIndex != null) {
      const kpN = clamp01(sw.kpIndex / 9);
      energy = clamp01(Math.max(energy, kpN * 0.5)); // stronger baseline for more activity (was 0.35)
      turbulence = clamp01(Math.max(turbulence, kpN * 0.25)); // was 0.15
    }
  } catch (e) {
    status = "error";
    error = { message: e instanceof Error ? e.message : String(e) };
  }
}

function getSnapshot(): NatureEventSnapshot {
  const meta: NatureEventSnapshot["meta"] = {};
  try {
    const u = USGSDriver.getSnapshot();
    const n = NOAADriver.getSnapshot();
    const sw = SWPCDriver.getSnapshot();
    if (u.status === "ok") meta.quakeCountLastHour = u.countLastHour;
    if (n.status === "ok") meta.nwsActiveCount = n.activeCount;
    if (sw.status === "ok") meta.kpIndex = sw.kpIndex;
  } catch {
    // ignore
  }
  const LAST_MAX = 50;
  const t = lastEventText ?? "";
  const lastDescriptor = t.length > LAST_MAX ? t.slice(0, LAST_MAX - 1) + "…" : (t || undefined);
  return {
    status,
    lastUpdateMs,
    energy,
    turbulence,
    lastEventText,
    lastTriggerMs,
    meta: Object.keys(meta).length > 0 ? meta : undefined,
    error,
    lastDescriptor,
  };
}

function start() {
  if (tickTimer) return;
  status = "connecting";
  tickTimer = setInterval(tick, TICK_MS);
}

function stop() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  status = "connecting";
}

/**
 * Dev-only: simulate a nature event (quake M6.2 + severe alert) for testing decay.
 */
function simulateEvent() {
  const now = Date.now();
  const magN = clamp01((6.2 - MAG_MIN) / (MAG_MAX - MAG_MIN));
  energy = clamp01(Math.max(energy, magN));
  turbulence = clamp01(Math.max(turbulence, magN * 0.6));
  lastEventText = "QUAKE M6.2 | [SIMULATED]";
  lastTriggerMs = now;

  const severeImpulse = 0.8;
  energy = clamp01(Math.max(energy, severeImpulse));
  turbulence = clamp01(Math.max(turbulence, severeImpulse));
  lastEventText = "SEVERE | [SIMULATED ALERT]";
  lastTriggerMs = now;

  status = "ok";
  lastUpdateMs = now;
  error = undefined;
}

export const NatureEventDriver = {
  start,
  stop,
  getSnapshot,
  simulateEvent,
};
