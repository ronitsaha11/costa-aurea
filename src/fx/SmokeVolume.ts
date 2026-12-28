import { Data3DTexture, LinearFilter, RGFormat, UnsignedByteType, Vector3 } from 'three';

export interface Puff { life: number; size: number; grow: number; density: number; /** Brown dust instead of white tyre smoke. */ dust?: boolean; rise?: number }

/**
 * Smoke and dust as a real volume: puffs drift through the world and are summed into a small 3D density
 * grid that travels with the player. Volumetrics marches rays through the grid, so clouds from several
 * cars merge, shade themselves and wrap around the bodywork.
 */
export class SmokeVolume {
  readonly texture: Data3DTexture;
  /** Corner and size of the grid, metres. */
  readonly origin = new Vector3();
  readonly size: Vector3;
  /** Tight box around all smoke, so rays skip empty air. */
  readonly min = new Vector3();
  readonly max = new Vector3();
  active = false;
  private readonly data: Uint8Array;
  private readonly p: Float32Array; // x y z vx vy vz
  private readonly state: { age: number; life: number; radius: number; o: Puff; turn: number }[];
  private next = 0;
  private dirty = false;

  constructor(private readonly side: number, private readonly high: number, private readonly cell: number, private readonly count: number) {
    this.data = new Uint8Array(side * side * high * 2);
    this.size = new Vector3(side, high, side).multiplyScalar(cell);
    this.p = new Float32Array(count * 6);
    this.state = Array.from({ length: count }, () => ({ age: 1, life: 1, radius: 0, o: {} as Puff, turn: 0 }));
    const t = (this.texture = new Data3DTexture(this.data, side, high, side));
    t.format = RGFormat; t.type = UnsignedByteType; t.unpackAlignment = 1;
    t.minFilter = t.magFilter = LinearFilter;
    t.needsUpdate = true;
  }

  emit(at: Vector3, vx: number, vy: number, vz: number, o: Puff) {
    const i = this.next;
    this.next = (i + 1) % this.count;
    this.p.set([at.x, at.y, at.z, vx, vy, vz], i * 6);
    this.state[i] = { age: 0, life: o.life, radius: o.size, o, turn: Math.random() * 6.28 };
  }

  clear() { for (const s of this.state) s.age = 1; }

  update(dt: number, focus: Vector3, ground: number) {
    const { side, high, cell, data, p, origin, min, max } = this;
    if (this.dirty) data.fill(0);
    const snap = (v: number, n: number) => (Math.round(v / cell) - n / 2) * cell;
    origin.set(snap(focus.x, side), (Math.round(ground / cell) - 1) * cell, snap(focus.z, side));
    min.setScalar(Infinity); max.setScalar(-Infinity);
    let any = false;
    for (let n = 0; n < this.count; n++) {
      const s = this.state[n];
      if (s.age >= 1) continue;
      const k = n * 6, drag = Math.exp(-1.7 * dt);
      s.age += dt / s.life;
      s.radius += s.o.grow * dt * (1 - s.age * 0.65);
      // Rolls and shears a little as it thins out.
      const swirl = s.turn + s.age * 5;
      p[k + 3] = p[k + 3] * drag + Math.cos(swirl) * 1.1 * dt; p[k + 5] = p[k + 5] * drag + Math.sin(swirl) * 1.1 * dt;
      p[k + 4] = p[k + 4] * drag + (s.o.rise ?? 0.9) * dt;
      p[k] += p[k + 3] * dt; p[k + 1] += p[k + 4] * dt; p[k + 2] += p[k + 5] * dt;
      if (s.age >= 1) continue;

      const r = s.radius, x = p[k], y = p[k + 1], z = p[k + 2], fx = (x - origin.x) / cell - 0.5, fy = (y - origin.y) / cell - 0.5, fz = (z - origin.z) / cell - 0.5, fr = Math.max(r / cell, 0.9);
      const x0 = Math.max(1, Math.ceil(fx - fr)), x1 = Math.min(side - 2, Math.floor(fx + fr));
      const y0 = Math.max(0, Math.ceil(fy - fr)), y1 = Math.min(high - 2, Math.floor(fy + fr));
      const z0 = Math.max(1, Math.ceil(fz - fr)), z1 = Math.min(side - 2, Math.floor(fz + fr));
      if (x0 > x1 || y0 > y1 || z0 > z1) continue;
      any = true;
      min.set(Math.min(min.x, x - r), Math.min(min.y, y - r), Math.min(min.z, z - r));
      max.set(Math.max(max.x, x + r), Math.max(max.y, y + r), Math.max(max.z, z + r));
      const strength = s.o.density * 255 * Math.min(1, s.age * 14) * (1 - s.age) ** 1.3, channel = s.o.dust ? 1 : 0, inv = 1 / (fr * fr);
      for (let c = z0; c <= z1; c++) for (let b = y0; b <= y1; b++) {
        const e = (c - fz) ** 2 + (b - fy) ** 2;
        let i = ((c * high + b) * side + x0) * 2 + channel;
        for (let a = x0; a <= x1; a++, i += 2) {
          const w = 1 - (e + (a - fx) ** 2) * inv;
          if (w > 0) data[i] = Math.min(255, data[i] + strength * w * w);
        }
      }
    }
    this.active = any;
    if (any || this.dirty) this.texture.needsUpdate = true;
    this.dirty = any;
    if (!any) return;
    min.max(origin); max.min(this.top.copy(origin).add(this.size));
  }
  private readonly top = new Vector3();
}
