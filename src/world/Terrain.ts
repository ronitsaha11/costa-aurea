import { BufferAttribute, BufferGeometry, DataTexture, Group, HalfFloatType, LinearFilter, Mesh, MeshStandardMaterial, RedFormat, DataUtils } from 'three';
import { clamp01, smoothstep } from '../core/math';
import type { Ground } from './Ground';
import { extend } from '../fx/shaders';
import type { NoiseTextures } from './noiseTextures';
import { LAYER, METRES, type Surfaces, SURFACES } from './surfaces';

export const WORLD = { minX: -1700, maxX: 1500, minZ: -1500, maxZ: 420 };

/**
 * Turf, scrub, limestone, sand and town paving chosen by height, slope and noise. Needs an `aUrban` attribute.
 * Rock is projected from the side it faces, so cliffs are not smeared. With `street` (the strip along the
 * track, whose uv holds metres from the wall and lap distance) it also draws pavements and parking bays.
 */
export function landscapeMaterial(noise: NoiseTextures, surfaces: Surfaces, street = false) {
  const material = new MeshStandardMaterial({ roughness: 0.96, metalness: 0, envMapIntensity: 0.6 });
  return extend(material, `landscape${street}`, (shader) => {
    shader.uniforms.uDetail = { value: noise.detail }; shader.uniforms.uSurfaces = surfaces;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aUrban; varying float vUrban; varying vec3 vWorld; varying vec3 vUpN; varying vec2 vStreet;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvUrban = aUrban; vWorld = position; vUpN = normal; vStreet = ${street ? 'uv' : 'vec2(99.0)'};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vUrban; varying vec3 vWorld; varying vec3 vUpN; varying vec2 vStreet; uniform sampler2D uDetail; vec3 gBump = vec3(0.0); float gRough = 0.96;
        ${SURFACES}`)
      .replace('#include <color_fragment>', /* glsl */ `
        vec4 n1 = texture2D(uDetail, vWorld.xz * 0.011), n2 = texture2D(uDetail, vWorld.xz * 0.083), n3 = texture2D(uDetail, vWorld.xz * 0.0017);
        vec3 N = normalize(vUpN), dx = dFdx(vWorld), dy = dFdy(vWorld);
        float slope = 1.0 - N.y, near = 1.0 - smoothstep(60.0, 260.0, length(vViewPosition));

        // Mediterranean hillside: sun-bleached grass, greener where water gathers, dark cushions of scrub.
        vec4 turf = surfaceAt(vWorld.xz, ${LAYER.turf}.0, ${METRES.turf}.0), wide = surfaceAt(vWorld.zx * 0.23, ${LAYER.turf}.0, ${METRES.turf}.0);
        vec3 dry = vec3(0.330, 0.255, 0.120), green = vec3(0.118, 0.142, 0.042), scrub = vec3(0.038, 0.058, 0.020), earth = vec3(0.270, 0.190, 0.120);
        float lush = smoothstep(0.30, 0.66, n1.g * 0.55 + n3.b * 0.55 - (wide.z - 0.5) * 0.5);
        vec3 c = mix(green, dry, lush);
        c = mix(c, earth, smoothstep(0.60, 0.72, n1.b * 0.6 + n2.g * 0.42) * 0.7);
        c *= (0.40 + 1.15 * turf.z) * mix(0.55, 1.05, turf.w) * (0.75 + 0.5 * wide.z);
        float bushes = smoothstep(0.47, 0.54, n2.b * 0.42 + n1.b * 0.42 + n3.g * 0.16 + (wide.z - 0.5) * 0.30);
        c = mix(c, scrub * (0.35 + 1.5 * wide.z) * (0.6 + 0.8 * turf.z), bushes * 0.92);
        gBump = vec3(turf.x + wide.x * 0.7, 0.0, turf.y + wide.y * 0.7) * (0.55 + 0.5 * bushes) * near;

        // Limestone breaks through wherever it is too steep for soil.
        float stone = smoothstep(0.24, 0.40, slope + (n2.g - 0.5) * 0.24 + (n1.b - 0.5) * 0.36 + (n3.g - 0.5) * 0.3);
        if (stone > 0.004) {
          vec3 w = pow(abs(N), vec3(3.0)); w /= w.x + w.y + w.z;
          float size = ${METRES.rock}.0;
          vec4 rx = surfaceAt(vWorld.zy, ${LAYER.rock}.0, size, dx.zy, dy.zy), rz = surfaceAt(vWorld.xy + 5.0, ${LAYER.rock}.0, size, dx.xy, dy.xy), far = surfaceAt(vec2((vWorld.x + vWorld.z) * 0.45, vWorld.y * 1.9 + n1.g * 22.0), ${LAYER.turf}.0, size * 4.6, vec2((dx.x + dx.z) * 0.45, dx.y * 1.9), vec2((dy.x + dy.z) * 0.45, dy.y * 1.9));
          vec4 r = rx * (w.x + w.y * 0.5) + rz * (w.z + w.y * 0.5);
          // Beds of slightly different stone, stained by iron and by rain.
          float bed = texture2D(uDetail, vec2((vWorld.x + vWorld.z) * 0.0012, vWorld.y * 0.021)).b, rust = smoothstep(0.52, 0.70, n1.g * 0.5 + bed * 0.55);
          vec3 rock = mix(vec3(0.255, 0.225, 0.185), vec3(0.455, 0.410, 0.340), bed * 0.7 + far.z * 0.5); rock = mix(rock, vec3(0.42, 0.265, 0.150), rust * 0.55);
          rock *= (0.42 + 1.05 * r.z) * mix(0.28, 1.12, r.w) * mix(0.35, 1.12, far.w) * (0.7 + 0.55 * far.z);
          // Soil and grass hold on in the ledges.
          float ledge = stone * smoothstep(0.12, 0.55, stone + (r.w - 0.5) * 0.9 + (far.w - 0.62) * 1.3 - bushes * 0.30);
          c = mix(c, rock, ledge);
          vec3 bump = vec3(rz.x * w.z, r.y, rx.x * w.x) * 1.15 * mix(0.35, 1.0, near) + vec3(far.x * w.z, far.y * 1.4, far.x * w.x) * 0.5;
          gBump = mix(gBump, bump, ledge);
        }
        vec3 sand = vec3(0.50, 0.400, 0.270) * (0.8 + 0.4 * turf.z);
        float beach = 1.0 - smoothstep(1.7, 3.2, vWorld.y + (n2.g - 0.5) * 1.5);
        c = mix(c, sand * mix(0.45, 1.0, smoothstep(0.1, 0.9, vWorld.y)), beach);

        float urban = vUrban * step(slope, 0.2) * smoothstep(0.30, 0.38, n1.b + 0.2 + vUrban * 0.1);
        if (urban > 0.0) {
          vec4 slab = surfaceAt(vWorld.xz, ${LAYER.paving}.0, ${METRES.paving}, dx.xz, dy.xz);
          vec3 paved = mix(vec3(0.30, 0.268, 0.228), vec3(0.235, 0.225, 0.21), n1.g) * (0.45 + 1.1 * slab.z) * mix(0.6, 1.05, slab.w) * (0.75 + 0.5 * n2.b);
          float rough = 0.82; vec2 tilt = slab.xy * 0.45;
          ${street ? /* glsl */ `
          // From the wall outwards: pavement, granite kerb, parking bays, kerb, pavement along the houses.
          float off = vStreet.x, s = vStreet.y / 6.4, slot = floor(s + 0.5), e = fwidth(off) + 1e-4;
          float island = step(mod(slot + 0.01, 6.0), 0.5) * step(abs(fract(s + 0.5) - 0.5), 0.34);
          float lane = clamp((1.62 - abs(off - 5.35)) / e + 0.5, 0.0, 1.0) * (1.0 - island);
          float kerb = clamp((0.13 - abs(abs(off - 5.35) - 1.75)) / e + 0.5, 0.0, 1.0);
          vec4 grit = surfaceAt(vWorld.xz, ${LAYER.gravel}.0, 0.9, dx.xz, dy.xz);
          vec3 tar = vec3(0.066, 0.064, 0.063) * (0.7 + 0.5 * grit.z + 0.5 * n2.b);
          tar = mix(tar, vec3(0.52), clamp((0.045 - abs(fract(s) - 0.5) * 6.4) / (fwidth(vStreet.y) + 1e-4) + 0.5, 0.0, 1.0) * 0.8 * step(off, 6.9));
          paved = mix(paved, tar, lane); paved = mix(paved, vec3(0.40, 0.385, 0.36) * (0.8 + 0.4 * n2.a) * (1.0 - 0.5 * step(fract(vStreet.y), 0.02)), kerb);
          tilt = mix(tilt, grit.xy * 0.2, lane) * (1.0 - kerb);` : ''}
          c = mix(c, paved, urban); gRough = mix(gRough, rough, urban); gBump = mix(gBump, vec3(tilt.x, 0.0, tilt.y) * near, urban);
        }
        diffuseColor.rgb *= c;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(gBump, 0.0)).xyz);');
  });
}

