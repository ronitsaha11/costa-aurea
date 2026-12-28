import { mod } from '../core/math';
import type { Track } from '../track/Track';

export type LapEvent = { type: 'checkpoint'; index: number; time: number } | { type: 'lap'; lap: number; time: number; best: boolean };

/** Times laps and requires every checkpoint in order, so reversing or cutting never scores. */
export class LapTracker {
  lap = 1;
  time = 0;
  best = Infinity;
  last = 0;
  /** Fastest lap since the last reset; `best` also remembers earlier sessions. */
  fastest = Infinity;
  wrongWay = false;
  /** Next checkpoint to pass; index 0 is the finish line. */
  next = 1;
  /** False on the grid, until the start line is first crossed. */
  started = true;
  private previous = 0;
  private backwards = 0;

  constructor(private readonly track: Track) {}

  reset(s: number) {
    this.lap = 1; this.fastest = Infinity; this.time = 0; this.last = 0; this.backwards = 0; this.wrongWay = false;
    this.previous = this.track.lapDistance(s);
    this.started = this.previous < this.track.length / 2;
    this.next = this.started ? 1 : 0;
  }

  update(s: number, dt: number): LapEvent | null {
    const { length } = this.track, count = this.track.def.checkpoints;
    if (this.started) this.time += dt;
    const now = this.track.lapDistance(s);
    const moved = mod(now - this.previous + length / 2, length) - length / 2;
    this.backwards = moved < 0 ? this.backwards - moved : Math.max(0, this.backwards - moved * 3);
    this.wrongWay = this.backwards > 12;
    const gate = (this.next * length) / count;
    const toGate = mod(gate - this.previous + length / 2, length) - length / 2;
    this.previous = now;
    // Crossed in the forward direction during this step.
    if (!(moved > 0 && toGate > 0 && toGate <= moved)) return null;
    const passed = this.next;
    this.next = (this.next + 1) % count;
    if (passed !== 0) return { type: 'checkpoint', index: passed, time: this.time };
    const over = (moved - toGate) / moved;
    if (!this.started) {
      this.started = true;
      this.time = over * dt;
      return null;
    }
    const time = this.time - over * dt, best = time < this.best;
    if (best) this.best = time;
    this.last = time;
    this.fastest = Math.min(this.fastest, time);
    this.time = over * dt;
    return { type: 'lap', lap: this.lap++, time, best };
  }
}

export const formatTime = (t: number) => {
  if (!Number.isFinite(t)) return '--:--.---';
  const ms = Math.round(t * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
