import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { TOURNAMENT_FORMATS } from '../src/domain/formats.js';
import { askCorrection, confirmRegistration, registerByHand } from '../src/services/registrations.js';
import { flashText } from './helpers/app.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: PlayerApp;
let cookie: string;
let tournament: Tournament;
let url: string;
beforeEach(async () => {
  t = await makePlayerApp();
  cookie = await t.login();
  setUpMethods(t.repo);
  // 23:59 of Sunday 10 January 2027 in Lima.
  tournament = openTournament(t.repo, { seats: 10, registrationClosesAt: '2027-01-11T04:59:00Z' });
  url = `/admin/t/${tournament.id}/inscritos`;
});
afterEach(() => t.db.close());

const page = async (path = url) => (await t.get(path, cookie)).text();
const now = () => t.clock.now;

/** A confirmed web payment of a new player. */
function inscribed(name: string, over: Parameters<typeof addToRegistry>[2] = {}, payment: Parameters<typeof sendPayment>[3] = {}) {
  const player = addToRegistry(t.repo, name, over);
  const sent = sendPayment(t.repo, tournament.id, player.id, { operation: `${player.id}000`, ...payment });
  confirmRegistration(t.repo, sent.id, 'admin', now());
  return { player, id: sent.id };
}
const waiting = (name: string, payment: Parameters<typeof sendPayment>[3] = {}) => {
  const player = addToRegistry(t.repo, name);
  return { player, id: sendPayment(t.repo, tournament.id, player.id, { operation: `${player.id}000`, ...payment }).id };
};

