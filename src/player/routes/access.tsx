import type { Context } from 'hono';
import { Hono } from 'hono';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { maskEmail, parseCode, parseEmail, parseNewPassword, resendWait } from '../../domain/accounts.js';
import { parseAccountId } from '../../domain/pool.js';
import { readBody, str, type Body } from '../../admin/form.js';
import { currentAdmin, signInAdmin } from '../../admin/session.js';
import { checkUsername } from '../../admin/validate.js';
import { clientKey } from '../../security.js';
import {
  askDota,
  DOTA_CORROBORATED,
  DOTA_TAKEN,
  EMAIL_TAKEN,
  finishWithCode,
  inviteOf,
  parseOwnDotaId,
  parseOwnMmr,
  playerWithDotaId,
  profileOf,
  resetPassword,
  type ActivationPayload,
  type SignupPayload,
} from '../../services/accounts.js';
import { helpLink } from '../../services/help-contact.js';
import { openTournaments, tournamentCard, type TournamentCard } from '../../services/tournament-card.js';
import { tokenHash } from '../../auth/player-session.js';
import { utcToZoned } from '../../format/timezone.js';
import { OwnJoinBlock } from '../../public/registration.js';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { setFlash, takeFlash } from '../flash.js';
import { anotherCodeFor, deliver, newCodeFor, sendAnotherCode, sendNewCode } from '../mail.js';
import { cancelVerification, currentPlayer, endPlayerSession, forgetCode, registrationId, rememberCode, startPlayerSession, tournamentSlug, verificationOf } from '../session.js';
import {
  ActivatePage,
  AlreadyRegisteredPage,
  AskPage,
  CodePage,
  ExpiredInvitePage,
  ForgotPage,
  LoginPage,
  NoMailPage,
  ReadyPage,
  ResetPage,
  SignupPage,
  type ActivationField,
  type FieldErrors,
  type HalfDone,
  type SignupField,
  withDestination,
} from '../views/access.js';

// Verified against when the email is unknown, so both failure paths cost the same.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password'));

const TOO_MANY = 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
/** Passwords are never trimmed. */
const secret = (body: Body, key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '');