/** Landscape mesh in frustum-cullable tiles, plus a height texture the sea uses for shallows and foam. */
export function createTerrain(ground: Ground, noise: NoiseTextures, surfaces: Surfaces, cell: number) {
  const nx = Math.round((WORLD.maxX - WORLD.minX) / cell), nz = Math.round((WORLD.maxZ - WORLD.minZ) / cell);
  const w = nx + 1, count = w * (nz + 1);
  const height = new Float32Array(count), urban = new Float32Array(count), real = new Float32Array(count);
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const k = j * w + i, x = WORLD.minX + i * cell, z = WORLD.minZ + j * cell;
    const h = (real[k] = ground.height(x, z));
    // Stay below the finely tessellated road apron, whose outer edge meets the true surface.
    const under = 1 - smoothstep(24, 24 + cell * 1.6, ground.distance);
    urban[k] = clamp01(ground.urban(x, z) * smoothstep(8, 40, ground.inland));
    let low = h;
    if (under > 0) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) low = Math.min(low, ground.height(x + a * cell, z + b * cell));
    height[k] = h - (h - low + 1.6) * under;
  }

  const material = landscapeMaterial(noise, surfaces);
  const group = new Group();
  const TILE = 32;
  const normalAt = (i: number, j: number) => {
    const at = (a: number, b: number) => height[Math.min(Math.max(b, 0), nz) * w + Math.min(Math.max(a, 0), nx)];
    const x = at(i - 1, j) - at(i + 1, j), z = at(i, j - 1) - at(i, j + 1), y = 2 * cell, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
  for (let tj = 0; tj < nz; tj += TILE) for (let ti = 0; ti < nx; ti += TILE) {
    const cw = Math.min(TILE, nx - ti), ch = Math.min(TILE, nz - tj);
    const pos: number[] = [], nor: number[] = [], urb: number[] = [], index: number[] = [];
    let top = -Infinity;
    for (let j = 0; j <= ch; j++) for (let i = 0; i <= cw; i++) {
      const k = (tj + j) * w + ti + i;
      top = Math.max(top, height[k]);
      pos.push(WORLD.minX + (ti + i) * cell, height[k], WORLD.minZ + (tj + j) * cell);
      nor.push(...normalAt(ti + i, tj + j));
      urb.push(urban[k]);
      if (i < cw && j < ch) {
        const a = j * (cw + 1) + i, b = a + cw + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    if (top < -9) continue; // open sea bed is never visible
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('aUrban', new BufferAttribute(new Float32Array(urb), 1));
    g.setIndex(index);
    const m = new Mesh(g, material);
    m.receiveShadow = true;
    group.add(m);
  }

  const half = new Uint16Array(count);
  for (let i = 0; i < count; i++) half[i] = DataUtils.toHalfFloat(real[i]);
  const heightMap = new DataTexture(half, w, nz + 1, RedFormat, HalfFloatType);
  heightMap.minFilter = heightMap.magFilter = LinearFilter;
  heightMap.needsUpdate = true;
  return { group, heightMap };
}

/** Loose boulders: the same limestone, wrapped around each one from three sides. */
export function boulderMaterial(surfaces: Surfaces) {
  return extend(new MeshStandardMaterial({ roughness: 0.95 }), 'boulder', (shader) => {
    shader.uniforms.uSurfaces = surfaces;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSpot, vSide;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (instanceMatrix * vec4(position, 1.0)).xyz; vSide = normalize(mat3(instanceMatrix) * normal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSpot, vSide; ${SURFACES}`)
      .replace('#include <color_fragment>', /* glsl */ `
        vec3 w = pow(abs(normalize(vSide)), vec3(3.0)); w /= w.x + w.y + w.z;
        vec4 rx = surfaceAt(vSpot.zy, ${LAYER.rock}.0, 6.0), ry = surfaceAt(vSpot.xz, ${LAYER.rock}.0, 6.0), rz = surfaceAt(vSpot.xy, ${LAYER.rock}.0, 6.0), r = rx * w.x + ry * w.y + rz * w.z;
        diffuseColor.rgb *= vec3(0.44, 0.395, 0.33) * (0.4 + 1.1 * r.z) * mix(0.35, 1.1, r.w);`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(rz.x * w.z + ry.x * w.y, rx.y * w.x + rz.y * w.z, rx.x * w.x + ry.y * w.y, 0.0)).xyz * 0.9);');
  });
}
