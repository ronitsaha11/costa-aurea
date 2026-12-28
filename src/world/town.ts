import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, Group, InstancedBufferAttribute, OctahedronGeometry,
  InstancedBufferGeometry, LatheGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, ShaderMaterial, Sphere, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRng } from '../core/math';
import type { Ripples } from '../fx/Ripples';
import { extend } from '../fx/shaders';
import type { Surroundings } from '../fx/Surroundings';
import type { Track } from '../track/Track';
import { FLOOR, HOUSE_BAY } from './facade';
import { streetTree, wind } from './foliage';
import type { Ground } from './Ground';
import { merge, type Placement, scatter, tint } from './scatter';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new BoxGeometry(w, h, d).translate(x, y, z);
const lathe = (points: [number, number][], sides: number) => new LatheGeometry(points.map(([x, y]) => new Vector2(x, y)), sides);
const colors = (...hex: number[]) => hex.map((c) => new Color(c));

/** A house or block. Its front looks along local +x, which is towards the road. */
export interface Building { x: number; y: number; z: number; yaw: number; deep: number; high: number; wide: number }

// ---------------------------------------------------------------- building parts, all with +x pointing away from the wall

/** Slab, brackets and an iron railing. */
const balcony = () => {
  const iron = 0x1c1d20, parts = [tint(box(0.95, 0.14, 2.7, 0.47, 0), 0xe6dccb), tint(box(0.07, 0.05, 2.7, 0.9, 1.0), iron), tint(box(0.9, 0.05, 0.06, 0.45, 1.0, 1.32), iron), tint(box(0.9, 0.05, 0.06, 0.45, 1.0, -1.32), iron)];
  for (let i = -5; i <= 5; i++) parts.push(tint(box(0.035, 0.95, 0.035, 0.9, 0.53, i * 0.26), iron));
  for (const z of [-1, 1]) parts.push(tint(box(0.6, 0.28, 0.16, 0.3, -0.2, z), 0xcfc3ae));
  return merge(parts);
};

/** Boxes of geraniums hung over a railing: leaves in small tufts with a few blossoms, all a little different. */
const geraniums = () => {
  const rng = createRng(19), parts = [tint(box(0.2, 0.18, 1.7, 0.98, 0.78, 0.2), 0x6e4433)];
  for (let i = 0; i < 15; i++) { const size = 0.10 + rng() * 0.11, bloom = rng() < 0.34; parts.push(tint(new OctahedronGeometry(size, 0).translate(0.98 + (rng() - 0.35) * 0.26, 0.9 + rng() * 0.16 - (bloom ? 0 : 0.05), 0.2 + (rng() - 0.5) * 1.7), bloom ? [0xb23a4e, 0xc9607a, 0xd8cfc4][i % 3] : [0x3f5a2c, 0x4d6b35, 0x334b26][i % 3], 0.6, 1.1)); }
  return merge(parts);
};

/** Striped canvas over a shop front. The dark stripes take the colour of the instance. */
const awning = () => {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const c = i % 2 ? 0xffffff : 0x8a8a8a, z = (i - 3.5) * 0.36;
    parts.push(tint(box(1.65, 0.04, 0.36).rotateZ(-0.42).translate(0.75, 0.0, z), c), tint(box(0.03, 0.26, 0.36, 1.5, -0.45, z), c));
  }
  return merge(parts);
};

/** Tanks, ducts and a mast for flat roofs. */
const roofKit = () => merge([
  tint(box(3.2, 1.7, 2.4, 0.6, 0.85, 0.5), 0x8d8a84), tint(box(1.4, 1.0, 3.4, -2.4, 0.5, -0.6), 0x777672), tint(new CylinderGeometry(0.95, 0.95, 1.9, 10).translate(-0.4, 1.7, -2.6), 0x5f5148), tint(new ConeGeometry(1.05, 0.5, 10).translate(-0.4, 2.9, -2.6), 0x4a4039),
  ...[[-0.9, -3.1], [0.1, -3.1], [-0.9, -2.1], [0.1, -2.1]].map(([x, z]) => tint(box(0.1, 0.9, 0.1, x, 0.4, z), 0x33312f)), tint(new CylinderGeometry(0.03, 0.06, 7, 4).translate(2.6, 3.5, -1.8), 0x3a3b3e), tint(box(0.04, 0.04, 1.3, 2.6, 5.4, -1.8), 0x3a3b3e), tint(box(0.04, 0.04, 0.9, 2.6, 6.1, -1.8), 0x3a3b3e),
]);

