// Writes google-client.json, Draftsman's built-in Google OAuth client, from
// DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID and DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET.
// The release workflow runs it from repository secrets before building; the
// file is git-ignored and never committed (SPEC.md, Decision 6).
//
// Neither value is ever printed: a release log is public.
//
//   npm run google-client [-- <output file>]

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { BUILTIN_CLIENT_FILE, CLIENT_ID_SHAPE } from '../src/google.js';

const id = process.env['DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID']?.trim() ?? '';
const secret = process.env['DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET']?.trim() ?? '';
const out = process.argv[2] ?? fileURLToPath(BUILTIN_CLIENT_FILE);

const fail = (message: string): never => {
  console.error(`write-google-client: ${message}`);
  process.exit(1);
};

if (!id) fail('DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID is empty or not set (in the release workflow, the GOOGLE_CLIENT_ID repository secret).');
if (!secret) fail('DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET is empty or not set (in the release workflow, the GOOGLE_CLIENT_SECRET repository secret).');
if (!CLIENT_ID_SHAPE.test(id)) fail('DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID is not shaped like a Google OAuth client ID (<digits>-<letters and digits>.apps.googleusercontent.com).');

writeFileSync(out, `${JSON.stringify({ clientId: id, clientSecret: secret }, null, 2)}\n`, { mode: 0o600 });
console.error('write-google-client: wrote the built-in Google client');
