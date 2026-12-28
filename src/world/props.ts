import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group,
  IcosahedronGeometry, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { createRng, noise2, smoothstep } from '../core/math';
import type { Track } from '../track/Track';
import type { Ripples } from '../fx/Ripples';
import type { Surroundings } from '../fx/Surroundings';
import { bush, cypress, flowers, grass, leafMaterials, olive, pine, sway, translucent } from './foliage';
import { layCity } from './city';
import { facadeMaterial, FLOOR, roofMaterial, STYLE } from './facade';
import type { Ground } from './Ground';
import { createLife, createPeople } from './life';
import { type Placement, merge, scatter, tint } from './scatter';
import { createRoadside } from './roadside';
import type { Surfaces } from './surfaces';
import { boulderMaterial } from './Terrain';
import { createTown, layTerrace, type TownParts } from './town';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new BoxGeometry(w, h, d).translate(x, y, z);

function frondTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.lineCap = 'round';
  for (let i = 0; i < 34; i++) {
    const y = 252 - i * 7.2, len = 61 * Math.sin(Math.min(1, (i + 4) / 15) * Math.PI * 0.5) * (1 - (i / 36) ** 4);
    for (const s of [-1, 1]) {
      g.strokeStyle = `hsl(${74 + (i % 5) * 3}, 42%, ${24 + (i % 7) * 2.4}%)`;
      g.lineWidth = 3.6;
      g.beginPath(); g.moveTo(64, y); g.quadraticCurveTo(64 + s * len * 0.6, y - 14, 64 + s * len, y - 34); g.stroke();
    }
  }
  g.strokeStyle = 'hsl(62, 35%, 42%)'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(64, 256); g.lineTo(64, 6); g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function palmCrown() {
  const fronds: BufferGeometry[] = [];
  const rng = createRng(5);
  for (let f = 0; f < 23; f++) {
    const seg = 6, pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
    const yaw = f * 2.39996, lift = 1.05 - (f / 23) * 1.45 + rng() * 0.2, len = 3.5 + rng() * 0.8;
    let r = 0.1, y = 0;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, pitch = lift - t * 1.85, wide = 0.72 * Math.min(1, 0.45 + t * 1.6);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      for (const e of [-1, 0, 1]) {
        const drop = Math.abs(e) * 0.32;
        pos.push(c * r - s * e * wide, y - drop, s * r + c * e * wide);
        uv.push(0.5 + e * 0.5, t);
        // Sky-biased normals keep foliage soft instead of flickering between lit and black.
        const n = new Vector3(c * 0.35 - s * e * 0.3, 1, s * 0.35 + c * e * 0.3).normalize();
        nor.push(n.x, n.y, n.z);
      }
      if (i < seg) for (const k of [0, 1]) { const a = i * 3 + k; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
      r += Math.cos(pitch) * (len / seg); y += Math.sin(pitch) * (len / seg);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    fronds.push(g);
  }
  return merge(fronds).translate(0.55, 8.6, 0);
}

function palmTrunk() {
  const g = new CylinderGeometry(0.15, 0.27, 8.7, 7, 9, true).translate(0, 4.35, 0), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), k = 1 + 0.12 * (Math.round((y / 8.7) * 9) % 2);
    p.setX(i, p.getX(i) * k + 0.55 * (y / 8.7) ** 2); p.setZ(i, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return tint(g, 0x7a6148, 0.6, 1);
}

function blob(radius: number, squash: number, seed: number, color: number, detail = 2) {
  const g = new IcosahedronGeometry(radius, detail), p = g.getAttribute('position'), n = g.getAttribute('normal');
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 0.76 + 0.48 * noise2(v.x * 1.7 / radius + seed * 7 + v.y * 0.9, v.z * 1.7 / radius + v.y * 1.3 / radius);
    v.multiplyScalar(k); v.y *= squash;
    p.setXYZ(i, v.x, v.y, v.z);
    v.normalize().y += 0.25; v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return tint(g, color, 0.42, 1.12);
}

/** Metres from the road beyond which plants are drawn more simply. */
const REMOTE = 58;

const rock = () => blob(1, 0.7, 8, 0xffffff, 1);

const lamp = () => merge([
  tint(new CylinderGeometry(0.07, 0.12, 8.4, 8).translate(0, 4.2, 0), 0x23262b),
  tint(box(2.6, 0.09, 0.12, -1.25, 8.4), 0x23262b), tint(box(0.9, 0.1, 0.26, -2.2, 8.34), 0x2b2f35),
  tint(box(0.5, 0.5, 0.5, 0, 0.1), 0x55504a),
]);

/** Everything standing beside the road. Placement is rule-based, so new tracks dress themselves. */
export function createProps(track: Track, ground: Ground, surfaces: Surfaces, toSun: Vector3, density: number, ripples: Ripples, surroundings: Surroundings) {
  const group = new Group(), rng = createRng(42), p = new Vector3();
  const plain = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const leaves = leafMaterials();
  const at = (s: number, lateral: number): Placement => {
    track.pointAt(s, lateral, p);
    return { x: p.x, z: p.z, y: ground.height(p.x, p.z) };
  };
  /** A spot `off` metres behind the wall, standing on the strip that joins the wall to the landscape. */
  const behind = (s: number, side: number, off: number): Placement => {
    const q = at(s, side * (edge(s, side) + off)), k = smoothstep(0, 6, off);
    track.pointAt(s, side * edge(s, side), p);
    return { ...q, y: (p.y - 0.05) * (1 - k) + (q.y + 0.05) * k };
  };
  const edge = (s: number, side: number) => track.valueAt(side < 0 ? track.barrierLeft : track.barrierRight, s);
  const cityAt = (s: number) => track.inZone('city', s), promAt = (s: number) => track.inZone('promenade', s, 40);
  const tunnelAt = (s: number, m = 25) => track.inZone('tunnel', s, m);
  const onStand = (s: number, side: number) => side < 0 && s > track.startS - 95 && s < track.startS + 75;

  // ------------------------------------------------------------ palms and lamps line the road
  const palms: Placement[] = [], lamps: Placement[] = [], cy: Placement[] = [], pines: Placement[] = [], bushes: Placement[] = [];
  for (let s = 0; s < track.length; s += 15) {
    for (const side of [-1, 1]) {
      const urban = cityAt(s) || promAt(s);
      if (urban && !onStand(s, side) && Math.round(s / 15) % 2 === (side > 0 ? 0 : 1)) {
        const q = at(s, side * (edge(s, side) + 3 + rng() * 0.8));
        palms.push({ ...q, y: q.y - 0.2, yaw: rng() * 6.28, scale: 0.92 + rng() * 0.4 });
      }
    }
  }
  for (let s = 6; s < track.length; s += 42) {
    if (tunnelAt(s)) continue;
    const side = Math.round(s / 42) % 2 ? 1 : -1;
    if (onStand(s, side)) continue;
    const q = at(s, side * (edge(s, side) + 0.9)), h = track.headingAt(s);
    lamps.push({ ...q, y: Math.max(q.y, track.valueAt(track.y, s)) - 0.4, yaw: h + (side > 0 ? Math.PI : 0) });
  }

  // ------------------------------------------------------------ vegetation belts
  const olives: Placement[] = [], tufts: Placement[] = [], blossoms: Placement[] = [];
  /** No two plants are the same green. */
  const leafy = (warm: number) => { const v = 0.62 + rng() * 0.62, w = (rng() - 0.5) * 0.22 + warm; return new Color(v * (1 + w), v * (1 + w * 0.25), v * (1 - w * 0.4)); };
  for (let n = 0; n < 9000 * density; n++) {
    const s = rng() * track.length, side = rng() < 0.5 ? -1 : 1, off = 5 + rng() ** 1.5 * 165;
    if (tunnelAt(s, 30) && off < 16) continue;
    if (onStand(s, side) && off < 40) continue;
    // Streets, shops and squares go here.
    const urban = cityAt(s) || promAt(s);
    if (urban && (rng() < 0.6 || off < (cityAt(s) ? 46 : side < 0 ? 34 : 0))) continue;
    const q = at(s, side * (edge(s, side) + off));
    if (ground.distance < edge(s, side) + 4.5 || ground.inland < 8 || q.y < 2.4) continue;
    // Woods and thickets with open ground between them; trees rarely stand alone.
    const wood = noise2(q.x / 46, q.z / 46) * 0.7 + noise2(q.x / 17 + 9, q.z / 17) * 0.3, kind = noise2(q.x / 90 + 30, q.z / 90 + 4);
    const item = { ...q, y: q.y - 0.25, yaw: rng() * 6.28, scale: 0.75 + rng() * 0.65, color: leafy(kind * 0.3 - 0.12) }, r = rng();
    if (wood < 0.40) { if (r < 0.16) bushes.push({ ...item, scale: 0.6 + rng() * 0.8 }); continue; }
    if (urban) { if (r < 0.4) (r < 0.12 ? cy : bushes).push(item); continue; }
    if (wood > 0.52 && r < 0.42) { if (rng() < 0.62) (kind < 0.44 ? cy : kind < 0.60 ? pines : olives).push(item); else pines.push(item); }
    else bushes.push({ ...item, scale: 0.8 + rng() ** 2 * 2.6 });
  }
  // The slopes beyond are dotted with the same scrub and pines, up to the ridges.
  for (let n = 0; n < 5200 * density; n++) {
    const s = track.controlS[5] + rng() * (track.length - track.controlS[5]), side = rng() < 0.5 ? -1 : 1, q = at(s, side * (edge(s, side) + 110 + rng() * 330));
    if (ground.distance < 100 || ground.inland < 30 || q.y < 12 || noise2(q.x / 52 + 7, q.z / 52) * 0.6 + noise2(q.x / 15, q.z / 15 + 3) * 0.4 < 0.44) continue;
    const item = { ...q, y: q.y - 0.4, yaw: rng() * 6.28, scale: 1.2 + rng() ** 2 * 2.6, color: leafy(noise2(q.x / 90 + 30, q.z / 90 + 4) * 0.3 - 0.12) }, r = rng();
    if (r < 0.80) bushes.push(item); else (r < 0.88 ? cy : pines).push({ ...item, scale: 0.8 + rng() * 0.6 });
  }
  // Dry grass: thick just behind the walls, thinning out up the slopes.
  for (let n = 0; n < 5200 * density; n++) {
    const s = rng() * track.length, side = rng() < 0.5 ? -1 : 1, off = 1.9 + rng() ** 2.2 * 60;
    if (cityAt(s) || promAt(s) || tunnelAt(s, 30) || onStand(s, side)) continue;
    const q = behind(s, side, off);
    ground.height(q.x, q.z);
    // Small enough never to poke through the wall, whichever bit of the road it is nearest to.
    const room = Math.min(off, ground.distance - edge(track.project(q.x, q.z).s, side)), scale = Math.min(0.9 + rng() * 0.9, (room - 0.3) / 2.1);
    if (scale < 0.6 || ground.inland < 9 || noise2(q.x / 9, q.z / 9) < 0.3) continue;
    tufts.push({ ...q, yaw: rng() * 6.28, scale, color: leafy(0.02) });
  }
  const petals = [0xb8496f, 0x9a4a86, 0xd8d2c6, 0xb9694a, 0xa83f5c].map((c) => new Color(c));
  for (let s = 0; s < track.length; s += 8) for (const side of [-1, 1]) {
    // Planted in long beds with gaps, one colour to a bed.
    const bed = Math.floor(s / 52);
    if (!(cityAt(s) || promAt(s)) || onStand(s, side) || tunnelAt(s) || (bed + (side > 0 ? 1 : 0)) % 3 === 0) continue;
    blossoms.push({ ...behind(s + rng() * 2, side, 2.1 + rng() * 0.4), yaw: rng() * 6.28, scale: 0.8 + rng() * 0.4, color: petals[(bed * 7 + side + 1) % petals.length] });
  }
  const frond = translucent(sway(new MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.35, alphaToCoverage: true, side: DoubleSide, roughness: 0.7, color: 0xd8d2b0 }), 0.14, 9), '1.1', 1.6);
  group.add(scatter(palmTrunk(), plain, palms), scatter(palmCrown(), frond, palms));
  group.add(scatter(lamp(), plain, lamps));
  const glow = new MeshStandardMaterial({ color: 0x111111, emissive: new Color(1, 0.72, 0.42), emissiveIntensity: 5 });
  group.add(scatter(box(0.8, 0.03, 0.2, -2.2, 8.28), glow, lamps, { cast: false }));
  const isFar = (q: Placement) => { ground.height(q.x, q.z); return ground.distance > REMOTE; };
  for (const [plant, material, list, cast] of [[cypress, leaves.tree, cy, true], [pine, leaves.tree, pines, true], [olive, leaves.tree, olives, true], [bush, leaves.low, bushes, density > 0.8]] as const) {
    const away = new Set(list.filter(isFar));
    group.add(scatter(plant(), material, list.filter((q) => !away.has(q)), { cast }), scatter(plant(true), material, [...away], { cast: plant === bush ? false : 'far', small: plant === bush, cell: 260 }));
  }
  group.add(scatter(flowers(), leaves.low, blossoms, { cast: false }), scatter(grass(), leaves.low, tufts, { cast: false, small: true, cell: 130, reach: 150 }));

  // ------------------------------------------------------------ shoreline boulders
  const rocks: Placement[] = [];
  for (let n = 0; n < 1500 * density; n++) {
    const s = track.controlS[0] - 150 + rng() * (track.controlS[12] - track.controlS[0] + 150);
    const q = at(s, edge(s, 1) + 6 + rng() * 90);
    if (Math.abs(ground.inland - 2) > 9 || ground.distance < 17) continue;
    const k = 0.5 + rng() ** 2 * 2.6;
    rocks.push({ ...q, y: q.y + k * 0.1, yaw: rng() * 6.28, scale: [k, k * (0.6 + rng() * 0.5), k * (0.7 + rng() * 0.6)] });
  }
  // Broken from the cliffs and rolled down the slopes, in heaps.
  for (let n = 0; n < 1500 * density; n++) {
    const s = track.controlS[6] + rng() * (track.controlS[23] - track.controlS[6]), side = rng() < 0.5 ? -1 : 1, off = 4 + rng() ** 1.4 * 95, q = at(s, side * (edge(s, side) + off));
    if (tunnelAt(s, 30) || ground.distance < edge(s, side) + 5 || ground.inland < 14 || noise2(q.x / 21 + 5, q.z / 21) < 0.56) continue;
    const k = 0.35 + rng() ** 3 * 2.4;
    rocks.push({ ...q, y: q.y + k * 0.12, yaw: rng() * 6.28, scale: [k * (0.8 + rng() * 0.5), k * (0.55 + rng() * 0.6), k] });
  }
  group.add(scatter(rock(), boulderMaterial(surfaces), rocks, { cast: false, cell: 160, reach: 260 }));

  // ------------------------------------------------------------ buildings
  const villas: Placement[] = [], roofs: Placement[] = [], taken: [number, number, number][] = [];
  const free = (x: number, z: number, r: number) => {
    if (taken.some(([a, b, c]) => (a - x) ** 2 + (b - z) ** 2 < (c + r) ** 2)) return false;
    taken.push([x, z, r]);
    return true;
  };
  const town: TownParts = { track, ground, plain, leaf: leaves.tree, ripples, surroundings, density, behind, standing: onStand };
  const claim = (x: number, z: number, r: number) => { taken.push([x, z, r]); };
  const terrace = layTerrace(town, villas, roofs, taken), homes: typeof terrace = [];
  const city = layCity({ track, ground, density, at, edge, behind, free, claim });
  const plaster = [0xf0e2c8, 0xe9cfa9, 0xe6bd97, 0xf4ebdc, 0xdca98a].map((c) => new Color(c)), clay = new Color(0xa8573a);
  for (let n = 0; n < 900; n++) {
    const s = rng() * track.length, side = rng() < 0.7 ? -1 : 1, off = 20 + rng() * 210;
    if (tunnelAt(s, 60) || (onStand(s, side) && off < 60)) continue;
    const q = at(s, side * (edge(s, side) + off)), w = 8 + rng() * 6, d = 7 + rng() * 5, r = Math.hypot(w, d) / 2;
    const lift = ground.height(q.x + 6, q.z) - ground.height(q.x - 6, q.z);
    ground.height(q.x, q.z);
    if (ground.distance < 17 + r || ground.inland < 20 || Math.abs(lift) > 5 || !free(q.x, q.z, r + 4)) continue;
    const yaw = track.headingAt(s) + (rng() < 0.5 ? 0 : Math.PI / 2), h = (2 + Math.floor(rng() * 3)) * FLOOR.house;
    villas.push({ ...q, y: q.y - FLOOR.house, yaw, scale: [w, h + FLOOR.house, d], color: plaster[Math.floor(rng() * plaster.length)], data: [STYLE.house, rng(), 0] });
    if (off < 110) homes.push({ x: q.x, y: q.y, z: q.z, yaw, deep: w, high: h, wide: d });
    roofs.push({ ...q, y: q.y + h, yaw, scale: [w + 0.9, 2.5, d + 0.9], color: clay });
    if (villas.length > 150 + terrace.length) break;
  }
  const facade = facadeMaterial(surfaces, toSun), unit = box(1, 1, 1, 0, 0.5), tiled = roofMaterial(surfaces);
  const hip = new ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0).toNonIndexed();
  hip.computeVertexNormals();
  group.add(scatter(unit, facade, [...city.walls, ...villas], { dataSize: 3, cell: 300 }), scatter(hip, tiled, roofs, { cell: 400 }), city.draw(tiled, plain));

  const dressed = createTown(town, [...terrace, ...city.houses], city.blocks, city.tops, homes);
  group.add(dressed.group, scatter(flowers(), leaves.low, dressed.pots.map((q, i) => ({ ...q, y: q.y + 0.55, scale: 0.5, color: petals[i % petals.length] })), { cast: false, small: true }));
  group.add(createStart(track, plain), createRoadside({ track, plain, density, edge, behind }), createTunnel(track), createYachts(ground, plain), createLife(track, ground, plain, density, behind, onStand));
  return group;
}

