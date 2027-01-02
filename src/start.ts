#!/usr/bin/env node
// What the `draftsman` command runs. It checks Node's version before loading
// the server: an old Node stops while loading it, with a stack trace that
// doesn't say what to do.

import { nodeProblem } from './node-version.js';

const problem = nodeProblem(process.versions.node);
if (problem) {
  console.error(problem);
  process.exitCode = 1;
} else {
  const { main } = await import('./server.js');
  main();
}
