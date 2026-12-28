import { beforeAll, describe, expect, it } from 'vitest';
import { neutralControls } from '../src/vehicle/VehicleControls';
import type { Vehicle } from '../src/vehicle/Vehicle';
import { createRace } from './raceHelpers';
import { FIXED_DT } from './helpers';

let rig: Awaited<ReturnType<typeof createRace>>, a: Vehicle, b: Vehicle;
beforeAll(async () => { rig = await createRace(); rig.race.start({ rivals: 1, laps: 3, countdown: 0 }); [a, b] = rig.race.racers.map((r) => r.car); });
const keys = (o = {}) => ({ ...neutralControls(), ...o });
const run = (seconds: number, ca = keys(), cb = keys(), each = () => {}) => {
  for (let t = 0; t < seconds; t += FIXED_DT) { a.preStep(ca); b.preStep(cb); rig.physics.step(); a.postStep(); b.postStep(); each(); }
};

describe('car against car', () => {
  it('a rear-end hit shares the speed and leaves both pointing forward', () => {
    const { track } = rig;
    a.placeAt(track.startS + 60, 0, 60); b.placeAt(track.startS + 70, 0.4, 40);
    let hit = 0;
    run(1.5, keys({ throttle: 1 }), keys({ throttle: 1 }), () => (hit = Math.max(hit, a.impact)));
    console.log(`rear-end: impact ${hit.toFixed(1)}, now ${a.speed.toFixed(0)} and ${b.speed.toFixed(0)} m/s`);
    expect(hit).toBeGreaterThan(5);
    for (const c of [a, b]) {
      expect(c.speed).toBeGreaterThan(42);
      expect(c.up.y).toBeGreaterThan(0.97);
      expect(Math.abs(Math.atan2(c.forward.x, c.forward.z) - track.headingAt(c.projection.s))).toBeLessThan(0.35);
    }
  });

  it('leaning on another car pushes it aside without climbing over it', () => {
    const { track } = rig;
    a.placeAt(track.startS + 60, -2, 50); b.placeAt(track.startS + 60, 1, 50);
    let touched = false, high = 0;
    run(1.2, keys({ throttle: 1, steer: 1 }), keys({ throttle: 1 }), () => {
      touched ||= a.touchingCar;
      for (const c of [a, b]) high = Math.max(high, c.position.y - track.heightAt(c.projection));
    });
    expect(touched).toBe(true);
    expect(b.projection.lateral).toBeGreaterThan(1.5);
    expect(high).toBeLessThan(0.9);
    expect(b.projection.lateral - a.projection.lateral).toBeGreaterThan(1.7);
  });

  it('a car hit from another car still knows it is not against a barrier', () => {
    const { track } = rig;
    a.placeAt(track.startS + 60, 0, 50); b.placeAt(track.startS + 66, 0, 40);
    let barrier = false, car = false;
    run(0.8, keys({ throttle: 1 }), keys(), () => { barrier ||= a.touchingBarrier; car ||= a.touchingCar; });
    expect(car).toBe(true);
    expect(barrier).toBe(false);
  });

  it('a reset never lands on another car', () => {
    const { track } = rig;
    b.placeAt(track.startS + 200, 0, 0); a.placeAt(track.startS + 201, 0.5, 0);
    a.respawn();
    const gap = Math.abs(a.projection.s - b.projection.s), side = Math.abs(a.projection.lateral - b.projection.lateral);
    expect(gap > 6 || side > 2.4).toBe(true);
  });

  it('cars hold still on the grid however hard the player revs', () => {
    const { race } = rig;
    race.start({ rivals: 7, laps: 3, countdown: 3 });
    const from = race.player.car.position.clone();
    while (race.clock < -0.05) race.step(keys({ throttle: 1, nitro: true, steer: 1 }));
    expect(race.player.car.position.distanceTo(from)).toBeLessThan(0.15);
    for (let i = 0; i < 120; i++) race.step(keys({ throttle: 1 }));
    expect(race.player.car.speed).toBeGreaterThan(8);
    expect(race.player.position).toBeGreaterThan(1);
  });
});
