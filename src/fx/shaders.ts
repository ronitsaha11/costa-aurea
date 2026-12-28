import type { Material, WebGLProgramParametersWithUniforms } from 'three';

/** Adds a shader change to a material on top of any it already has. `key` names the change, so equal programs are shared. */
export function extend<T extends Material>(material: T, key: string, change: (shader: WebGLProgramParametersWithUniforms) => void): T {
  // By default the key is the source of onBeforeCompile, so read it before that is replaced.
  const before = material.onBeforeCompile, keyBefore = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, gl) => { before.call(material, shader, gl); change(shader); };
  material.customProgramCacheKey = () => `${keyBefore}+${key}`;
  return material;
}

/** Vertex shader of every full-screen pass. */
export const SCREEN = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Noise that a small blur removes completely; cheaper and calmer than random numbers. */
export const DITHER = 'float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';

/** Noise that repeats after `period` cells, for textures drawn once on the graphics card. */
export const TILING = /* glsl */ `
  vec2 hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
  float noise(vec2 p, vec2 period) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    #define H(a, b) hash(mod(i + vec2(a, b), period)).x
    return mix(mix(H(0, 0), H(1, 0), f.x), mix(H(0, 1), H(1, 1), f.x), f.y);
  }
  float noise(vec2 p, float period) { return noise(p, vec2(period)); }
  float fbm(vec2 p, vec2 period) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p, period); p *= 2.0; period *= 2.0; a *= 0.5; } return s / 0.97; }
  float fbm(vec2 p, float period) { return fbm(p, vec2(period)); }
  // Distance to the border between broken slabs.
  float slabs(vec2 p, float period) {
    vec2 i = floor(p), f = fract(p), best = vec2(0.0); float d1 = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), r = g + hash(mod(i + g, period)) - f; float d = dot(r, r); if (d < d1) { d1 = d; best = r; } }
    float edge = 8.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = vec2(x, y), r = g + hash(mod(i + g, period)) - f; if (dot(best - r, best - r) > 1e-4) edge = min(edge, dot(0.5 * (best + r), normalize(r - best))); }
    return edge;
  }`;
