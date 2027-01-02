<!-- Written by npm run network-page from scripts/network-page.ts. Don’t edit it here. -->

# What Draftsman contacts

Draftsman runs on your computer. It has no analytics and no telemetry, and it calls no AI model. Starting it contacts nothing, and neither does reading a markdown or Word file.

This is every address it contacts. Draftsman’s tests run every tool and fail if one contacts anything else.

| What | Address | When | What is sent | What switches it on |
| --- | --- | --- | --- | --- |
| Google sign-in | `oauth2.googleapis.com` | You sign in, and before other calls to Google, about once an hour | The code or token from your sign-in, and Draftsman’s own ID with Google | Signing in to Google |
| Google Docs | `docs.googleapis.com` | A tool reads or changes a Doc you picked | The Doc’s ID and the change | Signing in, and picking that Doc |
| Pictures in a Google Doc | `docs.google.com`, `*.googleusercontent.com` | A tool needs a picture that is in the Doc | Only the request for the picture | Signing in, and picking that Doc |
| Google Drive | `www.googleapis.com` | A picture goes into a Doc, or a table gets a Google Sheet | The picture, and who may open it or the Sheet: anyone with the link. The picture’s share is taken off again | Signing in |
| Google Sheets | `sheets.googleapis.com` | You turn a table into a figure | The table, its caption and source, and the article’s file name or the Doc’s link | Signing in |
| Wikimedia Commons | `commons.wikimedia.org`, `upload.wikimedia.org`, `thumb.wikimedia.org` | You search for images, or look at or place a result | Your search words. For a picture, only the request | On until you turn it off |
| Pixabay | `pixabay.com`, `cdn.pixabay.com` | You search for images, or look at or place a result | Your search words and your Pixabay key. For a picture, only the request | Adding your key |
| Openverse | `api.openverse.org`, and the site that holds the picture you place, such as Flickr | You search for images, or look at or place a result | Your search words, and your Openverse registration if you have one. For a picture, only the request | Turning it on |
| Pexels | `api.pexels.com`, `images.pexels.com` | You search for images, or look at or place a result | Your search words and your Pexels key. For a picture, only the request | Turning it on, and adding your key |
| The Cleveland Museum of Art | `openaccess-api.clevelandart.org`, `openaccess-cdn.clevelandart.org` | You search for images, or look at or place a result | Your search words. For a picture, only the request | Turning it on |
| The Metropolitan Museum of Art | `collectionapi.metmuseum.org`, `images.metmuseum.org` | You search for images, or look at or place a result | Your search words, then the number of each record found. For a picture, only the request | Turning it on |
| The links in your article | Each site your article links to | You run the check before publishing | Only a request for the page | On; ask your AI to skip the links (`checkLinks` off) |
| The page a picture was saved from | The page noted beside a picture in your own folder | You ask where that picture came from | Only a request for the page. The image sources you have on are then searched by the page’s title | Asking for it |

Every request also carries Draftsman’s name, its version and the address of its GitHub page. As with any web request, the site sees your internet address, and it can send the request on to another address.

An image source you add yourself (`extraSources` in the settings) is contacted at the addresses in its file.

## Opened in other programs

| In | Address | What |
| --- | --- | --- |
| Your browser | `accounts.google.com` | Google’s sign-in and file picker, when you sign in or pick a Doc. Google then sends your browser back to Draftsman on your own computer (`127.0.0.1`). |
| Word | `owensappliedthinking.com`, `appsforoffice.microsoft.com` | The side panel’s page, and the script from Microsoft that every Word add-in loads, when you open the panel. The panel sends nothing about your document. Its guide links to Draftsman’s own page. |

## What this page doesn’t cover

- **Your AI app.** Draftsman gives it what you ask for, such as your article’s text, and the app sends that to its AI model under its own privacy policy.
- **Installing.** `npx` and your AI app’s store download Draftsman. That is between them and the store.
- **The browser that draws pictures.** Draftsman starts the Chrome or Edge you have installed, hidden and with a new, empty profile, and stops it from looking up any address.
