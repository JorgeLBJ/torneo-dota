import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the server would draw now: the payment opened (the one asked for, or the first), and which screenshot it shows. */
type Page = { queue: string[]; proof?: string };
type Listener = (event?: unknown) => void;

let server: Page;
let asked: string[];
let dialog: boolean;
let sources: { readyState: number; closed: boolean; on: Record<string, Listener>; addEventListener(type: string, run: Listener): void; close(): void }[];

/** Runs the real script of /admin/pagos over the few elements it touches. */
function openInbox(address: string, phone = false) {
  const draw = (url: string) => {
    const wanted = new URL(url, 'http://x').searchParams.get('ver');
    const open = wanted && server.queue.includes(wanted) ? wanted : (server.queue[0] ?? null);
    return JSON.stringify({ queue: server.queue, open, proof: server.proof ?? '1' });
  };
  const on: Record<string, Listener> = {};
  const filtersOn: Record<string, Listener> = {};
  const windowOn: Record<string, Listener> = {};
  const detail = { inert: false };
  let notice: { button: { click: Listener } } | null = null;
  const region = (html: () => string) => {
    const page = () => JSON.parse(html()) as { queue: string[]; open: string | null; proof: string };
    const row = () => (page().open === null ? null : { getAttribute: () => page().open });
    return {
      get innerHTML() {
        return html();
      },
      querySelector: (selector: string) =>
        selector === 'dialog[open]' ? (dialog ? {} : null)
        : selector === '.req[aria-current="true"]' ? row()
        : selector === '#detail' ? detail
        : selector === '#detail [name="seen"]' ? (page().open === null ? null : { value: page().proof })
        : null,
      querySelectorAll: () => [],
    };
  };
  let shown = draw(address);
  const list = Object.defineProperty(
    { ...region(() => shown), addEventListener: (type: string, run: Listener) => void (on[type] = run), prepend: (node: typeof notice) => void (notice = node) },
    'innerHTML',
    { get: () => shown, set: (html: string) => { shown = html; notice = null; detail.inert = false; } },
  );
  const element = () => {
    const made = { setAttribute: () => undefined, append: (...nodes: unknown[]) => void (made.button = nodes.at(-1) as never), addEventListener: (_: string, run: Listener) => void (made.click = run), button: {} as never, click: (() => undefined) as Listener };
    return made;
  };
  const document = {
    documentElement: { classList: { add: () => undefined } },
    addEventListener: () => undefined,
    querySelectorAll: () => [],
    querySelector: (selector: string) => (selector === '[data-live="list"]' ? list : selector === '[data-filters]' ? { addEventListener: (type: string, run: Listener) => void (filtersOn[type] = run) } : null),
    getElementById: () => null,
    createElement: element,
  };
  class DOMParser {
    parseFromString = (html: string) => ({ querySelector: (selector: string) => (selector === '[data-live="list"]' ? region(() => html) : null), querySelectorAll: () => [] });
  }
  class EventSource {
    readyState = 1;
    closed = false;
    on: Record<string, Listener> = {};
    constructor() {
      sources.push(this);
    }
    addEventListener(type: string, run: Listener) {
      this.on[type] = run;
    }
    close() {
      this.closed = true;
    }
  }
  const fetch = async (url: string) => {
    asked.push(url);
    return { ok: true, redirected: false, url, text: async () => draw(url) };
  };
  const window = {
    fetch, DOMParser, EventSource, setTimeout, clearTimeout,
    matchMedia: () => ({ matches: phone }),
    history: { replaceState: () => undefined },
    addEventListener: (type: string, run: Listener) => void (windowOn[type] = run),
  };
  runInNewContext(readFileSync('public/payments.js', 'utf8'), { document, window, fetch, DOMParser, EventSource, URLSearchParams, FormData: class { *[Symbol.iterator]() {} } });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return {
    opened: () => (JSON.parse(shown) as { open: string | null }).open,
    queue: () => (JSON.parse(shown) as Page).queue,
    /** The decision buttons of the open payment do not answer. */
    held: () => detail.inert && notice !== null,
    update: async () => (notice!.button.click(), settle()),
    change: async () => (sources.at(-1)!.on.change!(), settle()),
    /** A click on a row of the queue, without waiting for its answer. */
    open: (id: string) => {
      const row = { getAttribute: () => id };
      on.click!({ target: { closest: (selector: string) => (selector === '.req' ? row : null) }, button: 0, preventDefault: () => undefined });
    },
    filter: () => filtersOn.input!({ target: { type: 'select-one' } }),
    closeDialog: async () => ((dialog = false), on.close?.(), settle()),
    window: async (type: string, event: object) => (windowOn[type]?.(event), settle()),
    settle,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = { queue: ['1', '2', '3'] };
  asked = [];
  dialog = false;
  sources = [];
  return () => vi.useRealTimers();
});