const chimney = () => merge([tint(box(0.55, 1.7, 0.8, 0, 0.85), 0xb5795a), tint(box(0.7, 0.14, 0.95, 0, 1.72), 0xd9c9b0), ...[-0.2, 0.2].map((z) => tint(new CylinderGeometry(0.11, 0.13, 0.4, 6).translate(0, 1.98, z), 0x9a4f33))]);

/** Parish church: nave, side aisles, apse, dome on a drum and a free-standing bell tower. */
function church() {
  const wall = 0xead9b8, trim = 0xf6ecd8, roof = 0xa8573a, dark = 0x1b1713, p: BufferGeometry[] = [];
  const gable = (w: number, h: number, long: number) => { const g = new CylinderGeometry(1, 1, long, 3, 1).rotateY(Math.PI / 6).rotateX(Math.PI / 2).rotateY(Math.PI / 2), q = g.getAttribute('position'); for (let i = 0; i < q.count; i++) q.setXYZ(i, q.getX(i), q.getY(i) > 0.5 ? h : 0, Math.abs(q.getZ(i)) < 0.3 ? 0 : Math.sign(q.getZ(i)) * w); g.computeVertexNormals(); return g; };
  p.push(tint(box(24, 13, 10, 0, 6.5), wall, 0.8, 1), tint(box(20, 7, 18, -1, 3.5), wall, 0.8, 1), tint(gable(5.6, 3.6, 24.8).translate(0, 13, 0), roof), tint(box(20.6, 0.5, 18.6, -1, 7.1), roof));
  // Front: tall door, rose window, pilasters and a cross.
  p.push(tint(box(0.3, 5, 2.6, 12.1, 2.5), dark), tint(new CylinderGeometry(1.3, 1.3, 0.3, 3).rotateZ(Math.PI / 2).translate(12.1, 5.2, 0), trim), tint(new CylinderGeometry(1.35, 1.35, 0.35, 16).rotateZ(Math.PI / 2).translate(12.05, 9.4, 0), trim), tint(new CylinderGeometry(1.0, 1.0, 0.45, 16).rotateZ(Math.PI / 2).translate(12.08, 9.4, 0), 0x2b3a52));
  for (const z of [-4.8, -2.4, 2.4, 4.8]) p.push(tint(box(0.5, 12.6, 0.55, 12.1, 6.3, z), trim));
  p.push(tint(box(0.6, 0.7, 11, 12, 12.9), trim), tint(box(0.15, 2.2, 0.15, 12, 17.4), 0x33302c), tint(box(0.15, 0.15, 1.1, 12, 17.8), 0x33302c));
  for (let i = -3; i <= 3; i++) for (const z of [-9.05, 9.05]) p.push(tint(box(1.1, 3, 0.12, i * 2.7 - 1, 3.8, z), dark));
  // Dome.
  p.push(tint(new CylinderGeometry(4.6, 4.6, 4, 16).translate(-6, 15.5, 0), trim, 0.85, 1), tint(lathe([[5, 17.4], [4.9, 18.6], [4.4, 20.2], [3.4, 21.7], [2, 22.8], [0.7, 23.3], [0.7, 24.8], [0.02, 26]], 16).translate(-6, 0, 0), 0x6f8a80, 0.8, 1));
  for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; p.push(tint(box(0.3, 2.2, 1.1).rotateY(-a).translate(-6 + Math.cos(a) * 4.55, 15.7, Math.sin(a) * 4.55), dark)); }
  // Bell tower.
  const [x, z] = [9, -13.5];
  p.push(tint(box(5, 27, 5, x, 13.5, z), wall, 0.75, 1), tint(box(4.4, 6, 4.4, x, 30, z), wall), tint(new ConeGeometry(3.7, 6.5, 4).rotateY(Math.PI / 4).translate(x, 36.6, z), roof));
  for (const y of [9, 18, 27.2, 33.2]) p.push(tint(box(5.6, 0.45, 5.6, x, y, z), trim));
  for (const s of [-1, 1]) p.push(tint(box(0.1, 4, 1.6, x + s * 2.2, 30.2, z), dark), tint(box(1.6, 4, 0.1, x, 30.2, z + s * 2.2), dark), tint(new CylinderGeometry(1.2, 1.2, 0.2, 18).rotateZ(Math.PI / 2).translate(x + s * 2.5, 23, z), 0xf3eee2), tint(box(0.24, 0.85, 0.1, x + s * 2.55, 23.35, z), dark), tint(box(0.24, 0.1, 0.65, x + s * 2.55, 23, z + 0.3), dark));
  return merge(p);
}