/** Start gantry and the covered grandstand on the inland side of the seafront straight. */
function createStart(track: Track, plain: MeshStandardMaterial) {
  const g = new Group();
  const place = (m: Group | Mesh, s: number, lateral = 0) => {
    track.pointAt(s, 0, m.position);
    m.position.addScaledVector(new Vector3(-track.valueAt(track.tz, s), 0, track.valueAt(track.tx, s)), lateral);
    m.rotation.y = track.headingAt(s);
    g.add(m);
  };
  const W = track.halfWidth + 3.6, dark = 0x1a1e24, parts: BufferGeometry[] = [];
  for (const x of [-W, W]) for (const z of [-0.7, 0.7]) parts.push(tint(box(0.28, 8.2, 0.28, x, 4.1, z), dark));
  for (const y of [6.6, 8.2]) for (const z of [-0.7, 0.7]) parts.push(tint(box(W * 2, 0.2, 0.2, 0, y, z), dark));
  for (let i = -9; i <= 9; i++) for (const z of [-0.7, 0.7]) parts.push(tint(box(0.1, 1.7, 0.1).rotateZ(i % 2 ? 0.6 : -0.6).translate((i / 9.5) * W, 7.4, z), dark));
  const gantry = new Group(), truss = new Mesh(merge(parts), plain);
  truss.castShadow = true;
  const c = document.createElement('canvas'); c.width = 2048; c.height = 160;
  const x = c.getContext('2d')!;
  x.fillStyle = '#06080b'; x.fillRect(0, 0, 2048, 160);
  x.fillStyle = '#fff1da'; x.font = 'italic 800 118px "Saira Variable", sans-serif'; x.textBaseline = 'middle'; x.textAlign = 'center';
  x.fillText('COSTA AUREA', 1024, 88);
  x.fillStyle = '#ff5a2a'; for (let i = 0; i < 9; i++) { x.fillRect(60 + i * 46, 44, 24, 72); x.fillRect(1964 - i * 46, 44, 24, 72); }
  const map = new CanvasTexture(c); map.colorSpace = SRGBColorSpace; map.anisotropy = 8;
  const board = new Mesh(new BoxGeometry(W * 2 - 1.2, 1.55, 0.12), new MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 1.5, roughness: 0.4 }));
  board.position.set(0, 7.4, -0.85); board.rotation.y = 0;
  gantry.add(truss, board);
  place(gantry, track.startS);

  // Grandstand: stepped seating with a crowd, under a cantilevered roof.
  const stand: BufferGeometry[] = [], crowd: Placement[] = [], rng = createRng(9);
  const L = 150, rows = 11;
  for (let r = 0; r < rows; r++) {
    const y = 1.2 + r * 0.62, z = r * 0.95;
    stand.push(tint(box(0.95, y, L, z, y / 2, 0), r % 2 ? 0x8f8a83 : 0x7d7973));
    // Standing behind the step in front, so only head and shoulders show.
    for (let i = 0; i < L / 0.55; i++) if (rng() > 0.2) crowd.push({ x: z - 0.12, y: y - 0.62, z: -L / 2 + 0.4 + i * 0.55 + rng() * 0.16, yaw: -Math.PI / 2 + (rng() - 0.5) * 0.7 });
  }
  const back = rows * 0.95;
  stand.push(tint(box(0.3, 13, L, back + 0.2, 6.5, 0), 0x2a2f36));
  stand.push(tint(box(back + 3.5, 0.28, L + 3, back / 2 - 1.1, 12.6, 0).rotateZ(0.05), 0xe9e4da));
  for (let k = -5; k <= 5; k++) stand.push(tint(box(0.3, 12.6, 0.3, back * 0.55, 6.3, k * 14.6), 0x2a2f36));
  const grand = new Group();
  const seats = new Mesh(merge(stand), plain);
  seats.castShadow = seats.receiveShadow = true;
  grand.add(seats, createPeople(crowd, 1000));
  place(grand, track.startS - 10, -(track.halfWidth + 6.2));
  return g;
}

