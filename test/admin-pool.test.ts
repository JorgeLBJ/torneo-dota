import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolPlayer } from '../src/db/repository.js';
import { DEFAULT_MEDAL_CUTS } from '../src/domain/pool.js';
import { flashText } from './helpers/app.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: PlayerApp;
let cookie: string;

beforeEach(async () => {
  t = await makePlayerApp();
  cookie = await t.login();
});
afterEach(() => t.db.close());

const add = (name: string, over: Partial<PoolPlayer> = {}): PoolPlayer => addToRegistry(t.repo, name, over);
/** Somebody who has just signed up: with the MMR they gave, still to corroborate. */
const signUp = async (name: string, over: Parameters<PlayerApp['addPlayer']>[0] = {}): Promise<PoolPlayer> => {
  const { id } = await t.addPlayer({ name, ...over });
  return t.repo.getPoolPlayer(id)!;
};
/** Dota answers for the ID and the panel stores what it said. */
const sync = (player: PoolPlayer, rankTier: number, at = t.clock.now.toISOString()) =>
  t.repo.syncPoolPlayer(player.id, { dotaNick: 'VaNN', apiRankTier: rankTier, apiLeaderboardRank: null, apiSyncedAt: at });

const poolUrl = '/admin/jugadores';
const page = async (path = poolUrl) => (await t.get(path, cookie)).text();
/** The rows of the list, without the chrome around them. */
const rows = (html: string) => /<tbody>([\s\S]*?)<\/tbody>/.exec(html)![1]!;
const tab = (html: string, label: string) => new RegExp(`${label} <b>(\\d+)</b>`).exec(html)?.[1];

