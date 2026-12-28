import RAPIER from '@dimforge/rapier3d-compat';
import type { Track } from '../track/Track';

export const FIXED_DT = 1 / 120;

let ready: Promise<void> | null = null;
export const initPhysics = () => (ready ??= RAPIER.init());

/**
 * Rapier owns rigid bodies and body-vs-body contacts (barriers now, other cars and props later).
 * The road surface itself is not a collider: cars sample it analytically from the Track, which is
 * exact, allocation free, and has no triangle seams for a car to trip over at 350 km/h.
 */
export class PhysicsWorld {
  readonly world: RAPIER.World;

  constructor(gravity: number) {
    this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
    this.world.timestep = FIXED_DT;
  }

  addBarriers(track: Track) {
    for (const side of [-1, 1] as const) {
      const n = track.count;
      const verts = new Float32Array(n * 6);
      const index = new Uint32Array(n * 6);
      for (let i = 0; i < n; i++) {
        const offset = side < 0 ? -track.barrierLeft[i] : track.barrierRight[i];
        const x = track.x[i] - track.tz[i] * offset, z = track.z[i] + track.tx[i] * offset;
        verts.set([x, track.y[i] - 3, z, x, track.y[i] + 9, z], i * 6);
        const a = i * 2, b = ((i + 1) % n) * 2;
        // Wind triangles so both walls face the road.
        index.set(side < 0 ? [a, b, a + 1, b, b + 1, a + 1] : [a, a + 1, b, b, a + 1, b + 1], i * 6);
      }
      const desc = RAPIER.ColliderDesc.trimesh(verts, index, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
        .setFriction(0)
        .setRestitution(0.12);
      this.world.createCollider(desc);
    }
  }

  step() {
    this.world.step();
  }

  dispose() {
    this.world.free();
  }
}
