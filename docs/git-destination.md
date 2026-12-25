# Design note: images in your own git repo (version 2)

**Status:** built and tested, and switched off. Nothing the server loads uses `src/git-destination.ts`, and there is no setting for it yet. It opens in version 2 ([SPEC.md, Decision 8](../SPEC.md#decisions-nov-25)).

**What it's for:** some platforms take an image by its link. The git destination puts a finished image in a repo the writer owns and returns its public address.

## What it does

1. Copies the image and its provenance file to a folder in a clone the user named.
2. Commits those two files only, on the branch the clone is on. Anything else the user has changed or staged stays as it was.
3. Pushes with the user's own git and sign-in. Draftsman stores no token and never sees one.
4. Opens the address without signing in, and checks that it shows that image. If the GitHub repo is private, it says so.

On GitHub the address is `https://raw.githubusercontent.com/<owner>/<repo>/refs/heads/<branch>/<path>`. Any other host needs a pattern from the user.

## When it refuses

It checks these before writing anything, so the clone is unchanged:

- the clone is in the middle of a merge, rebase, cherry-pick, revert or bisect, or isn't on a branch
- there is no remote, it can't be reached, or it has commits the clone doesn't
- the user has commits of their own that aren't pushed, because pushing the image would publish them too
- the folder is outside the clone, or in Git LFS (GitHub's raw links don't show LFS files)
- the image has no matching provenance file
- the host isn't GitHub and has no pattern

If git refuses the commit, because of a hook or `.gitignore`, the files are taken out again. If the push fails, the commit stays in the clone, and the message gives its ID, branch and path. Trying again pushes that same commit. It never forces a push or rewrites history.

## The same image twice

If the last commit already has the same image under the same name, there is no second commit and the address is the same. If a different file has the name, the new image gets the start of its hash added: `harbour-3f9a01c2.png`. No file is ever overwritten.

## What goes public

The provenance file beside the article can hold paths on the user's computer, the link to their Google Doc, or a Sheet they didn't share. The copy that is pushed leaves those out. It keeps the source, license, credit and check.

## Undo

Undo in the article and the pushed file are separate. `undo_change` puts the article back; the image stays in the repo, because another article or a published post may be using its address. The AI should say so after an undo. To remove the image, the user deletes it in their repo, and it stays in the repo's history.

## Proposed for version 2

**The setting**, in `.draftsman/config.json`:

```json
{
  "gitDestination": {
    "clone": "~/sites/pictures",
    "folder": "images",
    "publicUrl": "https://pictures.example.com/{path}"
  }
}
```

Only `clone` is required. `publicUrl` can use `{host}`, `{owner}`, `{repo}`, `{branch}` and `{path}`. Its schema is `GitDestinationSettings`, ready to add to `Config`.

**The question to the user.** Nobody is asked during setup. The first time a user wants image links, the AI asks: "Which clone should your images go to? Everything in a public repo can be seen by anyone, and stays in its history." A tool like `set_image_folder` saves the answer. `list_setup` then shows the clone, folder, branch and remote.

**The tool**, `push_image`, takes an image Draftsman finished and returns the address. The AI asks before the first push of a session and names the repo. In a batch it stays off unless the user turns on its own `autoAccept` switch, as with tables, because a push is public.

**Still to decide:**

- Should the article use the new address in place of the local file? If so, that should be a separate change that `undo_change` can reverse.
- Do the sources' terms allow it? A public repo hands out the image file by itself, which some photo sites' licenses limit. Check each source's terms before offering this for stock photos.
