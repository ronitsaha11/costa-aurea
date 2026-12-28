import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import type { WheelState } from '../vehicle/Vehicle';

const HALF = 0.14, STEP = 0.35, LIFT = 0.018;

/** Rubber laid on the road: a ring buffer of quads, oldest overwritten first. */
export class SkidMarks {
  readonly mesh: Mesh;
  private cursor = 0;
  private readonly pos: BufferAttribute;
  private readonly col: BufferAttribute;
  private readonly trail: { active: boolean; at: Vector3; l: Vector3; r: Vector3; a: number }[] = [];

  constructor(private readonly segments: number) {
    const g = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(segments * 12), 3).setUsage(DynamicDrawUsage) as BufferAttribute;
    this.col = new BufferAttribute(new Float32Array(segments * 16), 4).setUsage(DynamicDrawUsage) as BufferAttribute;
    const index = new Uint32Array(segments * 6);
    for (let i = 0; i < segments; i++) index.set([0, 1, 2, 1, 3, 2].map((k) => k + i * 4), i * 6);
    g.setAttribute('position', this.pos); g.setAttribute('color', this.col); g.setIndex(new BufferAttribute(index, 1));
    this.mesh = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: 2 }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    for (let i = 0; i < 4; i++) this.trail.push({ active: false, at: new Vector3(), l: new Vector3(), r: new Vector3(), a: 0 });
  }

  update(wheels: readonly WheelState[]) {
    wheels.forEach((w, i) => {
      const t = this.trail[i];
      const strength = w.grounded && w.surface !== 'verge' ? Math.max(0, w.slip - 0.15) * 0.62 : 0;
      if (strength <= 0) { t.active = false; return; }
      const dx = w.contact.x - t.at.x, dz = w.contact.z - t.at.z, d = Math.hypot(dx, dz);
      if (!t.active || d > 6) { t.active = true; t.at.copy(w.contact); t.a = 0; t.l.copy(w.contact); t.r.copy(w.contact); return; }
      if (d < STEP) return;
      const nx = (-dz / d) * HALF, nz = (dx / d) * HALF, y = w.contact.y + LIFT;
      const l = [w.contact.x - nx, y, w.contact.z - nz], r = [w.contact.x + nx, y, w.contact.z + nz];
      if (t.a > 0 || t.l.distanceToSquared(t.r) > 0) {
        const k = this.cursor;
        this.cursor = (k + 1) % this.segments;
        this.pos.array.set([t.l.x, t.l.y, t.l.z, t.r.x, t.r.y, t.r.z, ...l, ...r], k * 12);
        this.col.array.set([0.006, 0.006, 0.007, t.a, 0.006, 0.006, 0.007, t.a, 0.006, 0.006, 0.007, strength, 0.006, 0.006, 0.007, strength], k * 16);
        this.pos.needsUpdate = this.col.needsUpdate = true;
      }
      t.l.fromArray(l); t.r.fromArray(r); t.at.copy(w.contact); t.a = strength;
    });
  }
}
