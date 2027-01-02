# Release day: the steps for 1.0.0

Planned for Jan 12, 2027. Every step is Owen's. Pushing the tag in step 3 is what publishes; nothing before it does.

Rehearsed on 2027-01-01 in a throwaway copy of `main` at `776a4a7`: what was run and what wasn't is [at the end](#what-the-rehearsal-covered).

## What has to be true first

Ask, any day, from an up-to-date `main`:

```bash
cd ~/dev/Draftsman && git switch main && git pull && npm run release:check
```

It only reads. It prints a line for each thing below, with what to do, and ends with YES or NO. It can't see the rows marked "Only you", so a YES still leaves those to check. With no internet or without `gh` it says what it couldn't check, and that isn't a YES.

What it said on 2027-01-02, at `9781ab3`: **NO**. The VS Code run is missing, and CI was still running on the newest commit.

| What | State | How to tell, or what to do |
| --- | --- | --- |
| Main is green, and the checkout is the same | **Changes daily** | CI was running when this was written. The last finished run on `main` had failed on Windows, on a test that [#179](https://github.com/owencorpening/Draftsman/pull/179) corrected |
| 1.0.0 can be prepared, and its tag is free | **Ready** | CI also runs the tests on the prepared version, on every change |
| The name and version are free on npm, the Marketplace and Open VSX | **Ready** | Only 0.1.0 was ever used on npm, in 2020 |
| The site's two pages answer | **Ready** | [Home page](https://owensappliedthinking.com/tools/draftsman/) and [privacy policy](https://owensappliedthinking.com/tools/draftsman/privacy/) |
| The five secrets the workflow uses are stored | **Ready** | `NPM_TOKEN`, `OVSX_PAT` and Google's two on Nov 28, `PRIVATE_NAMES` on Nov 25. That they are stored doesn't mean they still work: see below |
| The pack's public key is in the code | **Open, can wait** | `PACK_PUBLIC_KEY` in `src/pack-license.ts` is `null`, so no pack key unlocks anything. [pack-license.md](pack-license.md), step 1. 1.0.0 can go out without it, but then the pack can't be sold until 1.0.1 |
| The Word panel has a home | **Open, can wait** | Its address answers 404. The plan is in [word-panel-hosting.md](word-panel-hosting.md). The change it needs is written and waits for a yes: merge [oat-tools #240](https://github.com/owencorpening/oat-tools/pull/240). The panel's guide won't work until it is online |
| Google's brand verification of the OAuth client has passed. SPEC.md calls it the release blocker | **Only you** | Google Cloud console, Google Auth Platform, Branding |
| The npm token works on the day | **Only you** | On npmjs.com, Access Tokens, check that it hasn't expired, may publish new packages, and has "Bypass 2FA" on. If not, make a new one and run `gh secret set NPM_TOKEN` |
| The Marketplace trusts the release workflow | **Only you** | marketplace.visualstudio.com/manage, publisher `owencorpening`, Trusted Publishing: repository `owencorpening/Draftsman`, workflow `release.yml` |
| The Open VSX token works | **Only you** | The `owencorpening` namespace exists. On open-vsx.org, Access Tokens, check the token is still there |
| The repo stays public, or the changes for a private one are made | **Only you** | It is public. [Below](#if-the-repo-goes-private). Decide before the tag |

From SPEC.md's definition of done, the items that need Owen:

| Item | State | Evidence |
| --- | --- | --- |
| 1. A new user on a clean machine, finished in under 15 minutes | **Only you** | No record of such a run |
| 2. A recorded run on the demo article in Claude Code | **Ready** | [claude-code-markdown.md](../demo/runs/claude-code-markdown.md) |
| 2. The same in VS Code | **Open** | Use the prompt in [manual-client-checks.md](manual-client-checks.md) and save the run as `demo/runs/vscode-markdown.md` |
| 16. Three real articles made with it and published | **Only you** | Nothing in the repo says which |
| 17. Word: the recorded run | **Ready** | [claude-code-word.md](../demo/runs/claude-code-word.md) |
| 17. Word: the author opens the result in Word | **Only you** | Nothing in the repo says so |
| 18. Google Docs: the recorded run | **Ready** | [claude-code-gdocs.md](../demo/runs/claude-code-gdocs.md), [#22](https://github.com/owencorpening/Draftsman/issues/22) closed |

**Changed since January 1:** the demo article's run in Claude Code is recorded, so only the VS Code half of item 2 is left. CI now tests the prepared version. The Word panel's home went from a question to a pull request to merge. The rest is as it was.

## The steps

Run them in order, on one day: once step 2 is merged, the plugin asks npm for `draftsman@1.0.0`, which exists only after step 3.

### 1. Prepare the version

CI tests the prepared version on every change, so this should hold no surprise. To see it for yourself a few days early, run this step and throw it away: `git worktree remove --force ~/dev/Draftsman-release && git branch -D release-1-0-0`.

In a worktree of its own, so that nothing in the main checkout is touched:

```bash
cd ~/dev/Draftsman && git fetch origin
git worktree add -b release-1-0-0 ~/dev/Draftsman-release origin/main
cd ~/dev/Draftsman-release && npm ci
npm run release:prepare -- 1.0.0
npm ci && npm run test-browser && npm run lint && npm run typecheck && npm test
npm pack --dry-run 2>&1 | tail -12
```

**It worked if** the script says `Prepared 1.0.0 in 18 files`, the tests pass, and `npm pack` names `draftsman-1.0.0.tgz`.

**If the script stops,** it has written nothing. It names the file and line; correct `WORDING` in `scripts/prepare-release.ts` and run it again.

Read `git diff` on README.md and CHANGELOG.md: that is what people will see.

### 2. Merge it and wait for green

```bash
git commit -am "Prepare 1.0.0" && git push -u origin release-1-0-0
gh pr create --base main --title "Prepare 1.0.0" --body "Made by npm run release:prepare -- 1.0.0."
sleep 10; gh pr checks --watch
gh pr merge --merge
git fetch origin && git checkout --detach origin/main
gh run watch $(gh run list --workflow ci.yml --branch main --commit $(git rev-parse HEAD) --limit 1 --json databaseId --jq '.[0].databaseId')
```

**It worked if** the last command ends with every job ticked, and `git show HEAD:package.json | grep '"version"'` says 1.0.0.

**If CI fails,** nothing is published. Fix it with a normal pull request, and don't tag until `main` is green. To call the day off, revert the merge.

### 3. Push the tag. This publishes

Last look, from `origin/main` as step 2 left it: `npm run release:check` ends with YES, and so do you on the rows only you can see.

```bash
npm run release:check          # must end with YES
git tag v1.0.0 origin/main && git push origin v1.0.0
sleep 10; gh run watch $(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')
```

The workflow runs these jobs in this order, and each waits for the one before:

1. Check the tag against the version numbers.
2. Test and package the VS Code extension.
3. Build, test and publish to **npm**.
4. Publish the extension to the **Marketplace**, then to **Open VSX**. Beside it, build the Claude Desktop package.

### 4. Check what people will get

```bash
npm view draftsman version                          # 1.0.0
cd "$(mktemp -d)" && npx -y draftsman@1.0.0 </dev/null; echo "exit $?"   # starts and ends, no error
curl -s https://open-vsx.org/api/owencorpening/draftsman-mark | grep -o '"version":"[^"]*"' | head -1
```

- **Marketplace:** open [the extension's page](https://marketplace.visualstudio.com/items?itemName=owencorpening.draftsman-mark). It can take some minutes to appear.
- **Claude Code:** `/plugin marketplace add owencorpening/Draftsman`, `/plugin install draftsman@draftsman`, then ask it to list the image spots in a copy of `demo/article.md`.
- **Google sign-in:** `npx -y draftsman@1.0.0 google-sign-in`. This is the first build with the built-in client, so it is the first time this can be tried as a user. The consent screen must say Draftsman and not warn that the app is unverified.

### 5. Close the door behind it

- Open VSX: register the trusted publisher on open-vsx.org (`owencorpening.draftsman-mark`, repository `owencorpening/Draftsman`, workflow `release.yml`), then `gh secret delete OVSX_PAT`.
- npm: **before February 28, 2027** move off the stored token. npm is targeting that day to expire tokens that publish without 2FA ([GitHub changelog, Dec 14, 2026](https://github.blog/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/)). Now that the package exists, its settings on npmjs.com have "Trusted Publisher": the same repository and workflow, with `npm publish` allowed. Then take `NODE_AUTH_TOKEN` out of `release.yml` and delete the secret.

### 6. Claude Desktop package and registry entry

[claude-desktop-package.md](claude-desktop-package.md), steps 2 and 3. Nobody has installed the package in Claude Desktop yet, so do its step 1 first. This can wait for another day.

### 7. The Word panel

[word-panel-hosting.md](word-panel-hosting.md), "Owen's steps", from step 4. This can wait too.

### 8. Tidy up, then tell people

```bash
git -C ~/dev/Draftsman worktree remove ~/dev/Draftsman-release
```

Close PR #79, which this replaces. The LinkedIn post comes after step 4, not before.

## If it stops halfway

First find out what is out. Each of these is independent:

```bash
npm view draftsman version
curl -s https://open-vsx.org/api/owencorpening/draftsman-mark | grep -o '"version":"[^"]*"' | head -1
gh run view $(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')
```

Set `RUN` to the run's number: `RUN=$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')`

| What is out | Do this |
| --- | --- |
| **Nothing,** and the cause is outside the code (a token, npm or GitHub down) | Put it right (`gh secret set NPM_TOKEN`), then `gh run rerun $RUN --failed`. Same tag |
| **Nothing,** and the code has to change | `git push origin :refs/tags/v1.0.0 && git tag -d v1.0.0`, fix it on `main` with a pull request, tag again. Safe only because nothing was published |
| **npm, but not both stores** | `gh run rerun $RUN --failed`, after putting right what failed. See below |
| **npm and both stores, not the Claude Desktop package** | `gh run rerun $RUN --failed`. It publishes nothing |

### npm is out and a store isn't

**Nothing is broken for anyone.** The server, the skills and the plugin come from npm and this repo. Only the Ctrl+Alt+Shift+I keystroke waits for the stores. Don't unpublish from npm, and don't move the tag: `1.0.0` can never be used again on npm, even after unpublishing ([npm's policy](https://docs.npmjs.com/policies/unpublish)).

- **Neither store:** read the failed step. If it is the Marketplace's trust policy, correct it there, then `gh run rerun $RUN --failed`. Only the failed jobs and those after them run again, so npm isn't touched.
- **The Marketplace has it, Open VSX doesn't:** the same command. The Marketplace step says "already published. Skipping publish." and the run goes on to Open VSX. Any other failure still stops it. If Open VSX wants a token, set it first: `gh secret set OVSX_PAT`.
- **Always `--failed`,** not "Re-run all jobs": that one stops at npm, which refuses a version it already has.
- **Open VSX says the version is published but was removed, or isn't active:** the run stops, on purpose. Nobody can install that version yet. Look at the extension's page on open-vsx.org before anything else.
- **The extension itself has to change:** that is 1.0.1, for everything. The tag must match all version numbers.

### 1.0.0 is out and something is badly wrong

Fix it forward. Merge the fix with a line under a new `## Unreleased` heading in CHANGELOG.md, then do steps 1 to 4 with `1.0.1`. If people should stop using 1.0.0 meanwhile: `npm deprecate draftsman@1.0.0 "Use 1.0.1: <what was wrong>"`.

## If the repo goes private

It is public today, with no stars and no forks. [PR #143](https://github.com/owencorpening/Draftsman/pull/143) raises this. What changes for other people and for us:

| What | If private |
| --- | --- |
| Publishing to npm | Fails as the workflow is now: npm takes no provenance from a private repository. PR #143 fixes that. The package then has no provenance, and people can't check what it was built from |
| Publishing to the Marketplace | A trust policy for a private repository has to be used within 48 hours of making it, or made again ([VS Code docs](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)) |
| Installing the plugin in Claude Code or VS Code | Stops for everyone else. Both guides and the README install from this repo |
| `npx -y draftsman` in any other app | Still works: it comes from npm. But those people have to get the skills another way |
| The Claude Desktop package | Can't be downloaded: it hangs on a GitHub release here, and the registry entry points to that file |
| Help and support | The README's, guides', Word panel's, site's and both stores' links to the repo and its issues give a 404. There is no other place to report a problem |
| Image searches | They still work, but the contact address Draftsman sends to the image sources (`src/version.ts`) gives a 404 |
| CI | Comes out of the account's included amount, $12 a month on GitHub Free. One CI run here is about 5 Linux and 6 Windows minutes, so about $0.09 at [GitHub's rates](https://docs.github.com/en/billing/reference/actions-runner-pricing). December had 229 runs: about $20. More than half of it is the Windows job |
| The source | Anyone with the npm package still has the compiled code, skills and styles. Copies already cloned stay out there |

The choices:

1. **Stay public.** Nothing to do. PR #143 changes nothing while the repo is public, so it can be merged or left.
2. **Private code, public front door.** A small public repo holds the plugin files, skills, guides, releases and issues; this one goes private. Everything in the table that points here has to point there. That is days of work, so not before Jan 12.
3. **Release public, decide later.** Going private after the release breaks installs and links for people who already have them, where doing it before breaks nobody's.
4. **Private now.** Merge #143 first. Then the plugin install, the Claude Desktop package and support have no working route on release day, and the README has to say so.

## PR #79

Not needed any more. It does by hand, on a `main` from Dec 23, what `npm run release:prepare` does on today's:

- **Every file it changes,** the script changes too, to the same words.
- **What it lacks:** the Word panel's guide and its row in docs/README.md, and docs/competitors.md. All came later and say "not released".
- **It can't be merged as it is:** conflicts in README.md, docs/README.md and both lockfiles.

It is Owen's to close.

## What the rehearsal covered

On 2027-01-01, in a copy that was thrown away:

- **Run:** the prep for 1.0.0, lint, the type check, the tests, `npm pack`, and packaging the extension.
- **It found two blockers, now fixed:** two tests, of the prep script and of the Word panel's guide, passed on `main` and failed once the version was 1.0.0. The release workflow runs them before it publishes, so the release would have stopped there.
- **Also fixed:** the script couldn't prepare a 1.0.1.
- **Not run, because only the release can:** signing in to npm and the stores, the build with Google's client, and the workflow itself. The commands in steps 2 to 5 and "If it stops halfway" come from the workflow and the services' documentation.
