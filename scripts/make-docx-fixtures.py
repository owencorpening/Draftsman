"""Makes the Word fixtures in test/fixtures/docx/ with python-docx.

  python3 scripts/make-docx-fixtures.py

demo.docx is demo/article.md written as Word would hold it: real heading,
list, quote and table styles, with the image placeholders typed as text.
demo-libreoffice.docx is the same file saved again by LibreOffice.
features.docx has one of each thing the reader has to turn into markdown;
features.md is what the reader should make of it.
Run it again only when a fixture should change, and commit the result.
"""

import datetime
import struct
import zlib
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

OUT = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "docx"
FIXED = datetime.datetime(2026, 11, 29, 12, 0, 0)


def png(width=4, height=3):
    raw = b"".join(b"\x00" + b"\x40\x80\xc0" * width for _ in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def new_document():
    doc = Document()
    props = doc.core_properties
    props.author = "Draftsman tests"
    props.created = FIXED
    props.modified = FIXED
    props.last_modified_by = "Draftsman tests"
    return doc


def align(paragraph, how):
    paragraph.alignment = {"left": WD_ALIGN_PARAGRAPH.LEFT, "right": WD_ALIGN_PARAGRAPH.RIGHT, "center": WD_ALIGN_PARAGRAPH.CENTER}[how]


def table(doc, rows, aligns):
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    t.style = "Table Grid"
    for r, row in enumerate(rows):
        for c, text in enumerate(row):
            cell = t.cell(r, c)
            cell.text = text
            if aligns[c]:
                align(cell.paragraphs[0], aligns[c])
    return t


def hyperlink(paragraph, url, text, bold=False):
    r_id = paragraph.part.relate_to(url, RT.HYPERLINK, is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    if bold:
        rpr = OxmlElement("w:rPr")
        rpr.append(OxmlElement("w:b"))
        run.append(rpr)
    t = OxmlElement("w:t")
    t.text = text
    run.append(t)
    link.append(run)
    paragraph._p.append(link)


def picture(doc, alt, link=None):
    path = OUT / "pixel.png"
    path.write_bytes(png())
    run = doc.add_paragraph().add_run()
    shape = run.add_picture(str(path))
    path.unlink()
    doc_pr = shape._inline.docPr
    doc_pr.set("descr", alt)
    if link:
        r_id = doc.part.relate_to(link, RT.HYPERLINK, is_external=True)
        click = OxmlElement("a:hlinkClick")
        click.set(qn("r:id"), r_id)
        doc_pr.append(click)


def define_level(doc, num_id, level):
    """python-docx's template lists define only their first level; add the one used, as Word would."""
    numbering = doc.part.numbering_part.element
    num = next(n for n in numbering.findall(qn("w:num")) if n.get(qn("w:numId")) == str(num_id))
    abstract_id = num.find(qn("w:abstractNumId")).get(qn("w:val"))
    abstract = next(a for a in numbering.findall(qn("w:abstractNum")) if a.get(qn("w:abstractNumId")) == abstract_id)
    if any(l.get(qn("w:ilvl")) == str(level) for l in abstract.findall(qn("w:lvl"))):
        return
    first = abstract.find(qn("w:lvl"))
    lvl = OxmlElement("w:lvl")
    lvl.set(qn("w:ilvl"), str(level))
    for tag, value in (("w:start", "1"), ("w:numFmt", first.find(qn("w:numFmt")).get(qn("w:val"))), ("w:lvlText", "o"), ("w:lvlJc", "left")):
        el = OxmlElement(tag)
        el.set(qn("w:val"), value)
        lvl.append(el)
    ppr = OxmlElement("w:pPr")
    ind = OxmlElement("w:ind")
    ind.set(qn("w:left"), str(720 * (level + 1)))
    ind.set(qn("w:hanging"), "360")
    ppr.append(ind)
    lvl.append(ppr)
    first.addnext(lvl)


def list_item(doc, text, style="List Bullet", level=0):
    p = doc.add_paragraph(text, style=style)
    if level:
        ppr = p._p.get_or_add_pPr()
        numpr = OxmlElement("w:numPr")
        ilvl = OxmlElement("w:ilvl")
        ilvl.set(qn("w:val"), str(level))
        numpr.append(ilvl)
        # Same list as the style's own numbering.
        style_num = doc.styles[style]._element.pPr.numPr.numId.val
        define_level(doc, style_num, level)
        num = OxmlElement("w:numId")
        num.set(qn("w:val"), str(style_num))
        numpr.append(num)
        ppr.insert(0, numpr) if ppr.find(qn("w:pStyle")) is None else ppr.find(qn("w:pStyle")).addnext(numpr)
    return p


def caption(doc, text):
    p = doc.add_paragraph(style="Caption")
    r = p.add_run("Figure ")
    r.italic = True
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), " SEQ Figure \\* ARABIC ")
    fr = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    rpr.append(OxmlElement("w:i"))
    fr.append(rpr)
    ft = OxmlElement("w:t")
    ft.text = "1"
    fr.append(ft)
    field.append(fr)
    p._p.append(field)
    tail = p.add_run(f". {text}")
    tail.italic = True


def tracked(paragraph, deleted, inserted):
    def change(tag, text_tag, text):
        el = OxmlElement(tag)
        el.set(qn("w:id"), "1" if tag == "w:del" else "2")
        el.set(qn("w:author"), "Draftsman tests")
        el.set(qn("w:date"), "2026-11-29T12:00:00Z")
        run = OxmlElement("w:r")
        t = OxmlElement(text_tag)
        t.set(qn("xml:space"), "preserve")
        t.text = text
        run.append(t)
        el.append(run)
        paragraph._p.append(el)

    change("w:del", "w:delText", deleted)
    change("w:ins", "w:t", inserted)


