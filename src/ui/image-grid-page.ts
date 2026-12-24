// The image grid's page, shown by AI apps that support MCP Apps. One
// self-contained HTML document: no framework, no network, no storage. It gets
// everything from the show_image_grid result the app passes it, and all it can
// do is tell the AI which ref was picked and ask the app to open a page.
//
// Titles and names come from strangers, so the script sets them with
// textContent and never builds HTML. It is a plain string here: keep
// backslashes, backticks and dollar-brace out of it.

export const IMAGE_GRID_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pick an image</title>
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#ffffff, #1f1f1f));
  --card: var(--color-background-secondary, light-dark(#f5f5f4, #2a2a2a));
  --text: var(--color-text-primary, light-dark(#1c1c1c, #f0f0f0));
  --soft: var(--color-text-secondary, light-dark(#555555, #b8b8b8));
  --line: var(--color-border-primary, light-dark(#c9c9c9, #555555));
  --ring: var(--color-ring-primary, light-dark(#0b57d0, #8ab4f8));
}
* { box-sizing: border-box; }
body { margin: 0; padding: 12px; background: var(--bg); color: var(--text); font: 14px/1.4 var(--font-sans, system-ui, sans-serif); }
h1 { font-size: 15px; margin: 0 0 10px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(min(170px, 100%), 1fr)); }
li { display: flex; flex-direction: column; min-width: 0; max-width: 340px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; text-align: left; cursor: pointer; }
button:focus-visible { outline: 3px solid var(--ring); outline-offset: -3px; }
.pick { display: flex; flex-direction: column; flex: 1; width: 100%; min-width: 0; border-radius: 8px; }
.pick:hover .name { text-decoration: underline; }
.pick[aria-pressed="true"] { box-shadow: inset 0 0 0 3px var(--ring); }
.pic { display: flex; align-items: center; justify-content: center; width: 100%; height: 130px; background: light-dark(#e4e4e2, #383838); color: light-dark(#444444, #d0d0d0); text-align: center; }
.pic img { width: 100%; height: 100%; object-fit: contain; }
.none { padding: 8px; font-size: 13px; }
.facts { display: block; padding: 8px 10px; min-width: 0; width: 100%; }
.facts span { display: block; overflow-wrap: anywhere; }
.name { font-weight: 600; display: -webkit-box !important; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.soft { color: var(--soft); font-size: 13px; }
.open { padding: 6px 10px; font-size: 13px; text-decoration: underline; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
#status { margin: 10px 0 0; min-height: 1.4em; font-weight: 600; overflow-wrap: anywhere; }
#from { margin: 6px 0 0; }
</style>
</head>
<body>
<h1 id="heading">Loading images…</h1>
<ul id="grid" aria-labelledby="heading"></ul>
<p id="status" role="status"></p>
<p id="from" class="soft"></p>
<script>
'use strict';
(function () {
  var host = window.parent;
  var waiting = new Map();
  var nextId = 1;
  var canOpen = false;
  var sending = false;
  var byId = function (id) { return document.getElementById(id); };

  function post(message) {
    message.jsonrpc = '2.0';
    host.postMessage(message, '*');
  }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      waiting.set(id, { resolve: resolve, reject: reject });
      post({ id: id, method: method, params: params });
    });
  }
  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
  }
  function say(text) { byId('status').textContent = text; }

  function applyContext(context) {
    if (!context) return;
    if (context.theme === 'light' || context.theme === 'dark') document.documentElement.style.colorScheme = context.theme;
    var variables = (context.styles && context.styles.variables) || {};
    Object.keys(variables).forEach(function (name) {
      if (/^--(color|font)-[a-z0-9-]+$/.test(name) && typeof variables[name] === 'string') document.documentElement.style.setProperty(name, variables[name]);
    });
  }

  function pick(image, button) {
    if (sending) return;
    sending = true;
    say('Telling the AI…');
    var words = 'Use image ' + JSON.stringify(image.ref) + ' from the grid.';
    request('ui/message', { role: 'user', content: [{ type: 'text', text: words }] }).then(function (result) {
      if (result && result.isError) throw new Error('refused');
      document.querySelectorAll('.pick').forEach(function (b) { b.setAttribute('aria-pressed', String(b === button)); });
      say('Told the AI you picked ' + image.title + '.');
    }).catch(function () {
      say('This app did not pass your pick on. Type it in the chat: ' + words);
    }).then(function () { sending = false; });
  }

  function card(image, thumbnail) {
    var li = el('li');
    var button = el('button', 'pick');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    var pic = el('span', 'pic');
    var noPreview = function () { pic.replaceChildren(el('span', 'none', 'No preview')); };
    if (typeof thumbnail === 'string' && /^data:image[/](png|jpeg|gif|webp);base64,/.test(thumbnail)) {
      var img = el('img');
      img.alt = image.alt;
      img.addEventListener('error', noPreview);
      img.src = thumbnail;
      pic.append(img);
    } else noPreview();
    var facts = el('span', 'facts');
    var name = el('span', 'name', image.title);
    name.title = image.title;
    facts.append(name);
    if (image.creator) facts.append(el('span', 'soft', 'by ' + image.creator));
    facts.append(el('span', 'soft', image.sourceName));
    facts.append(el('span', 'soft', image.license));
    if (image.width && image.height) facts.append(el('span', 'soft', image.width + ' × ' + image.height + ' pixels'));
    button.append(pic, facts);
    button.addEventListener('click', function () { pick(image, button); });
    li.append(button);
    if (canOpen && image.page) {
      var open = el('button', 'open', 'Open its page');
      open.type = 'button';
      open.setAttribute('aria-label', 'Open the page of ' + image.title + ' on ' + image.sourceName);
      open.addEventListener('click', function () {
        request('ui/open-link', { url: image.page }).then(function (r) { if (r && r.isError) throw new Error('refused'); }).catch(function () { say('The page is ' + image.page); });
      });
      li.append(open);
    }
    return li;
  }

  function show(result) {
    var data = (result && result.structuredContent) || {};
    var images = Array.isArray(data.shown) ? data.shown : [];
    var thumbnails = (result && result._meta && result._meta['draftsman/thumbnails']) || {};
    byId('grid').replaceChildren.apply(byId('grid'), images.map(function (i) { return card(i, thumbnails[i.ref]); }));
    if (!images.length) {
      byId('heading').textContent = 'No images to show';
      return;
    }
    byId('heading').textContent = data.spot ? 'Pick an image for: ' + data.spot : 'Pick an image';
    var names = Array.from(new Set(images.filter(function (i) { return i.source !== 'local'; }).map(function (i) { return i.sourceName; })));
    byId('from').textContent = names.length ? 'Images found with ' + names.join(', ') + '. Draftsman is not endorsed by them.' : 'Images from your own folder.';
  }

  window.addEventListener('message', function (event) {
    if (event.source !== host) return;
    var m = event.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && !m.method) {
      var w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.error) w.reject(new Error('refused')); else w.resolve(m.result);
    } else if (m.method === 'ui/notifications/tool-result') show(m.params);
    else if (m.method === 'ui/notifications/tool-cancelled') byId('heading').textContent = 'The search for images was stopped';
    else if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params);
    else if (m.method === 'ui/resource-teardown' || m.method === 'ping') post({ id: m.id, result: {} });
    else if (m.id !== undefined) post({ id: m.id, error: { code: -32601, message: 'Method not found' } });
  });

  request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'draftsman-image-grid', version: '1' },
    appCapabilities: { availableDisplayModes: ['inline'] }
  }).then(function (result) {
    canOpen = !!(result && result.hostCapabilities && result.hostCapabilities.openLinks);
    applyContext(result && result.hostContext);
    post({ method: 'ui/notifications/initialized', params: {} });
    new ResizeObserver(function () {
      post({ method: 'ui/notifications/size-changed', params: { height: Math.ceil(document.body.getBoundingClientRect().height) } });
    }).observe(document.body);
  }).catch(function () { byId('heading').textContent = 'This app could not show the image grid. Pick from the list in the chat.'; });
})();
</script>
</body>
</html>
`;
