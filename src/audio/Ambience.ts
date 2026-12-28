import { clamp01, mod, smoothstep } from '../core/math';
import type { Track } from '../track/Track';
import { Ground } from '../world/Ground';

export interface Place { sea: number; cicadas: number; crowd: number; tunnel: number }
const STEP = 20;

/** What can be heard from each part of the lap, worked out from the track's own data. */
export class Ambience {
  private readonly places: Place[] = [];
  private readonly now: Place = { sea: 0, cicadas: 0, crowd: 0, tunnel: 0 };

  constructor(private readonly track: Track) {
    const ground = new Ground(track), { length } = track;
    for (let s = 0; s < length; s += STEP) {
      const x = track.valueAt(track.x, s), z = track.valueAt(track.z, s);
      const fromLine = Math.abs(mod(s - track.startS + 10 + length / 2, length) - length / 2);
      this.places.push({
        sea: smoothstep(190, 30, ground.coastDistance(x, z)),
        cicadas: track.inZone('hills', s) ? 1 : 0,
        crowd: smoothstep(260, 70, fromLine),
        tunnel: track.inZone('tunnel', s) ? 1 : 0,
      });
    }
  }

  at(s: number): Readonly<Place> {
    const n = this.places.length, u = (mod(s, this.track.length) / this.track.length) * n, a = this.places[Math.floor(u) % n], b = this.places[(Math.floor(u) + 1) % n], t = clamp01(u % 1);
    for (const k of Object.keys(this.now) as (keyof Place)[]) this.now[k] = a[k] + (b[k] - a[k]) * t;
    return this.now;
  }
}
