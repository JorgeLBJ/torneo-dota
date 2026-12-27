import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Answer = { name: string | null; join: string | null };
interface Box {
  own: boolean;
  slug: string;
  html: string;
  hidden: boolean;
}

/** The public page as the script sees it: the button, the general box and the note under the places. */
function openPage(slug: string | null = 'relampago') {
  const asked: { url: string; reply: (answer: Answer | 'fails') => Promise<void> }[] = [];
  const on: Record<string, (event: object) => void> = {};
  const label = { textContent: 'Mi cuenta' };
  const attributes: Record<string, string> = {};
  let boxes: Box[] = [];
  let notes: { hidden: boolean }[] = [];
  let placed = 0;
  const render = (next: string | null) => {
    boxes = next === null ? [] : [{ own: false, slug: next, html: 'general', hidden: false }];
    notes = [{ hidden: false }];
  };
  render(slug);
  const node = (box: Box) => ({
    getAttribute: () => box.slug,
    set hidden(value: boolean) {
      box.hidden = value;
    },
    insertAdjacentHTML: (_where: string, html: string) => {
      placed += 1;
      boxes.push({ own: true, slug: '', html, hidden: false });
    },
    remove: () => void (boxes = boxes.filter((item) => item !== box)),
  });
  const app = {
    querySelector: (selector: string) => {
      const found = boxes.find((box) => box.own === (selector === '[data-own]'));
      return found ? node(found) : null;
    },
    querySelectorAll: () => notes,
  };
  const link = {
    querySelector: () => label,
    setAttribute: (name: string, value: string) => void (attributes[name] = value),
    removeAttribute: (name: string) => void delete attributes[name],
  };
  const window: Record<string, unknown> = { addEventListener: (type: string, run: (event: object) => void) => void (on[type] = run) };
  const document = {
    visibilityState: 'visible',
    getElementById: (id: string) => (id === 'app' ? app : link),
    addEventListener: (type: string, run: (event: object) => void) => void (on[type] = run),
  };
  const fetch = (url: string) =>
    new Promise((resolve, reject) => {
      asked.push({
        url,
        reply: async (answer) => {
          if (answer === 'fails') reject(new Error('offline'));
          else resolve({ ok: true, json: () => Promise.resolve(answer) });
          await new Promise((done) => setTimeout(done));
        },
      });
    });
  window.fetch = fetch;
  runInNewContext(readFileSync('public/account.js', 'utf8'), { window, document, fetch, encodeURIComponent });
  return {
    asked,
    label,
    attributes,
    /** The box the visitor sees. */
    seen: () => boxes.filter((box) => !box.hidden).map((box) => box.html).join('+'),
    /** How many times the own box was built: building it again would drop the keyboard focus. */
    placed: () => placed,
    note: () => notes.every((item) => !item.hidden),
    liveRefresh: (next: string | null = slug) => {
      render(next);
      (window.Account as { refresh(): void }).refresh();
    },
    comeBack: () => on.visibilitychange!({}),
    goAway: () => {
      document.visibilityState = 'hidden';
      on.visibilitychange!({});
      document.visibilityState = 'visible';
    },
    backButton: (persisted: boolean) => on.pageshow!({ persisted }),
  };
}

const nayra: Answer = { name: 'Nayra', join: 'en revisión' };
const nobody: Answer = { name: null, join: null };

describe('the public page of whoever is signed in', () => {
  it('stays general until it knows, and for a visitor without a session', async () => {
    const page = openPage();
    expect(page.asked.map(({ url }) => url)).toEqual(['/cuenta/yo?torneo=relampago']);
    expect(page.label.textContent).toBe('Mi cuenta');
    await page.asked[0]!.reply(nobody);
    expect([page.label.textContent, page.seen(), page.note()]).toEqual(['Mi cuenta', 'general', true]);
  });

  it('puts the name on the button and the own registration in the box', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nayra);
    expect([page.label.textContent, page.attributes['aria-label'], page.seen(), page.note()]).toEqual(['Nayra', 'Mi cuenta, Nayra', 'en revisión', false]);
  });

  it('only changes the name on a page without a box', async () => {
    const page = openPage(null);
    expect(page.asked[0]!.url).toBe('/cuenta/yo?torneo=');
    await page.asked[0]!.reply(nayra);
    expect([page.label.textContent, page.seen(), page.note()]).toEqual(['Nayra', '', true]);
  });

  it('survives a live refresh without a jump, and asks again because the state may have changed', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nayra);
    page.liveRefresh();
    expect([page.seen(), page.note()]).toEqual(['en revisión', false]);
    expect(page.asked).toHaveLength(2);
    await page.asked[1]!.reply({ name: 'Nayra', join: 'inscrito' });
    expect(page.seen()).toBe('inscrito');
  });

  it('does not ask on every live refresh for visitors without a session', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nobody);
    page.liveRefresh();
    expect(page.asked).toHaveLength(1);
    expect(page.seen()).toBe('general');
  });

  it('asks again on a live refresh while it has no answer: the first one failed, or is late', async () => {
    const page = openPage();
    await page.asked[0]!.reply('fails');
    page.liveRefresh();
    expect(page.asked).toHaveLength(2);
    // The tournament changes before that answer arrives.
    page.liveRefresh('otro');
    await page.asked[1]!.reply(nayra);
    expect(page.asked[2]!.url).toBe('/cuenta/yo?torneo=otro');
    await page.asked[2]!.reply({ name: 'Nayra', join: 'inscrito' });
    expect([page.label.textContent, page.seen()]).toEqual(['Nayra', 'inscrito']);
  });

  it('leaves the box alone when nothing changed', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nayra);
    page.comeBack();
    await page.asked[1]!.reply({ ...nayra });
    expect([page.seen(), page.placed()]).toEqual(['en revisión', 1]);
    page.comeBack();
    await page.asked[2]!.reply({ name: 'Nayra', join: 'inscrito' });
    expect([page.seen(), page.placed()]).toEqual(['inscrito', 2]);
  });

  it('never shows the registration of one tournament in another', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nayra);
    page.liveRefresh('otro');
    expect([page.seen(), page.note(), page.label.textContent]).toEqual(['general', true, 'Nayra']);
    expect(page.asked[1]!.url).toBe('/cuenta/yo?torneo=otro');
  });

  it('notices a session that starts or ends in another tab', async () => {
    const page = openPage();
    await page.asked[0]!.reply(nobody);
    page.goAway();
    expect(page.asked).toHaveLength(1);
    page.comeBack();
    await page.asked[1]!.reply(nayra);
    expect([page.label.textContent, page.seen()]).toEqual(['Nayra', 'en revisión']);
    page.comeBack();
    await page.asked[2]!.reply(nobody);
    expect([page.label.textContent, page.attributes['aria-label'], page.seen(), page.note()]).toEqual(['Mi cuenta', undefined, 'general', true]);
  });

  it('asks again when the back button brings the page back as it was', () => {
    const page = openPage();
    page.backButton(false);
    expect(page.asked).toHaveLength(1);
    page.backButton(true);
    expect(page.asked).toHaveLength(2);
  });

  it('listens only to the newest answer, and keeps what it shows when one never arrives', async () => {
    const page = openPage();
    page.comeBack();
    await page.asked[1]!.reply(nayra);
    await page.asked[0]!.reply(nobody);
    expect(page.label.textContent).toBe('Nayra');
    page.comeBack();
    await page.asked[2]!.reply('fails');
    expect([page.label.textContent, page.seen()]).toEqual(['Nayra', 'en revisión']);
  });
});
