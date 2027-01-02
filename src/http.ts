// Every network request goes through one function, so tests can replace it
// with recorded responses and no test ever reaches a live API.

import { USER_AGENT } from './version.js';

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers: Record<string, string>;
  body?: string;
  /** Bytes, for an upload; sent instead of body. */
  bytes?: Uint8Array;
  /** Give up after this long; 30 seconds by default. */
  timeoutMs?: number;
}

/**
 * A request that got no answer: the host doesn't resolve ("dns"), it took too
 * long ("timeout"), or the connection failed some other way ("other").
 */
export class NetworkError extends Error {
  constructor(
    message: string,
    readonly kind: 'dns' | 'timeout' | 'other',
  ) {
    super(message);
  }
}

/** Sorts what fetch threw into a NetworkError. */
export function networkError(e: unknown): NetworkError {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = err.cause?.code;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return new NetworkError('timed out', 'timeout');
  if (code === 'ENOTFOUND') return new NetworkError(`the host doesn't resolve (${code})`, 'dns');
  // What Linux says with no connection; Mac and Windows say ENOTFOUND.
  if (code === 'EAI_AGAIN') return new NetworkError(`couldn't look up the host; there may be no internet connection (${code})`, 'other');
  if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return new NetworkError(`timed out (${code})`, 'timeout');
  return new NetworkError(code ? `${err.message ?? 'fetch failed'} (${code})` : (err.cause?.message ?? err.message ?? 'fetch failed'), 'other');
}

export interface HttpResponse {
  status: number;
  contentType: string;
  body: Buffer;
  /** The rate-limit headers (X-RateLimit-* and Retry-After), names in lower case. */
  headers?: Record<string, string>;
}

export type Http = (url: string, request: HttpRequest) => Promise<HttpResponse>;

/** Largest response accepted, images included. */
export const MAX_BYTES = 25 * 1024 * 1024;

const rateLimitHeaders = (headers: Headers) => Object.fromEntries([...headers].filter(([name]) => name.startsWith('x-ratelimit-') || name === 'retry-after'));

class TooLarge extends Error {}

/** The whole answer, given up as soon as it is over the limit: not every server says how long it is, and one can lie. */
async function limited(res: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    length += chunk.length;
    if (length > MAX_BYTES) throw new TooLarge(`response too large (over ${MAX_BYTES} bytes)`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export const liveHttp: Http = async (url, request) => {
  let res: Response;
  try {
    res = await fetch(url, {
      method: request.method,
      headers: { 'User-Agent': USER_AGENT, ...request.headers },
      ...(request.bytes !== undefined ? { body: new Uint8Array(request.bytes) } : request.body !== undefined ? { body: request.body } : {}),
      redirect: 'follow',
      signal: AbortSignal.timeout(request.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw networkError(e);
  }
  const length = Number(res.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) throw new Error(`response too large (${length} bytes)`);
  let body: Buffer;
  try {
    body = await limited(res);
  } catch (e) {
    if (e instanceof TooLarge) throw e;
    // undici says only "terminated" when the connection closes mid-answer.
    const n = networkError(e);
    throw n.kind === 'timeout' ? n : new NetworkError(`the connection closed before the whole answer arrived (${n.message})`, 'other');
  }
  return { status: res.status, contentType: res.headers.get('content-type') ?? '', body, headers: rateLimitHeaders(res.headers) };
};
