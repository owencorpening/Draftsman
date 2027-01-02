// Runs inside VS Code. A small runner with node:assert, so no test framework is needed.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as vscode from 'vscode';

import { placeholderEdit, placeholderText } from '../placeholder';

const COMMAND = 'draftsman.markImageSpot';

const tests: [string, () => Promise<void> | void][] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

async function editorWith(text: string, line: number, language = 'markdown'): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument({ language, content: text });
  const editor = await vscode.window.showTextDocument(doc);
  editor.selection = new vscode.Selection(line, 0, line, 0);
  return editor;
}

test('the placeholder escapes brackets and stays on one line', () => {
  assert.equal(placeholderText(' a [big]\n map \\ '), '![a \\[big\\] map \\\\](draftsman:pending)');
});

test('on a blank line between paragraphs, it takes the line and adds blank lines around it', () => {
  assert.deepEqual(placeholderEdit(['One.', '', 'Two.'], 1, 'x'), { line: 1, text: '\n![x](draftsman:pending)\n' });
});

test('inside a paragraph, it goes after the paragraph, never splitting it', () => {
  assert.deepEqual(placeholderEdit(['First line', 'second line', '', 'Next.'], 0, 'x'), { line: 1, text: 'second line\n\n![x](draftsman:pending)' });
});

test('the command is registered', async () => {
  const all = await vscode.commands.getCommands(true);
  assert.ok(all.includes(COMMAND));
});

test('the command inserts the placeholder at the cursor in a markdown file', async () => {
  const editor = await editorWith('# Wells\n\nWells have dropped for decades.\nFarmers pump the hardest.\n\nThe end.\n', 2);
  assert.equal(await vscode.commands.executeCommand(COMMAND, 'drought map of Texas'), true);
  assert.equal(
    editor.document.getText(),
    '# Wells\n\nWells have dropped for decades.\nFarmers pump the hardest.\n\n![drought map of Texas](draftsman:pending)\n\nThe end.\n',
  );
});

/** What the command says: VS Code gives no way to read its messages, so the two calls are watched. */
async function said(fn: () => Thenable<unknown>): Promise<string[]> {
  const out: string[] = [];
  const window = vscode.window as unknown as Record<string, unknown>;
  const was = { info: window['showInformationMessage'], warn: window['showWarningMessage'] };
  const keep = (m: string) => {
    out.push(m);
    return Promise.resolve(undefined);
  };
  window['showInformationMessage'] = keep;
  window['showWarningMessage'] = keep;
  try {
    await fn();
  } finally {
    window['showInformationMessage'] = was.info;
    window['showWarningMessage'] = was.warn;
  }
  return out;
}

const MARK = '![x](draftsman:pending)';
const at = (line: number, character: number) => new vscode.Selection(line, character, line, character);
const places = (e: vscode.TextEditor) => e.selections.map((s) => [s.active.line, s.active.character]);

test('a new untitled file, which VS Code calls plain text, takes it', async () => {
  await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
  const editor = vscode.window.activeTextEditor!;
  assert.equal(editor.document.languageId, 'plaintext');
  assert.ok(editor.document.isUntitled);
  assert.equal(await vscode.commands.executeCommand(COMMAND, 'x'), true);
  assert.equal(editor.document.getText(), MARK);
});

test('inside a paragraph, the cursor stays, also at its very end, and one undo takes the mark out', async () => {
  for (const column of [4, 10]) {
    const editor = await editorWith('First line\n\nNext.\n', 0);
    editor.selection = at(0, column);
    assert.equal(await vscode.commands.executeCommand(COMMAND, 'x'), true);
    assert.equal(editor.document.getText(), `First line\n\n${MARK}\n\nNext.\n`);
    assert.deepEqual(places(editor), [[0, column]]);
    await vscode.commands.executeCommand('undo');
    assert.equal(editor.document.getText(), 'First line\n\nNext.\n');
  }
});

test('with several cursors, one mark goes in at the main one and every cursor keeps its place in the text', async () => {
  const editor = await editorWith('One.\n\nTwo.\n\nThree.\n', 0);
  editor.selections = [at(2, 1), at(0, 2), at(4, 3)];
  assert.equal(await vscode.commands.executeCommand(COMMAND, 'x'), true);
  assert.equal(editor.document.getText(), `One.\n\nTwo.\n\n${MARK}\n\nThree.\n`);
  assert.deepEqual(places(editor), [[2, 1], [0, 2], [6, 3]]);
});

