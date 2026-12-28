import { BufferAttribute, BufferGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Vector3, type WebGLRenderer } from 'three';
import { clamp01, smoothstep } from '../core/math';
import type { Quality } from '../fx/quality';
import type { Ripples } from '../fx/Ripples';
import { ROAD, type Surroundings } from '../fx/Surroundings';
import { KERB_WIDTH, type Track } from '../track/Track';
import type { Ground } from './Ground';
import type { NoiseTextures } from './noiseTextures';
import { carveRoad, type RoadSurface, TILE } from './roadSurface';
import { LAYER, METRES, type Surfaces, SURFACES } from './surfaces';
import { landscapeMaterial } from './Terrain';

const CHUNK = 80;

/** Builds a ribbon along the track. `profile` returns the cross-section vertices for one sample. */
export function ribbon(
  track: Track,
  profile: (i: number) => { p: Vector3; u: number; v?: number }[],
  extra?: { name: string; size: number; get: (i: number, k: number) => number[] }[],
  chunk = CHUNK,
) {
  const geometries: BufferGeometry[] = [];
  for (let start = 0; start < track.count; start += chunk) {
    const rows = Math.min(chunk, track.count - start) + 1;
    const pos: number[] = [], uv: number[] = [], index: number[] = [];
    const extras = (extra ?? []).map(() => [] as number[]);
    let w = 0;
    for (let r = 0; r < rows; r++) {
      const i = (start + r) % track.count;
      const section = profile(i);
      w = section.length;
      section.forEach(({ p, u, v }, k) => {
        pos.push(p.x, p.y, p.z);
        uv.push(u, v ?? (start + r) * track.spacing);
        extra?.forEach((e, j) => extras[j].push(...e.get(i, k)));
      });
      if (r === rows - 1) break;
      for (let k = 0; k < w - 1; k++) {
        const a = r * w + k;
        index.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    extra?.forEach((e, j) => g.setAttribute(e.name, new BufferAttribute(new Float32Array(extras[j]), e.size)));
    g.setIndex(index);
    g.computeVertexNormals();
    geometries.push(g);
  }
  return geometries;
}

/** Wall artwork: fictional sponsors only, drawn at load so there is no image to download. */
function createBannerTexture() {
  const c = document.createElement('canvas');
  c.width = 4096; c.height = 128;
  const g = c.getContext('2d')!;
  const panels: [string, string, string][] = [
    ['SOLENNE', '#0c1420', '#f2ede4'], ['COSTA AUREA', '#f1ece2', '#10233a'], ['LUMEN ENERGY', '#d9532c', '#fff4e6'],
    ['NOCTA AUDIO', '#101113', '#e8c27a'], ['VANTIS TYRES', '#f1ece2', '#b3261e'], ['MERIDIAN BANK', '#12385a', '#ffffff'],
    ['SOLENNE', '#f1ece2', '#0c1420'], ['ORRERY WATCHES', '#1b1d1f', '#f1ece2'],
  ];
  const w = c.width / panels.length;
  panels.forEach(([text, bg, fg], i) => {
    g.fillStyle = bg; g.fillRect(i * w, 0, w, c.height);
    g.fillStyle = fg; g.font = 'italic 700 74px "Saira Variable", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, (i + 0.5) * w, c.height / 2 + 6, w * 0.84);
  });
  const t = new CanvasTexture(c);
  t.wrapS = RepeatWrapping; t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Whether a steel crash barrier stands at this sample of the track instead of a wall. */
export function railed(track: Track, i: number, side: number) {
  const s = i * track.spacing, open = track.inZone('hills', s, 10) || (s > track.controlS[5] && s < track.controlS[12] - 40);
  return open && !track.inZone('tunnel', s, 30) && track.curvature[i] * side > -0.0055;
}

export interface RoadParts { gl: WebGLRenderer; surfaces: Surfaces; surface: RoadSurface; ripples: Ripples; surroundings: Surroundings; quality: Quality }

export function createRoad(track: Track, ground: Ground, noise: NoiseTextures, { gl, surfaces, surface, ripples, surroundings, quality }: RoadParts) {
  const group = new Group();
  const hw = track.halfWidth;
  const zone = Array.from({ length: track.count }, (_, i) => {
    const s = i * track.spacing;
    return { hills: track.inZone('hills', s) || (s > track.controlS[5] && s < track.controlS[14]), tunnel: track.inZone('tunnel', s, 12) };
  });

  // ------------------------------------------------------------ road, kerbs and verge
  const cross = [-1, -0.5, 0, 0.35, 0.7, 1];
  const laterals = (i: number) => {
    const l = track.barrierLeft[i], r = track.barrierRight[i], half = [hw, hw + 0.33, hw + 0.65, hw + 0.97, hw + KERB_WIDTH];
    return [-l, ...half.slice().reverse().map((v) => -v), ...cross.slice(1, -1).map((c) => c * hw), ...half, r];
  };
  const road = ribbon(track, (i) => laterals(i).map((lat) => ({ p: track.pointAt(i * track.spacing, lat, new Vector3()), u: lat })), [
    { name: 'aTrack', size: 3, get: (i, k) => [k < 7 ? track.kerbLeft[i] : track.kerbRight[i], zone[i].hills ? 1 : 0, clamp01(Math.abs(track.curvature[i]) * 90)] },
    { name: 'aAlong', size: 3, get: (i) => [track.tx[i], track.grade[i], track.tz[i]] },
  ]);
  const material = new MeshStandardMaterial({ roughness: 0.8, metalness: 0, envMapIntensity: 0.9 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uDetail: { value: noise.detail }, uHalf: { value: hw }, uStart: { value: track.startS }, uLength: { value: track.length }, uSurfaces: surfaces,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aTrack; varying vec3 vTrack; varying vec2 vRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTrack = aTrack; vRoad = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vTrack; varying vec2 vRoad;
        uniform sampler2D uDetail; uniform float uHalf, uStart, uLength;
        float gRough;
        ${SURFACES}
        float pick(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        // Coverage of a painted stripe centred on c with half width w, filtered so it never sparkles.
        float stripe(float x, float c, float w) { float f = fwidth(x) + 1e-4; return clamp((w - abs(x - c)) / f + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / f); }
        float square(float x) { float f = fwidth(x); return mix(smoothstep(-f, f, sin(x * 6.28318) * 0.16), 0.5, smoothstep(0.25, 0.7, f)); }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec2 road = relief(vRoad, uHalf, uLength);
        float lat = road.x, along = road.y, side = abs(lat);
        vec4 fine = texture2D(uDetail, road * 0.55), mid = texture2D(uDetail, road * vec2(0.09, 0.021)), big = texture2D(uDetail, road * 0.0061);
        float grain = fine.r * 0.5 + fine.a * 0.5;
        vec3 asphalt = vec3(0.064, 0.062, 0.061) * (0.55 + 0.62 * grain + 0.35 * mid.b + 0.35 * big.g);
        // Rubbered-in racing line, long resurfacing seams.
        float groove = exp(-pow((lat + (big.b - 0.5) * 7.0) / 2.6, 2.0));
        asphalt *= 1.0 - groove * (0.16 + 0.22 * vTrack.z) * (0.6 + 0.8 * mid.g);
        asphalt *= 1.0 - 0.28 * stripe(lat, 0.06, 0.03) * step(0.3, big.r + mid.r * 0.5);
        gRough = 0.95 - groove * 0.13 - 0.10 * mid.g;
        // Trenches dug and filled again: rectangles of newer asphalt, sealed along the edges with tar.
        vec2 plot = vec2(lat / 4.3 + 0.35, along / 19.0), lot = floor(plot), in_ = (fract(plot) - 0.5) * vec2(4.3, 19.0); float luck = pick(lot + 3.7);
        vec2 reach = vec2(0.8 + 1.1 * pick(lot + 9.1), 1.5 + 6.5 * pick(lot + 5.3)), rim = reach - abs(in_ - vec2(0.2, 0.7)); float inner = min(rim.x, rim.y), soft = fwidth(lat) + fwidth(along) * 0.5 + 0.01;
        float filled = smoothstep(-soft, soft, inner) * step(luck, vTrack.y > 0.5 ? 0.24 : 0.15);
        asphalt = mix(asphalt, vec3(0.040, 0.040, 0.041) * (0.7 + 0.6 * grain), filled * 0.75);
        float seam = filled * (1.0 - smoothstep(0.05, 0.05 + soft, inner));
        // Cracks filled with tar wander across the older stretches.
        float snake = texture2D(uDetail, road * vec2(0.021, 0.012)).g - 0.5, snakeWide = fwidth(snake); seam = max(seam, (1.0 - smoothstep(0.0028, 0.0028 + snakeWide, abs(snake))) * smoothstep(0.52, 0.62, big.a) * min(1.0, 0.012 / max(snakeWide, 1e-4)) * 0.85);
        asphalt = mix(asphalt, vec3(0.013), seam * 0.85); gRough = mix(gRough, 0.50, seam);
        // Rubber left by locked and sliding wheels, always in pairs, thickest in the corners.
        vec4 slide = texture2D(uDetail, vec2(lat * 0.021 + along * 0.0009, along * 0.0043)); float track_ = fract(lat * 0.36 + slide.g * 1.3 + along * 0.002);
        float tyre = (smoothstep(0.10, 0.13, track_) - smoothstep(0.19, 0.22, track_) + smoothstep(0.62, 0.65, track_) - smoothstep(0.71, 0.74, track_)) * smoothstep(0.50, 0.66, slide.b * 0.6 + slide.a * 0.42 + vTrack.z * 0.18);
        asphalt *= 1.0 - tyre * (0.14 + 0.26 * vTrack.z);
        // Dust and sand gather where nobody drives.
        float dust = smoothstep(uHalf - 2.2, uHalf + 0.3, side + (mid.g - 0.5) * 2.4) * smoothstep(0.25, 0.75, fine.g * 0.4 + big.b * 0.7);
        asphalt = mix(asphalt, vec3(0.190, 0.160, 0.125) * (0.6 + 0.7 * grain), dust * 0.55);
        // Cracks hold dirt and shade, holes show the gravel under the asphalt.
        asphalt *= 1.0 - 0.6 * gStone.r * gWorn.x;
        asphalt = mix(asphalt, vec3(0.075, 0.066, 0.058) * (0.45 + 0.9 * gStone.b * grain + 0.3 * mid.g), smoothstep(0.25, 0.8, gStone.g) * gWorn.y * 0.85);
        asphalt *= 1.0 - 0.45 * smoothstep(0.0, 0.05, gDip);

        float wear = 0.62 + 0.38 * smoothstep(0.25, 0.6, mid.a + fine.a * 0.3);
        float dash = clamp((0.25 - abs(fract(along / 12.0) - 0.5)) / (fwidth(along / 12.0) + 1e-4) + 0.5, 0.0, 1.0);
        float paint = stripe(side, uHalf - 0.38, 0.10) + stripe(side, uHalf / 3.0, 0.07) * dash;
        // Start line chequers and grid slots.
        float ds = along - uStart;
        float inRoad = step(side, uHalf - 0.45);
        float line = clamp((1.2 - abs(ds)) / (fwidth(ds) + 1e-4) + 0.5, 0.0, 1.0) * inRoad;
        float checker = abs(square(lat / 1.2) - square(ds / 1.2 + 0.25));
        float g = -ds - 6.0, slot = floor(g / 8.0), cell = fract(g / 8.0) * 8.0;
        float column = mod(slot, 2.0) < 0.5 ? -3.4 : 3.4;
        float bay = step(0.0, g) * step(slot, 7.0) * (stripe(cell, 0.3, 0.08) * step(abs(lat - column), 1.35)
          + stripe(abs(lat - column), 1.35, 0.07) * step(cell, 2.4) * step(0.3, cell));
        paint = clamp(paint + bay, 0.0, 1.0) * wear;
        vec3 surface = mix(asphalt, vec3(0.62, 0.61, 0.57), paint * (1.0 - 0.9 * max(gStone.r * gWorn.x, smoothstep(0.1, 0.4, gStone.g) * gWorn.y)));
        surface = mix(surface, mix(vec3(0.03), vec3(0.66), checker), line);
        gRough = mix(gRough, 0.72, paint);

        // Kerbs, then verge: dry grass in the hills, warm paving in town.
        float over = side - uHalf;
        float kerbZone = clamp(over / (fwidth(side) + 1e-4) + 0.5, 0.0, 1.0);
        vec3 kerb = mix(vec3(0.50, 0.028, 0.022), vec3(0.68, 0.66, 0.62), square(along / 4.0)) * (0.55 + 0.45 * mid.g + 0.25 * fine.g) * (1.0 - 0.45 * smoothstep(0.55, 0.75, mid.a) * (1.0 - vTrack.z * 0.4));
        vec3 grass = vec3(0.0), paving = vec3(0.0);
        if (over > -0.1) {
          vec2 gx = gGrad.xy * ${TILE}.0, gy = gGrad.zw * ${TILE}.0;
          if (vTrack.y > 0.0) {
            // The shoulder is gravel beside the road and turns to turf towards the rail.
            vec4 blades = surfaceAt(road, ${LAYER.turf}.0, ${METRES.turf}.0, gx, gy), stones = surfaceAt(road, ${LAYER.gravel}.0, 1.6, gx, gy);
            grass = mix(vec3(0.112, 0.132, 0.042), vec3(0.290, 0.225, 0.110), mid.b) * (0.40 + 1.2 * blades.z) * mix(0.55, 1.0, blades.w);
            grass = mix(vec3(0.330, 0.295, 0.245) * (0.45 + 1.0 * stones.z) * mix(0.5, 1.0, stones.w), grass, smoothstep(0.35, 0.65, (over - 0.6) * 0.30 + mid.g * 0.75 - 0.10));
            gSlope += blades.xy * 0.5 * vTrack.y * smoothstep(${KERB_WIDTH.toFixed(2)}, ${(KERB_WIDTH + 0.1).toFixed(2)}, over) * (1.0 - smoothstep(20.0, 60.0, length(vViewPosition)));
          }
          if (vTrack.y < 1.0) {
            vec4 slab = surfaceAt(road.yx, ${LAYER.paving}.0, ${METRES.paving}, gx.yx, gy.yx);
            paving = vec3(0.285, 0.258, 0.225) * (0.45 + 1.1 * slab.z) * mix(0.6, 1.05, slab.w) * (0.8 + 0.35 * mid.g);
            gSlope += slab.yx * 0.35 * (1.0 - vTrack.y) * smoothstep(${KERB_WIDTH.toFixed(2)}, ${(KERB_WIDTH + 0.1).toFixed(2)}, over) * (1.0 - smoothstep(20.0, 60.0, length(vViewPosition)));
          }
        }
        vec3 verge = mix(paving, grass, vTrack.y);
        float pastKerb = smoothstep(${KERB_WIDTH.toFixed(2)} - 0.03, ${KERB_WIDTH.toFixed(2)} + 0.03, over);
        vec3 edge = mix(mix(verge * 0.9, kerb, smoothstep(0.35, 0.6, vTrack.x)), verge, pastKerb);
        surface = mix(surface, edge, kerbZone);
        // Dust and shade gather at the foot of the wall.
        gRough = mix(gRough, 0.88, kerbZone);
        // Wet asphalt is darker and shinier; standing water is a mirror over a dim floor.
        surface *= mix(1.0, 0.50, gDamp);
        gRough = mix(mix(gRough, 0.46, gDamp * 0.85), 0.02, gWater);
        surface = mix(surface, surface * vec3(0.52, 0.56, 0.60), gWater);
        diffuseColor.rgb = surface;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;');
  };
  carveRoad(material, gl, surface, ripples, quality);
  surroundings.patch(material, ROAD);
  for (const g of road) {
    const m = new Mesh(g, material);
    m.receiveShadow = true;
    group.add(m);
  }

  // ------------------------------------------------------------ walls in town and outside corners, steel rails in the hills
  const wallMat = new MeshStandardMaterial({ map: createBannerTexture(), roughness: 0.55, metalness: 0.05, side: 2 });
  wallMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = { value: noise.detail };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aWall; varying vec3 vWall; varying vec2 vRun;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall; vRun = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWall; varying vec2 vRun; uniform sampler2D uDetail; float gSteel = 0.0;')
      .replace('#include <map_fragment>', /* glsl */ `
        // vWall: height 0..1, banner amount, corner amount. vRun: distance in metres.
        float h = vWall.x, steel = smoothstep(1.4, 1.6, vWall.y);
        vec3 art = texture2D(map, vec2(vRun.x / 28.0, clamp((h - 0.12) / 0.72, 0.0, 1.0))).rgb;
        float chevron = fract((vRun.x * 0.5 + (abs(h - 0.5) * 0.7)));
        float cw = fwidth(vRun.x * 0.5 + abs(h - 0.5) * 0.7);
        vec3 warn = mix(vec3(0.62, 0.035, 0.025), vec3(0.75, 0.73, 0.69), smoothstep(0.5 - cw, 0.5 + cw, chevron));
        vec3 concrete = vec3(0.42, 0.40, 0.37);
        vec3 wall = mix(concrete, art, min(vWall.y, 1.0));
        wall = mix(wall, warn, step(0.5, vWall.z));
        wall = mix(concrete * 0.8, wall, step(0.12, h) * step(h, 0.84));
        vec3 dirt = texture2D(uDetail, vec2(vRun.x * 0.05, h * 0.4)).rgb;
        wall *= 0.72 + 0.4 * dirt.g;
        wall *= mix(0.62, 1.0, smoothstep(0.0, 0.35, h));
        wall *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.012, abs(fract(vRun.x / 4.0) - 0.5)));
        // Galvanised steel: overlapping lengths with bolts, streaked with rust and dirt.
        vec3 zinc = vec3(0.50, 0.515, 0.53) * (0.70 + 0.45 * dirt.g) * (1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.02, abs(fract(vRun.x / 4.0) - 0.5))));
        zinc = mix(zinc, vec3(0.22, 0.115, 0.055), smoothstep(0.60, 0.74, texture2D(uDetail, vec2(vRun.x * 0.16, h * 0.13)).b) * 0.6);
        gSteel = steel;
        diffuseColor.rgb *= mix(wall, zinc, steel);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.6, 0.42, gSteel);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gSteel * 0.75;');
  };
  const HEIGHT = 1.05;
  for (const side of [-1, 1] as const) {
    const barrier = side < 0 ? track.barrierLeft : track.barrierRight;
    const levels: [number, number, number][] = [[0.02, -0.1, 0], [0, 0.35, 0.33], [0, 0.95, 0.9], [0.03, HEIGHT, 1], [0.3, HEIGHT, 1], [0.34, -1.6, 0.3]];
    // The same number of corners, folded into the W of a crash barrier.
    const beam: [number, number, number][] = [[0.09, 0.40, 0], [0, 0.47, 0.2], [0.07, 0.56, 0.4], [0.07, 0.60, 0.6], [0, 0.69, 0.8], [0.09, 0.76, 1]];
    const geometries = ribbon(track, (i) => (railed(track, i, side) ? beam : levels).map(([o, y]) => {
      const p = track.pointAt(i * track.spacing, side * (barrier[i] + o), new Vector3());
      p.y += y;
      return { p, u: side * -i * track.spacing, v: 0 };
    }), [{
      name: 'aWall', size: 3, get: (i, k) => {
        const kappa = track.curvature[i] * side, outside = kappa < -0.0055 ? 1 : 0;
        return [levels[k][2], railed(track, i, side) ? 2 : zone[i].tunnel ? 0 : 1, zone[i].tunnel ? 0 : outside];
      },
    }]);
    // Distance must keep increasing across the loop seam, so rebuild u from the running row.
    geometries.forEach((g, c) => {
      const uv = g.getAttribute('uv');
      for (let k = 0; k < uv.count; k++) uv.setX(k, side * -(c * CHUNK + Math.floor(k / levels.length)) * track.spacing);
      const m = new Mesh(g, wallMat);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    });
  }

  // ------------------------------------------------------------ apron joining wall to landscape
  const apronMat = landscapeMaterial(noise, surfaces, true);
  for (const side of [-1, 1] as const) {
    const barrier = side < 0 ? track.barrierLeft : track.barrierRight;
    const steps = [0, 2, 3.4, 5, 8, 12, 17, 23];
    const geometries = ribbon(track, (i) => {
      // On the inside of tight corners a wide apron would fold over itself.
      const inner = track.curvature[i] * side;
      const reach = inner > 0.001 ? Math.min(1, (0.72 / inner - barrier[i]) / 23) : 1;
      const row = steps.map((o) => {
        const d = side * (barrier[i] + o * reach), x = track.x[i] - track.tz[i] * d, z = track.z[i] + track.tx[i] * d;
        const edge = track.pointAt(i * track.spacing, side * barrier[i], new Vector3()).y - 0.05;
        const k = smoothstep(0, 6, o);
        return { p: new Vector3(x, edge * (1 - k) + (ground.height(x, z) + 0.05) * k, z), u: o };
      });
      return side < 0 ? row.reverse() : row;
    }, [{ name: 'aUrban', size: 1, get: (i) => [zone[i].hills ? 0 : 1] }]);
    for (const g of geometries) {
      const m = new Mesh(g, apronMat);
      m.receiveShadow = true;
      group.add(m);
    }
  }
  return group;
}
