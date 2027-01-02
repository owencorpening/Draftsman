# One prompt: what a season of rain barrels taught one garden

A plain draft becomes an article with licensed, credited photos, in Markdown and in Word. The garden and its numbers are made up. The picture in the draft, `garden-plan.png`, was drawn for this demo and left without a credit on purpose.

Set up as in [Before you record](../README.md#before-you-record-turn-google-off).

## What to type

The first message, exactly:

> Using Draftsman, make this document as publish-ready as you can

It needs the file's name, as a second line: `The file is article.md.` or `The file is article.docx.`

The AI changed nothing in the article. In both runs it found that the plan has no credit, asked who made it, offered better alt text and a choice of pull quotes, and said: say "add photos". So the second message, for both:

> Add photos

It found two spots and showed a table of photos for each, with their makers and licenses. It placed none. **The AI goes by titles and hasn't seen the photos, so open the links before you pick.** One of the offers, a "rain barrel" from a public garden, turned out to be the title card of a video.

**Markdown** then needed two more messages, because none of the first photos fit:

3. > None of these fit. Look again on Wikimedia Commons for both: a rain barrel under a downpipe, and straw mulch around tomato plants. I made the plan, so credit it "Plan by the author". Yes to its new alt text. No pull quote, no captions.
4. > 1F and 2D. Then make the copy I can publish from.

**Word** needed one more:

3. > 1C and 2A. I made the plan, so credit it "Plan by the author". Yes to its new alt text. No pull quote, no cover, no captions. Then make a copy I can publish from.

The letters are the ones the AI gave its photos in these runs. 1F is the green barrel, 1C the red one, and 2D and 2A are the same photo of tomatoes in straw. A new run offers others.

I passed over the Pixabay photos on purpose. Pixabay doesn't allow sharing a photo on its own, and this folder keeps each photo as a file that anyone can download.

## The best 20 to 30 seconds

| Run | Film this | Why | The wait to cut |
| --- | --- | --- | --- |
| **Word** (the better one) | Type "Add photos". Cut to the two tables of photos and hold on the license column. Type the reply with your picks. Cut to `article.docx`, open at the red barrel on its stack of bricks, with the credit under it | The whole idea in one shot: you ask, you choose, it's in your Word file. The photo shows just what the paragraph above it advises, a raised barrel | 58 seconds after "Add photos", 40 after the picks |
| **Markdown** | The finished `article.md` in a preview: scroll from the plan to the green barrel, then to the tomatoes, and stop at each credit line. End on `article-export/article.html` in a browser | Before and after, with no waiting. Put the same scroll through `before.md` beside it | None |

A second choice from either run: the first answer, where the AI says that the plan has no credit and asks who made it. It's the clearest 10 seconds of Draftsman catching something.

Leave out the third Markdown message and its answer: 2 minutes of searching, partly because Wikimedia Commons was busy.

## Shot list

For Word, about 2 minutes. Close the document before you type the first message, and open it again for shot 6.

| # | Time | On screen | What to do | Narration |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:15 | `article.docx`, before | Scroll through it slowly | "This is a plain draft. Long paragraphs, two lists, one picture with no credit." |
| 2 | 0:15–0:25 | The AI chat, in the same folder | Type the first message and the file's name | "One request, to the AI I already use." |
| 3 | 0:25–0:45 | The AI's answer | Point at the missing credit, then at "add photos" | "It asks who made my picture, and it hasn't touched my words." |
| 4 | 0:45–1:10 | "Add photos", then the two tables | Point at the license column, then open one link | "Every photo it offers has passed a license check. I open them, because the AI goes by their titles." |
| 5 | 1:10–1:20 | The chat | Type the reply with your picks | "I choose. I made the plan, so it credits me." |
| 6 | 1:20–1:45 | `article.docx`, after | Scroll to each photo and stop at its credit line | "Both photos are in, each with its credit and license underneath. My words haven't changed." |
| 7 | 1:45–1:55 | The `images` folder, then one `.provenance.json` | Open the file and point at `license` | "And there's a record of where each photo came from." |
| 8 | 1:55–2:05 | `article-export/article.html` in a browser | Scroll once | "And a copy to paste into my site." |

For Markdown, show `article.md` in a preview, such as VS Code's, and the rest is the same.

Don't say that the AI looked at the photos before it offered them, or that the pictures are numbered.

## What's in after/

**[markdown/](after/markdown/)**

| File | What it is |
| --- | --- |
| `article.md` | The finished article |
| `garden-plan.png` | The draft's own picture, unchanged |
| `images/water-butt-beside-a-church-wall-wikimedia-119881608.jpg` | Photo by Kolforn, CC BY-SA 4.0 |
| `images/water-butt-beside-a-church-wall-wikimedia-119881608.provenance.json` | Its source, license and credit |
| `images/mulch-in-a-home-garden-wikimedia-113948366.jpg` | Photo by Oprienko, CC BY-SA 4.0 |
| `images/mulch-in-a-home-garden-wikimedia-113948366.provenance.json` | Its source, license and credit |
| `images/what-a-season-of-rain-barrels-taught-one-cover.png` | A link-preview image, made without being asked for. It isn't in the article |
| `images/what-a-season-of-rain-barrels-taught-one-cover.provenance.json` | How it was made |
| `article-export/` | The copy to publish from: `article.html`, `article.md`, `image-list.txt` and numbered copies of the pictures |

**[word/](after/word/)**

| File | What it is |
| --- | --- |
| `article.docx` | The finished article, with the pictures inside it |
| `images/a-red-rain-barrel-wikimedia-116582161.jpg` | Photo by Cornellrockey, CC BY-SA 4.0 |
| `images/a-red-rain-barrel-wikimedia-116582161.provenance.json` | Its source, license and credit |
| `images/mulch-on-a-bed-in-a-home-garden-wikimedia-113948366.jpg` | Photo by Oprienko, CC BY-SA 4.0 |
| `images/mulch-on-a-bed-in-a-home-garden-wikimedia-113948366.provenance.json` | Its source, license and credit |
| `article-export/` | The copy to publish from, as for Markdown |

A photo's `.provenance.json` keeps the alt text from when it was placed. Once a photo was in, the AI looked at it and wrote better alt text, which the article has.

`review_article` on both finished files finds nothing left to fix. No word of the draft changed: only alt text, credit lines and photos are new.

## What Draftsman still didn't do

- **See the photos before offering them.** Its choices come from titles and tags.
- **Tidy a photo's title.** The barrel's credit in Markdown starts with "-2022-06-27", because its title on Commons does.
- **Ask before making the cover** in the Markdown run.
- **Number the pictures.** It offered captions, and I left them off.

## How these runs were done

On 2027-01-02, as described [one folder up](../README.md#how-the-runs-were-done). `after/` is what came out of the first run of each, unedited.