describe('inscritos screen', () => {
  it('counts one free place in singular', async () => {
    t.repo.updateTournament(tournament.id, { seats: 2 });
    inscribed('Ana');
    expect(await page()).toContain('1 libre<');
    t.repo.updateTournament(tournament.id, { seats: 3 });
    expect(await page()).toContain('2 libres<');
  });

  it('shows the figures, the places meter and the confirmed players with their links', async () => {
    const ana = inscribed('Ana', { mmr: 3000 });
    const beto = inscribed('Beto', { mmr: 5000 }, { method: 'bizum', amount: 800 });
    const free = addToRegistry(t.repo, 'Caro', { mmr: 100 });
    registerByHand(t.repo, tournament.id, free, { method: 'exonerado', amount: 0, paidOn: null, note: null, proof: null }, 'admin', now());
    waiting('Dani');
    const nayra = await t.addPlayer({ email: 'n@correo.example' });
    sendPayment(t.repo, tournament.id, nayra.id, { operation: '999' });
    const html = await page();
    expect(html).toContain('Las inscripciones cierran el domingo 10 de enero, 23:59.');
    expect(html).toContain('<b>3 de 10</b><span>inscritos</span>');
    expect(html).toContain(`<a href="/admin/pagos?estado=revision&amp;torneo=${tournament.id}">por revisar en Pagos</a>`);
    expect(html).toContain('<b>S/ 30.00 + 8.00 €</b><span>recaudado</span>');
    expect(html).toContain('<b>1</b><span>exonerado</span>');
    expect(html).toContain('aria-label="3 inscritos y 7 cupos libres de 10. Hay 2 pagos por revisar, que todavía no ocupan cupo"');
    expect(html).toContain('Inscritos <b>3</b>');
    expect(html).toContain('Pendientes <b>2</b>');
    // Strongest first.
    expect(html.indexOf('>Beto<')).toBeLessThan(html.indexOf('>Ana<'));
    expect(html).toContain(`href="/admin/pagos/${ana.id}"`);
    expect(html).toContain(`href="/admin/pagos/${beto.id}?abrir=anular"`);
    expect(html).toContain(`href="/admin/pagos/manual?torneo=${tournament.id}"`);
    expect(html).not.toContain('>Dani<');
    expect(html).not.toContain('correo.example');
  });

  it('says in Pendientes what is missing in each one', async () => {
    inscribed('Ana', {}, { operation: '555' });
    waiting('Lokito', { operation: '555' });
    waiting('Rexo', { amount: 2000 });
    const nayra = await t.addPlayer({ name: 'Nayra' });
    sendPayment(t.repo, tournament.id, nayra.id, { operation: '777' });
    const shanks = waiting('Shanks');
    askCorrection(t.repo, shanks.id, 'La captura está cortada.', 'admin', now());
    const html = await page(`${url}?ver=pendientes`);
    expect(html).toMatch(/aria-current="page"[^>]*>Pendientes <b>4<\/b>/);
    expect(html).toContain('Falta que revises el pago.');
    expect(html).toContain('La operación 555 ya la usó Ana.');
    expect(html).toContain('Envió S/ 20.00 y el costo es S/ 30.00.');
    expect(html).toContain('ID de Dota y MMR por corroborar. No frena su inscripción.');
    expect(html).toContain('La captura está cortada.');
    expect(html).toContain('Falta que envíe una captura nueva.');
    expect(html).toContain('Revisar pago');
    expect(html).toContain(`href="/admin/pagos/${shanks.id}"`);
    expect(html).not.toContain('>Ana<');
  });

  it('says so when nothing is pending, and when nobody is confirmed yet', async () => {
    waiting('Dani');
    expect(await page()).toContain('Todavía no hay inscritos confirmados');
    t.db.exec('DELETE FROM registration_events; DELETE FROM registration_proofs; DELETE FROM registrations');
    inscribed('Ana');
    expect(await page(`${url}?ver=pendientes`)).toContain('No hay pendientes');
  });

  it('invites to share the link while there is nobody', async () => {
    const html = await page();
    expect(html).toContain('Todavía no hay inscritos');
    expect(html).toContain('Hay 10 cupos.');
    expect(html).toContain('value="http://localhost/t/relampago-enero"');
    expect(html).not.toContain('Descargar lista');
    t.repo.updateTournament(tournament.id, { registration: 'cerrada' });
    const closed = await page();
    expect(closed).toContain('Las inscripciones están cerradas: ábrelas para que los jugadores puedan inscribirse.');
    expect(closed).not.toContain('Comparte el enlace');
  });

  it('notes who is still to corroborate, in the words of each format', async () => {
    for (const format of TOURNAMENT_FORMATS) {
      const other = openTournament(t.repo, { name: format, slug: format.replaceAll('_', '-'), format });
      const player = addToRegistry(t.repo, `P ${format}`, { mmrDeclared: true });
      confirmRegistration(t.repo, sendPayment(t.repo, other.id, player.id).id, 'admin', now());
      const html = await page(`/admin/t/${other.id}/inscritos`);
      const where = format === 'draft_league' ? 'a la previa' : 'a los equipos';
      expect(html).toContain(`Falta corroborar a P ${format}. Entra ${where} con el MMR que indicó al crear su cuenta.`);
      expect(html).toContain(`href="/admin/jugadores/${player.id}"`);
      expect(html).toContain('Indicado al crear la cuenta');
    }
    inscribed('Uno', { mmrDeclared: true });
    inscribed('Dos', { mmrDeclared: true });
    const html = await page();
    expect(html).toMatch(/Falta corroborar a (Uno y Dos|Dos y Uno)\. Entran a los equipos con el MMR que indicaron al crear su cuenta\./);
    expect(html).toContain('href="/admin/jugadores?ver=porcorroborar"');
  });

  it('closes and reopens the registrations, announcing each change', async () => {
    let fired = 0;
    t.events.onTournamentChanged(tournament.id, () => fired++);
    waiting('Dani');
    expect(await page()).toContain('aunque quedan 10 cupos libres. El pago ya enviado se puede seguir revisando.');
    await t.post(`${url}/cerrar`, {}, cookie);
    expect(t.repo.getTournamentById(tournament.id)!.registration).toBe('cerrada');
    const html = await page();
    expect(html).toContain('Las inscripciones están cerradas.');
    expect(html).toContain('Abrir inscripciones');
    await t.post(`${url}/abrir`, {}, cookie);
    expect(t.repo.getTournamentById(tournament.id)!.registration).toBe('abierta');
    expect(fired).toBe(2);
  });

  it('does not reopen what could not work, nor open what was never set up', async () => {
    t.repo.updateTournament(tournament.id, { registration: 'cerrada', registrationClosesAt: '2026-01-01T00:00:00Z' });
    let res = await t.post(`${url}/abrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('La fecha de cierre ya pasó');
    t.repo.updateTournament(tournament.id, { registrationClosesAt: null, payMethods: [] });
    res = await t.post(`${url}/abrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('<a href="/admin/medios-de-pago">Configurar medios de pago</a>');
    expect(t.repo.getTournamentById(tournament.id)!.registration).toBe('cerrada');
    t.repo.updateTournament(tournament.id, { registration: 'sin', payMethods: ['yape'] });
    await t.post(`${url}/abrir`, {}, cookie);
    await t.post(`${url}/cerrar`, {}, cookie);
    expect(t.repo.getTournamentById(tournament.id)!.registration).toBe('sin');
    expect(await page()).toContain(`href="/admin/t/${tournament.id}/config"`);
  });

  it('downloads the confirmed players as a CSV Excel opens in Spanish, without emails and with formulas neutralised', async () => {
    inscribed('=HYPERLINK("x")', { mmr: 3000 });
    inscribed('Ana; "la" capa', { mmr: 4000, mmrDeclared: true });
    const nayra = await t.addPlayer({ name: '@nayra', email: 'n@correo.example' });
    confirmRegistration(t.repo, sendPayment(t.repo, tournament.id, nayra.id).id, 'admin', now());
    waiting('Dani');
    const res = await t.get(`${url}/lista.csv`, cookie);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="inscritos-relampago-enero.csv"');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes).trimEnd().split('\r\n');
    expect(lines[0]).toBe('Jugador;Región;MMR;Nota del MMR;Medalla;Roles;Medio;Monto;Confirmado');
    expect(lines).toHaveLength(4);
    const text = lines.join('\n');
    expect(text).toContain(`"'=HYPERLINK(""x"")";PE;3000;`);
    expect(text).toContain('"Ana; ""la"" capa";PE;4000;Indicado al crear la cuenta;');
    expect(text).toContain("'@nayra;");
    expect(text).toContain(';Yape;S/ 30.00;');
    expect(text).not.toContain('correo.example');
    expect(text).not.toContain('Dani');
  });

  it('needs a tournament that exists and an admin', async () => {
    expect((await t.get('/admin/t/999/inscritos', cookie)).status).toBe(404);
    expect((await t.get(`${url}/lista.csv`)).status).not.toBe(200);
    expect((await t.post(`${url}/cerrar`)).status).not.toBe(200);
    expect(t.repo.getTournamentById(tournament.id)!.registration).toBe('abierta');
  });
});
