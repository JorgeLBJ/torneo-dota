import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tokenHash } from '../src/auth/player-session.js';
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
const withAccount = async (name = 'Nayra', over: Parameters<PlayerApp['addPlayer']>[0] = {}): Promise<PoolPlayer> => {
  const { id } = await t.addPlayer({ name, accountId: 86745912, ...over });
  return get(id)!;
};
const url = (id: number) => `/admin/jugadores/${id}`;
const page = async (path: string) => (await t.get(path, cookie)).text();
const save = (player: PoolPlayer, over: Record<string, string | string[]> = {}) =>
  t.post(url(player.id), { name: player.name, accountId: String(player.accountId ?? ''), mmr: String(player.mmr ?? ''), region: 'PE', notes: '', accion: 'guardar', ...over }, cookie);
const linkIn = (html: string) => /value="(https?:\/\/[^"]+\/cuenta\/activar\/([^"]+))"/.exec(html);

describe('new player (S5)', () => {
  const create = (over: Record<string, string | string[]> = {}) =>
    t.post('/admin/jugadores', { name: ' Vonn ', accountId: '86745912', mmr: '5.260', region: 'EU', roles: ['2', '3'], notes: ' lo invitó Idl ', ...over }, cookie);

  it('adds it confirmed, without account, with the MMR in the history', async () => {
    const res = await create();
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain('«Vonn» se añadió a la lista de jugadores.');
    const [player] = t.repo.listPoolPlayers();
    expect(player).toMatchObject({ name: 'Vonn', accountId: 86745912, mmr: 5260, region: 'EU', roles: [2, 3], notes: 'lo invitó Idl', status: 'confirmado', account: 'sin' });
    expect(t.repo.listMmrHistory(player!.id)).toMatchObject([{ mmr: 5260, origin: 'admin', author: 'admin' }]);
  });

  it('needs name, Dota ID and MMR, each with its message, and keeps what was typed', async () => {
    const res = await create({ name: '', accountId: '', mmr: '' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Escribe el nombre.');
    expect(html).toContain('Falta el ID de Dota. Es obligatorio.');
    expect(html).toContain('Escribe el MMR. Si no tiene, pon 0.');
    expect(html).toContain('lo invitó Idl');
    expect(t.repo.listPoolPlayers()).toHaveLength(0);
  });

  it('refuses an ID of somebody else, a bad ID, region or note', async () => {
    add('Otro', { accountId: 123 });
    const cases: [Record<string, string>, string][] = [
      [{ accountId: '123' }, 'Ese ID de Dota ya es de Otro.'],
      [{ accountId: '76561197960265728' }, 'ID de Dota'],
      [{ region: 'US' }, 'región'],
      [{ notes: 'x'.repeat(501) }, 'nota'],
    ];
    for (const [over, message] of cases) {
      const res = await create(over);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(message);
    }
    expect(t.repo.listPoolPlayers()).toHaveLength(1);
  });

  it('presets Perú and fills the name with what Dota says when consulting, saving nothing', async () => {
    expect(await page('/admin/jugadores/nuevo')).toMatch(/value="PE" selected/);
    t.dota.answers.set(86745912, { nick: 'VaNN', rankTier: 43 });
    const html = await page('/admin/jugadores/nuevo?consultar=1&accountId=86745912');
    expect(html).toContain('Dota dice: <b>VaNN</b>');
    expect(html).toContain('value="VaNN"');
    expect(await page('/admin/jugadores/nuevo?consultar=1&accountId=5')).toContain('Dota no encuentra ese ID.');
    expect(t.repo.listPoolPlayers()).toHaveLength(0);
  });
});

describe('record (S3)', () => {
  it('redirects the old edit address and answers for a player that does not exist', async () => {
    const player = add('Vonn');
    const old = await t.get(`${url(player.id)}/editar`, cookie);
    expect([old.status, old.headers.get('location')]).toEqual([301, url(player.id)]);
    const ghost = await t.get(url(999), cookie);
    expect(await flashText(t, ghost, cookie)).toContain('Ese jugador no existe.');
  });

  it('opens and saves an old record without Dota ID, asking only for the MMR', async () => {
    const player = add('Gremory', { mmr: null });
    expect(await page(url(player.id))).toContain('<h1>Gremory</h1>');
    const missing = await save(player);
    expect(missing.status).toBe(400);
    expect(await missing.text()).toContain('Escribe el MMR. Si no tiene, pon 0.');
    const res = await save(player, { mmr: '0', roles: ['1'], notes: 'nota' });
    expect(res.headers.get('location')).toBe(url(player.id));
    expect(await flashText(t, res, cookie)).toContain('Cambios guardados.');
    expect(get(player.id)).toMatchObject({ mmr: 0, accountId: null, roles: [1], notes: 'nota', status: 'confirmado' });
  });

  it('keeps the stored status, which is no longer shown nor asked', async () => {
    const player = add('Vonn', { status: 'en_duda' });
    await save(player, { mmr: '100', status: 'descartado' });
    expect(get(player.id)?.status).toBe('en_duda');
    expect(await page(url(player.id))).not.toMatch(/En duda|name="status"/);
  });

  it('writes the MMR history with who changed it, only when it changes', async () => {
    const player = add('Vonn', { mmr: 5100 });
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
    const nayra = await withAccount();
    const paid = sendPayment(t.repo, tournament.id, nayra.id);
    const html = await page(url(nayra.id));
    expect(html).toContain('Lo que indicó al crear su cuenta');
    expect(html).toContain('<b>Indicado al crear la cuenta: 4,310.</b>');
    expect(html).toContain('Su pago de <b>S/ 30.00</b> por Relámpago Enero está por revisar.');
    expect(html).toContain(`href="/admin/pagos/${paid.id}"`);
    expect(html).toContain('>Corroborar</button>');
    const res = await save(nayra, { mmr: '4400', accion: 'corroborar' });
    expect(await flashText(t, res, cookie)).toContain('Datos corroborados.');
    expect(get(nayra.id)).toMatchObject({ mmr: 4400, checkedBy: 'admin', mmrDeclared: false });
    const after = await page(url(nayra.id));
    expect(after).toContain('>Guardar cambios</button>');
    expect(after).toContain('Nayra, al crear su cuenta');
    expect(after).toContain('nayra@correo.example');
    expect(after).toContain('Verificado');
    expect(after).not.toContain('Lo que indicó al crear su cuenta');
  });

  it('needs the Dota ID on an account to save or corroborate', async () => {
    const nayra = await withAccount('Nayra', { accountId: null });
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
    const nayra = await withAccount();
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
    const nayra = await withAccount();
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
  it('invites with a link shown once, valid 48 hours, storing only its hash', async () => {
    const sumico = add('Sumico');
    expect(await page(url(sumico.id))).toContain('Invitar a crear su cuenta');
    const res = await t.post(`${url(sumico.id)}/invitar`, {}, cookie);
    expect(res.status).toBe(200);
    const html = await res.text();
    const [, link, token] = linkIn(html)!;
    expect(html).toContain('Vale por 48 horas.');
    expect(html).toContain(`Hola, <span>Sumico</span>`);
    expect(t.repo.findPlayerInvite(tokenHash(token!))).toMatchObject({ playerId: sumico.id, createdBy: 'admin', expiresAt: '2026-12-27T15:00:00.000Z' });
    expect(JSON.stringify(t.db.prepare('SELECT * FROM player_invites').all())).not.toContain(token);
    expect(await page(url(sumico.id))).not.toContain(link);
    expect(await page(url(sumico.id))).toContain('Invitado, aún sin usar el enlace');
    expect(t.mail.sent).toHaveLength(0);
  });

  it('sends the same link by email, and says so only when it left', async () => {
    const sumico = add('Sumico');
    const [, link, token] = linkIn(await (await t.post(`${url(sumico.id)}/invitar`, {}, cookie)).text())!;
    const send = async (email: string, value = token!) => (await t.post(`${url(sumico.id)}/invitar/correo`, { token: value, email }, cookie)).text();
    expect(await send(' Sumi@Correo.example ')).toContain('Invitación enviada a sumi@correo.example.');
    expect(t.mail.sent.at(-1)).toMatchObject({ to: 'sumi@correo.example' });
    expect(t.mail.sent.at(-1)!.text).toContain(link);
    t.mail.fail = true;
    const failed = await send('sumi@correo.example');
    expect(failed).toContain('No se pudo enviar el correo.');
    expect(failed).toContain(link);
    expect(await send('nada')).toContain('Escribe un correo válido.');
    await withAccount();
    expect(await send('nayra@correo.example')).toContain('Ese correo ya lo usa la cuenta de Nayra.');
    expect(t.mail.sent).toHaveLength(1);
  });

  it('never sends a link that is not the current invite of that player', async () => {
    const [sumico, other] = [add('Sumico'), add('Otro')];
    const [, , token] = linkIn(await (await t.post(`${url(sumico.id)}/invitar`, {}, cookie)).text())!;
    const res = await t.post(`${url(other.id)}/invitar/correo`, { token: token!, email: 'x@correo.example' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Ese enlace ya no sirve.');
    expect(t.mail.sent).toHaveLength(0);
  });

  it('renews and cancels the invite; nobody with an account is invited', async () => {
    const sumico = add('Sumico');
    const first = linkIn(await (await t.post(`${url(sumico.id)}/invitar`, {}, cookie)).text())![2]!;
    const second = linkIn(await (await t.post(`${url(sumico.id)}/invitar`, {}, cookie)).text())![2]!;
    expect(t.repo.findPlayerInvite(tokenHash(first))).toBeUndefined();
    expect(t.repo.findPlayerInvite(tokenHash(second))).toBeDefined();
    const res = await t.post(`${url(sumico.id)}/invitar/anular`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Invitación anulada.');
    expect(get(sumico.id)?.account).toBe('sin');
    const nayra = await withAccount();
    const refused = await t.post(`${url(nayra.id)}/invitar`, {}, cookie);
    expect(await flashText(t, refused, cookie)).toContain('ya tiene cuenta');
    expect(t.repo.getPlayerInvite(nayra.id)).toBeUndefined();
  });

  it('changes the email at once, unverified, closing the sessions', async () => {
    const nayra = await withAccount();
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
    const nayra = await withAccount();
    await withAccount('Rexo', { accountId: 7 });
    for (const [email, message] of [['x', 'Escribe un correo válido.'], ['nayra@correo.example', 'Ese ya es su correo.'], ['rexo@correo.example', 'Ese correo ya lo usa la cuenta de Rexo.']] as const) {
      const res = await t.post(`${url(nayra.id)}/correo`, { email }, cookie);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(message);
    }
    expect(t.repo.getPlayerAccount(nayra.id)?.email).toBe('nayra@correo.example');
  });

  it('blocks, closing the sessions, and unblocks', async () => {
    const nayra = await withAccount();
    await t.enter('nayra@correo.example');
    const res = await t.post(`${url(nayra.id)}/bloquear`, {}, cookie);
    expect(res.status).toBe(303);
    expect(t.repo.getPoolPlayer(nayra.id)?.blocked).toBe(true);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM player_sessions').get()).toEqual({ n: 0 });
    expect(await page(url(nayra.id))).toContain('<b>Cuenta bloqueada.</b> Nayra no puede entrar hasta que la desbloquees.');
    await t.post(`${url(nayra.id)}/desbloquear`, {}, cookie);
    expect(get(nayra.id)?.blocked).toBe(false);
  });

  it('has nothing to block or change without an account', async () => {
    const sumico = add('Sumico');
    for (const action of ['bloquear', 'correo']) {
      const res = await t.post(`${url(sumico.id)}/${action}`, { email: 'a@b.co' }, cookie);
      expect(await flashText(t, res, cookie)).toContain('no tiene cuenta');
    }
  });
});

describe('delete (S2)', () => {
  it('deletes a player and its roles', async () => {
    const player = add('Vonn', { roles: [1, 4] });
    expect(await page(url(player.id))).toContain('Vonn no tiene pagos ni equipo. Se borran sus datos y sus roles.');
    const res = await t.post(`${url(player.id)}/eliminar`, {}, cookie);
    expect([res.status, res.headers.get('location')]).toEqual([303, '/admin/jugadores']);
    expect(get(player.id)).toBeUndefined();
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM pool_roles').get()).toEqual({ n: 0 });
  });

  it('offers blocking instead while there are payments or a team, and refuses the delete', async () => {
    const tournament = openTournament(t.repo);
    setUpMethods(t.repo);
    const nayra = await withAccount();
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
    const nayra = await withAccount();
    expect(submitRegistration(t.repo, free.id, nayra.id, null, new Date()).ok).toBe(true);
    const html = (await page(url(nayra.id))).replace(/<[^>]+>/g, '');
    expect(html).toContain('Su solicitud para Copa Libre está por revisar.');
    expect(html).not.toContain('0.00');
  });
});
