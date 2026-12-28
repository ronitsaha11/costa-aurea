import { describe, expect, it } from 'vitest';
import { filter, RATE, rms } from '../src/audio/dsp';
import { BANDS, bandGains, engineLoop, rpmAt, VOICES } from '../src/audio/engineSound';
import { DRUMS, INSTRUMENTS } from '../src/audio/instruments';
import { SAMPLES } from '../src/audio/samples';
import { ARP, BASS, CHORDS, drums, MELODY, STEPS } from '../src/audio/score';
import type { EngineVoice } from '../src/vehicle/carCatalog';

const LOOPS = ['wind', 'road', 'gravel', 'squeal', 'scrape', 'nitro', 'sea', 'cicadas', 'crowd'];
const voices = Object.keys(VOICES) as EngineVoice[];

/** Playable, audible, and free of the constant offset that clicks when a sound starts. */
function healthy(x: Float32Array) {
  let top = 0, sum = 0;
  for (const v of x) { if (!Number.isFinite(v)) throw new Error('not a number'); top = Math.max(top, Math.abs(v)); sum += v; }
  expect(top).toBeLessThanOrEqual(1);
  expect(top).toBeGreaterThan(0.05);
  expect(Math.abs(sum / x.length)).toBeLessThan(0.02);
}
/** The step from the last sample back to the first must be no bigger than ordinary steps inside. */
function seamless(x: Float32Array) {
  const steps = Float32Array.from({ length: x.length - 1 }, (_, i) => Math.abs(x[i + 1] - x[i])).sort();
  expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThanOrEqual(steps[steps.length - 1] * 1.05);
}
/** Strength of one frequency. */
function tone(x: Float32Array, freq: number) {
  let re = 0, im = 0;
  for (let i = 0; i < x.length; i++) { const a = (2 * Math.PI * freq * i) / RATE; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); }
  return Math.hypot(re, im) / x.length;
}

describe('engines', () => {
  it.each(voices)('%s loops are clean, seamless and even in loudness', (voice) => {
    for (const revs of BANDS) for (const load of [0, 1] as const) {
      const { rpm, samples } = engineLoop(voice, revs, load);
      healthy(samples); seamless(samples);
      expect(Math.abs(rpm / rpmAt(voice, revs) - 1)).toBeLessThan(0.02);
      expect(rms(samples)).toBeGreaterThan(0.1);
      expect(rms(samples)).toBeLessThan(0.25);
    }
  });
  it.each(voices.filter((v) => VOICES[v].firing.length))('%s sounds at its firing frequency', (voice) => {
    const { rpm, samples } = engineLoop(voice, 0.52, 1), fire = (rpm / 120) * VOICES[voice].firing.length;
    expect(tone(samples, fire)).toBeGreaterThan(4 * tone(samples, fire * 1.07));
  });
  /** Share of the energy above 800 Hz. */
  const bright = (v: EngineVoice, load: 0 | 1) => { const { samples: x } = engineLoop(v, 0.76, load); return (rms(filter(x.slice(), 'high', 800)) / rms(x)) ** 2; };
  it('gives every engine its own character', () => {
    expect(bright('v8', 1) * 1.3).toBeLessThan(bright('v12', 1));
    expect(bright('v12', 1)).toBeLessThan(bright('race', 1));
  });
  it.each(voices)('%s opens up under throttle', (v) => expect(bright(v, 1)).toBeGreaterThan(bright(v, 0) * 1.3));
  it('blends rev bands without a dip or a gap', () => {
    const out = BANDS.map(() => 0);
    for (let r = 0; r <= 1.05; r += 0.01) expect(bandGains(r, BANDS, out).reduce((a, g) => a + g * g, 0)).toBeCloseTo(1, 5);
  });
});

describe('samples', () => {
  it.each(Object.entries({ ...SAMPLES, ...DRUMS }))('%s is clean', (name, make) => {
    const x = make();
    healthy(x);
    if (LOOPS.includes(name)) seamless(x);
  });
  it.each(Object.entries(INSTRUMENTS))('%s is clean and in tune', (_, { root, render }) => {
    const x = render(), f = 440 * 2 ** ((root - 69) / 12);
    healthy(x);
    expect(tone(x, f)).toBeGreaterThan(3 * tone(x, f * 2 ** (1 / 12)));
  });
});

describe('score', () => {
  it('stays inside its bars, and on notes that suit the chord', () => {
    const scale = new Set([2, 4, 5, 7, 9, 10, 0]);
    const clashes: string[] = [];
    for (const [bar, notes] of Object.entries(MELODY)) {
      const chord = CHORDS[Number(bar)];
      let end = 0;
      for (const [step, pitch, length] of notes) {
        expect(step).toBeGreaterThanOrEqual(end);
        end = step + length;
        expect(scale.has(pitch % 12) || chord.notes.some((n) => n % 12 === pitch % 12)).toBe(true);
        // Held notes must not grind a semitone against the chord below.
        if (length >= 6 && chord.notes.some((n) => (pitch - n) % 12 === 1)) clashes.push(`bar ${bar}, note ${pitch}`);
      }
      expect(end).toBeLessThanOrEqual(STEPS);
    }
    expect(clashes).toEqual([]);
    expect(ARP).toHaveLength(STEPS);
    expect(BASS.every(([step]) => step < STEPS)).toBe(true);
    expect(drums(0, 0).map(([hit]) => hit)).toContain('crash');
  });
});
