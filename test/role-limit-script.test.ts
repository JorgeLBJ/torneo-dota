import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Handler = (event: Record<string, unknown>) => void;

/** Runs the real script over five boxes. `drawn`: the ones the server marked; `restored`: the ones the browser gives back on Back. */
function openForm({ drawn, restored, refused }: { drawn: number[]; restored?: number[]; refused?: boolean }) {
  const on: Record<string, Handler> = {};
  const attributes: Record<string, string> = {};
  let focused = 0;
  let said = '';
  let shown = false;
  const message = { scrollIntoView: () => void (shown = true) };
  const group = {
    dataset: { maxChecked: '3', none: 'Marca al menos un rol.', tooMany: 'Marca 3 roles como máximo.' },
    classList: { add: () => undefined },
    setAttribute: (name: string, value: string) => void (attributes[name] = value),
    scrollIntoView: () => undefined,
    closest: () => ({ querySelector: (selector: string) => (refused && selector === '.err-text[role="alert"]' ? message : null) }),
    querySelectorAll: () => boxes,
    querySelector: (selector: string) => (selector === 'div' ? { after: (message: { textContent: string }) => void (said = message.textContent) } : null),
  };
  const boxes = [1, 2, 3, 4, 5].map((role) => {
    const own: Record<string, string> = {};
    return {
      role, own, disabled: false, checked: drawn.includes(role), defaultChecked: drawn.includes(role),
      setAttribute: (name: string, value: string) => void (own[name] = value),
      closest: () => group,
      focus: () => void (focused = role),
    };
  });
  const form = { querySelector: () => group, addEventListener: (type: string, run: Handler) => void (on[type] = run) };
  const listen = (type: string, run: Handler) => void (on[type] = run);
  runInNewContext(readFileSync('public/role-limit.js', 'utf8'), {
    document: {
      querySelectorAll: (selector: string) => (selector.startsWith('form') ? [form] : [group]),
      createElement: () => ({ setAttribute: () => undefined }),
      addEventListener: listen,
    },
    addEventListener: listen,
  });
  // The browser gives the marks back after the scripts ran, and never to a disabled box.
  if (restored) boxes.filter((box) => !box.disabled).forEach((box) => { box.checked = restored.includes(box.role); });
  on.pageshow!({});
  return {
    messageShown: () => shown,
    marked: () => boxes.filter((box) => box.checked).map((box) => box.role),
    unavailable: () => boxes.filter((box) => box.own['aria-disabled'] === 'true').map((box) => box.role),
    click: (role: number) => {
      const box = boxes[role - 1]!;
      box.checked = !box.checked;
      let prevented = false;
      on.click!({ target: box, preventDefault: () => (prevented = true) });
      if (prevented) box.checked = !box.checked;
      else on.change!({ target: box });
    },
    send: () => {
      let prevented = false;
      on.submit!({ preventDefault: () => (prevented = true) });
      return prevented ? { said, focused } : 'sent';
    },
  };
}

describe('the roles in the browser', () => {
  it('takes no more than three', () => {
    const form = openForm({ drawn: [2] });
    expect(form.unavailable()).toEqual([]);
    form.click(1);
    form.click(5);
    expect([form.marked(), form.unavailable()]).toEqual([[1, 2, 5], [3, 4]]);
    form.click(4);
    expect(form.marked()).toEqual([1, 2, 5]);
    form.click(1);
    form.click(4);
    expect([form.marked(), form.unavailable()]).toEqual([[2, 4, 5], [1, 3]]);
  });

  it('keeps what was marked for whoever comes back with the button of the browser', () => {
    const form = openForm({ drawn: [1, 2, 3], restored: [1, 2, 5] });
    expect([form.marked(), form.unavailable()]).toEqual([[1, 2, 5], [3, 4]]);
  });

  it('gives back a role unmarked by mistake among more than three from before the limit', () => {
    const form = openForm({ drawn: [1, 2, 3, 4, 5] });
    form.click(2);
    expect(form.unavailable()).toEqual([]);
    form.click(2);
    expect(form.marked()).toEqual([1, 2, 3, 4, 5]);
    // Not so once another one was marked: that is a new choice.
    const other = openForm({ drawn: [1, 2, 3] });
    other.click(3);
    other.click(5);
    other.click(3);
    expect(other.marked()).toEqual([1, 2, 5]);
  });

  it('brings to sight what the server answered to an organizer', () => {
    expect(openForm({ drawn: [], refused: true }).messageShown()).toBe(true);
    expect(openForm({ drawn: [] }).messageShown()).toBe(false);
  });

  it('tells it before sending, at the roles', () => {
    expect(openForm({ drawn: [] }).send()).toEqual({ said: 'Marca al menos un rol.', focused: 1 });
    expect(openForm({ drawn: [2, 3, 4, 5] }).send()).toEqual({ said: 'Marca 3 roles como máximo.', focused: 2 });
    for (const drawn of [[4], [1, 2, 3]]) expect(openForm({ drawn }).send()).toBe('sent');
  });
});