/** White tower with red bands, gallery and lantern. */
const lighthouse = () => {
  const p = [0, 1, 2, 3, 4].map((i) => tint(new CylinderGeometry(3.1 - (i + 1) * 0.3, 3.1 - i * 0.3, 4.6, 18, 1, true).translate(0, 2.3 + i * 4.6, 0), i % 2 ? 0xb8332a : 0xf4efe4));
  p.push(tint(new CylinderGeometry(2.5, 2.1, 0.5, 18).translate(0, 23.2, 0), 0xe4ddd0), tint(new CylinderGeometry(1.25, 1.25, 2.4, 10).translate(0, 24.6, 0), 0x223040), tint(lathe([[1.7, 25.8], [1.5, 26.5], [0.8, 27.2], [0.1, 27.5], [0.05, 29]], 14), 0xb8332a));
  for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283; p.push(tint(box(0.06, 1, 0.06, Math.cos(a) * 2.35, 23.9, Math.sin(a) * 2.35), 0x26282c)); }
  p.push(tint(new CylinderGeometry(2.38, 2.38, 0.07, 18, 1, true).translate(0, 24.4, 0), 0x26282c), tint(box(9, 3.6, 6, 5, 1.8), 0xf0e7d6), tint(new ConeGeometry(5.4, 2, 4).rotateY(Math.PI / 4).scale(1.2, 1, 0.85).translate(5, 4.6, 0), 0xa8573a), tint(box(0.1, 1.9, 1, 9.5, 1, 0), 0x2c4a5e));
  return merge(p);
};

// ---------------------------------------------------------------- parked cars

interface CarShape { long: number; wide: number; belt: number; roof: number; /** Where hood, windscreen, roof and rear window begin and end, as shares of the length from the back. */ line: [z: number, top: number][] }
const SHAPES: CarShape[] = [
  { long: 4.6, wide: 0.92, belt: 0.88, roof: 1.42, line: [[0, 0.5], [0.03, 0.96], [0.17, 1], [0.32, 1.9], [0.5, 2], [0.62, 1.9], [0.76, 1], [0.96, 0.78], [1, 0.42]] },
  { long: 3.9, wide: 0.87, belt: 0.9, roof: 1.5, line: [[0, 0.5], [0.02, 1], [0.1, 1.72], [0.22, 2], [0.5, 2], [0.62, 1.86], [0.78, 1], [0.96, 0.8], [1, 0.45]] },
  { long: 4.7, wide: 0.97, belt: 1.05, roof: 1.76, line: [[0, 0.5], [0.02, 1], [0.08, 1.8], [0.16, 2], [0.56, 2], [0.66, 1.88], [0.77, 1], [0.97, 0.86], [1, 0.45]] },
  { long: 4.4, wide: 0.94, belt: 0.78, roof: 1.24, line: [[0, 0.55], [0.03, 1.08], [0.14, 1.12], [0.38, 1.92], [0.46, 2], [0.55, 1.88], [0.7, 1], [0.95, 0.7], [1, 0.4]] },
];

