// The Word panel, checked the way it checks documents: the built page in a
// real browser with the stand-in of Word, used by keyboard alone, listened to
// through its live region, and measured for contrast and for text cut off.
// What a real screen reader in real Word says is for a person to hear.
// The tests run side by side, each on pages of its own.

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import type { KeyInput, Page, SerializedAXNode } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';

import { mailboxFromXml, MAILBOX_NS } from '../src/mailbox-part.js';
import type { Mailbox } from '../src/mailbox.js';
import { darkTheme } from '../src/panels/word/theme.js';
import { PanelPages, type OpenOptions } from './panel-page.js';

// Each test opens one page or more, and CI's machines are slow.
vi.setConfig({ testTimeout: 60_000, maxConcurrency: 3 });

let pages: PanelPages;
beforeAll(async () => {
  pages = await PanelPages.start();
}, 60_000);
afterAll(async () => {
  await pages?.close();
});

/** Opens the panel for one test, and closes it when the test is over. */
async function open(onTestFinished: TestContext['onTestFinished'], o?: OpenOptions): Promise<Page> {
  const page = await pages.open(o);
  onTestFinished(() => page.browserContext().close());
  return page;
}

/** What has focus: its name for a screen reader, or its text. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement;
    return a.getAttribute('aria-label') ?? (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement ? a.labels![0]!.textContent! : (a.textContent ?? '').trim());
  });

/** Presses Tab until something whose name starts with this has focus. No mouse, no script focus. */
async function tabTo(page: Page, name: string): Promise<void> {
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const now = await focused(page);
    if (now.startsWith(name)) return;
    seen.push(now);
  }
  throw new Error(`Tab never reached “${name}”, only: ${seen.join(' | ')}`);
}

/** Presses a key and waits for what a screen reader then hears. */
async function hear(page: Page, key: KeyInput): Promise<string> {
  await page.evaluate(() => (document.getElementById('say')!.textContent = ''));
  await page.keyboard.press(key);
  await page.waitForFunction(() => document.getElementById('say')!.textContent !== '');
  return page.$eval('#say', (e) => e.textContent!);
}

const mailbox = async (page: Page): Promise<Mailbox> => {
  const xml = await page.evaluate((ns) => window.office.parts.find((p) => p.ns === ns)!.xml, MAILBOX_NS);
  return (mailboxFromXml(xml) as { mailbox: Mailbox }).mailbox;
};
const messages = (page: Page) => page.$$eval('#findings > li > span:first-child', (all) => all.map((e) => e.textContent!));

