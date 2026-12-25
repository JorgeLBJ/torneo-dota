import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlayerSource } from '../src/dota/players.js';
import type { PoolPlayer } from '../src/db/repository.js';
import { DEFAULT_MEDAL_CUTS } from '../src/domain/pool.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';

let t: TestApp;
let cookie: string;
const synced: number[] = [];
const stub: PlayerSource = {
  async fetch(accountId) {
    synced.push(accountId);
    return { accountId, nick: 'VaNN', rankTier: 43, leaderboardRank: null };
  },
};
const NOW = new Date('2026-11-03T12:00:00Z');

beforeEach(async () => {
  synced.length = 0;
  t = await makeApp({ playerSource: stub, now: () => NOW });
  cookie = await t.login();
});
afterEach(() => t.db.close());

const add = (input: Partial<PoolPlayer> & { name: string }): PoolPlayer =>
  t.repo.createPoolPlayer({
    region: null,
    mmr: null,
    accountId: null,
    status: 'por_contactar',
    notes: null,
    roles: [],
    ...input,
  });

const poolUrl = '/admin/jugadores';

describe('bolsa de jugadores: schema and seed', () => {
  it('creates the pool tables, PE and EU, and the default medal cuts', () => {
    expect(t.repo.listPoolRegions()).toEqual([
      { code: 'EU', label: 'Europa' },
      { code: 'PE', label: 'Perú' },
    ]);
    expect(t.repo.listMedalCuts()).toHaveLength(36);
    expect(t.repo.listMedalCuts().at(-1)).toEqual({ medal: 'immortal', star: 0, minMmr: 5620 });
  });
});

describe('bolsa de jugadores: the table screen', () => {
  it('lists players with the medal derived from the MMR', async () => {
    add({ name: 'Vonn', region: 'EU', mmr: 5260, roles: [2, 3, 4] });
    add({ name: 'Bg', region: 'EU', mmr: 5700, roles: [4] });
    add({ name: 'Gremory', region: 'PE', roles: [2] });
    const html = await (await t.get(poolUrl, cookie)).text();
    expect(html).toContain('Bolsa de jugadores');
    expect(html).toContain('Vonn');
    expect(html).toContain('Divino IV');
    expect(html).toContain('Inmortal');
    expect(html).toContain('Sin medalla');
    expect(html).toContain('Mostrando <b>3</b> de <b>3</b>');
    expect(html).toContain('<b>1</b> Inmortal');
    expect(html).toContain('<b>1</b> sin MMR');
    expect(html).toContain('<b>0</b> sin región');
  });

  it('is a global section: it works with no tournament and appears in the nav', async () => {
    expect(t.repo.getActiveTournament()).toBeUndefined();
    const res = await t.get(poolUrl, cookie);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="/admin/jugadores"');
    expect(html).toContain('Nuevo jugador');
  });

  it('keeps one action per row: Traer only with a Dota id, Editar always', async () => {
    add({ name: 'Vonn', accountId: 111 });
    add({ name: 'Gremory' });
    const html = await (await t.get(poolUrl, cookie)).text();
    expect(html.match(/>\s*Traer\s*</g)).toHaveLength(1);
    expect(html).not.toContain('Vincular');
    // The bulk update asks first and marks the submit so the page can show a loader.
    expect(html).toContain('Confirmar y actualizar');
    expect(html).toContain('data-busy-on-submit');
    // The sheet import was removed on request.
    expect(html).not.toContain('Importar hoja');
    expect((await t.get(`${poolUrl}/importar`, cookie)).status).toBe(404);
  });

  it('marks the MMR and the Dota id inputs as digits only', async () => {
    const html = await (await t.get(`${poolUrl}/nuevo`, cookie)).text();
    expect(html).toMatch(/name="mmr"[^>]*data-digits/);
    expect(html).toMatch(/name="accountId"[^>]*data-digits/);
  });

  it('searches without caring about case, accents or punctuation', async () => {
    add({ name: 'Watsubro', region: 'EU' });
    add({ name: 'iKeizy', region: 'PE' });
    add({ name: 'Tradeo', region: 'PE' });
    const cases = ['WATSU', 'watsúbro', 'keizy', 'tradeo-', 'iKeizy.'];
    for (const query of cases) {
      const html = await (await t.get(`${poolUrl}?q=${encodeURIComponent(query)}`, cookie)).text();
      expect(html).toContain('Mostrando <b>1</b> de <b>3</b>');
    }
  });

  it('filters by text, region, role and status', async () => {
    const vonn = add({ name: 'Vonn', region: 'EU', mmr: 5260, roles: [2], status: 'confirmado' });
    add({ name: 'Elfo', region: 'PE', mmr: 5100, roles: [4] });
    const byText = await (await t.get(`${poolUrl}?q=von`, cookie)).text();
    expect(byText).toContain('Vonn');
    expect(byText).not.toContain('Elfo');
    const byRegion = await (await t.get(`${poolUrl}?region=PE`, cookie)).text();
    expect(byRegion).toContain('Elfo');
    expect(byRegion).not.toContain('Vonn');
    const byRole = await (await t.get(`${poolUrl}?role=4`, cookie)).text();
    expect(byRole).toContain('Elfo');
    expect(byRole).not.toContain('Vonn');
    const byStatus = await (await t.get(`${poolUrl}?status=confirmado`, cookie)).text();
    expect(byStatus).toContain('Vonn');
    expect(byStatus).not.toContain('Elfo');
    const byAccount = await (await t.get(`${poolUrl}?q=${vonn.name}`, cookie)).text();
    expect(byAccount).toContain('Mostrando <b>1</b> de <b>2</b>');
  });
});