describe('jugadores: the list (S2)', () => {
  it('is a global section called Jugadores, of people who created their account, with no trace of the old name', async () => {
    add('Vonn');
    const html = await page();
    expect(html).toContain('<h1>Jugadores</h1>');
    expect(html).toContain('Todas las personas que crearon su cuenta. Cada una indica su MMR al registrarse; después solo lo cambias tú.');
    expect(html).not.toMatch(/bolsa|Por contactar|name="status"/i);
    expect(html).toContain('href="/admin/jugadores/medallas"');
  });

  it('offers no way to add, invite or join a player (S11)', async () => {
    const vonn = add('Vonn');
    await signUp('Vonn S', { accountId: 1 });
    for (const path of [poolUrl, `${poolUrl}?ver=bloqueados`, `${poolUrl}/${vonn.id}`]) {
      expect(await page(path), path).not.toMatch(/Nuevo jugador|Añadir jugador|Invitar|invitación|Sin cuenta|Con cuenta|podría ser|name="account"/);
    }
    for (const path of ['/nuevo', '/unir', `/unir?cuenta=${vonn.id}&con=1`, `/${vonn.id}/invitar`]) {
      const res = await t.get(poolUrl + path, cookie);
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).toBe(await page('/admin/no-existe'));
    }
    const typed = { name: 'Nuevo', accountId: '5', mmr: '100', region: 'PE', email: 'x@correo.example', cuenta: String(vonn.id), con: '1' };
    for (const path of ['', '/unir', `/${vonn.id}/invitar`, `/${vonn.id}/invitar/correo`, `/${vonn.id}/invitar/anular`]) {
      expect((await t.post(poolUrl + path, typed, cookie)).status, `POST ${path}`).toBe(404);
    }
    expect(t.repo.listPoolPlayers().map((player) => player.name)).toEqual(['Vonn', 'Vonn S']);
    expect(t.mail.sent).toHaveLength(0);
  });

  it('says how players get there while there is nobody', async () => {
    const html = await page();
    expect(rows(html)).toContain('Todavía no hay jugadores. Cada persona aparece aquí cuando crea su cuenta.');
    expect(html).not.toContain('Actualizar desde Dota');
  });

  it('shows the Dota ID with its check mark, MMR with its own-declared mark, medal and the registration', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const nayra = await signUp('Nayra', { mmr: 4310, accountId: 86745912 });
    sendPayment(t.repo, tournament.id, nayra.id);
    t.repo.setPlayerChecked(add('Sumico', { mmr: 5260, accountId: 111222 }).id, 'admin');
    const html = await page();
    const [first, second] = rows(html).split('</tr>');
    expect(html).toContain('<th scope="col">ID de Dota</th>');
    expect(html).not.toContain('Cuenta e ID');
    for (const text of ['nayra@correo.example', '86745912', 'Por corroborar', 'Indicado al crear la cuenta', 'Por revisar', `href="/admin/jugadores/${nayra.id}"`]) expect(first).toContain(text);
    for (const text of ['111222', '>Corroborado<', 'Divino IV', 'No inscrito']) expect(second).toContain(text);
    expect(second).not.toMatch(/Por corroborar|Indicado al crear/);
    expect(html).toContain('Relámpago Enero</th>');
    expect(html).toContain('Mostrando <b>2</b> de <b>2</b> jugadores: <b>0</b> Inmortal, <b>1</b> por corroborar.');
  });

  it('searches by name, Dota nickname, email and ID, ignoring case and accents', async () => {
    const nayra = await signUp('Nayra', { accountId: 86745912, email: 'luna@correo.example' });
    sync(nayra, 43);
    add('Watsubro');
    for (const q of ['NÁYRA', 'vann', 'luna@correo', '8674591']) {
      const html = await page(`${poolUrl}?q=${encodeURIComponent(q)}`);
      expect(rows(html), q).toContain('Nayra');
      expect(rows(html), q).not.toContain('Watsubro');
      expect(html).toContain('Mostrando <b>1</b> de <b>2</b>');
    }
    expect(await page(`${poolUrl}?q=zzz`)).toContain('Ningún jugador coincide con esos filtros. Cambia la búsqueda o elige «Todas».');
  });

  it('filters by region and role', async () => {
    add('Vonn', { region: 'EU', roles: [2] });
    add('Elfo', { region: 'PE', roles: [4] });
    const eu = rows(await page(`${poolUrl}?region=EU`));
    expect(eu).toContain('Vonn');
    expect(eu).not.toContain('Elfo');
    const support = rows(await page(`${poolUrl}?role=4`));
    expect(support).toContain('Elfo');
    expect(support).not.toContain('Vonn');
  });

  it('has the four views as tabs with their counts, and marks the current one', async () => {
    await signUp('Nayra');
    t.repo.setPlayerChecked(add('Sumico').id, 'admin');
    t.repo.setPlayerBlocked(add('Vonn').id, true);
    const html = await page(`${poolUrl}?ver=bloqueados`);
    const tabs = /<nav class="qtabs"[\s\S]*?<\/nav>/.exec(html)![0].replace(/<[^>]+>/g, ' ').trim().split(/\s{2,}/);
    expect(tabs).toEqual(['Todos', '3', 'Por corroborar', '2', 'MMR por revisar', '0', 'Bloqueados', '1']);
    expect(html).toMatch(/aria-current="page"[^>]*>\s*Bloqueados/);
  });

  it('falls back to «Todos» from the old address of the players without account', async () => {
    add('Sumico');
    const html = await page(`${poolUrl}?ver=sincuenta`);
    expect(html).toMatch(/aria-current="page"[^>]*>\s*Todos/);
    expect(rows(html)).toContain('Sumico');
  });
});

