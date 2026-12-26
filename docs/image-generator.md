# Design note: generated images on the user's own key (version 2)

**Status:** built and tested against made-up answers, and switched off. Nothing the server loads uses `src/image-generator.ts`, there is no setting for it, and the package doesn't include `generators/`. It has never been run against a real service. It opens in version 2 ([SPEC.md, Decision 8](../SPEC.md#decisions-nov-25)).

**What it's for:** when no stock photo fits a passage, an image service draws one. The user pays that service directly, with their own key.

## What it does

It takes two steps, because every picture costs money.

1. **`plan()`** builds the prompt from the article's passage and the style file's `promptStyle`, or takes the user's own wording. It returns the prompt, the model, the size, the host the prompt goes to and the estimated price. It sends nothing and needs no key.
2. **`generate()`** takes the ID of a plan, never a prompt, so what is sent is what was shown. It checks the key and the folder first, makes one request, checks the picture and saves it with its record.

A plan works once. Trying again means another picture to pay for, so it needs a new plan and another yes. Draftsman never repeats a request by itself.

The price comes from the description file. If the file gives none for that size, the price is "unknown".

## The description file

One service per file, like the image sources. [`generators/openai.json`](../generators/openai.json) is the first, and `generators/generator.schema.json` is the format (`npm run schema` writes it).

| Field | What it holds |
| --- | --- |
| `address`, `model` | Where the request goes, and for which model. The address must be https, except on this computer |
| `sizes` | Named sizes in pixels, the default first, each with an optional price in `usd` |
| `auth.env` | The name of the setting that holds the user's key, such as `DRAFTSMAN_OPENAI_KEY`. The key can also be in the keychain, under the file's `id` |
| `params` | Anything else the service takes, such as `quality`, sent as it is |
| `priceNote`, `maxPrompt`, `timeoutSeconds` | What the price leaves out, the longest prompt, and how long to wait |

Another service with the same kind of endpoint needs only a file. It must send the picture itself (`b64_json`), not a link.

## The key

It goes in the request's `Authorization` header and nowhere else. It is taken out of every message, and out of the record. When a service rejects a key, its own words are left out, because they can repeat part of the key.

## What is saved

The picture goes in as it came, under a name nothing has yet, with a `.provenance.json` beside it: `kind: "generated"`, the service, the model asked for and the one that answered, the prompt, the date, the estimated price, and the file's hash. It has no license, creator or source fields.

The credit is fixed in the code, so a description file can't change it: "AI-generated image, made with OpenAI (gpt-image-2.6-flare)".

## When it goes wrong

Each of these has its own message, and leaves no file and no new folder:

| What happened | What the user is told |
| --- | --- |
| The prompt was refused | Change the wording, with the service's reason |
| Credit or a spending limit is used up | Trying again won't help until it's raised |
| Too many requests | How long to wait |
| The key, model or address is wrong | Which one, and where to check it |
| No answer in time, or the connection broke | They may have been charged, so check usage first |
| The answer isn't a whole PNG, JPEG or WebP | The same |
| The picture has the wrong size | Both sizes, and the same |

## Proposed for version 2

**The setting**, in `.draftsman/config.json`: `"imageGenerators": { "openai": true }`, off by default, plus a folder for the user's own description files, as image sources have.

**The tools** in SPEC.md: `style_prompt` returns the plan, and `generate_image` takes its ID. The AI shows the prompt and price and waits for a yes each time. In a batch it stays off unless the user turns on its own `autoAccept` switch. `list_setup` shows whether a key is there.

**Still to do before it opens:**

- Put the picture in the article in one step that `undo_change` can reverse, with the credit under it.
- Teach `review_article`, `render_cover` and `export_article` about `kind: "generated"`. They expect a license check in every photo's record.
- Tell the user that the passage goes to the service, before the first time.
- Run it once for real. Only then is it known that the request is right.
- Read the prices again. Those in `generators/openai.json` are from Dec 25, 2026.

**Still to decide:** whether to refuse a "photo" of a real person or event. An article's reader could take it for a record of what happened, even with the credit.
