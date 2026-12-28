/// <reference types="node" />
import { randomInt } from 'node:crypto';
import { type ClientMessage, cleanCode, cleanLook, cleanName, CODE_LENGTH, CODE_LETTERS, MAX_PLAYERS, type Player, type ServerMessage, STATE_SIZE } from '../src/net/protocol.ts';

/** From the host's click to the green light, in milliseconds: time to line up, then 3, 2, 1. */
const LEAD = 5500;
/** Seconds the others get once somebody has won. */
export const CLOSING = 60;
const LAPS = 3, LONGEST_RACE = 12 * 60_000, MAX_ROOMS = 2000;
/** Messages per second a player may send over time, and how many may come at once. */
const RATE = 60, BURST = 180;
const MAX_WRONG_CODES = 20;

export interface Wire { send(text: string, optional?: boolean): void; close(code?: number): void }

interface Race { number: number; racing: Set<Seat>; finished: Set<Seat>; timer: NodeJS.Timeout }
interface Room { code: string; seats: Seat[]; race: Race | null; races: number }

const finite = (v: unknown, limit: number): v is number => typeof v === 'number' && Math.abs(v) <= limit;

/** Every room on this server. It passes messages on and keeps the clock; the driving happens in the players' browsers. */
export class Rooms {
  readonly byCode = new Map<string, Room>();
  private seats = 0;

  /** `share` is the address friends should open, if the server knows. */
  connect(wire: Wire, share: string | null = null) { return new Seat(this, wire, `p${++this.seats}`, share); }

  open() {
    let code: string;
    do code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join(''); while (this.byCode.has(code));
    const room: Room = { code, seats: [], race: null, races: 0 };
    this.byCode.set(code, room);
    return room;
  }
}

/** One connected player. The first in a room is the host; when they leave, the next one takes over. */
export class Seat {
  private room: Room | null = null;
  private player: Player;
  private allowance = BURST;
  private seen = Date.now();
  private wrongCodes = 0;
  private readonly rooms: Rooms;
  private readonly wire: Wire;
  private readonly share: string | null;

  constructor(rooms: Rooms, wire: Wire, id: string, share: string | null) {
    this.rooms = rooms; this.wire = wire; this.share = share;
    this.player = { id, name: 'Driver', car: '', color: '#b00a10' };
  }

  receive(text: string) {
    const now = Date.now();
    this.allowance = Math.min(BURST, this.allowance + (now - this.seen) * RATE / 1000) - 1;
    this.seen = now;
    if (this.allowance < 0) return this.wire.close(1008);
    let m: ClientMessage;
    try { m = JSON.parse(text); } catch { return this.wire.close(1007); }
    if (!m || typeof m !== 'object') return this.wire.close(1007);
    const { room } = this, race = room?.race;
    if (m.type === 'ping') { if (finite(m.at, 1e15)) this.send({ type: 'pong', at: m.at, now }); }
    else if (m.type === 'create' || m.type === 'join') this.enter(m);
    else if (m.type === 'look') { Object.assign(this.player, cleanLook(m)); if (room) this.announce(room); }
    else if (m.type === 'start') { if (room && !race && room.seats[0] === this && room.seats.length > 1) this.start(room); }
    else if (!room || !race || m.race !== race.number || !race.racing.has(this)) return; // A late message from the race before.
    else if (m.type === 'state') {
      if (!Array.isArray(m.car) || m.car.length !== STATE_SIZE || !m.car.every((v) => finite(v, 1e6))) return;
      const state = JSON.stringify({ type: 'state', id: this.player.id, car: m.car } satisfies ServerMessage);
      for (const other of race.racing) if (other !== this) other.wire.send(state, true);
    } else if (m.type === 'finish' && finite(m.time, 3600) && m.time > 0 && !race.finished.has(this)) {
      race.finished.add(this);
      this.tell(room, { type: 'finish', id: this.player.id, time: m.time });
      if (this.settle(room) || race.finished.size > 1) return;
      this.tell(room, { type: 'closing', seconds: CLOSING });
      clearTimeout(race.timer);
      race.timer = setTimeout(() => this.end(room), CLOSING * 1000);
    }
  }

  /** The connection closed, or the player joined another room. */
  leave() {
    const { room } = this;
    if (!room) return;
    this.room = null;
    room.seats.splice(room.seats.indexOf(this), 1);
    room.race?.racing.delete(this);
    if (!room.seats.length) {
      if (room.race) clearTimeout(room.race.timer);
      this.rooms.byCode.delete(room.code);
    } else if (!this.settle(room)) this.announce(room);
  }

  private enter(m: Extract<ClientMessage, { type: 'create' | 'join' }>) {
    const refuse = (reason: Extract<ServerMessage, { type: 'refused' }>['reason']) => this.send({ type: 'refused', reason });
    let room: Room | undefined;
    if (m.type === 'join') {
      room = this.rooms.byCode.get(cleanCode(m.code));
      if (!room) return ++this.wrongCodes > MAX_WRONG_CODES ? this.wire.close(1008) : refuse('missing');
      if (room !== this.room && room.seats.length >= MAX_PLAYERS) return refuse('full');
    } else if (this.rooms.byCode.size >= MAX_ROOMS) return refuse('busy');
    if (room !== this.room || !room) this.leave();
    room ??= this.rooms.open();
    Object.assign(this.player, cleanLook(m), { name: cleanName(m.name) });
    if (!room.seats.includes(this)) room.seats.push(this);
    this.room = room;
    this.announce(room);
  }

  private start(room: Room) {
    const grid = [...room.seats];
    for (let i = grid.length - 1; i > 0; i--) { const k = randomInt(i + 1); [grid[i], grid[k]] = [grid[k], grid[i]]; }
    const now = Date.now();
    room.race = { number: ++room.races, racing: new Set(grid), finished: new Set(), timer: setTimeout(() => this.end(room), LONGEST_RACE) };
    this.announce(room);
    this.tell(room, { type: 'start', race: room.races, at: now + LEAD, now, laps: LAPS, grid: grid.map((s) => s.player) });
  }

  /** Ends the race once everybody still in it has finished. */
  private settle(room: Room) {
    if (!room.race || [...room.race.racing].some((s) => !room.race!.finished.has(s))) return false;
    this.end(room);
    return true;
  }

  private end(room: Room) {
    if (!room.race) return;
    clearTimeout(room.race.timer);
    room.race = null;
    this.tell(room, { type: 'over' });
    this.announce(room);
  }

  private announce(room: Room) {
    const players = room.seats.map((s) => s.player), info = { type: 'room', code: room.code, host: players[0].id, racing: !!room.race, players } as const;
    for (const s of room.seats) s.send({ ...info, you: s.player.id, share: s.share });
  }

  private tell(room: Room, message: ServerMessage) { for (const s of room.seats) s.send(message); }
  private send(message: ServerMessage) { this.wire.send(JSON.stringify(message)); }
}