describe('jugadores: who is blocked (S11)', () => {
  /** What stands right after a name: its address and the mark. */
  const marked = (html: string, name: string) => new RegExp(`<b>${name}</b><small>[^<]*</small></span>\\s*<span class="pill off">Bloqueado</span>`).test(html);

  it('lists them in their own view, and unblocking takes them off', async () => {
    const vonn = add('Vonn');
    add('Elfo');
    const url = `${poolUrl}?ver=bloqueados`;
    const none = await page(url);
    expect(rows(none)).toContain('Nadie está bloqueado.');
    expect(tab(none, 'Bloqueados')).toBe('0');
    expect(none).not.toContain('No pueden entrar');
    await t.post(`${poolUrl}/${vonn.id}/bloquear`, {}, cookie);
    const html = await page(url);
    expect(rows(html)).toContain('<b>Vonn</b>');
    expect(rows(html)).not.toContain('<b>Elfo</b>');
    expect(tab(html, 'Bloqueados')).toBe('1');
    expect(html).toContain('No pueden entrar hasta que los desbloquees en su ficha. Sus inscripciones no cambian.');
    await t.post(`${poolUrl}/${vonn.id}/desbloquear`, {}, cookie);
    expect(rows(await page(url))).toContain('Nadie está bloqueado.');
  });

  it('marks them beside their name in every view and in their record, and nobody else', async () => {
    const [vonn, elfo] = [add('Vonn', { mmr: 4310, accountId: 1 }), add('Elfo', { mmr: 4310, accountId: 2 })];
    t.repo.setPlayerBlocked(vonn.id, true);
    for (const view of ['todos', 'porcorroborar', 'bloqueados']) expect(marked(await page(`${poolUrl}?ver=${view}`), 'Vonn'), view).toBe(true);
    for (const player of [vonn, elfo]) t.repo.setPlayerChecked(player.id, 'admin');
    t.wait(1000);
    for (const player of [vonn, elfo]) sync(player, 71);
    expect(marked(await page(`${poolUrl}?ver=revisar`), 'Vonn')).toBe(true);
    for (const view of ['todos', 'revisar']) expect(marked(await page(`${poolUrl}?ver=${view}`), 'Elfo'), view).toBe(false);
    const heading = async (player: PoolPlayer) => /<div class="head">[\s\S]*?<div class="actions">/.exec(await page(`${poolUrl}/${player.id}`))![0];
    expect(await heading(vonn)).toContain('<span class="pill off">Bloqueado</span>');
    expect(await heading(elfo)).not.toContain('Bloqueado');
  });
});

