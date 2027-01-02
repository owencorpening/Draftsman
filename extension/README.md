# Draftsman: Mark Image Spot

Press **Ctrl+Alt+Shift+I** (**Cmd+Alt+Shift+I** on a Mac) while you write in markdown, say in a few words what the picture should show, and a marker goes into your draft. Keep writing; find the picture later.

**This is half of a pair.** The extension only marks the spot. Filling it is the work of [Draftsman](https://github.com/owencorpening/Draftsman), a set of tools for the AI app you already use, such as GitHub Copilot or Claude Code. It finds the markers, searches for images whose license allows it, and puts one in with its credit. To get it, follow [the install steps](https://github.com/owencorpening/Draftsman/blob/main/docs/getting-started/vscode.md#install).

## What it puts in your draft

```markdown
![drought map of Texas](draftsman:pending)
```

That is an ordinary markdown image with your words as its alt text. Until it's filled, a preview shows a missing picture there.

- On a blank line, it goes right there. Inside a paragraph, it goes after it, so the paragraph stays whole and your cursor stays where you were.
- With several cursors, it goes at the main one: one description is one picture.
- It works in markdown files and in a new file you haven't saved yet. Anywhere else, and in a read-only file, it says why not.
- You can also run **Draftsman: Mark Image Spot** from the Command Palette.

The extension uses no AI, no network and no account.

## If the keystroke does something else

On Linux, VS Code uses the same keys to open its chat in agent mode. In a markdown file this extension takes them; everywhere else they still open the chat. On a keyboard where AltGr+Shift+I types a letter, such as Í, the two can clash on Windows. To pick other keys, run **Preferences: Open Keyboard Shortcuts** and search for **Mark Image Spot**.

Questions and faults: [Draftsman's issues](https://github.com/owencorpening/Draftsman/issues).
