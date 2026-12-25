import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the server would draw now: the payment opened (the one asked for, or the first), and which screenshot it shows. */
type Page = { queue: string[]; proof?: string };
type Listener = (event?: unknown) => void;

let server: Page;
let asked: string[];
let dialog: boolean;
/** A decision is on its way to the server. */
let deciding: boolean;
/** The row of the queue with the keyboard on it. */
let focused: string | null;
let sources: { readyState: number; closed: boolean; on: Record<string, Listener>; addEventListener(type: string, run: Listener): void; close(): void }[];

/** Runs the real script of /admin/pagos over the few elements it touches. */
function openInbox(address: string, width = 1440) {
  const draw = (url: string) => {
    const wanted = new URL(url, 'http://x').searchParams.get('ver');
    const open = wanted && server.queue.includes(wanted) ? wanted : (server.queue[0] ?? null);
    return JSON.stringify({ queue: server.queue, open, proof: server.proof ?? '1' });
  };
  const on: Record<string, Listener> = {};
  const filtersOn: Record<string, Listener> = {};
  const windowOn: Record<string, Listener[]> = {};
  const documentOn: Record<string, Listener[]> = {};
  const detail = { inert: false, scrollTop: 0 };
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
        : selector === '.is-busy' ? (deciding ? {} : null)
        : selector.startsWith('.req[data-id=') ? { focus: () => void (focused = /"(.*)"/.exec(selector)![1]!) }
        : selector === '.req[aria-current="true"]' ? row()
        : selector === '#detail' ? detail
        : selector === '#detail [name="seen"]' ? (page().open === null ? null : { value: page().proof })
        : null,
      querySelectorAll: () => [],
    };
  };
  let shown = draw(address);
  const list = Object.defineProperty(
    { ...region(() => shown), addEventListener: (type: string, run: Listener) => void (on[type] = run), prepend: (node: typeof notice) => void (notice = node), contains: () => focused !== null },
    'innerHTML',
    { get: () => shown, set: (html: string) => { shown = html; notice = null; focused = null; detail.inert = false; detail.scrollTop = 0; } },
  );
  const element = () => {
    const made = { setAttribute: () => undefined, append: (...nodes: unknown[]) => void (made.button = nodes.at(-1) as never), addEventListener: (_: string, run: Listener) => void (made.click = run), button: {} as never, click: (() => undefined) as Listener };
    return made;
  };
  const document = {
    documentElement: { classList: { add: () => undefined }, style: { setProperty: () => undefined } },
    get activeElement() {
      const id = focused;
      return id === null ? {} : { closest: () => ({ getAttribute: () => id }) };
    },
    addEventListener: (type: string, run: Listener) => void (documentOn[type] = [...(documentOn[type] ?? []), run]),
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
    // The list and the open payment sit side by side only from 1101 px.
    matchMedia: (query: string) => ({ matches: width <= Number(/max-width:(\d+)px/.exec(query)![1]) }),
    history: { replaceState: () => undefined },
    addEventListener: (type: string, run: Listener) => void (windowOn[type] = [...(windowOn[type] ?? []), run]),
  };
  runInNewContext(readFileSync('public/payments.js', 'utf8'), { document, window, fetch, DOMParser, EventSource, URLSearchParams, FormData: class { *[Symbol.iterator]() {} } });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return {
    opened: () => (JSON.parse(shown) as { open: string | null }).open,
    queue: () => (JSON.parse(shown) as Page).queue,
    /** How far down the open payment has been read. */
    detail,
    /** The decision buttons of the open payment do not answer. */
    held: () => detail.inert && notice !== null,
    update: async () => (notice!.button.click(), settle()),
    change: async () => (sources.at(-1)!.on.change!(), settle()),
    /** A click on a row of the queue, without waiting for its answer. */
    open: (id: string) => {
      const row = { getAttribute: () => id };
      let here = false;
      on.click!({ target: { closest: (selector: string) => (selector === '.req' ? row : null) }, button: 0, preventDefault: () => void (here = true) });
      return here;
    },
    /** Presses a button of a form; false when the browser is told not to send it again. */
    submit: (form: object, submitter: object = {}) => {
      const event = { target: form, submitter, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true) };
      documentOn.submit?.forEach((run) => run(event));
      return !event.defaultPrevented;
    },
    filter: () => filtersOn.input!({ target: { type: 'select-one' } }),
    closeDialog: async () => ((dialog = false), on.close?.(), settle()),
    window: async (type: string, event: object) => (windowOn[type]?.forEach((run) => run(event)), settle()),
    settle,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = { queue: ['1', '2', '3'] };
  asked = [];
  dialog = false;
  deciding = false;
  focused = null;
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

  it('stays where the admin was reading, and another one starts from its top', async () => {
    const page = openInbox('/admin/pagos');
    page.detail.scrollTop = 300;
    server.queue = ['1', '2', '3', '4'];
    await page.change();
    expect([page.opened(), page.detail.scrollTop]).toEqual(['1', 300]);
    page.open('2');
    await page.settle();
    expect([page.opened(), page.detail.scrollTop]).toEqual(['2', 0]);
  });

  it('does not talk about a change that the admin is making', async () => {
    const page = openInbox('/admin/pagos');
    deciding = true;
    server.queue = ['2', '3'];
    await page.change();
    expect([page.opened(), page.held()]).toEqual(['1', false]);
    // Pressed while the news was on its way.
    deciding = false;
    const news = page.change();
    deciding = true;
    await news;
    expect([page.opened(), page.held()]).toEqual(['1', false]);
  });

  it('keeps the keyboard on the row that was opened', async () => {
    const page = openInbox('/admin/pagos');
    focused = '2';
    page.open('2');
    await page.settle();
    expect([page.opened(), focused]).toEqual(['2', '2']);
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
    const page = openInbox('/admin/pagos', 390);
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

describe('opening a payment of the queue', () => {
  it('happens beside the queue only where both fit', () => {
    expect(openInbox('/admin/pagos', 1440).open('2')).toBe(true);
    // Below, it would open under the whole queue: it gets its own page.
    expect(openInbox('/admin/pagos', 1024).open('2')).toBe(false);
    expect(openInbox('/admin/pagos', 390).open('2')).toBe(false);
  });
});

describe('a decision that takes a while to be answered', () => {
  const form = (method = 'post') => ({ method });
  const button = () => ({ classList: { add: vi.fn(), remove: vi.fn() }, setAttribute: vi.fn(), removeAttribute: vi.fn() });

  it('is sent once, however many times it is pressed', async () => {
    const page = openInbox('/admin/pagos');
    const confirm = form();
    const pressed = button();
    expect([page.submit(confirm, pressed), page.submit(confirm, pressed)]).toEqual([true, false]);
    expect(pressed.classList.add).toHaveBeenCalledWith('is-busy');
    expect(page.submit(form(), button())).toBe(true);
    // A request that got lost must not leave the form useless.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(page.submit(confirm, pressed)).toBe(true);
  });

  it('can be sent again when the browser brings the page back as it was left', async () => {
    const page = openInbox('/admin/pagos');
    const [confirm, reject] = [form(), form()];
    const first = button();
    first.classList.remove.mockImplementation(() => void (deciding = false));
    page.submit(confirm, first);
    deciding = true;
    server.queue = ['2', '3'];
    await page.window('pageshow', { persisted: true });
    // And the queue is the one of now.
    expect(page.queue()).toEqual(['2', '3']);
    const pressed = button();
    expect(page.submit(confirm, pressed)).toBe(true);
    // The wait of the first try does not free the second one.
    await vi.advanceTimersByTimeAsync(29_000);
    expect([page.submit(reject, button()), page.submit(confirm, pressed)]).toEqual([true, false]);
  });

  it('asks for what changed meanwhile when the answer never comes', async () => {
    const page = openInbox('/admin/pagos');
    deciding = true;
    server.queue = ['1', '2', '3', '4'];
    await page.change();
    expect(page.queue()).toEqual(['1', '2', '3']);
    deciding = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.queue()).toEqual(['1', '2', '3', '4']);
  });

  it('leaves alone what only asks', () => {
    const page = openInbox('/admin/pagos');
    const filters = form('get');
    expect([page.submit(filters, button()), page.submit(filters, button())]).toEqual([true, true]);
    // «Consultar» asks with a button of a form that decides.
    const corroborate = form();
    const ask = { ...button(), formMethod: 'get' };
    expect([page.submit(corroborate, ask), page.submit(corroborate, ask)]).toEqual([true, true]);
  });
});
