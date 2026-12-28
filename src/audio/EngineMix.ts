import type { EngineVoice } from '../vehicle/carCatalog';
import { BANDS, bandGains, rpmAt } from './engineSound';
import type { SoundBank } from './SoundBank';

interface Layer { rpm: number; load: 0 | 1; at: number; src: AudioBufferSourceNode; gain: GainNode }

/** One running engine: loops at several revs, each sped up or slowed to the exact revs and faded in when it fits. */
export class EngineMix {
  readonly out: GainNode;
  private readonly layers: Layer[] = [];
  private readonly at: number[];
  private readonly shares: number[];

  constructor(private readonly ctx: BaseAudioContext, bank: SoundBank, private readonly voice: EngineVoice, bands: readonly number[], loads: readonly (0 | 1)[]) {
    this.out = new GainNode(ctx, { gain: 0 });
    this.at = bands.map((b) => BANDS[b]);
    this.shares = bands.map(() => 0);
    bands.forEach((band, i) => loads.forEach((load) => {
      const { rpm, buffer } = bank.get(`engine/${voice}/${band}/${load}`);
      const src = new AudioBufferSourceNode(ctx, { buffer, loop: true }), gain = new GainNode(ctx, { gain: 0 });
      src.connect(gain).connect(this.out);
      src.start(0, Math.random() * buffer.duration);
      this.layers.push({ rpm, load, at: i, src, gain });
    }));
  }

  /** `load` 0..1 blends coasting into pulling; `shift` is the Doppler factor. */
  update(revs: number, load: number, volume: number, shift = 1, ease = 0.03) {
    const t = this.ctx.currentTime, rpm = rpmAt(this.voice, revs) * shift, both = this.layers.some((l) => l.load === 0);
    bandGains(revs, this.at, this.shares);
    for (const l of this.layers) {
      l.src.playbackRate.setTargetAtTime(rpm / l.rpm, t, ease);
      l.gain.gain.setTargetAtTime(this.shares[l.at] * (both ? (l.load ? Math.sin(load * 1.571) : Math.cos(load * 1.571) * 0.75) : 1), t, 0.035);
    }
    this.out.gain.setTargetAtTime(volume, t, 0.04);
  }

  stop() {
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(0, t, 0.03);
    for (const l of this.layers) l.src.stop(t + 0.25);
    setTimeout(() => this.out.disconnect(), 400);
  }
}
