import { createRng } from '../core/math';

/** Everything below is plain arithmetic on arrays: it runs behind the loading screen and in tests. */
export const RATE = 44100;
const TAU = Math.PI * 2;
export const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));

export function noise(seconds: number, seed: number) {
  const out = silence(seconds), rng = createRng(seed);
  for (let i = 0; i < out.length; i++) out[i] = rng() * 2 - 1;
  return out;
}

export type FilterKind = 'low' | 'high' | 'band' | 'peak';
/**
 * Second-order filter, in place. `wrap` runs the signal through twice and keeps the second pass, so a
 * loop enters its first sample in the state its last sample leaves behind and has no seam.
 */
export function filter(x: Float32Array, kind: FilterKind, freq: number, q = 0.7, gainDb = 0, wrap = false) {
  const w = (TAU * Math.min(freq, RATE * 0.45)) / RATE, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (gainDb / 40);
  let b0, b1, b2, a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  if (kind === 'low') { b1 = 1 - cos; b0 = b2 = b1 / 2; }
  else if (kind === 'high') { b1 = -1 - cos; b0 = b2 = -b1 / 2; }
  else if (kind === 'band') { b0 = alpha; b1 = 0; b2 = -alpha; }
  else { b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = b1; a2 = 1 - alpha / A; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let z1 = 0, z2 = 0;
  if (wrap) for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; }
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; x[i] = y; }
  return x;
}

export function mix(into: Float32Array, from: Float32Array, gain = 1, at = 0) {
  const start = Math.round(at * RATE), n = Math.min(from.length, into.length - start);
  for (let i = 0; i < n; i++) into[start + i] += from[i] * gain;
  return into;
}
export function shape(x: Float32Array, f: (v: number, t: number) => number) {
  for (let i = 0; i < x.length; i++) x[i] = f(x[i], i / RATE);
  return x;
}
export const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
/** Sets the loudness, then rounds off anything that would still be too loud to play. */
export function level(x: Float32Array, target: number) {
  const k = target / Math.max(rms(x), 1e-9);
  return shape(x, (v) => Math.tanh(v * k));
}
export function peak(x: Float32Array, target: number) {
  let top = 1e-9;
  for (const v of x) top = Math.max(top, Math.abs(v));
  return shape(x, (v) => (v / top) * target);
}
/** Turns any texture into a loop by fading its tail in under its own head. */
export function loop(x: Float32Array, fade = 0.25) {
  const f = Math.round(fade * RATE), out = x.slice(0, x.length - f);
  for (let i = 0; i < f; i++) out[i] = x[i] * Math.sqrt(i / f) + x[out.length + i] * Math.sqrt(1 - i / f);
  return out;
}
/** A decaying struck tone. */
export function strike(out: Float32Array, freq: number, decay: number, gain: number, at = 0) {
  for (let i = Math.round(at * RATE), k = 0; i < out.length; i++, k++) out[i] += Math.sin((TAU * freq * k) / RATE) * Math.exp(-k / RATE / decay) * gain;
  return out;
}
/** Band-limited sawtooth: summed harmonics, so high notes do not turn harsh. */
export function saw(out: Float32Array, freq: number, gain: number, phase = 0, top = 9000) {
  const n = Math.min(60, Math.floor(top / freq));
  for (let h = 1; h <= n; h++) {
    const step = (TAU * freq * h) / RATE, g = (gain / h) * 0.6;
    for (let i = 0, a = phase * h; i < out.length; i++, a += step) out[i] += Math.sin(a) * g;
  }
  return out;
}
