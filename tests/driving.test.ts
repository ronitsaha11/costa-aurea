import { beforeAll, describe, expect, it } from 'vitest';
import { neutralControls } from '../src/vehicle/VehicleControls';
import { createRig, FIXED_DT } from './helpers';

const KMH = 3.6;
type Rig = Awaited<ReturnType<typeof createRig>>;
const drive = (o: Partial<ReturnType<typeof neutralControls>>) => ({ ...neutralControls(), ...o });
let rig: Rig;
beforeAll(async () => { rig = await createRig(); });

/** Lateral-hold steering for straight-line tests. */
const straight = (r: Rig, throttle: number, o = {}) => ({ ...r.driver.update(r.car), throttle, brake: 0, ...o });

/** Places the car rolling at `speed`, turned `degreesRight` away from the track direction. */
function launch({ car, track }: Rig, lateral: number, speed: number, degreesRight: number) {
  car.placeAt(track.startS + 80, lateral, speed);
  const half = (-degreesRight * Math.PI) / 360;
  car.rotation.premultiply(car.rotation.clone().set(0, Math.sin(half), 0, Math.cos(half)));
  car.velocity.set(0, 0, speed).applyQuaternion(car.rotation);
  car.body.setRotation(car.rotation, true);
  car.body.setLinvel(car.velocity, true);
}

describe('driving', () => {
  it('settles at ride height without bouncing', () => {
    const { car, track, run } = rig;
    car.placeAt(track.startS);
    run(2, neutralControls());
    const h = car.position.y - track.heightAt(car.projection);
    expect(Math.abs(h - 0.43)).toBeLessThan(0.03);
    expect(car.velocity.length()).toBeLessThan(0.3);
  });

  it('accelerates like a hypercar and brakes hard', () => {
    const { car, track, step } = rig;
    car.placeAt(track.startS);
    let t = 0, t100 = 0, t200 = 0;
    while (t < 12 && !t200) {
      step(straight(rig, 1)); t += FIXED_DT;
      if (!t100 && car.speed * KMH > 100) t100 = t;
      if (car.speed * KMH > 200) t200 = t;
    }
    console.log(`0-100 ${t100.toFixed(2)}s  0-200 ${t200.toFixed(2)}s`);
    expect(t100).toBeGreaterThan(1.8); expect(t100).toBeLessThan(3);
    expect(t200).toBeLessThan(7);
    let tb = 0;
    while (car.speed > 1 && tb < 6) { step(drive({ brake: 1 })); tb += FIXED_DT; }
    console.log(`200-0 ${tb.toFixed(2)}s`);
    expect(tb).toBeLessThan(3.2);
  });

  it('reverses after stopping', () => {
    const { car, track, run } = rig;
    car.placeAt(track.startS);
    run(3, drive({ brake: 1 }));
    expect(car.speed).toBeLessThan(-6);
  });

  it('steers right for positive input, symmetrically', () => {
    const { car, track, run } = rig;
    const yawAfter = (steer: number) => {
      car.placeAt(track.startS + 60, 0, 25);
      const f0 = car.forward.clone();
      run(0.7, drive({ steer, throttle: 0.5 }));
      return Math.asin(f0.x * car.forward.z - f0.z * car.forward.x);
    };
    const r = yawAfter(1), l = yawAfter(-1);
    expect(r).toBeGreaterThan(0.2);
    expect(Math.abs(r + l)).toBeLessThan(0.03);
  });

  it('holds a controllable drift, fills nitro, and recovers with speed', () => {
    const { car, run } = rig;
    launch(rig, 2, 38, -26);
    car.nitro = 0;
    run(0.25, drive({ steer: 1, throttle: 1, handbrake: true }));
    expect(car.drifting).toBe(true);
    let peak = 0;
    run(0.45, drive({ steer: 0.5, throttle: 1 }), () => (peak = Math.max(peak, car.slipAngle)));
    console.log(`drift angle ${(peak * 57.3).toFixed(0)}deg  speed ${(car.speed * KMH).toFixed(0)}  nitro ${car.nitro.toFixed(2)}`);
    expect(peak).toBeGreaterThan(0.35); expect(peak).toBeLessThan(1.05);
    expect(car.nitro).toBeGreaterThan(0.05);
    const before = car.velocity.length();
    let hits = 0;
    run(0.7, drive({ steer: -0.5, throttle: 1 }), () => { if (car.impact > 0.5) hits++; });
    expect(hits).toBe(0); // otherwise this would measure a wall, not the recovery
    expect(car.drifting).toBe(false);
    expect(Math.abs(car.slipAngle)).toBeLessThan(0.2);
    expect(car.velocity.length()).toBeGreaterThan(before * 0.85);
  });

  it('nitro raises acceleration and drains', () => {
    const { car, track, run } = rig;
    const gain = (nitro: boolean) => {
      car.placeAt(track.startS, 0, 50); car.nitro = 1;
      run(1.5, straight(rig, 1, { nitro }));
      return car.speed;
    };
    const plain = gain(false), boosted = gain(true);
    expect(boosted - plain).toBeGreaterThan(8);
    expect(car.nitro).toBeLessThan(0.7);
  });
});

describe('collisions', () => {
  it.each([[8, 30], [20, 45], [35, 60], [70, 80]])('survives a barrier at %i degrees and %i m/s', (deg, speed) => {
    const { car, track, run } = rig;
    for (const side of [-1, 1]) {
      launch(rig, 0, speed, side * deg);
      let worst = 0, hit = 0, high = 0, point = 0;
      // The car straightens itself when left alone, so hold it into the wall until it hits.
      const controls = drive({ throttle: 1, steer: side * 0.5 });
      run(3, controls, () => {
        if (car.impact > 1) controls.steer = 0;
        worst = Math.max(worst, Math.abs(car.projection.lateral)); if (car.impact > hit) { hit = car.impact; point = Math.abs(track.project(car.impactPoint.x, car.impactPoint.z).lateral); }
        high = Math.max(high, car.position.y - track.heightAt(car.projection));
      });
      console.log(`${deg}deg ${speed}m/s side ${side}: impact ${hit.toFixed(1)} exit ${(car.speed * KMH).toFixed(0)}km/h maxLat ${worst.toFixed(1)} maxH ${high.toFixed(2)}`);
      expect(hit).toBeGreaterThan(1);
      expect(Math.abs(point - track.barrierRight[0])).toBeLessThan(0.5); // sparks appear on the wall
      expect(worst).toBeLessThan(track.halfWidth + 6.5);
      expect(high).toBeLessThan(1.5);
      expect(car.up.y).toBeGreaterThan(0.9);
      if (deg < 30) expect(car.speed).toBeGreaterThan(speed * 0.6);
    }
  });
});
