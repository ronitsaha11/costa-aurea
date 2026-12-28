import { createRng } from '../core/math';
import { filter, level, loop, mix, noise, peak, shape, silence, strike } from './dsp';

const TAU = Math.PI * 2;

/** Slow random movement between 0 and 1, for surf, gusts and voices. */
function drift(seconds: number, perSecond: number, seed: number) {
  const rng = createRng(seed), points = Array.from({ length: Math.ceil(seconds * perSecond) + 2 }, rng);
  return (t: number) => {
    const u = t * perSecond, i = Math.floor(u), f = u - i, k = f * f * (3 - 2 * f);
    return points[i] * (1 - k) + points[i + 1] * k;
  };
}
const texture = (seconds: number, seed: number, low: number, high: number) => filter(filter(noise(seconds + 0.25, seed), 'low', high), 'high', low);

/** All sounds that are not engines or music. Loops are seamless; the others play once. */
export const SAMPLES = {
  wind: () => level(loop(mix(texture(2.6, 1, 60, 520), texture(2.6, 2, 900, 2600), 0.22)), 0.2),
  /** Rolling tyres and road surface. */
  road: () => level(loop(texture(2.1, 3, 70, 340)), 0.2),
  gravel: () => {
    const x = texture(2, 4, 300, 3200), rng = createRng(5);
    for (let i = 0; i < 260; i++) mix(x, shape(noise(0.012, i + 50), (v, t) => v * Math.exp(-t / 0.003)), 0.6 + rng() * 1.6, rng() * 2.1);
    return level(loop(x), 0.2);
  },
  /** Rubber sticking and slipping: an unsteady howl with noise around it. */
  squeal: () => {
    const x = silence(2.25), wander = drift(2.5, 13, 6), rough = drift(2.5, 45, 7);
    let a = 0, b = 0;
    shape(x, (_, t) => {
      const f = 790 + 90 * wander(t) + 40 * rough(t);
      a += (TAU * f) / 44100; b += (TAU * f * 1.32) / 44100;
      return (Math.sin(a) + 0.42 * Math.sin(2 * a + 1) + 0.3 * Math.sin(3 * a) + 0.5 * Math.sin(b)) * (0.45 + 0.55 * rough(t));
    });
    return level(loop(mix(x, filter(noise(2.25, 8), 'band', 1300, 0.8), 1.5)), 0.2);
  },
  /** Metal along a concrete wall. */
  scrape: () => {
    const x = texture(1.8, 9, 500, 5200), grit = drift(2.2, 70, 10);
    for (const f of [640, 1130, 1790, 2870]) filter(x, 'peak', f, 6, 9);
    return level(loop(shape(x, (v, t) => v * (0.25 + grit(t)))), 0.2);
  },
  nitro: () => {
    const x = mix(texture(1.8, 11, 900, 6500), texture(1.8, 12, 60, 260), 2.2), flutter = drift(2.2, 38, 13);
    return level(loop(shape(x, (v, t) => v * (0.7 + 0.5 * flutter(t)))), 0.2);
  },
  sea: () => {
    const wash = [drift(9, 0.45, 14), drift(9, 0.33, 15)], x = silence(8.25);
    const hiss = texture(8, 16, 700, 4200), low = texture(8, 17, 70, 460);
    for (let i = 0; i < x.length; i++) { const t = i / 44100; x[i] = hiss[i] * wash[0](t) ** 2 * 0.8 + low[i] * (0.35 + wash[1](t)); }
    return level(loop(x, 1), 0.16);
  },
  /** Cicadas on the hot hillside. */
  cicadas: () => {
    const x = silence(3.25), swell = drift(3.5, 1.4, 18), bed = filter(noise(3.25, 19), 'band', 5200, 3.5);
    return level(loop(shape(x, (_, t) => {
      const chirp = Math.max(0, Math.sin(TAU * 17 * t)) ** 3 * Math.max(0, Math.sin(TAU * 146 * t));
      return bed[Math.floor(t * 44100)] * (0.2 + chirp) * (0.5 + swell(t));
    })), 0.12);
  },
  /** Many voices at once, none of them saying anything. */
  crowd: () => {
    const x = silence(5.25), rng = createRng(20);
    for (let i = 0; i < 46; i++) {
      const length = 0.35 + rng() * 0.8, f = (rng() < 0.5 ? 118 : 205) * (0.85 + rng() * 0.4), bend = (rng() - 0.4) * 0.3, call = silence(length), formant = 480 + rng() * 900;
      let a = 0;
      shape(call, (_, t) => {
        const k = t / length;
        a += (TAU * f * (1 + bend * k + 0.012 * Math.sin(TAU * 5.5 * t))) / 44100;
        return ((a / TAU) % 1 - 0.5) * Math.sin(Math.PI * k) ** 1.5;
      });
      mix(x, filter(filter(call, 'band', formant, 2.2), 'low', 3000), 0.8, rng() * (5.25 - length));
    }
    return level(loop(mix(x, texture(5, 21, 350, 1900), 0.16), 0.5), 0.16);
  },
  cheer: () => {
    const x = mix(texture(3.4, 22, 500, 3300), filter(noise(3.65, 23), 'band', 1050, 1.6), 1.6), rng = createRng(24);
    for (let i = 0; i < 9; i++) {
      const at = 0.15 + rng() * 1.8, whistle = silence(0.5), f = 1900 + rng() * 900;
      let a = 0;
      shape(whistle, (_, t) => { a += (TAU * (f + 700 * Math.sin(t * 7))) / 44100; return Math.sin(a) * Math.sin((Math.PI * t) / 0.5); });
      mix(x, whistle, 0.035, at);
    }
    return level(shape(x, (v, t) => v * Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 1.4) / 0.75)), 0.17);
  },
  gull: () => {
    const x = silence(1.5);
    for (const [at, f, length] of [[0, 1500, 0.3], [0.36, 1650, 0.24], [0.66, 1560, 0.22], [0.94, 1450, 0.34]] as const) {
      const call = silence(length);
      let a = 0;
      shape(call, (_, t) => {
        const k = t / length;
        a += (TAU * f * (0.72 + 0.5 * Math.sin(Math.PI * Math.min(k * 1.25, 1)))) / 44100;
        return (Math.sin(a) + 0.5 * Math.sin(2 * a) + 0.3 * Math.sin(3 * a)) * Math.sin(Math.PI * k) ** 0.8;
      });
      mix(x, call, 1, at);
    }
    return level(filter(x, 'high', 900), 0.09);
  },
  /** Body against wall: a low thump, crumpling panels and loose debris. */
  crash: () => {
    const x = shape(silence(0.9), (_, t) => Math.sin(TAU * (74 - 40 * t) * t) * Math.exp(-t / 0.09) * 1.5);
    mix(x, filter(shape(noise(0.9, 25), (v, t) => v * (Math.exp(-t / 0.05) + 0.3 * Math.exp(-t / 0.22))), 'low', 3400), 0.9);
    for (const [f, d, g] of [[212, 0.12, 0.3], [387, 0.1, 0.24], [731, 0.08, 0.17], [1243, 0.07, 0.1], [2130, 0.05, 0.07]] as const) strike(x, f, d, g);
    const rng = createRng(26);
    for (let i = 0; i < 14; i++) strike(x, 1500 + rng() * 3500, 0.012, 0.09 * rng(), 0.08 + rng() * 0.6);
    return peak(x, 0.9);
  },
  /** Car against car: shorter and more hollow. */
  knock: () => {
    const x = shape(silence(0.4), (_, t) => Math.sin(TAU * 105 * t) * Math.exp(-t / 0.05));
    mix(x, filter(shape(noise(0.4, 27), (v, t) => v * Math.exp(-t / 0.028)), 'low', 2100), 0.8);
    for (const [f, d, g] of [[165, 0.09, 0.4], [298, 0.07, 0.3], [560, 0.05, 0.18]] as const) strike(x, f, d, g);
    return peak(x, 0.8);
  },
  shift: () => peak(mix(strike(strike(silence(0.12), 190, 0.02, 0.8), 1450, 0.008, 0.25), shape(noise(0.12, 28), (v, t) => v * Math.exp(-t / 0.01)), 0.5), 0.5),
  kerb: () => peak(filter(filter(shape(silence(0.09), (_, t) => Math.sin(TAU * 74 * t) * Math.exp(-t / 0.02)), 'low', 340), 'high', 45), 0.7),
  /** Echo of the gallery tunnel, as an impulse response. */
  tunnel: () => peak(filter(shape(noise(1.5, 29), (v, t) => v * Math.exp(-t / 0.34) * (t < 0.012 ? 0.2 : 1)), 'low', 2900), 0.5),
} as const;
export type SampleName = keyof typeof SAMPLES;
