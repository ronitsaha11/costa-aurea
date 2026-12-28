import { BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry, MeshStandardMaterial, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import { createRng, noise2 } from '../core/math';
import { extend } from '../fx/shaders';
import { merge, tint } from './scatter';

/** Seconds, shared by everything that moves in the wind. */
export const wind = { value: 0 };

/** Atlas: broad leaves, needles, grass and blossom in four columns. The bottom row of each is solid, for the dense heart of a crown. */
const TILES = { leaf: 0, needle: 1, grass: 2, flower: 3 } as const;
type Tile = keyof typeof TILES;

function leafTexture() {
  const S = 256, c = document.createElement('canvas'), rng = createRng(77);
  c.width = S * 4; c.height = S;
  const g = c.getContext('2d')!;
  // Transparent pixels keep a leafy colour, or edges would darken in the distance.
  g.fillStyle = 'rgba(150,150,130,0.004)'; g.fillRect(0, 0, c.width, S);
  const shade = (base: number) => { const v = Math.round(base * (0.62 + rng() * 0.6)); return `rgb(${v},${v},${Math.round(v * 0.86)})`; };
  const inTile = (tile: Tile, draw: () => void) => { g.save(); g.beginPath(); g.rect(TILES[tile] * S, 0, S, S); g.clip(); g.translate(TILES[tile] * S, 0); draw(); g.restore(); };
  const spot = (reach: number) => { const a = rng() * 6.283, r = Math.sqrt(rng()) * reach; return [S / 2 + Math.cos(a) * r, S / 2 - 8 + Math.sin(a) * r * 0.92, a] as const; };
  const leaves = (n: number, long: number, wide: number, reach: number, base: number) => {
    for (let i = 0; i < n; i++) {
      const [x, y, a] = spot(reach);
      g.fillStyle = shade(base);
      g.beginPath(); g.ellipse(x, y, long * (0.7 + rng() * 0.6), wide, a + (rng() - 0.5) * 1.4, 0, 6.283); g.fill();
    }
  };
  inTile('leaf', () => leaves(190, 13, 6, S * 0.4, 205));
  inTile('needle', () => {
    g.lineCap = 'round';
    for (let i = 0; i < 90; i++) {
      const [x, y] = spot(S * 0.36);
      for (let k = 0; k < 9; k++) { const a = rng() * 6.283, l = 13 + rng() * 13; g.strokeStyle = shade(200); g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l * 0.8); g.stroke(); }
    }
  });
  inTile('grass', () => {
    g.lineCap = 'round';
    for (let i = 0; i < 74; i++) {
      const x = S * (0.12 + 0.76 * rng()), h = S * (0.4 + 0.55 * rng()), lean = (rng() - 0.5) * 90;
      g.strokeStyle = shade(205); g.lineWidth = 3 + rng() * 2.4;
      g.beginPath(); g.moveTo(x, S); g.quadraticCurveTo(x + lean * 0.2, S - h * 0.6, x + lean, S - h); g.stroke();
    }
  });
  inTile('flower', () => { leaves(120, 12, 6, S * 0.4, 120); leaves(130, 8, 7, S * 0.4, 250); });
  for (const tile of Object.keys(TILES) as Tile[]) { g.fillStyle = 'rgb(118,118,102)'; g.fillRect(TILES[tile] * S, S - 10, S, tile === 'grass' ? 0 : 10); }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Points a solid shape at the opaque strip of the atlas, so that crown and leaves share one draw call. */
function solid(g: BufferGeometry, tile: Tile = 'leaf') {
  const uv = new Float32Array(g.getAttribute('position').count * 2);
  for (let i = 0; i < uv.length; i += 2) { uv[i] = (TILES[tile] + 0.5) / 4; uv[i + 1] = 0.018; }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  return g;
}

/** Clusters of leaves scattered over an ellipsoid, facing outwards and lit as one soft volume. */
function leafShell(centre: [number, number, number], radius: [number, number, number], count: number, size: number, tile: Tile, color: number, seed: number, lowest = -0.75) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], rng = createRng(seed), base = new Color(color);
  const out = new Vector3(), side = new Vector3(), up = new Vector3(), p = new Vector3(), n = new Vector3(), u0 = TILES[tile] / 4 + 0.002, u1 = (TILES[tile] + 1) / 4 - 0.002;
  for (let i = 0; i < count; i++) {
    const y = lowest + ((i + 0.5) / count) * (1 - lowest), a = i * 2.39996 + rng() * 0.6, r = Math.sqrt(Math.max(1 - y * y, 0));
    out.set(Math.cos(a) * r, y, Math.sin(a) * r);
    side.set(-Math.sin(a), (rng() - 0.5) * 0.9, Math.cos(a)).normalize();
    up.crossVectors(side, out).applyAxisAngle(side, (rng() - 0.5) * 1.3).normalize();
    const s = size * (0.75 + rng() * 0.55), k = 0.80 + rng() * 0.32, light = (0.62 + 0.42 * (y * 0.5 + 0.5)) * (0.82 + rng() * 0.36);
    const corner = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (const [cx, cy] of corner) {
      p.set(centre[0] + out.x * radius[0] * k, centre[1] + out.y * radius[1] * k, centre[2] + out.z * radius[2] * k).addScaledVector(side, cx * s * 0.5).addScaledVector(up, cy * s * 0.5);
      n.set(out.x + side.x * cx * 0.35, out.y + 0.35, out.z + side.z * cx * 0.35).normalize();
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(base.r * light, base.g * light, base.b * light);
      uv.push(cx < 0 ? u0 : u1, cy < 0 ? 0.045 : 0.998);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)); g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  return g;
}