describe.concurrent('by keyboard alone', () => {
  it('Check again says what was found and keeps focus', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    await tabTo(page, 'Check again');
    const before = await page.evaluate(() => window.office.calls.filter((c) => c === 'getOoxml').length);
    expect(await hear(page, 'Enter')).toBe('Checked. Color, Fonts, Contrast, Alt text: needs a look. 7 things from your AI’s last check.');
    expect(await page.evaluate(() => window.office.calls.filter((c) => c === 'getOoxml').length)).toBe(before + 1);
    expect(await focused(page)).toBe('Check again');
  });

  it('Jump selects the place; when it is lost, says so and keeps focus', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    await tabTo(page, 'Jump: The text color');
    expect(await hear(page, 'Enter')).toBe('Selected in the document.');
    expect(await page.evaluate(() => window.office.selected)).not.toBeNull();
    expect(await focused(page)).toMatch(/^Jump: The text color/);

    await page.evaluate(() => (window.office.texts = window.office.texts.map(() => 'Something else')));
    expect(await hear(page, 'Space')).toMatch(/^The text has changed since the check/);
    expect(await page.$eval('#findings .problem', (e) => e.textContent)).toMatch(/^The text has changed since the check/);
    expect(await focused(page)).toMatch(/^Jump: The text color/);
  });

  it('Skip takes the finding off and focus goes to the next one, at the end to the last, then to the heading', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    const list = await messages(page);
    await tabTo(page, `Skip: ${list[1]}`);
    expect(await hear(page, 'Enter')).toBe('Skipped. 6 left.');
    expect((await mailbox(page)).findings.filter((f) => f.status === 'skipped').map((f) => f.message)).toEqual([list[1]]);
    expect(await focused(page)).toContain(list[2]);
    // One Tab from there is the next finding's first button.
    await page.keyboard.press('Tab');
    expect(await focused(page)).toBe(`Jump: ${list[2]}`);

    for (let left = 5; left >= 0; left--) {
      await page.evaluate(() => ([...document.querySelectorAll('#findings li')].at(-1)!.querySelector('button') as HTMLElement).focus());
      await tabTo(page, 'Skip');
      expect(await hear(page, 'Enter')).toBe(left ? `Skipped. ${left} left.` : 'Skipped. None left.');
      expect(await focused(page)).toContain(left ? (await messages(page)).at(-1)! : 'To look at');
    }
  });

  it('Apply makes the fix and moves on; a place that has changed is left alone and says so', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    const list = await messages(page);
    await tabTo(page, 'Apply: The text color');
    expect(await hear(page, 'Enter')).toBe('Applied. 6 left.');
    expect(await page.evaluate(() => window.office.looks.map((l) => l.color.toLowerCase()))).toContain('#1f2933');
    expect(await focused(page)).toContain(list[1]);

    await page.evaluate(() => window.office.looks.forEach((l) => (l.font = 'Georgia')));
    await tabTo(page, 'Apply: The font');
    expect(await hear(page, 'Enter')).toMatch(/^This place has changed since the check, so it was left alone/);
    expect(await focused(page)).toMatch(/^Apply: The font/);
  });

  it('alt text: approve, edit, reject and decorative, and an empty one points back at the box', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    await tabTo(page, 'Alt text for picture 1');
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Delete');
    await tabTo(page, 'Approve: Alt text for picture 1');
    expect(await hear(page, 'Enter')).toMatch(/^Alt text can’t be empty/);
    expect(await focused(page)).toBe('Alt text for picture 1');
    const box = await page.evaluate(() => {
      const a = document.activeElement!;
      return { invalid: a.getAttribute('aria-invalid'), why: document.getElementById(a.getAttribute('aria-describedby')!)!.textContent };
    });
    expect(box).toEqual({ invalid: 'true', why: expect.stringMatching(/^Alt text can’t be empty/) as string });

    await page.keyboard.type('One blue pixel');
    // Words typed into the other draft stay when this one is approved.
    await tabTo(page, 'Alt text for picture 2');
    await page.keyboard.press('End');
    await page.keyboard.type(', linked');
    await tabTo(page, 'Approve: Alt text for picture 1');
    expect(await hear(page, 'Enter')).toBe('The alt text is in the picture. 1 left.');
    expect(await focused(page)).toContain('Alt text for picture 2');
    expect(await page.$eval('#drafts textarea', (b) => b.value)).toBe('A draft for picture 2, linked');
    expect(await page.evaluate(() => window.office.pictures.flat().map((p) => p.alt))).toContain('One blue pixel');
    await tabTo(page, 'Reject');
    expect(await hear(page, 'Enter')).toBe('Rejected. Your AI can draft another. None left.');
    expect(await focused(page)).toBe('Alt text to approve');

    const other = await open(onTestFinished, { unlocked: true });
    await tabTo(other, 'Decorative');
    expect(await hear(other, 'Enter')).toMatch(/^Noted\. Also tick Mark as decorative in Word/);
    expect((await mailbox(other)).altText.map((d) => d.status)).toEqual(['decorative', 'pending']);
  });

  it('a brand correction: yes, then no, and then the section is gone and focus isn’t lost', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    await tabTo(page, 'Save: color #2563eb');
    expect(await hear(page, 'Enter')).toBe('Saved at your AI’s next check. 1 left.');
    expect(await focused(page)).toContain('Save color #a61b1b');
    await tabTo(page, 'Don’t save: color #a61b1b');
    expect(await hear(page, 'Enter')).toBe('Not saved. None left.');
    expect((await mailbox(page)).corrections.map((c) => c.status)).toEqual(['approved', 'rejected']);
    expect(await page.$eval('#corrections-section', (e) => (e as HTMLElement).hidden)).toBe(true);
    expect(await focused(page)).toBe('To look at');
  });

  it('a pack key: a wrong one is explained at the field, a right one unlocks and says so', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    await tabTo(page, 'Pack key');
    await page.keyboard.type('not a key');
    expect(await hear(page, 'Enter')).toBe('That isn’t a pack key. It starts with DMPACK1.');
    expect(await focused(page)).toBe('Pack key');
    expect(await page.$eval('#pack-key', (e) => [e.getAttribute('aria-invalid'), document.getElementById(e.getAttribute('aria-describedby')!)!.textContent])).toEqual(['true', 'That isn’t a pack key. It starts with DMPACK1.']);

    await page.$eval('#pack-key', (e) => ((e as HTMLInputElement).value = ''));
    await page.keyboard.type(pages.packKey);
    await tabTo(page, 'Unlock');
    expect(await hear(page, 'Enter')).toBe('Unlocked for 1 seat.');
    expect(await focused(page)).toBe('Accessibility and Brand Pack');
    // The message can still be read, and what the pack adds is there.
    expect(await page.$eval('#pack-status', (e) => e.checkVisibility() && e.textContent)).toBe('Unlocked for 1 seat.');
    expect(await page.$eval('#pack-offer', (e) => e.checkVisibility())).toBe(false);
    expect(await page.$$eval('#drafts li, #corrections li', (all) => all.length)).toBe(4);
  });

  it('a good pack key: the message is heard once, and stays when the panel checks again', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    await page.evaluate(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      const region = document.getElementById('say')!;
      new MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
    });
    await tabTo(page, 'Pack key');
    await page.keyboard.type(pages.packKey);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as unknown as { heard: string[] }).heard.length > 0);
    const seen = () => page.$eval('#pack-status', (e) => e.checkVisibility() && e.textContent);
    expect(await seen()).toBe('Unlocked for 1 seat.');

    await page.focus('#refresh');
    expect(await hear(page, 'Enter')).toMatch(/^Checked\./);
    expect(await seen()).toBe('Unlocked for 1 seat.');
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard.filter((t) => t.includes('Unlocked')))).toEqual(['Unlocked for 1 seat.']);
  });

  it('a damaged key and another product’s key are explained at the field, and unlock nothing', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    const [name, license, signature] = pages.packKey.split('.') as [string, string, string];
    const damaged = [name, license, (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1)].join('.');
    for (const [key, why] of [
      [damaged, 'That key doesn’t check out. Copy it again from your receipt.'],
      [pages.otherProductKey, 'That key is for another product.'],
    ] as const) {
      await page.$eval('#pack-key', (e) => ((e as HTMLInputElement).value = ''));
      await page.focus('#pack-key');
      await page.keyboard.type(key);
      expect(await hear(page, 'Enter')).toBe(why);
      expect(await focused(page)).toBe('Pack key');
      expect(await page.$eval('#pack-key', (e) => [e.getAttribute('aria-invalid'), document.getElementById(e.getAttribute('aria-describedby')!)!.textContent])).toEqual(['true', why]);
      expect(await page.$eval('#pack-status', (e) => e.checkVisibility())).toBe(true);
      expect(await page.evaluate(() => localStorage.getItem('draftsman-pack-key'))).toBeNull();
    }
  });

  it('what each reading means can be opened and read', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    await tabTo(page, 'What these readings mean');
    await page.keyboard.press('Enter');
    expect(await page.$$eval('#notes dd', (all) => all.filter((e) => e.checkVisibility() && e.textContent).length)).toBe(6);
  });

  it('when Word refuses, says so, and the item and focus stay', async ({ onTestFinished }) => {
    const page = await open(onTestFinished);
    const list = await messages(page);
    await page.evaluate(() => (window.office.customXmlParts.getByNamespaceAsync = () => { throw new Error('the document is read-only'); }));
    await tabTo(page, 'Skip');
    expect(await hear(page, 'Enter')).toMatch(/^Word couldn’t do that: the document is read-only\. .*Then try again\.$/);
    expect(await messages(page)).toEqual(list);
    expect(await focused(page)).toBe(`Skip: ${list[0]}`);
  });
});

