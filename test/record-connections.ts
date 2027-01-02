// Loaded into Draftsman's own process by test/network.test.ts (node --import):
// writes each connection it tries to make to CONNECTIONS_LOG, and stops it
// unless it stays on this computer.

import { appendFileSync } from 'node:fs';
import net from 'node:net';

import { NOWHERE, target } from './connection-target.js';

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const host = target(args);
  if (!host) return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
  appendFileSync(process.env['CONNECTIONS_LOG']!, `${host}\n`);
  return (connect as (...a: unknown[]) => net.Socket).call(this, NOWHERE);
} as typeof connect;