describe('jugadores: por corroborar (S3, S5)', () => {
  const url = `${poolUrl}?ver=porcorroborar`;
  const form = (over: Record<string, string | string[]> = {}) => ({ accountId: '86745912', mmr: '4500', region: 'PE', roles: ['1', '2'], ...over });

  it('lists the accounts still to check, those with a payment to review first', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    await signUp('Abel', { accountId: 1 });
    const zed = await signUp('Zed', { accountId: 2 });
    sendPayment(t.repo, tournament.id, zed.id);
    t.repo.setPlayerChecked(add('Sinelli').id, 'admin');
    const html = await page(url);
    expect(html.indexOf('<b>Zed</b>')).toBeLessThan(html.indexOf('<b>Abel</b>'));
    expect(html).not.toContain('<b>Sinelli</b>');
    expect(html).toContain('Indicado al crear la cuenta: 4,310');
    expect(html).toContain('Cada jugador se corrobora por separado.');
  });

  it('consults Dota without saving anything, keeping what was typed', async () => {
    const nayra = await signUp('Nayra');
    t.dota.answers.set(86745912, { nick: 'VaNN', rankTier: 43 });
    const html = await page(`${url}&consultar=${nayra.id}&accountId=86745912&mmr=4310&region=EU&roles=3`);
    expect(html).toContain('Dota dice: <b>VaNN</b>');
    expect(html).toContain('No coincide: con 4,310 MMR sería Ancestral IV.');
    expect(html).toContain('value="86745912"');
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ accountId: null, dotaNick: null, region: 'PE', roles: [], checkedAt: null });
  });

  it('keeps the roles and region the player chose while the admin had the list open', async () => {
    const [nayra, omi] = [await signUp('Nayra', { accountId: 1 }), await signUp('Omi', { accountId: 2 })];
    const html = await page(url);
    const was = (id: number) => new RegExp(`action="/admin/jugadores/${id}/corroborar"[\\s\\S]*?name="was" value="([^"]*)"`).exec(html)![1]!;
    for (const { id } of [nayra, omi]) t.repo.updatePoolPlayer(id, { ...t.repo.getPoolPlayer(id)!, region: 'EU', roles: [4] });
    // Untouched in the form, as it was drawn: the player's choice stays.
    await t.post(`${poolUrl}/${nayra.id}/corroborar`, form({ accountId: '1', region: 'PE', roles: [], was: was(nayra.id) }), cookie);
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ region: 'EU', roles: [4], mmr: 4500, checkedBy: 'admin' });
    // Changed by the admin: that is what counts, field by field.
    await t.post(`${poolUrl}/${omi.id}/corroborar`, form({ accountId: '2', region: 'PE', roles: ['1'], was: was(omi.id) }), cookie);
    expect(t.repo.getPoolPlayer(omi.id)).toMatchObject({ region: 'EU', roles: [1] });
  });

  it('keeps what the player chooses while Dota is being asked', async () => {
    const nayra = await signUp('Nayra', { accountId: 1, region: 'PE' });
    vi.spyOn(t.dota, 'fetch').mockImplementation(async (accountId) => {
      t.repo.updatePoolPlayer(nayra.id, { ...t.repo.getPoolPlayer(nayra.id)!, region: 'EU', roles: [4] });
      return { accountId, nick: 'VaNN', rankTier: 43, leaderboardRank: null };
    });
    const html = await page(`${url}&consultar=${nayra.id}&accountId=1&mmr=4310&region=PE&was=${encodeURIComponent('PE|')}`);
    const row = html.slice(html.indexOf(`id="jugador-${nayra.id}"`));
    expect(row).toContain('Dota dice: <b>VaNN</b>');
    expect(row).toContain('name="was" value="EU|4"');
    expect(row).toMatch(/<option value="EU" selected/);
    expect(row).toMatch(/name="roles" value="4" checked/);
  });

  it('corroborates with ID and MMR, keeping the history with the admin name', async () => {
    const nayra = await signUp('Nayra');
    t.wait(1000);
    const res = await t.post(`${poolUrl}/${nayra.id}/corroborar`, form(), cookie);
    expect([res.status, res.headers.get('location')]).toEqual([303, url]);
    expect(await flashText(t, res, cookie)).toContain('Datos de Nayra corroborados.');
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ accountId: 86745912, mmr: 4500, roles: [1, 2], checkedBy: 'admin', mmrDeclared: false });
    expect(t.repo.listMmrHistory(nayra.id)[0]).toMatchObject({ mmr: 4500, origin: 'admin', author: 'admin' });
    expect(await page(url)).toContain('No queda ninguna cuenta por corroborar.');
  });

  it('refuses without ID or MMR, or with somebody else’s ID, saying it by the field', async () => {
    const nayra = await signUp('Nayra');
    add('Vonn', { accountId: 111 });
    const cases: [Record<string, string>, string][] = [
      [{ accountId: '' }, 'Falta el ID de Dota. Es obligatorio para corroborar.'],
      [{ accountId: '111' }, 'Ese ID de Dota ya es de Vonn.'],
      [{ mmr: '' }, 'Escribe el MMR. Si no tiene, pon 0.'],
      [{ mmr: '20001' }, 'MMR'],
    ];
    for (const [over, message] of cases) {
      const res = await t.post(`${poolUrl}/${nayra.id}/corroborar`, form(over), cookie);
      expect(res.status, message).toBe(400);
      const html = await res.text();
      expect(html).toContain(message);
      expect(html).toContain('aria-invalid="true"');
    }
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ checkedAt: null, accountId: null, mmr: 4310 });
  });

  it('does not corroborate twice, nor a player that does not exist', async () => {
    const nayra = await signUp('Nayra');
    await t.post(`${poolUrl}/${nayra.id}/corroborar`, form(), cookie);
    const again = await t.post(`${poolUrl}/${nayra.id}/corroborar`, form({ mmr: '100' }), cookie);
    expect(await flashText(t, again, cookie)).toContain('ya estaba corroborado');
    const ghost = await t.post(`${poolUrl}/999/corroborar`, form(), cookie);
    expect(await flashText(t, ghost, cookie)).toContain('no existe');
    expect(t.repo.getPoolPlayer(nayra.id)?.mmr).toBe(4500);
  });
});

