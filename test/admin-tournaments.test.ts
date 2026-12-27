import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FORMAT_INFO, TOURNAMENT_FORMATS } from '../src/domain/formats.js';
import { confirmRegistration } from '../src/services/registrations.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await makeApp();
  cookie = await t.login();
});
afterEach(() => t.db.close());

describe('tournaments screen', () => {
  it('shows an empty state', async () => {
    const html = await (await t.get('/admin/torneos', cookie)).text();
    expect(html).toContain('Todavía no hay torneos');
  });

  it('links to create the first tournament instead of an already-selected selector', async () => {
    const html = await (await t.get('/admin/usuarios', cookie)).text();
    expect(html).not.toContain('data-nav-select');
    expect(html).toContain('href="/admin/torneos"');
    expect(html).toContain('+ Nuevo torneo…');
  });

  it('keeps the tournament selector (with its + Nuevo torneo option) once one exists', async () => {
    t.repo.createTournament({ name: 'Torneo Oct', slug: 'torneo-oct' });
    const html = await (await t.get('/admin/usuarios', cookie)).text();
    expect(html).toContain('data-nav-select');
    expect(html).toContain('<option value="/admin/torneos">+ Nuevo torneo…</option>');
  });

  it('creates a tournament and makes the first one active', async () => {
    const res = await t.post('/admin/torneos', { name: 'Torneo Oct', slug: 'torneo-oct' }, cookie);
    expect(res.status).toBe(303);
    const created = t.repo.getTournamentBySlug('torneo-oct')!;
    expect(res.headers.get('location')).toBe(`/admin/t/${created.id}/config`);
    expect(created.isActive).toBe(true);
    await t.post('/admin/torneos', { name: 'Copa', slug: 'copa' }, cookie);
    expect(t.repo.getTournamentBySlug('copa')!.isActive).toBe(false);
    expect(t.repo.getActiveTournament()!.slug).toBe('torneo-oct');
  });

  it('validates name and slug with Spanish messages', async () => {
    t.repo.createTournament({ name: 'Existing', slug: 'existing' });
    const cases: [Record<string, string>, string][] = [
      [{ name: '', slug: 'ok' }, 'nombre'],
      [{ name: 'X', slug: 'Bad Slug' }, 'URL pública'],
      [{ name: 'X', slug: '-bad-' }, 'URL pública'],
      [{ name: 'X', slug: 'existing' }, 'Ya existe'],
      [{ name: 'X', slug: 'admin' }, 'reservad'],
    ];
    for (const [form, message] of cases) {
      const res = await t.post('/admin/torneos', form, cookie);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/admin/torneos');
      expect(await flashText(t, res, cookie)).toContain(message);
    }
    expect(t.repo.listTournaments()).toHaveLength(1);
  });

  it('marks exactly one tournament active and shows the badge', async () => {
    const a = t.repo.createTournament({ name: 'Alpha Cup', slug: 'alpha' });
    const b = t.repo.createTournament({ name: 'Beta Cup', slug: 'beta' });
    t.repo.setActiveTournament(a.id);
    let html = await (await t.get('/admin/torneos', cookie)).text();
    expect(html).toContain('Activo');
    expect(html.match(/Marcar como activo/g)).toHaveLength(1);
    const res = await t.post(`/admin/t/${b.id}/activar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(t.repo.getActiveTournament()!.id).toBe(b.id);
    html = await (await t.get('/admin/torneos', cookie)).text();
    expect(html.match(/Marcar como activo/g)).toHaveLength(1);
  });

  it('answers 404 for an unknown tournament', async () => {
    expect((await t.post('/admin/t/999/activar', {}, cookie)).status).toBe(404);
  });

  it('emits a change event when the active tournament changes', async () => {
    const a = t.repo.createTournament({ name: 'Alpha Cup', slug: 'alpha' });
    let fired = 0;
    t.events.onTournamentChanged(a.id, () => fired++);
    await t.post(`/admin/t/${a.id}/activar`, {}, cookie);
    expect(fired).toBe(1);
  });

  it('labels the sidebar selector as the current tournament, not the active one', async () => {
    const tournament = t.repo.createTournament({ name: 'Cup', slug: 'cup' });
    const html = await (await t.get(`/admin/t/${tournament.id}/config`, cookie)).text();
    expect(html).toContain('<small>Torneo</small>');
    expect(html).not.toContain('<small>Torneo activo</small>');
  });

  it('names the public-link column for what it is', async () => {
    t.repo.createTournament({ name: 'Cup', slug: 'cup' });
    const html = await (await t.get('/admin/torneos', cookie)).text();
    expect(html).toContain('<th>Página pública</th>');
  });

  it('offers each format as a card with its name and description, Liga + Playoffs by default', async () => {
    const html = await (await t.get('/admin/torneos', cookie)).text();
    for (const info of Object.values(FORMAT_INFO)) {
      expect(html).toContain(info.name);
      expect(html).toContain(info.description);
      expect(html).toMatch(new RegExp(`<input[^>]*type="radio"[^>]*name="format"[^>]*value="${info.key}"`));
    }
    expect(html).toMatch(/<input[^>]*value="league_playoffs"[^>]*checked/);
    expect(html).not.toMatch(/<input[^>]*value="double_elimination"[^>]*checked/);
  });

  it('creates a tournament with each format', async () => {
    for (const format of TOURNAMENT_FORMATS) {
      const slug = `cup-${format.replace('_', '-')}`;
      const res = await t.post('/admin/torneos', { name: `Cup ${format}`, slug, format }, cookie);
      expect(res.status).toBe(303);
      expect(t.repo.getTournamentBySlug(slug)!.format).toBe(format);
    }
    expect(t.repo.getTournamentBySlug('cup-double-elimination')).toMatchObject({ semifinalGames: 1, finalGames: 3 });
  });

  it('creates a Liga + Playoffs tournament when no format is sent', async () => {
    await t.post('/admin/torneos', { name: 'Cup', slug: 'cup' }, cookie);
    expect(t.repo.getTournamentBySlug('cup')).toMatchObject({ format: 'league_playoffs', semifinalGames: 3, finalGames: 5 });
  });

  it('rejects an unknown format with a Spanish message', async () => {
    const res = await t.post('/admin/torneos', { name: 'Cup', slug: 'cup', format: 'swiss' }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/admin/torneos');
    expect(await flashText(t, res, cookie)).toContain('Elige un formato de torneo válido');
    expect(t.repo.listTournaments()).toHaveLength(0);
  });

  it('shows each tournament format name in the list', async () => {
    t.repo.createTournament({ name: 'Liga Cup', slug: 'liga' });
    t.repo.createTournament({ name: 'Flash Cup', slug: 'flash', format: 'double_elimination' });
    const html = await (await t.get('/admin/torneos', cookie)).text();
    const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
    expect(table).toContain('<th>Formato</th>');
    expect(table).toContain('Liga + Playoffs');
    expect(table).toContain('Doble eliminación');
  });

  it('keeps the "+ Nuevo torneo" selector entry pointing at the creation form', async () => {
    const tournament = t.repo.createTournament({ name: 'Cup', slug: 'cup' });
    const html = await (await t.get(`/admin/t/${tournament.id}/config`, cookie)).text();
    expect(html).toContain('<option value="/admin/torneos">+ Nuevo torneo…</option>');
    const page = await (await t.get('/admin/torneos', cookie)).text();
    expect(page).toContain('action="/admin/torneos"');
  });

  it('does not announce a change twice when re-activating the active tournament', async () => {
    const tournament = t.repo.createTournament({ name: 'Cup', slug: 'cup' });
    t.repo.setActiveTournament(tournament.id);
    let changes = 0;
    t.events.onTournamentChanged(tournament.id, () => changes++);
    await t.post(`/admin/t/${tournament.id}/activar`, {}, cookie);
    expect(changes).toBe(1);
    expect(t.repo.getActiveTournament()!.id).toBe(tournament.id);
  });
});

describe('registrations when creating a tournament', () => {
  const signup = { signup: '1', open: 'on', fee: '30.00', fee_eur: '8,50', teams: '6', seats: '30', closes: '2027-01-10T23:59', methods: ['yape', 'bizum'] };

  it('asks for the prices, places, closing date, opening switch and methods', async () => {
    const html = await (await t.get('/admin/torneos', cookie)).text();
    for (const name of ['fee', 'fee_eur', 'teams', 'seats', 'closes', 'open', 'methods']) expect(html).toContain(`name="${name}"`);
    expect(html).toContain('Costo en soles (S/)');
    expect(html).toContain('Costo en euros (€)');
    expect(html).toContain('Hora de Lima.');
    expect(html).toContain('href="#nuevo"');
    expect(html).toContain('href="/admin/medios-de-pago"');
    expect(html).toContain('¿Crear el torneo?');
  });

  it('stores them for every format', async () => {
    setUpMethods(t.repo);
    for (const [i, format] of TOURNAMENT_FORMATS.entries()) {
      const res = await t.post('/admin/torneos', { ...signup, teams: '7', name: `Cup ${i}`, slug: `cup-${i}`, format }, cookie);
      const created = t.repo.getTournamentBySlug(`cup-${i}`)!;
      expect(res.headers.get('location')).toBe(`/admin/t/${created.id}/${format === 'draft_league' ? 'previa' : 'config'}`);
      expect(created).toMatchObject({ registration: 'abierta', feePen: 3000, feeEur: 850, seats: 30, payMethods: ['yape', 'bizum'], registrationClosesAt: '2027-01-11T04:59:00Z' });
      if (format === 'draft_league') expect(t.repo.getDraftSettings(created.id)!.teams).toBe(7);
    }
  });

  it('leaves registrations unopened when the switch is off, and untouched with only the old fields', async () => {
    const { open: _open, ...off } = signup;
    await t.post('/admin/torneos', { ...off, closes: '', name: 'Off', slug: 'off' }, cookie);
    expect(t.repo.getTournamentBySlug('off')).toMatchObject({ registration: 'sin', feePen: 3000, registrationClosesAt: null });
    await t.post('/admin/torneos', { name: 'Old', slug: 'old' }, cookie);
    expect(t.repo.getTournamentBySlug('old')).toMatchObject({ registration: 'sin', feePen: 0, feeEur: 0, seats: 30 });
  });

  it('creates nothing when a registration setting is wrong', async () => {
    setUpMethods(t.repo);
    const cases: [Record<string, string>, string][] = [
      [{ fee: 'gratis' }, 'costo en números'],
      [{ fee_eur: '-1' }, 'costo en números'],
      [{ seats: '0' }, 'cupos'],
      [{ seats: '501' }, 'cupos'],
      [{ closes: '2027-02-30T10:00' }, 'fecha de cierre'],
      [{ closes: '2027-01-10T25:00' }, 'hora de cierre'],
    ];
    for (const [over, message] of cases) {
      const res = await t.post('/admin/torneos', { ...signup, ...over, name: 'Cup', slug: 'cup' }, cookie);
      expect(res.headers.get('location')).toContain('/admin/torneos');
      expect(await flashText(t, res, cookie)).toContain(message);
    }
    expect(t.repo.listTournaments()).toHaveLength(0);
  });

  it('refuses to open a paid tournament with no usable method, with a link to set them up', async () => {
    const res = await t.post('/admin/torneos', { ...signup, name: 'Cup', slug: 'cup' }, cookie);
    expect(res.headers.get('location')).toBe('/admin/torneos?falta=medios#nuevo');
    const html = await flashText(t, res, cookie);
    expect(html).toContain('ningún medio de pago marcado está listo para cobrar');
    expect(html).toContain('<a href="/admin/medios-de-pago">Configurar medios de pago</a>');
    expect(t.repo.listTournaments()).toHaveLength(0);
    // A free one needs no method.
    await t.post('/admin/torneos', { ...signup, fee: '0', fee_eur: '0', name: 'Free', slug: 'free' }, cookie);
    expect(t.repo.getTournamentBySlug('free')).toMatchObject({ registration: 'abierta', feePen: 0, feeEur: 0 });
  });

  it('shows the registrations of each tournament in the list', async () => {
    setUpMethods(t.repo);
    const open = openTournament(t.repo, { seats: 10, registrationClosesAt: '2099-01-11T04:59:00Z' });
    const ana = addToRegistry(t.repo, 'Ana');
    const beto = addToRegistry(t.repo, 'Beto');
    confirmRegistration(t.repo, sendPayment(t.repo, open.id, ana.id).id, 'admin', new Date());
    sendPayment(t.repo, open.id, beto.id);
    t.repo.createTournament({ name: 'Sin', slug: 'sin' });
    const html = await (await t.get('/admin/torneos', cookie)).text();
    expect(html).toContain('Abiertas');
    expect(html).toContain('Hasta el 10 ene, 23:59');
    expect(html).toContain(`href="/admin/t/${open.id}/inscritos" aria-label="Ver inscritos de Relámpago Enero: 1 de 10"`);
    expect(html).toContain(`href="/admin/pagos?estado=revision&amp;torneo=${open.id}">1 por revisar</a>`);
    expect(html).toContain('S/ 30.00 recaudado');
    expect(html).toContain('Sin inscripciones');
  });
});