/** Lofts a body through cross-sections along the car. `line` tops: 1 is the belt line, 2 the roof. */
function parkedCar({ long, wide, belt, roof, line }: CarShape) {
  const pos: number[] = [], col: number[] = [], index: number[] = [], parts: BufferGeometry[] = [];
  const rows = line.map(([z, top]) => {
    const y = top <= 1 ? 0.24 + (belt - 0.24) * top : belt + (roof - belt) * (top - 1), up = Math.max(top - 1, 0), end = Math.min(z, 1 - z), w = wide * (0.82 + 0.18 * Math.min(1, end * 7)), low = Math.min(y, belt);
    return { z: (z - 0.5) * long, glass: up, ring: [[w * 0.93, 0.2], [w, Math.min(0.5, low)], [w * 0.97, low], [w * (0.96 - 0.24 * up), y - 0.02 * up], [w * (0.55 - 0.1 * up), y + 0.05], [0, y + 0.07]] };
  });
  const point = (r: number, k: number, s: number) => { const [x, y] = rows[r].ring[k]; pos.push(x * s, y, rows[r].z); return pos.length / 3 - 1; };
  for (const s of [-1, 1]) for (let r = 0; r < rows.length - 1; r++) for (let k = 0; k < 5; k++) {
    const window = k === 2 && rows[r].glass + rows[r + 1].glass > 0.5, screen = k >= 3 && Math.abs(rows[r].glass - rows[r + 1].glass) > 0.6, shade = window || screen ? 0.035 : k === 0 ? 0.55 : 1;
    const [a, b, c, d] = [point(r, k, s), point(r + 1, k, s), point(r, k + 1, s), point(r + 1, k + 1, s)];
    for (let i = 0; i < 4; i++) col.push(shade, shade, shade);
    if (s > 0) index.push(a, c, b, b, c, d); else index.push(a, b, c, b, d, c);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setIndex(index);
  parts.push(toCreasedNormals(g, 0.7));
  for (const x of [-1, 1]) {
    for (const z of [-0.31, 0.31]) parts.push(tint(new CylinderGeometry(0.33, 0.33, 0.2, 12).rotateZ(Math.PI / 2).translate(x * (wide - 0.09), 0.33, z * long), 0x070708), tint(new CylinderGeometry(0.2, 0.2, 0.22, 8).rotateZ(Math.PI / 2).translate(x * (wide - 0.09), 0.33, z * long), 0x6d7075));
    parts.push(tint(box(0.34, 0.1, 0.06, x * wide * 0.6, belt * 0.78, long * 0.487), 0xffffff), tint(box(0.36, 0.1, 0.06, x * wide * 0.6, belt * 0.84, -long * 0.492), 0x7a0b08), tint(box(0.16, 0.1, 0.12, x * (wide + 0.06), belt + 0.06, long * 0.19), 0x9a9a9a));
  }
  return merge(parts);
}

// ---------------------------------------------------------------- small things

const bench = () => merge([tint(box(0.5, 0.07, 1.8, 0, 0.46), 0x8a5f3c), tint(box(0.07, 0.42, 1.8).rotateZ(0.16).translate(-0.26, 0.74, 0), 0x8a5f3c), ...[-0.7, 0.7].map((z) => tint(box(0.5, 0.46, 0.07, 0, 0.23, z), 0x222428))]);
const planter = () => merge([tint(lathe([[0.02, 0], [0.36, 0], [0.48, 0.6], [0.56, 0.62], [0.54, 0.7], [0.02, 0.62]], 12), 0xb98a68, 0.7, 1)]);
/** Round table, two chairs and a square parasol whose cloth takes the instance colour. */
const cafe = () => merge([
  tint(new CylinderGeometry(0.42, 0.42, 0.04, 10).translate(0, 0.74, 0), 0x3a3c40), tint(new CylinderGeometry(0.03, 0.03, 2.5, 5).translate(0, 1.25, 0), 0x8c8c8c), tint(new ConeGeometry(1.75, 0.55, 4, 1, true).rotateY(Math.PI / 4).translate(0, 2.55, 0), 0xffffff, 0.8, 1),
  ...[-1, 1].flatMap((s) => [tint(box(0.42, 0.05, 0.42, s * 0.85, 0.45), 0x55402c), tint(box(0.05, 0.5, 0.42, s * 1.05, 0.72), 0x55402c), tint(box(0.36, 0.43, 0.36, s * 0.85, 0.21), 0x24211e)]),
]);

const SIGNS = ['CAFFÈ LUNA', 'GELATERIA', 'HOTEL AUREA', 'LIBRERIA', 'TRATTORIA', 'FARMACIA', 'MODA & CO', 'PANETTERIA'];
function signMaterial() {
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = 512; c.height = 64 * SIGNS.length;
  SIGNS.forEach((text, i) => {
    g.fillStyle = ['#14293a', '#7d2a22', '#1d1b18', '#23402f'][i % 4]; g.fillRect(0, i * 64, 512, 64);
    g.fillStyle = '#ffe9c4'; g.font = '700 42px "Saira Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, i * 64 + 35, 470);
  });
  const map = new CanvasTexture(c);
  map.colorSpace = SRGBColorSpace; map.anisotropy = 8;
  const m = new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.5 });
  return extend(m, 'signs', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float aData;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.y = 1.0 - (aData + 1.0 - uv.y) / ${SIGNS.length}.0; vEmissiveMapUv = vMapUv;`);
  });
}

// ---------------------------------------------------------------- fountains

/** Still water whose surface is the RippleField: it moves, reflects the town and breaks up the sky. */
export function poolMaterial(ripples: Ripples, surroundings: Surroundings) {
  const m = new MeshStandardMaterial({ color: 0x0c2a2e, roughness: 0.04, metalness: 0, envMapIntensity: 1.3 });
  extend(m, 'pool', (shader) => {
    shader.uniforms.uOpen = { value: ripples.open.texture };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPool; varying vec2 vMiddle;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPool = (modelMatrix * vec4(position, 1.0)).xz; vMiddle = position.xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPool; varying vec2 vMiddle; uniform sampler2D uOpen;').replace('#include <normal_fragment_maps>', /* glsl */ `
      vec2 slope = texture2D(uOpen, vPool / 5.0).xy * 0.55 + texture2D(uOpen, vPool.yx / 2.3).yx * 0.35;
      normal = normalize(normal - (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz);`);
  });
  return surroundings.patch(m);
}

/** Jets of water: every drop follows its own throw, worked out on the graphics card. */
function jets(at: Vector3[], count: number) {
  const g = new InstancedBufferGeometry(), seeds = new Float32Array(at.length * count * 4), where = new Float32Array(at.length * count * 3), rng = createRng(4);
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  at.forEach((p, k) => { for (let i = 0; i < count; i++) { seeds.set([rng(), rng(), rng(), i % 4 ? 1 : 0], (k * count + i) * 4); p.toArray(where, (k * count + i) * 3); } });
  g.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4)); g.setAttribute('aWhere', new InstancedBufferAttribute(where, 3));
  const mesh = new Mesh(g, new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uWind: wind },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; attribute vec3 aWhere; uniform float uWind; varying vec2 vQ; varying float vA;
      void main() {
        // One tall jet in the middle, eight arches from the rim inwards.
        float up = mix(8.4, 5.2, aSeed.w), life = mix(1.72, 1.08, aSeed.w), t = fract(uWind / life + aSeed.x) * life, a = floor(aSeed.y * 8.0) * 0.7854 + (aSeed.z - 0.5) * 0.08;
        vec3 v = aSeed.w > 0.5 ? vec3(-cos(a) * 2.0, up, -sin(a) * 2.0) : vec3((aSeed.y - 0.5) * 0.9, up, (aSeed.z - 0.5) * 0.9);
        vec3 p = aWhere + (aSeed.w > 0.5 ? vec3(cos(a) * 2.75, 0.55, sin(a) * 2.75) : vec3(0.0, 1.9, 0.0)) + v * t - vec3(0.0, 4.9 * t * t, 0.0);
        vec4 m = viewMatrix * vec4(p, 1.0); vec2 along = (viewMatrix * vec4(v - vec3(0.0, 9.8 * t, 0.0), 0.0)).xy;
        vec2 d = normalize(along + 1e-4);
        float size = 0.03 + 0.045 * t;
        m.xy += d * position.y * (size + length(along) * 0.014) + vec2(d.y, -d.x) * position.x * size;
        vQ = position.xy; vA = 0.75 * smoothstep(0.0, 0.05, t); gl_Position = projectionMatrix * m;
      }`,
    fragmentShader: 'varying vec2 vQ; varying float vA; void main(){ float r = 1.0 - dot(vQ, vQ); if (r < 0.0) discard; gl_FragColor = vec4(vec3(1.0, 0.86, 0.72) * vA * r, 1.0); }',
  }));
  g.boundingSphere = new Sphere(at[0].clone(), 6);
  mesh.renderOrder = 3;
  return mesh;
}