/** Uneven dark mass behind the leaves. */
function heart(radius: [number, number, number], seed: number, color: number, tile: Tile, detail: number) {
  const g = new IcosahedronGeometry(1, detail), p = g.getAttribute('position'), n = g.getAttribute('normal'), v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 0.60 + 0.3 * noise2(v.x * 1.7 + seed * 7 + v.y * 0.9, v.z * 1.7 + v.y * 1.3);
    p.setXYZ(i, v.x * k * radius[0], v.y * k * radius[1], v.z * k * radius[2]);
    v.y += 0.3; v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return solid(tint(g, color, 0.20, 0.50), tile);
}
const crown = (x: number, y: number, z: number, r: [number, number, number], count: number, size: number, tile: Tile, color: number, seed: number, lowest?: number, detail = 0) => [
  heart(r, seed, color, tile, detail).translate(x, y, z), leafShell([x, y, z], r, count, size, tile, color, seed, lowest),
];

/** Plants that stand far from the road are drawn with a third of the sprays, each one larger. */
const thin = (count: number, far: boolean) => Math.ceil(far ? count * 0.3 : count), broad = (size: number, far: boolean) => far ? size * 1.6 : size;

export const cypress = (far = false) => {
  const parts: BufferGeometry[] = [solid(tint(new CylinderGeometry(0.14, 0.18, 1.2, 5).translate(0, 0.5, 0), 0x5b4636))];
  const width = (t: number) => Math.sin(Math.min(t * 3.4, 1.57)) * (1 - t * 0.6) + 0.06, core = new ConeGeometry(1, 9, 7, 5).translate(0, 5, 0), p = core.getAttribute('position');
  for (let i = 0; i < p.count; i++) { const t = (p.getY(i) - 0.5) / 9, k = (width(t) / Math.max(1 - t, 0.02)) * (t > 0.97 ? 0.1 : 0.8); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
  core.computeVertexNormals();
  parts.push(solid(tint(core, 0x7d9148, 0.6, 1), 'needle'));
  // One long spiral of sprays, so no rings show.
  for (let i = 0; i < 15; i++) { const t = (i + 0.3) / 15, w = width(t); parts.push(leafShell([0, 0.7 + t * 9, 0], [w * 0.92, 0.95, w * 0.92], thin(8, far), broad(1.3 - t * 0.5, far), 'needle', 0x4d5f2c, 30 + i, -0.8).rotateY(i * 1.9)); }
  return merge(parts);
};
/** Umbrella pine: a flat, broad crown on a bare trunk that forks near the top. */
export const pine = (far = false) => {
  const limb = (x: number, z: number, lean: number, turn: number) => solid(tint(new CylinderGeometry(0.07, 0.14, 2.6, 5).translate(0, 1.3, 0).rotateZ(lean).rotateY(turn).translate(x, 4.9, z), 0x6b4e3a, 0.8, 1));
  return merge([
    solid(tint(new CylinderGeometry(0.15, 0.3, 5.6, 7).translate(0, 2.8, 0), 0x7a573f, 0.65, 1)), limb(0, 0, -0.62, 0.5), limb(0, 0, 0.6, -0.4), limb(0, 0, 0.5, 2.1),
    ...crown(0.2, 7.5, 0, [3.0, 1.05, 3.0], thin(66, far), broad(1.35, far), 'needle', 0x64752f, 1, -0.45, far ? 0 : 1),
    ...crown(1.9, 6.9, 1.2, [2.0, 0.8, 2.0], thin(36, far), broad(1.2, far), 'needle', 0x6b7c34, 2, -0.45),
    ...crown(-1.8, 6.8, -1.0, [1.9, 0.8, 1.9], thin(36, far), broad(1.2, far), 'needle', 0x5e6f2e, 3, -0.45),
  ]);
};
/** Olive or oak: a round, loose crown. */
export const olive = (far = false) => merge([
  solid(tint(new CylinderGeometry(0.16, 0.3, 2.4, 6).translate(0, 1.1, 0), 0x75675a, 0.7, 1)),
  ...crown(0, 3.5, 0, [1.8, 1.5, 1.8], thin(54, far), broad(1.05, far), 'leaf', 0x78835a, 11, -0.75, far ? 0 : 1), ...crown(1.1, 3.0, 0.7, [1.2, 1.0, 1.2], thin(24, far), broad(0.95, far), 'leaf', 0x828d62, 12),
]);
export const bush = (far = false) => merge([...crown(0, 0.45, 0, [1.0, 0.8, 1.0], thin(28, far), broad(0.72, far), 'leaf', 0x66723a, 4, -0.25), ...crown(0.85, 0.3, 0.35, [0.65, 0.55, 0.65], thin(15, far), broad(0.6, far), 'leaf', 0x727d44, 5, -0.25)]);
/**
 * A street tree grown branch by branch: every limb splits into two or three thinner ones that lean outwards
 * and reach for the light, and the last ones carry the leaves, or in the case of a jacaranda its blossom,
 * which takes the instance colour.
 */
export const streetTree = (tile: 'leaf' | 'flower') => {
  const parts: BufferGeometry[] = [], rng = createRng(23), up = new Vector3(0, 1, 0), tip = new Vector3(), turn = new Quaternion();
  const grow = (from: Vector3, dir: Vector3, long: number, thick: number, depth: number) => {
    tip.copy(from).addScaledVector(dir, long);
    parts.push(solid(tint(new CylinderGeometry(thick * 0.66, thick, long, depth > 1 ? 6 : 4, 1, true).translate(0, long / 2, 0).applyQuaternion(turn.setFromUnitVectors(up, dir)).translate(from.x, from.y, from.z), 0x6f5b49, 0.8, 1), tile));
    const end = tip.clone();
    if (!depth) { parts.push(leafShell([end.x, end.y + 0.1, end.z], [1.2, 0.95, 1.2], 13, 1.3, tile, tile === 'leaf' ? 0x7a8f45 : 0xffffff, 40 + parts.length, -0.8)); return; }
    const forks = depth === 3 ? 3 : 2, first = rng() * 6.28;
    for (let i = 0; i < forks; i++) {
      const a = first + (i / forks) * 6.28 + (rng() - 0.5) * 0.7, lean = 0.42 + rng() * 0.3;
      grow(end, new Vector3(dir.x + Math.cos(a) * lean, dir.y * 0.9 + 0.12, dir.z + Math.sin(a) * lean).normalize(), long * (0.62 + rng() * 0.16), thick * 0.62, depth - 1);
    }
  };
  grow(new Vector3(0, -0.3, 0), up.clone(), 2.7, 0.2, 3);
  return merge(parts);
};
/** Bougainvillea and oleander along the promenade. Only the blossom takes the colour of each plant. */
export const flowers = () => merge([...crown(0, 0.6, 0, [1.1, 0.8, 1.0], 24, 0.85, 'flower', 0xffffff, 6, -0.3)]);

/** A patch of dry grass, a few metres across. */
export const grass = () => {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], rng = createRng(15), light = new Color();
  for (let i = 0; i < 9; i++) {
    const a = rng() * 6.283, r = Math.sqrt(rng()) * 1.25, x = Math.cos(a) * r, z = Math.sin(a) * r, turn = rng() * 3.14, w = 0.55 + rng() * 0.35, h = 0.55 + rng() * 0.5, dx = Math.cos(turn) * w, dz = Math.sin(turn) * w;
    light.setHSL(0.125 + rng() * 0.06, 0.34, 0.20 + rng() * 0.10);
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
      pos.push(x + dx * s, t * h - 0.08, z + dz * s); nor.push(0, 1, 0);
      uv.push((TILES.grass + (s < 0 ? 0.01 : 0.99)) / 4, t);
      const k = 0.55 + 0.45 * t; col.push(light.r * k, light.g * k, light.b * k);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)); g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  return g;
};

