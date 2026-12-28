import { expect, it } from 'vitest';
import { createRig, FIXED_DT } from './helpers';

it('autopilot completes clean laps on every racing line', async () => {
  for (const line of [-4, 0, 4]) {
    const { car, track, step, driver } = await createRig();
    driver.line = line;
    let travelled = 0, last = car.projection.s, t = 0, top = 0, slow = Infinity, hits = 0, air = 0, lap = 0;
    while (t < 200 && !lap) {
      step(driver.update(car));
      let ds = car.projection.s - last;
      if (ds < -track.length / 2) ds += track.length;
      if (ds > track.length / 2) ds -= track.length;
      travelled += ds; last = car.projection.s; t += FIXED_DT;
      top = Math.max(top, car.speed);
      if (t > 5) slow = Math.min(slow, car.speed);
      if (car.impact > 1) hits++;
      if (!car.grounded) air += FIXED_DT;
      if (travelled >= track.length) lap = t;
    }
    console.log(`line ${line}: lap ${lap.toFixed(1)}s top ${(top * 3.6).toFixed(0)} slowest ${(slow * 3.6).toFixed(0)} hits ${hits} air ${air.toFixed(2)}s`);
    expect(lap).toBeGreaterThan(40);
    expect(hits).toBe(0);
    expect(air).toBeLessThan(1);
  }
});