const basin = () => merge([
  tint(lathe([[3.1, 0], [3.3, 0], [3.3, 0.5], [3.45, 0.55], [3.45, 0.68], [2.95, 0.68], [2.95, 0.1]], 28), 0xd8cbb5, 0.75, 1),
  tint(lathe([[0.02, 0.1], [0.55, 0.1], [0.35, 0.7], [0.28, 1.15], [1.15, 1.42], [1.25, 1.55], [1.1, 1.55], [0.3, 1.45], [0.16, 1.9], [0.02, 1.95]], 16), 0xd8cbb5, 0.75, 1),
]);

// ---------------------------------------------------------------- the town

export interface TownParts {
  track: Track; ground: Ground; plain: MeshStandardMaterial; leaf: MeshStandardMaterial; ripples: Ripples; surroundings: Surroundings; density: number;
  behind: (s: number, side: number, off: number) => Placement; standing: (s: number, side: number) => boolean;
}

/** Terraced houses along the seafront. Fills `walls` and `roofs`, which are drawn together with the other buildings. */
export function layTerrace({ track, behind }: TownParts, walls: Placement[], roofs: Placement[], taken: [number, number, number][]) {
  const rng = createRng(306), houses: Building[] = [], paint = colors(0xe6cfa2, 0xd9a07c, 0xe8dcc6, 0xcb8c70, 0xe0bf8c, 0xc8ccba, 0xe4d2be, 0xd6af98), clay = new Color(0xa8573a);
  const side = -1, deep = 10;
  for (let s = track.startS + 92, n = 0; s < track.controlS[4] + 60; n++) {
    const wide = 9.6 + Math.floor(rng() * 3) * 1.6, floors = 2 + Math.floor(rng() * 2.8), high = floors * 3.1 + 3.1;
    // A square opens every so often; fountain, trees and cafés go there.
    if (n % 7 === 5) { s += 26; continue; }
    const mid = s + wide / 2, q = behind(mid, side, 10.5 + deep / 2), yaw = track.headingAt(mid) + (side > 0 ? 0 : Math.PI);
    const y = Math.min(behind(s, side, 10.5).y, behind(s + wide, side, 10.5).y);
    houses.push({ x: q.x, y, z: q.z, yaw, deep, high, wide });
    walls.push({ x: q.x, y: y - FLOOR.house, z: q.z, yaw, scale: [deep, high + FLOOR.house, wide], color: paint[Math.floor(rng() * paint.length)], data: [0, rng(), 1] });
    if (rng() < 0.7) roofs.push({ x: q.x, y: y + high, z: q.z, yaw, scale: [deep + 0.9, 2.1, wide + 0.7], color: clay });
    taken.push([q.x, q.z, Math.hypot(deep, wide) / 2]);
    s += wide + (rng() < 0.2 ? 2.4 : 0.05);
  }
  return houses;
}

