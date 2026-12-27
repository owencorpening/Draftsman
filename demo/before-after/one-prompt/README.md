# One prompt: what a season of rain barrels taught one garden

A plain draft becomes an article with licensed, credited photos. The garden and its numbers are made up. The picture in the draft, `garden-plan.png`, was drawn for this demo and left without a credit on purpose.

Set up as in [Before you record](../README.md#before-you-record-turn-google-off).

## What to type

The prompt, exactly:

> Using Draftsman, make this document as publish-ready as you can

It needs the file's name, as a second line: `The file is article.md.` or `The file is article.docx.`

**Markdown** needed two replies:

1. > A for the first section. D and E don't show straw mulch, so look again on Wikimedia Commons for the second one. Yes to the alt text. No pull quote.
2. > I. It shows straw around tomato plants.

The letters are the ones the AI gave its photos. In that run, A was "Rainwater drums, Marennes, France" and I was "Mulching in a backyard garden".

**Word** needed none. The AI chose and placed both photos itself, which the skill says it shouldn't ([#106](https://github.com/owencorpening/Draftsman/issues/106)). A new run may stop and ask.

## Shot list

For Markdown, about 2 minutes. Show `article.md` in a preview, such as VS Code's.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | `article.md`, before | Scroll through it slowly | "This is a plain draft. Long paragraphs, two lists, one picture. Nothing in it says where a photo should go." |
| 2 | 0:20–0:30 | The AI chat, in the same folder | Type the prompt and the file's name | "One request, to the AI I already use." |
| 3 | 0:30–0:55 | The AI's photo options, with sources and licenses | Point at the license column, then open one link | "It read the draft and picked the two sections that need a photo. Every photo it offers has passed a license check." |
| 4 | 0:55–1:10 | The chat | Type the first reply | "I pick one. The others don't show what I mean, so I ask again." |
| 5 | 1:10–1:20 | The new options | Type the second reply | "That's the one." |
| 6 | 1:20–1:45 | `article.md`, after | Scroll to each photo and stop at its credit line | "Both photos are in, each with its credit and license underneath. My words haven't changed." |
| 7 | 1:45–1:55 | The `images` folder, then one `.provenance.json` | Open the file and point at `license` | "And there's a record of where each photo came from." |
| 8 | 1:55–2:10 | `article-export/article.html` in a browser | Point at the red box | "The copy to publish still warns me about my own picture: it has no record of where that came from." |

For Word, show `article.docx` before, close it, type the prompt, then open it again for shots 6 and 7. Leave out shots 4, 5 and 8: there were no replies, and Draftsman exports only Markdown so far.

Don't say that the pictures are numbered, or that Draftsman checked the plan's credit in Word. It did neither.

## What's in after/

**[markdown/](after/markdown/)**

| File | What it is |
| --- | --- |
| `article.md` | The finished article |
| `garden-plan.png` | The draft's own picture, unchanged |
| `images/drums-collecting-rainwater-wikimedia-34082411.jpg` | Photo by JLPC, CC BY-SA 3.0 |
| `images/drums-collecting-rainwater-wikimedia-34082411.provenance.json` | Its source, license and credit |
| `images/straw-mulch-around-tomato-plants-in-a-home-garden-wikimedia-113948366.jpg` | Photo by Oprienko, CC BY-SA 4.0 |
| `images/straw-mulch-around-tomato-plants-in-a-home-garden-wikimedia-113948366.provenance.json` | Its source, license and credit |
| `images/what-a-season-of-rain-barrels-taught-one-cover.png` | A link-preview image, made without being asked for. It isn't in the article |
| `images/what-a-season-of-rain-barrels-taught-one-cover.provenance.json` | How it was made |
| `article-export/` | The copy to publish from: `article.html`, `article.md`, `image-list.txt` and numbered copies of the pictures |

**[word/](after/word/)**

| File | What it is |
| --- | --- |
| `article.docx` | The finished article, with the pictures inside it |
| `images/rain-barrel-collecting-water-from-a-roof-wikimedia-122928590.jpg` | Photo by Michael32710, CC BY-SA 4.0 |
| `images/rain-barrel-collecting-water-from-a-roof-wikimedia-122928590.provenance.json` | Its source, license and credit |
| `images/vegetable-bed-mulched-with-straw-wikimedia-113948366.jpg` | Photo by Oprienko, CC BY-SA 4.0 |
| `images/vegetable-bed-mulched-with-straw-wikimedia-113948366.provenance.json` | Its source, license and credit |
| `images/rain-barrel-collecting-water-from-a-roof-wikimedia-1171603.jpg` | Photo by Jan Tik, CC BY 2.0. The AI placed it, looked at it and took it out again |
| `images/rain-barrel-collecting-water-from-a-roof-wikimedia-1171603.provenance.json` | Its source, license and credit |
| `images/what-a-season-of-rain-barrels-taught-one-cover.png` | A link-preview image. It isn't in the article |
| `images/what-a-season-of-rain-barrels-taught-one-cover.provenance.json` | How it was made |

A photo's `.provenance.json` keeps the alt text from when it was placed. Where the AI improved the alt text afterwards, the article has the newer one.

## What's missing

| Piece | Markdown | Word | Issue |
| --- | --- | --- | --- |
| "Figure 1", "Figure 2" and captions on the photos | Missing | Missing | [#100](https://github.com/owencorpening/Draftsman/issues/100) |
| A warning that the plan has no credit | Only in the exported copy | Missing | [#103](https://github.com/owencorpening/Draftsman/issues/103) |
| The rejected photo gone from the file | Fine | Still inside `article.docx` | [#104](https://github.com/owencorpening/Draftsman/issues/104) |
| The AI seeing the plan, to improve its alt text | Done | Can't see it | [#105](https://github.com/owencorpening/Draftsman/issues/105) |
| Asking before placing a photo | Asked | Didn't ask | [#106](https://github.com/owencorpening/Draftsman/issues/106) |
| A copy to publish from | Made | Not made: `export_article` has taken Word files only since 2026-12-27, after this run | [#82](https://github.com/owencorpening/Draftsman/issues/82) |

`review_article` on both finished files finds nothing left to fix. It doesn't look for the pieces above.