def demo():
    doc = new_document()
    doc.add_heading("Who Keeps the Water Running in a Town of 800", level=1)
    doc.add_paragraph(
        "Most people never think about where their tap water comes from until it stops. "
        "In a small town, the answer is often one person with a truck, a pager and a binder of notes nobody else has read."
    )
    doc.add_paragraph("![a small-town water tower at sunrise](draftsman:pending)")
    doc.add_heading("The job nobody applies for", level=2)
    doc.add_paragraph(
        "A town of 800 can't afford a utility department. It has an operator, sometimes part time, who tests the water, "
        "fixes the leaks, reads the meters and files the state reports. When that person retires, the town learns how much "
        "of the system lived in one head."
    )
    doc.add_paragraph("The numbers show how thin the bench is:")
    table(
        doc,
        [
            ["Town size", "Operators on staff", "Average years in the job", "Share retiring within 10 years"],
            ["Under 1,000", "1", "19", "48%"],
            ["1,000 to 3,300", "2", "15", "39%"],
            ["3,300 to 10,000", "4", "12", "31%"],
        ],
        ["left", "right", "right", "right"],
    )
    doc.add_paragraph(
        "Small systems don't fail because the pipes are old. They fail because nobody is left who knows which valve sticks."
    )
    doc.add_paragraph("![an operator checking a pump station gauge](draftsman:pending)")
    doc.add_heading("Where the money goes", level=2)
    doc.add_paragraph(
        "The budget is just as thin. A small system spends most of what it collects keeping the lights on, "
        "and very little on what's under the street."
    )
    table(
        doc,
        [
            ["Cost", "Share of a small system's budget"],
            ["Staff", "41%"],
            ["Power for pumps", "22%"],
            ["Chemicals and testing", "14%"],
            ["Repairs", "15%"],
            ["Saving for replacement", "8%"],
        ],
        ["left", "right"],
    )
    doc.add_paragraph("At eight cents of every dollar, a pipe that should last 75 years gets replaced on a schedule closer to 200.")
    doc.add_paragraph("The cheapest water system is the one where someone wrote down how it works.", style="Quote")
    doc.add_paragraph("— A retired operator, after 31 years", style="Quote")
    doc.add_paragraph("![a hand-drawn map of a town's water lines](draftsman:pending)")
    doc.add_heading("What helps", level=2)
    doc.add_paragraph(
        "Towns that get through a retirement well do three things early: they pair the operator with a trainee for a year, "
        "they put the binder's contents somewhere others can find them, and they share an operator with the next town over "
        "before they're forced to."
    )
    doc.add_heading("Summary", level=2)
    for item in [
        "Small water systems often depend on one operator who carries the system in their head.",
        "Nearly half of operators in towns under 1,000 retire within ten years.",
        "Most of a small system's budget goes to running it, little to replacing it.",
        "Pairing a trainee, writing things down and sharing operators help most.",
    ]:
        doc.add_paragraph(item, style="List Bullet")
    doc.save(OUT / "demo.docx")


def features():
    doc = new_document()
    doc.add_heading("Features", level=0)  # the Title style

    p = doc.add_paragraph("Plain, ")
    p.add_run("bold").bold = True
    p.add_run(", ")
    p.add_run("italic").italic = True
    p.add_run(" and a ")
    hyperlink(p, "https://example.com/source", "link")
    p.add_run(". Stars * and [brackets] stay text.")

    p = doc.add_paragraph("First line")
    p.add_run().add_break()
    p.add_run("second line after a soft break")

    doc.add_paragraph("1. This starts with a number but isn't a list.")
    doc.add_paragraph("# Not a heading either")

    picture(doc, "a pixel with alt text")
    picture(doc, "a linked pixel", link="https://example.com/sheet")
    caption(doc, "A caption made with Word's caption tool.")

    list_item(doc, "Top item")
    list_item(doc, "Nested item", level=1)
    list_item(doc, "Back at the top")
    doc.add_paragraph("Between the lists.")
    list_item(doc, "First step", style="List Number")
    list_item(doc, "Second step", style="List Number")

    p = doc.add_paragraph("A sentence with a ")
    tracked(p, "deleted", "kept")
    p.add_run(" word.")

    doc.add_paragraph("")  # empty paragraphs are spacing

    t = table(doc, [["Region", "Q1", "Q2"], ["North", "10", "12"], ["Both | halves", "", ""]], ["center", "right", "right"])
    t.cell(2, 1).merge(t.cell(2, 2))
    t.cell(2, 1).text = "22"
    align(t.cell(2, 1).paragraphs[0], "right")

    q = doc.add_paragraph("A quote that runs on.", style="Intense Quote")
    q.add_run().add_break()
    q.add_run("Its second line.")

    doc.save(OUT / "features.docx")


def libreoffice_copy():
    """demo.docx opened and saved again by LibreOffice, whose Word files differ in styles and numbering."""
    import os
    import shutil
    import subprocess
    import tempfile

    soffice = shutil.which("soffice")
    if not soffice:
        print("LibreOffice isn't installed; leaving demo-libreoffice.docx as it is.")
        return
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, "HOME": tmp}
        subprocess.run(
            [soffice, "--headless", "--convert-to", "docx:MS Word 2007 XML", "--outdir", tmp, str(OUT / "demo.docx")],
            check=True,
            env=env,
            capture_output=True,
        )
        shutil.move(os.path.join(tmp, "demo.docx"), OUT / "demo-libreoffice.docx")


OUT.mkdir(parents=True, exist_ok=True)
demo()
features()
libreoffice_copy()
print(f"Wrote the Word fixtures in {OUT}")
