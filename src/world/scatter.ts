import { BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, type Material, Matrix4, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface Placement { x: number; y: number; z: number; yaw?: number; scale?: number | [number, number, number]; color?: Color; data?: number[] }

/** Groups of small things that are left out when the player is too far away to make them out. */
const details: { mesh: InstancedMesh; reach: number }[] = [];
export function showDetails(at: Vector3) {
  for (const { mesh, reach } of details) { const { center, radius } = mesh.boundingSphere!; mesh.visible = at.distanceToSquared(center) < (reach + radius) ** 2; }
}

/** Layer for things too small to be worth drawing in the car's reflections. */
export const SMALL = 1;
/** Layers only the sun's shadow cameras see: casters in small groups for the sharp maps near the car, in large ones for the far map. */
export const SHADE_NEAR = 3, SHADE_FAR = 4;
const SHADE_CELL = 60;

/** Instances grouped into map cells, so everything behind the camera is culled cheaply. With `cast: 'far'` they only show in the far shadow map. */
export function scatter(geometry: BufferGeometry, material: Material, items: Placement[], opts: { cast?: boolean | 'far'; cell?: number; dataSize?: number; small?: boolean; /** Metres from which it can be seen; always, if left out. */ reach?: number } = {}) {
  const group = new Group(), cast = opts.cast ?? true;
  const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), s = new Vector3(), p = new Vector3();
  const place = (mesh: InstancedMesh, list: Placement[]) => {
    list.forEach((it, i) => {
      const sc = it.scale ?? 1;
      if (typeof sc === 'number') s.setScalar(sc); else s.set(...sc);
      mesh.setMatrixAt(i, m.compose(p.set(it.x, it.y, it.z), q.setFromAxisAngle(up, it.yaw ?? 0), s));
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  // The sharpest map covers a few metres around the car. Small groups of casters let it skip the rest of the block.
  if (cast === true) for (const list of inCells(items, SHADE_CELL)) {
    const mesh = new InstancedMesh(geometry, material, list.length);
    mesh.castShadow = true;
    mesh.layers.set(SHADE_NEAR);
    place(mesh, list);
  }
  for (const list of inCells(items, opts.cell ?? 220)) {
    let g = geometry;
    if (opts.dataSize) {
      g = geometry.clone();
      const data = new Float32Array(list.length * opts.dataSize);
      list.forEach((it, i) => data.set(it.data!, i * opts.dataSize!));
      g.setAttribute('aData', new InstancedBufferAttribute(data, opts.dataSize));
    }
    const mesh = new InstancedMesh(g, material, list.length);
    list.forEach((it, i) => { if (it.color) mesh.setColorAt(i, it.color); });
    mesh.receiveShadow = true;
    if (opts.small) mesh.layers.set(SMALL);
    place(mesh, list);
    if (opts.reach) details.push({ mesh, reach: opts.reach });
    // Nobody can make out the shadow of a balcony from two hundred metres.
    if (!cast || opts.small) continue;
    const far = new InstancedMesh(geometry, material, list.length);
    far.instanceMatrix = mesh.instanceMatrix;
    far.boundingSphere = mesh.boundingSphere;
    far.castShadow = true;
    far.layers.set(SHADE_FAR);
    group.add(far);
  }
  return group;
}

function inCells(items: Placement[], size: number) {
  const cells = new Map<string, Placement[]>();
  for (const it of items) {
    const key = `${Math.floor(it.x / size)},${Math.floor(it.z / size)}`;
    (cells.get(key) ?? cells.set(key, []).get(key)!).push(it);
  }
  return cells.values();
}

/** Paints a whole geometry one vertex colour, optionally shaded from bottom to top. */
export function tint(g: BufferGeometry, color: Color | number, bottom = 1, top = 1) {
  const c = color instanceof Color ? color : new Color(color);
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!, pos = g.getAttribute('position');
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = bottom + (top - bottom) * ((pos.getY(i) - min.y) / Math.max(max.y - min.y, 1e-5));
    out.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(out, 3));
  return g;
}

export function merge(parts: BufferGeometry[]) {
  const flat = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    if (!g.getAttribute('uv')) g.setAttribute('uv', new BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    return g;
  });
  return mergeGeometries(flat)!;
}
