import { expect, it } from 'vitest';
import { runRace } from './raceHelpers';

// One race per file, so they run at the same time on separate cores.
it('full race with a slow player', async () => {
  const { race, events, aiWalls, respawns, swaps, tilt, height } = await runRace(0.4, 0.45, 2);
  expect(race.over).toBe(true);
  const finishes = race.order.map((r) => r.finish!);
  expect(finishes).toEqual([...finishes].sort((a, b) => a - b));
  expect(race.order.map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(events.filter((e) => e.type === 'finish')).toHaveLength(8);
  expect(events.filter((e) => e.type === 'lap')).toHaveLength(16);
  expect(events.filter((e) => e.type === 'count')).toHaveLength(3);
  expect(swaps).toBeGreaterThan(5);
  expect(aiWalls).toBeLessThan(12);
  expect(respawns).toBeLessThan(3);
  expect(tilt).toBeGreaterThan(0.7);
  expect(height).toBeLessThan(1.5);
    // A slow player is not humiliated: everybody is still in reach, and somebody is behind.
    expect(race.player.position).toBeLessThan(8);
    expect(race.player.finish! - race.order[0].finish!).toBeLessThan(9);
});
