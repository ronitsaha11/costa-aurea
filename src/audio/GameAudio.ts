import { clamp01, smoothstep } from '../core/math';
import type { Track } from '../track/Track';
import type { EngineVoice } from '../vehicle/carCatalog';
import type { Drivetrain } from '../vehicle/Drivetrain';
import type { Vehicle } from '../vehicle/Vehicle';
import { Ambience } from './Ambience';
import { EngineMix } from './EngineMix';
import { BANDS, VOICES } from './engineSound';
import { Music, type Mood } from './Music';
import { POPS, type SoundName } from './render';
import { RIVAL_BANDS, type SoundBank } from './SoundBank';

/** What the player is doing, as far as sound is concerned. */
export type SoundScene = 'silent' | 'menu' | 'drive' | 'paused';
export interface HeardRival { voice: EngineVoice; distance: number; /** -1 left .. 1 right */ side: number; revs: number; load: number; /** Speed at which it comes closer, m/s. */ closing: number }

const LOOPS = ['wind', 'road', 'gravel', 'squeal', 'scrape', 'nitro', 'sea', 'cicadas', 'crowd'] as const;
type LoopName = (typeof LOOPS)[number];

/** Owns the audio device, the mix, and everything heard from the driver's seat. Starts on the first user gesture. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  /** Sounds of the world, silenced outside of driving. `outdoors` also plays behind the title. */
  private effects!: GainNode;
  private outdoors!: GainNode;
  private musicBus!: GainNode;
  private musicTone!: BiquadFilterNode;
  private echo!: GainNode;
  private music!: Music;
  private loops!: Record<LoopName, { src: AudioBufferSourceNode; gain: GainNode }>;
  private engine: EngineMix | null = null;
  private readonly rivals = new Map<EngineVoice, { mix: EngineMix; pan: StereoPannerNode }>();
  private readonly ambience: Ambience;
  private scene: SoundScene = 'silent';
  private mood: Mood = 'off';
  private voice: EngineVoice = 'v12';
  private readonly volume = { music: 0.6, effects: 0.8 };
  private userMuted = false;
  private portalMuted = false;
  private failed = false;
  private lastLoad = 0;
  private cut = 0;
  private popIn = 0;
  private pops = 0;
  private kerbIn = 0;
  private knockIn = 0;
  private gullIn = 3;

  constructor(track: Track, private readonly bank: SoundBank) { this.ambience = new Ambience(track); }

  /** Browsers only allow sound after a gesture, and may suspend it at any time (iOS after a call). */
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); return; }
    if (this.failed) return;
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.build(ctx);
      this.ctx = ctx;
      this.setVoice(this.voice);
      this.apply();
      this.music.setMood(this.mood);
    } catch (e) {
      // A device without usable sound still gets a playable game.
      this.failed = true;
      this.ctx = null;
      console.warn('Sound is not available', e);
    }
  }

  private build(ctx: AudioContext) {
    const { bank } = this;
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -9, knee: 6, ratio: 12, attack: 0.003, release: 0.18 });
    this.master = new GainNode(ctx, { gain: 0 });
    this.master.connect(limiter).connect(ctx.destination);
    this.effects = new GainNode(ctx, { gain: 0 }); this.outdoors = new GainNode(ctx, { gain: 0 });
    this.effects.connect(this.master); this.outdoors.connect(this.master);
    this.musicTone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 18000, Q: 0.5 });
    this.musicBus = new GainNode(ctx, { gain: 0 });
    this.musicTone.connect(this.musicBus).connect(this.master);
    this.music = new Music(ctx, bank, this.musicTone);

    // An echo must use the device's own sample rate; being a few percent off in pitch is inaudible in noise.
    const samples = bank.buffer('tunnel').getChannelData(0), impulse = new AudioBuffer({ length: samples.length, sampleRate: ctx.sampleRate });
    impulse.getChannelData(0).set(samples);
    const hall = new ConvolverNode(ctx, { buffer: impulse });
    this.echo = new GainNode(ctx, { gain: 0 });
    this.effects.connect(this.echo).connect(hall).connect(this.master);

    this.loops = Object.fromEntries(LOOPS.map((name) => {
      const buffer = bank.buffer(name), src = new AudioBufferSourceNode(ctx, { buffer, loop: true }), gain = new GainNode(ctx, { gain: 0 });
      src.connect(gain).connect(name === 'sea' || name === 'cicadas' ? this.outdoors : this.effects);
      src.start(0, Math.random() * buffer.duration);
      return [name, { src, gain }];
    })) as typeof this.loops;
  }

  /** Adds an opponent's engine the first time that kind of car comes near. */
  private rival(voice: EngineVoice) {
    let r = this.rivals.get(voice);
    if (!r) {
      const mix = new EngineMix(this.ctx!, this.bank, voice, RIVAL_BANDS, [1]), pan = new StereoPannerNode(this.ctx!);
      mix.out.connect(pan).connect(this.effects);
      this.rivals.set(voice, (r = { mix, pan }));
    }
    return r;
  }

  setVoice(voice: EngineVoice) {
    this.voice = voice;
    if (!this.ctx) return;
    this.engine?.stop();
    this.engine = new EngineMix(this.ctx, this.bank, voice, BANDS.map((_, i) => i), [0, 1]);
    this.engine.out.connect(this.effects);
  }

  setMuted(m: boolean) { this.userMuted = m; this.apply(); }
  setPortalMuted(m: boolean) { this.portalMuted = m; this.apply(); }
  setVolume(music: number, effects: number) { Object.assign(this.volume, { music, effects }); this.apply(); }
  setScene(scene: SoundScene) { this.scene = scene; this.apply(); }
  setMood(mood: Mood) { this.mood = mood; if (this.ctx) this.music.setMood(mood); }

  private apply() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, { scene, volume } = this, on = scene !== 'silent' && !this.userMuted && !this.portalMuted;
    // Squared, because loudness is heard on a curve.
    const music = volume.music ** 2, effects = volume.effects ** 2;
    this.master.gain.setTargetAtTime(on ? 0.9 : 0, t, 0.05);
    this.effects.gain.setTargetAtTime(scene === 'drive' ? effects : 0, t, 0.05);
    this.outdoors.gain.setTargetAtTime(scene === 'drive' || scene === 'menu' ? effects : 0, t, 0.15);
    this.musicBus.gain.setTargetAtTime(music * (scene === 'drive' ? 1.3 : scene === 'menu' ? 2.3 : 1.1), t, 0.2);
    // While paused the music goes on next door.
    this.musicTone.frequency.setTargetAtTime(scene === 'paused' ? 420 : 18000, t, 0.12);
  }

  /** Once per frame in every state: keeps the music fed, and lets gulls call near the shore. */
  frame(dt: number, s: number) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.music.update();
    if (this.scene !== 'menu' && this.scene !== 'drive') return;
    const here = this.ambience.at(s), set = (n: LoopName, v: number) => this.loops[n].gain.gain.setTargetAtTime(v, this.ctx!.currentTime, 0.25);
    set('sea', (this.scene === 'menu' ? 0.3 : 0.42) * here.sea * (1 - here.tunnel));
    set('cicadas', 0.42 * here.cicadas);
    this.gullIn -= dt;
    if (this.gullIn <= 0) {
      this.gullIn = 5 + Math.random() * 12;
      if (here.sea > 0.5) this.play('gull', 0.3 + Math.random() * 0.45, 0.88 + Math.random() * 0.25, Math.random() * 1.6 - 0.8, this.outdoors);
    }
  }

  /** The player's car. `impact` is the hardest contact since the last frame. */
  drive(car: Vehicle, drive: Drivetrain, impact: number, dt: number) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.engine) return;
    const t = this.ctx.currentTime, speed = car.velocity.length(), fast = clamp01(speed / 95), load = car.nitroActive ? 1 : car.throttle;
    const here = this.ambience.at(car.projection.s), combustion = VOICES[this.voice].firing.length > 0;
    const set = (n: LoopName, v: number, ease = 0.06, rate?: number) => {
      this.loops[n].gain.gain.setTargetAtTime(v, t, ease);
      if (rate) this.loops[n].src.playbackRate.setTargetAtTime(rate, t, ease);
    };

    // The engine lets go for a moment while a gear changes.
    this.cut = Math.max(0, this.cut - dt);
    if (drive.shifted) { this.cut = 0.09; this.play('shift', 0.35); if (load > 0.5 && drive.gear > 2) this.pops = Math.max(this.pops, 1); }
    const pull = this.cut > 0 ? 0.1 : load;
    this.engine.update(drive.revs, pull, (0.5 + 0.34 * pull + 0.1 * drive.revs) * (this.cut > 0 ? 0.55 : 1) * (1 + (car.nitroActive ? 0.12 : 0)));
    if (combustion && this.lastLoad > 0.6 && load < 0.2 && drive.revs > 0.55) this.pops = 2 + Math.floor(Math.random() * 4);
    this.lastLoad = load;
    this.popIn -= dt;
    if (this.pops > 0 && this.popIn <= 0) {
      this.pops--;
      this.popIn = 0.05 + Math.random() * 0.13;
      if (combustion) this.play(`pop${Math.floor(Math.random() * POPS)}`, 0.35 + Math.random() * 0.5, 0.85 + Math.random() * 0.35, Math.random() * 0.5 - 0.25);
    }

    set('wind', 0.95 * fast ** 2.2, 0.12, 0.8 + 0.5 * fast);
    let slip = 0, verge = 0, kerb = 0;
    for (const w of car.wheels) if (w.grounded) {
      if (w.surface === 'verge') verge += 0.25; else slip = Math.max(slip, w.slip);
      if (w.surface === 'kerb') kerb += 0.5;
    }
    set('road', car.grounded ? 0.5 * smoothstep(2, 60, speed) * (1 - verge) : 0, 0.08, 0.7 + 0.7 * fast);
    set('gravel', 0.8 * verge * smoothstep(1, 22, speed), 0.05, 0.7 + 0.5 * fast);
    set('squeal', slip > 0.2 ? 0.52 * slip : 0, 0.05, 0.84 + 0.3 * clamp01(speed / 60));
    set('scrape', car.touchingBarrier ? 0.75 * smoothstep(3, 45, speed) : 0, 0.03, 0.75 + 0.5 * fast);
    set('nitro', car.nitroActive ? 0.75 : 0, 0.07);
    set('crowd', 0.55 * here.crowd, 0.2);
    this.echo.gain.setTargetAtTime(0.62 * here.tunnel, t, 0.12);

    this.kerbIn -= dt;
    if (kerb && speed > 5 && this.kerbIn <= 0) { this.kerbIn = clamp01(Math.max(0.034, 1.6 / speed)); this.play('kerb', Math.min(1, kerb) * 0.75, 0.9 + Math.random() * 0.2); }
    this.knockIn -= dt;
    if (impact > 1.5 && this.knockIn <= 0) {
      this.knockIn = 0.12;
      const side = (car.impactPoint.x - car.position.x) * car.right.x + (car.impactPoint.z - car.position.z) * car.right.z;
      this.play(car.touchingCar ? 'knock' : 'crash', clamp01(0.15 + impact / 13), 0.9 + Math.random() * 0.2, Math.max(-0.7, Math.min(0.7, side * 0.6)));
    }
  }

  /** The nearest opponent of each engine type; `heard` may be empty. */
  hearRivals(heard: readonly HeardRival[]) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    for (const h of heard) {
      const near = clamp01(1 - h.distance / 55) ** 2;
      if (near === 0 && !this.rivals.has(h.voice)) continue;
      const { mix, pan } = this.rival(h.voice);
      mix.update(h.revs, h.load, 0.5 * near, 1 + Math.max(-0.15, Math.min(0.15, h.closing / 343)), 0.06);
      pan.pan.setTargetAtTime(h.side * 0.8, this.ctx.currentTime, 0.06);
    }
    for (const [voice, { mix }] of this.rivals) if (!heard.some((h) => h.voice === voice)) mix.update(0.3, 0, 0);
  }

  private play(name: SoundName, volume: number, rate = 1, pan = 0, out = this.effects) {
    if (!this.ctx) return;
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.bank.buffer(name), playbackRate: rate });
    src.connect(new GainNode(this.ctx, { gain: volume })).connect(new StereoPannerNode(this.ctx, { pan })).connect(out);
    src.start();
  }

  /** Countdown and finish. The tones are in the key of the music. */
  cue(kind: 'count' | 'go' | 'finish') {
    const { ctx } = this;
    if (!ctx) return;
    if (kind === 'finish') this.play('cheer', 1);
    const notes = { count: [[440, 0, 0.2]], go: [[880, 0, 0.55]], finish: [[587, 0, 0.2], [698, 0.13, 0.2], [880, 0.26, 0.2], [1175, 0.39, 0.8]] }[kind];
    for (const [freq, delay, length] of notes) {
      const t = ctx.currentTime + delay, g = new GainNode(ctx, { gain: 0 });
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.2, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + length);
      g.connect(this.effects);
      for (const [type, ratio] of [['triangle', 1], ['sine', 2]] as const) {
        const o = new OscillatorNode(ctx, { type, frequency: freq * ratio });
        o.connect(g); o.start(t); o.stop(t + length);
      }
    }
  }
}
