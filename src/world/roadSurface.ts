import { DataTexture, LinearFilter, LinearMipmapLinearFilter, type MeshStandardMaterial, RepeatWrapping, RGBAFormat, ShaderMaterial, type Texture, UnsignedByteType, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { clamp01, createRng, lerp, mod, noise2, smoothstep } from '../core/math';
import type { Quality } from '../fx/quality';
import type { Ripples } from '../fx/Ripples';
import { extend, SCREEN, TILING } from '../fx/shaders';
import type { Track } from '../track/Track';

const ALONG = 2048, ACROSS = 32;
/** Metres after which the relief pattern repeats. What shows of it differs from place to place. */
export const TILE = 8;
/** Puddle strength at which the water just reaches the surface. */
const SHORE = 0.35;

/**
 * Where the road is worn, broken or wet, drawn as a small map in track space. The shader reads it to
 * decide what to show; the game reads the same numbers to know when a wheel is in water.
 */
export class RoadSurface {
  readonly map: DataTexture;
  private readonly data = new Uint8Array(ALONG * ACROSS * 4);

  constructor(private readonly track: Track) {
    const rng = createRng(87), { data } = this, half = track.halfWidth;
    // Fine cracks spread everywhere in broad patches, most of all on the old hill road.
    for (let i = 0; i < ALONG; i++) for (let j = 0; j < ACROSS; j++) {
      const s = (i / ALONG) * track.length, lat = ((j + 0.5) / ACROSS) * 2 - 1;
      const age = track.inZone('hills', s) ? 1 : track.inZone('tunnel', s, 20) ? 0.35 : track.inZone('city', s) ? 0.45 : track.inZone('promenade', s, 40) ? 0.5 : 0.75;
      const patch = smoothstep(0.48, 0.76, noise2(s / 17, lat * 1.6 + 40) * 0.65 + noise2(s / 5, lat * 3 + 9) * 0.35);
      data[(j * ALONG + i) * 4 + 1] = 255 * clamp01(patch * age * (0.75 + 0.35 * Math.abs(lat)));
    }
    const stamp = (channel: number, s: number, lat: number, long: number, wide: number, peak: number) => {
      const i0 = Math.floor(((s - long) / track.length) * ALONG), i1 = Math.ceil(((s + long) / track.length) * ALONG);
      for (let i = i0; i <= i1; i++) for (let j = 0; j < ACROSS; j++) {
        const ds = ((i / ALONG) * track.length - s) / long, dl = (((j + 0.5) / ACROSS) * 2 * half - half - lat) / wide, d = Math.hypot(ds, dl);
        const k = (j * ALONG + mod(i, ALONG)) * 4 + channel;
        if (d < 1) data[k] = Math.max(data[k], 255 * peak * (1 - d * d));
      }
    };
    const clear = (s: number) => Math.abs(mod(s - track.startS + track.length / 2, track.length) - track.length / 2);
    for (let n = 0; n < 150; n++) {
      const s = rng() * track.length, hills = track.inZone('hills', s);
      if (clear(s) < 70 || (!hills && rng() < 0.5)) continue;
      const lat = (rng() < 0.7 ? Math.sign(rng() - 0.5) * (0.45 + rng() * 0.42) : rng() * 1.2 - 0.6) * half;
      stamp(2, s, lat, 2.4 + rng() * 3, 1.1 + rng() * 0.9, 0.75 + rng() * 0.25);
      if (rng() < 0.5) stamp(0, s, lat, 3 + rng() * 2, 1.2 + rng() * 0.8, 0.5);
    }
    // Rain from the night before still stands along the gutters and in the hollows of the racing line.
    for (let s = 34; s < track.length; s += 26 + rng() * 44) {
      if (track.inZone('tunnel', s, -10)) continue;
      const side = rng() < 0.5 ? -1 : 1, gutter = rng() < 0.62;
      stamp(0, s, side * half * (gutter ? 0.72 + rng() * 0.2 : rng() * 0.45), 3.5 + rng() * 8, gutter ? 1.3 + rng() * 1.4 : 1.2 + rng() * 1.2, 0.72 + rng() * 0.28);
    }
    const t = (this.map = new DataTexture(data, ALONG, ACROSS, RGBAFormat, UnsignedByteType));
    t.wrapS = RepeatWrapping; t.minFilter = t.magFilter = LinearFilter; t.needsUpdate = true;
  }

  /** Water at a spot on the track: 0 dry, 1 deepest. */
  waterAt(s: number, lateral: number) {
    const v = ((lateral / this.track.halfWidth) * 0.5 + 0.5) * ACROSS - 0.5, j = Math.floor(v), u = mod(s / this.track.length, 1) * ALONG, i = Math.floor(u);
    if (j < 0 || j >= ACROSS - 1) return 0;
    const at = (a: number, b: number) => this.data[(b * ALONG + (a % ALONG)) * 4] / 255;
    return clamp01((lerp(lerp(at(i, j), at(i + 1, j), u - i), lerp(at(i, j + 1), at(i + 1, j + 1), u - i), v - j) - SHORE) / (1 - SHORE));
  }
}

/** Depth of cracks (R), potholes (G) and roughness of the stones (B), computed once on the graphics card. */
function bakeRelief(gl: WebGLRenderer, size: number) {
  const target = new WebGLRenderTarget(size, size, { format: RGBAFormat, type: UnsignedByteType, wrapS: RepeatWrapping, wrapT: RepeatWrapping, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, depthBuffer: false });
  target.texture.anisotropy = 8;
  const quad = new FullScreenQuad(new ShaderMaterial({
    vertexShader: SCREEN,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${TILING}
      void main() {
        const float T = ${TILE}.0;
        vec2 p = vUv * T, bend = vec2(fbm(p * 1.5, T * 1.5), fbm(p * 1.5 + 5.0, T * 1.5)) - 0.5;
        // Long cracks, breaking off here and there, and nests of small ones.
        float open = smoothstep(0.35, 0.6, fbm(p * 0.5 + 3.0, T * 0.5));
        float big = 1.0 - smoothstep(0.004, 0.030 + 0.03 * noise(p * 2.0, T * 2.0), slabs(p * 0.5 + bend * 0.7, T * 0.5) * 2.0);
        float small = 1.0 - smoothstep(0.02, 0.085, slabs(p * 4.0 + bend * 1.8, T * 4.0));
        float nest = smoothstep(0.52, 0.66, fbm(p * 0.75 + 7.0, T * 0.75));
        float cracks = max(big * mix(0.35, 1.0, open), small * nest * 0.8);
        // Potholes: steep, ragged rims and a floor of loose stones.
        float hole = 0.0;
        for (int i = 0; i < 9; i++) {
          vec2 h = hash(vec2(float(i) * 3.7, 11.3)), q = (floor(vec2(i % 3, i / 3)) + 0.25 + h * 0.5) * T / 3.0, d = abs(p - q); d = min(d, T - d);
          float r = 0.24 + 0.34 * hash(vec2(float(i), 5.0)).y, ragged = length(d * vec2(1.0, 0.72 + 0.5 * h.x)) + (fbm(p * 3.0, T * 3.0) - 0.5) * 0.34;
          hole = max(hole, 1.0 - smoothstep(r * 0.62, r, ragged));
        }
        float stones = 1.0 - smoothstep(0.0, 0.42, slabs(p * 26.0, T * 26.0) * 1.6), rubble = 1.0 - smoothstep(0.0, 0.3, slabs(p * 13.0 + 4.0, T * 13.0));
        hole *= 0.80 + 0.2 * rubble;
        gl_FragColor = vec4(cracks, hole, 1.0 - stones, 1.0);
      }`,
  }));
  gl.setRenderTarget(target); quad.render(gl); gl.setRenderTarget(null);
  quad.material.dispose(); quad.dispose();
  return target.texture;
}

/**
 * GLSL for the road shader. Parallax occlusion mapping: from where the eye's ray meets the flat road it is
 * followed further down, step by step, until it hits the carved surface. Everything painted on the road is
 * then looked up at that point, so walls of holes hide what lies behind them and lines sink into cracks.
 */
export const RELIEF = /* glsl */ `
  #define SURFACE_SHADOW
  varying vec3 vAlong;
  uniform sampler2D uSurface, uRelief, uNear, uOpen; uniform float uReach;
  float surfaceShadow = 1.0, gDip = 0.0, gWater = 0.0, gDamp = 0.0; vec2 gSlope = vec2(0.0), gWaves = vec2(0.0), gWorn = vec2(0.0); vec4 gStone = vec4(0.0); vec3 gRight, gAlong;
  vec4 gGrad;
  float reliefAt(vec2 p) { vec3 t = textureGrad(uRelief, p / ${TILE}.0, gGrad.xy, gGrad.zw).rgb; return t.r * gWorn.x * 0.034 + t.g * gWorn.y * 0.085 + (1.0 - t.b) * 0.0002; }
  /** Returns the point of the road (across, along) that is really seen. */
  vec2 relief(vec2 road, float halfWidth, float lapLength) {
    float inside = 1.0 - smoothstep(halfWidth - 0.25, halfWidth, abs(road.x)), dist = length(vViewPosition);
    vec4 spot = texture2D(uSurface, vec2(road.y / lapLength, road.x / (2.0 * halfWidth) + 0.5));
    vec3 N = normalize(vNormal), V = normalize(vViewPosition), S = directionalLights[0].direction;
    gAlong = normalize(vAlong - N * dot(vAlong, N)); gRight = cross(gAlong, N);
    gWorn = vec2(smoothstep(0.05, 0.7, spot.g), smoothstep(0.1, 0.5, spot.b)) * inside;
    gGrad = vec4(dFdx(road), dFdy(road)) / ${TILE}.0;
    float close = 1.0 - smoothstep(uReach * 0.55, uReach, dist);
    if (close > 0.0 && inside > 0.0) {
      vec3 view = vec3(dot(V, gRight), dot(V, gAlong), dot(V, N));
      float floorDepth = gWorn.x * 0.034 + gWorn.y * 0.085 + 0.0012;
      vec2 slide = -view.xy / max(view.z, 0.13);
      float dip = 0.0;
      if (floorDepth > 0.008) {
        // Shallow angles travel farther, so they need more steps.
        float steps = ceil(mix(float(RELIEF_STEPS), float(RELIEF_STEPS) * 0.45, view.z)), layer = floorDepth / steps, was = 0.0, wasGap = reliefAt(road);
        dip = floorDepth;
        for (int i = 1; i <= RELIEF_STEPS; i++) {
          float d = layer * float(i), gap = reliefAt(road + slide * d) - d;
          if (gap <= 0.0) { dip = mix(was, d, wasGap / max(wasGap - gap, 1e-5)); break; }
          was = d; wasGap = gap;
          if (float(i) >= steps) break;
        }
        dip *= close;
        // The low sun leaves the near side of every hole in shade.
        vec3 sun = vec3(dot(S, gRight), dot(S, gAlong), dot(S, N));
        if (dip > 0.004 && sun.z > 0.0) {
          vec2 hit = road + slide * dip, out_ = sun.xy / max(sun.z, 0.1) * dip; float block = 0.0;
          for (int i = 1; i <= 5; i++) { float k = float(i) / 5.5; block = max(block, dip * (1.0 - k) - reliefAt(hit + out_ * k)); }
          surfaceShadow = 1.0 - clamp(block / (dip * 0.3 + 0.002), 0.0, 1.0) * 0.92;
        }
      }
      road += slide * dip;
      gDip = dip;
      float e = max(0.006, dist * 0.0007), here = reliefAt(road);
      gSlope = vec2(reliefAt(road + vec2(e, 0.0)) - here, reliefAt(road + vec2(0.0, e)) - here) / e * close * min(1.0, 0.012 / e + 0.25);
      gStone = textureGrad(uRelief, road / ${TILE}.0, gGrad.xy, gGrad.zw);
      // The same stones at a quarter of the size give the grain of the asphalt itself.
      vec2 fine = road / 0.93; vec4 g4 = gGrad * 8.6; float px = 1.0 / float(textureSize(uRelief, 0).x) * 1.5, mid = textureGrad(uRelief, fine, g4.xy, g4.zw).b;
      gSlope += (vec2(textureGrad(uRelief, fine + vec2(px, 0.0), g4.xy, g4.zw).b, textureGrad(uRelief, fine + vec2(0.0, px), g4.xy, g4.zw).b) - mid) * -0.34 * close * (1.0 - smoothstep(4.0, 12.0, dist));
      gStone.b = mid;
    }
    // Water lies level and fills whatever is lower.
    vec4 lap = texture2D(uDetail, road * 0.043), rim = texture2D(uDetail, road * 0.31);
    float level = (spot.r + (lap.b - 0.5) * 0.75 + (rim.g - 0.5) * 0.34 - ${SHORE}) * 0.055 * inside - (1.0 - inside);
    gWater = smoothstep(0.0, 0.005, level + gDip * 0.9 - 0.002) * (1.0 - 0.8 * smoothstep(20.0, 65.0, dist));
    gDamp = smoothstep(-0.018, 0.002, level + gDip * 0.4);
    if (gWater > 0.0) {
      vec2 at = (cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz).xz;
      gWaves = texture2D(uNear, at / 24.0).xy * 1.0 + (texture2D(uOpen, at / 9.0).xy + texture2D(uOpen, at.yx / 4.1).yx) * 0.10;
      gWaves *= 1.0 - smoothstep(20.0, 90.0, dist) * 0.85;
    }
    return road;
  }`;

export function carveRoad(material: MeshStandardMaterial, gl: WebGLRenderer, surface: RoadSurface, ripples: Ripples, quality: Quality) {
  const { map, steps, reach } = quality.relief, relief: Texture = bakeRelief(gl, map);
  return extend(material, `relief${steps}`, (shader) => {
    Object.assign(shader.uniforms, { uSurface: { value: surface.map }, uRelief: { value: relief }, uNear: { value: ripples.near.texture }, uOpen: { value: ripples.open.texture }, uReach: { value: reach } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aAlong; varying vec3 vAlong;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = normalMatrix * aAlong;');
    shader.fragmentShader = `#define RELIEF_STEPS ${steps}\n${shader.fragmentShader}`
      // After the lights, whose direction it needs.
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${RELIEF}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        normal = normalize(normal + gRight * gSlope.x + gAlong * gSlope.y);
        // Water is flat apart from its ripples, which are solved in world space.
        normal = normalize(mix(normal, normalize(nonPerturbedNormal - (viewMatrix * vec4(gWaves.x, 0.0, gWaves.y, 0.0)).xyz), gWater));`);
  });
}
