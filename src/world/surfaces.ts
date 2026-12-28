import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, ShaderMaterial, UnsignedByteType, WebGLArrayRenderTarget, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SCREEN, TILING } from '../fx/shaders';

/** Layers of the surface texture, and how many metres each covers before it repeats. */
export const LAYER = { rock: 0, turf: 1, gravel: 2, plaster: 3, ashlar: 4, tiles: 5, paving: 6 } as const;
export const METRES = { rock: 13, turf: 5, gravel: 3, plaster: 5, ashlar: 4.8, tiles: 2.4, paving: 3.2 } as const;
const COUNT = Object.keys(LAYER).length;

/** GLSL: `surfaceAt` gives slope (xy, -1..1), tone (z, about 0.5) and height (w, 0 in the joints, 1 on top). */
export const SURFACES = /* glsl */ `
  uniform sampler2DArray uSurfaces;
  vec4 opened(vec4 t) { return vec4(t.xy * 2.0 - 1.0, t.zw); }
  vec4 surfaceAt(vec2 metres, float layer, float size) { return opened(texture(uSurfaces, vec3(metres / size, layer))); }
  vec4 surfaceAt(vec2 metres, float layer, float size, vec2 dx, vec2 dy) { return opened(textureGrad(uSurfaces, vec3(metres / size, layer), dx / size, dy / size)); }`;

/**
 * Stone, plaster, roof tiles, paving and turf, computed once on the graphics card, so there is nothing to
 * download. Every layer is modelled as a height field first; slopes and dirt in the joints follow from it.
 */