/** Makes the top of a plant move with the wind. `full` is the height, in metres, at which it moves the most. */
export function sway(m: MeshStandardMaterial, amount: number, full: number) {
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (shader, gl) => {
    before.call(m, shader, gl);
    shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 plant = instanceMatrix[3].xz;
      float gust = sin(uWind * 0.7 + plant.x * 0.021 + plant.y * 0.013) * 0.5 + 0.7;
      float bend = clamp(position.y / ${full.toFixed(2)}, 0.0, 1.0); bend *= bend;
      transformed.x += bend * gust * ${amount.toFixed(3)} * (sin(uWind * 1.9 + plant.x * 0.3) + 0.45 * sin(uWind * 5.3 + position.z * 2.1 + plant.y));
      transformed.z += bend * gust * ${amount.toFixed(3)} * 0.7 * sin(uWind * 1.6 + plant.y * 0.3 + position.x * 1.3);`);
  };
  m.customProgramCacheKey = () => `sway${amount}/${full}/${m.name}`;
  return m;
}

/**
 * Sunlight through leaves. A leaf seen from its shaded side glows with the light that entered on the other,
 * warmer and greener than what it reflects, and most of all when it hangs right between the eye and the sun.
 * `thin` is GLSL for how much light a spot lets through. The cascades are asked at a point `lead` metres
 * towards the sun, so a crown does not put itself in the dark but a building still does.
 */
export function translucent(m: MeshStandardMaterial, thin: string, lead: number) {
  return extend(m, `leaf${lead}${thin}`, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `#if NUM_DIR_LIGHTS > 0
      {
        vec3 sunward = directionalLights[0].direction, eyeward = normalize(vViewPosition);
        // The blade itself, turned towards the eye; the shading normal belongs to the whole crown.
        vec3 blade = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        blade *= sign(dot(blade, eyeward));
        float behind = clamp(0.25 - dot(blade, sunward), 0.0, 1.0);
        float lobe = pow(clamp(dot(-eyeward, normalize(sunward + blade * 0.3)), 0.0, 1.0), 6.0);
        // Leaves deep in the crown, away from the sun, get light that has already passed through others.
        float depth = exp(-1.5 * clamp(0.35 - dot(normalize(vNormal), sunward), 0.0, 1.4));
        float open = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
          open = sunShadowAt(vCascadeWorld + inverseTransformDirection(sunward, viewMatrix) * ${lead.toFixed(1)}, vec3(0.0));
        #endif
        vec3 sap = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(0.85, 0.72, 1.15)) * vec3(1.25, 1.2, 0.55);
        outgoingLight += sap * directionalLights[0].color * RECIPROCAL_PI * (${thin}) * open * depth * (behind * 0.9 + lobe * 2.6);
      }
      #endif
      #include <opaque_fragment>`);
  });
}

