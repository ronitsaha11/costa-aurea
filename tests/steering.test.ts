import { beforeAll, describe, expect, it } from 'vitest';
import { neutralControls } from '../src/vehicle/VehicleControls';
import { createRig, FIXED_DT } from './helpers';
import { KeyboardDriver } from './KeyboardDriver';

let rig: Awaited<ReturnType<typeof createRig>>;
beforeAll(async () => { rig = await createRig(); });
const keys = (steer: number) => ({ ...neutralControls(), steer, throttle: 1 });
const DEG = 180 / Math.PI;

/** Angle between the nose and the road in degrees, positive to the right. */
const toRoad = () => {
  const { car, track } = rig, d = track.headingAt(car.projection.s) - Math.atan2(car.forward.x, car.forward.z);
  return Math.atan2(Math.sin(d), Math.cos(d)) * DEG;
};

describe('steering by hand', () => {
  it.each([15, 30, 50, 70, 85])('answers a held key promptly at %i m/s', (speed) => {
    const { car, track, step } = rig;
    for (const side of [-1, 1]) {
      car.placeAt(track.startS + 60, 0, speed);
      let t = 0;
      while (t < 2 && car.projection.lateral * side < 3.5) { step(keys(side)); t += FIXED_DT; }
      console.log(`${(speed * 3.6).toFixed(0)} km/h side ${side}: one lane across in ${t.toFixed(2)}s`);
      expect(t).toBeLessThan(0.75);
    }
  });

  it.each([30, 50, 70, 85])('a quick tap at %i m/s is a small correction that settles by itself', (speed) => {
    const { car, track, run } = rig;
    car.placeAt(track.startS + 60, 0, speed);
    run(0.1, keys(1));
    run(1.4, keys(0));
    expect(car.projection.lateral).toBeGreaterThan(0.4);
    expect(car.projection.lateral).toBeLessThan(2);
    expect(Math.abs(toRoad())).toBeLessThan(1.5);
  });

  it.each([15, 40, 70])('gets off a barrier when steering away at %i m/s', (speed) => {
    const { car, track, step } = rig;
    for (const side of [-1, 1]) {
      car.placeAt(track.startS + 60, side * 10, speed);
      let touched = false;
      for (let i = 0; i < 60; i++) { step(keys(side * 0.4)); touched ||= car.touchingBarrier; }
      expect(touched).toBe(true);
      const from = Math.abs(car.projection.lateral);
      let t = 0;
      while (t < 2 && Math.abs(car.projection.lateral) > from - 1) { step(keys(-side)); t += FIXED_DT; }
      console.log(`${speed} m/s side ${side}: 1 m clear of the wall in ${t.toFixed(2)}s`);
      expect(t).toBeLessThan(0.65);
    }
  });

  it('does not drive itself', () => {
    const { car, track, step } = rig;
    car.placeAt(track.startS);
    let t = 0;
    while (t < 60 && !car.touchingBarrier) { step(keys(0)); t += FIXED_DT; }
    expect(t).toBeLessThan(30);
  });

  it.each([[0.18, 0.7], [0.25, 0.7], [0.25, 0.95], [0.35, 0.7], [0.4, 0.6]])('a casual keyboard player (%f s reactions) laps without crashing', (reaction, courage) => {
    const { car, track, step } = rig;
    const player = new KeyboardDriver(track, reaction, courage);
    car.placeAt(track.startS);
    let hits = 0, off = 0, t = 0, travelled = 0, last = car.projection.s;
    while (t < 150 && travelled < track.length) {
      step(player.update(car)); t += FIXED_DT;
      if (car.impact > 1) hits++;
      if (Math.abs(car.projection.lateral) > track.halfWidth) off += FIXED_DT;
      let ds = car.projection.s - last;
      if (ds < -track.length / 2) ds += track.length;
      if (ds > track.length / 2) ds -= track.length;
      travelled += ds; last = car.projection.s;
    }
    console.log(`keyboard, ${reaction}s reactions: lap ${t.toFixed(1)}s hits ${hits} off road ${off.toFixed(1)}s`);
    expect(travelled).toBeGreaterThanOrEqual(track.length);
    expect(hits).toBe(0);
    expect(off).toBeLessThan(3);
  });

  it('a casual player who drifts through every bend mostly stays off the walls', () => {
    const { car, track, step } = rig;
    let hits = 0, drifting = 0, laps = 0;
    for (const reaction of [0.18, 0.24, 0.3]) for (const courage of [0.68, 0.8]) {
      const player = new KeyboardDriver(track, reaction, courage);
      car.placeAt(track.startS);
      let t = 0, travelled = 0, last = car.projection.s, held = 0, lastHit = -9;
      while (t < 120 && travelled < track.length) {
        const c = player.update(car);
        held = c.steer ? held + FIXED_DT : 0;
        const bend = Math.abs(track.valueAt(track.curvature, car.projection.s + car.speed * 0.3)) > 0.006;
        step({ ...c, handbrake: bend && held > 0.25 && held < 0.5 }); t += FIXED_DT;
        if (car.drifting) drifting += FIXED_DT;
        if (car.impact > 1) { if (t - lastHit > 0.7) hits++; lastHit = t; }
        let ds = car.projection.s - last;
        if (ds < -track.length / 2) ds += track.length;
        if (ds > track.length / 2) ds -= track.length;
        travelled += ds; last = car.projection.s;
      }
      laps++;
    }
    console.log(`drifting player: ${(hits / laps).toFixed(1)} wall hits and ${(drifting / laps).toFixed(1)}s of drift per lap`);
    expect(drifting / laps).toBeGreaterThan(4);
    // Single laps vary a lot; without the drift guide this average is about 4 to 5.
    expect(hits / laps).toBeLessThan(3.5);
  });
});