describe('bolsa de jugadores: create and edit', () => {
  it('adds a player with roles and normalized values', async () => {
    const res = await t.post(
      poolUrl,
      { name: ' Vonn ', region: 'EU', mmr: '5.260', status: 'confirmado', accountId: '', roles: ['2', '3', '4'], notes: '  lo invitó Idl ' },
      cookie,
    );
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain('se añadió');
    expect(t.repo.listPoolPlayers()).toMatchObject([
      { name: 'Vonn', region: 'EU', mmr: 5260, status: 'confirmado', roles: [2, 3, 4], notes: 'lo invitó Idl' },
    ]);
  });

  it('asks for the MMR, and takes 0 from who has none (S5)', async () => {
    const res = await t.post(poolUrl, { name: 'Gremory', region: 'PE', mmr: '', status: 'por_contactar' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Escribe el MMR. Si no tiene, pon 0.');
    expect(t.repo.listPoolPlayers()).toHaveLength(0);
    await t.post(poolUrl, { name: 'Gremory', region: 'PE', mmr: '0', status: 'por_contactar' }, cookie);
    expect(t.repo.listPoolPlayers()[0]).toMatchObject({ mmr: 0, roles: [] });
  });

  it('keeps who changed the MMR and when (S5)', async () => {
    const player = add({ name: 'Vonn', mmr: 5100 });
    await t.post(`${poolUrl}/${player.id}`, { name: 'Vonn', mmr: '5260', status: 'confirmado' }, cookie);
    await t.post(`${poolUrl}/${player.id}`, { name: 'Vonn S', mmr: '5260', status: 'confirmado' }, cookie);
    expect(t.repo.listMmrHistory(player.id).map(({ mmr, origin, author }) => [mmr, origin, author])).toEqual([
      [5260, 'admin', 'admin'],
      [5100, 'admin', null],
    ]);
  });

  it('rejects a duplicated Dota id and leaves the existing row untouched', async () => {
    add({ name: 'Vonn', accountId: 86745912 });
    const res = await t.post(poolUrl, { name: 'Otro', mmr: '0', accountId: '86745912', status: 'por_contactar' }, cookie);
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain('ya está vinculado a «Vonn»');
    expect(t.repo.listPoolPlayers()).toHaveLength(1);
  });

  it('validates with Spanish messages and stores nothing', async () => {
    add({ name: 'Vonn', accountId: 123 });
    const cases: [Record<string, string>, string][] = [
      [{ name: '' }, 'nombre del jugador'],
      [{ name: 'X', mmr: 'mucho' }, 'MMR'],
      [{ name: 'X', mmr: '20001' }, 'MMR'],
      [{ name: 'X', mmr: '' }, 'Escribe el MMR'],
      [{ name: 'X', mmr: '0', status: 'inventado' }, 'estado'],
      [{ name: 'X', region: 'US' }, 'región'],
      [{ name: 'X', mmr: '0', accountId: '76561197960265728' }, 'ID de Dota'],
      [{ name: 'X', mmr: '0', accountId: '123' }, 'ya está vinculado'],
      [{ name: 'X', mmr: '0', status: 'por_contactar', notes: 'x'.repeat(501) }, 'nota'],
    ];
    for (const [form, message] of cases) {
      const res = await t.post(poolUrl, form, cookie);
      expect(res.status).toBe(303);
      expect(await flashText(t, res, cookie)).toContain(message);
    }
    expect(t.repo.listPoolPlayers()).toHaveLength(1);
  });

  it('edits a player and replaces its roles', async () => {
    const player = add({ name: 'Vonn', region: 'EU', mmr: 5260, roles: [2, 3] });
    const res = await t.post(
      `${poolUrl}/${player.id}`,
      { name: 'Vonn', region: 'PE', mmr: '5300', status: 'en_duda', accountId: '', roles: ['1'] },
      cookie,
    );
    expect(res.status).toBe(303);
    expect(t.repo.getPoolPlayer(player.id)).toMatchObject({ region: 'PE', mmr: 5300, status: 'en_duda', roles: [1] });
  });

  it('deletes a player and its roles', async () => {
    const player = add({ name: 'Vonn', roles: [1, 4] });
    const res = await t.post(`${poolUrl}/${player.id}/eliminar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(t.repo.getPoolPlayer(player.id)).toBeUndefined();
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM pool_roles').get()).toEqual({ n: 0 });
  });

  it('JD-S-002: refuses to delete a player who is in a previa, and still deletes the others', async () => {
    const tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
    const drafted = add({ name: 'Vonn', mmr: 5000 });
    const free = add({ name: 'Elfo', mmr: 4000 });
    t.repo.addDraftParticipant(tournament.id, drafted.id);
    const blocked = await t.post(`${poolUrl}/${drafted.id}/eliminar`, {}, cookie);
    expect(blocked.status).toBe(303);
    expect(await flashText(t, blocked, cookie)).toContain('No se puede borrar: participa en la previa de «Relámpago». Quítalo de la previa primero.');
    expect(t.repo.getPoolPlayer(drafted.id)).toBeDefined();
    expect(t.repo.getDraftState(tournament.id)!.participants.map((p) => p.id)).toEqual([drafted.id]);
    const removed = await t.post(`${poolUrl}/${free.id}/eliminar`, {}, cookie);
    expect(removed.status).toBe(303);
    expect(t.repo.getPoolPlayer(free.id)).toBeUndefined();
  });

  it('answers 404-style with a flash for a player that does not exist', async () => {
    const res = await t.post(`${poolUrl}/999/eliminar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain('no existe');
  });
});

describe('bolsa de jugadores: Dota data on demand', () => {
  it('pulls the nickname and the reference medal without touching the typed name or the MMR', async () => {
    const player = add({ name: 'Vonn', mmr: 5260, accountId: 86745912 });
    const res = await t.post(`${poolUrl}/${player.id}/traer`, {}, cookie);
    expect(res.status).toBe(303);
    const flash = await flashText(t, res, cookie);
    expect(flash).toContain('apodo «VaNN»');
    expect(flash).toContain('no publica el MMR');
    expect(t.repo.getPoolPlayer(player.id)).toMatchObject({
      name: 'Vonn',
      mmr: 5260,
      dotaNick: 'VaNN',
      apiRankTier: 43,
      apiLeaderboardRank: null,
      apiSyncedAt: NOW.toISOString(),
    });
    // The API medal is only a reference; when it disagrees the screen says so.
    const html = await (await t.get(poolUrl, cookie)).text();
    expect(html).toContain('Dota dice Arconte III');
    expect(html).toContain('Divino IV');
  });

  it('refuses to pull a player without a Dota id', async () => {
    const player = add({ name: 'Gremory' });
    const res = await t.post(`${poolUrl}/${player.id}/traer`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('no tiene ID de Dota');
    expect(synced).toHaveLength(0);
  });

  it('prefills the new-player form from the Dota account, and flags an id already in use', async () => {
    const html = await (await t.get(`${poolUrl}/nuevo?accountId=86745912`, cookie)).text();
    expect(html).toContain('Dota dice: <b>VaNN</b>');
    expect(html).toContain('medalla de referencia Arconte III');
    expect(html).toContain('value="VaNN"');
    add({ name: 'Vonn', accountId: 86745912 });
    const taken = await (await t.get(`${poolUrl}/nuevo?accountId=86745912`, cookie)).text();
    expect(taken).toContain('ya está vinculado a «Vonn»');
  });

  it('updates every selected player with an account, one by one', async () => {
    const a = add({ name: 'Vonn', accountId: 111 });
    const b = add({ name: 'Bg', accountId: 222 });
    const c = add({ name: 'Gremory' });
    const res = await t.post(`${poolUrl}/actualizar`, { ids: [String(a.id), String(b.id), String(c.id)] }, cookie);
    const flash = await flashText(t, res, cookie);
    expect(flash).toContain('Actualizados 2 de 3');
    expect(flash).toContain('Gremory');
    expect(synced).toEqual([111, 222]);
    expect(t.repo.getPoolPlayer(a.id)?.dotaNick).toBe('VaNN');
    expect(t.repo.getPoolPlayer(b.id)?.apiRankTier).toBe(43);
  });
});

describe('bolsa de jugadores: medals and regions', () => {
  const cutsForm = (patch: Record<string, string> = {}) => {
    const form: Record<string, string> = {};
    for (const cut of t.repo.listMedalCuts()) form[`mmr:${cut.medal}:${cut.star}`] = String(patch[`${cut.medal}:${cut.star}`] ?? cut.minMmr);
    return form;
  };

  it('saves the cut table and the derived medal changes at once', async () => {
    add({ name: 'Vonn', mmr: 5260 });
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
    const player = add({ name: 'Kris', region: 'BR' });
    const blocked = await t.post(`${poolUrl}/regiones/BR/eliminar`, {}, cookie);
    expect(await flashText(t, blocked, cookie)).toContain('No se puede quitar BR');
    t.repo.deletePoolPlayer(player.id);
    const removed = await t.post(`${poolUrl}/regiones/BR/eliminar`, {}, cookie);
    expect(await flashText(t, removed, cookie)).toContain('Región BR quitada');
    expect(t.repo.listPoolRegions().map((region) => region.code)).toEqual(['EU', 'PE']);
  });
});
