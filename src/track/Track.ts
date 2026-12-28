import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp, lerp, mod, smoothstep } from '../core/math';
import type { TrackDefinition } from './TrackDefinition';

export type SurfaceType = 'road' | 'kerb' | 'verge';

export interface Projection {
  /** Sample index before the point; feed it back as a hint for fast tracking. */
  index: number;
  /** Fraction between `index` and the next sample. */
  t: number;
  /** Distance along the lap, metres. */
  s: number;
  /** Signed distance from the centre line; positive is right of travel. */
  lateral: number;
}

export const KERB_WIDTH = 1.3;
const KERB_HEIGHT = 0.055;

/**
 * Geometric description of a circuit in "track space" (distance along, distance across).
 * Physics, AI, rendering, laps and respawns all query this one class, so they can never disagree.
 */
export class Track {
  readonly length: number;
  readonly count: number;
  readonly spacing: number;
  readonly halfWidth: number;
  readonly startS: number;
  /** Centre line and horizontal frame, one entry per sample. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  /** dy/ds. */
  readonly grade: Float32Array;
  /** Signed curvature, 1/m. Positive turns right. */
  readonly curvature: Float32Array;
  /** Cross slope: height lost per metre moved right. */
  readonly bank: Float32Array;
  /** Distance from centre line to barrier. */
  readonly barrierLeft: Float32Array;
  readonly barrierRight: Float32Array;
  /** 0..1 kerb presence. */
  readonly kerbLeft: Float32Array;
  readonly kerbRight: Float32Array;
  /** Lap distance of every control point in the definition. */
  readonly controlS: number[] = [];

