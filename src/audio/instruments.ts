import { filter, level, loop, mix, noise, peak, saw, shape, silence, strike } from './dsp';

const TAU = Math.PI * 2;
export const pitch = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Each instrument is one recorded-style note, played faster or slower for other pitches. */
export const INSTRUMENTS = {
  bass: {
    root: 38, render: () => {
      const x = saw(saw(silence(0.7), pitch(38), 0.5), pitch(38) * 1.004, 0.35, 1), sub = shape(silence(0.7), (_, t) => Math.sin(TAU * pitch(38) * t));
      // Two filters crossfaded stand in for one that closes while the note rings.
      const open = filter(x.slice(), 'low', 1500, 1.6), shut = filter(x, 'low', 260, 1);
      for (let i = 0; i < x.length; i++) { const t = i / 44100, k = Math.exp(-t / 0.07); x[i] = (open[i] * k + shut[i] * (1 - k) + sub[i] * 0.55) * Math.min(1, t / 0.004) * Math.min(1, (0.7 - t) / 0.05); }
      return level(x, 0.26);
    },
  },
  pluck: {
    root: 72, render: () => {
      const x = saw(saw(silence(0.6), pitch(72), 0.4), pitch(72) * 1.006, 0.4, 2);
      const open = filter(x.slice(), 'low', 5200, 1.2), shut = filter(x, 'low', 900, 1);
      for (let i = 0; i < x.length; i++) { const t = i / 44100, k = Math.exp(-t / 0.045); x[i] = (open[i] * k + shut[i] * (1 - k)) * Math.min(1, t / 0.002) * Math.exp(-t / 0.13); }
      return peak(x, 0.7);
    },
  },
  keys: {
    root: 60, render: () => {
      const f = pitch(60);
      return peak(shape(silence(1.6), (_, t) => (Math.sin(TAU * f * t + 1.5 * Math.exp(-t / 0.35) * Math.sin(TAU * f * t)) + 0.16 * Math.sin(TAU * f * 14 * t) * Math.exp(-t / 0.035)) * Math.min(1, t / 0.002) * Math.exp(-t / 0.5) * Math.min(1, (1.6 - t) / 0.1)), 0.7);
    },
  },
  /** Loops, so that a chord can be held for as long as needed. */
  pad: {
    root: 60, render: () => {
      const x = silence(3);
      for (const [cents, phase] of [[-11, 0], [-4, 2.1], [5, 4.4], [12, 1.3]] as const) saw(x, pitch(60) * 2 ** (cents / 1200), 0.25, phase, 5000);
      return level(loop(filter(x, 'low', 1100, 0.7), 1), 0.2);
    },
  },
  lead: {
    root: 72, render: () => {
      const f = pitch(72), x = silence(1.7);
      let a = 0;
      shape(x, (_, t) => {
        a += (TAU * f * (1 + 0.0045 * Math.min(1, Math.max(0, t - 0.18) / 0.25) * Math.sin(TAU * 5.4 * t))) / 44100;
        const s = Math.sin(a) + 0.42 * Math.sin(2 * a) + 0.3 * Math.sin(3 * a) + 0.12 * Math.sin(5 * a) + 0.35 * Math.sin(a * 1.0035 + 1);
        return s * Math.min(1, t / 0.018) * (0.72 + 0.28 * Math.exp(-t / 0.2)) * Math.min(1, (1.7 - t) / 0.12);
      });
      return level(filter(x, 'low', 3600), 0.24);
    },
  },
} as const;

export const DRUMS = {
  kick: () => peak(mix(shape(silence(0.38), (_, t) => Math.sin(TAU * (49 * t - (105 / 34) * (Math.exp(-34 * t) - 1))) * Math.exp(-t / 0.13)), shape(noise(0.02, 40), (v, t) => v * Math.exp(-t / 0.003)), 0.25), 0.95),
  clap: () => {
    const x = shape(filter(noise(0.32, 41), 'band', 1500, 0.9), (v, t) => v * (t < 0.03 ? Math.exp(-(t % 0.0105) / 0.004) : Math.exp(-(t - 0.03) / 0.075)));
    return peak(strike(x, 188, 0.05, 0.12), 0.7);
  },
  hat: () => peak(shape(filter(noise(0.08, 42), 'high', 7800), (v, t) => v * Math.exp(-t / 0.018)), 0.4),
  open: () => peak(shape(filter(noise(0.3, 43), 'high', 6900), (v, t) => v * Math.exp(-t / 0.085)), 0.4),
  shaker: () => peak(shape(filter(noise(0.1, 44), 'band', 5600, 0.9), (v, t) => v * Math.sin(Math.PI * Math.min(1, t / 0.09)) ** 1.5), 0.3),
  crash: () => peak(shape(filter(noise(1.8, 45), 'high', 3600), (v, t) => v * Math.exp(-t / 0.5)), 0.4),
} as const;
