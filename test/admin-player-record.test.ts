import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer } from '../src/db/repository.js';
import { submitRegistration } from '../src/services/registrations.js';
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
const get = (id: number) => t.repo.getPoolPlayer(id);
/** Somebody who has just signed up: with the MMR they gave, still to corroborate. */
const signUp = async (name = 'Nayra', over: Parameters<PlayerApp['addPlayer']>[0] = {}): Promise<PoolPlayer> => {
  const { id } = await t.addPlayer({ name, accountId: 86745912, ...over });
  return get(id)!;
};
const url = (id: number) => `/admin/jugadores/${id}`;
const page = async (path: string) => (await t.get(path, cookie)).text();
const save = (player: PoolPlayer, over: Record<string, string | string[]> = {}) =>
  t.post(url(player.id), { name: player.name, accountId: String(player.accountId ?? ''), mmr: String(player.mmr ?? ''), region: 'PE', notes: '', accion: 'guardar', ...over }, cookie);

describe('record (S3)', () => {
  it('redirects the old edit address and answers for a player that does not exist', async () => {
    const player = add('Vonn');
    const old = await t.get(`${url(player.id)}/editar`, cookie);
    expect([old.status, old.headers.get('location')]).toEqual([301, url(player.id)]);
    const ghost = await t.get(url(999), cookie);
    expect(await flashText(t, ghost, cookie)).toContain('Ese jugador no existe.');
  });

  it('saves what the admin typed, cleaned, and the MMR in the history', async () => {
    const player = add('Vonn', { accountId: 111 });
    const res = await save(player, { name: ' Vonn S ', accountId: '86745912', mmr: '5.260', region: 'EU', roles: ['3', '2'], notes: ' solo fines de semana ' });
    expect([res.status, res.headers.get('location')]).toEqual([303, url(player.id)]);
    expect(await flashText(t, res, cookie)).toContain('Cambios guardados.');
    expect(get(player.id)).toMatchObject({ name: 'Vonn S', accountId: 86745912, mmr: 5260, region: 'EU', roles: [2, 3], notes: 'solo fines de semana', checkedAt: null });
    expect(t.repo.listMmrHistory(player.id)[0]).toMatchObject({ mmr: 5260, origin: 'admin', author: 'admin' });
  });

  it('needs name, Dota ID and MMR, each with its message, and keeps what was typed', async () => {
    const player = add('Vonn', { accountId: 111 });
    const res = await save(player, { name: '', accountId: '', mmr: '', notes: 'solo fines de semana' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Escribe el nombre.');
    expect(html).toContain('Falta el ID de Dota. Es obligatorio.');
    expect(html).toContain('Escribe el MMR. Si no tiene, pon 0.');
    expect(html).toContain('solo fines de semana');
    expect(get(player.id)).toEqual(player);
  });

  it('refuses an ID of somebody else, a bad ID, region or note', async () => {
    add('Otro', { accountId: 123 });
    const player = add('Vonn', { accountId: 111 });
    const cases: [Record<string, string>, string][] = [
      [{ accountId: '123' }, 'Ese ID de Dota ya es de Otro.'],
      [{ accountId: '76561197960265728' }, 'ID de Dota'],
      [{ region: 'US' }, 'región'],
      [{ notes: 'x'.repeat(501) }, 'nota'],
    ];
    for (const [over, message] of cases) {
      const res = await save(player, over);
      expect(res.status, message).toBe(400);
      expect(await res.text()).toContain(message);
    }
    expect(get(player.id)).toEqual(player);
  });

  it('writes the MMR history with who changed it, only when it changes', async () => {
    const player = add('Vonn', { mmr: 5100, accountId: 111 });
    await save(player, { mmr: '5260' });
    await save(player, { name: 'Vonn S', mmr: '5260' });
    expect(t.repo.listMmrHistory(player.id).map(({ mmr, author }) => [mmr, author])).toEqual([[5260, 'admin'], [5100, null]]);
    const html = await page(url(player.id));
    expect(html).toContain('Historial de MMR');
    expect(html).toContain('5,100');
    expect(get(player.id)?.name).toBe('Vonn S');
  });

  it('shows what the player declared and corroborates from there (S5)', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const nayra = await signUp();
    const paid = sendPayment(t.repo, tournament.id, nayra.id);
    const html = await page(url(nayra.id));
    expect(html).toContain('Lo que indicó el jugador');
    expect(html).toContain('<b>Indicó 4,310 MMR.</b>');
    expect(html).toContain('Su pago de <b>S/ 30.00</b> por Relámpago Enero está por revisar.');
    expect(html).toContain(`href="/admin/pagos/${paid.id}"`);
    expect(html).toContain('>Corroborar</button>');
    const res = await save(nayra, { mmr: '4400', accion: 'corroborar', asked: get(nayra.id)!.recheckAt! });
    expect(await flashText(t, res, cookie)).toContain('Datos corroborados.');
    expect(get(nayra.id)).toMatchObject({ mmr: 4400, checkedBy: 'admin', mmrDeclared: false });
    const after = await page(url(nayra.id));
    expect(after).toContain('>Guardar cambios</button>');
    expect(after).toContain('Nayra, al crear su cuenta');
    expect(after).toContain('nayra@correo.example');
    expect(after).toContain('Verificado');
    expect(after).not.toContain('Lo que indicó el jugador');
  });

  it('keeps the roles and region the player chose while the admin had the record open', async () => {
    const player = add('Vonn', { accountId: 111, region: 'PE', roles: [1] });
    const html = await page(url(player.id));
    expect(html).toContain('también elige sus roles y su región, y aquí puedes corregirlos.');
    const was = /name="was" value="([^"]*)"/.exec(html)![1]!;
    t.repo.updatePoolPlayer(player.id, { ...get(player.id)!, region: 'EU', roles: [4, 5] });
    await save(player, { mmr: '5300', roles: ['1'], was });
    expect(get(player.id)).toMatchObject({ mmr: 5300, region: 'EU', roles: [4, 5] });
    // The same after a «Consultar»: only what the admin changed there is new.
    const asked = await page(`${url(player.id)}?consultar=1&name=Vonn&accountId=111&mmr=5300&region=PE&roles=2&was=${encodeURIComponent(was)}`);
    expect(asked).toMatch(/<option value="EU" selected/);
    expect([...asked.matchAll(/name="roles" value="(\d)" checked/g)].map((match) => match[1])).toEqual(['2']);
  });

  it('needs the Dota ID to save or corroborate', async () => {
    const nayra = await signUp('Nayra', { accountId: null });
    for (const [accion, message] of [['corroborar', 'Falta el ID de Dota. Es obligatorio para corroborar.'], ['guardar', 'Falta el ID de Dota. Es obligatorio.']] as const) {
      const res = await save(nayra, { accion });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(message);
    }
    expect(get(nayra.id)?.checkedAt).toBeNull();
  });

  it('consults Dota without saving', async () => {
    const player = add('Vonn', { mmr: 5260 });
    t.dota.answers.set(86745912, { nick: 'VaNN', rankTier: 43 });
    const html = await page(`${url(player.id)}?consultar=1&accountId=86745912&mmr=4310&name=Vonn+x`);
    expect(html).toContain('Dota dice: <b>VaNN</b>');
    expect(html).toContain('No coincide: con 4,310 MMR sería Ancestral IV.');
    expect(html).toContain('value="Vonn x"');
    expect(get(player.id)).toMatchObject({ name: 'Vonn', mmr: 5260, accountId: null, dotaNick: null });
  });

  it('forgets the nickname and medal of an ID that is replaced', async () => {
    const player = add('Vonn', { accountId: 111 });
    t.repo.syncPoolPlayer(player.id, { dotaNick: 'Old', apiRankTier: 43, apiLeaderboardRank: 7, apiSyncedAt: t.clock.now.toISOString() });
    await save(player, { accountId: '222' });
    expect(get(player.id)).toMatchObject({ accountId: 222, dotaNick: null, apiRankTier: null, apiLeaderboardRank: null });
  });

  it('«No es su cuenta» clears the ID and asks the player by email to write it again', async () => {
    const nayra = await signUp();
    const res = await t.post(`${url(nayra.id)}/rechazar-id`, { name: 'Nayra', mmr: '4310', notes: 'algo' }, cookie);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('Se borró el ID y le pedimos por correo a Nayra que lo vuelva a escribir.');
    expect(html).toContain('algo');
    expect(get(nayra.id)).toMatchObject({ accountId: null, notes: null });
    expect(t.mail.sent.at(-1)).toMatchObject({ to: 'nayra@correo.example' });
    expect(t.mail.sent.at(-1)!.text).toContain('/cuenta/ficha');
  });

  it('says so when that email could not leave, and refuses once corroborated', async () => {
    const nayra = await signUp();
    t.mail.fail = true;
    const res = await t.post(`${url(nayra.id)}/rechazar-id`, {}, cookie);
    expect(await res.text()).toContain('no salió el correo');
    t.repo.updatePoolPlayer(nayra.id, { ...get(nayra.id)!, accountId: 5 });
    t.repo.setPlayerChecked(nayra.id, 'admin');
    const late = await t.post(`${url(nayra.id)}/rechazar-id`, {}, cookie);
    expect(await flashText(t, late, cookie)).toContain('ya está corroborado');
    expect(get(nayra.id)?.accountId).toBe(5);
  });

  it('lists the registrations with their payment, and offers to register by hand elsewhere', async () => {
    const tournament = openTournament(t.repo);
    const other = openTournament(t.repo, { name: 'Liga', slug: 'liga' });
    setUpMethods(t.repo);
    const vonn = add('Vonn');
    const paid = sendPayment(t.repo, tournament.id, vonn.id);
    const html = await page(url(vonn.id));
    expect(html).toContain(`href="/admin/pagos/${paid.id}"`);
    expect(html).toContain('S/ 30.00');
    expect(html).toContain(`/admin/pagos/manual?torneo=${other.id}&amp;jugador=${vonn.id}`);
    expect(html).not.toContain(`/admin/pagos/manual?torneo=${tournament.id}&amp;`);
  });
});