/** Cliff-side gallery: ribs, roof slab, solid inland wall, open colonnade facing the sea. */
function createTunnel(track: Track) {
  const g = new Group(), zone = track.def.zones.find((z) => z.kind === 'tunnel');
  if (!zone) return g;
  const a = track.controlS[zone.from], b = track.controlS[zone.to], w = track.halfWidth + 2.3;
  const concrete = new MeshStandardMaterial({ color: 0x9a9086, roughness: 0.88 });
  const strip = new MeshStandardMaterial({ color: 0x111111, emissive: new Color(1, 0.78, 0.52), emissiveIntensity: 6 });
  const ribs: Placement[] = [], slabs: Placement[] = [], lights: Placement[] = [], p = new Vector3();
  for (let s = a; s <= b; s += 4) {
    track.pointAt(s, 0, p);
    const item = { x: p.x, y: p.y, z: p.z, yaw: track.headingAt(s) };
    slabs.push(item);
    if (Math.round((s - a) / 4) % 2 === 0) { ribs.push(item); lights.push(item); }
  }
  // Local axes: -X is the right (inland) side.
  const rib = merge([box(0.9, 7.2, 1.0, w + 0.45, 3.4), box(w * 2 + 1.8, 0.8, 1.0, 0, 6.7), box(0.9, 7.2, 1.0, -w - 0.45, 3.4),
    box(2.4, 0.7, 1.0).rotateZ(-0.7).translate(w - 0.7, 6.0, 0), box(2.4, 0.7, 1.0).rotateZ(0.7).translate(-w + 0.7, 6.0, 0)]);
  const slab = merge([box(w * 2 + 3.4, 0.6, 4.3, 0, 7.4), box(0.5, 8, 4.3, -w - 0.9, 3.4), box(0.4, 1.5, 4.3, w + 1.5, 7.6)]);
  group(rib, ribs, concrete); group(slab, slabs, concrete); group(box(0.5, 0.08, 3.0, w * 0.45, 6.24).clone(), lights, strip, false); group(box(0.5, 0.08, 3.0, -w * 0.45, 6.24), lights, strip, false);
  function group(geo: BufferGeometry, items: Placement[], mat: MeshStandardMaterial, cast = true) { g.add(scatter(geo, mat, items, { cast, cell: 1000 })); }
  return g;
}

