# Long articles

Draftsman works on a report of 120,000 words, about 300 pages. In markdown nearly everything is instant. In a Word file of that size, each change takes 4 to 9 seconds.

## What is different in a long article

- **Lists come in parts.** AI apps cut or refuse an answer that is too long, and the AI then works from half a list without knowing. So `read_article`, `find_slots`, `find_tables`, `find_lists`, `find_blockquotes` and `review_article` give about 20,000 characters at a time. Each part says that it is one and where the next starts.
- **Some answers are cut.** After an edit that renumbers hundreds of references, and after an export, the lists in the answer stop at the same length and say how many items aren't shown. The article has every change, and the export's `image-list.txt` has every picture.
- **Links are checked many at once, but never more than 3 at one site.** A site that doesn't answer, or asks for fewer requests, isn't asked about its other links, and they are listed as not checked. After 30 seconds no new check starts, because many AI apps stop waiting after a minute. The answer then says how many links are left, and the next review checks only those.

One thing isn't cut: a single line of the article. `read_article` always gives whole lines, so one paragraph of 50,000 characters comes as one answer.

## Times

In seconds, to the first answer, on January 2, 2027, on a laptop with an AMD Ryzen 7 5700U and 14 GB of memory, running Linux and Node 24. Other programs were busy on it, so a quiet computer is faster. The articles are made up. For every thousand words they have about 9 links, a table, two pictures with captions, two references, a list, a quotation and an empty image spot.

| Tool | 5,000 md | 5,000 Word | 30,000 md | 30,000 Word | 120,000 md | 120,000 Word |
| --- | --- | --- | --- | --- | --- | --- |
| `read_article` | under 0.1 | 0.4 | under 0.1 | 0.5 | 0.1 | 1.7 |
| `find_slots` | under 0.1 | 0.3 | under 0.1 | 0.4 | under 0.1 | 1.8 |
| `find_tables` | under 0.1 | 0.3 | under 0.1 | 0.4 | 0.1 | 1.7 |
| `find_lists` | under 0.1 | 0.1 | under 0.1 | 0.3 | under 0.1 | 1.4 |
| `find_blockquotes` | under 0.1 | 0.1 | under 0.1 | 0.3 | under 0.1 | 1.7 |
| `view_picture` | under 0.1 | 0.1 | under 0.1 | 0.4 | under 0.1 | 2.0 |
| `review_article`, links not checked | under 0.1 | 0.1 | 0.1 | 0.3 | 0.2 | 1.7 |
| `review_article` | 1.2 | – | 6.3 | – | 24.7 | – |
| `export_article` | 0.1 | 0.5 | 0.5 | 1.4 | 4.1 | 7.5 |
| `plan_batch` | under 0.1 | 0.1 | under 0.1 | 0.4 | 0.1 | 1.4 |
| `apply_change` | under 0.1 | 0.5 | under 0.1 | 1.1 | under 0.1 | 4.4 |
| `undo_change` | under 0.1 | 0.5 | under 0.1 | 1.2 | under 0.1 | 5.2 |
| `place_image` | under 0.1 | 0.9 | 0.1 | 2.0 | 0.1 | 7.0 |
| `render_table` | 1.1 | 1.8 | 1.1 | 3.1 | 1.8 | 8.7 |
| `set_table_source` | under 0.1 | 0.7 | under 0.1 | 1.8 | 0.1 | 8.1 |
| `render_pullquote` | 1.1 | 1.9 | 1.0 | 3.0 | 1.5 | 9.0 |
| `render_cover` | 1.0 | 1.8 | 1.0 | 2.9 | 1.6 | 9.3 |
| `renumber_figures` | under 0.1 | 0.4 | under 0.1 | 0.9 | 0.1 | 4.8 |
| `save_table` | under 0.1 | 0.2 | under 0.1 | 0.3 | 0.1 | 1.3 |
| `build_carousel` | 1.9 | 1.6 | 1.5 | 1.7 | 2.3 | 2.7 |
| `mark_slot` | under 0.1 | 0.5 | under 0.1 | 1.1 | 0.1 | 4.3 |
| `summarize_batch` | under 0.1 | 0.2 | 0.1 | 0.7 | 0.6 | 2.2 |
| `sync_panel` | – | 0.2 | – | 0.5 | – | 1.9 |
For the links, a stand-in answered each one after 0.2 seconds, and a third of them go to one site. Real sites take longer, up to the 30 seconds. The tools that draw a picture start Chrome or Edge, which takes about a second.

The same articles before this was worked on: `review_article` with links took 13.8 seconds on 30,000 words and 57 on 120,000, and `find_tables` answered with 110,000 and 443,000 characters.

**Memory:** at most 280 MB for 5,000 words of markdown and 690 MB for the Word file, 370 and 640 MB for 30,000 words, and 780 and 980 MB for 120,000. Chrome or Edge isn't counted.

## Measuring again

`npm run measure-long-articles` makes the articles and prints these tables. It took under 4 minutes here. `-- --sizes 5000,30000` leaves out the largest, and takes about a minute and a half. It needs the test browser: `npm run test-browser` once. Nothing leaves your computer.
