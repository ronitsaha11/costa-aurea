/// <reference types="node" />
import type { IncomingMessage, Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { Rooms } from './rooms.ts';
import { Socket } from './socket.ts';

/** Addresses of this computer on its own network, for friends on the same Wi-Fi. */
export const localAddresses = () => Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
  .sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));

const isLocal = (address = '') => address === '::1' || address.replace('::ffff:', '').startsWith('127.');

/** Adds the race rooms to a web server, at any address ending in /rooms. Other upgrades are left alone. */
export function attachRooms(server: Pick<Server, 'on' | 'address'>, rooms = new Rooms()) {
  server.on('upgrade', (request: IncomingMessage, stream: Duplex, head: Buffer) => {
    if (!new URL(request.url ?? '/', 'http://x').pathname.endsWith('/rooms')) return;
    const socket = Socket.accept(request, stream, head);
    if (!socket) return;
    // Whoever plays on the computer that runs the server sees "localhost", which is no use to a friend.
    const bound = server.address(), open = !!bound && typeof bound === 'object' && !isLocal(bound.address);
    const direct = /^(localhost|127\.|\[::1\])/.test(request.headers.host ?? '') && isLocal(request.socket.remoteAddress), address = localAddresses()[0];
    const seat = rooms.connect(socket, direct && open && address ? `http://${address}:${bound.port}/` : null);
    socket.onMessage = (text) => seat.receive(text);
    socket.onClose = () => seat.leave();
  });
  return rooms;
}