describe('jugadores: MMR por revisar (S3)', () => {
  const url = `${poolUrl}?ver=revisar`;
  /** Corroborated yesterday with 4,310 (Ancestral IV); today Dota shows `rankTier`. */
  const drifted = (name: string, rankTier: number) => {
    const player = add(name, { mmr: 4310, accountId: name.length * 1000 + name.charCodeAt(0) });
    t.repo.setPlayerChecked(player.id, 'admin');
    t.wait(86_400_000);
    sync(player, rankTier);
    return player;
  };

  it('lists corroborated players whose medal is two stars or more away', async () => {
    drifted('Lejos', 71);
    drifted('Cerca', 65);
    const unchecked = add('Sinmirar', { mmr: 4310, accountId: 9 });
    sync(unchecked, 71);
    const html = await page(url);
    expect(html).toContain('<b>Lejos</b>');
    expect(html).not.toContain('<b>Cerca</b>');
    expect(html).not.toContain('<b>Sinmirar</b>');
    expect(tab(html, 'MMR por revisar')).toBe('1');
    expect(html).toContain('Subió 2 estrellas');
    expect(html).toContain('Última consulta: 27 dic 2026, 10:00.');
  });

  it('writes the new MMR in the history, or leaves it as it is, and takes the player off the list', async () => {
    const up = drifted('Arriba', 71);
    const stay = drifted('Quieto', 71);
    t.wait(1000);
    const saved = await t.post(`${poolUrl}/${up.id}/mmr`, { mmr: '4700', accion: 'guardar' }, cookie);
    expect(await flashText(t, saved, cookie)).toContain('MMR de Arriba: de 4,310 a 4,700.');
    const kept = await t.post(`${poolUrl}/${stay.id}/mmr`, { mmr: '', accion: 'igual' }, cookie);
    expect(await flashText(t, kept, cookie)).toContain('Quieto se queda con 4,310 MMR.');
    expect(t.repo.listMmrHistory(up.id)[0]).toMatchObject({ mmr: 4700, author: 'admin' });
    expect(t.repo.listMmrHistory(stay.id)).toHaveLength(1);
    expect(await page(url)).toContain('Todos los MMR van con su medalla en Dota.');
    const stale = await t.post(`${poolUrl}/${up.id}/mmr`, { mmr: '100', accion: 'guardar' }, cookie);
    expect(await flashText(t, stale, cookie)).toContain('ya no está por revisar');
    expect(t.repo.getPoolPlayer(up.id)?.mmr).toBe(4700);
  });

  it('asks for the new MMR before saving', async () => {
    const up = drifted('Arriba', 71);
    const res = await t.post(`${poolUrl}/${up.id}/mmr`, { mmr: '', accion: 'guardar' }, cookie);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Escribe el MMR nuevo.');
    expect(t.repo.getPoolPlayer(up.id)?.mmr).toBe(4310);
  });

  it('updates from Dota every player with an ID, one by one, and lands on this view', async () => {
    const a = add('Vonn', { accountId: 111 });
    const b = add('Bg', { accountId: 222 });
    const c = add('Gremory');
    t.dota.answers.set(111, { nick: 'VaNN', rankTier: 43 });
    const list = await page();
    expect(list).toContain('Actualizar desde Dota');
    expect(list).toContain('data-busy-on-submit');
    const res = await t.post(`${poolUrl}/actualizar`, { ids: [String(a.id), String(b.id), String(c.id)] }, cookie);
    expect(res.headers.get('location')).toBe(url);
    const flash = await flashText(t, res, cookie);
    expect(flash).toContain('Actualizados 1 de 3');
    expect(flash).toContain('Bg, Gremory');
    expect(t.dota.asked).toEqual([111, 222]);
    expect(t.repo.getPoolPlayer(a.id)).toMatchObject({ dotaNick: 'VaNN', apiRankTier: 43, mmr: 4000 });
  });
});

