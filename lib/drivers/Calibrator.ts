/**
 * Rolling percentile calibrator: map raw values to 0..1 using P10/P90 over a time window.
 * Throttles percentile recompute to once per second. Uses smoothstep for soft clipping.
 */
const EPS = 1e-9;
const THROTTLE_MS = 1000;

export interface PercentileCalibratorOpts {
  windowMs: number;
  pLo: number;
  pHi: number;
  minSpan?: number;
  clampMin?: number;
  clampMax?: number;
}

interface Sample {
  x: number;
  t: number;
}

export interface Map01Result {
  y: number;
  lo: number;
  hi: number;
  /** Linear (x - lo) / span, before clamp/smoothstep; can be <0 or >1 */
  rawLinear: number;
  windowSeconds: number;
  sampleCount: number;
}

function smoothstep(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

export class PercentileCalibrator {
  private readonly windowMs: number;
  private readonly pLo: number;
  private readonly pHi: number;
  private readonly minSpan: number;
  private readonly clampMin: number | undefined;
  private readonly clampMax: number | undefined;
  private buffer: Sample[] = [];
  private lo = 0;
  private hi = 1;
  private lastRecomputeMs = 0;

  constructor(opts: PercentileCalibratorOpts) {
    this.windowMs = opts.windowMs;
    this.pLo = Math.max(0, Math.min(1, opts.pLo));
    this.pHi = Math.max(0, Math.min(1, opts.pHi));
    this.minSpan = opts.minSpan ?? 1e-6;
    this.clampMin = opts.clampMin;
    this.clampMax = opts.clampMax;
  }

  push(x: number, nowMs: number): void {
    const xClamp =
      this.clampMin != null || this.clampMax != null
        ? Math.max(this.clampMin ?? -Infinity, Math.min(this.clampMax ?? Infinity, x))
        : x;
    if (!Number.isFinite(xClamp)) return;
    const cutoff = nowMs - this.windowMs;
    this.buffer.push({ x: xClamp, t: nowMs });
    while (this.buffer.length > 0 && this.buffer[0].t < cutoff) {
      this.buffer.shift();
    }
  }

  private recompute(nowMs: number): void {
    if (nowMs - this.lastRecomputeMs < THROTTLE_MS && this.buffer.length > 0) return;
    this.lastRecomputeMs = nowMs;
    if (this.buffer.length < 2) {
      const v = this.buffer.length === 1 ? this.buffer[0].x : 0;
      this.lo = v - this.minSpan * 0.5;
      this.hi = v + this.minSpan * 0.5;
      return;
    }
    const xs = this.buffer.map((s) => s.x).filter((n) => Number.isFinite(n));
    if (xs.length === 0) return;
    xs.sort((a, b) => a - b);
    const n = xs.length;
    const iLo = Math.min(n - 1, Math.floor(this.pLo * n));
    const iHi = Math.min(n - 1, Math.ceil(this.pHi * (n - 1)));
    let lo = xs[iLo] ?? 0;
    let hi = xs[iHi] ?? lo + this.minSpan;
    if (hi - lo < this.minSpan) {
      const mid = (lo + hi) * 0.5;
      lo = mid - this.minSpan * 0.5;
      hi = mid + this.minSpan * 0.5;
    }
    this.lo = lo;
    this.hi = hi;
  }

  map01(x: number, nowMs?: number): Map01Result {
    const now = nowMs ?? Date.now();
    this.recompute(now);
    const xClamp =
      this.clampMin != null || this.clampMax != null
        ? Math.max(this.clampMin ?? -Infinity, Math.min(this.clampMax ?? Infinity, x))
        : x;
    const span = this.hi - this.lo + EPS;
    const rawLinear = (xClamp - this.lo) / span;
    const xN = Math.max(0, Math.min(1, rawLinear));
    const y = smoothstep(xN);
    return {
      y,
      lo: this.lo,
      hi: this.hi,
      rawLinear,
      windowSeconds: this.windowMs / 1000,
      sampleCount: this.buffer.length,
    };
  }
}