/** Every visible text and control of the page with the colors it really has, as contrast ratios. */
const contrasts = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data];
    };
    const light = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const behind = (e: Element | null): number[] => {
      for (; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] === 255) return c;
      }
      return [255, 255, 255, 255];
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const name = (e: Element) => `${e.tagName.toLowerCase()} ${e.id || e.className || (e.textContent ?? '').slice(0, 30)}`;
    const text: [string, number][] = [];
    const edges: [string, number][] = [];
    for (const e of document.querySelectorAll('body *')) {
      if (!e.checkVisibility() || e.id === 'say') continue;
      const style = getComputedStyle(e);
      if (e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) text.push([name(e), ratio(rgba(style.color), behind(e))]);
      if (e.matches('button, textarea, input')) edges.push([name(e), ratio(rgba(style.borderTopColor), behind(e.parentElement))]);
    }
    const focus = document.getElementById('refresh')!;
    focus.focus({ focusVisible: true } as FocusOptions);
    const ring = getComputedStyle(focus);
    edges.push(['focus ring', ring.outlineStyle === 'none' ? 0 : ratio(rgba(ring.outlineColor), behind(focus.parentElement))]);
    return { text, edges, paper: behind(document.body).slice(0, 3) };
  });

async function forcedColors(page: Page): Promise<void> {
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: 'dark' }] });
}