describe('account box (S5)', () => {
  it('changes the email at once, unverified, closing the sessions', async () => {
    const nayra = await signUp();
    const session = await t.enter('nayra@correo.example');
    expect(await page(`${url(nayra.id)}?abrir=correo`)).toMatch(/<dialog[^>]*id="email"[^>]*open/);
    const res = await t.post(`${url(nayra.id)}/correo`, { email: ' Nueva@Correo.example ' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Correo cambiado.');
    expect(t.repo.getPlayerAccount(nayra.id)).toMatchObject({ email: 'nueva@correo.example', emailVerifiedAt: null });
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM player_sessions').get()).toEqual({ n: 0 });
    expect(session).toContain('psid=');
    expect(await page(url(nayra.id))).toContain('Por verificar');
  });

  it('refuses a wrong, equal or taken email', async () => {
    const nayra = await signUp();
    await signUp('Rexo', { accountId: 7 });
    for (const [email, message] of [['x', 'Escribe un correo válido.'], ['nayra@correo.example', 'Ese ya es su correo.'], ['rexo@correo.example', 'Ese correo ya lo usa la cuenta de Rexo.']] as const) {
      const res = await t.post(`${url(nayra.id)}/correo`, { email }, cookie);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(message);
    }
    expect(t.repo.getPlayerAccount(nayra.id)?.email).toBe('nayra@correo.example');
  });

  it('blocks, closing the sessions and refusing to enter, and unblocks', async () => {
    const nayra = await signUp();
    await t.enter('nayra@correo.example');
    const res = await t.post(`${url(nayra.id)}/bloquear`, {}, cookie);
    expect(res.status).toBe(303);
    expect(t.repo.getPoolPlayer(nayra.id)?.blocked).toBe(true);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM player_sessions').get()).toEqual({ n: 0 });
    expect(await page(url(nayra.id))).toContain('<b>Cuenta bloqueada.</b> Nayra no puede entrar hasta que la desbloquees.');
    // A blocked account gets no recovery code either, and deleting it lets the person sign up again.
    expect(await page(url(nayra.id))).not.toContain('la recupera con su correo');
    expect(await page(url(nayra.id))).toContain('Está bloqueada: si la eliminas, podrá registrarse otra vez.');
    expect(await t.enter('nayra@correo.example')).not.toContain('psid=');
    await t.post(`${url(nayra.id)}/desbloquear`, {}, cookie);
    expect(get(nayra.id)?.blocked).toBe(false);
    expect(await page(url(nayra.id))).toContain('la recupera con su correo');
    expect(await page(url(nayra.id))).not.toContain('podrá registrarse otra vez');
    expect(await t.enter('nayra@correo.example')).toContain('psid=');
  });

  it('answers for a player that does not exist', async () => {
    for (const action of ['bloquear', 'desbloquear', 'correo']) {
      const res = await t.post(`${url(999)}/${action}`, { email: 'a@correo.example' }, cookie);
      expect(await flashText(t, res, cookie), action).toContain('Ese jugador no existe.');
    }
  });
});

describe('delete (S2)', () => {
  it('deletes a player with their roles and account', async () => {
    const player = add('Vonn', { roles: [1, 4] });
    expect(await page(url(player.id))).toContain('Vonn no tiene pagos ni equipo. Se borran sus datos, sus roles y su cuenta.');
    const res = await t.post(`${url(player.id)}/eliminar`, {}, cookie);
    expect([res.status, res.headers.get('location')]).toEqual([303, '/admin/jugadores']);
    expect(get(player.id)).toBeUndefined();
    for (const table of ['pool_roles', 'player_accounts']) expect(t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
  });

  it('offers blocking instead while there are payments or a team, and refuses the delete', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const nayra = await signUp();
    sendPayment(t.repo, tournament.id, nayra.id);
    const html = await page(url(nayra.id));
    expect(html).toContain('No se puede eliminar a Nayra porque tiene pagos en Relámpago Enero. Si no quieres que entre, bloquea su cuenta');
    expect(html).not.toContain('Sí, eliminar del todo');
    const res = await t.post(`${url(nayra.id)}/eliminar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('No se puede borrar: «Nayra» tiene inscripciones o pagos registrados.');
    expect(get(nayra.id)).toBeDefined();
  });

  it('refuses to delete a player who is in a previa', async () => {
    const tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
    const drafted = add('Vonn');
    t.repo.addDraftParticipant(tournament.id, drafted.id);
    const res = await t.post(`${url(drafted.id)}/eliminar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('No se puede borrar: participa en la previa de «Relámpago». Quítalo de la previa primero.');
    expect(get(drafted.id)).toBeDefined();
  });
});

describe('a captain who changes name', () => {
  it('is renamed in their teams, and nobody else is', async () => {
    const [zed, other] = [add('Zed', { accountId: 101 }), add('Otro', { accountId: 102 })];
    const league = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    const [mine, typed] = [t.repo.createTeam(league.id, { code: 'A', name: 'Alfa' }), t.repo.createTeam(league.id, { code: 'B', name: 'Beta', captain: 'Zed' })];
    t.repo.setTeamPlayers(mine.id, league.id, [zed.id, other.id], zed.id);
    t.repo.updateTeam(mine.id, { captain: 'Zed' });
    // Teams built by a previa hold the name of the captain that was drawn.
    const previa = t.repo.createTournament({ name: 'Previa', slug: 'previa', format: 'draft_league' });
    t.repo.addDraftParticipant(previa.id, zed.id);
    t.repo.setDraftCaptain(previa.id, 1, zed.id);
    const drawn = t.repo.createTeam(previa.id, { code: 'A', name: 'Gamma', captain: 'Zed' });

    await save(zed, { name: 'Renombrado' });
    expect([mine, drawn].map((team) => t.repo.getTeam(team.id)!.captain)).toEqual(['Renombrado', 'Renombrado']);
    // A captain somebody typed by hand is only text: it is not known to be this player.
    expect(t.repo.getTeam(typed.id)!.captain).toBe('Zed');
    await save(other, { name: 'Otra' });
    expect(t.repo.getTeam(mine.id)!.captain).toBe('Renombrado');
    expect(await (await t.get('/t/liga')).text()).toContain('Renombrado');
  });

  it('tells the open public pages', async () => {
    const zed = add('Zed', { accountId: 101 });
    let told = 0;
    t.events.onRegistrationsChanged(() => (told += 1));
    await save(zed, { name: 'Renombrado' });
    expect(told).toBe(1);
  });
});

describe('a free request waiting', () => {
  it('is not called a payment of zero', async () => {
    const free = openTournament(t.repo, { name: 'Copa Libre', slug: 'copa-libre', feePen: 0, feeEur: 0 });
    const nayra = await signUp();
    expect(submitRegistration(t.repo, free.id, nayra.id, { mmr: 4310, roles: [2], payment: null }, new Date()).ok).toBe(true);
    const html = (await page(url(nayra.id))).replace(/<[^>]+>/g, '');
    expect(html).toContain('Su solicitud para Copa Libre está por revisar.');
    expect(html).not.toContain('0.00');
  });
});
