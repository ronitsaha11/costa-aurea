import { INSTRUMENTS } from './instruments';
import { ARP, BASS, BPM, CHORDS, drums, MELODY, STABS, STEPS } from './score';
import type { InstrumentName, SoundName } from './render';
import type { SoundBank } from './SoundBank';

export type Mood = 'off' | 'menu' | 'race' | 'final';
const LAYERS = ['pad', 'keys', 'bass', 'arp', 'lead', 'drums'] as const;
type Layer = (typeof LAYERS)[number];
const MOODS: Record<Mood, Record<Layer, number>> = {
  off: { pad: 0, keys: 0, bass: 0, arp: 0, lead: 0, drums: 0 },
  menu: { pad: 1, keys: 0.9, bass: 0.55, arp: 0.55, lead: 0, drums: 0 },
  race: { pad: 0.7, keys: 0.7, bass: 1, arp: 0.75, lead: 0.55, drums: 0.85 },
  final: { pad: 0.8, keys: 0.8, bass: 1, arp: 1, lead: 0.95, drums: 1 },
};
const LEVEL: Record<Layer, number> = { pad: 0.13, keys: 0.17, bass: 0.62, arp: 0.13, lead: 0.24, drums: 0.5 };
const STEP = 60 / BPM / 4;
/** Notes are handed to the audio clock this far ahead, which rides out slow frames. */
const AHEAD = 0.3;

/** Plays the score. Layers fade in and out, so the music rises with the race without ever restarting. */
export class Music {
  private readonly bus = {} as Record<Layer, GainNode>;
  private readonly pump: GainNode;
  private mood: Mood = 'off';
  private step = 0;
  private next = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: SoundBank, out: AudioNode) {
    this.pump = new GainNode(ctx);
    this.pump.connect(out);
    const echo = new DelayNode(ctx, { delayTime: STEP * 3, maxDelayTime: 1 }), back = new GainNode(ctx, { gain: 0.38 }), tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 2600 }), wet = new GainNode(ctx, { gain: 0.42 });
    echo.connect(tone).connect(back).connect(echo);
    tone.connect(wet).connect(out);
    for (const layer of LAYERS) {
      const g = (this.bus[layer] = new GainNode(ctx, { gain: 0 }));
      g.connect(layer === 'drums' || layer === 'bass' || layer === 'lead' ? out : this.pump);
      if (layer === 'arp' || layer === 'lead' || layer === 'keys') g.connect(echo);
    }
  }

  setMood(mood: Mood) {
    if (mood === this.mood) return;
    if (this.mood === 'off') { this.step = 0; this.next = this.ctx.currentTime + 0.08; }
    this.mood = mood;
    for (const layer of LAYERS) this.bus[layer].gain.setTargetAtTime(MOODS[mood][layer] * LEVEL[layer], this.ctx.currentTime, mood === 'off' ? 0.25 : 0.5);
  }

  /** Call often. After a long stall it carries on from now instead of rushing to catch up. */
  update(until = this.ctx.currentTime + AHEAD) {
    if (this.mood === 'off') return;
    if (this.next < this.ctx.currentTime - 0.02) this.next = this.ctx.currentTime + 0.05;
    while (this.next < until) {
      this.play(this.step, this.next);
      this.step = (this.step + 1) % (CHORDS.length * STEPS);
      this.next += STEP;
    }
  }

  private play(at: number, time: number) {
    const bar = Math.floor(at / STEPS), step = at % STEPS, chord = CHORDS[bar], on = MOODS[this.mood];
    // Sixteenths off the beat lean back a little.
    const t = time + (step % 2 ? STEP * 0.09 : 0);
    if (step === 0) chord.notes.forEach((n, i) => this.note('pad', 'pad', n + 12 * +(i === 0), t, STEP * STEPS, 1, (i - 1.5) * 0.4));
    if (on.bass) for (const [s, octave, length, accent] of BASS) if (s === step && (on.drums || s % 8 === 0)) this.note('bass', 'bass', chord.bass + octave * 12, t, STEP * (on.drums ? length : 7), accent);
    for (const [s, length, accent] of STABS) if (s === step) chord.notes.forEach((n, i) => this.note('keys', 'keys', n, t + i * 0.006, STEP * length + 0.25, accent, (i - 1.5) * 0.2));
    const pick = ARP[step];
    if (pick >= 0) this.note('arp', 'pluck', chord.notes[pick] + 12 + 12 * +(bar % 8 > 3 && step % 8 > 5), t, STEP * 2, step % 4 ? 0.75 : 1, step % 2 ? 0.45 : -0.45);
    if (on.lead) for (const [s, n, length] of MELODY[bar] ?? []) if (s === step) this.note('lead', 'lead', n, t, STEP * length, 1);
    if (on.drums) {
      for (const [hit, volume] of drums(bar, step)) {
        this.sound(hit, t, 1, volume, 'drums', hit === 'shaker' ? 0.35 : hit === 'hat' || hit === 'open' ? -0.2 : 0);
        // Chords duck under the kick: the pulse of the style.
        if (hit === 'kick') { this.pump.gain.setTargetAtTime(0.45, t, 0.012); this.pump.gain.setTargetAtTime(1, t + 0.07, 0.11); }
      }
    }
  }

  private sound(name: SoundName, t: number, rate: number, volume: number, layer: Layer, pan: number) {
    const { ctx } = this, src = new AudioBufferSourceNode(ctx, { buffer: this.bank.buffer(name), playbackRate: rate }), g = new GainNode(ctx, { gain: volume });
    src.connect(g);
    if (pan) g.connect(new StereoPannerNode(ctx, { pan })).connect(this.bus[layer]); else g.connect(this.bus[layer]);
    src.start(t);
    return { src, g };
  }

  private note(layer: Layer, name: InstrumentName, midi: number, t: number, length: number, volume: number, pan = 0) {
    const { src, g } = this.sound(name, t, 2 ** ((midi - INSTRUMENTS[name].root) / 12), volume, layer, pan), slow = name === 'pad';
    if (slow) { src.loop = true; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.35); }
    g.gain.setTargetAtTime(0, t + length, slow ? 0.18 : 0.03);
    src.stop(t + length + (slow ? 1 : 0.2));
  }
}