const LOOKS = [
  { name: 'the light theme', theme: { isDarkTheme: false }, dark: false, forced: false },
  { name: 'the dark theme', theme: { isDarkTheme: true }, dark: true, forced: false },
  { name: 'a high contrast theme', theme: undefined, dark: true, forced: true },
];

describe.concurrent('to the eye', () => {
  for (const look of LOOKS) {
    it(`text is at least 4.5 to 1 and controls 3 to 1 in ${look.name}`, async ({ onTestFinished }) => {
      for (const unlocked of [true, false]) {
        const page = await open(onTestFinished, { unlocked, ...(look.theme ? { theme: look.theme } : {}) });
        if (look.forced) await forcedColors(page);
        // Everything that can show: the meanings open, and a problem below a finding.
        await page.$eval('#notes', (e) => ((e as HTMLDetailsElement).open = true));
        await page.evaluate(() => (window.office.texts = window.office.texts.map(() => 'Something else')));
        await page.focus('#findings button');
        await hear(page, 'Enter');
        const c = await contrasts(page);
        expect(c.paper.every((v) => (look.dark ? v < 64 : v > 192))).toBe(true);
        expect(c.text.length).toBeGreaterThan(40);
        expect(c.text.filter(([, r]) => r < 4.5)).toEqual([]);
        expect(c.edges.filter(([, r]) => r < 3)).toEqual([]);
      }
    });
  }

  it('follows the Office theme when it changes while the panel is open', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { theme: { isDarkTheme: false } });
    await page.evaluate(() => {
      (window as unknown as { Office: { context: { officeTheme: object } } }).Office.context.officeTheme = { isDarkTheme: true };
      dispatchEvent(new Event('focus'));
    });
    expect(await page.$eval(':root', (e) => (e as HTMLElement).dataset['theme'])).toBe('dark');
    // Older versions of Word give only colors.
    expect([{ bodyBackgroundColor: '#262626' }, { bodyBackgroundColor: '#FFFFFF' }, {}, undefined].map(darkTheme)).toEqual([true, false, false, false]);
  });

  it('no reading is given by color alone', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    const tiles = await page.$$eval('#strip li', (all) => all.map((e) => ({ tone: e.className, text: (e as HTMLElement).innerText })));
    expect(tiles).toHaveLength(6);
    for (const t of tiles) expect(t.text).toContain({ good: 'Good', attention: 'Needs a look' }[t.tone] ?? 'No');
  });

  const SIZES = [
    { name: 'text at 200% in a panel 320 wide', width: 320, root: '200%' },
    { name: 'the panel zoomed to 200%, 320 wide', width: 160, root: '100%' },
    { name: 'a panel 320 wide', width: 320, root: '100%' },
  ];
  for (const unlocked of [true, false]) {
    it(`nothing is cut off at 320 wide, with text at 200%, or zoomed to 200%, ${unlocked ? 'with' : 'without'} the pack`, async ({ onTestFinished }) => {
      const page = await open(onTestFinished, { unlocked });
      await page.$eval('#notes', (e) => ((e as HTMLDetailsElement).open = true));
      const was = await page.$eval('#findings button', (e) => Number.parseFloat(getComputedStyle(e).fontSize));
      for (const size of SIZES) {
        await page.setViewport({ width: size.width, height: 900 });
        await page.$eval(':root', (e, root) => void ((e as HTMLElement).style.fontSize = root), size.root);
        const r = await page.evaluate(() => {
          const out: string[] = [];
          for (const e of document.querySelectorAll<HTMLElement>('body *')) {
            if (!e.checkVisibility() || e.id === 'say') continue;
            const b = e.getBoundingClientRect();
            const scrolls = e.matches('input');
            if (b.left < 0 || b.right > innerWidth + 0.5 || (!scrolls && e.clientWidth && e.scrollWidth > e.clientWidth + 1) || (!scrolls && e.clientHeight && getComputedStyle(e).overflowY !== 'visible' && e.scrollHeight > e.clientHeight + 1))
              out.push(`${e.tagName} ${e.id || e.textContent!.slice(0, 30)}`);
          }
          return { out, wide: document.documentElement.scrollWidth - innerWidth, font: Number.parseFloat(getComputedStyle(document.querySelector('#findings button')!).fontSize) };
        });
        expect(r.font / was).toBeCloseTo(Number.parseFloat(size.root) / 100);
        expect(r.out, size.name).toEqual([]);
        expect(r.wide, size.name).toBeLessThanOrEqual(0);
      }
    });
  }

  it('every control is at least 24 by 24 pixels', async ({ onTestFinished }) => {
    const page = await open(onTestFinished, { unlocked: true });
    const small = await page.$$eval('button, textarea, input, summary', (all) => all.filter((e) => e.checkVisibility()).filter((e) => e.getBoundingClientRect().height < 24 || e.getBoundingClientRect().width < 24).map((e) => e.outerHTML));
    expect(small).toEqual([]);
  });
});

