/**
 * Automatic gain. Replaces the old "analysis gain" and per-source sliders.
 *
 * Two stages:
 *  - the input stage brings any sound source, quiet or loud, to the same working level
 *  - the source stage lets each signal (Low, Noise, ...) use its full range over time
 *
 * Both follow the loud parts of the last seconds, turn down quickly and turn up slowly, and hold
 * still in silence so room noise is never blown up.
 */

const follow = (from: number, to: number, dt: number, seconds: number) => from + (to - from) * (1 - Math.exp(-dt / seconds));

// ---------- Input stage ----------
const INPUT_TARGET_RMS = 0.3; // level of the loud parts; the beat detection is tuned for this
const INPUT_SILENCE_RMS = 0.003; // about -50 dB
const INPUT_MIN = 0.5;
const INPUT_MAX = 30;

export type InputGain = { gain: number; loud: number };
export const createInputGain = (gain = 2): InputGain => ({ gain, loud: 0 });

/** @param rms level of the signal before gain */
export function updateInputGain(state: InputGain, rms: number, dt: number): number {
  if (rms < INPUT_SILENCE_RMS) return state.gain;
  state.loud = state.loud === 0 ? rms : follow(state.loud, rms, dt, rms > state.loud ? 0.4 : 8);
  const wanted = Math.max(INPUT_MIN, Math.min(INPUT_MAX, INPUT_TARGET_RMS / state.loud));
  state.gain = follow(state.gain, wanted, dt, wanted < state.gain ? 0.3 : 2);
  return state.gain;
}

// ---------- Source stage ----------
const SOURCE_SILENCE = 0.03;
const SOURCE_MIN = 0.5;
const SOURCE_MAX = 3;

type SourceState = { peak: number; gain: number; at: number };
const sources = new Map<string, SourceState>();

/**
 * Scales one signal (0..1) so its recent peaks land on `target`.
 * May be called several times for the same moment; only elapsed time moves the gain.
 */
export function levelSource(id: string, value: number, target: number, nowMs: number): number {
  let s = sources.get(id);
  if (!s) {
    s = { peak: target, gain: 1, at: nowMs };
    sources.set(id, s);
  }
  const dt = Math.min(0.25, Math.max(0, (nowMs - s.at) / 1000));
  s.at = nowMs;
  if (dt > 0) {
    if (value > SOURCE_SILENCE) s.peak = follow(s.peak, value, dt, value > s.peak ? 0.25 : 12);
    const wanted = Math.max(SOURCE_MIN, Math.min(SOURCE_MAX, target / Math.max(0.01, s.peak)));
    s.gain = follow(s.gain, wanted, dt, wanted < s.gain ? 0.5 : 3);
  }
  return Math.min(1, value * s.gain);
}
