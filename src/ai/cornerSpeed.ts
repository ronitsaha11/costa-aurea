import { VEHICLE_SPEC as SPEC } from '../vehicle/VehicleSpec';

/**
 * The most a car can be doing now and still slow down for every bend within braking distance.
 * `bendAt` gives the bend in 1/m a distance ahead; `share` is how much of the grip to use.
 */
export function cornerSpeed(bendAt: (ahead: number) => number, speed: number, share: number, braking: number, step: number, limit: number) {
  const grip = SPEC.gripAccel * share, aero = SPEC.gripAero * share;
  for (let d = 0; d < 20 + (speed * speed) / (2 * braking); d += step) {
    // Speed at which the bend needs exactly this share of the grip there is at that speed.
    const corner = Math.sqrt(grip / Math.max(bendAt(d) - aero, 1e-4));
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * braking * d));
  }
  return limit;
}