/** Sign-up, sign-in, email codes, activation and recovery: everything a visitor without a session can open. */
export function accessRoutes(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  const { repo, limits, now } = deps;
  const address = (c: Context) => clientKey(c, deps.config.trustProxy);

  /** The tournament shown beside the form: the one the visitor came for, or the first with registrations open. */
  const cardFor = (slug: string): TournamentCard | undefined => {
    const chosen = slug ? repo.getTournamentBySlug(slug) : undefined;
    return chosen && chosen.registration !== 'sin' && !chosen.archivedAt ? tournamentCard(repo, chosen, now()) : openTournaments(repo, now())[0];
  };
  /** Where a player goes once signed in: the registration or the tournament they came for, or the panel. */
  const homeFor = (slug: string, registration = ''): string => {
    // Its own page says when it is not theirs.
    if (registration) return `/cuenta/inscripciones/${registration}`;
    const chosen = slug ? repo.getTournamentBySlug(slug) : undefined;
    return chosen && chosen.registration !== 'sin' && !chosen.archivedAt ? `/cuenta/torneos/${chosen.slug}/inscribirme` : '/cuenta';
  };
  const emailTaken = (torneo: string) => (
    <>
      {EMAIL_TAKEN} <a href={torneo ? `/cuenta/entrar?torneo=${torneo}` : '/cuenta/entrar'}>Entra</a> o <a href={torneo ? `/cuenta/recuperar?torneo=${torneo}` : '/cuenta/recuperar'}>recupera tu contraseña</a>.
    </>
  );

  // ---------- Sign up ----------
  app.get('/crear', (c) => {
    const torneo = tournamentSlug(c.req.query('torneo'));
    if (currentPlayer(c, deps)) return c.redirect(homeFor(torneo), 303);
    if (!deps.mailer) return c.html(<NoMailPage title="Crea tu cuenta" card={cardFor(torneo)} />);
    return c.html(<SignupPage card={cardFor(torneo)} flash={takeFlash(c)} torneo={torneo} cuts={repo.listMedalCuts()} />);
  });

  app.post('/crear', async (c) => {
    const body = await readBody(c);
    const torneo = tournamentSlug(str(body, 'torneo'));
    const card = cardFor(torneo);
    if (!deps.mailer) return c.html(<NoMailPage title="Crea tu cuenta" card={card} />, 503);
    const values = { email: str(body, 'email'), dota: str(body, 'dota'), nick: str(body, 'nick').slice(0, 40), mmr: str(body, 'mmr') };
    const cuts = repo.listMedalCuts();
    // Back from «Ese ID ya está registrado»: what was typed stays, except the password and the ID to correct.
    if (str(body, 'corregir') === '1') return c.html(<SignupPage card={card} torneo={torneo} values={{ ...values, dota: '' }} cuts={cuts} />);

    const email = parseEmail(values.email);
    const dota = parseOwnDotaId(values.dota);
    const mmr = parseOwnMmr(values.mmr);
    const password = parseNewPassword(secret(body, 'pass'));
    const errors: FieldErrors<SignupField> = {};
    if (!email.ok) errors.email = email.error;
    if (!dota.ok) errors.dota = dota.error;
    if (!mmr.ok) errors.mmr = mmr.error;
    if (!password.ok) errors.pass = password.error;
    if (!email.ok || !dota.ok || !mmr.ok || !password.ok) return c.html(<SignupPage card={card} torneo={torneo} values={values} errors={errors} cuts={cuts} />, 400);

    if (!limits.codes.consume(address(c))) return c.html(<SignupPage card={card} torneo={torneo} values={values} cuts={cuts} alert={TOO_MANY} />, 429);
    if (repo.getPlayerAccountByEmail(email.value)) {
      return c.html(<SignupPage card={card} torneo={torneo} values={values} errors={{ email: emailTaken(torneo) }} cuts={cuts} />, 409);
    }
    if (playerWithDotaId(repo, dota.value)) {
      const message = `Hola, quiero activar mi cuenta de Torneos Dota. Mi ID de Dota es ${dota.value}.`;
      return c.html(<AlreadyRegisteredPage card={card} torneo={torneo} values={values} message={message} help={helpLink(repo, message)} />, 409);
    }
    const answer = await askDota(deps.dota, dota.value);
    const name = (answer.ok ? answer.summary.nick : null) ?? values.nick;
    if (name === '') {
      // Dota gave no nickname: the player writes it. The first time it is a question, not a mistake.
      const asked = body.nick !== undefined && str(body, 'sin_apodo') === '1';
      const problem = answer.ok || answer.reason === 'down' ? 'down' : 'missing';
      return c.html(<SignupPage card={card} torneo={torneo} values={values} errors={asked ? { nick: 'Escribe tu apodo de Dota.' } : {}} problem={problem} cuts={cuts} />, 400);
    }
    const payload: SignupPayload = { name, accountId: dota.value, mmr: mmr.value, passwordHash: await hashPassword(password.value), profile: profileOf(answer) };
    const sent = await sendNewCode(deps, address(c), { purpose: 'signup', email: email.value, playerId: null, payload: { ...payload, torneo } });
    if (!sent.ok) return c.html(<SignupPage card={card} torneo={torneo} values={values} cuts={cuts} alert={sent.error} />, 503);
    rememberCode(c, deps, sent.value);
    return c.redirect('/cuenta/codigo', 303);
  });

  app.get('/dota/:id', async (c) => {
    const id = parseAccountId(c.req.param('id'));
    if (!id.ok || id.value === null) return c.json({ nick: null, reason: 'missing' }, 400);
    if (!limits.lookup.consume(address(c))) return c.json({ nick: null, reason: 'down' }, 429);
    const answer = await askDota(deps.dota, id.value);
    return c.json(answer.ok ? { nick: answer.summary.nick, reason: 'down' } : { nick: null, reason: answer.reason });
  });

  app.get('/lista', (c) => {
    if (!currentPlayer(c, deps)) return c.redirect('/cuenta/entrar', 303);
    const torneo = tournamentSlug(c.req.query('torneo'));
    const card = cardFor(torneo);
    return c.html(<ReadyPage card={card} torneo={card?.status === 'abierta' && homeFor(torneo) !== '/cuenta' ? torneo : ''} />);
  });

  // ---------- Email code ----------
  /** The slug typed at sign-up travels with the code, so the visitor ends where they wanted to go. */
  const slugOf = (payload: string): string => tournamentSlug((JSON.parse(payload) as { torneo?: string }).torneo);
  const registrationOf = (payload: string): string => registrationId((JSON.parse(payload) as { inscripcion?: string }).inscripcion);
  const codePage = (c: Context, over: { error?: string; emailError?: string } = {}) => {
    const pending = verificationOf(c, deps)?.pending;
    if (!pending) return c.redirect('/cuenta/entrar', 303);
    if (pending.purpose === 'reset') return c.redirect('/cuenta/restablecer', 303);
    const status = over.error || over.emailError ? 400 : 200;
    return c.html(<CodePage card={cardFor(slugOf(pending.payload))} flash={takeFlash(c)} pending={pending} wait={resendWait(pending.sentAt, now())} {...over} />, status);
  };

  app.get('/codigo', (c) => codePage(c));

  app.post('/codigo', async (c) => {
    const { token, pending } = verificationOf(c, deps) ?? {};
    if (!token || !pending || pending.purpose === 'reset') return codePage(c);
    const code = parseCode(str(await readBody(c), 'code'));
    if (!code.ok) return codePage(c, { error: code.error });
    const done = finishWithCode(repo, token, code.value, now());
    if (!done.ok) {
      if (!done.ended) return codePage(c, { error: done.error });
      forgetCode(c);
      setFlash(c, 'error', done.error);
      return c.redirect(pending.purpose === 'signup' ? '/cuenta/crear' : '/cuenta/entrar', 303);
    }
    forgetCode(c);
    const torneo = slugOf(done.pending.payload);
    if (done.pending.purpose === 'email') {
      // Its player is signed in already: only the address changed.
      setFlash(c, 'ok', `Tu correo ahora es ${done.pending.email}.`);
      return c.redirect('/cuenta/ficha', 303);
    }
    startPlayerSession(c, deps, done.playerId);
    if (done.pending.purpose === 'signup') return c.redirect(torneo ? `/cuenta/lista?torneo=${torneo}` : '/cuenta/lista', 303);
    if (done.pending.purpose === 'activate') setFlash(c, 'ok', 'Tu cuenta está activa. Ya puedes inscribirte.');
    return c.redirect(homeFor(torneo, registrationOf(done.pending.payload)), 303);
  });

  app.post('/codigo/reenviar', async (c) => {
    const verification = verificationOf(c, deps);
    if (!verification) return c.redirect('/cuenta/entrar', 303);
    const { pending } = verification;
    const back = pending.purpose === 'reset' ? '/cuenta/restablecer' : '/cuenta/codigo';
    if (!limits.codes.consume(address(c))) setFlash(c, 'error', TOO_MANY);
    else if (pending.purpose === 'reset') {
      const again = anotherCodeFor(deps, address(c), verification);
      if (!again.ok) setFlash(c, 'error', again.error);
      else {
        // Not awaited, like the first one: how long it takes must not tell whether the address has an account.
        if (pending.playerId !== null && deps.mailer) void deliver(deps, pending.email, 'reset', again.value.code);
        setFlash(c, 'ok', 'Listo. Usa el código más reciente: el anterior ya no sirve.');
      }
    } else {
      const sent = await sendAnotherCode(deps, address(c), verification);
      setFlash(c, sent.ok ? 'ok' : 'error', sent.ok ? `Enviamos un código nuevo a ${pending.purpose === 'login' ? maskEmail(sent.value) : sent.value}.` : sent.error);
    }
    return c.redirect(back, 303);
  });

  app.post('/codigo/correo', async (c) => {
    const verification = verificationOf(c, deps);
    // An address an admin wrote is not the visitor's to change, and a reset never shows whose it is.
    if (!verification || verification.pending.purpose === 'reset' || verification.pending.purpose === 'login') return codePage(c);
    // Asked for with the current password: another address needs it again.
    if (verification.pending.purpose === 'email') return c.redirect('/cuenta/ficha', 303);
    const email = parseEmail(str(await readBody(c), 'email'));
    if (!email.ok) return codePage(c, { emailError: email.error });
    // Counted before looking the address up: the answer tells whether it has an account.
    if (!limits.codes.consume(address(c))) return codePage(c, { emailError: TOO_MANY });
    if (repo.getPlayerAccountByEmail(email.value)) return codePage(c, { emailError: EMAIL_TAKEN });
    const sent = await sendAnotherCode(deps, address(c), verification, email.value);
    if (!sent.ok) return codePage(c, { emailError: sent.error });
    return c.redirect('/cuenta/codigo', 303);
  });

  // ---------- Sign in and out ----------
  /** What the public page asks (account.js). Always an answer, and never a word about an admin's session. */
  app.get('/yo', (c) => {
    const player = currentPlayer(c, deps);
    if (!player) return c.json({ name: null, join: null });
    const tournament = repo.getTournamentBySlug(tournamentSlug(c.req.query('torneo')));
    const registration = tournament && !tournament.archivedAt ? repo.getLiveRegistration(tournament.id, player.id) : undefined;
    if (!tournament || !registration) return c.json({ name: player.name, join: null });
    // The dates are news only until the first day of play is over.
    const today = utcToZoned(now().toISOString(), tournament.timezone).date;
    const begun = repo.listScheduleDays(tournament.id).some((day) => day.date < today);
    const dates = begun ? null : tournamentCard(repo, tournament, now()).dates;
    return c.json({ name: player.name, join: String(<OwnJoinBlock registration={registration} dates={dates} />) });
  });

  const halfDone = (c: Context): HalfDone => {
    const pending = verificationOf(c, deps)?.pending;
    // It may have been finished in another browser.
    return { code: pending?.purpose === 'signup' && !repo.getPlayerAccountByEmail(pending.email), admin: currentAdmin(c, deps) !== undefined };
  };

  /** Asked to whoever wants to register and has not signed in. Only for a tournament that takes registrations now. */
  app.get('/tienes-cuenta', (c) => {
    const torneo = tournamentSlug(c.req.query('torneo'));
    if (currentPlayer(c, deps)) return c.redirect(homeFor(torneo), 303);
    const chosen = torneo ? repo.getTournamentBySlug(torneo) : undefined;
    if (!chosen) return c.redirect('/cuenta/entrar', 303);
    const card = tournamentCard(repo, chosen, now());
    return card.status === 'abierta' && !chosen.archivedAt ? c.html(<AskPage card={card} flash={takeFlash(c)} torneo={torneo} halfDone={halfDone(c)} />) : c.redirect(`/cuenta/entrar?torneo=${torneo}`, 303);
  });

  app.get('/entrar', (c) => {
    const torneo = tournamentSlug(c.req.query('torneo'));
    const inscripcion = registrationId(c.req.query('inscripcion'));
    if (currentPlayer(c, deps)) return c.redirect(homeFor(torneo, inscripcion), 303);
    return c.html(<LoginPage card={cardFor(torneo)} flash={takeFlash(c)} torneo={torneo} inscripcion={inscripcion} halfDone={halfDone(c)} />);
  });

  app.post('/entrar', async (c) => {
    const body = await readBody(c);
    const torneo = tournamentSlug(str(body, 'torneo'));
    const inscripcion = registrationId(str(body, 'inscripcion'));
    const typed = str(body, 'email');
    const password = secret(body, 'pass');
    const page = { card: cardFor(torneo), torneo, inscripcion, email: typed, halfDone: halfDone(c) };
    // An admin's username never holds «@» (checkUsername) and an email always does: what was typed tells whose account it is.
    const isAdmin = !typed.includes('@') && checkUsername(typed).ok;
    const email = parseEmail(typed);
    if (!(email.ok || isAdmin) || password === '') {
      const wrong = email.ok || isAdmin ? {} : { email: typed === '' ? 'Escribe tu correo o tu usuario.' : typed.includes('@') ? email.error : 'Escribe tu correo completo, con «@».' };
      return c.html(<LoginPage {...page} errors={{ ...wrong, ...(password === '' ? { pass: 'Escribe tu contraseña.' } : {}) }} />, 400);
    }
    if (!email.ok) {
      const result = await signInAdmin(c, deps, limits.admin, typed, password);
      if (result === 'ok') return c.redirect('/admin', 303);
      return result === 'wait' ? c.html(<LoginPage {...page} problem="wait" />, 429) : c.html(<LoginPage {...page} problem="wrongUser" />, 401);
    }
    // Counted before the slow hash check, so parallel guesses cannot all slip past the limit.
    if (!limits.login.consume(address(c)) || !limits.loginEmail.consume(email.value)) return c.html(<LoginPage {...page} problem="wait" />, 429);
    const account = repo.getPlayerAccountByEmail(email.value);
    const valid = await verifyPassword(password, account?.passwordHash ?? (await getDummyHash()));
    if (!account || !valid) return c.html(<LoginPage {...page} problem="wrong" />, 401);
    if (account.blockedAt) return c.html(<LoginPage {...page} problem="blocked" />, 403);
    limits.login.reset(address(c));
    limits.loginEmail.reset(email.value);
    if (!account.emailVerifiedAt) {
      const sent = await sendNewCode(deps, address(c), { purpose: 'login', email: account.email, playerId: account.playerId, payload: { torneo, inscripcion } });
      if (!sent.ok) return c.html(<LoginPage {...page} alert={sent.error} />, 503);
      rememberCode(c, deps, sent.value);
      return c.redirect('/cuenta/codigo', 303);
    }
    startPlayerSession(c, deps, account.playerId);
    return c.redirect(homeFor(torneo, inscripcion), 303);
  });

  app.post('/salir', (c) => {
    endPlayerSession(c, deps);
    cancelVerification(c, deps);
    return c.redirect('/cuenta/entrar', 303);
  });

  // ---------- Forgotten password ----------
  app.get('/recuperar', (c) => {
    if (!deps.mailer) return c.html(<NoMailPage title="Recupera tu contraseña" card={cardFor('')} />);
    return c.html(<ForgotPage card={cardFor('')} flash={takeFlash(c)} torneo={tournamentSlug(c.req.query('torneo'))} inscripcion={registrationId(c.req.query('inscripcion'))} />);
  });

  app.post('/recuperar', async (c) => {
    if (!deps.mailer) return c.html(<NoMailPage title="Recupera tu contraseña" card={cardFor('')} />, 503);
    const body = await readBody(c);
    const typed = str(body, 'email');
    const destination = { torneo: tournamentSlug(str(body, 'torneo')), inscripcion: registrationId(str(body, 'inscripcion')) };
    const page = { card: cardFor(''), email: typed, ...destination };
    const email = parseEmail(typed);
    if (!email.ok) return c.html(<ForgotPage {...page} error={email.error} />, 400);
    // Asked again in the same minute: the code already sent is the one to use.
    const asked = verificationOf(c, deps)?.pending;
    if (asked?.purpose === 'reset' && asked.email === email.value && resendWait(asked.sentAt, now()) > 0) return c.redirect('/cuenta/restablecer', 303);
    if (!limits.codes.consume(address(c))) return c.html(<ForgotPage {...page} alert={TOO_MANY} />, 429);
    const account = repo.getPlayerAccountByEmail(email.value);
    const playerId = account && !account.blockedAt ? account.playerId : null;
    // An unknown address goes through the same steps, except that nothing is sent.
    const issued = newCodeFor(deps, address(c), { purpose: 'reset', email: email.value, playerId, payload: destination });
    if (!issued.ok) return c.html(<ForgotPage {...page} alert={issued.error} />, 429);
    if (playerId !== null) void deliver(deps, email.value, 'reset', issued.value.code);
    rememberCode(c, deps, issued.value.token);
    return c.redirect('/cuenta/restablecer', 303);
  });

  const resetPage = (c: Context, errors: FieldErrors<'code' | 'pass'> = {}, status: 400 | 429 = 400) => {
    const pending = verificationOf(c, deps)?.pending;
    if (pending?.purpose !== 'reset') return c.redirect('/cuenta/recuperar', 303);
    return c.html(<ResetPage card={cardFor('')} flash={takeFlash(c)} pending={pending} wait={resendWait(pending.sentAt, now())} errors={errors} />, Object.keys(errors).length > 0 ? status : 200);
  };
  app.get('/restablecer', (c) => resetPage(c));

  app.post('/restablecer', async (c) => {
    const { token, pending } = verificationOf(c, deps) ?? {};
    if (!token || pending?.purpose !== 'reset') return resetPage(c);
    const body = await readBody(c);
    const code = parseCode(str(body, 'code'));
    const password = parseNewPassword(secret(body, 'pass'));
    if (!code.ok || !password.ok) return resetPage(c, { ...(code.ok ? {} : { code: code.error }), ...(password.ok ? {} : { pass: password.error }) });
    // Counted before the slow hash, apart from the sign-ins: who ran out of those comes here next.
    const tries = `reset ${address(c)}`;
    if (!limits.login.consume(tries)) return resetPage(c, { code: TOO_MANY }, 429);
    const done = resetPassword(repo, token, code.value, await hashPassword(password.value), now());
    if (!done.ok) return resetPage(c, { code: done.error });
    forgetCode(c);
    endPlayerSession(c, deps);
    // Whoever was guessing the old password must not keep the owner of the new one out.
    limits.login.reset(tries);
    limits.login.reset(address(c));
    limits.loginEmail.reset(pending.email);
    setFlash(c, 'ok', 'Contraseña guardada. Ya puedes entrar con ella.');
    return c.redirect(withDestination('/cuenta/entrar', slugOf(pending.payload), registrationOf(pending.payload)), 303);
  });

  // ---------- Activation link ----------
  const expired = (c: Context) => {
    const message = 'Hola, mi enlace de activación de Torneos Dota ya no sirve. ¿Me envías uno nuevo?';
    return c.html(<ExpiredInvitePage card={cardFor('')} message={message} help={helpLink(repo, message)} />, 410);
  };

  app.get('/activar/:token', (c) => {
    const invite = inviteOf(repo, c.req.param('token'));
    const player = invite && repo.getPoolPlayer(invite.playerId);
    if (!player) return expired(c);
    if (!deps.mailer) return c.html(<NoMailPage title="Activa tu cuenta" card={cardFor('')} />);
    return c.html(<ActivatePage card={cardFor('')} player={player} cuts={repo.listMedalCuts()} />);
  });

  app.post('/activar/:token', async (c) => {
    const invite = inviteOf(repo, c.req.param('token'));
    const player = invite && repo.getPoolPlayer(invite.playerId);
    if (!player) return expired(c);
    const body = await readBody(c);
    const values = { email: str(body, 'email'), dota: str(body, 'dota'), mmr: str(body, 'mmr') };
    const page = { card: cardFor(''), player, values, cuts: repo.listMedalCuts() };
    const email = parseEmail(values.email);
    const dota = parseOwnDotaId(values.dota);
    // The MMR is only asked when the old record has none.
    const mmr = player.mmr === null ? parseOwnMmr(values.mmr) : null;
    const password = parseNewPassword(secret(body, 'pass'));
    const errors: FieldErrors<ActivationField> = {};
    if (!email.ok) errors.email = email.error;
    // Counted before looking the address up: the answer tells whether it has an account.
    else if (!limits.codes.consume(address(c))) return c.html(<ActivatePage {...page} alert={TOO_MANY} />, 429);
    else if (repo.getPlayerAccountByEmail(email.value)) errors.email = EMAIL_TAKEN;
    if (!dota.ok) errors.dota = dota.error;
    else {
      const owner = playerWithDotaId(repo, dota.value);
      if (owner && owner.id !== player.id) errors.dota = DOTA_TAKEN;
      else if (player.checkedAt && player.accountId !== dota.value) errors.dota = DOTA_CORROBORATED;
    }
    if (mmr && !mmr.ok) errors.mmr = mmr.error;
    if (!password.ok) errors.pass = password.error;
    if (!email.ok || !dota.ok || !password.ok || Object.keys(errors).length > 0) return c.html(<ActivatePage {...page} errors={errors} />, 400);
    const payload: ActivationPayload = {
      inviteHash: tokenHash(c.req.param('token')),
      accountId: dota.value,
      mmr: mmr?.ok ? mmr.value : null,
      passwordHash: await hashPassword(password.value),
      profile: profileOf(await askDota(deps.dota, dota.value)),
    };
    const sent = await sendNewCode(deps, address(c), { purpose: 'activate', email: email.value, playerId: player.id, payload: { ...payload } });
    if (!sent.ok) return c.html(<ActivatePage {...page} alert={sent.error} />, 503);
    rememberCode(c, deps, sent.value);
    return c.redirect('/cuenta/codigo', 303);
  });

  return app;
}
