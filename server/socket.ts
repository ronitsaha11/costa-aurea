/// <reference types="node" />
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const TEXT = 1, CLOSE = 8, PING = 9, PONG = 10;
/** Nothing in the protocol comes near this. */
const MAX_MESSAGE = 4096;
/** A player whose connection cannot keep up misses car states, and is dropped if it gets hopeless. */
const SLOW = 64 * 1024, HOPELESS = 1024 * 1024;
const HEARTBEAT = 5000, SILENCE = 16_000;

/** The server's end of one WebSocket (RFC 6455): small text messages, no extensions. */
export class Socket {
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};
  private pending: Buffer = Buffer.alloc(0);
  private parts: Buffer[] = [];
  private open = true;
  private heard = Date.now();
  private readonly beat: NodeJS.Timeout;

  /** Answers an upgrade request; null when it is not a proper WebSocket request. */
  static accept(request: IncomingMessage, stream: Duplex, head: Buffer) {
    const key = request.headers['sec-websocket-key'];
    if (!key || request.headers.upgrade?.toLowerCase() !== 'websocket' || request.headers['sec-websocket-version'] !== '13') {
      stream.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return null;
    }
    const answer = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    stream.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`);
    return new Socket(stream, head);
  }

  private readonly stream: Duplex;

  private constructor(stream: Duplex, head: Buffer) {
    this.stream = stream;
    (stream as { setNoDelay?(on: boolean): void }).setNoDelay?.(true);
    (stream as { setTimeout?(ms: number): void }).setTimeout?.(0);
    stream.on('data', (data: Buffer) => this.read(data));
    stream.on('error', () => this.drop());
    stream.on('close', () => this.drop());
    stream.on('end', () => this.drop());
    this.beat = setInterval(() => {
      if (Date.now() - this.heard > SILENCE) this.drop();
      else this.frame(PING, Buffer.alloc(0));
    }, HEARTBEAT);
    // Whatever came along with the request; later, so the owner can set its handlers first.
    if (head.length) queueMicrotask(() => this.read(head));
  }

  /** `optional` messages are skipped while the connection is behind. */
  send(text: string, optional = false) {
    if (!this.open) return;
    if (this.stream.writableLength > HOPELESS) this.drop();
    else if (!optional || this.stream.writableLength < SLOW) this.frame(TEXT, Buffer.from(text));
  }

  close(code = 1000) {
    const reason = Buffer.alloc(2);
    reason.writeUInt16BE(code);
    this.frame(CLOSE, reason);
    this.drop();
  }

  private drop() {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.beat);
    this.stream.end();
    setTimeout(() => this.stream.destroy(), 1000).unref();
    this.onClose();
  }

  private frame(kind: number, data: Buffer) {
    if (!this.open) return;
    const long = data.length > 125, head = Buffer.alloc(long ? 4 : 2);
    if (data.length > 65535) throw new Error('Message too long');
    head[0] = 0x80 | kind;
    head[1] = long ? 126 : data.length;
    if (long) head.writeUInt16BE(data.length, 2);
    this.stream.write(Buffer.concat([head, data]));
  }

  private read(data: Buffer) {
    this.heard = Date.now();
    this.pending = this.pending.length ? Buffer.concat([this.pending, data]) : data;
    while (this.open && this.pending.length >= 2) {
      const [first, second] = this.pending, last = (first & 0x80) !== 0, kind = first & 0x0f;
      let length = second & 0x7f, at = 2;
      // 127 announces a message of 64 KB or more.
      if (length === 127) return this.close(1009);
      if (length === 126) {
        if (this.pending.length < 4) return;
        length = this.pending.readUInt16BE(2);
        at = 4;
      }
      if (length > MAX_MESSAGE) return this.close(1009);
      // Browsers always mask what they send.
      if (!(second & 0x80) || (first & 0x70)) return this.close(1002);
      if (this.pending.length < at + 4 + length) return;
      const mask = this.pending.subarray(at, at + 4), body = Buffer.from(this.pending.subarray(at + 4, at + 4 + length));
      for (let i = 0; i < length; i++) body[i] ^= mask[i & 3];
      this.pending = this.pending.subarray(at + 4 + length);
      if (kind === CLOSE) return this.close();
      if (kind === PING) this.frame(PONG, body);
      else if (kind === TEXT || kind === 0) {
        this.parts.push(body);
        if (this.parts.reduce((sum, p) => sum + p.length, 0) > MAX_MESSAGE) return this.close(1009);
        if (!last) continue;
        const text = Buffer.concat(this.parts).toString('utf8');
        this.parts = [];
        this.onMessage(text);
      } else if (kind !== PONG) return this.close(1003);
    }
  }
}
