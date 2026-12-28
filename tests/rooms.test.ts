import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachRooms } from '../server/attach.ts';
import type { Rooms } from '../server/rooms.ts';
import { type ClientMessage, cleanCode, cleanName, type ServerMessage, STATE_SIZE } from '../src/net/protocol';

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
const LOOK = { car: 'solenne', color: '#b00a10' }, CAR = Array.from({ length: STATE_SIZE }, (_, i) => i / 2);

describe('room server', () => {
  let server: Server, rooms: Rooms, url: string;
  beforeAll(async () => {
    server = createServer();
    rooms = attachRooms(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/some/folder/rooms`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  async function player(first?: ClientMessage) {
    const socket = new WebSocket(url), inbox: ServerMessage[] = [];
    let wake = () => {}, closed = 0;
    socket.onmessage = (e) => { inbox.push(JSON.parse(e.data as string)); wake(); };
    socket.onclose = (e) => { closed = e.code; wake(); };
    await new Promise((r, no) => { socket.onopen = r; socket.onerror = no; });
    const send = (m: ClientMessage) => socket.send(JSON.stringify(m));
    /** The next message of one kind; earlier ones of other kinds are skipped. */
    const next = async <T extends ServerMessage['type']>(type: T): Promise<Of<T>> => {
      for (;;) {
        while (inbox.length) { const m = inbox.shift()!; if (m.type === type) return m as Of<T>; }
        if (closed) throw new Error(`Closed with ${closed}`);
        await new Promise<void>((r) => (wake = r));
      }
    };
    if (first) send(first);
    return { socket, send, next, inbox, closed: async () => { while (!closed) await new Promise<void>((r) => (wake = r)); return closed; } };
  }

  it('lets friends join with the code and race from host click to result', async () => {
    const ann = await player({ type: 'create', name: '<b>Ann</b>', ...LOOK }), hers = await ann.next('room');
    expect(hers.code).toMatch(/^[B-Z]{5}$/);
    expect(hers.players[0].name).toBe('bAnnb');
    ann.send({ type: 'start' }); // Alone: nothing happens.
    const ben = await player({ type: 'join', code: ` ${hers.code.toLowerCase()} `, name: 'Ben', ...LOOK }), his = await ben.next('room');
    expect(his).toMatchObject({ code: hers.code, host: hers.you, racing: false });
    expect((await ann.next('room')).players.map((p) => p.name)).toEqual(['bAnnb', 'Ben']);

    ben.send({ type: 'start' }); // Only the host may.
    ben.send({ type: 'ping', at: 5 });
    await ben.next('pong');
    ann.send({ type: 'start' });
    const [a, b] = [await ann.next('start'), await ben.next('start')];
    expect(a.at).toBe(b.at);
    expect(a.at - a.now).toBeGreaterThan(4000);
    expect(a.grid.map((p) => p.id).sort()).toEqual([hers.you, his.you].sort());

    const cat = await player({ type: 'join', code: hers.code, name: 'Cat', ...LOOK });
    expect((await cat.next('room')).racing).toBe(true);

    ann.send({ type: 'state', race: a.race, car: CAR });
    expect(await ben.next('state')).toEqual({ type: 'state', id: hers.you, car: CAR });
    ann.send({ type: 'state', race: a.race + 1, car: CAR });
    ann.send({ type: 'state', race: a.race, car: [1, 2] });
    ann.send({ type: 'finish', race: a.race, time: 170.5 });
    expect(await ben.next('finish')).toEqual({ type: 'finish', id: hers.you, time: 170.5 });
    expect((await ben.next('closing')).seconds).toBeGreaterThan(10);
    ben.send({ type: 'finish', race: a.race, time: 172 });
    await cat.next('over');
    expect(cat.inbox.concat(ben.inbox).some((m) => m.type === 'state')).toBe(false);
    expect((await cat.next('room')).racing).toBe(false);

    ann.socket.close(); // The next in line becomes the host.
    expect(await cat.next('room')).toMatchObject({ host: his.you, players: [{ name: 'Ben' }, { name: 'Cat' }] });
    ben.socket.close(); cat.socket.close();
    await expect.poll(() => rooms.byCode.size).toBe(0);
  });

  it('refuses wrong codes and a ninth player', async () => {
    const lost = await player({ type: 'join', code: 'ZZZZZ', name: '', ...LOOK });
    expect((await lost.next('refused')).reason).toBe('missing');
    const host = await player({ type: 'create', name: 'Host', ...LOOK }), { code } = await host.next('room');
    const others = await Promise.all(Array.from({ length: 7 }, (_, i) => player({ type: 'join', code, name: `P${i}`, ...LOOK })));
    await Promise.all(others.map((p) => p.next('room')));
    lost.send({ type: 'join', code, name: 'Late', ...LOOK });
    expect((await lost.next('refused')).reason).toBe('full');
    for (const p of [host, lost, ...others]) p.socket.close();
  });

  it('ends the race when the last one still driving leaves', async () => {
    const host = await player({ type: 'create', name: 'Host', ...LOOK }), { code } = await host.next('room');
    const guest = await player({ type: 'join', code, name: 'Guest', ...LOOK });
    await guest.next('room');
    host.send({ type: 'start' });
    const { race } = await host.next('start');
    host.send({ type: 'finish', race, time: 160 });
    guest.socket.close();
    await host.next('over');
    expect(await host.next('room')).toMatchObject({ racing: false, players: [{ name: 'Host' }] });
    host.socket.close();
  });

  it('cuts off floods, oversized messages and nonsense, and survives them', async () => {
    const flood = await player();
    for (let i = 0; i < 400; i++) flood.send({ type: 'ping', at: 1 });
    expect(await flood.closed()).toBe(1008);
    const huge = await player();
    huge.socket.send('x'.repeat(100_000));
    expect(await huge.closed()).toBe(1009);
    const odd = await player();
    odd.socket.send('{');
    expect(await odd.closed()).toBe(1007);
    for (const text of ['null', '[]', '{"type":"state"}', '{"type":"join"}', '{"type":"look","car":{},"color":[]}']) (await player()).socket.send(text);
    const fine = await player({ type: 'create', name: 'Fine', ...LOOK });
    await fine.next('room');
    fine.socket.close();
  });

  it('cleans names and codes', () => {
    expect(cleanName('  <img src=x onerror=1>  ')).not.toMatch(/[<>="'&]/);
    expect(cleanName('Zoë Å 李雷')).toBe('Zoë Å 李雷');
    expect(cleanName('!!!')).toBe('Driver');
    expect(cleanCode('bcd-fg')).toBe('BCDFG');
  });
});
