import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RegistrationRow } from '../src/db/registrations.js';
import { notify, type Notice } from '../src/services/notices.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';

const URL = 'https://torneo.example/cuenta/inscripciones/7';
let t: PlayerApp;
let row: RegistrationRow;

beforeEach(async () => {
  t = await makePlayerApp();
  const { id, email } = await t.addPlayer({ name: 'Nayra' });
  row = {
    playerId: id, playerName: 'Nayra', email, tournamentName: 'Copa Aurora', method: 'yape', currency: 'PEN', amount: 3000, operation: '01234567', message: null, refund: 'no',
  } as RegistrationRow;
});
afterEach(() => t.db.close());

/** The three tones of the panel: green when it went well, gold while waiting, red when the player has to act or it ended. */
const COLOURS: Record<string, string> = { '#8fd86f': 'green', '#f0dcaa': 'gold', '#ff8f7c': 'red' };

/** What a notice says of a registration: subject, stamp, and the plain text without its greeting, button and signature. */
async function told(notice: Notice, over: Partial<RegistrationRow> = {}) {
  expect(await notify({ repo: t.repo, mailer: t.mail }, { ...row, ...over }, notice, URL)).toBe('sent');
  const { subject, text, html } = t.mail.sent.at(-1)!;
  const parts = text.split('\n\n');
  expect(parts[0]).toBe('Hola, Nayra.');
  expect(parts.at(-1)).toBe('Torneos Dota');
  expect(parts.at(-2)).toBe(`Ver mi inscripción: ${URL}`);
  expect(/<h1[^>]*>([^<]*)</.exec(html)![1]).toBe('Copa Aurora');
  const [, colour, label] = /data-stamp[^>]*;color:(#\w+)">([^<]*)</.exec(html)!;
  return { subject, stamp: `${label} ${COLOURS[colour!]}`, says: parts.slice(1, -2) };
}

const PAID = 'Pago: S/ 30.00 con Yape';
const OPERATION = 'Operación: 01234567';
const AGAIN = 'Puedes inscribirte otra vez mientras queden cupos y las inscripciones sigan abiertas.';

describe('notices of a registration', () => {
  it('stamps each one with the state the player reads in their panel', async () => {
    expect(await told('confirmado')).toEqual({ subject: 'Estás inscrito en Copa Aurora', stamp: 'Inscrito green', says: ['Confirmamos tu inscripción: ya estás inscrito en Copa Aurora.', PAID, OPERATION] });
    expect(await told('observado', { message: 'La captura está cortada.' })).toEqual({
      subject: 'Corrige tu pago de Copa Aurora', stamp: 'Necesita corrección red', says: ['El organizador revisó tu pago y pide una corrección.', 'Qué corregir: La captura está cortada.', PAID, OPERATION],
    });
    expect(await told('recordatorio', { message: 'La captura está cortada.' })).toEqual({
      subject: 'Recordatorio: falta corregir tu pago de Copa Aurora', stamp: 'Necesita corrección red', says: ['Todavía esperamos tu captura nueva.', 'Qué corregir: La captura está cortada.', PAID, OPERATION],
    });
    expect(await told('rechazado', { message: 'No llegó.', refund: 'hecha' })).toEqual({
      subject: 'No aceptamos tu pago de Copa Aurora', stamp: 'Rechazado red', says: ['No aceptamos tu pago.', 'Motivo: No llegó.', 'Ya te devolvimos S/ 30.00.', AGAIN, PAID, OPERATION],
    });
    expect(await told('anulado', { message: 'Se cancela.', refund: 'pendiente' })).toEqual({
      subject: 'Anulamos tu inscripción en Copa Aurora', stamp: 'Anulada red', says: ['Anulamos tu inscripción.', 'Motivo: Se cancela.', 'Te devolveremos S/ 30.00.', AGAIN, PAID, OPERATION],
    });
    expect(await told('reabierto')).toEqual({
      subject: 'Tu pago de Copa Aurora volvió a revisión', stamp: 'En revisión gold', says: ['Todavía no está confirmada tu inscripción. Te avisaremos cuando la revisemos.', PAID, OPERATION],
    });
  });

  it('tells the payment as it was: by hand, in euros, without cost or exempt', async () => {
    const facts = async (over: Partial<RegistrationRow>) => (await told('confirmado', { operation: null, ...over })).says.slice(1);
    expect(await facts({ method: 'bizum', currency: 'EUR', amount: 800 })).toEqual(['Pago: 8.00 € con Bizum']);
    expect(await facts({ method: 'efectivo' })).toEqual(['Pago: S/ 30.00 en efectivo']);
    expect(await facts({ method: 'gratis', amount: 0 })).toEqual(['Inscripción: Sin costo']);
    // By hand in a tournament without cost.
    expect(await facts({ method: 'efectivo', amount: 0 })).toEqual(['Inscripción: Sin costo']);
    expect(await facts({ method: 'exonerado', amount: 0 })).toEqual(['Inscripción: Exonerado del pago']);
  });
});