test('a read-only file is left alone and it says so, where it can before asking for a description', async () => {
  const text = 'Read me.\n';
  // A place that can't be written to, such as the old side of a diff: known beforehand, so no description is given here.
  // If it asked for one, this would never end.
  const stat = { type: vscode.FileType.File, ctime: 0, mtime: 0, size: text.length };
  const never = () => {
    throw vscode.FileSystemError.NoPermissions();
  };
  const provider: vscode.FileSystemProvider = {
    onDidChangeFile: () => new vscode.Disposable(() => undefined),
    watch: () => new vscode.Disposable(() => undefined),
    stat: () => stat,
    readFile: () => Buffer.from(text),
    readDirectory: () => [],
    createDirectory: never,
    writeFile: never,
    delete: never,
    rename: never,
  };
  const place = vscode.workspace.registerFileSystemProvider('draftsman-test', provider, { isReadonly: true });
  // A file made read-only in VS Code itself: VS Code drops an extension's edit there, and says it was made.
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'draftsman-mark-')), 'locked.md');
  writeFileSync(file, text);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
  try {
    for (const [uri, description] of [[doc.uri, 'x'], [vscode.Uri.parse('draftsman-test:/a.md'), undefined]] as const) {
      const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
      assert.equal(editor.document.languageId, 'markdown');
      assert.match((await said(() => vscode.commands.executeCommand(COMMAND, description))).join(), /read-only, so no image spot was marked/, uri.scheme);
      assert.equal(editor.document.getText(), text);
    }
  } finally {
    place.dispose();
  }
});

test('a file that isn’t markdown is left alone, and it says why', async () => {
  const editor = await editorWith('const x = 1;\n', 0, 'javascript');
  assert.match((await said(() => vscode.commands.executeCommand(COMMAND, 'x'))).join(), /image spots go in markdown files/);
  assert.equal(editor.document.getText(), 'const x = 1;\n');
});

test('with no file open, it says to open one', async () => {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  assert.match((await said(() => vscode.commands.executeCommand(COMMAND, 'x'))).join(), /open a markdown file/);
});

test('the palette always lists it, and the keystroke is bound where it works', () => {
  const { contributes } = vscode.extensions.getExtension('owencorpening.draftsman-mark')!.packageJSON as { contributes: { menus?: unknown; commands: { category: string; title: string }[]; keybindings: { key: string; mac: string; when: string }[] } };
  assert.equal(contributes.menus, undefined); // a menus entry could hide it
  assert.deepEqual(contributes.commands.map((c) => `${c.category}: ${c.title}`), ['Draftsman: Mark Image Spot']);
  assert.deepEqual([contributes.keybindings[0]!.key, contributes.keybindings[0]!.mac], ['ctrl+alt+shift+i', 'cmd+alt+shift+i']);
});

/** VS Code's own shortcuts on this system, as its Default Keyboard Shortcuts page lists them, extensions' included. */
async function defaults(): Promise<{ key: string; command: string; when?: string }[]> {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse('vscode://defaultsettings/keybindings.json'));
  const list = doc.getText().replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(list.slice(list.indexOf('['), list.lastIndexOf(']') + 1)) as { key: string; command: string; when?: string }[];
}

test('the keystroke clashes with nothing of VS Code’s but the one the README names', async () => {
  const key = process.platform === 'darwin' ? 'shift+alt+cmd+i' : 'ctrl+shift+alt+i';
  const same = (k: string) => k.split('+').sort().join() === key.split('+').sort().join();
  const all = await defaults();
  assert.ok(all.length > 500, `only ${all.length} shortcuts read`);
  const on = all.filter((b) => same(b.key) && b.command !== COMMAND).map((b) => b.command);
  assert.deepEqual(on, process.platform === 'linux' ? ['workbench.action.chat.openagent'] : []);
  // Listed last wins: ours, where it applies.
  const ours = all.filter((b) => same(b.key));
  assert.equal(ours.at(-1)?.command, COMMAND);
});

export async function run(): Promise<void> {
  // The extension activates on its command; make sure it's loaded before checking registration.
  await vscode.extensions.getExtension('owencorpening.draftsman-mark')?.activate();
  const failures: string[] = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (e) {
      console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
      failures.push(name);
    }
  }
  console.log(`${tests.length - failures.length} passed, ${failures.length} failed`);
  if (failures.length) throw new Error(`${failures.length} extension test(s) failed`);
}
