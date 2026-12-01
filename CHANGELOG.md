# Changelog

## Unreleased

- Google Docs ship in 1.0 (Jan 12). New: the Drive image uploader. A new picture for a Doc goes into a "Draftsman images" folder in your Drive, is shared by link just long enough for Docs to insert it, then unshared; Google keeps its own copy. If unsharing fails, the picture is still placed and you're told which file is still shared. Docs doesn't take alt text for an inserted picture, so tools that place one tell you the alt text to add by hand. Opening a Doc from Google's file picker comes next; until then a Doc link is still refused.
- `list_setup` shows which image sources, styles and Google sign-in are set up and ready: each source on or off, whether it needs a key and has one (never the key), and how to fix it; the active style, every style available, and any style file that fails to parse; and whether you're signed in to Google (never the token), with the sign-in command if not. Local checks only, no network calls.