export function leafMaterials() {
  const map = leafTexture();
  const make = (name: string, amount: number, full: number) => {
    const m = new MeshStandardMaterial({ name, map, vertexColors: true, roughness: 0.82, envMapIntensity: 0.55, side: DoubleSide, alphaTest: 0.42, alphaToCoverage: true });
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        // Averaging thins leaves out in the distance; widen them again by the same amount.
        .replace('#include <alphatest_fragment>', 'float away = max(0.0, log2(max(length(dFdx(vMapUv * vec2(1024.0, 256.0))), length(dFdy(vMapUv * vec2(1024.0, 256.0))))));\ndiffuseColor.a = min(1.0, diffuseColor.a * (1.0 + away * 0.32));\n#include <alphatest_fragment>')
        // The darker parts of the flower tile are leaves, whatever the colour of the blossom.
        .replace('#include <color_fragment>', 'float petal = vMapUv.x > 0.75 ? smoothstep(0.26, 0.4, diffuseColor.r) : 1.0;\nfloat tone = diffuseColor.r;\nfloat petalGlow = mix(1.0, 0.7, step(0.75, vMapUv.x) * petal);\n#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(0.42, 0.55, 0.17) * tone, diffuseColor.rgb, petal);')
        // Both sides of a leaf are lit like the crown it belongs to, and glow a little against the sun.
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };
    // The bottom strip of the atlas is wood and the dense heart of the crown; no light gets through there.
    return translucent(sway(m, amount, full), 'step(0.04, vMapUv.y) * (0.45 + 0.75 * tone) * petalGlow', 2.4);
  };
  return { tree: make('tree', 0.09, 8), low: make('low', 0.07, 1.2) };
}
