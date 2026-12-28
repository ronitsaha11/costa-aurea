import type { EngineVoice } from '../vehicle/carCatalog';
import { RATE } from './dsp';
import { BANDS } from './engineSound';
import { ALL_SOUNDS, render, type Sound, type SoundName } from './render';

/** Opponents are heard from a distance, so two rev bands do. */
export const RIVAL_BANDS = [1, 3] as const;

/** Every sound in the game. Nothing is downloaded: a worker computes them, and anything it has not got to yet is made on the spot. */
export class SoundBank {
  private readonly raw = new Map<SoundName, Sound>();
  private readonly buffers = new Map<SoundName, { buffer: AudioBuffer; rpm: number }>();
  private worker: Worker | null = null;

  /** Starts computing in the order things are needed. */
  prepare(mine: EngineVoice, all: readonly EngineVoice[]) {
    const engine = (voice: EngineVoice, bands: readonly number[], loads: readonly (0 | 1)[]) => bands.flatMap((b) => loads.map((l) => `engine/${voice}/${b}/${l}` as const));
    const every = BANDS.map((_, i) => i);
    const jobs = [...new Set<SoundName>([...engine(mine, every, [0, 1]), ...ALL_SOUNDS, ...all.flatMap((v) => engine(v, RIVAL_BANDS, [1])), ...all.flatMap((v) => engine(v, every, [0, 1]))])];
    try {
      const worker = (this.worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' }));
      let left = jobs.length;
      worker.onmessage = ({ data }: MessageEvent<Sound & { name: SoundName }>) => {
        if (!this.buffers.has(data.name)) this.raw.set(data.name, data);
        if (--left === 0) this.stop();
      };
      worker.onerror = (e) => { e.preventDefault(); console.warn('Sound worker unavailable, computing sounds when needed'); this.stop(); };
      worker.postMessage(jobs);
    } catch (e) { console.warn('Sound worker unavailable, computing sounds when needed', e); }
  }
  private stop() { this.worker?.terminate(); this.worker = null; }

  get(name: SoundName) {
    let b = this.buffers.get(name);
    if (!b) {
      const { samples, rpm } = this.raw.get(name) ?? render(name);
      const buffer = new AudioBuffer({ length: samples.length, numberOfChannels: 1, sampleRate: RATE });
      buffer.getChannelData(0).set(samples);
      this.buffers.set(name, (b = { buffer, rpm }));
      this.raw.delete(name);
    }
    return b;
  }
  buffer(name: SoundName) { return this.get(name).buffer; }
}
