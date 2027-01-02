# Where the Word panel is served from

The Word panel is a small web page. Word keeps only its manifest, a file of addresses, and loads the page from those addresses each time the panel opens. So the panel needs a home on the web before anyone can use it, free or paid. On 2027-01-01 the build's default address, `https://owensappliedthinking.com/draftsman/word-panel/`, answered 404.

This is the plan. Nothing in it has been published. Pages cited here were read on 2027-01-01.

## Recommendation

**Serve it from the site itself, at the default address the build already has.** It costs nothing, needs no new account and no DNS change, and the address is Owen's own, so the files can move to another host later without the address changing.

**What Owen has to agree to:** one more exception to the site's "no other JavaScript" rule (oat-tools, `tools/site/README.md`), for the panel's two pages, copied as they are with no visitor counter and no security policy added.

## The three choices

| | The site (GitHub Pages) | Cloudflare static hosting | A GitHub Pages site of its own |
| --- | --- | --- | --- |
| Address | `owensappliedthinking.com/draftsman/word-panel/` | `<name>.pages.dev`, `<name>.<account>.workers.dev`, or a subdomain such as `panel.owensappliedthinking.com` | `owencorpening.github.io/<repo>/`, or a subdomain |
| Cost | None; the site is already there | None: static requests are "free and unlimited" [1] | None while its repo is public; a private repo needs a paid plan [2] |
| https | On and enforced (GitHub's Pages settings for oat-web, read with `gh api`) | Yes | Yes, automatic on github.io [3] |
| Caching | 10 minutes: `cache-control: max-age=600`, measured on the live site. It can't be changed: GitHub Pages can't send headers of our own | Browsers check for a new file every time (`max-age=0, must-revalidate`), and it can be changed [4] | 10 minutes, as for the site |
| Limits that matter | 100 GB a month, soft [2]. The panel is about 340 KB, so roughly 290,000 first loads | 20,000 files, 25 MiB each [5] | As for the site |
| Who publishes | The "Publish site" workflow in the private repo that holds the articles, which Owen starts or which runs on any push to that repo's `main` | Owen or a workflow with a Cloudflare token | A push to that repo |
| Needs from Owen | A yes to the script exception | For a subdomain: on Pages a CNAME record [6]; on Workers the whole domain moved to Cloudflare [7]. DNS is at Porkbun today (`dig NS`) | A new public repo, and a CNAME record for a subdomain |
| Going back | Revert, publish again | One command, `wrangler rollback` [8] | Revert, push |

Why not the others:

- **Cloudflare** is the better host technically (fresh files at once, own headers, quick rollback). But `workers.dev` is, in Cloudflare's words, for "personal or hobby projects that aren't business-critical" [9], and a good address there means DNS work in release week. Its Workers hosting also serves `foo.html` at `/foo` by default, so `html_handling` would have to be set to keep the manifest's addresses as they are ([source](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/), read 2027-01-01). It is where to go if the 10 minutes or the missing headers ever hurt.
- **Its own Pages site** adds a repo to look after and gains only separation from the site. Serving it from the Draftsman repo isn't safe: if that repo goes private, Pages stops on the free plan [2].

One rule to keep in mind: GitHub Pages may not be used for a site "primarily directed at either facilitating commercial transactions or providing commercial software as a service", or for sending passwords or card numbers [2]. The site is mostly articles, the panel does its work on the reader's own computer, and the pack key is checked there and sent nowhere. Checkout has to stay on the payment service's own pages. That is our reading, not GitHub's ruling.

## The layout

The build's output, unchanged, in oat-tools at `tools/site/static/draftsman/word-panel/`:

```
manifest.xml   taskpane.html   taskpane.css   taskpane.js   commands.html
LICENSE.txt    THIRD-PARTY-LICENSES.txt
assets/        icon-16.png … icon-128.png, license.txt
```

Everything under `static/` is copied to the same path on the site. It can't be put in oat-web directly: each publish replaces all of oat-web with the new build.

The site builder needs a small change first (the exception above):

- Without it the build stops: "static page draftsman/word-panel/commands.html has a script; only … may".
- Allowing the script isn't enough. The builder would also add the visitor counter, preview tags, a sitemap entry and a security policy to both pages. In a browser that policy blocked a style and a Microsoft frame that Office.js loads, and the counter would run beside people's documents. So the two pages must be copied as they are.
- Cutrate's tool is already copied untouched, but the builder demands that such a page have its own policy starting `default-src 'none'`. The panel has none, because which addresses Office.js needs inside Word has to be found out in Word. So this needs its own rule, with that reason in it.

## Checked on this computer

2027-01-01, with Draftsman at `ac57ac2` and a throwaway copy of the site builder with that change:

- The panel built with no `--base`, put in the layout above and run through the builder with no articles, came out byte for byte the same, with no sitemap entry.
- Served over http from the site's root, every address in the manifest was found, read from the manifest itself:

| File | Status | Type |
| --- | --- | --- |
| `manifest.xml` | 200 | `application/xml` |
| `taskpane.html`, `commands.html` | 200 | `text/html` |
| `taskpane.css` | 200 | `text/css` |
| `taskpane.js` | 200 | `text/javascript` |
| `assets/icon-16.png`, `-32`, `-64`, `-80` | 200 | `image/png` |

- GitHub's server wasn't tested with these files. It sends the site's present `.js` files as `application/javascript`, which browsers treat the same.
- In Chrome for Testing the page, its style, its script and Office.js loaded. Outside Word it stays at "Reading the document…", as there is no document.
- Not tested: Word itself. That needs the https address, and is step 7 below.
- The two commands in steps 4 and 6 were tried in a throwaway clone with its own `v1.0.0` tag: the copy took 11 seconds and passed Microsoft's validator, and the check passed on a web server on this computer. `test/word-panel-release.test.ts` tries them with a missing file, a wrong type, an old build, other addresses and a folder with something else in it.
- `test/word-panel.test.ts` fails if the build's default address and this page stop agreeing.

## When the panel changes

**New build, same addresses** (nearly every time). People do nothing: Microsoft says web application updates "don't require any action from your users" [10]. They get it the next time they open the panel, up to 10 minutes after it is published. Icons can stay old until Word is restarted.

For those 10 minutes someone may get the new page with the old script, or the other way round. Opening the panel again later settles it. If it ever causes trouble, give the script's address a version in the build.

**A changed manifest** (a new button, name, permission or address). Every user has to add the manifest again, and its version number has to go up [10]. The build takes the version from `package.json`. Keep such changes rare.

**Going back.** Revert the commit in oat-tools that put the new build in, and publish again. `$ARTICLES` is `owencorpening/` and the name of the private repo the site is built from; oat-tools' `tools/site/README.md` names it in its first line, and this page doesn't because the repo is private.

```bash
cd ~/dev/oat-tools && git switch main && git pull
git log --oneline -- tools/site/static/draftsman/word-panel   # the newest line is the build to undo
git revert --no-edit <commit> && git push
ARTICLES=owencorpening/<the private repo>
gh workflow run publish-site.yml --repo $ARTICLES
```

Nobody has to add the manifest again, and pack keys stay, since the address is the same.

**If the address changes later.** Installed manifests keep asking the old one.

- Same host name, other server: move the whole site, or put a proxy in front. Nobody notices.
- Another host name: every user has to add the new manifest, and type the pack key again, because the browser keeps it per site. A redirect doesn't replace that: on desktop, Word opens a page on a domain the manifest doesn't list in a separate browser window [11].
- So whatever happens, keep serving the panel at the old address too. With GitHub Pages that costs nothing.

Because installed panels load whatever is at this address, anyone who can push to oat-tools, oat-web or the articles' repo can change a program that reads and writes people's documents. Keep two-factor sign-in on, and give nobody else write access to those three.

## Getting the manifest before there is a store listing

The manifest is published with the panel, at `https://owensappliedthinking.com/draftsman/word-panel/manifest.xml`. Link to it with `<a href="…/manifest.xml" download>`, because a plain link shows the XML in the browser. Then:

- **Word on the web:** Home, Add-ins, More Settings, Upload My Add-in, pick the file. It is kept in that browser only, and goes when its data is cleared [12].
- **Mac:** put the file in `~/Library/Containers/com.microsoft.Word/Data/Documents/wef`, restart Word, then Home, Add-ins [13].
- **Windows:** a shared folder set up as a trusted catalog [14]. It is a lot to ask of a buyer.
- **A company on Microsoft 365:** its administrator can deploy the add-in to everyone from the admin center [15].

Microsoft calls the first three ways testing, "not for production add-ins" [15]. They work, but tell buyers plainly until the panel is in Microsoft's Marketplace. For a single buyer on Windows, Word on the web is the easy way.

## Owen's steps

1. **Agree to the script exception:** answer yes on [oat-tools #233](https://github.com/owencorpening/oat-tools/issues/233). Claude then changes the site builder and its README. Steps 4 to 7 wait for that.
2. **Make the pack's key pair**, if it isn't made yet, and commit the public half: step 1 in [pack-license.md](pack-license.md). Without it the panel is free-only.
3. **Release 1.0.0** as planned. Job 1660 (other people's license texts in the packages) has to be in it: the panel's script contains xmldom, jszip and zod, and the build strips their notices.
4. **Copy the panel from the release into the site:**

   ```bash
   cd ~/dev/Draftsman && git switch main && git pull && git fetch --tags && npm ci
   git -C ~/dev/oat-tools switch main && git -C ~/dev/oat-tools pull
   npm run word-panel:copy -- v1.0.0 ~/dev/oat-tools/tools/site/static/draftsman/word-panel
   ```

   It builds the tag in a throwaway worktree, has Microsoft's validator check the manifest, and copies the files. It stops, and changes nothing, if the tag isn't there, the manifest has other addresses than the default ones, or the folder holds anything but an earlier build of the panel. It commits nothing. If it says the release has no public pack key, step 2 isn't in the release.
5. **Commit it.** This one is yours:

   ```bash
   cd ~/dev/oat-tools && git add tools/site/static/draftsman/word-panel
   git commit -m "Site: Draftsman's Word panel 1.0.0" && git push
   ```

   From here on any publish puts it online, also one started by an article.
6. **Publish, then check every file.** The publish run is yours. Fill in the private repo's name first (see "Going back"):

   ```bash
   ARTICLES=owencorpening/<the private repo>
   gh workflow run publish-site.yml --repo $ARTICLES
   sleep 5; gh run watch --repo $ARTICLES $(gh run list --repo $ARTICLES --workflow publish-site.yml --limit 1 --json databaseId --jq '.[0].databaseId')
   cd ~/dev/Draftsman
   npm run word-panel:check -- https://owensappliedthinking.com/draftsman/word-panel/manifest.xml --same-as ~/dev/oat-tools/tools/site/static/draftsman/word-panel
   ```

   The check only reads. It asks for every file the manifest names and every file in the layout, prints each one's status and type, compares it with the one you committed, and ends with PASS or FAIL. A FAIL in the first ten minutes can be GitHub still deploying, or its cache: run it again.
7. **Once it says PASS, open it in Word.** Only you can do this one: download the manifest from that address, add it in Word on the web as above, and click **Check document** on the Home tab. The strip should fill in. Try Jump and Skip, then a pack key and Apply. Then do the same in desktop Word.
8. **Only then** tell people about it: the pack page (job 1580) and the guide (job 1590) can link to the manifest. Three pages say the panel isn't online yet, so change them then: [docs/README.md](README.md), "The side panel" in [the Word guide](getting-started/word.md) and "Known limits" in the [release notes](release-notes-1.0.md).

## Sources

All read 2027-01-01.

1. [Cloudflare Workers, static assets: billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
2. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
3. [GitHub Pages: securing your site with HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)
4. [Cloudflare Workers, static assets: headers](https://developers.cloudflare.com/workers/static-assets/headers/)
5. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
6. [Cloudflare Pages: custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
7. [Cloudflare Workers: custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
8. [Cloudflare Workers: rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)
9. [Cloudflare Workers: workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
10. [Microsoft: update and maintain your Office Add-in](https://learn.microsoft.com/en-us/office/dev/add-ins/publish/maintain-breaking-changes)
11. [Microsoft: the add-in only manifest, AppDomains](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/xml-manifest-overview)
12. [Microsoft: sideload to Office on the web](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-office-add-ins-for-testing)
13. [Microsoft: sideload on Mac](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac)
14. [Microsoft: sideload from a network share on Windows](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins)
15. [Microsoft: deploy and publish Office Add-ins](https://learn.microsoft.com/en-us/office/dev/add-ins/publish/publish)
