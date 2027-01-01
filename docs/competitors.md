# Draftsman and its alternatives

## Summary

No tool found does Draftsman's whole pass: licensed images with credits, tables turned into numbered figures, pull quotes and a carousel, in the writer's own file, driven by whichever AI you already use. The closest rival whose documentation could be read is publish-substack-article, an open source agent skill that pastes a markdown article into Substack as a draft and turns its tables into images. Draftsman wins on doing the whole pass in one place, checking and recording each image's license, and handling Word and Google Docs drafts. It loses on readiness and reach: it isn't released yet, it needs Node and a config file where the Canva and Unsplash connectors need a sign-in, and it has fewer stock libraries than StockPack. If you only need one piece, a single-purpose tool is simpler today: the Substack editor's own Unsplash search for images, StockPack for stock images in WordPress, or Table Exporter for tables in Obsidian. One risk to watch: if Substack adds tables of its own, turning tables into images matters less there. Two sources say its editor has none [2][4]; Substack's help pages couldn't be read, so this is unconfirmed.

## Feature comparison

"No" means the tool's own page or documentation doesn't offer it. "Not stated" means it doesn't say. The Draftsman column is what the code on the main branch does. None of it is released yet: Draftsman isn't on npm, and you run it from source.

| Feature | Draftsman (not released) [1] | publish-substack-article [2] | Substack editor [3] | StockPack [5] | Image Inserter [6] | Table Exporter [7] |
| --- | --- | --- | --- | --- | --- | --- |
| Runs in | Any app on your computer that runs MCP tools, such as Claude Code or VS Code | An AI agent that controls a browser | Substack | WordPress | Obsidian | Obsidian |
| Works with any AI | Yes | Not stated | No | No | No | No |
| Stock image search | Yes: 5 sources and a local folder, 2 on by default | No | Yes, Unsplash | Yes, 8 sources | Yes, 3 sources | No |
| License must pass before an image is placed | Yes | No | Not stated | Not stated | Not stated | No |
| License recorded | Yes, in a file beside the image | No | Not stated | Yes; the list opens on its Standard and Premium plans | Not stated | No |
| AI image generation | No; written but switched off, for version 2 | No | Yes [2][4] | Yes, paid | No | No |
| Tables as images | Yes, linked to a new Google Sheet if you sign in to Google | Yes | No | No | No | Yes, one at a time |
| Tables as CSV or Excel | Yes | No | No | No | No | Yes |
| Figure numbering | Yes | No | No | No | No | No |
| Pull quotes picked and styled | Yes | No | Not stated | No | No | No |
| Carousel from the summary | Yes | No | No | No | No | No |
| Header or link-preview image | Yes, from the title and an optional photo | No | Not stated | No | Puts a photo in the note's frontmatter | No |
| Works on Word and Google Docs drafts | Yes | No | Not stated | No | No | No |
| Puts the draft into Substack | Only with a separate Substack MCP server; tested with a stand-in only | Yes, by browser | It is the editor | No | No | No |
| Images pushed to your own git repo | No; written but switched off, for version 2 | No | No | No | No | No |
| Price | Free | Free | Not stated | Free plugin; AI credits from $5 | Free | Free |

### Other tools

Each covers one piece, except Cora, which overlaps with Draftsman on taking a whole project and keeping it in a house style, but in Canva designs and not in the writer's own file.

