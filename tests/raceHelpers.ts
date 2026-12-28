import { FIXED_DT, initPhysics, PhysicsWorld } from '../src/physics/PhysicsWorld';
import { formatTime } from '../src/game/LapTracker';
import { Race, type RaceEvent, type Racer } from '../src/game/Race';
import { Track } from '../src/track/Track';
import { costaAurea } from '../src/track/tracks/costaAurea';
import { VEHICLE_SPEC } from '../src/vehicle/VehicleSpec';
import { KeyboardDriver } from './KeyboardDriver';

export async function createRace() {
  await initPhysics();
  const track = new Track(costaAurea), physics = new PhysicsWorld(VEHICLE_SPEC.gravity);
  physics.addBarriers(track);
  return { track, physics, race: new Race(physics, track) };
}

/** Runs a whole race with a simulated keyboard player and reports what happened. */
export async function runRace(reaction: number, courage: number, laps = 3) {
  const { track, race } = await createRace();
  const events: RaceEvent[] = [], hits = new Map<Racer, { wall: number; car: number }>();
  let respawns = 0, swaps = 0, tilt = 1, height = 0;
  race.onEvent = (e) => events.push(e);
  race.start({ rivals: 7, laps, countdown: 3.5 });
  const player = new KeyboardDriver(track, reaction, courage), seen = new Map<Racer, number>();
  for (const r of race.racers) {
    hits.set(r, { wall: 0, car: 0 });
    const respawn = r.car.respawn.bind(r.car);
    r.car.respawn = () => { respawns++; respawn(); };
  }
  let leader = race.order.slice();
  while (!race.over && race.clock < 330) {
    race.step(player.update(race.player.car));
    for (const r of race.racers) {
      tilt = Math.min(tilt, r.car.up.y);
      height = Math.max(height, r.car.position.y - track.heightAt(r.car.projection));
      if (r.car.impact < 1 || r.finish !== null) continue;
      if (race.clock - (seen.get(r) ?? -9) > 0.7) hits.get(r)![r.car.touchingBarrier ? 'wall' : 'car']++;
      seen.set(r, race.clock);
    }
    if (race.order.some((r, i) => leader[i] !== r)) { swaps++; leader = race.order.slice(); }
  }
  const aiWalls = [...hits].reduce((sum, [r, h]) => sum + (r === race.player ? 0 : h.wall), 0);
  console.log(`race, ${reaction}s reactions, courage ${courage}: ${race.order.map((r) => `${r.position} ${r.name} ${formatTime(r.finish ?? NaN)}`).join(', ')}`
    + ` | player best lap ${formatTime(race.player.laps.best)}, car contacts ${hits.get(race.player)!.car}, AI wall hits ${aiWalls}, overtakes ${swaps}, resets ${respawns}, tilt ${tilt.toFixed(2)}, height ${height.toFixed(2)}`);
  return { race, events, aiWalls, respawns, swaps, tilt, height, dt: FIXED_DT };
}
