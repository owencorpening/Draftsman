# Draftsman's side panel in Word

The panel sits beside your document in Word. It shows how the document reads in six short readings, and lists what your AI found when it last checked it. You decide what to do about each thing.

> **Status: in 1.0 (Jan 12).** Draftsman isn't released yet and the panel isn't online yet, so the steps below work from the Jan 12 release.

The panel has no AI of its own. The readings work by themselves. The list, the alt text drafts and the brand come from the AI app you use with Draftsman, so set that up first: [Draftsman with Microsoft Word](word.md).

The readings, the list, **Jump** and **Skip** are free. **Apply**, approving alt text and saving brand corrections come with the Accessibility and Brand Pack, which needs [a key](#enter-a-pack-key).

## Add the panel to Word

The panel isn't in Microsoft's add-in store, so you add it from a small file, the manifest. Download [manifest.xml][manifest] first. If it opens as text in your browser, save the page under that name.

The steps come from Microsoft's help pages, linked below, as they were on January 1, 2027. Microsoft wrote those pages for people testing add-ins. If your work or school manages Word for you, adding one may be turned off; ask whoever runs it.

### Word on the web

1. Open a document in Word on the web.
2. Choose **Home** > **Add-ins**, then **More Settings**.
3. In the **Office Add-ins** window, choose **Upload My Add-in**.
4. Browse to `manifest.xml` and choose **Upload**.

Word keeps the panel in that browser. In another browser, or after you clear this one's data, add it again. Microsoft's page: [Sideload Office Add-ins to Office on the web](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-office-add-ins-for-testing).

### Word on Windows

Word on Windows takes the file from a shared folder that you tell it to trust. Microsoft offers this for testing and says it isn't supported for add-ins in everyday use. Word on the web is the simpler way to start.

1. Make a folder for the manifest. Right-click it, choose **Properties**, open the **Sharing** tab and choose **Share**. Add yourself, choose **Share** again, and note the network path it shows, such as `\\MYPC\addins`.
2. Put `manifest.xml` in that folder.
3. In Word, choose **File** > **Options** > **Trust Center** > **Trust Center Settings** > **Trusted Add-in Catalogs**.
4. Type the network path in **Catalog Url** and choose **Add catalog**. Tick **Show in Menu**, choose **OK** in both windows, then close Word and open it again.
5. Choose **Home** > **Add-ins** > **Advanced**, then **SHARED FOLDER** at the top. Pick Draftsman and choose **Add**.

Microsoft's page: [Sideload Office Add-ins on Windows from a network share](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins).

### Word on Mac

1. In Finder, press **Cmd+Shift+G** and go to `/Users/<username>/Library/Containers/com.microsoft.Word/Data/Documents/wef`, with your own user name. If there is no `wef` folder, make one.
2. Copy `manifest.xml` into it.
3. Open Word, or close it and open it again, and open a document.
4. Choose **Home** > **Add-ins**, then Draftsman.

Microsoft's page: [Sideload Office Add-ins on Mac for testing](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac).

To take the panel out again, see [Taking Draftsman out again](../removing-draftsman.md#the-side-panel-in-word).

## Open it

Choose **Check document** on Word's Home tab. The panel reads the open document and shows the readings. After you change something, choose **Check again**.

![The panel: six readings, then five findings, each with Jump and Skip, and a box for a pack key.](word-panel/free.png)

*The panel without a pack key. Sample data, from a made-up document.*

## The six readings

A reading that says "Needs a look" found something. Open **What these readings mean** below them for a sentence on each.

| Reading | What it tells you | What to do |
| --- | --- | --- |
| **Blockiness** | A score for how much of the text runs on with nothing to break it up. Higher is blockier. It needs a look when one stretch is over 300 words | Break up the longest stretch with a heading, a picture, a table or a pull quote |
| **Color** | How many places have text in a color that isn't one of your brand's, or "On brand" | Change the color, or add it to the brand if you meant it |
| **Fonts** | The same for fonts | Change the font, or add it to the brand |
| **Spacing** | How many paragraphs have a different space before or after them than your brand, or "Even" | Set the paragraph's spacing to the brand's |
| **Contrast** | How many places have text too close in color to what's behind it, under 4.5 to 1, or "OK". "1 unknown" is a place it can't measure | Make the text darker, or what's behind it lighter (the other way round for light text) |
| **Alt text** | How many pictures have alt text or are marked decorative, out of all of them, such as "1 of 2" | Write a sentence that says what the picture shows, or mark it decorative if it only decorates |

"No brand yet" means the panel has no brand to compare with. Ask your AI: **Set up my brand with Draftsman.** It asks you for your colors, fonts and spacing one at a time. The panel has them after your AI next checks the document.

## By keyboard, with a screen reader, or in large text

Everything in the panel works by keyboard: **Tab** moves between buttons, and **Enter** presses one. When something leaves a list, the panel moves you to the next thing and says how many are left. The panel turns dark with Office's dark themes, uses Windows' high contrast colors, and follows your text size.

## The list: To look at

The list comes from your AI, not from the panel:

1. Save the document and close it in Word. Draftsman won't write to a file that's open in Word on your computer. If you use Word on the web, close it there too, and have your AI work on the copy that OneDrive keeps on your computer.
2. Ask your AI: **Get article.docx ready for the side panel**, with your document's name.
3. Open the document again and open the panel.

Each thing on the list has buttons:

- **Jump** selects the place in the document. It can't go to a header, footer, footnote, endnote, comment or text box. There it says where to look instead, such as in the header of section 2.
- **Skip** takes it off the list. It stays off while the same thing comes back in later checks.
- **Apply**, with the pack, makes the change. It's there only when one fix is certain: spacing that's off the brand, or a color or font when your brand has just one.

"The text has changed since the check. Ask your AI to check the document again." means the panel can't be sure it has the right place, so it did nothing. In a protected or read-only document, Apply and Approve say which setting in Word to turn off.

Your decisions are kept inside the document, so **save it** before you close it. Your AI reads them the next time it checks.

## With the pack

![The panel with a pack key: Apply beside two of the findings, a color to save to the brand, and an alt text draft to approve.](word-panel/with-pack.png)

*The panel with a pack key. Sample data, from a made-up document.*

**Alt text to approve** lists what your AI drafted. Change the words if you like, then choose:

- **Approve** to put the alt text in the picture.
- **Reject** to turn it down. Your AI can draft another.
- **Decorative** for a picture that needs none. Word doesn't let the panel mark it, so do that yourself: right-click the picture, choose **View Alt Text** and tick **Mark as decorative**. Some versions of Word call it **Decorative**. [Microsoft's page on alt text](https://support.microsoft.com/en-us/office/add-alternative-text-to-a-shape-picture-chart-smartart-graphic-or-other-object-44989b2a-903c-4d9a-b742-6a75b451c669) has the details.

**Save to the brand?** lists changes your AI noticed, such as a new color. Choose **Save** or **Don’t save**. The brand changes the next time your AI checks the document, and never without your yes.

## Enter a pack key

1. Scroll to **Accessibility and Brand Pack** at the bottom of the panel.
2. Paste the whole key into **Pack key**. It starts with `DMPACK1.`
3. Choose **Unlock**. The box goes away, the panel says how many seats the key has, and the pack's buttons appear.

The key is checked inside the panel, on your computer. It isn't sent anywhere.

If it doesn't work, the panel says why:

- "That isn’t a pack key. It starts with DMPACK1." Part of the key is missing. Copy all of it, both dots included.
- "That key doesn’t check out. Copy it again from your receipt." A letter is wrong or missing.
- "That key is for another product." It's a key, but not for this pack.
- "This copy of the panel can’t check pack keys yet." The panel is older than the pack. Close the panel and open it again.

## Move to another computer

- **The panel:** add it again, with the steps above for that computer.
- **The key:** enter it again. The panel keeps it on one computer, and in Word on the web in one browser, so keep the message it came in. Clearing the browser's data or Word's add-in cache can remove it.
- **The list and your decisions** are inside the document and go where it goes.
- **Your brand** is in `.draftsman/brand.json`, in the folder your AI works in. Copy that file to the same place on the new computer.

## What the panel can't see

- **Whether looks that come from a style are on your brand.** Color, Fonts and Spacing check what is set on the text itself. What a style, the theme or Word's own defaults set isn't compared with the brand, so a low count can mean that the document says little, not that all is well. Contrast does follow styles and the theme.
- **Every color for certain.** Word files can leave open which color shows, such as where a table style's first row and first column disagree. Contrast then says how many places it can't tell, such as "1 unknown", and **What these readings mean** has the first one's words. Look at those yourself.
- **Color, fonts, spacing and long blocks outside the main text.** In headers, footers, footnotes, endnotes, comments and text boxes, only Contrast and Alt text look. The panel can't put alt text there: set it in Word. We haven't tried yet whether Word gives the panel all of these places. The list your AI writes has them, because it reads the file itself.
- **Pictures that float beside the text.** They're counted, but the panel can't put alt text in them. Set it in Word: right-click the picture, then **View Alt Text**.
- **Groups, drawn shapes, ink and pictures in an old Word format.** They're counted and listed, but the panel can't put alt text in them, or in a picture in the same paragraph as one. Set it in Word the same way; for a group, right-click its edge.
- **Whether alt text is any good.** It sees only that there is some.
- **Everything else that makes a document accessible,** such as the order of headings, header rows in tables, clear link text and the document's language. Word's own [Accessibility Assistant](https://support.microsoft.com/en-us/topic/make-your-word-documents-accessible-to-everyone-with-accessibility-assistant-e3221a99-e448-4770-9513-6e68ce9bd91a) checks more of these. Neither one certifies a document.

## Help

Something not working? Open an issue at [github.com/owencorpening/Draftsman/issues](https://github.com/owencorpening/Draftsman/issues). Never post your pack key in an issue or a chat.

<!-- Where the panel is served from, here only. test/word-panel-guide.test.ts checks it against scripts/build-word-panel.ts. -->
[manifest]: https://owensappliedthinking.com/draftsman/word-panel/manifest.xml