| Tool | Where | What overlaps | What's missing |
| --- | --- | --- | --- |
| [Canva connector](https://claude.com/marketplace/connectors/canva) [8] | Claude | Searches, generates and exports Canva designs, after a sign-in | Its listing names no license check, credit or work on an article file |
| [Cora](https://canva.com/newsroom/news/cora-ai-creative-partner/) [19][20][21] | Canva, on Free, Pro and Business | One AI agent that takes on whole projects, such as presentations, documents, websites, social posts and campaigns; builds a Brand Kit from a website, PDF (Portable Document Format) file or design; draws context from Slack, Gmail and Zoom; everything stays editable; Standard, Premium and Ultra model tiers, with Ultra on paid plans only | Works on Canva designs: it can read a Word file or Google Drive for context [22], but isn't described as editing the writer's own Word, Google Docs or markdown file. Neither Canva's announcement nor the other coverage read mentions an image license check or credit, tables turned into figures, or accessibility work |
| [Unsplash connector](https://claude.com/marketplace/connectors/unsplash) [9] | Claude | Photo, illustration and by-image search, after a sign-in | Images only; its listing names no credit or license record |
| [stock-images-mcp](https://github.com/jeanpfs/stock-images-mcp) [10] | Any MCP app | Searches Pexels, Unsplash and Pixabay with your own keys, and downloads the pick | Images only; it returns the author, and leaves the license terms and the credit to you |
| [mcp-openverse](https://github.com/neno-is-ooo/mcp-openverse) [11] | Any MCP app | Searches Openverse, with license, shape and size filters and attribution text | Images only; doesn't place them in an article |
| [substack-mcp](https://github.com/conorbronsdon/substack-mcp) [12] | Any MCP app | Puts a markdown draft into Substack; never publishes a post | Keeps tables as code blocks; no image search |
| [Substack Draft Publisher](https://mcpmarket.com/tools/skills/substack-draft-publisher) [13] | Claude Code skill | Unconfirmed: pastes a markdown draft into Substack and turns its tables into styled images | Unconfirmed: works only with Claude; no licensed image search, pull quotes or carousel |
| [DevStock](https://github.com/AvTe/DevStock) [14] | VS Code | Unsplash, Pexels and Pixabay search | Images only |
| [Kavel](https://marketplace.visualstudio.com/items?itemName=kavel.kavel) [15] | VS Code | AI image generation and editing, with the link put into your markdown | AI images only |
| [GitHub Image Uploader](https://community.obsidian.md/plugins/github-image-uploader) [16] | Obsidian | Pushes a pasted image to your own GitHub repo and inserts the link | Hosting only |
| [PicList](https://github.com/Kuingsmile/PicList) [17] | Desktop app; works with VS Code, Typora and Obsidian | Uploads images to GitHub and other storage | Hosting and basic image tools only |
| [Datawrapper](https://nsokolsky.substack.com/p/how-to-insert-a-table-in-substack) [18] | Web | Puts a table into Substack as an embed | By hand, and a change means publishing it again and updating the link |

## Sources

Checked dates are `YYYY-MM-DD`. Refresh at each minor release or every six months, whichever comes first.

1. Draftsman: the code, [README.md](../README.md) and [tools.md](tools.md) on the main branch, checked 2026-12-26. Not on npm: `npm view draftsman`, checked 2026-12-26
2. publish-substack-article, including its notes on Substack's image menu and tables: <https://github.com/sugarforever/01coder-agent-skills/blob/main/skills/publish-substack-article/SKILL.md>, checked 2026-12-26
3. Substack editor, Unsplash search: <https://on.substack.com/p/product-news-dashboard-updates> (a post from March 2022), checked 2026-12-26
4. Substack editor, AI images: <https://aiprognosticator.substack.com/p/substacks-free-ai-image-generator> (one writer's report, June 2023), checked 2026-12-26. No tables of its own: source 18, checked 2026-12-26. Substack's help site refused automated reading
5. StockPack: <https://wordpress.org/plugins/stockpack/>, checked 2026-12-26
6. Image Inserter: <https://community.obsidian.md/plugins/insert-unsplash-image>, checked 2026-12-26
7. Table Exporter: <https://community.obsidian.md/plugins/table-exporter> and <https://forum.obsidian.md/t/table-exporter-export-rendered-markdown-tables-to-png-csv-excel-and-pdf/115162>, checked 2026-12-26
8. Canva connector: <https://claude.com/marketplace/connectors/canva>, checked 2026-12-26
9. Unsplash connector: <https://claude.com/marketplace/connectors/unsplash>, checked 2026-12-26
10. stock-images-mcp: <https://github.com/jeanpfs/stock-images-mcp>, checked 2026-12-26
11. mcp-openverse: <https://github.com/neno-is-ooo/mcp-openverse>, checked 2026-12-26
12. substack-mcp: <https://github.com/conorbronsdon/substack-mcp> and <https://github.com/conorbronsdon/substack-mcp/blob/main/docs/authoring.md>, checked 2026-12-26
13. Substack Draft Publisher: <https://mcpmarket.com/tools/skills/substack-draft-publisher>. Unconfirmed: the page refused automated reading on 2026-12-26. The facts are from 2026-11-25
14. DevStock: <https://github.com/AvTe/DevStock>, checked 2026-12-26
15. Kavel: <https://marketplace.visualstudio.com/items?itemName=kavel.kavel>, checked 2026-12-26
16. GitHub Image Uploader: <https://community.obsidian.md/plugins/github-image-uploader>, checked 2026-12-26
17. PicList: <https://github.com/Kuingsmile/PicList>, checked 2026-12-26
18. Datawrapper in Substack: <https://nsokolsky.substack.com/p/how-to-insert-a-table-in-substack> (one writer's guide), checked 2026-12-26
19. Cora, Canva's announcement (December 8, 2026): <https://canva.com/newsroom/news/cora-ai-creative-partner/>. Read on 2027-01-01 from a full-page screenshot, because the page refuses automated reading. It backs the plans, project types, Brand Kit, connected apps, editable output and tier names; that Ultra is only on paid plans comes from source 21
20. Cora, TechCrunch's launch report: <https://techcrunch.com/2026/12/08/canva-launches-cora-a-new-ai-assistant-after-layoffs-and-slowing-growth/>. Refused automated reading on 2027-01-01; only a search summary was seen
21. Cora, coverage that could be read: <https://powerdrill.ai/blog/canva-cora> (plans, tiers, Brand Kit, connected apps; its maker sells a rival tool), <https://www.croma.com/unboxed/canva-launches-cora-ai-assistant> (projects, editable designs, tiers) and <https://www.compsmag.com/news/canva-launches-cora-ai-agent-to-build-editable-creative-projects/> (one agent, documents), checked 2027-01-01
22. Cora, files as context: <https://www.canva.com/help/connect-apps-cora/> and <https://www.canva.com/help/using-magic-presentations/>, seen only as a search summary on 2027-01-01
