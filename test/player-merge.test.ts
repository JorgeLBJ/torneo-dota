import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer } from '../src/db/repository.js';
import { PLAYER_REFERENCES } from '../src/db/player-merge.js';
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

const get = (id: number) => t.repo.getPoolPlayer(id);
const page = async (path: string) => (await t.get(path, cookie)).text();
const address = (fresh: PoolPlayer, old: PoolPlayer) => `/admin/jugadores/unir?cuenta=${fresh.id}&con=${old.id}`;
const merge = (fresh: PoolPlayer, old: PoolPlayer, choices: Record<string, string> = {}) =>
  t.post('/admin/jugadores/unir', { cuenta: String(fresh.id), con: String(old.id), name: '0', region: '0', mmr: '0', dota: '1', roles: '0', ...choices }, cookie);
const count = (table: string, id: number) => (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE player_id = ?`).get(id) as { n: number }).n;

/** «Sumico», added by hand long ago, and «SumicoPE», who just created an account. */
async function pair(oldOver: Partial<PoolPlayer> = {}): Promise<{ old: PoolPlayer; fresh: PoolPlayer }> {
  const old = addToRegistry(t.repo, 'Sumico', { mmr: 4000, roles: [1], region: 'EU', notes: 'amigo de Idl', ...oldOver });
  t.wait(1000);
  const { id } = await t.addPlayer({ name: 'SumicoPE', mmr: 4500, accountId: 222, region: 'PE' });
  return { old, fresh: get(id)! };
}

describe('every table that points at a player', () => {
  it('is handled by the merge: a new foreign key makes this fail', () => {
    const tables = t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    const references = tables.flatMap((table) =>
      (t.db.pragma(`foreign_key_list(${table})`) as { table: string; from: string }[])
        .filter((key) => key.table === 'pool_players' || key.table === 'player_accounts')
        .map((key) => `${table}.${key.from}`),
    );
    const columns = tables.flatMap((table) =>
      (t.db.pragma(`table_info(${table})`) as { name: string }[]).filter(({ name }) => name.includes('player_id')).map(({ name }) => `${table}.${name}`),
    );
    expect([...new Set([...references, ...columns])].sort()).toEqual([...PLAYER_REFERENCES].sort());
  });
});

describe('comparing the two records (S2)', () => {
  it('shows what differs as a choice, preselected as the mockup, and what only one has as kept', async () => {
    const { old, fresh } = await pair();
    const html = await page(address(fresh, old));
    expect(html).toContain('¿Es la misma persona?');
    expect(html).toContain('Sumico ya estaba en la lista sin cuenta y alguien se registró como SumicoPE.');
    expect(html).toContain('Ya estaba en la lista, sin cuenta');
    expect(html).toContain('Cuenta nueva');
    for (const field of ['name', 'region', 'mmr']) expect(html).toMatch(new RegExp(`name="${field}" value="0" checked`));
    expect(html).toContain('Se conserva');
    expect(html).toContain('sumicope@correo.example');
    expect(html).toContain('Indicado al crear la cuenta');
    expect(html).toContain('Así quedará');
    expect(html).toContain('Unir en un solo jugador');
    expect(html).toContain('Son personas distintas');
  });

  it('consults the ID of the new account without saving, keeping the choices', async () => {
    const { old, fresh } = await pair();
    t.dota.answers.set(222, { nick: 'sumi', rankTier: 65 });
    const html = await page(`${address(fresh, old)}&consultar=1&name=1`);
    expect(html).toContain('Dota dice: <b>sumi</b>');
    expect(html).toMatch(/name="name" value="1" checked/);
    expect(get(fresh.id)?.dotaNick).toBeNull();
  });

  it('refuses addresses that are not a new account and an existing record', async () => {
    const { old, fresh } = await pair();
    const other = addToRegistry(t.repo, 'Otro');
    for (const path of [address(old, fresh), address(old, other), '/admin/jugadores/unir?cuenta=999&con=1', `/admin/jugadores/unir?cuenta=${fresh.id}&con=${fresh.id}`, '/admin/jugadores/unir']) {
      const res = await t.get(path, cookie);
      expect([path, res.status]).toEqual([path, 303]);
      expect(res.headers.get('location')).toBe('/admin/jugadores');
    }
  });
});

describe('joining them', () => {
  it('moves everything of the account to the record that stays, with the chosen values', async () => {
    const tournament = openTournament(t.repo);
    const earlier = openTournament(t.repo, { name: 'Anterior', slug: 'anterior' });
    setUpMethods(t.repo);
    const { old, fresh } = await pair();
    const previa = t.repo.createTournament({ name: 'Previa', slug: 'previa', format: 'draft_league' });
    const league = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    const team = t.repo.createTeam(league.id, { code: 'A', name: 'Team A' });
    const paid = sendPayment(t.repo, tournament.id, fresh.id);
    const before = sendPayment(t.repo, earlier.id, old.id);
    t.repo.addDraftParticipant(previa.id, fresh.id);
    t.db.prepare('INSERT INTO draft_captains (tournament_id, slot, player_id) VALUES (?, 1, ?)').run(previa.id, fresh.id);
    t.db.prepare('INSERT INTO draft_picks (tournament_id, slot, player_id, pick_number, created_at) VALUES (?, 1, ?, 1, ?)').run(previa.id, fresh.id, t.clock.now.toISOString());
    t.repo.setTeamPlayers(team.id, league.id, [fresh.id], fresh.id);
    const session = await t.enter('sumicope@correo.example');
    t.repo.createEmailCode({ id: 'c', purpose: 'email', email: 'z@correo.example', playerId: fresh.id, payload: '{}', codeHash: 'h', sentAt: t.clock.now.toISOString(), expiresAt: t.clock.now.toISOString() });
    t.repo.savePlayerInvite({ playerId: old.id, tokenHash: 'stale', createdBy: 'admin', expiresAt: '2027-01-01T00:00:00.000Z' });
    let notified = 0;
    t.events.onRegistrationsChanged(() => (notified += 1));

    const res = await merge(fresh, old);
    expect(res.headers.get('location')).toBe(`/admin/jugadores/unir?hecho=${old.id}`);

    expect(get(fresh.id)).toBeUndefined();
    expect(get(old.id)).toMatchObject({
      name: 'Sumico', region: 'EU', mmr: 4000, accountId: 222, roles: [1], notes: 'amigo de Idl',
      account: 'con', email: 'sumicope@correo.example', checkedAt: null, mmrDeclared: false,
    });
    for (const reference of PLAYER_REFERENCES) {
      const [table] = reference.split('.') as [string];
      expect([table, count(table, fresh.id)]).toEqual([table, 0]);
    }
    expect(t.repo.listRegistrations({ playerId: old.id }).map((r) => r.id).sort()).toEqual([paid.id, before.id].sort());
    expect(t.repo.getRegistrationProof(paid.id, paid.proofId!)).toBeDefined();
    expect(t.repo.listRegistrationEvents(paid.id)).not.toEqual([]);
    for (const table of ['draft_participants', 'draft_captains', 'draft_picks', 'team_players', 'player_sessions', 'email_codes']) {
      expect([table, count(table, old.id)]).toEqual([table, 1]);
    }
    expect(t.repo.getPlayerInvite(old.id)).toBeUndefined();
    // Both histories stay, and the newest line is the value the admin chose.
    expect(t.repo.listMmrHistory(old.id).map(({ mmr, origin, author }) => [mmr, origin, author])).toEqual([
      [4000, 'admin', 'admin'],
      [4500, 'player', null],
      [4000, 'admin', null],
    ]);
    expect(t.db.pragma('foreign_key_check')).toEqual([]);
    // The player who was signed in still is.
    expect((await t.get('/cuenta', session)).status).toBe(200);
    expect(notified).toBeGreaterThan(0);

    const done = await page(res.headers.get('location')!);
    expect(done).toContain('Jugadores unidos');
    expect(done).toContain('Listo. Sumico ahora entra con el correo <b>sumicope@correo.example</b> y queda un solo jugador en la lista.');
    expect(done).toContain('Ficha resultante');
    expect(done).toContain('Ver ficha de Sumico');
  });

  it('keeps the new values when the admin picks them, still marked as declared', async () => {
    const { old, fresh } = await pair();
    await merge(fresh, old, { name: '1', region: '1', mmr: '1', dota: '1' });
    expect(get(old.id)).toMatchObject({ name: 'SumicoPE', region: 'PE', mmr: 4500, mmrDeclared: true, accountId: 222 });
    expect(t.repo.listMmrHistory(old.id).map(({ mmr }) => mmr)).toEqual([4500, 4000]);
  });

  it('takes what only one side has, whatever is asked', async () => {
    const { old, fresh } = await pair({ roles: [], accountId: null, mmr: null });
    await merge(fresh, old, { dota: '0', mmr: '0', roles: '0' });
    expect(get(old.id)).toMatchObject({ accountId: 222, mmr: 4500, roles: [] });
  });

  it('stays corroborated only when neither the ID nor the MMR change', async () => {
    const { old, fresh } = await pair({ accountId: 111 });
    t.repo.setPlayerChecked(old.id, 'admin');
    await merge(fresh, old, { dota: '0' });
    expect(get(old.id)).toMatchObject({ accountId: 111, mmr: 4000, checkedBy: 'admin' });
  });

  const refused = async (setUp: (old: PoolPlayer, fresh: PoolPlayer) => void | Promise<void>, reason: string) => {
    const { old, fresh } = await pair();
    await setUp(old, fresh);
    const before = JSON.stringify([t.repo.listPoolPlayers(), t.repo.listRegistrations()]);
    const res = await merge(fresh, old);
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain(reason);
    expect(JSON.stringify([t.repo.listPoolPlayers(), t.repo.listRegistrations()])).toBe(before);
    return { old, fresh };
  };

  it('is refused when both are registered in the same tournament', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const { old, fresh } = await refused((a, b) => {
      sendPayment(t.repo, tournament.id, a.id);
      sendPayment(t.repo, tournament.id, b.id, { operation: '2' });
    }, 'los dos tienen una inscripción en «Relámpago Enero»');
    const html = await page(address(fresh, old));
    expect(html).toContain('los dos tienen una inscripción en «Relámpago Enero»');
    expect(html).not.toContain('Unir en un solo jugador');
  });

  it('is allowed when one of the two registrations is cancelled', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const { old, fresh } = await pair();
    const ended = sendPayment(t.repo, tournament.id, old.id);
    t.repo.updateRegistration(ended.id, { state: 'anulado', outcome: 'rechazado' });
    sendPayment(t.repo, tournament.id, fresh.id, { operation: '2' });
    await merge(fresh, old);
    expect(t.repo.listRegistrations({ playerId: old.id })).toHaveLength(2);
  });

  it('is refused when both are in the same previa', async () => {
    await refused((a, b) => {
      const previa = t.repo.createTournament({ name: 'Previa', slug: 'previa', format: 'draft_league' });
      t.repo.addDraftParticipant(previa.id, a.id);
      t.repo.addDraftParticipant(previa.id, b.id);
    }, 'los dos están en la previa de «Previa»');
  });

  it('is refused when both have a team in the same tournament', async () => {
    await refused((a, b) => {
      const league = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
      t.repo.setTeamPlayers(t.repo.createTeam(league.id, { code: 'A', name: 'A' }).id, league.id, [a.id], null);
      t.repo.setTeamPlayers(t.repo.createTeam(league.id, { code: 'B', name: 'B' }).id, league.id, [b.id], null);
    }, 'los dos tienen equipo en «Liga»');
  });

  it('is refused when both have an account', async () => {
    const { old, fresh } = await pair();
    t.repo.createPlayerAccount({ playerId: old.id, email: 'otro@correo.example', passwordHash: 'x' });
    const res = await merge(fresh, old);
    expect(await flashText(t, res, cookie)).toContain('Las dos fichas tienen cuenta');
    const shown = await page(`/admin/jugadores/unir?cuenta=${fresh.id}&con=${old.id}`);
    expect(shown).toContain('tienen cada uno su propia cuenta');
    expect(shown).not.toContain('ya estaba en la lista sin cuenta');
    expect(get(fresh.id)).toBeDefined();
  });

  it('does nothing the second time, or with invented players', async () => {
    const { old, fresh } = await pair();
    await merge(fresh, old);
    const again = await merge(fresh, old);
    expect(again.headers.get('location')).toBe('/admin/jugadores');
    expect(await flashText(t, again, cookie)).toContain('Esa unión ya no se puede hacer');
    expect(t.repo.listPoolPlayers()).toHaveLength(1);
  });
});

describe('merging a captain', () => {
  it('leaves the chosen name in the team', async () => {
    const { old, fresh } = await pair();
    const league = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    const team = t.repo.createTeam(league.id, { code: 'A', name: 'Alfa', captain: 'Sumico' });
    t.repo.setTeamPlayers(team.id, league.id, [old.id], old.id);
    await merge(fresh, old, { name: '1' });
    expect(t.repo.listPoolPlayers().map((p) => p.name)).toEqual(['SumicoPE']);
    expect(t.repo.getTeam(team.id)!.captain).toBe('SumicoPE');
  });
});

describe('two notes that do not fit in one record', () => {
  it('are shortened by the admin first, never cut', async () => {
    const { old, fresh } = await pair({ notes: 'a'.repeat(300) });
    t.repo.updatePoolPlayer(fresh.id, { ...fresh, notes: 'b'.repeat(300) });
    const res = await merge(fresh, old);
    expect(await flashText(t, res, cookie).catch(() => res.text())).toContain('sus notas juntas pasan de 500 caracteres (acorta una primero)');
    expect(get(fresh.id)).toBeDefined();
    t.repo.updatePoolPlayer(fresh.id, { ...fresh, notes: 'b'.repeat(199) });
    await merge(fresh, old);
    expect(get(old.id)!.notes).toHaveLength(500);
  });
});
