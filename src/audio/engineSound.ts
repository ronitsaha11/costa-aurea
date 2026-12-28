import { createRng } from '../core/math';
import type { EngineVoice } from '../vehicle/carCatalog';
import { filter, level, RATE, shape } from './dsp';

const TAU = Math.PI * 2;

interface Voice {
  /** Crankshaft speed at rest and at the limiter, revolutions per minute. */
  idle: number; redline: number;
  /** When each cylinder fires, as a share of one cycle (two crank turns), and how loudly. */
  firing: readonly (readonly [at: number, gain: number])[];
  /** Resonances of exhaust and intake: frequency, sharpness, decibels. */
  body: readonly (readonly [number, number, number])[];
  /** Length of one exhaust pulse in seconds, how rough it is, and how hard the sound is driven. */
  pulse: number; rough: number; drive: number;
  /** How much the note tears open at full throttle. */
  bite: number;
  /** Highest frequency let through, off and on the throttle. */
  dull: number; bright: number;
  loudness: number;
}

const even = (n: number, gain: (i: number) => number) => Array.from({ length: n }, (_, i) => [i / n, gain(i)] as const);

export const VOICES: Record<EngineVoice, Voice> = {
  // Two banks of six, very slightly unequal: smooth, rising to a howl.
  v12: {
    idle: 1000, redline: 8600, firing: even(12, (i) => (i % 2 ? 0.8 : 1) * (1 + 0.1 * Math.sin(i * 2.4))),
    body: [[170, 1.1, 7], [520, 1.4, 8], [1250, 1.6, 7], [2900, 1.8, 5]], pulse: 0.0011, rough: 0.35, drive: 2.3, bite: 2.6, dull: 1500, bright: 9000, loudness: 1,
  },
  // Cross-plane crank: the banks fire unevenly, which is the burble.
  v8: {
    idle: 750, redline: 6800, firing: even(8, (i) => [1, 0.52, 0.95, 1.05, 0.5, 0.92, 0.55, 0.6][i]),
    body: [[85, 1.0, 9], [240, 1.3, 8], [620, 1.5, 6], [1700, 1.6, 3]], pulse: 0.0021, rough: 0.5, drive: 2.7, bite: 3.2, dull: 950, bright: 6200, loudness: 1.05,
  },
  // Ten cylinders and very high revs.
  race: {
    idle: 1900, redline: 11200, firing: even(10, (i) => (i % 2 ? 0.7 : 1) * (1 + 0.06 * Math.cos(i * 1.9))),
    body: [[330, 1.2, 5], [900, 1.5, 8], [2100, 1.7, 9], [4300, 2, 6]], pulse: 0.0007, rough: 0.3, drive: 2.8, bite: 3.2, dull: 2300, bright: 11500, loudness: 0.92,
  },
  electric: { idle: 900, redline: 15500, firing: [], body: [[260, 1, 4], [1900, 1.4, 3]], pulse: 0, rough: 0.05, drive: 1, bite: 0.6, dull: 5000, bright: 9000, loudness: 0.72 },
};

/** Motor orders for the electric car: a hum, the drive gears and the inverter. */
const ORDERS: readonly (readonly [order: number, off: number, on: number])[] = [[1, 0.5, 0.5], [2, 0.3, 0.35], [4, 0.1, 0.24], [6.5, 0.3, 0.55], [13, 0.1, 0.22], [19.5, 0.04, 0.1], [8.75, 0.12, 0.3]];

/** Revs at which loops are made. Playing them slightly faster or slower covers everything between. */
export const BANDS = [0.12, 0.3, 0.52, 0.76, 1] as const;
export const rpmAt = (voice: EngineVoice, revs: number) => VOICES[voice].idle + (VOICES[voice].redline - VOICES[voice].idle) * revs;

export interface EngineLoop { rpm: number; samples: Float32Array }

