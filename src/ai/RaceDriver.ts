import { Vector3 } from 'three';
import { approach, clamp, clamp01, lerp, mod } from '../core/math';
import { FIXED_DT } from '../physics/PhysicsWorld';
import type { Track } from '../track/Track';
import type { Vehicle } from '../vehicle/Vehicle';
import { neutralControls, type VehicleControls } from '../vehicle/VehicleControls';
import { gripAt, VEHICLE_SPEC as SPEC } from '../vehicle/VehicleSpec';
import { cornerSpeed } from './cornerSpeed';
import type { RacingLine } from './RacingLine';

const PLAN_INTERVAL = 0.1;
const LANE_STEP = 1.1;
const CAR_LENGTH = 4.7;
/** Sideways distance between car centres that counts as a clean pass. */
const CLEAR = 2.55;

/**
 * An opponent. It drives the same car through the same controls as the player; being faster or slower
 * comes only from how late it brakes, how close to the grip limit it corners and how much throttle it uses.
 */
export class RaceDriver {
  readonly controls: VehicleControls = neutralControls();
  /** 0..1 how hard this driver is trying right now; set by the race. */
  effort = 0.8;
  /** Metres left or right of the racing line this driver has moved to, usually to pass. */
  private shift = 0;
  private wantedShift = 0;
  private planIn: number;
  /** Seconds left of a misjudged corner, and until the next one. */
  private lapse = 0;
  private nextLapse: number;
  private boosting = false;
  /** Corner speed limit ahead, refreshed a few times per tenth of a second. */
  private corners = 0;
  private lookIn = 0;
  private readonly target = new Vector3();

  constructor(private readonly track: Track, private readonly line: RacingLine, private readonly random: () => number, private readonly habit = 0) {
    this.planIn = random() * PLAN_INTERVAL;
    this.nextLapse = 12 + random() * 40;
  }

  /** Start from where the car is, instead of darting to the racing line. */
  reset(car: Vehicle) {
    this.shift = this.wantedShift = car.projection.lateral - this.line.lateralAt(car.projection.s);
    this.lapse = 0;
    this.boosting = false;
    this.lookIn = 0;
  }

  update(car: Vehicle, traffic: readonly { car: Vehicle }[]): VehicleControls {
    const { track, line, controls } = this;
    const v = Math.max(car.speed, 0), s = car.projection.s, lateral = car.projection.lateral;
    this.planIn -= FIXED_DT;
    if (this.planIn <= 0) { this.planIn += PLAN_INTERVAL; this.plan(car, traffic); }
    this.shift = approach(this.shift, this.wantedShift, (2.5 + v * 0.05) * FIXED_DT);

    this.nextLapse -= FIXED_DT; this.lapse -= FIXED_DT;
    if (this.nextLapse <= 0) { this.lapse = 2.2; this.nextLapse = 25 + this.random() * 45; }

    const look = 8 + v * 0.4, edge = track.halfWidth - 1.4;
    track.pointAt(s + look, clamp(line.lateralAt(s + look) + this.shift, -edge, edge), this.target);
    const dx = this.target.x - car.position.x, dz = this.target.z - car.position.z;
    const ahead = dx * car.forward.x + dz * car.forward.z, side = dx * car.right.x + dz * car.right.z;
    controls.steer = clamp(((2 * side) / (ahead * ahead + side * side)) * Math.max(v * v, 100) / gripAt(v), -1, 1);

    if (--this.lookIn <= 0) { this.lookIn = 4; this.corners = this.cornerSpeed(s, v, lateral); }
    let limit = this.corners;
    const open = limit > v + 14;
    for (const other of traffic) {
      if (other.car === car) continue;
      const gap = this.gap(car, other.car) - CAR_LENGTH;
      if (gap < -1 || gap > 60 || Math.abs(other.car.projection.lateral - lateral) > 2.1) continue;
      limit = Math.min(limit, Math.max(other.car.speed, 4) + Math.sqrt(2 * 9 * Math.max(gap - 1.2, 0)));
    }
    controls.throttle = v < limit ? 1 : 0;
    controls.brake = v > limit + 1.5 ? clamp((v - limit) / 7, 0, 1) : 0;
    if (this.boosting) this.boosting = car.nitro > 0.06 && open && this.effort > 0.25;
    else this.boosting = car.nitro > 0.5 && open && v > 25 && this.effort > 0.35 && this.random() < 0.6 * FIXED_DT;
    controls.nitro = this.boosting && controls.throttle > 0;
    return controls;
  }

  /** The most this driver dares to be doing now, given the bends within braking distance. */
  private cornerSpeed(s: number, v: number, lateral: number) {
    const { track, line } = this;
    // Off the racing line, corners are as tight as the road itself.
    const off = clamp01(Math.abs(lateral - line.lateralAt(s)) / 5);
    const share = lerp(0.26, 0.9, this.effort) * (this.lapse > 0 ? 1.2 : 1), braking = SPEC.brakeDecel * lerp(0.35, 0.75, this.effort);
    const bend = (d: number) => lerp(line.curvatureAt(s + d), Math.abs(track.valueAt(track.curvature, s + d)), off);
    return cornerSpeed(bend, v, share, braking, 9, lerp(44, 112, this.effort));
  }

  /** Metres from this car to another along the lap; negative when the other is behind. */
  private gap(car: Vehicle, other: Vehicle) {
    const { length } = this.track;
    return mod(other.projection.s - car.projection.s + length / 2, length) - length / 2;
  }

  /** Picks the cheapest lane: near the racing line, not blocked, not through somebody alongside. */
  private plan(car: Vehicle, traffic: readonly { car: Vehicle }[]) {
    const v = Math.max(car.speed, 0), reach = 16 + v * 0.9, edge = this.track.halfWidth - 1.5;
    const here = car.projection.lateral, ideal = this.line.lateralAt(car.projection.s + v * 0.5) + this.habit;
    let best = Infinity, lane = ideal;
    for (let c = -edge; c <= edge; c += LANE_STEP) {
      let cost = Math.abs(c - ideal) * 0.3 + Math.abs(c - here) * 0.12 + Math.abs(c - (ideal - this.habit) - this.wantedShift) * 0.1;
      for (const other of traffic) {
        if (other.car === car) continue;
        const gap = this.gap(car, other.car);
        if (gap < -6.5 || gap > reach) continue;
        const at = other.car.projection.lateral, apart = Math.abs(c - at);
        if (gap < 6) {
          if (apart < CLEAR) cost += 7 * (CLEAR - apart);
          if ((at - here) * (at - c) < 0 && Math.abs(at - here) > 0.8) cost += 14;
        } else if (apart < CLEAR) {
          const closing = clamp(v - other.car.speed + 4, 0, 14);
          cost += (CLEAR - apart) * closing * 0.55 * (1 - gap / reach);
        }
      }
      if (cost < best) { best = cost; lane = c; }
    }
    this.wantedShift = lane - (ideal - this.habit);
  }
}
