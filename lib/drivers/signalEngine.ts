/**
 * signalEngine: Stabil, forutsigbar og "musikalsk" respons for verdensdata-parametere.
 * Framerate-uavhengig (delta time). Alle verdier clamped [0, 1].
 */

// ---------------------------------------------------------------------------
// Konstantar
// ---------------------------------------------------------------------------
export const NATURE_DECAY_S = 10;
export const WIKI_DECAY_S = 0.5;
export const BTC_SENSITIVITY = 1_500_000; // 10x fra 150k
export const GOLD_SENSITIVITY = 1_000_000; // 10x fra 100k
export const TAU_PRICE = 1.0;
export const TAU_VOLUME = 2.0;
export const TAU_FREQ = 1.5;
export const EXPECTED_MAX_RATE_ATMO = 6.0;  // Høyere – unngå statisk 1.0
export const EXPECTED_MAX_RATE_CYBER = 2.0; // Lavere – flow 0.25 → 0.12, synlig
export const WINDOW_60S_SAMPLES = 120; // ~60s ved 0.5s mellom kvar

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** Framerate-uavhengig smooth: lerp mot target med exp(-dt/tau) */
function smoothToward(current: number, target: number, dtSec: number, tau: number): number {
  if (tau <= 0) return target;
  const alpha = 1 - Math.exp(-dtSec / tau);
  return current + alpha * (target - current);
}

/** Rolling min/max over N samples */
class RollingRange {
  private buf: number[] = [];
  private readonly n: number;
  private _min = 0;
  private _max = 0;

  constructor(n: number) {
    this.n = n;
  }

  push(x: number): void {
    this.buf.push(x);
    if (this.buf.length > this.n) this.buf.shift();
    if (this.buf.length >= 2) {
      this._min = Math.min(...this.buf);
      this._max = Math.max(...this.buf);
    } else if (this.buf.length === 1) {
      this._min = this._max = this.buf[0];
    }
  }