describe.concurrent('names and structure', () => {
  it('every control has a name that holds its visible words, and no two have the same one', async ({ onTestFinished }) => {
    for (const unlocked of [true, false]) {
      const page = await open(onTestFinished, { unlocked });
      const all = (n: SerializedAXNode): SerializedAXNode[] => [n, ...(n.children ?? []).flatMap(all)];
      const controls = all((await page.accessibility.snapshot({ interestingOnly: false }))!).filter((n) => ['button', 'textbox', 'link', 'DisclosureTriangle'].includes(n.role));
      // All of them are in the tree: nothing below is checked on an empty list.
      expect(controls).toHaveLength(await page.$$eval('button, textarea, input, a, summary', (e) => e.filter((c) => c.checkVisibility()).length));
      const names = controls.map((n) => `${n.role} ${n.name}`);
      expect(controls.every((n) => n.name?.trim())).toBe(true);
      const seen = await page.$$eval('button', (all) => all.map((b) => [b.textContent!, b.getAttribute('aria-label') ?? b.textContent!]));
      for (const [words, name] of seen) expect(name!.startsWith(words!)).toBe(true);
      expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    }
  });

  it('axe finds nothing, in each state', async ({ onTestFinished }) => {
    const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
    const states = [{ unlocked: true }, {}, { noMailbox: true }, { unlocked: true, theme: { isDarkTheme: true } }];
    for (const state of states) {
      const page = await open(onTestFinished, state);
      await page.evaluate(axe);
      const found = await page.evaluate(async () => {
        const run = (window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } }).axe.run;
        return (await run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
      });
      expect(found).toEqual([]);
    }
  });
});
