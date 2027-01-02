// liveHttp's own errors, with fetch stood in for: no test reaches the network.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { liveHttp, NetworkError } from '../src/http.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A response whose body fails partway with `error`, as undici's does when the socket closes. */
function cutResponse(error: Error): Response {
  const body = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(new TextEncoder().encode('partial')),
    pull: (c) => c.error(error),
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } });
}

describe('liveHttp', () => {
  it('turns a connection closed mid-answer (undici’s bare "terminated") into a NetworkError that says so (#30)', async () => {
    vi.stubGlobal('fetch', async () => cutResponse(new TypeError('terminated')));
    const err = await liveHttp('https://example.test/a.jpg', { method: 'GET', headers: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect(err).toMatchObject({ kind: 'other', message: 'the connection closed before the whole answer arrived (terminated)' });
  });

  it('says there may be no connection when Linux can’t look a host up', async () => {
    vi.stubGlobal('fetch', async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } });
    });
    await expect(liveHttp('https://example.test/', { method: 'HEAD', headers: {} })).rejects.toMatchObject({ kind: 'other', message: expect.stringMatching(/no internet connection \(EAI_AGAIN\)/) as string });
  });

  it('keeps a timeout while reading the answer a timeout', async () => {
    vi.stubGlobal('fetch', async () => cutResponse(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })));
    await expect(liveHttp('https://example.test/a.jpg', { method: 'GET', headers: {} })).rejects.toMatchObject({ kind: 'timeout', message: 'timed out' });
  });
});
