import { describe, expect, it } from 'vitest';
import { AutoDriver } from '../src/ai/AutoDriver';
import { createRng } from '../src/core/math';
import type { Race } from '../src/game/Race';
import type { Player } from '../src/net/protocol';
import { packCar } from '../src/net/RemoteCar';
import { FIXED_DT } from '../src/physics/PhysicsWorld';
import { neutralControls } from '../src/vehicle/VehicleControls';
import { createRace } from './raceHelpers';

const GRID: Player[] = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), car: 'solenne', color: '#123456' }));

/** Several computers in one race, each with its own world, joined by a slow and uneven connection. */
async function network(count: number, delay: number, jitter: number, clockError: number, laterals: number[]) {
  const random = createRng(3), grid = GRID.slice(0, count), mail: { due: number; run(): void }[] = [];
  let now = -4;
  const nodes = await Promise.all(grid.map(async (p, i) => {
    const { race, track } = await createRace();
    race.startOnline({ grid, me: p.id, laps: 1, clock: now });
    return { id: p.id, race, track, driver: new AutoDriver(track, 0.6, laterals[i]), late: i ? clockError * (i % 2 ? 1 : -1) : 0, silent: false, sent: 0 };
  }));
  /** Messages from one player to another stay in order, like on a real connection. */
  const last = new Map<string, number>();
  const post = (from: string, to: string, run: () => void) => {
    const key = from + to, due = Math.max(last.get(key) ?? 0, now + delay + random() * jitter);
    last.set(key, due);
    mail.push({ due, run });
  };
  for (const n of nodes) n.race.onEvent = (e) => { if (e.type === 'finish') for (const o of nodes) if (o !== n) post(n.id, o.id, () => o.race.friendFinished(n.id, e.racer.finish!)); };
  const step = () => {
    now += FIXED_DT;
    for (let i = mail.length - 1; i >= 0; i--) if (mail[i].due <= now) mail.splice(i, 1)[0].run();
    for (const n of nodes) {
      n.race.keepTime(now + n.late);
      n.race.step(n.race.phase === 'racing' ? n.driver.update(n.race.player.car) : neutralControls());
      n.sent += FIXED_DT;
      if (n.sent < 1 / 20 || n.silent) continue;
      n.sent = 0;
      const state = packCar(n.race.player.car, n.race.clock, n.race.player.progress);
      for (const o of nodes) if (o !== n) post(n.id, o.id, () => o.race.hear(n.id, state));
    }
  };
  const seen = (viewer: Race, id: string) => viewer.racers.find((r) => r.remote?.id === id)!;
  return { nodes, step, seen, time: () => now };
}

describe('racing friends over the network', () => {
  // At 300 km/h a clock that is 15 ms off is already worth 1.2 m, twice that between two such players.
  it.each([
    { name: 'good clocks', clockError: 0.002, typical: 0.6, most: 1.5 },
    { name: 'poor clocks', clockError: 0.015, typical: 1.5, most: 3.2 },
  ])('shows each car where it really is, and everybody agrees on the result: $name', async ({ name, clockError, typical, most }) => {
    const { nodes, step, seen, time } = await network(3, 0.05, 0.05, clockError, [-3, 0, 3]);
    const errors: number[] = [];
    let jumps = 0, tilt = 1;
    while (nodes.some((n) => n.race.order.some((r) => r.finish === null)) && time() < 110) {
      step();
      for (const viewer of nodes) for (const n of nodes) {
        if (n === viewer) continue;
        const shown = seen(viewer.race, n.id).car, real = n.race.player.car;
        errors.push(shown.position.distanceTo(real.position));
        if (shown.position.distanceTo(shown.prevPosition) > 2) jumps++;
        tilt = Math.min(tilt, shown.up.y);
      }
    }
    errors.sort((a, b) => a - b);
    const at = (share: number) => errors[Math.floor((errors.length - 1) * share)];
    const orders = nodes.map((n) => n.race.order.map((r) => r.remote?.id ?? n.id).join(''));
    console.log(`network race, ${name}: typical error ${at(0.5).toFixed(2)} m, 95% ${at(0.95).toFixed(2)} m, worst ${at(1).toFixed(2)} m, jumps ${jumps}, tilt ${tilt.toFixed(2)}, orders ${orders.join(' ')}, finishes ${nodes.map((n) => n.race.player.finish?.toFixed(2)).join(' ')}`);
    expect(new Set(orders).size).toBe(1);
    expect(at(0.5)).toBeLessThan(typical);
    expect(at(0.95)).toBeLessThan(most);
    expect(jumps).toBe(0);
    expect(tilt).toBeGreaterThan(0.8);
  });

  it('lets cars touch without throwing either of them', async () => {
    const { nodes: [a, b], step, time } = await network(2, 0.05, 0.03, 0.01, [0, 0]);
    let touches = 0, impact = 0, height = 0, offRoad = 0;
    while (time() < 30) {
      // The second driver keeps steering into the first.
      b.driver = new AutoDriver(b.track, 0.62, b.race.racers[1].car.projection.lateral);
      step();
      for (const n of [a, b]) {
        const { car } = n.race.player;
        if (car.touchingCar) { touches++; impact = Math.max(impact, car.impact); }
        height = Math.max(height, car.position.y - n.track.heightAt(car.projection));
        offRoad = Math.max(offRoad, 1 - car.up.y);
      }
    }
    console.log(`contact: ${touches} steps touching, hardest ${impact.toFixed(1)} m/s, height ${height.toFixed(2)}, lean ${offRoad.toFixed(3)}`);
    expect(touches).toBeGreaterThan(0);
    expect(impact).toBeLessThan(15);
    expect(height).toBeLessThan(1.6);
  });

  it('makes a frozen friend harmless, and drops one who leaves', async () => {
    const { nodes: [a, b], step, seen, time } = await network(2, 0.05, 0, 0, [-3, 3]);
    while (time() < 8) step();
    b.silent = true;
    while (time() < 10) step();
    const other = seen(a.race, 'b');
    expect(other.car.collider.isSensor()).toBe(true);
    expect(Math.abs(other.car.speed)).toBeLessThan(1);
    b.silent = false;
    while (time() < 11) step();
    expect(other.car.collider.isSensor()).toBe(false);
    expect(other.car.position.distanceTo(b.race.player.car.position)).toBeLessThan(3);
    expect(a.race.keep(['a']).map((r) => r.name)).toEqual(['B']);
    expect(a.race.player.position).toBe(1);
    step();
    // A race against the computer afterwards is back to normal.
    a.race.start({ rivals: 7, laps: 3, countdown: 3 });
    expect(a.race.racers.map((r) => r.name).slice(0, 3)).toEqual(['You', 'Moreau', 'Sato']);
    expect(a.race.racers.every((r) => !r.gone && !r.remote && r.car.body.isEnabled() && !r.car.collider.isSensor())).toBe(true);
  });
});
