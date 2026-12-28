import { type ClientMessage, cleanLook, cleanName, type Player, type RoomInfo, type ServerMessage } from './protocol';

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
export interface RoomEvents {
  room(info: RoomInfo): void;
  refused(reason: Of<'refused'>['reason']): void;
  start(race: Of<'start'>): void;
  state(id: string, car: number[]): void;
  finish(id: string, time: number): void;
  closing(seconds: number): void;
  over(): void;
  /** The connection failed or was lost. Not called after `leave`. */
  lost(): void;
}

/** Where the rooms are, or null if this build has no server. Portal builds set VITE_ROOMS_URL (wss://...). */
export function roomsUrl(): string | null {
  const set = import.meta.env.VITE_ROOMS_URL as string | undefined;
  if (set) return set;
  if (import.meta.env.MODE === 'crazygames' || import.meta.env.MODE === 'poki') return null;
  const url = new URL('rooms', location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = url.hash = '';
  return url.href;
}

/** The connection to the room server, and a clock that all players share. */
export class Room {
  info: RoomInfo | null = null;
  private readonly socket: WebSocket;
  private readonly samples: { trip: number; offset: number }[] = [];
  private offset = 0;
  private timer = 0;
  private left = false;

  constructor(url: string, first: ClientMessage, on: RoomEvents) {
    this.socket = new WebSocket(url);
    this.socket.onopen = () => {
      this.send(first);
      let n = 0;
      const ping = () => {
        this.send({ type: 'ping', at: performance.now() });
        this.timer = window.setTimeout(ping, ++n < 6 ? 250 : 3000);
      };
      ping();
    };
    this.socket.onclose = () => { clearTimeout(this.timer); if (!this.left) { this.left = true; on.lost(); } };
    this.socket.onmessage = (e) => {
      if (this.left) return;
      const m = JSON.parse(e.data as string) as ServerMessage;
      if (m.type === 'state') on.state(m.id, m.car);
      else if (m.type === 'pong') this.measure(m);
      else if (m.type === 'room') { this.info = { ...m, players: m.players.map(clean) }; on.room(this.info); }
      else if (m.type === 'start') { if (!this.samples.length) this.offset = m.now - performance.now(); on.start({ ...m, grid: m.grid.map(clean) }); }
      else if (m.type === 'finish') on.finish(m.id, m.time);
      else if (m.type === 'closing') on.closing(m.seconds);
      else if (m.type === 'over') on.over();
      else if (m.type === 'refused') on.refused(m.reason);
    };
  }

  /** The server's time in milliseconds. */
  get now() { return performance.now() + this.offset; }

  send(message: ClientMessage) { if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }

  leave() {
    this.left = true;
    clearTimeout(this.timer);
    this.socket.close();
  }

  /** The quickest reply says most about the time, because it spent the least of it waiting somewhere. */
  private measure({ at, now }: Of<'pong'>) {
    const here = performance.now();
    this.samples.push({ trip: here - at, offset: now - (at + here) / 2 });
    if (this.samples.length > 12) this.samples.shift();
    this.offset = this.samples.reduce((a, b) => (b.trip < a.trip ? b : a)).offset;
  }
}

/** The server cleans these too, but names end up in the page, so do not depend on it. */
const clean = (p: Player): Player => ({ ...cleanLook(p), id: p.id, name: cleanName(p.name) });
