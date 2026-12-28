import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';
import { createRng } from '../core/math';

const SIZE = 256;

/** Tileable value-noise fbm sampled on the texture grid. */
function tileable(seed: number, baseCells: number, octaves: number) {
  const out = new Float32Array(SIZE * SIZE);
  const rng = createRng(seed);
  let amp = 1, total = 0;
  for (let o = 0, cells = baseCells; o < octaves; o++, cells *= 2, amp *= 0.5) {
    const lattice = Float32Array.from({ length: cells * cells }, rng);
    total += amp;
    for (let y = 0; y < SIZE; y++) {
      const v = (y / SIZE) * cells, iy = Math.floor(v), fy = v - iy, sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < SIZE; x++) {
        const u = (x / SIZE) * cells, ix = Math.floor(u), fx = u - ix, sx = fx * fx * (3 - 2 * fx);
        const at = (a: number, b: number) => lattice[((b % cells) * cells) + (a % cells)];
        const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
        const bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
        out[y * SIZE + x] += amp * (top + (bot - top) * sy);
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function pack(fill: (i: number, x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x;
    data.set(fill(i, x, y).map((v) => Math.max(0, Math.min(255, v * 255))), i * 4);
  }
  const tex = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** All surface detail in the world comes from these two generated textures: nothing to download. */
export function createNoiseTextures() {
  const rng = createRng(7);
  const white = Float32Array.from({ length: SIZE * SIZE }, rng);
  const soft = tileable(1, 4, 6), blotch = tileable(2, 8, 4), fine = tileable(3, 32, 3);
  const detail = pack((i) => [white[i], soft[i], blotch[i], fine[i]]);
  const waves = tileable(11, 6, 5);
  const h = (x: number, y: number) => waves[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const normals = pack((i, x, y) => [
    0.5 + (h(x - 1, y) - h(x + 1, y)) * 5, 0.5 + (h(x, y - 1) - h(x, y + 1)) * 5, 1, waves[i],
  ]);
  return { detail, normals };
}
export type NoiseTextures = ReturnType<typeof createNoiseTextures>;
