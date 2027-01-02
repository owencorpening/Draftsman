// Draftsman's one editor command: mark an image spot without opening a chat.
// It needs no AI and no server; Draftsman's find_slots finds the spot later.

import * as vscode from 'vscode';

import { placeholderEdit } from './placeholder';

export const COMMAND = 'draftsman.markImageSpot';

/** Markdown, or a new file that isn't saved yet: VS Code calls that plain text until it has a name. */
const takes = (doc: vscode.TextDocument) => doc.languageId === 'markdown' || (doc.isUntitled && doc.languageId === 'plaintext');

const READ_ONLY = 'Draftsman: this file is read-only, so no image spot was marked.';

/** Whether the file is known to be read-only. VS Code doesn't tell extensions of every way it can be. */
async function readOnly(doc: vscode.TextDocument): Promise<boolean> {
  if (doc.isUntitled) return false;
  if (vscode.workspace.fs.isWritableFileSystem(doc.uri.scheme) === false) return true;
  const stat = await vscode.workspace.fs.stat(doc.uri).then(
    (s) => s,
    () => undefined,
  );
  return stat?.permissions === vscode.FilePermission.Readonly;
}

/**
 * Inserts the placeholder in the active editor; returns false, and says why,
 * if nothing was inserted. One description is one image, so with several
 * cursors it goes at the main one only.
 */
export async function markImageSpot(description?: string): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !takes(editor.document)) {
    void vscode.window.showInformationMessage(editor ? 'Draftsman: image spots go in markdown files, and this isn’t one. If it is, set its language to Markdown.' : 'Draftsman: open a markdown file to mark an image spot.');
    return false;
  }
  if (await readOnly(editor.document)) {
    void vscode.window.showWarningMessage(READ_ONLY);
    return false;
  }
  const text =
    description ??
    (await vscode.window.showInputBox({
      title: 'Mark image spot',
      prompt: 'What should the image show? It becomes the alt text.',
      placeHolder: 'drought map of Texas',
      validateInput: (v) => (v.trim() ? undefined : 'Describe the image in a few words.'),
    }));
  if (!text?.trim()) return false;

  const doc = editor.document;
  const lines = Array.from({ length: doc.lineCount }, (_, i) => doc.lineAt(i).text);
  const edit = placeholderEdit(lines, editor.selection.active.line, text);
  const { range, text: was } = doc.lineAt(edit.line);
  // After a paragraph, only the new text goes in, and every cursor stays where it was, ready for the next word.
  const after = was !== '' && edit.text.startsWith(was);
  const cursors = editor.selections;
  const before = doc.version;
  await editor.edit((b) => (after ? b.insert(range.end, edit.text.slice(was.length)) : b.replace(range, edit.text)));
  // Not the edit's own answer: for a file made read-only in VS Code it is true, and nothing was changed.
  if (doc.version === before) {
    void vscode.window.showWarningMessage(READ_ONLY);
    return false;
  }
  if (after) editor.selections = editor.selections.map((now, i) => (cursors[i]?.end.isBeforeOrEqual(range.end) ? cursors[i] : now));
  return true;
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand(COMMAND, (description?: string) => markImageSpot(description)));
}

export function deactivate(): void {}
