import { BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, RepeatWrapping, SRGBColorSpace, Vector3 } from 'three';
import { createRng } from '../core/math';
import { KERB_WIDTH, type Track } from '../track/Track';
import { extend } from '../fx/shaders';
import { railed } from './RoadMesh';
import { merge, type Placement, scatter, tint } from './scatter';

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new BoxGeometry(w, h, d).translate(x, y, z);

function canvasMap(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const font = (px: number, weight = 700) => `${weight} ${px}px "Saira Variable", sans-serif`;

/** Direction board: place names, distance and an arrow over each lane. */
const BOARDS: { bg: string; rows: [string, string][] }[] = [
  { bg: '#0b5a35', rows: [['CENTRO', '1'], ['PORTO VECCHIO', '2']] },
  { bg: '#12407c', rows: [['CAPO AUREO', '3'], ['MONTE SERENO', '7']] },
  { bg: '#0b5a35', rows: [['LUNGOMARE', '1'], ['STAZIONE', '2']] },
];
function boardMap(k: number) {
  const { bg, rows } = BOARDS[k];
  return canvasMap(1024, 320, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 1024, 320);
    g.strokeStyle = '#eef0ec'; g.lineWidth = 7; g.strokeRect(14, 14, 996, 292); g.beginPath(); g.moveTo(512, 14); g.lineTo(512, 306); g.stroke();
    g.fillStyle = '#eef0ec'; g.textAlign = 'center'; g.textBaseline = 'middle';
    rows.forEach(([name, km], i) => {
      const x = 256 + i * 512;
      g.font = font(66); g.fillText(name, x, 88, 440); g.font = font(44, 600); g.fillText(`${km} km`, x - 110, 208);
      g.beginPath(); g.moveTo(x + 110, 270); g.lineTo(x + 70, 218); g.lineTo(x + 96, 218); g.lineTo(x + 96, 156); g.lineTo(x + 124, 156); g.lineTo(x + 124, 218); g.lineTo(x + 150, 218); g.fill();
    });
  });
}

/** Round and triangular signs side by side in one picture. */
const SIGNS = 4;
const signMap = () => canvasMap(256 * SIGNS, 256, (g) => {
  const disc = (i: number, ring: string, fill: string) => { g.fillStyle = ring; g.beginPath(); g.arc(128 + i * 256, 128, 122, 0, 7); g.fill(); g.fillStyle = fill; g.beginPath(); g.arc(128 + i * 256, 128, 94, 0, 7); g.fill(); };
  g.textAlign = 'center'; g.textBaseline = 'middle';
  disc(0, '#c01f1c', '#f3f1ea'); g.fillStyle = '#15171a'; g.font = font(118, 800); g.fillText('90', 128, 136);
  disc(1, '#c01f1c', '#f3f1ea'); g.fillStyle = '#15171a'; g.fillRect(320, 122, 52, 24); g.fillStyle = '#c01f1c'; g.fillRect(396, 122, 52, 24);
  for (const i of [2, 3]) {
    const x = 128 + i * 256;
    g.fillStyle = '#c01f1c'; g.beginPath(); g.moveTo(x, 10); g.lineTo(x + 122, 226); g.lineTo(x - 122, 226); g.fill();
    g.fillStyle = '#f3f1ea'; g.beginPath(); g.moveTo(x, 62); g.lineTo(x + 78, 200); g.lineTo(x - 78, 200); g.fill();
    g.strokeStyle = '#15171a'; g.lineWidth = 15; g.lineJoin = 'round'; g.beginPath();
    if (i === 2) { g.moveTo(x - 12, 192); g.lineTo(x - 12, 160); g.lineTo(x + 20, 136); g.lineTo(x - 6, 108); } else { g.moveTo(x - 24, 190); g.bezierCurveTo(x - 24, 150, x + 24, 160, x + 6, 104); }
    g.stroke();
  }
});

export interface RoadsideParts { track: Track; plain: MeshStandardMaterial; density: number; edge: (s: number, side: number) => number; behind: (s: number, side: number, off: number) => Placement }

