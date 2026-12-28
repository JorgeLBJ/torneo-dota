import type { Context } from 'hono';
import { Hono } from 'hono';
import { readBody, str, strList, type Body } from '../../admin/form.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { parseEmail, parseNewPassword } from '../../domain/accounts.js';
import { medalForMmr, normalizeRoles, rolesProblem } from '../../domain/pool.js';
import { clientKey } from '../../security.js';
import { askDota, DOTA_TAKEN, EMAIL_TAKEN, parseOwnDotaId, playerWithDotaId, profileOf } from '../../services/accounts.js';
import { helpLink } from '../../services/help-contact.js';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { setFlash, takeFlash } from '../flash.js';
import { sendNewCode } from '../mail.js';
import { rememberCode, startPlayerSession } from '../session.js';
import { RecordPage, type RecordErrors } from '../views/record.js';

const TOO_MANY = 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
const NO_CURRENT = 'Escribe tu contraseña actual.';
const CHECKED = 'Tu ID ya está corroborado: solo lo cambia el organizador.';
/** Passwords are never trimmed. */
const secret = (body: Body, key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '');

/** The player's record: what the organizer decides, and what the player may change. */
export function recordRoutes(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  const { repo, events, limits, now } = deps;

  const recordPage = (
    c: Context<PlayerEnv>,
    over: { errors?: RecordErrors; dota?: string; choices?: { roles: number[]; region: string }; email?: string; status?: 400 | 409 | 429 | 503 } = {},
  ) => {
    const player = c.get('player');
    const help = helpLink(repo, `Hola, soy ${player.name} y quiero corregir un dato de mi ficha.${player.accountId ? ` Mi ID de Dota es ${player.accountId}.` : ''}`);
    return c.html(
      <RecordPage
        player={player}
        flash={takeFlash(c)}
        medal={medalForMmr(player.mmr, repo.listMedalCuts())}
        regions={repo.listPoolRegions()}
        choices={over.choices ?? { roles: player.roles, region: player.region ?? '' }}
        help={help}
        dota={over.dota ?? String(player.accountId ?? '')}
        email={over.email}
        errors={over.errors}
      />,
      over.status ?? 200,
    );
  };

  app.get('/ficha', (c) => recordPage(c));

  app.post('/ficha/roles', async (c) => {
    const body = await readBody(c);
    const choices = { roles: normalizeRoles(strList(body, 'roles')), region: str(body, 'region') };
    const errors: RecordErrors = {};
    const wrongRoles = rolesProblem(choices.roles);
    if (wrongRoles) errors.roles = wrongRoles;
    if (!repo.listPoolRegions().some((region) => region.code === choices.region)) errors.region = 'Elige tu región de la lista.';
    if (errors.roles || errors.region) return recordPage(c, { errors, choices, status: 400 });
    const player = repo.getPoolPlayer(c.get('player').id)!;
    repo.updatePoolPlayer(player.id, { ...player, ...choices });
    // The public page of a tournament lists both.
    events.registrationsChanged();
    setFlash(c, 'ok', 'Roles y región guardados');
    return c.redirect('/cuenta/ficha', 303);
  });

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
      const { name, region, notes, roles, mmr } = player;
      repo.updatePoolPlayer(id, { name, region, notes, roles, mmr, accountId: dota.value });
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

  /**
   * Whether the current password was typed right; if not, what to answer. Counted before the slow hash check, with the
   * very limits of signing in: a stolen session cannot guess it at leisure.
   */
  const checkCurrent = async (c: Context<PlayerEnv>, typed: string): Promise<{ error: string; status: 400 | 429 } | null> => {
    const account = repo.getPlayerAccount(c.get('player').id)!;
    const visitor = clientKey(c, deps.config.trustProxy);
    if (!limits.login.consume(visitor) || !limits.loginEmail.consume(account.email)) return { error: TOO_MANY, status: 429 };
    if (!(await verifyPassword(typed, account.passwordHash))) return { error: 'Esa no es tu contraseña actual.', status: 400 };
    limits.login.reset(visitor);
    limits.loginEmail.reset(account.email);
    return null;
  };

  // The email is the login and recovers the password: whoever finds a session open must not take the account with it.
  app.post('/ficha/correo', async (c) => {
    const player = c.get('player');
    const body = await readBody(c);
    const typed = str(body, 'email').slice(0, 254);
    const current = secret(body, 'mailPass');
    const wrong = (error: string, status: 400 | 409 | 429 | 503 = 400) => recordPage(c, { errors: { email: error }, email: typed, status });
    const email = parseEmail(typed);
    const errors: RecordErrors = {};
    if (!email.ok) errors.email = email.error;
    else if (email.value === player.email) errors.email = 'Ese ya es tu correo.';
    if (current === '') errors.mailPass = NO_CURRENT;
    if (!email.ok || errors.email || errors.mailPass) return recordPage(c, { errors, email: typed, status: 400 });
    const refused = await checkCurrent(c, current);
    if (refused) return recordPage(c, { errors: { mailPass: refused.error }, email: typed, status: refused.status });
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
    if (current === '') errors.current = NO_CURRENT;
    if (!password.ok) errors.pass = password.error;
    if (current === '' || !password.ok) return recordPage(c, { errors, status: 400 });
    const refused = await checkCurrent(c, current);
    if (refused) return recordPage(c, { errors: { current: refused.error }, status: refused.status });
    // Signs every device out, this one included: it gets a new session.
    repo.setPlayerPassword(player.id, await hashPassword(password.value));
    startPlayerSession(c, deps, player.id);
    setFlash(c, 'ok', 'Contraseña cambiada');
    return c.redirect('/cuenta/ficha', 303);
  });

  return app;
}
