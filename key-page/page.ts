// The key page's HTML, in Draftsman's brand. It loads nothing from anywhere,
// and the browser is told not to keep it, index it or pass its address on.

const TOOL = 'https://owensappliedthinking.com/tools/draftsman/';
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root { color-scheme: light dark; --ink: #1E2226; --paper: #F4F1EA; --card: #fff; --quiet: #4A5056; --line: #D9D6CF; --brass: #7A5A07; }
@media (prefers-color-scheme: dark) { :root { --ink: #F4F1EA; --paper: #1E2226; --card: #2A2F34; --quiet: #C3C6C9; --line: #4A5056; --brass: #D9A93A; } }
body { margin: 0; background: var(--paper); color: var(--ink); font: 1.0625rem/1.55 system-ui, sans-serif; overflow-wrap: anywhere; }
main { max-width: 42rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
header { display: flex; align-items: center; gap: .8rem; }
header svg { width: 52px; height: 52px; flex: none; }
header strong { display: block; font-size: 1.35rem; line-height: 1.2; }
header span { color: var(--brass); font-size: .75rem; font-weight: 700; letter-spacing: .12em; }
h1 { font-size: 1.7rem; line-height: 1.25; margin: 1.8rem 0 .5rem; }
h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
.key { background: var(--card); border: 1px solid var(--line); border-left: 4px solid #D9A93A; border-radius: 8px; padding: .8rem 1rem; margin: .8rem 0; }
.key label { display: block; font-weight: 600; margin-bottom: .3rem; }
.key textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--quiet); border-radius: 4px; padding: .4rem .5rem; background: none; color: inherit; font: .85rem/1.5 ui-monospace, monospace; resize: vertical; overflow-wrap: anywhere; field-sizing: content; }
button { font: inherit; font-weight: 600; padding: .45rem 1rem; border: 1px solid var(--brass); border-radius: 6px; background: #D9A93A; color: #1E2226; cursor: pointer; }
a { color: var(--brass); }
:focus-visible { outline: 3px solid var(--brass); outline-offset: 2px; }
li { margin: .4rem 0; }
html { scroll-padding: 7rem 0 2rem; }
[role=status] { position: sticky; top: 0; min-height: 1.55em; margin: .5rem 0; padding: .2rem 0; background: var(--paper); font-weight: 600; }
.quiet { color: var(--quiet); font-size: .92rem; }`;

/** The Draftsman tile, from the brand kit (oat-assets, brand/draftsman/exports/favicon.svg, the light one). */
const ICON = `<svg viewBox="0 0 128 128" aria-hidden="true"><g transform="translate(0.0 0.0) scale(1.00000)"><rect x="9" y="9" width="110" height="110" rx="16" fill="#B8860B" stroke="#7A5A07" stroke-width="6"/><rect x="12" y="12" width="104" height="90" rx="13" fill="#D9A93A"/><path d="M30.95592548698187 0V40.91047169268131L159.650281958282 55.84318242967129H176.85037573426962V0ZM101.1313262656331 0Q103.1313262656331 46.31653545051813 103.97293647006154 98.12101289257407Q104.81454667448997 149.92549033463 104.95614467188716 204.6388926282525Q105.09774266928434 259.352294921875 105.09774266928434 312.2372761666775V349.6304971575737Q105.09774266928434 401.34730116277933 104.95614467188716 454.36864364519715Q104.81454667448997 507.389986127615 104.11453446745872 559.1652043424547Q103.41452226042747 610.9404225572944 101.41452226042747 657.2569580078125H265.39971923828125Q263.99969482421875 611.5403981432319 262.99969482421875 559.9775553196669Q261.99969482421875 508.41471249610186 261.85809682682157 455.18099462240934Q261.7164988294244 401.94727674871683 261.7164988294244 349.6304971575737V312.66202694922686Q261.7164988294244 259.9522705078125 261.85809682682157 205.53885600715876Q261.99969482421875 151.125441506505 262.99969482421875 99.02097627148032Q263.99969482421875 46.91651103645563 265.39971923828125 0ZM189.5269062370062 0V45.303484193980694H296.7317473515868Q354.2597228437662 45.303484193980694 395.4414316341281 79.26294972002506Q436.62314042449 113.22241524606943 458.91351518034935 176.7908178307116Q481.2038899362087 240.35922041535378 481.2038899362087 329.04437255859375Q481.2038899362087 466.2927887812257 432.27267299219966 539.2107436992228Q383.3414560481906 612.1286986172199 298.6522795781493 612.1286986172199H189.5269062370062V657.2569580078125H311.02733348309994Q416.77919705212116 657.2569580078125 491.3188088685274 617.8322072252631Q565.8584206849337 578.4074564427137 605.1503696627915 505.6065459921956Q644.4423186406493 432.8056355416775 644.4423186406493 331.5930500924587Q644.4423186406493 227.13278397917747 602.1167428568006 153.05753476172686Q559.7911670729518 78.98228554427624 482.7551654577255 39.49114277213812Q405.71916384249926 0 300.79228395968676 0ZM30.95592548698187 616.3464863151312V657.2569580078125H176.85037573426962V601.4137755781412H159.650281958282Z" transform="translate(25.99 92) scale(0.11263 -0.11263)" fill="#1E2226"/></g></svg>`;

// The Copy buttons do nothing without this, so it is what shows them. Each says
// in the page's live region what it did, and keeps focus. When the browser
// won't copy, one key is selected to copy by hand; several can't be.
const SCRIPT = `
const say = document.querySelector('[role=status]');
let timer;
for (const b of document.querySelectorAll('button[data-copy]')) {
  const word = b.textContent;
  b.hidden = false;
  b.addEventListener('click', async () => {
    const boxes = [...document.querySelectorAll(b.dataset.copy)];
    let said = 'Copied ' + b.dataset.what + '.';
    try { await navigator.clipboard.writeText(boxes.map((x) => x.value).join('\\n')); b.textContent = 'Copied'; setTimeout(() => { b.textContent = word; }, 2500); }
    catch {
      said = 'Your browser didn’t let this page copy. ';
      if (boxes.length > 1) said += 'Copy the keys one at a time.';
      else { boxes[0].focus(); boxes[0].select(); said += b.dataset.what[0].toUpperCase() + b.dataset.what.slice(1) + ' is selected: press Ctrl+C, or Cmd+C on a Mac.'; }
    }
    // Emptied first, so that the same words are heard again.
    say.textContent = '';
    clearTimeout(timer);
    timer = setTimeout(() => { say.textContent = said; }, 50);
  });
}`;

function html(status: number, title: string, body: string): Response {
  const nonce = crypto.randomUUID();
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)} · Draftsman</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
<header>${ICON}<div><strong>Draftsman</strong><span>AN OAT TOOL</span></div></header>
${body}
</main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>
`;
  return new Response(page, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

const help = (contact: string | undefined) =>
  contact ? `Questions? Write to us: <a href="mailto:${escape(contact)}">${escape(contact)}</a>.` : `Questions? See <a href="${TOOL}">Draftsman’s page</a>.`;

/** A page with no key on it: what happened and what to do next. `again` adds a link that loads the same address, for when that can help. */
export function messagePage(status: number, title: string, words: string, contact?: string, again = false): Response {
  return html(status, title, `<h1>${escape(title)}</h1>\n<p>${escape(words)}</p>\n${again ? '<p><a href="">Try again</a></p>\n' : ''}<p class="quiet">${help(contact)}</p>`);
}

export function keysPage(order: string, keys: string[], contact?: string): Response {
  const many = keys.length > 1;
  // The name stays when the word on the button turns to "Copied" for a moment; the live region says it.
  const copy = (boxes: string, what: string, words: string, name = words) => `<button type="button" hidden data-copy="${boxes}" data-what="${what}" aria-label="${name}">${words}</button>`;
  const boxes = keys
    .map((key, i) => {
      const [id, n] = [`key-${i + 1}`, `key ${i + 1} of ${keys.length}`];
      return `<div class="key"><label for="${id}">${many ? `K${n.slice(1)}` : 'Pack key'}</label><textarea id="${id}" rows="4" readonly spellcheck="false">${escape(key)}</textarea>${many ? copy(`#${id}`, n, 'Copy', `Copy ${n}`) : copy(`#${id}`, 'the key', 'Copy')}</div>`;
    })
    .join('\n');
  return html(
    200,
    many ? `Your ${keys.length} pack keys` : 'Your pack key',
    `<h1>${many ? `Your ${keys.length} pack keys` : 'Your pack key'}</h1>
<p>Thank you for buying the Accessibility and Brand Pack.${many ? ' Give one key to each person.' : ''}</p>
<p><strong>Save ${many ? 'these keys' : 'this key'} now</strong>, somewhere you’ll find ${many ? 'them' : 'it'} again. This page shows the same ${many ? 'keys' : 'key'} if you come back to it, so bookmark it, and keep the address to yourself: anyone who has it can see ${many ? 'them' : 'it'}.</p>
<noscript><p>To copy a key, go to its box, press Ctrl+A and then Ctrl+C (Cmd+A and Cmd+C on a Mac). On a phone, touch and hold the key.</p></noscript>
${many ? `<p>${copy('.key textarea', `all ${keys.length} keys`, 'Copy all keys')}</p>\n` : ''}<p role="status"></p>
${boxes}
<h2>Unlock the pack</h2>
<ol>
<li>In Word, open the Draftsman panel: <strong>Home</strong> tab, <strong>Check document</strong>. If you don’t have the panel yet, get it from <a href="${TOOL}">Draftsman’s page</a>.</li>
<li>Under <strong>Accessibility and Brand Pack</strong>, paste ${many ? 'your key' : 'the key'} in the <strong>Pack key</strong> box.</li>
<li>Choose <strong>Unlock</strong>. The panel checks the key itself, so nothing is sent anywhere.</li>
</ol>
<p>On another computer, paste the same key again.</p>
<p class="quiet">Order ${escape(order)}. ${help(contact)}</p>`,
  );
}