/** What road authorities and race marshals put up: rail posts, catch fences, signs, gantries and power lines. */
export function createRoadside({ track, plain, density, edge, behind }: RoadsideParts) {
  const group = new Group(), rng = createRng(610), p = new Vector3();
  const onEdge = (s: number, side: number, off: number): Placement => { track.pointAt(s, side * (edge(s, side) + off), p); return { x: p.x, y: p.y, z: p.z, yaw: track.headingAt(s) + (side > 0 ? 0 : Math.PI) }; };

  // ---------------------------------------------------------------- rail posts, with a reflector on every fourth
  const posts: Placement[] = [], eyes: Placement[] = [], fences: Placement[] = [];
  for (let k = 0; k * 2 < track.length; k++) for (const side of [-1, 1]) {
    const s = k * 2;
    if (railed(track, Math.floor(s / track.spacing) % track.count, side)) { posts.push(onEdge(s, side, 0.13)); if (k % 6 === 0) eyes.push(onEdge(s, side, 0.07)); }
  }
  group.add(scatter(tint(box(0.13, 1.0, 0.09, 0, 0.25), 0x7c7f82), plain, posts, { cell: 130, reach: 170, cast: false, small: true }));
  group.add(scatter(box(0.05, 0.10, 0.08, -0.06, 0.63), new MeshStandardMaterial({ color: 0xd8a24a, emissive: 0x5a3408, roughness: 0.25 }), eyes, { cell: 200, reach: 120, cast: false, small: true }));

  // ---------------------------------------------------------------- catch fence on outside corners in town
  for (let s = 0; s < track.length; s += 4) for (const side of [-1, 1]) {
    const i = Math.floor(s / track.spacing) % track.count, town = track.inZone('city', s) || track.inZone('promenade', s);
    if (town && !track.inZone('tunnel', s, 20) && track.curvature[i] * side < -0.0035) fences.push(onEdge(s + 2, side, 0.17));
  }
  const mesh = canvasMap(64, 64, (g) => { g.clearRect(0, 0, 64, 64); g.strokeStyle = 'rgb(150,152,155)'; g.lineWidth = 5; g.beginPath(); for (let i = 0; i <= 64; i += 32) { g.moveTo(i, 0); g.lineTo(i, 64); g.moveTo(0, i); g.lineTo(64, i); } g.stroke(); });
  mesh.wrapS = mesh.wrapT = RepeatWrapping; mesh.repeat.set(16, 10);
  const wire = new MeshStandardMaterial({ map: mesh, transparent: true, opacity: 0.6, depthWrite: false, side: DoubleSide, roughness: 0.5, metalness: 0.4 });
  group.add(scatter(new PlaneGeometry(4.05, 2.5).rotateY(-Math.PI / 2).translate(0, 2.3, 0), wire, fences, { cell: 200, reach: 260, cast: false, small: true }));
  group.add(scatter(merge([tint(box(0.09, 3.7, 0.09, 0.05, 1.85, 2), 0x55585c), tint(box(0.07, 0.9, 0.07).rotateZ(0.7).translate(-0.22, 3.9, 2), 0x55585c), ...[1.12, 2.3, 3.5].map((y) => tint(box(0.035, 0.035, 4, 0.02, y), 0x8a8d90))]), plain, fences, { cell: 200, cast: density > 0.8, small: true }));

  // ---------------------------------------------------------------- gantries across the road
  const W = track.halfWidth + KERB_WIDTH + 5.6, frame: BufferGeometry[] = [], steel = 0x74797e;
  for (const x of [-W, W]) frame.push(tint(new CylinderGeometry(0.2, 0.26, 8.4, 10).translate(x, 3.6, 0), steel), tint(box(0.9, 0.5, 0.9, x, 0.1), 0x8c8880));
  for (const [y, z] of [[7.0, -0.35], [7.0, 0.35], [7.8, -0.35], [7.8, 0.35]]) frame.push(tint(box(W * 2, 0.11, 0.11, 0, y, z), steel));
  for (let i = -12; i <= 12; i++) for (const z of [-0.35, 0.35]) frame.push(tint(box(0.06, 1.05, 0.06).rotateZ(i % 2 ? 0.85 : -0.85).translate((i / 12.5) * W, 7.4, z), steel));
  const portal = merge(frame);
  [track.controlS[24] + 40, track.controlS[6] + 10, track.controlS[27] + 60].forEach((s, k) => {
    const g = new Group(), truss = new Mesh(portal, plain), face = new Mesh(new PlaneGeometry(10.4, 3.2).rotateY(Math.PI).translate(0, 7.6, -0.5), new MeshStandardMaterial({ map: boardMap(k), roughness: 0.6, envMapIntensity: 0.6 }));
    const back = new Mesh(box(10.4, 3.2, 0.08, 0, 7.6, -0.44), new MeshStandardMaterial({ color: 0x6d7175, roughness: 0.5, metalness: 0.5 }));
    truss.castShadow = truss.receiveShadow = back.castShadow = true;
    g.add(truss, face, back); track.pointAt(s, 0, g.position); g.rotation.y = track.headingAt(s);
    group.add(g);
  });

  // ---------------------------------------------------------------- traffic signs ahead of bends
  const signs: Placement[] = [];
  for (let s = 60; s < track.length; s += 95 + rng() * 60) {
    if (track.inZone('tunnel', s, 30)) continue;
    const i = Math.floor(s / track.spacing), ahead = Math.abs(track.curvature[(i + Math.round(70 / track.spacing)) % track.count]);
    signs.push({ ...onEdge(s, 1, 1.1), yaw: track.headingAt(s), data: [ahead > 0.012 ? 2 + Math.floor(rng() * 2) : Math.floor(rng() * 2)] });
  }
  const signFace = extend(new MeshStandardMaterial({ map: signMap(), alphaTest: 0.5, roughness: 0.4 }), 'road signs', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float aData;').replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.x = (aData + uv.x) / ${SIGNS}.0;`);
  });
  group.add(scatter(new PlaneGeometry(0.95, 0.95).rotateY(Math.PI).translate(0, 2.75, -0.05), signFace, signs, { cell: 500, cast: false, dataSize: 1, small: true }));
  group.add(scatter(merge([tint(new CylinderGeometry(0.04, 0.04, 3.6, 6).translate(0, 1.4, 0), 0x8b8f92), tint(new CylinderGeometry(0.42, 0.42, 0.02, 14).rotateX(Math.PI / 2).translate(0, 2.72, 0), 0x6d7175)]), plain, signs, { cell: 500, cast: false, small: true }));

  // ---------------------------------------------------------------- power line over the hills
  const poles: Placement[] = [], cables: number[] = [], lines: Vector3[][] = [];
  for (let s = track.controlS[14] + 10; s < track.controlS[23]; s += 46) {
    const q = behind(s, 1, 9), near = track.project(q.x, q.z);
    if (Math.abs(near.lateral) < edge(near.s, Math.sign(near.lateral)) + 5) { lines.length = 0; continue; }
    const yaw = track.headingAt(s); poles.push({ ...q, yaw });
    const tips = [-1.1, 0, 1.1].map((x) => new Vector3(q.x + x * Math.cos(yaw), q.y + 9.35, q.z - x * Math.sin(yaw))), last = lines[lines.length - 1];
    if (last) tips.forEach((b, k) => {
      const a = last[k];
      for (let i = 0; i < 8; i++) for (const t of [i / 8, (i + 1) / 8]) cables.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 4 * 1.3 * t * (1 - t), a.z + (b.z - a.z) * t);
    });
    lines.push(tips);
  }
  group.add(scatter(merge([tint(new CylinderGeometry(0.12, 0.19, 10.2, 7).translate(0, 4.6, 0), 0x5b4a3a), tint(box(2.6, 0.14, 0.14, 0, 9.0), 0x54453a), ...[-1.1, 0, 1.1].map((x) => tint(new CylinderGeometry(0.05, 0.08, 0.3, 6).translate(x, 9.2, 0), 0x9aa6a4))]), plain, poles, { cell: 500 }));
  if (cables.length) group.add(ribbonLines(cables));
  return group;
}

/** Thin dark strips between pairs of points; plain lines would be a whole pixel wide even far away. */
function ribbonLines(ends: number[]) {
  const pos: number[] = [], w = 0.022;
  for (let i = 0; i < ends.length; i += 6) {
    const [ax, ay, az, bx, by, bz] = ends.slice(i, i + 6);
    pos.push(ax, ay - w, az, bx, by - w, bz, bx, by + w, bz, ax, ay - w, az, bx, by + w, bz, ax, ay + w, az);
  }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.computeVertexNormals();
  return new Mesh(g, new MeshStandardMaterial({ color: new Color(0x14151a), roughness: 0.7, side: DoubleSide }));
}
