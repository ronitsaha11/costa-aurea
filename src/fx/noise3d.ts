import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, UnsignedByteType } from 'three';
import { createRng } from '../core/math';

/** Tiling 3D cloud noise, 32 cells a side. Shapes smoke and drifting haze. */
export function createNoise3D(size = 32) {
  const out = new Float32Array(size ** 3), rng = createRng(19);
  let total = 0;
  for (const [cells, amp] of [[4, 1], [8, 0.55], [16, 0.3]]) {
    const grid = Float32Array.from({ length: cells ** 3 }, rng), at = (x: number, y: number, z: number) => grid[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    total += amp;
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const u = (x / size) * cells, v = (y / size) * cells, w = (z / size) * cells, a = u | 0, b = v | 0, c = w | 0;
      const ease = (t: number) => t * t * (3 - 2 * t), p = ease(u - a), q = ease(v - b), r = ease(w - c);
      const layer = (k: number) => mix(mix(at(a, b, k), at(a + 1, b, k), p), mix(at(a, b + 1, k), at(a + 1, b + 1, k), p), q);
      out[i] += amp * mix(layer(c), layer(c + 1), r);
    }
  }
  const t = new Data3DTexture(Uint8Array.from(out, (v) => (v / total) * 255), size, size, size);
  t.format = RedFormat; t.type = UnsignedByteType; t.unpackAlignment = 1;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