export function bakeSurfaces(gl: WebGLRenderer, size: number) {
  const target = new WebGLArrayRenderTarget(size, size, COUNT, { format: RGBAFormat, type: UnsignedByteType, wrapS: RepeatWrapping, wrapT: RepeatWrapping, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, depthBuffer: false });
  target.texture.anisotropy = size > 512 ? 8 : 4;
  const heights = new WebGLRenderTarget(size, size, { type: HalfFloatType, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false });

  const model = new FullScreenQuad(new ShaderMaterial({
    uniforms: { uLayer: { value: 0 } }, vertexShader: SCREEN,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform int uLayer;
      ${TILING}
      // Broken stone: every cell is a flat face, tilted its own way.
      vec2 facets(vec2 p, float period, float tilt) {
        vec2 i = floor(p), f = fract(p), id = vec2(0.0), to = vec2(0.0); float d1 = 8.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = mod(i + g, period), r = g + hash(c) - f; float d = dot(r, r); if (d < d1) { d1 = d; id = c; to = r; } }
        vec2 h = hash(id + 17.0);
        return vec2(h.x * 0.6 + dot(to, hash(id + 41.0) - 0.5) * tilt, h.y);
      }
      // Blocks laid in rows, each shifted against the last. Returns distance to the joint and two random numbers.
      vec3 courses(vec2 uv, vec2 n, float shift) {
        vec2 p = uv * n; float row = floor(p.y); p.x += shift * mod(row, 2.0);
        vec2 id = vec2(mod(floor(p.x), n.x), row), f = fract(p), e = min(f, 1.0 - f) / n;
        return vec3(min(e.x, e.y), hash(id + 3.0));
      }
      void main() {
        vec2 uv = vUv; float h = 0.5, tone = 0.5;
        if (uLayer == 0) {
          vec2 bend = vec2(fbm(uv * 4.0, 4.0), fbm(uv * 4.0 + 9.0, 4.0)) - 0.5, p = uv + bend * 0.10;
          vec2 a = facets(p * 6.0, 6.0, 1.1), b = facets(p * 12.0 + a.x, 12.0, 1.0), c = facets(p * 30.0, 30.0, 1.0);
          float shut = smoothstep(0.42, 0.62, fbm(uv * 5.0 + 1.0, 5.0));
          float crack = mix(smoothstep(0.0, 0.07, slabs(p * 6.0, 6.0)), 1.0, shut) * mix(1.0, smoothstep(0.0, 0.10, slabs(p * 12.0 + a.x, 12.0)), 0.6);
          h = a.x * 0.95 + b.x * 0.34 + c.x * 0.10 + fbm(uv * 24.0, 24.0) * 0.16;
          h *= mix(0.55, 1.0, crack); h = h * 0.72;
          tone = 0.30 + 0.22 * a.y + 0.14 * b.y + 0.36 * fbm(uv * 8.0 + 3.0, 8.0) - 0.16 * (1.0 - crack);
        } else if (uLayer == 1) {
          // Tufts and bare earth between them, blades all over.
          float clump = fbm(uv * 9.0, 9.0), blades = noise(uv * vec2(190.0, 70.0), vec2(190.0, 70.0)) * 0.5 + noise(uv.yx * vec2(170.0, 60.0) + 7.0, vec2(170.0, 60.0)) * 0.5;
          float tuft = 1.0 - abs(noise(uv * 44.0, 44.0) - 0.5) * 2.0;
          h = clump * 0.55 + blades * 0.38 + tuft * 0.16; tone = 0.22 + clump * 0.32 + blades * 0.34;
        } else if (uLayer == 2) {
          float a = smoothstep(0.0, 0.32, slabs(uv * 22.0, 22.0)), b = smoothstep(0.0, 0.30, slabs(uv * 47.0 + 3.0, 47.0)); vec2 id = facets(uv * 22.0, 22.0, 0.6);
          h = max(a * (0.5 + 0.5 * id.x), b * 0.45); tone = 0.30 + 0.30 * id.y * a + 0.24 * fbm(uv * 6.0, 6.0);
        } else if (uLayer == 3) {
          // Lime plaster: trowel marks, a few hairlines, and rain that ran down from above.
          float trowel = fbm(uv * vec2(7.0, 7.0) + fbm(uv * 5.0, 5.0), 7.0), grit = noise(uv * 210.0, 210.0);
          float hair = smoothstep(0.0, 0.012, slabs(uv * 3.0 + trowel * 0.5, 3.0)); float gone = smoothstep(0.55, 0.75, fbm(uv * 4.0 + 2.0, 4.0));
          h = trowel * 0.55 + grit * 0.10 + 0.25 - (1.0 - hair) * gone * 0.3;
          float run = fbm(uv * vec2(26.0, 2.0), vec2(26.0, 2.0));
          tone = 0.28 + 0.24 * trowel + 0.30 * run + 0.07 * grit - 0.1 * (1.0 - hair) * gone;
        } else if (uLayer == 4) {
          vec3 b = courses(uv, vec2(4.0, 8.0), 0.5); float face = smoothstep(0.0008, 0.0045, b.x);
          float chisel = fbm(uv * 40.0, 40.0), wear = fbm(uv * 8.0, 8.0);
          h = face * (0.72 + 0.10 * b.y) + chisel * 0.12 + wear * 0.06; tone = (0.30 + 0.20 * b.z + 0.22 * wear + 0.14 * chisel) * mix(0.55, 1.0, face);
        } else if (uLayer == 5) {
          // Roman tiles: arched, in rows that overlap the one below.
          vec2 p = uv * vec2(10.0, 6.0), id = vec2(floor(p.x), floor(p.y)), f = fract(p); vec2 r = hash(mod(id, vec2(10.0, 6.0)) + 5.0);
          float arch = sqrt(max(0.0, 1.0 - pow(abs(f.x - 0.5) * 2.0 / 0.94, 2.0))), lap = 1.0 - f.y;
          h = arch * 0.62 + lap * 0.26 + r.x * 0.05; tone = (0.22 + 0.42 * r.y + 0.22 * fbm(uv * 12.0, 12.0)) * mix(0.35, 1.0, smoothstep(0.0, 0.4, arch)) * mix(0.55, 1.0, smoothstep(0.0, 0.14, f.y));
        } else {
          vec3 b = courses(uv, vec2(8.0, 16.0), 0.5); float face = smoothstep(0.0006, 0.005, b.x);
          h = face * (0.7 + 0.12 * b.y) + 0.12 * fbm(uv * 32.0, 32.0); tone = (0.30 + 0.24 * b.z + 0.20 * fbm(uv * 7.0, 7.0)) * mix(0.5, 1.0, face);
        }
        gl_FragColor = vec4(h, tone, 0.0, 1.0);
      }`,
  }));
  const carve = new FullScreenQuad(new ShaderMaterial({
    uniforms: { uHeights: { value: heights.texture }, uSteep: { value: 1 } }, vertexShader: SCREEN,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D uHeights; uniform float uSteep;
      void main() {
        float e = 1.0 / float(textureSize(uHeights, 0).x);
        #define AT(x, y) texture2D(uHeights, vUv + vec2(x, y) * e).r
        vec2 slope = vec2(AT(-1, 0) - AT(1, 0), AT(0, -1) - AT(0, 1)) * uSteep / (e * 2048.0);
        slope /= max(1.0, length(slope) / 0.95);
        // What lies lower than the area around it is dirtier.
        float wide = (AT(-6, 0) + AT(6, 0) + AT(0, -6) + AT(0, 6) + AT(-4, -4) + AT(4, 4) + AT(4, -4) + AT(-4, 4)) / 8.0;
        vec4 here = texture2D(uHeights, vUv);
        gl_FragColor = vec4(slope * 0.5 + 0.5, clamp(here.g, 0.0, 1.0), clamp(0.65 + (here.r - wide) * 2.4, 0.0, 1.0));
      }`,
  }));
  const steep = [13, 6, 9, 5, 8, 9, 9];
  for (let i = 0; i < COUNT; i++) {
    (model.material as ShaderMaterial).uniforms.uLayer.value = i;
    gl.setRenderTarget(heights); model.render(gl);
    (carve.material as ShaderMaterial).uniforms.uSteep.value = steep[i];
    // Smaller versions are only needed once every layer is there.
    target.texture.generateMipmaps = i === COUNT - 1;
    gl.setRenderTarget(target, i); carve.render(gl);
  }
  gl.setRenderTarget(null);
  for (const quad of [model, carve]) { quad.material.dispose(); quad.dispose(); }
  heights.dispose();
  return { value: target.texture };
}
export type Surfaces = ReturnType<typeof bakeSurfaces>;
