// What `draftsman` says when a person, not an AI app, runs it. An app starts
// it with no words after it and talks over stdin; a person typing it in a
// terminal would otherwise see nothing at all, for a typo as for a good start.

const COMMANDS = `Usage:
  npx draftsman                         start the server (your AI app does this for you)
  npx draftsman google-sign-in          sign in to Google once, for table sheets
  npx draftsman google-sign-in --pick   also pick a Google Doc to work on, and print its link
  npx draftsman save-key <name>         on Windows, keep a key such as pixabay, encrypted
  npx draftsman remove-key <name>       on Windows, forget it
  npx draftsman --version`;

const SETUP = 'To set up your AI app, see https://github.com/owencorpening/Draftsman#install';

export interface CommandLine {
  /** For stdout: what was asked for. Only when the server doesn't start, since stdout is the app's. */
  out?: string;
  /** For stderr. */
  note?: string;
  /** The exit code; when undefined, the server starts. */
  exit?: 0 | 1;
}

/** Reads the words after `draftsman`; `terminal` is whether a person is at the other end of stdin. google-sign-in, save-key and remove-key are handled elsewhere. */
export function commandLine(args: string[], terminal: boolean, version: string): CommandLine {
  const [first] = args;
  if (first === undefined) {
    return terminal ? { note: `draftsman ${version} is running and waiting for an AI app, which normally starts it for you. Press Ctrl+C to stop.\n${SETUP}` } : {};
  }
  if (first === '--help' || first === '-h' || first === 'help') return { out: `${COMMANDS}\n\n${SETUP}`, exit: 0 };
  if (first === '--version' || first === '-v') return { out: version, exit: 0 };
  const unknown = `draftsman: doesn't know "${args.join(' ')}".`;
  // An app whose settings carry a stray word still gets its server.
  return terminal ? { note: `${unknown}\n${COMMANDS}`, exit: 1 } : { note: `${unknown} Starting the server anyway.` };
}
