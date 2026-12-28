import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math';
import type { Vehicle } from '../vehicle/Vehicle';
import { STATE_SIZE } from './protocol';

const BRAKING = 1, DRIFTING = 2, NITRO = 4, LOCKED = 8;
/** Guess at most this far ahead of the last news, in seconds. */
const REACH = 0.45;
/** After this long without news a car can be driven through, so a frozen friend blocks nobody. */
const STALE = 1.2;
const UP = new Vector3(0, 1, 0);

/** Where a car should be now, and what it is doing. */
export interface Goal {
  position: Vector3; rotation: Quaternion; velocity: Vector3; yawRate: number;
  steer: number; throttle: number; braking: boolean; drifting: boolean; nitro: boolean; locked: boolean;
}

const round = (v: number, k = 1000) => Math.round(v * k) / k;

/** This player's own car, as the others need it. `clock` is the race clock, which everybody shares. */
export function packCar(car: Vehicle, clock: number, progress: number): number[] {
  const { position: p, rotation: q, velocity: v } = car;
  const flags = (car.braking ? BRAKING : 0) | (car.drifting ? DRIFTING : 0) | (car.nitroActive ? NITRO : 0) | (car.wheels[2].slip >= 0.8 && !car.drifting ? LOCKED : 0);
  return [round(clock), round(p.x), round(p.y), round(p.z), round(q.x, 1e5), round(q.y, 1e5), round(q.z, 1e5), round(q.w, 1e5),
    round(v.x), round(v.y), round(v.z), round(car.body.angvel().y), round(car.steer), round(car.throttle), flags, round(progress, 100)];
}

/**
 * A friend's car. News of it is always a little old, so it is carried forward along the curve it was
 * driving to the present moment. Cars side by side are then side by side on both screens.
 */
export class RemoteCar {
  private news: number[] | null = null;
  private readonly goal: Goal = { position: new Vector3(), rotation: new Quaternion(), velocity: new Vector3(), yawRate: 0, steer: 0, throttle: 0, braking: false, drifting: false, nitro: false, locked: false };
  private readonly turn = new Quaternion();
  private readonly path = new Vector3();

  receive(state: number[]) {
    if (state.length !== STATE_SIZE || (this.news && state[0] <= this.news[0])) return;
    this.news = state;
  }

  /** Null until the first news arrives. */
  at(clock: number): Goal | null {
    if (!this.news) return null;
    const [t, x, y, z, qx, qy, qz, qw, vx, vy, vz, yawRate, steer, throttle, flags] = this.news, { goal } = this, age = this.age(clock);
    // Guessing stops at REACH, and so does the car.
    const moving = clock - t < REACH + 0.25;
    goal.velocity.set(vx, vy, vz);
    this.path.copy(goal.velocity).applyAxisAngle(UP, yawRate * age / 2);
    goal.position.set(x, y, z).addScaledVector(this.path, age);
    goal.velocity.applyAxisAngle(UP, yawRate * age).multiplyScalar(moving ? 1 : 0);
    goal.rotation.set(qx, qy, qz, qw).normalize().premultiply(this.turn.setFromAxisAngle(UP, yawRate * age));
    goal.yawRate = moving ? yawRate : 0;
    goal.steer = steer; goal.throttle = moving ? throttle : 0;
    goal.braking = (flags & BRAKING) > 0; goal.drifting = moving && (flags & DRIFTING) > 0;
    goal.nitro = moving && (flags & NITRO) > 0; goal.locked = (flags & LOCKED) > 0;
    return goal;
  }

  /** Metres covered since the start line. */
  progress(clock: number) {
    if (!this.news) return null;
    return this.news[15] + Math.hypot(this.news[8], this.news[10]) * this.age(clock);
  }

  stale(clock: number) { return !!this.news && clock - this.news[0] > STALE; }

  private age(clock: number) { return clamp(clock - this.news![0], 0, REACH); }
}
