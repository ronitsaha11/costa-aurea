/**
 * What the game and the room server say to each other, as JSON. Both sides import this file, so it
 * must not import anything itself: Node runs it directly.
 */
export const MAX_PLAYERS = 8;
export const CODE_LENGTH = 5;
export const NAME_LENGTH = 12;
/** No vowels, so a code never spells a word, and nothing that looks like a digit. */
export const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
/** Car states sent per second by each player. */
export const STATE_RATE = 20;
/** Numbers in one car state; see `packCar` in RemoteCar.ts. */
export const STATE_SIZE = 16;

export interface Look { car: string; color: string }
export interface Player extends Look { id: string; name: string }

export type ClientMessage =
  | ({ type: 'create'; name: string } & Look)
  | ({ type: 'join'; code: string; name: string } & Look)
  | ({ type: 'look' } & Look)
  | { type: 'start' }
  | { type: 'state'; race: number; car: number[] }
  | { type: 'finish'; race: number; time: number }
  | { type: 'ping'; at: number };

export type Refusal = 'missing' | 'full' | 'busy';
export interface RoomInfo { code: string; you: string; host: string; /** A race is on; whoever joins now waits for the next one. */ racing: boolean; players: Player[]; /** Address friends can open, when the server knows a better one than the browser does. */ share: string | null }

export type ServerMessage =
  | ({ type: 'room' } & RoomInfo)
  | { type: 'refused'; reason: Refusal }
  /** `at` is when the lights go green, in server time. `grid` is everybody racing, pole first. */
  | { type: 'start'; race: number; at: number; now: number; laps: number; grid: Player[] }
  | { type: 'state'; id: string; car: number[] }
  | { type: 'finish'; id: string; time: number }
  /** Somebody won: the others have this long to finish. */
  | { type: 'closing'; seconds: number }
  | { type: 'over' }
  | { type: 'pong'; at: number; now: number };

/** Letters, digits and simple separators only, so a name is safe to show anywhere. */
export const cleanName = (name: unknown) =>
  String(name ?? '').normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH).trim() || 'Driver';
export const cleanCode = (code: unknown) => String(code ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
export const cleanLook = (m: Partial<Look>): Look => ({
  car: typeof m.car === 'string' && /^[a-z]{1,20}$/.test(m.car) ? m.car : '',
  color: typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#b00a10',
});
