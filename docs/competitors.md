# Draftsman and its alternatives

## Summary

No tool found does Draftsman's whole pass: licensed images with credits, tables turned into numbered figures, pull quotes and a carousel, driven by whichever AI you already use. The closest rival is Substack Draft Publisher, a Claude Code skill that pastes a markdown draft into Substack and turns its tables into styled images. Draftsman wins on doing the whole pass in one place, recording each image's license, working with any AI that supports MCP, and handling Word and Google Docs drafts. It loses on readiness: it is early work and not ready to use yet. If you only need one piece, a single-purpose tool is simpler today: the Substack editor's own Unsplash search for images, StockPack for licensed stock images in WordPress, or Table Exporter for tables in Obsidian. One risk to watch: if Substack adds tables of its own, turning tables into images matters less there. This wasn't confirmed either way.

## Feature comparison

"No" means the tool's own page doesn't offer it. "Not stated" means its page doesn't say.

| Feature | Draftsman [1] | Substack Draft Publisher [2] | Substack editor [3] | StockPack [4] | Image Inserter [5] | Table Exporter [7] |
| --- | --- | --- | --- | --- | --- | --- |
| Runs in | VS Code, Claude Code, any MCP client | Claude Code | Substack | WordPress | Obsidian | Obsidian |
| Works with any AI | Yes | Claude only | No | No | No | No |
| Stock image search | Yes | No | Yes, Unsplash | Yes, 8 sources | Yes, 3 sources | No |
| License checked and recorded | Yes | No | Not stated | Yes | Not stated | No |
| AI image generation | Version 2, your own key | No | Yes, per one writer's report | Yes, paid credits | No | No |
| Tables as images | Yes, clickable, linked to a new Google Sheet | Yes | No | No | No | Yes, by hand |
| Figure numbering | Yes | Not stated | No | No | No | No |
| Pull quotes picked and styled | Yes | Not stated | Not stated | No | No | No |
| Carousel from the summary | Yes | No | No | No | No | No |
| Works on Word and Google Docs drafts | Yes | No | Not stated | No | No | No |
| Images pushed to your own repo | Version 2, optional | Not stated | No | No | Not stated | No |
| Price | Free | Not stated | Free | Free, AI credits from $5 | Free | Free |

### Other tools

Each covers one piece (checked 2026-11-25):

| Tool | Where | What overlaps | What's missing |
| --- | --- | --- | --- |
| [Substack Draft Publisher](https://mcpmarket.com/tools/skills/substack-draft-publisher) | Claude Code skill | Pastes a markdown draft into Substack and turns its tables into styled images | Works only with Claude; no licensed image search, pull quotes or carousel |
| [Substack editor](https://on.substack.com/p/product-news-dashboard-updates) | Substack | Unsplash search in the editor, and AI images per one writer's report | Inside Substack only; no table figures |
| [StockPack](https://wordpress.org/plugins/stockpack/) | WordPress | Eight stock sources, AI generation, license history per image | WordPress only |
| [Image Inserter](https://community.obsidian.md/plugins/insert-unsplash-image) | Obsidian | Unsplash, Pexels and Pixabay search | Images only |
| DevStock (unconfirmed: no page recorded), [Kavel](https://marketplace.visualstudio.com/items?itemName=kavel.kavel) | VS Code | Stock search; AI image generation | Images only, with few or no users |
| [Table Exporter](https://forum.obsidian.md/t/table-exporter-export-rendered-markdown-tables-to-png-csv-excel-and-pdf/115162) | Obsidian | Tables to PNG, CSV, Excel or PDF | Tables only, one at a time by hand |
| [GitHub Image Uploader](https://community.obsidian.md/plugins/github-image-uploader), [PicList](https://github.com/Kuingsmile/PicList) | Obsidian, VS Code | Push images to your own GitHub repo and swap in the links | Hosting only |
| [Datawrapper](https://nsokolsky.substack.com/p/how-to-insert-a-table-in-substack) | Web | The usual way to get a table into Substack, as an embed | Manual, and every change means republishing |

## Sources

Checked dates are `YYYY-MM-DD`. Refresh at each minor release or every six months, whichever comes first.

1. Draftsman: [SPEC.md](../SPEC.md) and [README.md](../README.md) in this repository, checked 2026-11-25
2. Substack Draft Publisher: <https://mcpmarket.com/tools/skills/substack-draft-publisher>, checked 2026-11-25
3. Substack editor: <https://on.substack.com/p/product-news-dashboard-updates>, checked 2026-11-25
4. StockPack: <https://wordpress.org/plugins/stockpack/>, checked 2026-11-25
5. Image Inserter: <https://community.obsidian.md/plugins/insert-unsplash-image>, checked 2026-11-25
6. Kavel: <https://marketplace.visualstudio.com/items?itemName=kavel.kavel>, checked 2026-11-25
7. Table Exporter: <https://forum.obsidian.md/t/table-exporter-export-rendered-markdown-tables-to-png-csv-excel-and-pdf/115162>, checked 2026-11-25
8. GitHub Image Uploader: <https://community.obsidian.md/plugins/github-image-uploader>, checked 2026-11-25
9. PicList: <https://github.com/Kuingsmile/PicList>, checked 2026-11-25
10. Datawrapper in Substack: <https://nsokolsky.substack.com/p/how-to-insert-a-table-in-substack>, checked 2026-11-25
11. DevStock: no page recorded; its row is unconfirmed.
