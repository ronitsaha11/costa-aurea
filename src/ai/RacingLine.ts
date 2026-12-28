import { clamp, mod } from '../core/math';
import type { Track } from '../track/Track';

const STRIDE = 4;
const PASSES = 1500;

/**
 * The smoothest path around the track: wide in, close to the inside, wide out.
 * Found by repeatedly moving points sideways to minimise bending, within the road edges.
 */
export class RacingLine {
  private readonly offset: Float32Array;
  private readonly bend: Float32Array;
  private readonly spacing: number;

  constructor(track: Track, margin = 2.4) {
    const n = Math.floor(track.count / STRIDE), limit = track.halfWidth - margin;
    this.spacing = track.length / n;
    const cx = new Float32Array(n), cz = new Float32Array(n), rx = new Float32Array(n), rz = new Float32Array(n);
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * this.spacing;
      const tx = track.valueAt(track.tx, s), tz = track.valueAt(track.tz, s), d = Math.hypot(tx, tz);
      cx[i] = track.valueAt(track.x, s); cz[i] = track.valueAt(track.z, s);
      rx[i] = -tz / d; rz[i] = tx / d;
    }
    const x = (i: number) => cx[i] + rx[i] * o[i], z = (i: number) => cz[i] + rz[i] * o[i];
    for (let pass = 0; pass < PASSES; pass++) {
      for (let i = 0; i < n; i++) {
        const a = mod(i - 2, n), b = mod(i - 1, n), c = (i + 1) % n, d = (i + 2) % n;
        const px = (4 * (x(b) + x(c)) - x(a) - x(d)) / 6, pz = (4 * (z(b) + z(c)) - z(a) - z(d)) / 6;
        o[i] = clamp((px - cx[i]) * rx[i] + (pz - cz[i]) * rz[i], -limit, limit);
      }
    }
    this.offset = o;
    this.bend = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = mod(i - 1, n), b = (i + 1) % n;
      const ux = x(i) - x(a), uz = z(i) - z(a), vx = x(b) - x(i), vz = z(b) - z(i);
      this.bend[i] = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) / ((Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2);
    }
  }

  private read(from: Float32Array, s: number) {
    const u = s / this.spacing, i = Math.floor(u), t = u - i, n = from.length;
    return from[mod(i, n)] * (1 - t) + from[mod(i + 1, n)] * t;
  }
  /** Where the line lies across the road at lap distance `s`; positive is right of centre. */
  lateralAt(s: number) { return this.read(this.offset, s); }
  /** How tightly the line bends there, 1/m, unsigned. */
  curvatureAt(s: number) { return this.read(this.bend, s); }
}
