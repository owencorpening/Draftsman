// The oldest Node Draftsman runs on, and what it says on an older one. This
// file and start.ts import nothing else, so they load on a Node that can't
// load the rest.

/** As in package.json's `engines`. */
export const OLDEST_NODE = '22.12';

/** What to tell someone on this Node, or undefined when it's new enough. */
export function nodeProblem(version: string): string | undefined {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  const [needMajor = 0, needMinor = 0] = OLDEST_NODE.split('.').map(Number);
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return undefined;
  return `draftsman: needs Node ${OLDEST_NODE} or later, and this is Node ${version}. Install a newer one from https://nodejs.org`;
}
