import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Listener = (event: object) => void;
type Picture = { name: string; type: string; size: number };

/** Runs the real script of the payment form over the few elements it touches. */
function openForm() {
  const element = (parts: Record<string, unknown> = {}) => {
    const on: Record<string, Listener> = {};
    return {
      hidden: false, disabled: false, textContent: '', src: '',
      classList: { add: () => undefined, toggle: () => undefined },
      addEventListener: (type: string, run: Listener) => void (on[type] = run),
      removeAttribute: () => undefined,
      querySelector: (selector: string) => parts[selector] ?? null,
      on,
    };
  };
  const input = Object.assign(element(), { files: [] as Picture[], dispatchEvent: () => input.on.change!({}) });
  // Emptying the field drops its file, as in a browser.
  Object.defineProperty(input, 'value', { set: () => void (input.files = []) });
  const said = { b: element(), span: element() };
  const wrong = element(said);
  const name = element();
  const preview = element({ img: element(), b: name, small: element(), '[data-change]': element(), '[data-remove]': element() });
  const drop = element({ b: element() });
  const send = element();
  const form = element({ 'button[type="submit"]': send, '#why': element() });
  const box = Object.assign(element({ 'input[type="file"]': input, '.pt-drop': drop, '.pay-file': preview, '[data-proof-wrong]': wrong }), { closest: () => form });
  class DataTransfer {
    files: Picture[] = [];
    items = { add: (file: Picture) => void this.files.push(file) };
  }
  runInNewContext(readFileSync('public/portal-pay.js', 'utf8'), {
    document: { querySelectorAll: () => [], querySelector: () => box },
    URL: { revokeObjectURL: () => undefined, createObjectURL: () => 'blob:' },
    Event: class {},
    DataTransfer,
  });
  return {
    choose: (file: Picture) => {
      input.files = [file];
      input.on.change!({});
    },
    drop: (...files: Picture[]) => drop.on.drop!({ preventDefault: () => undefined, dataTransfer: { files } }),
    attached: () => (preview.hidden ? null : name.textContent),
    /** What the form would send. */
    sends: () => input.files.map((file) => file.name),
    ready: () => !send.disabled,
    says: () => (wrong.hidden ? '' : `${said.b.textContent}: ${said.span.textContent}`),
  };
}

const picture = (over: Partial<Picture> = {}): Picture => ({ name: 'uno.png', type: 'image/png', size: 5000, ...over });

describe('the screenshot of a payment', () => {
  it('refuses an empty file at once', () => {
    const form = openForm();
    form.choose(picture({ name: 'vacia.png', size: 0 }));
    expect(form.says()).toBe('vacia.png no se puede adjuntar: El archivo está vacío. Elige otra captura.');
    expect([form.attached(), form.sends(), form.ready()]).toEqual([null, [], false]);
  });

  it('sends the picture it shows when several are dropped', () => {
    const form = openForm();
    form.drop(picture(), picture({ name: 'dos.png' }));
    expect([form.attached(), form.sends(), form.ready()]).toEqual(['uno.png', ['uno.png'], true]);
  });
});
