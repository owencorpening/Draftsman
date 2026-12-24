// A source the user can register with (Openverse): their client ID and secret,
// from environment variables or the OS keychain, are traded for an access token
// that lasts some hours. The token is kept in memory only, and a new one is
// asked for when it runs out. Registering is optional: without it the source is
// still searched, within the lower limit it gives everyone.

import { NetworkError, type Http, type HttpResponse } from './http.js';
import type { ApiSourceDefinition, RegisteredSourceDefinition } from './imagelib/index.js';
import type { KeyLookup } from './keys.js';

export class RegistrationError extends Error {}

export const takesRegistration = (def: ApiSourceDefinition): def is RegisteredSourceDefinition => def.auth.type === 'client-credentials';

/** Where a source's client ID and secret are looked up: the environment, then the keychain under these accounts. */
export function registrationKeys(def: RegisteredSourceDefinition) {
  return {
    id: { id: `${def.id}-client-id`, env: def.auth.idEnv },
    secret: { id: `${def.id}-client-secret`, env: def.auth.secretEnv },
  };
}

export type KeyFound = Awaited<ReturnType<KeyLookup>>;

export async function findRegistration(def: RegisteredSourceDefinition, keys: KeyLookup): Promise<{ id: KeyFound; secret: KeyFound }> {
  const where = registrationKeys(def);
  const [id, secret] = await Promise.all([keys(where.id), keys(where.secret)]);
  return { id, secret };
}

/** How to add a registration, or the half of one that's missing. */
export function howToRegister(def: RegisteredSourceDefinition, found: { id?: unknown; secret?: unknown } = {}): string {
  const where = registrationKeys(def);
  if (found.id || found.secret) {
    const [missing, half] = found.id ? (['secret', where.secret] as const) : (['ID', where.id] as const);
    return (
      `Only half of your ${def.name} registration was found: the client ${missing} is missing. Set the ${half.env} environment variable, ` +
      `or store it in the keychain under service "draftsman", account "${half.id}".`
    );
  }
  return (
    `To search more, add your own free registration (${def.auth.registerUrl}): ${def.auth.registerSteps}. ` +
    `Then set the ${where.id.env} and ${where.secret.env} environment variables, or store them in the keychain under service "draftsman", ` +
    `accounts "${where.id.id}" and "${where.secret.id}".`
  );
}

function inWords(seconds: number): string {
  const [n, unit] = seconds >= 5400 ? [Math.round(seconds / 3600), 'hour'] : seconds >= 90 ? [Math.round(seconds / 60), 'minute'] : [Math.max(1, Math.ceil(seconds)), 'second'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/**
 * What a 429 means, in words: which limit is used up, when searching works
 * again, and what to do. Openverse names each limit in a pair of headers,
 * X-RateLimit-Limit-<name> and X-RateLimit-Available-<name>, and the names of
 * those for requests with no (verified) registration start with "anon".
 */
export function limitReached(def: RegisteredSourceDefinition, res: HttpResponse, found: { id?: unknown; secret?: unknown }): string {
  const headers = res.headers ?? {};
  const spent = Object.keys(headers)
    .filter((h) => h.startsWith('x-ratelimit-available-') && Number(headers[h]) <= 0)
    .map((h) => h.slice('x-ratelimit-available-'.length))
    .map((name) => ({ anonymous: name.startsWith('anon'), limit: headers[`x-ratelimit-limit-${name}`] ?? '' }));
  // Of two used up at once, the daily one is what keeps the user waiting.
  const hit = spent.find((s) => s.limit.endsWith('/day')) ?? spent[0];
  const [, amount, per] = /^(\d+)\/(\w+)$/.exec(hit?.limit ?? '') ?? [];
  const wait = Number(headers['retry-after']);
  const again = wait > 0 ? ` It can be searched again in about ${inWords(wait)}.` : '';
  const registered = !!found.id && !!found.secret;

  if (per && per !== 'day') return `${def.name}'s limit of ${amount} requests per ${per.replace(/^min$/, 'minute')} is used up.${again}`;
  const size = amount ? ` (${amount} a day)` : '';
  if (!registered) return `${def.name}'s daily limit for searches without a registration${size} is used up.${again} ${howToRegister(def, found)}`;
  if (hit?.anonymous) {
    return (
      `${def.name}'s daily limit for searches without a verified registration${size} is used up.${again} ` +
      `Your registration was found, but ${def.name} isn't counting it yet: click the link in the email it sent when you registered.`
    );
  }
  return `${def.name}'s daily limit for your registration${size} is used up.${again}`;
}

export interface RegistrationsOptions {
  http: Http;
  keys: KeyLookup;
  now: () => number;
  /** Told of every ID, secret and token before it's sent, so it can be scrubbed from anything written or shown. */
  secret: (value: string) => void;
}

/** Access tokens for this session, one per source. */
export class Registrations {
  private readonly tokens = new Map<string, { token: string; expires: number }>();
  /** Token requests under way, so searches at the same time share one. */
  private readonly asking = new Map<string, Promise<string | undefined>>();

  constructor(private readonly o: RegistrationsOptions) {}

  /** A token that still works for a minute or more, or undefined when the user has no registration. */
  async token(def: RegisteredSourceDefinition): Promise<string | undefined> {
    const have = this.tokens.get(def.id);
    if (have && have.expires > this.o.now() + 60_000) return have.token;
    let asked = this.asking.get(def.id);
    if (!asked) {
      asked = this.request(def).finally(() => this.asking.delete(def.id));
      this.asking.set(def.id, asked);
    }
    return asked;
  }

  /** Drops a token the source refused, unless it has been replaced already. */
  forget(def: RegisteredSourceDefinition, token: string): void {
    if (this.tokens.get(def.id)?.token === token) this.tokens.delete(def.id);
  }

  private async request(def: RegisteredSourceDefinition): Promise<string | undefined> {
    const { id, secret } = await findRegistration(def, this.o.keys);
    for (const k of [id, secret]) if (k) this.keep(k.key);
    if (!id || !secret) return undefined;

    let res: HttpResponse;
    try {
      res = await this.o.http(def.auth.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id.key, client_secret: secret.key }).toString(),
      });
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      throw new RegistrationError(`Signing in to ${def.name} with your registration failed: ${e.message}.`, { cause: e });
    }
    if (res.status === 429) throw new RegistrationError(limitReached(def, res, { id, secret }));
    if (res.status === 400 || res.status === 401) {
      throw new RegistrationError(
        `${def.name} refused your registration (it answered ${res.status}). Check the client ID and secret in ${def.auth.idEnv} and ${def.auth.secretEnv}, ` +
          `or in the keychain under accounts "${def.id}-client-id" and "${def.id}-client-secret". With both removed, ${def.name} still allows ${def.auth.without}.`,
      );
    }
    if (res.status !== 200) throw new RegistrationError(`Signing in to ${def.name} with your registration failed: it answered ${res.status}.`);

    // Never quote this answer: it holds the token.
    let answer: { access_token?: unknown; expires_in?: unknown } | null;
    try {
      answer = JSON.parse(res.body.toString('utf8')) as typeof answer;
    } catch {
      answer = null;
    }
    const token = answer?.access_token;
    if (typeof token !== 'string' || !token) throw new RegistrationError(`${def.name} sent no access token for your registration.`);
    this.keep(token);
    const seconds = Number(answer?.expires_in);
    this.tokens.set(def.id, { token, expires: this.o.now() + (seconds > 0 ? seconds : 3600) * 1000 });
    return token;
  }

  private keep(value: string): void {
    this.o.secret(value);
    this.o.secret(encodeURIComponent(value));
  }
}
