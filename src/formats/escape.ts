// Escaping text from a Google Doc or a .docx for its markdown view.
//
// A Doc paragraph that happens to start with "# " or "1." is ordinary text,
// not a heading or a list. The view escapes such starts with a backslash so
// the finders don't see structure that isn't there. The word-for-word quote
// check reads backslash escapes as the character itself, so escaping doesn't
// change what a quote must match. An image placeholder starts with "!", which
// is never escaped.

/** Whether a line, read as markdown, would start a block: heading, blockquote, list item, table row, fence, setext underline or thematic break. */
function startsBlock(t: string): boolean {
  return (
    /^#{1,6}(?:[ \t]|$)/.test(t) ||
    /^[>|]/.test(t) ||
    /^[-*+](?:[ \t]|$)/.test(t) ||
    /^\d{1,9}[.)](?:[ \t]|$)/.test(t) ||
    /^(?:`{3,}|~{3,})/.test(t) ||
    /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(t) ||
    /^(?:=+|-+)[ \t]*$/.test(t)
  );
}

/** One line of text as a view line: leading spaces dropped (they could make a code block), and a backslash before a block start. Text that only looks like inline markdown, such as "**Bold** start" or "-5 degrees", is left alone. */
export function escapeViewLine(line: string): string {
  const text = line.replace(/^[ \t\u00a0]+/, '');
  if (!startsBlock(text)) return text;
  const number = /^(\d{1,9})([.)])/.exec(text);
  return number ? `${number[1]}\\${text.slice(number[1]!.length)}` : `\\${text}`;
}

/** Text that may hold line breaks (a soft break inside a Doc paragraph) as view lines, each escaped. Blank lines are dropped, since a blank would end the block. */
export function escapeViewText(text: string): string[] {
  return text
    // Google Docs writes a line break inside a paragraph as a vertical tab.
    // eslint-disable-next-line no-control-regex
    .split(/\r\n|\r|\n|\u000b|\u2028/)
    .map(escapeViewLine)
    .filter((l) => l.trim() !== '');
}
