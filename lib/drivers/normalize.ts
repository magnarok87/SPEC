/**
 * Normalizer utilities for influence computation.
 * Sane defaults, tuneable constants.
 */

export function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** Exponential moving average: prev + alpha * (next - prev) */
export function ema(prev: number, next: number, alpha: number): number {
  return prev + alpha * (next - prev);
}

/** Soft normalize for positive values: x / (x + k). Saturates toward 1 as x grows. */
export function softNormalize(x: number, k: number): number {
  if (k <= 0) return Number.isFinite(x) && x >= 0 ? clamp01(x) : 0;
  return x >= 0 ? x / (x + k) : 0;
}

/** Z-normalize: (x - mean) / std. Returns clamped to 0..1 using sigmoid-like mapping if needed. */
export function zNormalize(x: number, mean: number, std: number): number {
  if (!Number.isFinite(std) || std <= 0) return 0;
  const z = (x - mean) / std;
  return clamp01(0.5 + z * 0.2);
}

/** Minimal rolling stats over last N values for min/avg/max. */
export class RollingStats {
  private buf: number[] = [];
  private sum = 0;
  constructor(private readonly n: number) {}

  push(value: number): void {
    this.sum += value;
    this.buf.push(value);
    if (this.buf.length > this.n) {
      const out = this.buf.shift()!;
      this.sum -= out;
    }
  }

  get min(): number {
    if (this.buf.length === 0) return 0;
    return Math.min(...this.buf);
  }

  get max(): number {
    if (this.buf.length === 0) return 0;
    return Math.max(...this.buf);
  }

  get avg(): number {
    if (this.buf.length === 0) return 0;
    return this.sum / this.buf.length;
  }

  get count(): number {
    return this.buf.length;
  }
}
