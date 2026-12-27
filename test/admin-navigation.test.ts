import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confirmRegistration } from '../src/services/registrations.js';
import { makeApp, type TestApp } from './helpers/app.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await makeApp();
  cookie = await t.login();
});
afterEach(() => t.db.close());

/** The menu as text, one entry per link: `Pagos 1`. */
async function menu(path: string): Promise<string[]> {
  const html = await (await t.get(path, cookie)).text();
  const aside = html.slice(html.indexOf('<aside>'), html.indexOf('</aside>'));
  return [...aside.matchAll(/<nav class="side.*?<\/nav>/gs)].flatMap(([nav]) => [...nav.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map((link) => link[1]!.replace(/<[^>]+>/g, ' ').trim().replace(/\s+/g, ' ')));
}

describe('the menu of the panel', () => {
  it('puts what waits for the admin first, then the tournament, then the rest', async () => {
    const { id } = openTournament(t.repo);
    expect(await menu(`/admin/t/${id}/config`)).toEqual([
      'Pagos',
      ...['Configuración', 'Inscritos 0/30', 'Reglas', 'Banners', 'Equipos 0', 'Fixture', 'Resultados 0/0', 'Playoffs'],
      ...['Jugadores', 'Torneos', 'Medios de pago', 'Observadores', 'Capturas GSI', 'Administradores'],
    ]);
  });

  it('counts the payments to review and the places taken', async () => {
    setUpMethods(t.repo);
    const tournament = openTournament(t.repo, { format: 'draft_league' });
    const [nayra, rexo] = ['Nayra', 'Rexo'].map((name) => addToRegistry(t.repo, name));
    const first = sendPayment(t.repo, tournament.id, nayra!.id);
    sendPayment(t.repo, tournament.id, rexo!.id, { operation: '01289045' });
    confirmRegistration(t.repo, first.id, 'admin', new Date());
    const entries = await menu(`/admin/t/${tournament.id}/inscritos`);
    expect(entries).toEqual(expect.arrayContaining(['Pagos 1', 'Inscritos 1/30', 'Jugadores 2', 'Previa']));
  });

  it('keeps the old address of the registry working', async () => {
    const res = await t.get('/admin/bolsa/medallas', cookie);
    expect([res.status, res.headers.get('location')]).toEqual([301, '/admin/jugadores/medallas']);
    expect((await t.get('/admin/bolsa', cookie)).headers.get('location')).toBe('/admin/jugadores');
    expect((await t.get('/admin/bolsa?q=nay%20ra&region=PE', cookie)).headers.get('location')).toBe('/admin/jugadores?q=nay%20ra&region=PE');
  });
});
