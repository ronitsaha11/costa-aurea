import { clamp } from '../core/math';
import type { Track } from '../track/Track';
import type { Vehicle } from '../vehicle/Vehicle';
import type { VehicleControls } from '../vehicle/VehicleControls';
import { VEHICLE_SPEC as SPEC } from '../vehicle/VehicleSpec';
import { cornerSpeed } from './cornerSpeed';

const SHARE = 0.86;
const BRAKING = SPEC.brakeDecel * 0.72;

/** Optional help for the player. It presses the same pedals a driver would, so it cannot make the car faster. */
export class DrivingHelp {
  autoThrottle = false;
  brakes = false;
  constructor(private readonly track: Track) {}

  apply(car: Vehicle, c: VehicleControls) {
    if (this.autoThrottle && c.brake < 0.1) c.throttle = 1;
    // Never interferes with a drift, or with somebody who is turned round or crawling.
    if (!this.brakes || c.handbrake || car.drifting || car.speed < 14) return;
    const { track } = this, { s } = car.projection, v = car.speed;
    if (car.forward.x * track.valueAt(track.tx, s) + car.forward.z * track.valueAt(track.tz, s) < 0.5) return;
    const limit = cornerSpeed((d) => Math.abs(track.valueAt(track.curvature, s + d)), v, SHARE, BRAKING, 6, 200);
    if (v < limit) return;
    c.throttle = 0;
    c.nitro = false;
    c.brake = Math.max(c.brake, clamp((v - limit) / 7, 0, 1));
  }
}