  constructor(readonly def: TrackDefinition, targetSpacing = 2) {
    this.halfWidth = def.halfWidth;
    const curve = new CatmullRomCurve3(def.points.map(([x, z, y]) => new Vector3(x, y, z)), true, 'centripetal');
    curve.arcLengthDivisions = def.points.length * 60;
    const n = Math.round(curve.getLength() / targetSpacing);
    let pts = curve.getSpacedPoints(n).slice(0, n);
    // Spline curvature jumps at control points; smoothing turns that into real corner entries and exits.
    pts = smoothLoop(pts, 9, 14);
    const smooth = new CatmullRomCurve3(pts, true, 'centripetal');
    smooth.arcLengthDivisions = n * 4;
    pts = smooth.getSpacedPoints(n).slice(0, n);

    this.count = n;
    const f = () => new Float32Array(n);
    this.x = f(); this.y = f(); this.z = f(); this.tx = f(); this.tz = f();
    this.grade = f(); this.curvature = f(); this.bank = f();
    this.barrierLeft = f(); this.barrierRight = f(); this.kerbLeft = f(); this.kerbRight = f();

    let length = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      length += Math.hypot(b.x - a.x, b.z - a.z);
    }
    this.length = length;
    this.spacing = length / n;
    this.startS = def.startFraction * length;

    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[mod(i - 1, n)], b = pts[(i + 1) % n];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      this.x[i] = p.x; this.y[i] = p.y; this.z[i] = p.z;
      this.tx[i] = dx / d; this.tz[i] = dz / d;
      this.grade[i] = (b.y - a.y) / d;
    }
    const raw = f();
    for (let i = 0; i < n; i++) {
      const a = mod(i - 1, n), b = (i + 1) % n;
      // Right-hand turn rotates the tangent from +X towards +Z, i.e. a positive cross product here.
      raw[i] = (this.tx[a] * this.tz[b] - this.tz[a] * this.tx[b]) / (2 * this.spacing);
    }
    this.curvature.set(smoothArray(raw, 4, 3));
    const wide = smoothArray(raw, 10, 4);
    const kl = f(), kr = f(), bl = f(), br = f();
    for (let i = 0; i < n; i++) {
      const k = wide[i], corner = smoothstep(0.0022, 0.006, Math.abs(k));
      this.bank[i] = clamp(k * 7, -0.085, 0.085);
      kl[i] = kr[i] = corner > 0.25 ? 1 : 0;
      bl[i] = this.halfWidth + 2.8 + (k > 0 ? 3.4 * corner : 0.6 * corner);
      br[i] = this.halfWidth + 2.8 + (k < 0 ? 3.4 * corner : 0.6 * corner);
    }
    this.kerbLeft.set(smoothArray(kl, 3, 2)); this.kerbRight.set(smoothArray(kr, 3, 2));

    for (const [x, z] of def.points) this.controlS.push(this.project(x, z).s);
    for (const zone of def.zones) {
      if (zone.kind !== 'tunnel') continue;
      this.forRange(this.controlS[zone.from] - 25, this.controlS[zone.to] + 25, (i) => {
        bl[i] = br[i] = this.halfWidth + 1.7;
      });
    }
    this.barrierLeft.set(smoothArray(bl, 6, 3)); this.barrierRight.set(smoothArray(br, 6, 3));
  }

  /** Visits every sample index between two lap distances (wraps around the start of the loop). */
  forRange(fromS: number, toS: number, visit: (index: number) => void) {
    const from = Math.floor(fromS / this.spacing);
    let to = Math.ceil(toS / this.spacing);
    while (to < from) to += this.count;
    for (let i = from; i <= to; i++) visit(mod(i, this.count));
  }

  /** True when lap distance `s` lies inside a zone of the given kind. */
  inZone(kind: TrackDefinition['zones'][number]['kind'], s: number, margin = 0) {
    return this.def.zones.some((zone) => {
      if (zone.kind !== kind) return false;
      const from = this.controlS[zone.from] - margin;
      const span = mod(this.controlS[zone.to] - this.controlS[zone.from], this.length) + 2 * margin;
      return mod(s - from, this.length) <= span;
    });
  }

  /** World position to track space. Pass the previous index as `hint` for moving objects. */
  project(x: number, z: number, hint = -1, out: Projection = { index: 0, t: 0, s: 0, lateral: 0 }): Projection {
    const n = this.count;
    const dist = (i: number) => (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
    let best = 0, bestD = Infinity;
    if (hint >= 0) {
      // Things move less than a sample per step, so walking downhill from the hint takes one or two looks.
      best = hint; bestD = dist(hint);
      for (const step of [1, -1]) {
        for (let k = 0; k < 14; k++) {
          const i = (best + step + n) % n, d = dist(i);
          if (d >= bestD) break;
          bestD = d; best = i;
        }
      }
      // Lost track of the object (teleport, respawn): fall back to a full search.
      if (bestD > 40 * 40) bestD = Infinity;
    }
    if (bestD === Infinity) {
      for (let i = 0; i < n; i++) {
        const d = dist(i);
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    let i = best;
    let t = this.along(i, x, z);
    if (t < 0) { i = mod(i - 1, n); t = this.along(i, x, z); }
    t = clamp(t, 0, 1);
    const j = (i + 1) % n;
    const cx = lerp(this.x[i], this.x[j], t), cz = lerp(this.z[i], this.z[j], t);
    const tx = lerp(this.tx[i], this.tx[j], t), tz = lerp(this.tz[i], this.tz[j], t);
    out.index = i;
    out.t = t;
    out.s = (i + t) * this.spacing;
    out.lateral = ((x - cx) * -tz + (z - cz) * tx) / Math.hypot(tx, tz);
    return out;
  }

  private along(i: number, x: number, z: number) {
    const j = (i + 1) % this.count;
    const sx = this.x[j] - this.x[i], sz = this.z[j] - this.z[i];
    return ((x - this.x[i]) * sx + (z - this.z[i]) * sz) / (sx * sx + sz * sz);
  }

  private sample(arr: Float32Array, i: number, t: number) {
    return lerp(arr[i], arr[(i + 1) % this.count], t);
  }

  valueAt(arr: Float32Array, s: number) {
    const u = mod(s, this.length) / this.spacing, i = Math.floor(u) % this.count;
    return this.sample(arr, i, u - Math.floor(u));
  }

  /** Height offset of the cross-section relative to the centre line. */
  private profile(i: number, t: number, lateral: number) {
    const side = Math.abs(lateral);
    let h = -this.sample(this.bank, i, t) * lateral;
    const over = side - this.halfWidth;
    if (over > 0) {
      const kerb = this.sample(lateral > 0 ? this.kerbRight : this.kerbLeft, i, t);
      if (over < KERB_WIDTH) h += Math.sin((over / KERB_WIDTH) * Math.PI) * KERB_HEIGHT * kerb;
      else h -= (over - KERB_WIDTH) * 0.02;
    }
    return h;
  }

  heightAt(p: Projection) {
    return this.sample(this.y, p.index, p.t) + this.profile(p.index, p.t, p.lateral);
  }

  surfaceAt(p: Projection): SurfaceType {
    const over = Math.abs(p.lateral) - this.halfWidth;
    if (over <= 0) return 'road';
    const kerb = this.sample(p.lateral > 0 ? this.kerbRight : this.kerbLeft, p.index, p.t);
    return over < KERB_WIDTH && kerb > 0.4 ? 'kerb' : 'verge';
  }

  normalAt(p: Projection, out: Vector3) {
    const g = this.sample(this.grade, p.index, p.t), b = this.sample(this.bank, p.index, p.t);
    const tx = this.sample(this.tx, p.index, p.t), tz = this.sample(this.tz, p.index, p.t);
    // Plane height = g * along - b * right, with right = (-tz, tx).
    return out.set(-(g * tx + b * tz), 1, -(g * tz - b * tx)).normalize();
  }

  /** Track space to world space. */
  pointAt(s: number, lateral: number, out: Vector3) {
    const u = mod(s, this.length) / this.spacing, i = Math.floor(u) % this.count, t = u - Math.floor(u);
    const tx = this.sample(this.tx, i, t), tz = this.sample(this.tz, i, t);
    return out.set(
      this.sample(this.x, i, t) - tz * lateral,
      this.sample(this.y, i, t) + this.profile(i, t, lateral),
      this.sample(this.z, i, t) + tx * lateral,
    );
  }

  /** Yaw (rotation about +Y) that points a +Z-forward object along the track. */
  headingAt(s: number) {
    return Math.atan2(this.valueAt(this.tx, s), this.valueAt(this.tz, s));
  }

  /** Signed distance travelled from the start line, in [0, length). */
  lapDistance(s: number) {
    return mod(s - this.startS, this.length);
  }
}

function smoothArray(src: Float32Array, radius: number, passes: number) {
  let a = Float32Array.from(src);
  const n = a.length;
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(n);
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += a[mod(k, n)];
    for (let i = 0; i < n; i++) {
      b[i] = sum / (2 * radius + 1);
      sum += a[(i + radius + 1) % n] - a[mod(i - radius, n)];
    }
    a = b;
  }
  return a;
}

function smoothLoop(pts: Vector3[], radiusXZ: number, radiusY: number) {
  const axis = (get: (p: Vector3) => number, r: number) => smoothArray(Float32Array.from(pts, get), r, 3);
  const xs = axis((p) => p.x, radiusXZ), ys = axis((p) => p.y, radiusY), zs = axis((p) => p.z, radiusXZ);
  return pts.map((_, i) => new Vector3(xs[i], ys[i], zs[i]));
}
