import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SmokeVolume } from '../src/fx/SmokeVolume';
import { Track } from '../src/track/Track';
import { costaAurea } from '../src/track/tracks/costaAurea';
import { RoadSurface } from '../src/world/roadSurface';

describe('water on the road', () => {
  const track = new Track(costaAurea), surface = new RoadSurface(track);
  const wet = (from: number, to: number) => {
    let n = 0, all = 0;
    for (let s = from; s < to; s += 1) for (let l = -track.halfWidth + 0.5; l < track.halfWidth; l += 0.5) { all++; if (surface.waterAt(s, l) > 0) n++; }
    return n / all;
  };

  it('has puddles, but stays a dry-weather track', () => {
    const share = wet(0, track.length);
    expect(share).toBeGreaterThan(0.005);
    expect(share).toBeLessThan(0.15);
  });
  it('is dry beside the road and gives sane depths everywhere', () => {
    for (let s = -50; s < track.length + 50; s += 3) {
      expect(surface.waterAt(s, track.halfWidth + 1)).toBe(0);
      const depth = surface.waterAt(s, 2);
      expect(depth).toBeGreaterThanOrEqual(0);
      expect(depth).toBeLessThanOrEqual(1);
    }
  });
  it('repeats after a lap', () => {
    for (let s = 0; s < track.length; s += 17) expect(surface.waterAt(s + track.length, 1)).toBeCloseTo(surface.waterAt(s, 1), 5);
  });
});

describe('smoke volume', () => {
  const at = new Vector3(3, 1, 4), puff = { life: 1, size: 0.6, grow: 1, density: 0.5 };
  const filled = (v: SmokeVolume) => (v.texture.image.data as Uint8Array).reduce((n, x) => n + +(x > 0), 0);

  it('fills the grid where a puff is, then clears itself', () => {
    const smoke = new SmokeVolume(32, 12, 0.5, 20);
    smoke.emit(at, 0, 0, 0, puff);
    for (let i = 0; i < 10; i++) smoke.update(1 / 60, at, 0);
    expect(smoke.active).toBe(true);
    expect(filled(smoke)).toBeGreaterThan(4);
    for (const axis of ['x', 'y', 'z'] as const) { expect(smoke.min[axis]).toBeLessThan(at[axis]); expect(smoke.max[axis]).toBeGreaterThan(at[axis]); }
    for (let i = 0; i < 80; i++) smoke.update(1 / 60, at, 0);
    expect(smoke.active).toBe(false);
    expect(filled(smoke)).toBe(0);
  });
  it('never writes outside the grid, however far the car has gone', () => {
    const smoke = new SmokeVolume(16, 8, 0.5, 10);
    for (let i = 0; i < 30; i++) smoke.emit(new Vector3(i * 2, i - 5, -i), 40, 5, -40, puff);
    for (let i = 0; i < 30; i++) smoke.update(1 / 60, new Vector3(i * 5, 0, 0), 0);
    expect(smoke.texture.image.data).toHaveLength(16 * 16 * 8 * 2);
  });
});
