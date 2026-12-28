import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep } from '../core/math';
import type { CarView } from '../vehicle/CarView';
import type { Vehicle } from '../vehicle/Vehicle';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Third-person camera that follows where the car is going more than where it points. */
export class ChaseCamera {
  readonly camera = new PerspectiveCamera(60, 16 / 9, 0.25, 9000);
  private yaw = 0;
  private pitch = 0;
  private surge = 0;
  private boost = 0;
  private roll = 0;
  private trauma = 0;
  private lastSpeed = 0;
  private time = 0;
  /** Extra angle around the car, radians: the grid sweep and the finish shot. 0 is behind the car. */
  orbit = 0;
  /** Moves the picture right by this share of the width, to make room for a panel on the left. */
  aside = 0;
  private asideNow = 0;
  private readonly target = new Vector3();
  private readonly dir = new Vector3();

  /** 0 shakes and rumbles fully, 1 not at all, for players it bothers. */
  steadiness = 0;

  shake(amount: number) {
    this.trauma = clamp01(this.trauma + amount);
  }

  snap(car: Vehicle) {
    this.yaw = Math.atan2(car.forward.x, car.forward.z);
    this.pitch = Math.asin(car.forward.y);
    this.surge = this.boost = this.roll = this.trauma = this.orbit = this.aside = this.asideNow = 0;
    this.lastSpeed = car.speed;
  }

  update(car: Vehicle, view: CarView, aspect: number, dt: number) {
    this.time += dt;
    const speed = Math.max(car.speed, 0), fast = smoothstep(15, 92, speed);
    const heading = Math.atan2(car.forward.x, car.forward.z);
    // slipAngle > 0 means travel lies to the left of the nose, i.e. at a larger yaw.
    const course = heading + (car.speed > 4 ? car.slipAngle * 0.62 : 0) - car.steer * 0.05 * fast;
    this.yaw += wrap(course - this.yaw) * (1 - Math.exp(-lerp(5.5, 6, fast) * dt));
    this.pitch = damp(this.pitch, Math.asin(clamp(car.forward.y, -0.5, 0.5)), 4, dt);

    const accel = dt > 0 ? clamp((car.speed - this.lastSpeed) / dt, -30, 30) : 0;
    this.lastSpeed = car.speed;
    this.surge = damp(this.surge, accel, 3.2, dt);
    this.boost = damp(this.boost, car.nitroActive ? 1 : 0, car.nitroActive ? 5 : 2.4, dt);
    this.roll = damp(this.roll, car.steer * fast * 0.028 + (car.drifting ? car.driftDirection * 0.03 : 0), 4, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.7);

    // Narrow (portrait) windows need distance, not a fish-eye lens, to keep the road in view.
    const narrow = clamp01((1.5 - aspect) / 1.0);
    const distance = 5.35 + fast * 0.55 + this.surge * 0.03 + this.boost * 0.5 + narrow * 2.6;
    const height = 1.78 + narrow * 0.9 - fast * 0.12;
    const yaw = this.yaw + this.orbit, around = Math.min(Math.abs(this.orbit), 1);
    this.dir.set(Math.sin(yaw) * Math.cos(this.pitch), Math.sin(this.pitch) * Math.cos(this.orbit), Math.cos(yaw) * Math.cos(this.pitch));

    const base = this.target.copy(view.root.position);
    this.camera.position.copy(base).addScaledVector(this.dir, -distance);
    this.camera.position.y += height;
    const rumble = (fast * fast * 0.012 + this.boost * 0.016 + this.trauma * this.trauma * 0.3) * (1 - this.steadiness);
    const n = (k: number) => Math.sin(this.time * (37 + k * 11.3) + k * 2.1) * Math.sin(this.time * (23 + k * 7.7) + k);
    this.camera.position.x += n(1) * rumble; this.camera.position.y += n(2) * rumble; this.camera.position.z += n(3) * rumble;

    // Look down the road when following, and at the car itself when circling it.
    base.addScaledVector(this.dir, lerp(5.5, 0.4, around));
    base.y += lerp(1.02, 0.7, around);
    this.camera.lookAt(base);
    this.camera.rotateZ(-this.roll + n(4) * this.trauma * 0.03 * (1 - this.steadiness));
    this.asideNow = damp(this.asideNow, aspect > 1.2 ? this.aside : 0, 3, dt);
    this.lens(aspect, 56 + fast * 13 + this.boost * 9);
  }

  /** Slow showroom orbit for the title screen. */
  showcase(view: CarView, aspect: number, dt: number) {
    this.time += dt;
    const narrow = clamp01((1.5 - aspect) / 1.0);
    const a = 0.78 + Math.sin(this.time * 0.16) * 0.34, d = 6.1 + narrow * 4.5;
    // Angles are relative to the nose: front three-quarter view, on the side the evening sun lights.
    const yaw = Math.atan2(2 * (view.rotation.x * view.rotation.z + view.rotation.w * view.rotation.y), 1 - 2 * (view.rotation.x ** 2 + view.rotation.y ** 2)) - a;
    const p = view.root.position;
    this.camera.position.set(p.x + Math.sin(yaw) * d, p.y + 1.15 + Math.sin(this.time * 0.11) * 0.25, p.z + Math.cos(yaw) * d);
    // Shift the car off centre, leaving room for the menu on wide screens.
    const shift = aspect > 1.2 ? 1.25 : 0;
    this.camera.lookAt(p.x - Math.cos(yaw) * shift, p.y + 0.62 - narrow * 0.5, p.z + Math.sin(yaw) * shift);
    this.lens(aspect, 42);
  }

  /** Showroom view of a car at the origin. `angle` 0 looks at the nose; positive walks to its left. */
  inspect(angle: number, lift: number, aspect: number) {
    const narrow = clamp01((1.5 - aspect) / 1.0), d = 8.3 + narrow * 2.9;
    this.camera.position.set(Math.sin(angle) * Math.cos(lift) * d, 0.5 + Math.sin(lift) * d, Math.cos(angle) * Math.cos(lift) * d);
    this.camera.lookAt(0, 0.55, 0);
    // Beside the car list on wide screens, above it on tall ones.
    this.lens(aspect, 36, aspect > 1.2 ? clamp(0.12 + (aspect - 1.78) * 0.15, 0.08, 0.2) : 0, aspect > 1.2 ? 0.02 : 0.14);
  }

  private lens(aspect: number, fov: number, right = this.asideNow, up = 0) {
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1 ? Math.min(fov * lerp(1.22, 1, aspect), 84) : fov;
    if (right > 0.001 || up > 0.001) this.camera.setViewOffset(1, 1, -right, up, 1, 1);
    else if (this.camera.view) this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }
}
