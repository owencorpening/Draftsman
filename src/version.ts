import { readFileSync } from 'node:fs';

/** The package's own version, from package.json at its root: one level up from both src/ and dist/. */
export const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** Sent with every request. Wikimedia requires a descriptive one with contact information. */
export const USER_AGENT = `Draftsman/${VERSION} (https://github.com/owencorpening/Draftsman)`;
