import { Vector3 } from 'three';
import { clamp } from '../core/math';
import type { Track } from '../track/Track';
import type { Vehicle } from '../vehicle/Vehicle';
import { neutralControls, type VehicleControls } from '../vehicle/VehicleControls';
import { gripAt, VEHICLE_SPEC as SPEC } from '../vehicle/VehicleSpec';
import { cornerSpeed } from './cornerSpeed';

/**
 * Follows a lateral line at a corner-limited speed using ordinary controls (no cheating).
 * Used by the automated driving tests and the development tools.
 */
export class AutoDriver {
  readonly controls: VehicleControls = neutralControls();
  private readonly target = new Vector3();

  constructor(private readonly track: Track, public skill = 0.85, public line = 0) {}

  update(car: Vehicle): VehicleControls {
    const { track, controls } = this;
    const v = Math.max(car.speed, 0), s = car.projection.s;
    track.pointAt(s + 9 + v * 0.42, this.line, this.target);
    const dx = this.target.x - car.position.x, dz = this.target.z - car.position.z;
    const ahead = dx * car.forward.x + dz * car.forward.z, side = dx * car.right.x + dz * car.right.z;
    // Pure pursuit: curvature of the arc through the target, expressed as a share of available grip.
    const curvature = (2 * side) / (ahead * ahead + side * side);
    controls.steer = clamp((curvature * Math.max(v * v, 100)) / gripAt(v), -1, 1);

    const limit = cornerSpeed((d) => Math.abs(track.valueAt(track.curvature, s + d)), v, this.skill, SPEC.brakeDecel * 0.7, 6, 200);
    controls.throttle = v < limit ? 1 : 0;
    controls.brake = v > limit + 2 ? clamp((v - limit) / 8, 0, 1) : 0;
    return controls;
  }
}