  get min(): number {
    return this._min;
  }
  get max(): number {
    return this._max;
  }
  get count(): number {
    return this.buf.length;
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let natureValue = 0;
let lastNatureEventTs = 0;
let prevNatureTriggerMs = 0;

let wikiValue = 0;
let lastWikiPostTs = 0;
let prevWikiUpdateMs = 0;

let btcValue = 0.5;
let goldValue = 0.5;

let gdeltValue = 0.5;
const gdeltRange = new RollingRange(WINDOW_60S_SAMPLES);

let atmosphereValue = 0.5;
const atmosphereRange = new RollingRange(WINDOW_60S_SAMPLES);

let cybermapValue = 0.5;
const cybermapRange = new RollingRange(WINDOW_60S_SAMPLES);

// ---------------------------------------------------------------------------
// Input-typar (frå drivers)
// ---------------------------------------------------------------------------
export interface SignalEngineInput {
  nowMs: number;
  dtSec: number;
  nature: { lastTriggerMs: number | null; status: string };
  wiki: { lastUpdateMs: number | null; status: string };
  btc: { lastPrice: number | null; signedRetEwma: number; status: string };
  gold: { lastPrice: number | null; signedRetEwma: number; status: string };
  gdelt: { flowFast: number; status: string };
  atmosphere: { stressRaw: number; status: string };
  cybermap: { flowPerSecond: number; status: string };
}

export interface SignalEngineOutput {
  nature: number;
  btc: number;
  gold: number;
  wiki: number;
  gdelt: number;
  atmosphere: number;
  cybermap: number;
}

// ---------------------------------------------------------------------------
// Hovudfunksjon
// ---------------------------------------------------------------------------
export function computeSignals(input: SignalEngineInput): SignalEngineOutput {
  const { nowMs, dtSec } = input;
  const ok = (s: string) => s === "ok";

  // 1) Nature: event → 1, lineær decay til 0 over 10s
  const natureTrigger = input.nature.lastTriggerMs ?? 0;
  if (ok(input.nature.status) && natureTrigger > 0 && natureTrigger !== prevNatureTriggerMs) {
    natureValue = 1;
    lastNatureEventTs = natureTrigger;
    prevNatureTriggerMs = natureTrigger;
  } else if (!ok(input.nature.status)) {
    prevNatureTriggerMs = 0;
  }
  const elapsedNature = (nowMs - lastNatureEventTs) / 1000;
  if (lastNatureEventTs > 0) {
    natureValue = clamp01(Math.max(0, 1 - elapsedNature / NATURE_DECAY_S));
  } else {
    natureValue = 0;
  }

  // 2) Wiki: event → 1, lineær decay til 0 over 1s
  const wikiUpdate = input.wiki.lastUpdateMs ?? 0;
  if (ok(input.wiki.status) && wikiUpdate > 0 && wikiUpdate !== prevWikiUpdateMs) {
    wikiValue = 1;
    lastWikiPostTs = wikiUpdate;
    prevWikiUpdateMs = wikiUpdate;
  } else if (!ok(input.wiki.status)) {
    prevWikiUpdateMs = 0;
  }
  const elapsedWiki = (nowMs - lastWikiPostTs) / 1000;
  if (lastWikiPostTs > 0) {
    wikiValue = clamp01(Math.max(0, 1 - elapsedWiki / WIKI_DECAY_S));
  } else {
    wikiValue = 0;
  }

  // 3) BTC: signedRet (log-return) → target via tanh, smooth. pct ~ 0.001–0.02
  if (ok(input.btc.status)) {
    const pct = input.btc.signedRetEwma ?? 0;
    const target = 0.5 + 0.5 * Math.tanh(pct * BTC_SENSITIVITY);
    btcValue = smoothToward(btcValue, target, dtSec, TAU_PRICE);
  } else {
    btcValue = smoothToward(btcValue, 0.5, dtSec, TAU_PRICE);
  }

  // 4) Gold: same som BTC
  if (ok(input.gold.status)) {
    const pct = input.gold.signedRetEwma ?? 0;
    const target = 0.5 + 0.5 * Math.tanh(pct * GOLD_SENSITIVITY);
    goldValue = smoothToward(goldValue, target, dtSec, TAU_PRICE);
  } else {
    goldValue = smoothToward(goldValue, 0.5, dtSec, TAU_PRICE);
  }

  // 5) GDELT: volum normalisert til rolling min/max, smooth
  if (ok(input.gdelt.status)) {
    const count = input.gdelt.flowFast ?? 0;
    gdeltRange.push(count);
    const lo = gdeltRange.min;
    const hi = Math.max(gdeltRange.max, lo + 0.01);
    const norm = clamp01((count - lo) / (hi - lo));
    gdeltValue = smoothToward(gdeltValue, norm, dtSec, TAU_VOLUME);
  } else {
    gdeltValue = smoothToward(gdeltValue, 0.5, dtSec, TAU_VOLUME);
  }

  // 6) Atmosphere: stressRaw → relativ min/max. Ved flat data: absolutt skala (stress/EXPECTED_MAX)
  if (ok(input.atmosphere.status)) {
    const stress = input.atmosphere.stressRaw ?? 0;
    atmosphereRange.push(stress);
    const lo = atmosphereRange.min;
    const hi = Math.max(atmosphereRange.max, lo + 0.01);
    const span = hi - lo;
    const useRelative = atmosphereRange.count >= 2 && span > 0.15; // trenger reell variasjon
    const norm = useRelative
      ? clamp01((stress - lo) / span)
      : clamp01(stress / EXPECTED_MAX_RATE_ATMO);
    atmosphereValue = smoothToward(atmosphereValue, norm, dtSec, TAU_FREQ);
  } else {
    atmosphereValue = smoothToward(atmosphereValue, 0.5, dtSec, TAU_FREQ);
  }

  // 7) Cybermap: flowPerSecond. Ved flat data (span liten): bruk absolutt skala slik at baseline vises
  if (ok(input.cybermap.status)) {
    const flow = input.cybermap.flowPerSecond ?? 0;
    cybermapRange.push(flow);
    const lo = cybermapRange.min;
    const hi = Math.max(cybermapRange.max, lo + 0.01);
    const span = hi - lo;
    const useRelative = cybermapRange.count >= 2 && span > 0.1; // trenger reell variasjon
    const norm = useRelative
      ? clamp01((flow - lo) / span)
      : flow <= 0 ? 0 : clamp01(flow / EXPECTED_MAX_RATE_CYBER);
    cybermapValue = smoothToward(cybermapValue, norm, dtSec, TAU_FREQ);
  } else {
    cybermapValue = smoothToward(cybermapValue, 0.5, dtSec, TAU_FREQ);
  }

  return {
    nature: clamp01(natureValue),
    btc: clamp01(btcValue),
    gold: clamp01(goldValue),
    wiki: clamp01(wikiValue),
    gdelt: clamp01(gdeltValue),
    atmosphere: clamp01(atmosphereValue),
    cybermap: clamp01(cybermapValue),
  };
}