function createYachts(ground: Ground, plain: MeshStandardMaterial) {
  const hull = new CylinderGeometry(3.1, 2.1, 3, 4, 1).rotateY(Math.PI / 4), p = hull.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    p.setZ(i, z * 5.2);
    if (z > 0) { p.setX(i, p.getX(i) * 0.12); p.setZ(i, p.getZ(i) + (p.getY(i) > 0 ? 5 : 1)); }
  }
  hull.computeVertexNormals();
  const yacht = merge([tint(hull.translate(0, 1.2, 0), 0xf2efe9), tint(box(3.4, 1.8, 11, 0, 3.5, -2.5), 0xf2efe9), tint(box(3.5, 0.8, 9.6, 0, 3.7, -2.3), 0x11151a),
    tint(box(2.9, 1.5, 6.5, 0, 5.1, -3.6), 0xf2efe9), tint(box(3.0, 0.7, 5.6, 0, 5.2, -3.5), 0x11151a), tint(box(0.15, 4, 0.15, 0, 7.6, -4.5), 0xd0ccc4)]);
  const items: Placement[] = [], rng = createRng(21);
  for (let n = 0; n < 120 && items.length < 22; n++) {
    const x = -500 + rng() * 1500, z = 90 + rng() * 420;
    ground.height(x, z);
    if (ground.inland > -45) continue;
    items.push({ x, y: -0.3, z, yaw: rng() * 6.28, scale: 0.7 + rng() * 1.1 });
  }
  return scatter(yacht, plain, items, { cast: false, cell: 2000 });
}
