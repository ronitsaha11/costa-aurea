import { describe, expect, it } from 'vitest';
import { DrivingHelp } from '../src/ai/DrivingHelp';
import { DEFAULTS, sanitize } from '../src/core/settings';
import { neutralControls } from '../src/vehicle/VehicleControls';
import { createRig, FIXED_DT } from './helpers';
import { KeyboardDriver } from './KeyboardDriver';

/** A player who only steers and never touches the brake, for one lap. */
async function lap(help: boolean) {
  const { track, car, step } = await createRig(), driver = new KeyboardDriver(track, 0.22, 0.7, false), aid = new DrivingHelp(track);
  aid.autoThrottle = aid.brakes = help;
  let hits = 0, time = 0, gone = 0, last = car.projection.s, touching = false;
  while (gone < track.length && time < 150) {
    const c = driver.update(car);
    if (help) c.throttle = 0;
    aid.apply(car, c);
    step(c);
    if (car.impact > 2 && !touching) hits++;
    touching = car.touchingBarrier;
    let d = car.projection.s - last;
    if (d < -track.length / 2) d += track.length;
    last = car.projection.s; gone += d; time += FIXED_DT;
  }
  return { hits, time };
}

describe('driving help', () => {
  it('gets a player who never uses the pedals round without crashing', async () => {
    const [alone, helped] = await Promise.all([lap(false), lap(true)]);
    expect(helped.hits, `helped ${JSON.stringify(helped)}, alone ${JSON.stringify(alone)}`).toBeLessThan(alone.hits);
    expect(helped.hits).toBeLessThanOrEqual(1);
    expect(helped.time).toBeLessThan(80);
  });
  it('leaves braking, reversing and drifting to the player', async () => {
    const { track, car } = await createRig(), aid = new DrivingHelp(track);
    aid.autoThrottle = true;
    const reverse = { ...neutralControls(), brake: 1 };
    aid.apply(car, reverse);
    expect(reverse.throttle).toBe(0);
    aid.brakes = true;
    car.placeAt(track.controlS[18], 0, 80);
    const drift = { ...neutralControls(), handbrake: true, steer: 1 };
    aid.apply(car, drift);
    expect(drift.brake).toBe(0);
    const normal = neutralControls();
    aid.apply(car, normal);
    expect(normal.brake).toBeGreaterThan(0.5);
  });
});

describe('settings', () => {
  it('survive old or damaged saves', () => {
    expect(sanitize(null)).toEqual(DEFAULTS);
    expect(sanitize({ music: 'loud', effects: 7, graphics: 'ultra', units: 'mph', shake: false, extra: 1 })).toEqual({ ...DEFAULTS, effects: 1, units: 'mph', shake: false });
    expect(sanitize({ music: NaN }).music).toBe(DEFAULTS.music);
  });
});