/** Squares left open in the terrace. */
function squares(track: Track) {
  const out: number[] = [], rng = createRng(306);
  // Repeats the sequence of layTerrace to find its gaps.
  for (let s = track.startS + 92, n = 0; s < track.controlS[4] + 60; n++) {
    const wide = 9.6 + Math.floor(rng() * 3) * 1.6; rng();
    if (n % 7 === 5) { out.push(s + 13); s += 26; continue; }
    rng(); rng(); rng();
    s += wide + (rng() < 0.2 ? 2.4 : 0.05);
  }
  return out;
}

/** Dresses the terrace and the city blocks, and fills the streets between them. */
export function createTown(parts: TownParts, terrace: Building[], blocks: Building[], towers: Building[], villas: Building[]) {
  const { track, ground, plain, leaf, ripples, surroundings, density, behind, standing } = parts;
  const group = new Group(), rng = createRng(77), pick = <T>(list: T[]) => list[Math.floor(rng() * list.length)];
  /** A spot on the front of a building: `out` from the wall, `y` above its foot, `z` along it. */
  const front = (b: Building, y: number, z: number, out = 0): Placement => {
    const x = b.deep / 2 + out, c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    return { x: b.x + x * c + z * s, y: b.y + y, z: b.z - x * s + z * c, yaw: b.yaw };
  };
  // Weak devices get fewer trees and no shadows from trimmings.
  const rich = density > 0.5;
  const balconies: Placement[] = [], awnings: Placement[] = [], signs: Placement[] = [], bands: Placement[] = [], chimneys: Placement[] = [], kits: Placement[] = [];
  const canvas = colors(0x9c3b2c, 0x3a5f70, 0x3f5e46, 0xb98a48, 0x6e3142), cream = colors(0xf4ead6, 0xe9dcc3);

  for (const b of terrace) {
    // The same even spread of windows as in the facade shader.
    const columns = Math.max(1, Math.round(b.wide / HOUSE_BAY)), floors = Math.round(b.high / FLOOR.house), column = (k: number) => ((k + 0.5) / columns - 0.5) * b.wide;
    for (let f = 1; f < floors; f++) for (let k = 0; k < columns; k++) { const z = column(k); if (Math.abs(z) < b.wide / 2 - 1.4 && rng() < 0.22 + 0.3 * density) balconies.push(front(b, f * 3.1 + 0.52, z)); }
    for (let k = 0; k < columns; k++) { const z = column(k); if (Math.abs(z) < b.wide / 2 - 1.3 && rng() < 0.8) awnings.push({ ...front(b, 2.7, z, 0.02), color: pick(canvas) }); }
    signs.push({ ...front(b, 3.4, 0, 0.09), scale: [1, 1, Math.min(b.wide * 0.55, 6)], data: [Math.floor(rng() * SIGNS.length)] });
    bands.push({ x: b.x, y: b.y + b.high - 0.35, z: b.z, yaw: b.yaw, scale: [b.deep + 0.55, 0.38, b.wide + 0.3], color: cream[0] }, { x: b.x, y: b.y + 3.66, z: b.z, yaw: b.yaw, scale: [b.deep + 0.22, 0.16, b.wide + 0.1], color: cream[1] });
    chimneys.push({ ...front(b, b.high + 0.6, (rng() - 0.5) * b.wide * 0.6, -b.deep * (0.3 + rng() * 0.4)), scale: 0.9 + rng() * 0.3 });
  }
  for (const b of blocks) {
    // City blocks stand on glazed plinths: shops with awnings and signs face the track.
    for (let z = -b.wide / 2 + 3; z < b.wide / 2 - 2; z += 4.8) if (rng() < 0.75) { awnings.push({ ...front(b, 3.3, z, 0.02), scale: 1.35, color: pick(canvas) }); if (rng() < 0.6) signs.push({ ...front(b, 4.35, z, 0.1), scale: [1, 1.25, 4.2], data: [Math.floor(rng() * SIGNS.length)] }); }
    bands.push({ x: b.x, y: b.y + b.high - 0.1, z: b.z, yaw: b.yaw, scale: [b.deep + 0.8, 0.5, b.wide + 0.8], color: cream[1] });
  }
  for (const b of towers) {
    kits.push({ x: b.x, y: b.y + b.high, z: b.z, yaw: b.yaw + Math.floor(rng() * 4) * 1.5708, scale: 0.8 + Math.min(b.wide, b.deep) / 34 });
    bands.push({ x: b.x, y: b.y + b.high - 0.7, z: b.z, yaw: b.yaw, scale: [b.deep + 0.7, 0.9, b.wide + 0.7], color: pick(cream) });
  }
  for (const b of villas) {
    if (rng() < 0.8) chimneys.push({ ...front(b, b.high + 0.4, (rng() - 0.5) * b.wide * 0.5, -b.deep * (0.3 + rng() * 0.4)) });
    bands.push({ x: b.x, y: b.y + b.high - 0.3, z: b.z, yaw: b.yaw, scale: [b.deep + 0.6, 0.34, b.wide + 0.6], color: cream[0] });
    if (rng() < 0.7) balconies.push({ ...front(b, 3.4, 0), scale: [1.2, 1, 1.4] });
  }
  const far = { cell: 400 }, light = { cast: false, cell: 400 };
  const trim = { ...light, small: true };
  group.add(scatter(balcony(), plain, balconies, { cell: 130, reach: 240, small: true, cast: rich }), scatter(geraniums(), plain, balconies.filter((_, i) => (i * 7) % 5 < 2), { cell: 130, reach: 90, small: true, cast: false }), scatter(awning(), plain, awnings, { cell: 200, reach: 280, small: true, cast: rich }), scatter(box(1, 1, 1, 0, 0.5).toNonIndexed(), new MeshStandardMaterial({ roughness: 0.85 }), bands, trim));
  group.add(scatter(new PlaneGeometry(1, 0.5).rotateY(Math.PI / 2), signMaterial(), signs, { ...trim, dataSize: 1 }), scatter(chimney(), plain, chimneys, trim), scatter(roofKit(), plain, kits, trim));

  // ---------------------------------------------------------------- landmarks
  const landmark = (g: BufferGeometry, q: Placement, yaw: number) => { const m = new Mesh(g, plain); m.position.set(q.x, q.y - 0.6, q.z); m.rotation.y = yaw; m.castShadow = m.receiveShadow = true; group.add(m); };
  const gaps = squares(track), chapel = gaps[Math.min(1, gaps.length - 1)] ?? track.startS + 300;
  landmark(church(), behind(chapel, -1, 48), track.headingAt(chapel) + Math.PI);
  let cape = track.controlS[8];
  for (let off = 60; off > 14; off -= 4) { const q = behind(cape, 1, off); ground.height(q.x, q.z); if (ground.inland > 14) { landmark(lighthouse(), q, track.headingAt(cape)); break; } }

  // ---------------------------------------------------------------- squares: fountain, cafés, benches, trees
  const cafes: Placement[] = [], benches: Placement[] = [], pots: Placement[] = [], trees: Placement[] = [], jacarandas: Placement[] = [], water: Vector3[] = [], pools: Placement[] = [];
  const city = [track.controlS[25] + 30, track.controlS[28]];
  const plaza = (s: number, side: number, off: number) => {
    const q = behind(s, side, off), yaw = track.headingAt(s) + (side > 0 ? 0 : Math.PI);
    pools.push(q); water.push(new Vector3(q.x, q.y, q.z));
    for (const d of [-9, -6.5, 6.5, 9]) cafes.push({ ...behind(s + d, side, off + (Math.abs(d) > 8 ? 1.5 : -1)), yaw: rng() * 6.28, color: pick(canvas) });
    for (const d of [-4.6, 4.6]) benches.push({ ...behind(s + d, side, off + 3), yaw: yaw + (d > 0 ? 0.6 : -0.6) });
    for (const d of [-11, 11]) trees.push({ ...behind(s + d, side, off + 4), yaw: rng() * 6.28, scale: 0.95 + rng() * 0.2 });
  };
  for (const s of gaps) plaza(s, -1, 10);
  for (const s of city) plaza(s, 1, 9);
  const violet = colors(0x9a78d8, 0xa884e0, 0x8a68c8);
  const cars: Placement[][] = SHAPES.map(() => []), coat = colors(0xd9d6cf, 0x1c1f24, 0x7f8790, 0x7d1c1a, 0x21425e, 0xe8dcc0, 0x3f5a48, 0xb8a98c, 0x3a3d42, 0xc9762f);
  for (let s = 0; s < track.length; s += 6.4) for (const side of [-1, 1]) {
    const prom = track.inZone('promenade', s, 40) && side < 0, town = track.inZone('city', s, -20);
    if (!(prom || town) || standing(s, side) || track.inZone('tunnel', s, 25)) continue;
    const slot = Math.round(s / 6.4), square = (side < 0 ? gaps : city).some((g) => Math.abs(g - s) < 13), yaw = track.headingAt(s);
    // Cars at the kerb, now and then a street tree, a bench or flower pots between them.
    if (square) continue;
    if (slot % 6 === 0) {
      const tree = { ...behind(s, side, 5.2), yaw: rng() * 6.28, scale: 0.8 + rng() * 0.3 };
      if (Math.floor(slot / 24) % 2) jacarandas.push({ ...tree, color: pick(violet) }); else trees.push(tree);
    }
    else if (rng() < 0.62 * (0.5 + density / 2)) pick(cars).push({ ...behind(s, side, 5.3), yaw: yaw + (rng() < 0.85 ? 0 : Math.PI) + (rng() - 0.5) * 0.05, color: pick(coat) });
    if (slot % 6 === 3) benches.push({ ...behind(s, side, 7.7), yaw: yaw + (side > 0 ? 0 : Math.PI) });
    if (slot % 3 === 1) pots.push({ ...behind(s + 2, side, 8.4), yaw: 0 });
    if (prom && slot % 9 === 4) cafes.push({ ...behind(s, side, 8.6), yaw: rng() * 6.28, color: pick(canvas) });
  }
  const lacquer = surroundings.patch(new MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.3, envMapIntensity: 0.9 }));
  SHAPES.forEach((shape, i) => group.add(scatter(parkedCar(shape), lacquer, cars[i], { cell: 200, reach: 300 })));
  group.add(scatter(streetTree('leaf'), leaf, trees, far), scatter(streetTree('flower'), leaf, jacarandas, far));
  group.add(scatter(cafe(), plain, cafes, { cell: 200, reach: 180, small: true, cast: rich }), scatter(bench(), plain, benches, { cast: false, cell: 200, reach: 100, small: true }), scatter(planter(), plain, pots, { cast: false, cell: 200, reach: 100, small: true }));
  group.add(scatter(basin(), plain, pools, far), scatter(new CircleGeometry(2.96, 28).rotateX(-Math.PI / 2).translate(0, 0.56, 0), poolMaterial(ripples, surroundings), pools, light));
  for (const w of water) group.add(jets([w], Math.round(320 * density)));
  return { group, pots };
}
