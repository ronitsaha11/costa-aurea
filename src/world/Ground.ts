import { clamp01, fbm2, lerp, smoothstep } from '../core/math';
import type { Projection, Track } from '../track/Track';

/** Analytic landscape height, shared by the terrain mesh, roadside apron, water depth and prop placement. */
export class Ground {
  private readonly scratch: Projection = { index: 0, t: 0, s: 0, lateral: 0 };
  /** Distance to the centre line at the last `height` query. */
  distance = 0;
  /** Distance inland from the shoreline at the last query; negative at sea. */
  inland = 0;

  constructor(readonly track: Track) {}

  coastDistance(x: number, z: number) {
    const c = this.track.def.coast;
    let best = Infinity, sign = 1;
    for (let i = 0; i < c.length - 1; i++) {
      const [ax, az] = c[i], [bx, bz] = c[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
      const px = x - ax - dx * t, pz = z - az - dz * t, d = px * px + pz * pz;
      if (d < best) { best = d; sign = dx * (z - az) - dz * (x - ax) > 0 ? -1 : 1; }
    }
    return Math.sqrt(best) * sign;
  }

  private nearest(x: number, z: number) {
    const { track } = this;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < track.count; i += 10) {
      const d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (bestD > 500 * 500) { this.distance = Math.sqrt(bestD); this.scratch.index = best; this.scratch.lateral = this.distance; return this.scratch; }
    // Refine locally; the generic projector would restart its search when far from the road.
    for (let k = -10; k <= 10; k++) {
      const i = (best + k + track.count) % track.count;
      const d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    const lat = (x - track.x[best]) * -track.tz[best] + (z - track.z[best]) * track.tx[best];
    this.distance = Math.sqrt(bestD);
    this.scratch.index = best; this.scratch.t = 0; this.scratch.s = best * track.spacing; this.scratch.lateral = lat;
    return this.scratch;
  }

  /** 0..1 how urban a spot is; towns are built on level ground. */
  urban(x: number, z: number) {
    return smoothstep(-20, -130, x) * smoothstep(-700, -560, z) * smoothstep(-1080, -900, x);
  }

  height(x: number, z: number) {
    const d = (this.inland = this.coastDistance(x, z));
    let natural: number;
    if (d < 0) natural = Math.max(-16, d * 0.16) + (fbm2(x / 40, z / 40, 3) - 0.5) * 1.5 * smoothstep(0, -20, d);
    else {
      const ridge = 1 - Math.abs(fbm2(x / 520 + 3.1, z / 520 + 8.7, 5) * 2 - 1);
      const roll = fbm2(x / 150, z / 150, 4);
      natural = 2.6 * smoothstep(0, 16, d) + 3 * smoothstep(12, 60, d)
        + smoothstep(170, 1000, d) * (30 + 250 * ridge * ridge) * (0.55 + roll * 0.9)
        + (roll - 0.45) * 14 * smoothstep(40, 160, d);
      // Rain has cut gullies into the slopes, and hard beds of rock stand out as steps.
      const steep = smoothstep(190, 420, d);
      if (steep > 0) {
        const gully = 1 - Math.abs(fbm2(x / 95 + 40, z / 95 + 11, 4) * 2 - 1), bed = natural / 26 + fbm2(x / 210, z / 210, 2) * 1.4, part = bed - Math.floor(bed);
        natural += steep * ((gully * gully - 0.62) * 26 + (smoothstep(0.32, 0.62, part) - part) * 17);
      }
      // High ground carrying the headland section.
      natural += 34 * Math.exp(-(((x - 600) / 230) ** 2 + ((z + 400) / 190) ** 2));
    }
    const town = this.urban(x, z);
    if (town > 0 && d > 0) natural = lerp(natural, Math.min(natural, 5.2 + (natural - 5.2) * 0.04), town);
    const p = this.nearest(x, z), dist = this.distance;
    if (dist > 160) return natural;
    const road = this.track.y[p.index] - 0.25;
    const out = Math.max(smoothstep(15, 95, dist), smoothstep(24, 3, d)) * smoothstep(12.5, 19, dist);
    let h = lerp(road, natural, out);
    // The gallery tunnel is cut into a hillside that rises on the inland (right) side.
    if (p.lateral > 0 && this.track.inZone('tunnel', p.s, 90)) {
      const zone = this.track.def.zones.find((q) => q.kind === 'tunnel')!;
      const a = this.track.controlS[zone.from], b = this.track.controlS[zone.to];
      const along = smoothstep(a - 90, a - 15, p.s) * smoothstep(b + 90, b + 15, p.s);
      h += along * smoothstep(12, 34, p.lateral) * (22 + 10 * fbm2(x / 30, z / 30, 3));
    }
    return h;
  }
}