describe('jugadores: medals and regions', () => {
  const cutsForm = (patch: Record<string, string> = {}) => {
    const form: Record<string, string> = {};
    for (const cut of t.repo.listMedalCuts()) form[`mmr:${cut.medal}:${cut.star}`] = String(patch[`${cut.medal}:${cut.star}`] ?? cut.minMmr);
    return form;
  };

  it('saves the cut table and the derived medal changes at once', async () => {
    add('Vonn', { mmr: 5260 });
    const res = await t.post(`${poolUrl}/medallas`, cutsForm({ 'divine:5': '5250' }), cookie);
    expect(await flashText(t, res, cookie)).toContain('Tabla de medallas guardada');
    expect(t.repo.listMedalCuts().find((cut) => cut.medal === 'divine' && cut.star === 5)?.minMmr).toBe(5250);
    const html = await (await t.get(poolUrl, cookie)).text();
    expect(html).toContain('Divino V');
  });

  it('rejects cuts that are not numbers or that repeat', async () => {
    const repeated = await t.post(`${poolUrl}/medallas`, cutsForm({ 'divine:4': '4941' }), cookie);
    const repeatedFlash = await flashText(t, repeated, cookie);
    expect(repeatedFlash).toContain('Divino IV');
    expect(repeatedFlash).toContain('debe empezar después de Divino III');
    expect(repeatedFlash).toContain('4942');
    const form = cutsForm();
    form['mmr:divine:4'] = 'mucho';
    const bad = await t.post(`${poolUrl}/medallas`, form, cookie);
    expect(await flashText(t, bad, cookie)).toContain('número entero');
    expect(t.repo.listMedalCuts().find((cut) => cut.medal === 'divine' && cut.star === 4)?.minMmr).toBe(5101);
  });

  it('restores the default cut table', async () => {
    await t.post(`${poolUrl}/medallas`, cutsForm({ 'divine:5': '5250' }), cookie);
    expect(t.repo.listMedalCuts().find((cut) => cut.medal === 'divine' && cut.star === 5)?.minMmr).toBe(5250);
    const res = await t.post(`${poolUrl}/medallas/restaurar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('restaurada');
    expect(t.repo.listMedalCuts()).toEqual([...DEFAULT_MEDAL_CUTS]);
  });

  it('probes a MMR and shows the medal and its range', async () => {
    const html = await (await t.get(`${poolUrl}/medallas?probar=5263`, cookie)).text();
    expect(html).toContain('Divino V');
    expect(html).toContain('Rango');
    const below = await (await t.get(`${poolUrl}/medallas?probar=abc`, cookie)).text();
    expect(below).toContain('no es un número válido');
  });

  it('shows each star with the range it covers and the derived end', async () => {
    const html = await (await t.get(`${poolUrl}/medallas`, cookie)).text();
    expect(html).toContain('hasta 150');
    expect(html).toContain('sin techo');
    expect(html).toContain('data-medals-form');
  });

  it('adds a region and refuses to remove one in use', async () => {
    const added = await t.post(`${poolUrl}/regiones`, { code: 'br', label: 'Brasil' }, cookie);
    expect(await flashText(t, added, cookie)).toContain('Región BR agregada');
    const player = add('Kris', { region: 'BR' });
    const blocked = await t.post(`${poolUrl}/regiones/BR/eliminar`, {}, cookie);
    expect(await flashText(t, blocked, cookie)).toContain('No se puede quitar BR');
    t.repo.deletePoolPlayer(player.id);
    const removed = await t.post(`${poolUrl}/regiones/BR/eliminar`, {}, cookie);
    expect(await flashText(t, removed, cookie)).toContain('Región BR quitada');
    expect(t.repo.listPoolRegions().map((region) => region.code)).toEqual(['EU', 'PE']);
  });

  it('keeps the region every new player starts with, even unused', async () => {
    expect(await page(`${poolUrl}/medallas`)).not.toContain('/regiones/PE/eliminar');
    const res = await t.post(`${poolUrl}/regiones/PE/eliminar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('No se puede quitar PE: es la región con la que empieza cada jugador nuevo.');
    expect(t.repo.listPoolRegions().map((region) => region.code)).toContain('PE');
  });
});
