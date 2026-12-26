"""Makes the pictures and Word drafts in demo/before-after/ from each before.md.

  python3 scripts/make-before-after-drafts.py    (needs python-docx and Pillow)

one-prompt/garden-plan.png is a made-up plan, drawn here. tables/
mulch-screenshot.png is the draft's own table, drawn the way a spreadsheet
looks. Each before.docx holds the same words as its before.md, with real Word
heading, list and table styles. The after/ folders are Draftsman's work and
this script never touches them.
"""

import datetime
import re
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches
from PIL import Image, ImageDraw, ImageFont

DEMOS = Path(__file__).resolve().parent.parent / "demo" / "before-after"
FIXED = datetime.datetime(2026, 12, 26, 12, 0, 0)


def font(size, bold=False):
    return ImageFont.truetype("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", size)


def garden_plan(out):
    image = Image.new("RGB", (1200, 760), "#f4f1e8")
    d = ImageDraw.Draw(image)
    d.rectangle((40, 40, 1160, 720), outline="#6b5b45", width=6)
    d.rectangle((90, 90, 430, 290), fill="#c9b79c", outline="#6b5b45", width=4)
    d.text((260, 190), "Tool shed", font=font(34, True), fill="#3b3226", anchor="mm")
    for x in (120, 200, 280, 360):
        d.ellipse((x, 305, x + 60, 365), fill="#4f86b0", outline="#2c5470", width=4)
    d.text((460, 335), "Four rain barrels", font=font(30), fill="#2c5470", anchor="lm")
    for row in range(2):
        for column in range(4):
            x, y = 90 + column * 265, 420 + row * 145
            d.rounded_rectangle((x, y, x + 225, y + 110), 12, fill="#8fae6b" if column < 2 else "#b08d63", outline="#4d5f38", width=4)
            d.text((x + 112, y + 55), "Straw" if column < 2 else "Bare", font=font(30), fill="#1f2616", anchor="mm")
    d.ellipse((1070, 90, 1110, 130), fill="#888888")
    d.text((1050, 110), "Tap", font=font(30), fill="#3b3226", anchor="rm")
    image.save(out, optimize=True)


def screenshot(rows, out):
    widths, high, side = (210, 110, 210, 210, 190), 38, 48
    image = Image.new("RGB", (side + sum(widths) + 1, high * (len(rows) + 1) + 1), "white")
    d = ImageDraw.Draw(image)
    d.rectangle((0, 0, image.width, high), fill="#e6e6e6")
    d.rectangle((0, 0, side, image.height), fill="#e6e6e6")
    for r in range(len(rows) + 1):
        if r:
            d.text((side // 2, high * r + high // 2), str(r), font=font(15), fill="#555555", anchor="mm")
        d.line((0, high * (r + 1), image.width, high * (r + 1)), fill="#c8c8c8")
        x = side
        for c, width in enumerate(widths):
            y = high * r + high // 2
            if r == 0:
                d.text((x + width // 2, y), "ABCDE"[c], font=font(15), fill="#555555", anchor="mm")
            elif c > 1 and r > 1:
                d.text((x + width - 8, y), rows[r - 1][c], font=font(17), fill="black", anchor="rm")
            else:
                d.text((x + 8, y), rows[r - 1][c], font=font(17, r == 1), fill="black", anchor="lm")
            d.line((x, 0, x, image.height), fill="#c8c8c8")
            x += width
    image.save(out, optimize=True)


def table_rows(lines):
    cells = [[c.strip() for c in line.strip().strip("|").split("|")] for line in lines]
    return [cells[0]] + cells[2:], cells[1]


def word(folder):
    doc = Document()
    props = doc.core_properties
    props.author = props.last_modified_by = "Draftsman demo"
    props.created = props.modified = FIXED
    for block in (folder / "before.md").read_text(encoding="utf-8").strip().split("\n\n"):
        lines = block.split("\n")
        picture = re.fullmatch(r"!\[(.*)\]\((.*)\)", block)
        if heading := re.fullmatch(r"(#+) (.*)", block):
            doc.add_heading(heading[2], len(heading[1]))
        elif picture:
            shape = doc.add_paragraph().add_run().add_picture(str(folder / picture[2]), width=Inches(6))
            shape._inline.docPr.set("descr", picture[1])
        elif lines[0].startswith("- "):
            for line in lines:
                doc.add_paragraph(line[2:], style="List Bullet")
        elif lines[0].startswith("|"):
            rows, align = table_rows(lines)
            table = doc.add_table(rows=len(rows), cols=len(rows[0]))
            table.style = "Table Grid"
            for r, row in enumerate(rows):
                for c, text in enumerate(row):
                    table.cell(r, c).text = text
                    if align[c].endswith(":"):
                        table.cell(r, c).paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
        else:
            doc.add_paragraph(block)
    doc.save(str(folder / "before.docx"))


if __name__ == "__main__":
    garden_plan(DEMOS / "one-prompt" / "garden-plan.png")
    draft = (DEMOS / "tables" / "before.md").read_text(encoding="utf-8")
    screenshot(table_rows([x for x in draft.split("\n") if x.startswith("|")])[0], DEMOS / "tables" / "mulch-screenshot.png")
    word(DEMOS / "one-prompt")
    word(DEMOS / "tables")