/** One seamless loop of an engine at steady revs, from its firing order. `load`: 0 coasting, 1 flat out. */
export function engineLoop(name: EngineVoice, revs: number, load: 0 | 1, seconds = 0.9): EngineLoop {
  const v = VOICES[name], wantedCycle = rpmAt(name, revs) / 120;
  // A whole, even number of cycles in a whole number of samples, so the end meets the start.
  const cycles = Math.max(2, Math.round((seconds * wantedCycle) / 2) * 2), n = Math.round((cycles / wantedCycle) * RATE);
  const cycle = (cycles * RATE) / n, x = new Float32Array(n), rng = createRng(Math.round(revs * 1000) + load * 77 + name.length * 999);

  if (!v.firing.length) {
    for (const [order, off, on] of ORDERS) {
      // Rounded to whole turns per loop, again so that it repeats cleanly.
      const step = (TAU * Math.round(order * 2 * cycles)) / n, g = load ? on : off, a0 = rng() * TAU;
      for (let i = 0; i < n; i++) x[i] += Math.sin(a0 + step * i) * g;
    }
  } else {
    const rise = v.pulse * 0.16, tail = Math.ceil(v.pulse * 9 * RATE);
    for (let c = 0; c < cycles; c++) for (const [at, gain] of v.firing) {
      // No two combustions are alike; coasting engines are the least regular.
      const strength = gain * (1 + (rng() - 0.5) * (load ? 0.14 : 0.42)), start = (c + at) / cycle * RATE + (rng() - 0.5) * v.pulse * 0.12 * RATE;
      const first = Math.ceil(start);
      for (let k = 0; k < tail; k++) {
        const t = (first + k - start) / RATE, body = Math.exp(-t / v.pulse) - Math.exp(-t / rise);
        // A pressure wave swings back below zero after it leaves the pipe.
        const wave = body - 0.55 * (Math.exp(-t / (v.pulse * 2.2)) - Math.exp(-t / (v.pulse * 0.9)));
        x[(first + k + n) % n] += strength * wave * (1 + (rng() - 0.5) * 2 * v.rough * (load ? 1 : 0.6));
      }
    }
  }
  filter(x, 'high', 32, 0.7, 0, true);
  for (const [freq, q, db] of v.body) filter(x, 'peak', freq, q, db, true);
  const edge = filter(x.slice(), 'high', 1300, 0.6, 0, true), bite = v.bite * (load ? 0.7 + 0.6 * revs : 0.12);
  for (let i = 0; i < n; i++) x[i] += edge[i] * bite;
  level(x, 0.3 * (load ? v.drive : 0.7));
  // Driving a lopsided wave shifts its middle, which would click whenever the sound starts or stops.
  filter(x, 'high', 24, 0.7, 0, true);
  filter(x, 'low', load ? v.bright * (0.55 + 0.45 * revs) : v.dull * (0.6 + 0.6 * revs), 0.8, 0, true);
  level(x, 0.2 * v.loudness);
  return { rpm: cycle * 120, samples: x };
}

/** Loudness of each band for the current revs: neighbours cross over at equal power, the rest are silent. */
export function bandGains(revs: number, at: readonly number[], out: number[]) {
  out.fill(0);
  const last = at.length - 1;
  if (revs <= at[0]) out[0] = 1;
  else if (revs >= at[last]) out[last] = 1;
  else {
    let i = 0;
    while (revs > at[i + 1]) i++;
    const t = ((revs - at[i]) / (at[i + 1] - at[i])) * (Math.PI / 2);
    out[i] = Math.cos(t); out[i + 1] = Math.sin(t);
  }
  return out;
}

/** The crack of unburnt fuel in a hot exhaust when the throttle shuts. */
export function backfire(seed: number) {
  const x = new Float32Array(Math.round(0.16 * RATE)), rng = createRng(seed);
  shape(x, (_, t) => (rng() * 2 - 1) * Math.exp(-t / 0.018) + 0.8 * Math.sin(TAU * (120 - 260 * t) * t) * Math.exp(-t / 0.03));
  filter(x, 'peak', 900, 1.2, 8); filter(x, 'low', 3800);
  return level(x, 0.13);
}
