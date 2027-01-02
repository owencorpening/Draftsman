#!/usr/bin/env bash
# Saves one short article as Word files with LibreOffice, in different ways,
# into test/fixtures/docx/other/. Run it again only when a fixture should
# change, and commit the result. Needs LibreOffice 26.2 or later (it reads
# markdown) and python3 with LibreOffice's uno, for the file with a password.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/test/fixtures/docx/other"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
picture="$(base64 -w0 test/fixtures/carousel-default.png)"

cat > "$work/a.html" <<HTML
<html><head><meta charset="utf-8"><title>Water towers</title></head><body>
<h1>Why towns keep water towers</h1>
<p>Most people never think about the tower. It holds <b>a day of water</b>, as <a href="https://example.com/towers">this page</a> says.</p>
<p>![a water tower at dawn](draftsman:pending)</p>
<h2>What it costs</h2>
<table border="1"><thead><tr><th>Cost</th><th>Share</th></tr></thead><tbody><tr><td>Power &amp; pumps</td><td>40%</td></tr><tr><td>Repairs</td><td>25%</td></tr></tbody></table>
<p><img src="data:image/png;base64,$picture" alt="A chart of the costs" width="200" height="250"></p>
<p>Figure 7. What it costs.</p>
<p>As Figure 7 shows, power comes first.</p>
<blockquote>A tower is a battery made of water.</blockquote>
<h2>Summary</h2>
<ul><li>Towers hold a day of water.</li><li>They keep pressure steady.<ul><li>Even at night.</li></ul></li></ul>
<p>Last words, with “quotes” and café.</p>
</body></html>
HTML
cp test/fixtures/carousel-default.png "$work/pic.png"
cat > "$work/b.md" <<'MD'
# Why towns keep water towers

Most people never think about the tower. It holds **a day of water**, as [this page](https://example.com/towers) says.

!\[a water tower at dawn\](draftsman:pending)

## What it costs

| Cost | Share |
| --- | --- |
| Power & pumps | 40% |
| Repairs | 25% |

![A chart of the costs](pic.png)

Figure 7. What it costs.

As Figure 7 shows, power comes first.

> A tower is a battery made of water.

## Summary

- Towers hold a day of water.
- They keep pressure steady.
    - Even at night.

Last words, with “quotes” and café.
MD

office() { soffice "-env:UserInstallation=file://$work/profile" --headless "$@" > /dev/null 2>&1; }
# to <file> <filter> <name>: saves the file as <name>, through that filter.
to() {
  office --convert-to "docx:$2" --outdir "$work/out" "$1"
  mv "$work/out/$(basename "${1%.*}").docx" "$out/$3"
}
mkdir -p "$out"
office --infilter="HTML (StarWriter)" --convert-to odt --outdir "$work" "$work/a.html"
office --convert-to rtf --outdir "$work" "$work/a.odt"
to "$work/a.odt" "MS Word 2007 XML" libreoffice-html.docx
to "$work/a.odt" "Office Open XML Text" libreoffice-html-ooxml.docx
to "$work/b.md" "MS Word 2007 XML" libreoffice-markdown.docx
to "$work/a.rtf" "MS Word 2007 XML" libreoffice-rtf.docx

# The kinds Draftsman refuses: an old .doc, and one with a password. Smaller, without the picture.
printf '<p>Short.</p>' > "$work/c.html"
office --infilter="HTML (StarWriter)" --convert-to odt --outdir "$work" "$work/c.html"
office --convert-to "doc:MS Word 97" --outdir "$work/out" "$work/c.odt"
mv "$work/out/c.doc" "$out/old-doc-renamed.docx"
soffice "-env:UserInstallation=file://$work/profile" --headless --accept="pipe,name=draftsman$$;urp;" > /dev/null 2>&1 &
WORK="$work" OUT="$out" PIPE="draftsman$$" python3 - <<'PY'
import os, time, uno
from com.sun.star.beans import PropertyValue
def prop(name, value):
    p = PropertyValue(); p.Name = name; p.Value = value
    return p
local = uno.getComponentContext()
resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
for _ in range(60):
    try:
        context = resolver.resolve(f"uno:pipe,name={os.environ['PIPE']};urp;StarOffice.ComponentContext")
        break
    except Exception:
        time.sleep(1)
desktop = context.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", context)
doc = desktop.loadComponentFromURL(f"file://{os.environ['WORK']}/c.odt", "_blank", 0, (prop("Hidden", True),))
doc.storeToURL(f"file://{os.environ['OUT']}/password.docx", (prop("FilterName", "MS Word 2007 XML"), prop("Password", "secret")))
doc.close(True)
desktop.terminate()
PY
wait
ls -l "$out"
