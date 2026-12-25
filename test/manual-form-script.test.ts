import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Radio = { value: string; checked: boolean };
type Row = Radio & { arrived: 'si' | 'no' | null };

/** Runs the real script over the few elements of «Inscribir a mano» it touches. */
function openForm(players: Row[], answer: 'si' | 'no') {
  const listeners: Record<string, () => void> = {};
  const radios: Radio[] = ['no', 'si'].map((value) => ({ value, checked: value === answer }));
  const answered = () => radios.find((radio) => radio.checked)!;
  const part = () => ({ textContent: '', innerHTML: '', hidden: false, addEventListener: () => undefined });
  const inputs = players.map((player) => ({
    ...player,
    getAttribute: (name: string) => (name === 'data-arrived' ? player.arrived : ''),
    closest: () => ({ querySelector: part }),
  }));
  const question = { hidden: false, querySelectorAll: () => radios, querySelector: answered };
  const form = {
    elements: { name: { value: '' }, mmr: { value: '' }, amount: { value: '' } },
    querySelectorAll: () => [],
    querySelector: (selector: string) =>
      selector === '.results input:checked' ? (inputs.find((input) => input.checked) ?? null) : selector === '[data-sum="arrived"]' ? question : part(),
    addEventListener: (type: string, run: () => void) => void (listeners[type] = run),
  };
  const document = {
    documentElement: { classList: { add: () => undefined } },
    addEventListener: () => undefined,
    querySelectorAll: () => [],
    querySelector: (selector: string) => (selector === 'form.manual' ? form : null),
    getElementById: (id: string) => (id === 'search' || id === 'p-new' ? { ...part(), checked: false, value: '' } : null),
  };
  runInNewContext(readFileSync('public/payments.js', 'utf8'), { document, window: { addEventListener: () => undefined } });
  return {
    answer: () => answered().value,
    say: (value: string) => radios.forEach((radio) => (radio.checked = radio.value === value)),
    choose: (value: string | null) => {
      inputs.forEach((input) => (input.checked = input.value === value));
      listeners.input!();
    },
    /** Any other field of the form. */
    type: () => listeners.input!(),
  };
}

describe('«¿Llegó ese dinero?» while registering by hand', () => {
  const ana: Row = { value: '1', checked: false, arrived: 'si' };
  const beto: Row = { value: '2', checked: false, arrived: 'si' };
  const caro: Row = { value: '3', checked: false, arrived: 'no' };

  it('keeps the answer that came back with an error in another field', () => {
    const form = openForm([{ ...ana, checked: true }, beto], 'no');
    form.type();
    expect(form.answer()).toBe('no');
  });

  it('starts over with every other player, and only then', () => {
    const form = openForm([ana, beto, caro], 'si');
    form.choose('1');
    form.say('no');
    form.type();
    expect(form.answer()).toBe('no');
    form.choose('2');
    expect(form.answer()).toBe('si');
    form.choose('3');
    expect(form.answer()).toBe('no');
    form.say('si');
    // The search box hides the player for a moment.
    form.choose(null);
    form.choose('3');
    expect(form.answer()).toBe('si');
  });
});
