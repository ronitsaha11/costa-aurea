import { RaceDriver } from '../ai/RaceDriver';
import { RacingLine } from '../ai/RacingLine';
import { clamp, createRng, mod } from '../core/math';
import type { Player } from '../net/protocol';
import { RemoteCar } from '../net/RemoteCar';
import { FIXED_DT, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { Track } from '../track/Track';
import { findCar } from '../vehicle/carCatalog';
import { Vehicle } from '../vehicle/Vehicle';
import type { VehicleControls } from '../vehicle/VehicleControls';
import { type LapEvent, LapTracker } from './LapTracker';
import { RIVALS } from './roster';

export interface Racer {
  name: string;
  /** Which car model to draw. It has no effect on the race. */
  model: string;
  color: string;
  readonly car: Vehicle;
  readonly laps: LapTracker;
  readonly driver: RaceDriver;
  readonly skill: number;
  /** Metres covered since the start line; negative on the grid. */
  progress: number;
  /** 1 is first. */
  position: number;
  /** Seconds from GO to the flag, once finished. */
  finish: number | null;
  stuck: number;
  /** Set for a friend's car: who it is, and the latest news of it. */
  remote: { id: string; car: RemoteCar } | null;
  /** This friend left the race. */
  gone: boolean;
  lastS: number;
}

export interface RaceOptions { rivals: number; laps: number; countdown: number; seed?: number }
export interface OnlineOptions { /** Everybody racing, pole first. */ grid: Player[]; me: string; laps: number; clock: number }
export type RaceEvent =
  | { type: 'count'; n: number }
  | { type: 'go' }
  | { type: 'lap'; racer: Racer; lap: Extract<LapEvent, { type: 'lap' }> }
  | { type: 'finish'; racer: Racer }
  /** A friend who had finished went back to the room, and the car left the road. */
  | { type: 'parked'; racer: Racer };

const GRID_FRONT = 14, GRID_ROW = 7.5, GRID_LATERAL = 3.4;
/** The player starts this far back when racing a full field, so there are cars to catch and cars to hold off. */
const PLAYER_SLOT = 5;
/** Drivers ease off when this far ahead of the player (metres), and push when this far behind. */
const BAND = 220, EASE = 0.42, PUSH = 0.16;

/**
 * A race from grid to flag, without any rendering: runs the same in the game and in tests.
 * With no rivals and endless laps it is free driving.
 */
export class Race {
  readonly player: Racer;
  /** Everybody taking part; the player is first in this list. */
  racers: Racer[] = [];
  /** The same racers in race order. */
  order: Racer[] = [];
  phase: 'countdown' | 'racing' = 'racing';
  /** Seconds since GO; negative during the countdown. */
  clock = 0;
  laps = Infinity;
  /** Called off before everybody finished. */
  closed = false;
  onEvent: (event: RaceEvent) => void = () => {};
  private readonly all: Racer[];
  private readonly line: RacingLine;
  private readonly controls: (VehicleControls | null)[] = [];
  /** Everybody whose car is on the road. */
  private present: Racer[] = [];
  private counted = 4;

  constructor(private readonly physics: PhysicsWorld, private readonly track: Track, seed = 7) {
    this.line = new RacingLine(track);
    const random = createRng(seed);
    const make = (name: string, model: string, color: string, skill: number, habit: number): Racer => {
      const car = new Vehicle(physics, track);
      car.findSpot = (s, lateral) => this.clearSpot(car, s, lateral);
      return { name, model, color, skill, car, laps: new LapTracker(track), driver: new RaceDriver(track, this.line, random, habit), progress: 0, position: 1, finish: null, stuck: 0, lastS: 0, remote: null, gone: false };
    };
    this.player = make('You', '', '', 0.7, 0);
    this.all = [this.player, ...RIVALS.map((r) => make(r.name, r.model, r.color, r.skill, r.habit))];
    for (const r of this.all) r.car.setEnabled(r === this.player);
  }

  /** Lines everybody up. */
  start({ rivals, laps, countdown }: RaceOptions) {
    RIVALS.forEach(({ name, model, color }, i) => Object.assign(this.all[i + 1], { name, model, color, remote: null }));
    this.racers = this.all.slice(0, rivals + 1);
    const grid = this.racers.slice(1);
    grid.splice(Math.min(PLAYER_SLOT, rivals), 0, this.player);
    this.lineUp(grid, laps, -countdown);
  }

  /** Lines up against friends. Their cars are driven on their own computers; see `hear`. */
  startOnline({ grid, me, laps, clock }: OnlineOptions) {
    const others = grid.filter((p) => p.id !== me).slice(0, RIVALS.length);
    others.forEach(({ id, name, car, color }, i) => Object.assign(this.all[i + 1], { name, model: findCar(car).id, color, remote: { id, car: new RemoteCar() } }));
    this.racers = this.all.slice(0, others.length + 1);
    this.lineUp(grid.flatMap((p) => (p.id === me ? this.player : this.friend(p.id)) ?? []), laps, clock);
  }

  private friend(id: string) { return this.racers.find((r) => r.remote?.id === id); }

  /** News from a friend's computer. */
  hear(id: string, state: number[]) { this.friend(id)?.remote!.car.receive(state); }

  friendFinished(id: string, time: number) {
    const r = this.friend(id);
    if (!r || r.finish !== null) return null;
    r.finish = time;
    this.rank();
    return r;
  }

  /** Takes the cars of friends who are no longer in the room off the road. Returns who just left. */
  keep(ids: string[]) {
    const left = this.racers.filter((r) => r.remote && !r.gone && !ids.includes(r.remote.id));
    for (const r of left) this.remove(r);
    return left;
  }

  private remove(r: Racer) {
    r.gone = true;
    r.car.setEnabled(false);
    if (r.finish === null) r.progress = -1e6;
    this.present = this.racers.filter((other) => !other.gone);
    this.rank();
  }

  /** Follows the clock that all players share: gently, or at once after a long pause. */
  keepTime(clock: number) {
    const off = clock - this.clock;
    this.clock += Math.abs(off) > 0.25 ? off : off * 0.05;
  }

  private lineUp(grid: Racer[], laps: number, clock: number) {
    this.laps = laps;
    this.clock = clock;
    this.counted = 4;
    this.closed = false;
    this.phase = clock < 0 ? 'countdown' : 'racing';
    this.present = this.racers.slice();
    for (const r of this.all) r.car.setEnabled(this.racers.includes(r));
    grid.forEach((r, slot) => {
      const behind = GRID_FRONT + slot * GRID_ROW, s = mod(this.track.startS - behind, this.track.length);
      r.car.placeAt(s, slot % 2 ? GRID_LATERAL : -GRID_LATERAL);
      r.car.nitro = 1;
      r.car.held = clock < 0;
      const { best } = r.laps;
      r.laps.reset(s);
      r.laps.best = r === this.player ? best : Infinity;
      r.driver.reset(r.car);
      r.progress = -behind;
      r.lastS = s;
      r.position = slot + 1;
      r.finish = null;
      r.gone = false;
      r.stuck = 0;
    });
    this.order = grid;
  }

  get over() { return this.racers.every((r) => r.finish !== null); }

  /** Advances everything by one physics step. */
  step(input: VehicleControls) {
    this.clock += FIXED_DT;
    if (this.phase === 'countdown') {
      const n = Math.ceil(-this.clock);
      if (n < this.counted && n > 0) { this.counted = n; this.onEvent({ type: 'count', n }); }
      if (this.clock >= 0) {
        this.phase = 'racing';
        for (const r of this.racers) r.car.held = false;
        this.onEvent({ type: 'go' });
      }
    }
    const { present } = this;
    present.forEach((r, i) => (this.controls[i] = r.remote ? null : this.drive(r, input)));
    present.forEach((r, i) => {
      if (r.remote) { r.car.setGhost(r.remote.car.stale(this.clock)); r.car.follow(r.remote.car.at(this.clock)); }
      else r.car.preStep(this.controls[i]!);
    });
    this.physics.step();
    for (const r of present) r.car.postStep();
    for (const r of present) this.score(r);
    for (const r of present) if (r.remote && r.finish !== null && r.remote.car.stale(this.clock)) { this.remove(r); this.onEvent({ type: 'parked', racer: r }); }
    this.rank();
  }

  private drive(r: Racer, input: VehicleControls) {
    if (r === this.player && r.finish === null) return input;
    // Drivers pace themselves on the player: ease off when far ahead, push when behind. Never the car.
    const gap = r.progress - this.player.progress;
    r.driver.effort = r.finish !== null ? 0.3 : clamp(r.skill - (gap > 0 ? EASE : PUSH) * clamp(gap / BAND, -1, 1), 0.02, 1);
    if (this.phase === 'racing') this.rescue(r);
    return r.driver.update(r.car, this.present);
  }

  /** An AI car that is wedged or facing backwards gets put back on the road, as the player can with R. */
  private rescue(r: Racer) {
    const facing = Math.cos(Math.atan2(r.car.forward.x, r.car.forward.z) - this.track.headingAt(r.car.projection.s));
    r.stuck = this.clock > 3 && (Math.abs(r.car.speed) < 3 || facing < -0.3) ? r.stuck + FIXED_DT : 0;
    if (r.stuck > 2) { r.stuck = 0; r.car.respawn(); r.driver.reset(r.car); }
  }

  private score(r: Racer) {
    if (r.remote) { r.progress = r.remote.car.progress(this.clock) ?? r.progress; return; }
    const { length } = this.track, { s } = r.car.projection;
    r.progress += mod(s - r.lastS + length / 2, length) - length / 2;
    r.lastS = s;
    const event = r.laps.update(s, FIXED_DT);
    if (event?.type !== 'lap' || r.finish !== null) return;
    this.onEvent({ type: 'lap', racer: r, lap: event });
    if (event.lap < this.laps) return;
    r.finish = this.clock - r.laps.time;
    this.rank();
    this.onEvent({ type: 'finish', racer: r });
  }

  /** Finished cars by time, then everybody else by distance. Insertion sort: the order barely changes. */
  private rank() {
    const { order } = this;
    const ahead = (a: Racer, b: Racer) => (a.finish !== null || b.finish !== null ? (a.finish ?? Infinity) < (b.finish ?? Infinity) : a.progress > b.progress);
    for (let i = 1; i < order.length; i++) {
      for (let k = i; k > 0 && ahead(order[k], order[k - 1]); k--) [order[k], order[k - 1]] = [order[k - 1], order[k]];
    }
    order.forEach((r, i) => (r.position = i + 1));
  }

  /** The nearest place to put a car back on the road that nobody else is using. */
  private clearSpot(car: Vehicle, s: number, lateral: number) {
    const { length } = this.track;
    const free = (at: number, side: number) => this.present.every((r) => {
      if (r.car === car) return true;
      const gap = mod(r.car.projection.s - at + length / 2, length) - length / 2;
      return Math.abs(gap) > 6.5 || Math.abs(r.car.projection.lateral - side) > 2.6;
    });
    for (let back = 0; back <= 60; back += 7) {
      for (const side of [lateral, 0, -4.5, 4.5]) if (free(s - back, side)) return { s: mod(s - back, length), lateral: side };
    }
    return { s, lateral };
  }
}
