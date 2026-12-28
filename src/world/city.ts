import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, MeshStandardMaterial, Shape } from 'three';
import { createRng, smoothstep } from '../core/math';
import type { Track } from '../track/Track';
import { FLOOR, STYLE } from './facade';
import type { Ground } from './Ground';
import { merge, type Placement, scatter, tint } from './scatter';
import type { Building } from './town';

const colors = (...hex: number[]) => hex.map((c) => new Color(c));
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new BoxGeometry(w, h, d).translate(x, y, z);

export interface CityParts {
  track: Track; ground: Ground; density: number;
  at: (s: number, lateral: number) => Placement; edge: (s: number, side: number) => number; behind: (s: number, side: number, off: number) => Placement;
  /** Claims a circle of ground; false if something stands there already. */
  free: (x: number, z: number, r: number) => boolean; claim: (x: number, z: number, r: number) => void;
}

/** Outline of a floor plate with rounded corners, one metre square, to be stretched to size. */
function outline(round: number) {
  const s = new Shape(), a = 0.5, b = a - round;
  s.moveTo(-b, -a); s.lineTo(b, -a); s.quadraticCurveTo(a, -a, a, -b); s.lineTo(a, b); s.quadraticCurveTo(a, a, b, a); s.lineTo(-b, a); s.quadraticCurveTo(-a, a, -a, b); s.lineTo(-a, -b); s.quadraticCurveTo(-a, -a, -b, -a);
  return s;
}
const plate = () => new ExtrudeGeometry(outline(0.16), { depth: 1, bevelEnabled: false, curveSegments: 3 }).rotateX(-Math.PI / 2);
/** Glass balustrade along the rim of a plate. */
function balustrade() {
  const rim = outline(0.16).getPoints(3), pos: number[] = [], nor: number[] = [], index: number[] = [];
  rim.forEach((p, i) => {
    const q = rim[(i + 1) % rim.length], l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l < 1e-5) return;
    const k = pos.length / 3, nx = (q.y - p.y) / l, nz = (q.x - p.x) / l;
    for (const [v, y] of [[p, 0], [q, 0], [p, 1], [q, 1]] as const) { pos.push(v.x, y, -v.y); nor.push(nx, 0, nz); }
    index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setIndex(index);
  return g;
}
/** Window in a mansard roof, looking along +x. */
const dormer = () => merge([tint(box(1.5, 1.7, 1.3, -0.35, 0.85), 0xd9d0be), tint(box(0.06, 1.15, 0.85, 0.42, 0.85), 0x1a2026), tint(box(1.75, 0.16, 1.6, -0.3, 1.76), 0x565b60), tint(box(0.08, 1.15, 0.06, 0.44, 0.85), 0xd9d0be)]);

/**
 * A Riviera city. Along the street stand tall old apartment houses with shops and mansard roofs, wall to wall;
 * behind them rise white blocks of flats ringed with balconies, stone offices that step back towards the top,
 * and a few glass towers. `walls` are drawn with the facade shader, `houses` also get balconies and awnings.
 */
export function layCity({ track, ground, density, at, edge, behind, free, claim }: CityParts) {
  const rng = createRng(1907), pick = <T>(list: T[]) => list[Math.floor(rng() * list.length)];
  const walls: Placement[] = [], houses: Building[] = [], tops: Building[] = [], blocks: Building[] = [], mansards: Placement[] = [], dormers: Placement[] = [];
  const plates: Placement[] = [], rails: Placement[] = [], trims: Placement[] = [];
  const [c0, c1] = [track.controlS[24], track.controlS[30]], squares = [track.controlS[25] + 30, track.controlS[28]];
  const cream = colors(0xf1e4cb, 0xe9d3ae, 0xf3ebdd, 0xe6c3a0, 0xdcc9a8, 0xeedfd0), white = colors(0xf4f1ea, 0xece6da, 0xf2ead9, 0xe4e2dd), stone = colors(0xd8c8aa, 0xc9b999, 0xcbc3b4, 0xb9aa92), slate = colors(0x595f66, 0x646a6e, 0x4f555c);

  // ---------------------------------------------------------------- the street front
  for (const side of [-1, 1]) for (let s = c0 - 10, n = side > 0 ? 2 : 0; s < c1 + 10; n++) {
    const wide = 15 + Math.floor(rng() * 4) * 2.4, deep = 13, mid = s + wide / 2;
    // Side streets let the light in and show the towers behind.
    if (n % 4 === 3) { s += 10; continue; }
    const q = behind(mid, side, 10.8 + deep / 2);
    ground.height(q.x, q.z);
    const lost = ground.inland < 16 || ground.distance < 24 || (side > 0 && squares.some((x) => Math.abs(x - mid) < 17 + wide / 2));
    if (lost) { s += 4; continue; }
    const yaw = track.headingAt(mid) + (side > 0 ? 0 : Math.PI), y = Math.min(behind(s, side, 11).y, behind(s + wide, side, 11).y), high = (4 + Math.floor(rng() * 3)) * FLOOR.house + FLOOR.house, color = pick(cream);
    walls.push({ x: q.x, y: y - FLOOR.house, z: q.z, yaw, scale: [deep, high + FLOOR.house, wide], color, data: [STYLE.house, rng(), 1] });
    houses.push({ x: q.x, y, z: q.z, yaw, deep, high, wide });
    mansards.push({ x: q.x, y: y + high, z: q.z, yaw, scale: [deep + 0.5, 3.6, wide + 0.3], color: pick(slate) });
    const c = Math.cos(yaw), k = Math.sin(yaw), windows = Math.round(wide / 4.4), out = deep / 2 - 0.35;
    for (let i = 0; i < windows; i++) { const z = ((i + 0.5) / windows - 0.5) * wide; dormers.push({ x: q.x + out * c + z * k, y: y + high + 0.55, z: q.z - out * k + z * c, yaw }); }
    claim(q.x, q.z, Math.hypot(deep, wide) / 2);
    s += wide + 0.05;
  }

  // ---------------------------------------------------------------- towers behind it
  for (let n = 0; n < 620; n++) {
    const s = c0 - 60 + rng() * (c1 - c0 + 60), side = rng() < 0.62 ? 1 : -1, off = 34 + rng() ** 1.4 * 230, q = at(s, side * (edge(s, side) + off));
    const w = 16 + rng() * 14, d = 16 + rng() * 14, r = Math.hypot(w, d) / 2;
    if (ground.distance < 24 + r || ground.inland < 25 || q.y > 26 || !free(q.x, q.z, r + 3)) continue;
    const yaw = track.headingAt(s), look = side > 0 ? yaw : yaw + Math.PI, tall = (0.5 + 0.6 * smoothstep(260, 40, off)) * (0.45 + rng() ** 1.6), kind = rng(), seed = rng();
    const base = q.y + FLOOR.shops, part = (style: number, y: number, x: number, z: number, sx: number, sy: number, sz: number, color: Color, extra = 0) => {
      const c = Math.cos(yaw), k = Math.sin(yaw);
      walls.push({ x: q.x + x * c + z * k, y, z: q.z - x * k + z * c, yaw, scale: [sx, sy, sz], color, data: [style, seed, extra] });
      return { x: q.x + x * c + z * k, z: q.z - x * k + z * c };
    };
    const rim = (y: number, sx: number, sz: number, high: number, color: Color) => trims.push({ x: q.x, y, z: q.z, yaw, scale: [sx, high, sz], color });
    part(STYLE.shops, q.y - FLOOR.shops, 0, 0, w * 1.16, FLOOR.shops * 2, d * 1.16, pick(stone));
    if (ground.distance < 78 + r) blocks.push({ x: q.x, y: q.y, z: q.z, yaw: look, deep: w * 1.16, high: FLOOR.shops, wide: d * 1.16 });
    const near = off < 170;
    if (kind < 0.46) {
      // Flats: a white plate with a glass balustrade at every floor, the top two floors set back.
      const floors = 7 + Math.round(tall * 20), color = pick(white), long = rng() < 0.5 ? 0.3 : 2.6, h = floors * FLOOR.flats;
      part(STYLE.flats, base, 0, 0, w, h, d, color);
      for (let f = 0; f <= floors; f++) {
        const y = base + f * FLOOR.flats, item = { x: q.x, y, z: q.z, yaw };
        plates.push({ ...item, y: y - 0.12, scale: [w + 2.8, 0.26, d + long], color });
        if (f < floors && near) rails.push({ ...item, y: y + 0.14, scale: [w + 2.7, 0.95, d + Math.max(long - 0.1, 0.25)] });
      }
      part(STYLE.flats, base + h, 0, 0, w * 0.62, FLOOR.flats * 2, d * 0.7, color);
      plates.push({ x: q.x, y: base + h + FLOOR.flats * 2 - 0.05, z: q.z, yaw, scale: [w * 0.62 + 2, 0.3, d * 0.7 + 2], color });
      if (near) tops.push({ x: q.x, y: q.y, z: q.z, yaw, deep: w * 0.55, high: h + FLOOR.shops + FLOOR.flats * 2 + 0.2, wide: d * 0.6 });
    } else if (kind < 0.80) {
      // Stone offices, stepping back.
      const color = pick(stone); let y = base, sx = w, sz = d, left = 6 + Math.round(tall * 16);
      while (left > 0) {
        const floors = left > 7 ? Math.round(left * 0.62) : left, h = floors * FLOOR.stone;
        part(STYLE.stone, y, 0, 0, sx, h, sz, color);
        y += h; left -= floors;
        rim(y - 0.35, sx + 0.9, sz + 0.9, 0.6, color); rim(y + 0.2, sx + 0.1, sz + 0.1, 0.9, color);
        if (left > 0) { sx *= 0.76; sz *= 0.76; }
      }
      if (near) tops.push({ x: q.x, y: q.y, z: q.z, yaw, deep: sx * 0.9, high: y - q.y + 0.4, wide: sz * 0.9 });
    } else {
      // Glass: two slabs that slide past each other, the higher one with a crown.
      const dark = rng(), floors = 13 + Math.round(tall * 24), h = floors * FLOOR.glass, more = (2 + Math.floor(rng() * 4)) * FLOOR.glass, color = pick(white);
      part(STYLE.glass, base, -w * 0.16, 0, w * 0.62, h, d, color, dark);
      const high = part(STYLE.glass, base, w * 0.2, d * 0.06, w * 0.5, h + more, d * 0.8, color, dark);
      trims.push({ ...high, y: base + h + more, yaw, scale: [w * 0.5 + 0.25, 1.3, d * 0.8 + 0.25], color: new Color(0x4a4f55) });
      trims.push({ x: q.x - w * 0.16 * Math.cos(yaw), z: q.z + w * 0.16 * Math.sin(yaw), y: base + h, yaw, scale: [w * 0.62 + 0.25, 1.1, d + 0.25], color: new Color(0x4a4f55) });
      if (near) tops.push({ ...high, y: q.y, yaw, deep: w * 0.4, high: h + more + FLOOR.shops + 1.3, wide: d * 0.6 });
    }
  }

  const draw = (mansard: MeshStandardMaterial, plain: MeshStandardMaterial) => {
    const group = new Group(), rich = density > 0.5, concrete = new MeshStandardMaterial({ roughness: 0.82 });
    const glass = new MeshStandardMaterial({ color: 0x7f9398, roughness: 0.09, metalness: 0.55, side: DoubleSide });
    const hood = new CylinderGeometry(Math.SQRT1_2 * 0.76, Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0).toNonIndexed();
    hood.computeVertexNormals();
    group.add(scatter(plate(), concrete, plates, { cell: 300, cast: rich, small: true }), scatter(balustrade(), glass, rails, { cell: 200, reach: 330, cast: false, small: true }));
    group.add(scatter(box(1, 1, 1, 0, 0.5).toNonIndexed(), concrete, trims, { cell: 400, cast: false }));
    group.add(scatter(hood, mansard, mansards, { cell: 300 }), scatter(dormer(), plain, dormers, { cell: 200, reach: 320, cast: false, small: true }));
    return group;
  };
  return { walls, houses, tops, blocks, draw };
}
