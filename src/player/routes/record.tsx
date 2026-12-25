import type { Context } from 'hono';
import { Hono } from 'hono';
import { readBody, str, type Body } from '../../admin/form.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { parseEmail, parseNewPassword } from '../../domain/accounts.js';
import { medalForMmr } from '../../domain/pool.js';
import { clientKey } from '../../security.js';
import { askDota, DOTA_TAKEN, EMAIL_TAKEN, parseOwnDotaId, playerWithDotaId, profileOf } from '../../services/accounts.js';
import { helpLink } from '../../services/help-contact.js';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { setFlash, takeFlash } from '../flash.js';
import { sendNewCode } from '../mail.js';
import { rememberCode, startPlayerSession } from '../session.js';
import { RecordPage, type RecordErrors } from '../views/record.js';

const TOO_MANY = 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
const CHECKED = 'Tu ID ya está corroborado: solo lo cambia el organizador.';
/** Passwords are never trimmed. */
const secret = (body: Body, key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '');

/** The player's record: what the organizer decides, and the little the player may change. */
export function recordRoutes(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  const { repo, limits, now } = deps;

  const recordPage = (
    c: Context<PlayerEnv>,
    over: { errors?: RecordErrors; dota?: string; email?: string; status?: 400 | 409 | 429 | 503 } = {},
  ) => {
    const player = c.get('player');
    const help = helpLink(repo, `Hola, soy ${player.name} y quiero corregir un dato de mi ficha.${player.accountId ? ` Mi ID de Dota es ${player.accountId}.` : ''}`);
    return c.html(
      <RecordPage
        player={player}
        flash={takeFlash(c)}
        medal={medalForMmr(player.mmr, repo.listMedalCuts())}
        region={repo.listPoolRegions().find((region) => region.code === player.region)?.label}
        help={help}
        dota={over.dota ?? String(player.accountId ?? '')}
        email={over.email}
        errors={over.errors}
      />,
      over.status ?? 200,
    );
  };

  app.get('/ficha', (c) => recordPage(c));

  app.post('/ficha/dota', async (c) => {
    const typed = str(await readBody(c), 'dota').slice(0, 20);
    const dota = parseOwnDotaId(typed);
    const wrong = (error: string) => recordPage(c, { errors: { dota: error }, dota: typed, status: 400 });
    if (!dota.ok) return wrong(typed.trim() === '' ? 'Escribe tu ID de Dota. Es obligatorio y solo lleva números.' : dota.error);
    const { id } = c.get('player');
    const unchanged = c.get('player').accountId === dota.value;
    // Asked before reading the record again: an admin may corroborate it while Dota answers.
    const answer = unchanged ? null : await askDota(deps.dota, dota.value);
    const player = repo.getPoolPlayer(id)!;
    if (player.checkedAt) {
      setFlash(c, 'error', CHECKED);
      return c.redirect('/cuenta/ficha', 303);
    }
    const owner = playerWithDotaId(repo, dota.value);
    if (owner && owner.id !== id) return wrong(DOTA_TAKEN);
    if (answer) {
      const { name, region, status, notes, roles, mmr } = player;
      repo.updatePoolPlayer(id, { name, region, status, notes, roles, mmr, accountId: dota.value });
      // The nickname and medal of the previous ID say nothing about this one.
      const profile = profileOf(answer);
      repo.syncPoolPlayer(id, {
        dotaNick: profile?.nick ?? null,
        apiRankTier: profile?.rankTier ?? null,
        apiLeaderboardRank: profile?.leaderboardRank ?? null,
        apiSyncedAt: now().toISOString(),
      });
    }
    setFlash(c, 'ok', 'Cambios guardados');
    return c.redirect('/cuenta/ficha', 303);
  });

  app.post('/ficha/correo', async (c) => {
    const player = c.get('player');
    const typed = str(await readBody(c), 'email').slice(0, 254);
    const wrong = (error: string, status: 400 | 409 | 429 | 503 = 400) => recordPage(c, { errors: { email: error }, email: typed, status });
    const email = parseEmail(typed);
    if (!email.ok) return wrong(email.error);
    if (email.value === player.email) return wrong('Ese ya es tu correo.');
    const visitor = clientKey(c, deps.config.trustProxy);
    if (!limits.codes.consume(visitor)) return wrong(TOO_MANY, 429);
    if (repo.getPlayerAccountByEmail(email.value)) return wrong(EMAIL_TAKEN);
    const sent = await sendNewCode(deps, visitor, { purpose: 'email', email: email.value, playerId: player.id });
    if (!sent.ok) return wrong(sent.error, 503);
    rememberCode(c, deps, sent.value);
    return c.redirect('/cuenta/codigo', 303);
  });

  app.post('/ficha/contrasena', async (c) => {
    const player = c.get('player');
    const body = await readBody(c);
    const current = secret(body, 'current');
    const password = parseNewPassword(secret(body, 'pass'));
    const errors: RecordErrors = {};
    if (current === '') errors.current = 'Escribe tu contraseña actual.';
    if (!password.ok) errors.pass = password.error;
    if (current === '' || !password.ok) return recordPage(c, { errors, status: 400 });
    // Counted before the slow hash check, like signing in: a stolen session cannot guess it at leisure.
    const account = repo.getPlayerAccount(player.id)!;
    if (!limits.login.consume(clientKey(c, deps.config.trustProxy)) || !limits.loginEmail.consume(account.email)) {
      return recordPage(c, { errors: { current: TOO_MANY }, status: 429 });
    }
    if (!(await verifyPassword(current, account.passwordHash))) return recordPage(c, { errors: { current: 'Esa no es tu contraseña actual.' }, status: 400 });
    // Signs every device out, this one included: it gets a new session.
    repo.setPlayerPassword(player.id, await hashPassword(password.value));
    startPlayerSession(c, deps, player.id);
    setFlash(c, 'ok', 'Contraseña cambiada');
    return c.redirect('/cuenta/ficha', 303);
  });

  return app;
}
