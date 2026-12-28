import { BoxGeometry, type BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, LatheGeometry, MeshStandardMaterial, PlaneGeometry, Vector2 } from 'three';
import { createRng, smoothstep } from '../core/math';
import type { Track } from '../track/Track';
import { wind } from './foliage';
import type { Ground } from './Ground';
import { merge, type Placement, scatter, tint } from './scatter';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new BoxGeometry(w, h, d).translate(x, y, z);
const SHIRTS = [0xb9b2a4, 0x7d382d, 0x34495f, 0x927448, 0x2f3238, 0x6d7f8a, 0xa39c8f, 0x9a5a3c, 0x55695a, 0x68475a, 0xc9c3b6, 0x454b55].map((c) => new Color(c));
const SKINS = [0xb98a66, 0x7a543c, 0x4f382a, 0xcf9f78].map((c) => new Color(c));

/** A material whose instances are moved by `glsl`, which may use `uWind` (seconds) and `phase` (0..1, different for each). */
function moving(name: string, glsl: string, options: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, ...options });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', `#include <begin_vertex>
      float phase = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
      ${glsl}`);
  };
  m.customProgramCacheKey = () => name;
  return m;
}

/** People. Give them places to stand; about half of them cannot keep still. */
export function createPeople(places: Placement[], cell: number) {
  const group = new Group(), rng = createRng(31);
  const material = moving('people', 'transformed.y += step(0.5, phase) * 0.17 * max(0.0, sin(uWind * (5.0 + 4.0 * phase) + phase * 60.0)); transformed.x += 0.03 * sin(uWind * 1.7 + phase * 50.0) * position.y;');
  const torso = new CylinderGeometry(0.17, 0.2, 0.62, 6, 1).scale(1.15, 1, 0.72).translate(0, 1.08, 0);
  // The clothes carry the colour of each person; legs are the same colour, much darker.
  const body = merge([tint(torso, 0xffffff, 0.75, 1), tint(box(0.27, 0.8, 0.18, 0, 0.4), 0x3a3c44)]);
  const head = tint(new IcosahedronGeometry(0.135, 0).scale(0.9, 1.15, 1).translate(0, 1.56, 0), 0xffffff, 0.8, 1);
  const sized = places.map((q) => ({ ...q, scale: 0.92 + rng() * 0.16 }));
  group.add(scatter(body, material, sized.map((q) => ({ ...q, color: SHIRTS[Math.floor(rng() * SHIRTS.length)] })), { cast: false, cell, small: true }));
  group.add(scatter(head, material, sized.map((q) => ({ ...q, color: SKINS[Math.floor(rng() * SKINS.length)] })), { cast: false, cell, small: true }));
  return group;
}

function createFlags(poles: Placement[], plain: MeshStandardMaterial) {
  const group = new Group(), colors = [0xff5b2e, 0xf4ead6, 0x1d5f8a, 0xe9b44c].map((c) => new Color(c));
  const cloth = tint(new PlaneGeometry(2.3, 1.25, 12, 2).translate(1.2, 6.5, 0), 0xffffff);
  const material = moving('flags', `
    float along = position.x / 2.35, wave = uWind * (5.5 + phase) + phase * 30.0 - along * 7.0;
    transformed.z += sin(wave) * 0.2 * along; transformed.y += (sin(wave * 0.7) * 0.06 - 0.16 * along) * along; transformed.x -= 0.12 * along * along;
    vColor.rgb *= 0.86 + 0.2 * cos(wave);`, { side: DoubleSide, roughness: 0.7 });
  group.add(scatter(merge([tint(new CylinderGeometry(0.035, 0.055, 7.2, 6).translate(0, 3.6, 0), 0xd8d4cb), tint(new IcosahedronGeometry(0.08, 1).translate(0, 7.24, 0), 0xc9a04a)]), plain, poles, { cell: 400 }));
  group.add(scatter(cloth, material, poles.map((q, i) => ({ ...q, yaw: 0.5, color: colors[i % colors.length] })), { cast: false, cell: 400 }));
  return group;
}

function createGulls(items: Placement[]) {
  const wing = (s: number) => {
    const g = new PlaneGeometry(0.62, 0.3, 2, 1).rotateX(-Math.PI / 2).translate(s * 0.36, 0, 0), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1.1 - Math.abs(p.getX(i)) * 0.9) - Math.abs(p.getX(i)) * 0.22);
    return tint(g, 0xf3efe6);
  };
  const bird = merge([wing(-1), wing(1), tint(new ConeGeometry(0.075, 0.62, 5).rotateX(Math.PI / 2).translate(0, -0.02, 0.05), 0xe9e4da)]);
  const group = scatter(bird, moving('gulls', `
    float turn = uWind * (0.32 + 0.2 * phase) + phase * 40.0, radius = 12.0 + phase * 24.0;
    float beat = sin(uWind * (6.5 + 3.0 * phase) + phase * 20.0) * smoothstep(-0.35, 0.5, sin(uWind * 0.55 + phase * 30.0));
    transformed.y += abs(position.x) * (0.18 + 0.75 * beat);
    float c = cos(turn), s = sin(turn);
    transformed.xy = mat2(0.94, 0.34, -0.34, 0.94) * transformed.xy;
    transformed.xz = mat2(-s, c, -c, -s) * vec2(transformed.z, -transformed.x);
    transformed += vec3(c * radius, 2.0 * sin(uWind * 0.4 + phase * 9.0), s * radius);`, { side: DoubleSide, roughness: 1 }), items, { cast: false, cell: 1e5, small: true });
  // They circle far outside the bounds of the resting bird.
  for (const m of group.children) m.frustumCulled = false;
  return group;
}

function createBalloons(ground: Ground) {
  const group = new Group(), rng = createRng(63);
  const outline = [[0.02, -9.6], [1.5, -9.2], [3.4, -7.0], [6.2, -3.4], [8.0, 0.4], [8.5, 3.2], [7.8, 6.0], [5.6, 8.4], [2.6, 9.8], [0.02, 10.2]].map(([x, y]) => new Vector2(x, y));
  const palettes = [[0xff5b2e, 0xf6ead2], [0x1c4f78, 0xe9b44c], [0xf6ead2, 0xa5283a]];
  const material = moving('balloons', 'transformed.y += 2.5 * sin(uWind * 0.13 + phase * 20.0); transformed.x += 5.0 * sin(uWind * 0.045 + phase * 9.0);', { roughness: 0.75, emissive: 0x000000 });
  palettes.forEach((pair, k) => {
    const colors = pair.map((c) => new Color(c)), envelope = new LatheGeometry(outline, 24).toNonIndexed(), n = envelope.getAttribute('position').count;
    tint(envelope, 0xffffff, 0.8, 1);
    const paint = envelope.getAttribute('color'), uv = envelope.getAttribute('uv');
    for (let i = 0; i < n; i += 3) {
      const gore = Math.floor(((uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3) * 12), c = colors[gore % 2];
      for (let j = i; j < i + 3; j++) paint.setXYZ(j, c.r * paint.getX(j), c.g * paint.getY(j), c.b * paint.getZ(j));
    }
    const ropes: BufferGeometry[] = [-1, 1].flatMap((x) => [-1, 1].map((z) => tint(box(0.06, 3, 0.06, x * 0.75, -10.8, z * 0.75), 0x3a3029)));
    const balloon = merge([envelope, ...ropes, tint(box(1.8, 1.3, 1.8, 0, -12.6), 0x7a5232, 0.6, 1)]);
    // Over the headland, over the hills behind town, and out to sea ahead of the start line.
    const at = [[[430, -150], [980, 210]], [[160, -240], [-330, -700]], [[-240, -170], [520, 300]]][k];
    group.add(scatter(balloon, material, at.map(([x, z]) => ({ x, z, y: Math.max(ground.height(x, z), 0) + 62 + rng() * 48, yaw: rng() * 6, scale: 0.9 + rng() * 0.35 })), { cast: false, cell: 4000 }));
  });
  return group;
}

/** Everything around the track that is alive or moves. */
export function createLife(track: Track, ground: Ground, plain: MeshStandardMaterial, density: number, at: (s: number, side: number, off: number) => Placement, standing: (s: number, side: number) => boolean) {
  const group = new Group(), rng = createRng(52), people: Placement[] = [];
  // Spectators gather in knots, mostly on the outside of bends and along the seafront.
  for (let n = 0; n < 190; n++) {
    const s = rng() * track.length, bend = track.valueAt(track.curvature, s), side = Math.abs(bend) > 0.002 ? -Math.sign(bend) : rng() < 0.75 ? -1 : 1;
    if (track.inZone('tunnel', s, 30) || standing(s, side)) continue;
    const popular = Math.max(smoothstep(0.003, 0.012, Math.abs(bend)), track.inZone('promenade', s) ? 0.7 : track.inZone('city', s) ? 0.5 : 0.15);
    if (rng() > popular) continue;
    for (let i = 0, crowd = (3 + rng() * 16) * Math.sqrt(density); i < crowd; i++) {
      const where = s + (rng() - 0.5) * 16, q = at(where, side, 0.9 + rng() ** 2 * 3.2);
      people.push({ ...q, yaw: track.headingAt(where) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) + (rng() - 0.5) * 0.9 });
    }
  }
  group.add(createPeople(people, 260));

  const flags: Placement[] = [];
  for (let s = track.startS - 130; s < track.startS + 330; s += 23) flags.push(at(s, 1, 2.2));
  for (let s = track.startS + 100; s < track.startS + 330; s += 23) flags.push(at(s, -1, 2.2));
  const bend = track.controlS[18];
  for (let s = bend - 60; s < bend + 130; s += 19) flags.push(at(s, -Math.sign(track.valueAt(track.curvature, track.controlS[19])), 2.4));
  group.add(createFlags(flags, plain));

  // Parasols and loungers on the beach below the promenade.
  const parasols: Placement[] = [], loungers: Placement[] = [], stripes = [0xff5b2e, 0xf6ead2, 0x2b7fa8, 0xe9b44c].map((c) => new Color(c));
  for (let s = track.controlS[0] - 100, i = 0; s < track.controlS[5]; s += 7 + rng() * 6, i++) {
    const off = 6.5 + rng() * 9, q = at(s, 1, off);
    ground.height(q.x, q.z);
    if (ground.inland < 5 || ground.distance < 17) continue;
    parasols.push({ ...q, yaw: rng() * 6, scale: 0.95 + rng() * 0.2, color: stripes[i % stripes.length] });
    for (const d of [-1, 1]) loungers.push({ ...at(s + d * 1.2, 1, off + 0.4), yaw: track.headingAt(s) - Math.PI / 2 + (rng() - 0.5) * 0.3 });
  }
  const canopy = new ConeGeometry(1.55, 0.62, 10, 1, true).translate(0, 2.35, 0).toNonIndexed();
  tint(canopy, 0xffffff);
  const paint = canopy.getAttribute('color');
  for (let i = 0; i < paint.count; i++) if (Math.floor(i / 6) % 2) paint.setXYZ(i, 0.92, 0.9, 0.84); else paint.setXYZ(i, 0.62, 0.62, 0.62);
  group.add(scatter(merge([canopy, tint(new CylinderGeometry(0.03, 0.03, 2.5, 5).translate(0, 1.25, 0), 0xe8e0d0)]), new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: DoubleSide }), parasols, { cell: 400 }));
  group.add(scatter(merge([tint(box(0.62, 0.1, 1.35, 0, 0.32, 0.2), 0xf0e8d8), tint(box(0.62, 0.1, 0.75).rotateX(0.75).translate(0, 0.55, -0.68), 0xf0e8d8), tint(box(0.5, 0.28, 1.2, 0, 0.14, 0.1), 0x8d7355)]), plain, loungers, { cast: false, cell: 400, small: true }));

  const gulls: Placement[] = [];
  for (let n = 0; n < 44 * density; n++) {
    const s = track.controlS[0] - 100 + rng() * (track.controlS[9] - track.controlS[0]), q = at(s, 1, 14 + rng() * 60);
    gulls.push({ ...q, y: Math.max(q.y, 0) + 9 + rng() * 22, scale: 1.2 + rng() * 0.5 });
  }
  group.add(createGulls(gulls), createBalloons(ground));
  return group;
}