describe('the open payment while others change', () => {
  it('stays the one of the address, or the first one shown', async () => {
    const byAddress = openInbox('/admin/pagos?ver=2');
    server.queue = ['1', '2', '3', '4'];
    await byAddress.change();
    expect([byAddress.opened(), byAddress.queue()]).toEqual(['2', ['1', '2', '3', '4']]);

    const first = openInbox('/admin/pagos');
    server.queue = ['0', '1', '2', '3'];
    await first.change();
    expect([first.opened(), first.held()]).toEqual(['1', false]);
  });

  it('never turns into another one under the hand of the admin', async () => {
    const page = openInbox('/admin/pagos');
    server.queue = ['2', '3'];
    await page.change();
    expect([page.opened(), page.held()]).toEqual(['1', true]);
    await page.update();
    expect([page.opened(), page.held(), page.queue()]).toEqual(['2', false, ['2', '3']]);
  });

  it('waits for the admin too when its screenshot is another', async () => {
    const page = openInbox('/admin/pagos');
    server.proof = '9';
    await page.change();
    expect(page.held()).toBe(true);
    await page.update();
    expect([page.opened(), page.held()]).toEqual(['1', false]);
  });

  it('opens what the admin asked for even when news arrive meanwhile', async () => {
    const page = openInbox('/admin/pagos');
    page.open('3');
    await page.change();
    expect([page.opened(), page.held()]).toEqual(['3', false]);

    page.filter();
    server.queue = ['2'];
    await page.change();
    expect([page.opened(), page.held()]).toEqual(['2', false]);
  });

  it('follows the queue on the phone, where no payment is open beside it', async () => {
    const page = openInbox('/admin/pagos', true);
    server.queue = ['2', '3'];
    await page.change();
    expect([page.queue(), page.held()]).toEqual([['2', '3'], false]);
  });
});

describe('news that arrive at a bad moment', () => {
  it('are shown when the dialog closes, also those already on their way', async () => {
    const page = openInbox('/admin/pagos');
    dialog = true;
    server.queue = ['1', '2', '3', '4'];
    await page.change();
    expect(page.queue()).toHaveLength(3);
    await page.closeDialog();
    expect(page.queue()).toHaveLength(4);

    server.queue = ['1', '2', '3', '4', '5'];
    sources.at(-1)!.on.change!();
    dialog = true;
    await page.settle();
    expect(page.queue()).toHaveLength(4);
    await page.closeDialog();
    expect(page.queue()).toHaveLength(5);
  });

  it('are not lost when the server refuses the connection for a while', async () => {
    const page = openInbox('/admin/pagos');
    sources[0]!.on.hello!();
    // A dropped connection is retried by the browser.
    sources[0]!.readyState = 0;
    sources[0]!.on.error?.();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sources).toHaveLength(1);
    sources[0]!.readyState = 2;
    sources[0]!.on.error?.();
    server.queue = ['1', '2', '3', '4'];
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sources).toHaveLength(2);
    sources[1]!.on.hello!();
    await page.settle();
    expect(page.queue()).toHaveLength(4);
  });

  it('are asked for when the browser brings the page back', async () => {
    const page = openInbox('/admin/pagos');
    await page.window('pagehide', {});
    expect(sources[0]!.closed).toBe(true);
    server.queue = ['2', '3', '4'];
    await page.window('pageshow', { persisted: true });
    expect([sources.length, page.queue(), page.held()]).toEqual([2, ['2', '3', '4'], false]);
  });
});
