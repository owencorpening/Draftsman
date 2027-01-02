// Which connections leave this computer, for test/network.test.ts and
// test/record-connections.ts.

/** Where a connection that would leave is sent instead: a port nothing listens on, so it's refused as a real one can be. */
export const NOWHERE = { host: '127.0.0.1', port: 1 };

/**
 * Where a call to Socket.connect goes, or undefined when it stays on this
 * computer: a pipe, or a loopback address.
 */
export function target(args: unknown[]): string | undefined {
  // net.connect passes its arguments on as one list; a direct call doesn't.
  const [first, second] = (Array.isArray(args[0]) ? args[0] : args) as unknown[];
  if (first && typeof first === 'object') {
    const { path, host } = first as { path?: string; host?: string };
    return path ? undefined : outside(host ?? 'localhost');
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return undefined; // a pipe's path
  return outside(typeof second === 'string' ? second : 'localhost');
}

const outside = (host: string) => (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) ? undefined : host);
