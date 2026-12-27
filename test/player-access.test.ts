import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueCode } from '../src/auth/email-code.js';
import { newToken, tokenHash } from '../src/auth/player-session.js';
import { CODES_PER_EMAIL, CODES_PER_VISITOR } from '../src/domain/accounts.js';
import { cookiesOf, makePlayerApp, PLAYER_PASSWORD, type PlayerApp } from './helpers/player.js';
import { confirmRegistration } from '../src/services/registrations.js';
import { finish, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: PlayerApp;
const MINUTE = 60_000;
const form = (over: Record<string, string> = {}) => ({ email: 'nayra@correo.example', dota: '123456789', mmr: '4310', pass: PLAYER_PASSWORD, ...over });

beforeEach(async () => {
  t = await makePlayerApp();
  t.dota.answers.set(123456789, { nick: 'Nayra', rankTier: 63 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  t.db.close();
});

/** Fills in the sign-up form and returns the cookies that hold the pending code. */
async function signUp(over: Record<string, string> = {}): Promise<string> {
  const res = await t.post('/cuenta/crear', form(over));
  expect([res.status, res.headers.get('location')]).toEqual([303, '/cuenta/codigo']);
  return cookiesOf(res);
}
const verify = (cookie: string, code: string) => t.post('/cuenta/codigo', { code }, cookie);

describe('creating an account', () => {
  it('creates the player only when the code is right, with the nickname of Dota and the MMR marked as theirs', async () => {
    const cookie = await signUp({ email: ' Nayra@Correo.Example ' });
    expect(t.repo.listPoolPlayers()).toEqual([]);
    expect(await (await t.get('/cuenta/codigo', cookie)).text()).toContain('nayra@correo.example');
    const wrong = await verify(cookie, t.mail.codeFor('nayra@correo.example') === '000000' ? '111111' : '000000');
    expect(wrong.status).toBe(400);
    expect(await wrong.text()).toContain('Ese código no es correcto o ya venció. Te quedan 4 intentos.');
    expect(t.repo.listPoolPlayers()).toEqual([]);

    const done = await verify(cookie, t.mail.codeFor('nayra@correo.example'));
    expect(done.headers.get('location')).toBe('/cuenta/lista');
    expect(t.repo.listPoolPlayers()).toMatchObject([
      { name: 'Nayra', region: 'PE', mmr: 4310, mmrDeclared: true, accountId: 123456789, dotaNick: 'Nayra', apiRankTier: 63, checkedAt: null, account: 'con', email: 'nayra@correo.example', emailVerified: true },
    ]);
    const signedIn = cookiesOf(done, cookie);
    expect(await (await t.get('/cuenta/lista', signedIn)).text()).toContain('Tu correo está verificado');
    expect(await (await t.get('/cuenta', signedIn)).text()).toContain('Hola, Nayra');
    // The code was used up.
    expect((await verify(cookie, t.mail.codeFor('nayra@correo.example'))).headers.get('location')).toBe('/cuenta/entrar');
    expect(t.repo.listPoolPlayers()).toHaveLength(1);
  });

  it('asks for the four fields and says what is wrong in each', async () => {
    const res = await t.post('/cuenta/crear', { email: 'nayra', dota: '12A45', mmr: '', pass: 'corta' });
    const html = await res.text();
    expect(res.status).toBe(400);
    for (const text of ['Revisa 4 datos para crear tu cuenta', 'Escribe un correo válido.', 'El ID de Dota solo lleva números. Cópialo sin letras.', 'Escribe tu MMR. Si todavía no tienes, escribe 0.', 'Escribe una contraseña de 8 caracteres o más.']) expect(html).toContain(text);
    expect(html).toContain('value="12A45"');
    expect(html).not.toContain('value="corta"');
    expect(await (await t.post('/cuenta/crear', form({ dota: '' }))).text()).toContain('Escribe tu ID de Dota. Sin él no puedes crear tu cuenta.');
    expect(await (await t.post('/cuenta/crear', form({ mmr: '20001' }))).text()).toContain('entre 0 y 20000');
    expect(t.mail.sent).toEqual([]);
  });

  it('takes 0 as an MMR', async () => {
    const cookie = await signUp({ mmr: '0' });
    await verify(cookie, t.mail.codeFor('nayra@correo.example'));
    expect(t.repo.listPoolPlayers()[0]!.mmr).toBe(0);
  });

  it('asks for the nickname when Dota does not answer, and goes on with it', async () => {
    t.dota.answers.set(123456789, 'unavailable');
    const first = await t.post('/cuenta/crear', form());
    expect(await first.text()).toContain('Dota no responde ahora.');
    const empty = await t.post('/cuenta/crear', form({ sin_apodo: '1', nick: ' ' }));
    expect(await empty.text()).toContain('Escribe tu apodo de Dota.');
    const cookie = await signUp({ sin_apodo: '1', nick: 'Nay' });
    await verify(cookie, t.mail.codeFor('nayra@correo.example'));
    expect(t.repo.listPoolPlayers()).toMatchObject([{ name: 'Nay', dotaNick: null }]);
  });

  it('never blocks an ID Dota does not know, and trusts its nickname over the one typed', async () => {
    t.dota.answers.delete(123456789);
    expect(await (await t.post('/cuenta/crear', form())).text()).toContain('Dota no encuentra ese ID.');
    t.dota.answers.set(123456789, { nick: 'Nayra' });
    const cookie = await signUp({ nick: 'Otra' });
    await verify(cookie, t.mail.codeFor('nayra@correo.example'));
    expect(t.repo.listPoolPlayers()[0]!.name).toBe('Nayra');
  });

  it('sends whoever is already registered to sign in, recover or ask for the link', async () => {
    await t.addPlayer({ accountId: 55 });
    t.repo.createPoolPlayer({ name: 'Papuchini', region: 'PE', mmr: 5000, accountId: 77, status: 'confirmado', notes: null, roles: [] });
    const taken = await t.post('/cuenta/crear', form());
    expect(taken.status).toBe(409);
    expect(await taken.text()).toMatch(/Ese correo ya tiene una cuenta\..*recupera tu contraseña/s);
    const known = await t.post('/cuenta/crear', form({ email: 'otro@correo.example', dota: '77' }));
    const html = await known.text();
    expect(html).toContain('Ese ID de Dota ya está registrado');
    // Nothing about whose it is, and no WhatsApp button without a number.
    expect(html).not.toContain('Papuchini');
    expect(html).not.toContain('wa.me');
    t.repo.setHelpWhatsapp('+51 900 000 001');
    expect(await (await t.post('/cuenta/crear', form({ email: 'otro@correo.example', dota: '77' }))).text()).toContain('https://wa.me/51900000001?text=Hola%2C%20quiero%20activar');
    expect(t.mail.sent).toEqual([]);
  });

  it('refuses to finish when somebody took the ID meanwhile', async () => {
    const cookie = await signUp();
    t.repo.createPoolPlayer({ name: 'Rexo', region: 'PE', mmr: 5000, accountId: 123456789, status: 'confirmado', notes: null, roles: [] });
    const res = await verify(cookie, t.mail.codeFor('nayra@correo.example'));
    expect(res.headers.get('location')).toBe('/cuenta/crear');
    expect(await (await t.get('/cuenta/crear', cookiesOf(res, cookie))).text()).toContain('Ese ID de Dota ya está en otra cuenta.');
    expect(t.repo.getPlayerAccountByEmail('nayra@correo.example')).toBeUndefined();
  });

  it('corrects the address without starting over, and sends another code after a minute', async () => {
    const cookie = await signUp({ email: 'nayr@correo.example' });
    const old = t.mail.codeFor('nayr@correo.example');
    expect((await t.post('/cuenta/codigo/correo', { email: 'nayra' }, cookie)).status).toBe(400);
    expect((await t.post('/cuenta/codigo/correo', { email: 'nayra@correo.example' }, cookie)).status).toBe(303);
    const early = await t.post('/cuenta/codigo/reenviar', {}, cookie);
    expect(await (await t.get('/cuenta/codigo', cookiesOf(early, cookie))).text()).toContain('Podrás pedir otro código en 60 segundos.');
    t.wait(MINUTE);
    await t.post('/cuenta/codigo/reenviar', {}, cookie);
    expect(t.mail.sent.map((message) => message.to)).toEqual(['nayr@correo.example', 'nayra@correo.example', 'nayra@correo.example']);
    if (old !== t.mail.codeFor('nayra@correo.example')) expect((await verify(cookie, old)).status).toBe(400);
    expect((await verify(cookie, t.mail.codeFor('nayra@correo.example'))).status).toBe(303);
    expect(t.repo.listPoolPlayers()[0]!.email).toBe('nayra@correo.example');
  });

  it('says so when the email could not leave', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    t.mail.fail = true;
    const res = await t.post('/cuenta/crear', form());
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('No pudimos enviar el correo.');
  });

  it('tells the nickname while the ID is typed, a limited number of times', async () => {
    expect(await (await t.get('/cuenta/dota/123456789')).json()).toEqual({ nick: 'Nayra', reason: 'down' });
    expect(await (await t.get('/cuenta/dota/999')).json()).toEqual({ nick: null, reason: 'missing' });
    for (let i = 0; i < 18; i += 1) await t.get('/cuenta/dota/999');
    expect((await t.get('/cuenta/dota/999')).status).toBe(429);
  });

  it('comes back to the tournament the visitor had chosen', async () => {
    const tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago' });
    t.repo.updateTournament(tournament.id, { registration: 'abierta', feePen: 3000, feeEur: 800 });
    const door = await t.get('/cuenta/torneos/relampago/inscribirme');
    expect(door.headers.get('location')).toBe('/cuenta/tienes-cuenta?torneo=relampago');
    const page = await (await t.get('/cuenta/crear?torneo=relampago')).text();
    expect(page).toContain('S/ 30.00 o 8.00 € por jugador');
    const done = await verify(await signUp({ torneo: 'relampago' }), t.mail.codeFor('nayra@correo.example'));
    expect(done.headers.get('location')).toBe('/cuenta/lista?torneo=relampago');
    expect(await (await t.get('/cuenta/lista?torneo=relampago', cookiesOf(done))).text()).toContain('Inscribirme en Relámpago');
  });
});

describe('signing in', () => {
  it('enters with the email in any case, and leaves', async () => {
    await t.addPlayer();
    const cookie = await t.enter('NAYRA@correo.example');
    expect((await t.get('/cuenta', cookie)).status).toBe(200);
    expect((await t.get('/cuenta/entrar', cookie)).headers.get('location')).toBe('/cuenta');
    await t.post('/cuenta/salir', {}, cookie);
    expect((await t.get('/cuenta', cookie)).headers.get('location')).toBe('/cuenta/entrar');
  });

  it('gives the same answer for a wrong password and an unknown email, and stops guessing', async () => {
    await t.addPlayer();
    const tries = [];
    for (const email of ['nayra@correo.example', 'nadie@correo.example']) tries.push(await t.post('/cuenta/entrar', { email, pass: 'radiant2072' }));
    const pages = await Promise.all(tries.map(async (res) => (await res.text()).replace(/value="[^"]*"/g, '')));
    expect(tries.map((res) => res.status)).toEqual([401, 401]);
    expect(pages[0]).toBe(pages[1]);
    expect(pages[0]).toContain('Datos incorrectos');
    for (let i = 0; i < 3; i += 1) await t.post('/cuenta/entrar', { email: 'nayra@correo.example', pass: 'x' });
    const stopped = await t.post('/cuenta/entrar', { email: 'nayra@correo.example', pass: PLAYER_PASSWORD });
    expect(stopped.status).toBe(429);
    expect(await stopped.text()).toContain('Demasiados intentos');
  });

  it('keeps a blocked player out and says why only to who knows the password', async () => {
    const { id, email } = await t.addPlayer();
    const cookie = await t.enter(email);
    t.repo.setPlayerBlocked(id, true);
    expect((await t.get('/cuenta', cookie)).status).toBe(303);
    expect(await (await t.post('/cuenta/entrar', { email, pass: 'otra-clave' })).text()).toContain('Datos incorrectos');
    expect(await (await t.post('/cuenta/entrar', { email, pass: PLAYER_PASSWORD })).text()).toContain('Tu cuenta está bloqueada');
  });

  it('proves an address an admin changed before letting the player in', async () => {
    const { id } = await t.addPlayer();
    t.repo.setPlayerEmail(id, 'nueva@correo.example', false);
    const res = await t.post('/cuenta/entrar', { email: 'nueva@correo.example', pass: PLAYER_PASSWORD });
    expect(res.headers.get('location')).toBe('/cuenta/codigo');
    const cookie = cookiesOf(res);
    expect(cookie).not.toContain('psid');
    const page = await (await t.get('/cuenta/codigo', cookie)).text();
    expect(page).toContain('Tu correo todavía no está verificado');
    expect(page).toContain('n•••a@correo.example');
    // Only the admin chose that address: it cannot be swapped here.
    await t.post('/cuenta/codigo/correo', { email: 'ajeno@correo.example' }, cookie);
    expect(t.mail.sent.map((message) => message.to)).toEqual(['nueva@correo.example']);
    const done = await verify(cookie, t.mail.codeFor('nueva@correo.example'));
    expect(done.headers.get('location')).toBe('/cuenta');
    expect(t.repo.getPlayerAccount(id)!.emailVerifiedAt).not.toBeNull();
  });

  it('goes on to the registration an email linked to', async () => {
    const { id } = await t.addPlayer();
    const door = await t.get('/cuenta/inscripciones/12');
    expect(door.headers.get('location')).toBe('/cuenta/entrar?inscripcion=12');
    expect(await (await t.get('/cuenta/entrar?inscripcion=12')).text()).toContain('<input type="hidden" name="inscripcion" value="12"/>');
    // Kept after a mistake.
    const wrong = await t.post('/cuenta/entrar', { email: 'nayra@correo.example', pass: 'otra', inscripcion: '12' });
    expect(await wrong.text()).toContain('name="inscripcion" value="12"');
    const done = await t.post('/cuenta/entrar', { email: 'nayra@correo.example', pass: PLAYER_PASSWORD, inscripcion: '12' });
    expect(done.headers.get('location')).toBe('/cuenta/inscripciones/12');
    expect((await t.get('/cuenta/entrar?inscripcion=12', cookiesOf(done))).headers.get('location')).toBe('/cuenta/inscripciones/12');
    // Also through the code of an address an admin changed.
    t.repo.setPlayerEmail(id, 'nueva@correo.example', false);
    const asked = await t.post('/cuenta/entrar', { email: 'nueva@correo.example', pass: PLAYER_PASSWORD, inscripcion: '12' });
    expect((await verify(cookiesOf(asked), t.mail.codeFor('nueva@correo.example'))).headers.get('location')).toBe('/cuenta/inscripciones/12');
    // Never anywhere else.
    const forged = await t.post('/cuenta/entrar', { email: 'nueva@correo.example', pass: PLAYER_PASSWORD, inscripcion: '//otro.example' });
    expect(forged.headers.get('location')).toBe('/cuenta');
  });

  it('still goes there after recovering the password on the way', async () => {
    await t.addPlayer();
    openTournament(t.repo);
    const wanted = 'torneo=relampago-enero&inscripcion=12';
    expect(await (await t.get(`/cuenta/entrar?${wanted}`)).text()).toContain('href="/cuenta/recuperar?torneo=relampago-enero&amp;inscripcion=12"');
    const door = await (await t.get(`/cuenta/recuperar?${wanted}`)).text();
    expect(door).toContain('name="torneo" value="relampago-enero"');
    expect(door).toContain('name="inscripcion" value="12"');
    // Kept after a mistake.
    expect(await (await t.post('/cuenta/recuperar', { email: 'x', torneo: 'relampago-enero', inscripcion: '12' })).text()).toContain('name="inscripcion" value="12"');
    const asked = await t.post('/cuenta/recuperar', { email: 'nayra@correo.example', torneo: 'relampago-enero', inscripcion: '12' });
    const done = await t.post('/cuenta/restablecer', { code: t.mail.codeFor('nayra@correo.example'), pass: 'otra-clave-2027' }, cookiesOf(asked));
    expect(done.headers.get('location')).toBe(`/cuenta/entrar?${wanted}`);
    // Without a destination nothing is added.
    t.wait(61_000);
    const plain = await t.post('/cuenta/recuperar', { email: 'nayra@correo.example' });
    expect((await t.post('/cuenta/restablecer', { code: t.mail.codeFor('nayra@correo.example'), pass: 'otra-clave-2028' }, cookiesOf(plain))).headers.get('location')).toBe('/cuenta/entrar');
  });

  it('offers the tournament of a new account only while it takes registrations', async () => {
    const { email } = await t.addPlayer();
    const cookie = await t.enter(email);
    const tour = openTournament(t.repo);
    setUpMethods(t.repo);
    const ready = async () => (await t.get('/cuenta/lista?torneo=relampago-enero', cookie)).text();
    expect(await ready()).toContain('Inscribirme en Relámpago Enero');
    expect(await ready()).toContain('ya puedes inscribirte y pagar');
    // Nor does it take choosing one: any that is open will do.
    const chosenNone = async () => (await t.get('/cuenta/lista', cookie)).text();
    expect(await chosenNone()).toContain('ya puedes inscribirte y pagar');
    finish(t.repo, tour);
    expect(await chosenNone()).not.toContain('ya puedes inscribirte y pagar');
    expect(await ready()).not.toContain('Inscribirme en');
    expect(await ready()).not.toContain('ya puedes inscribirte y pagar');
    expect(await ready()).toContain('Ver torneos abiertos');
  });

  it('is private: no cache, no frames, no index, and only from this site', async () => {
    const res = await t.get('/cuenta/entrar');
    expect(Object.fromEntries(['cache-control', 'x-frame-options', 'x-robots-tag', 'referrer-policy'].map((name) => [name, res.headers.get(name)]))).toEqual({
      'cache-control': 'private, no-store',
      'x-frame-options': 'DENY',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'same-origin',
    });
    const foreign = await t.send('POST', '/cuenta/entrar', { form: { email: 'a@b.example', pass: 'x' }, headers: { origin: 'https://otro.example' } });
    expect(foreign.status).toBe(403);
    // A player's cookie opens nothing of the panel.
    await t.addPlayer();
    expect((await t.get('/admin/torneos', await t.enter('nayra@correo.example'))).headers.get('location')).toBe('/admin/login');
  });
});

describe('a forgotten password', () => {
  it('sets a new one, signs every device out and stops the old password', async () => {
    const { email } = await t.addPlayer();
    const device = await t.enter(email);
    const asked = await t.post('/cuenta/recuperar', { email });
    expect(asked.headers.get('location')).toBe('/cuenta/restablecer');
    const cookie = cookiesOf(asked);
    const short = await t.post('/cuenta/restablecer', { code: t.mail.codeFor(email), pass: 'corta' }, cookie);
    expect(await short.text()).toContain('Escribe una contraseña de 8 caracteres o más.');
    const done = await t.post('/cuenta/restablecer', { code: t.mail.codeFor(email), pass: 'direwins2027' }, cookie);
    expect(done.headers.get('location')).toBe('/cuenta/entrar');
    expect((await t.get('/cuenta', device)).status).toBe(303);
    expect((await t.post('/cuenta/entrar', { email, pass: PLAYER_PASSWORD })).status).toBe(401);
    expect((await t.get('/cuenta', await t.enter(email, 'direwins2027'))).status).toBe(200);
  });

  it('looks the same for an address without an account, and sends nothing to it', async () => {
    const { email } = await t.addPlayer();
    const pages = [];
    for (const address of [email, 'nilsa@correo.example']) {
      const res = await t.post('/cuenta/recuperar', { email: address });
      expect([res.status, res.headers.get('location')]).toEqual([303, '/cuenta/restablecer']);
      const cookie = cookiesOf(res);
      pages.push(await (await t.get('/cuenta/restablecer', cookie)).text());
      if (address !== email) expect(await (await t.post('/cuenta/restablecer', { code: '123456', pass: 'direwins2027' }, cookie)).text()).toContain('Ese código no es correcto o ya venció.');
    }
    expect(pages[0]).toBe(pages[1]);
    expect(t.mail.sent.map((message) => message.to)).toEqual([email]);
  });
});

describe('the activation link', () => {
  const invite = (over: { mmr?: number | null; accountId?: number | null } = {}) => {
    const player = t.repo.createPoolPlayer({ name: 'Papuchini', region: 'PE', mmr: 5000, accountId: null, status: 'confirmado', notes: 'zurdo', roles: [2], ...over });
    const token = newToken();
    t.repo.savePlayerInvite({ playerId: player.id, tokenHash: tokenHash(token), createdBy: 'admin', expiresAt: new Date(t.clock.now.getTime() + 48 * 60 * MINUTE).toISOString() });
    return { id: player.id, url: `/cuenta/activar/${token}` };
  };

  it('gives an old player their account and keeps what the organizer knew', async () => {
    const { id, url } = invite();
    const page = await (await t.get(url)).text();
    expect(page).toContain('Hola, Papuchini');
    expect(page).toContain('Son tres datos');
    expect(page).not.toContain('name="mmr"');
    const res = await t.post(url, form({ email: 'papu@correo.example', mmr: '9999' }));
    expect(res.headers.get('location')).toBe('/cuenta/codigo');
    const done = await verify(cookiesOf(res), t.mail.codeFor('papu@correo.example'));
    expect(done.headers.get('location')).toBe('/cuenta');
    expect(t.repo.getPoolPlayer(id)).toMatchObject({ name: 'Papuchini', mmr: 5000, mmrDeclared: false, notes: 'zurdo', roles: [2], accountId: 123456789, dotaNick: 'Nayra', account: 'con' });
    // Used once.
    expect((await t.get(url)).status).toBe(410);
  });

  it('asks for the MMR only when the record has none, and marks it as the player\'s', async () => {
    const { id, url } = invite({ mmr: null });
    expect(await (await t.post(url, form({ mmr: '' }))).text()).toContain('Escribe tu MMR.');
    const res = await t.post(url, form({ mmr: '3900' }));
    await verify(cookiesOf(res), t.mail.codeFor('nayra@correo.example'));
    expect(t.repo.getPoolPlayer(id)).toMatchObject({ mmr: 3900, mmrDeclared: true });
    expect(t.repo.listMmrHistory(id)).toMatchObject([{ mmr: 3900, origin: 'player' }]);
  });

  it('refuses the ID of somebody else and one the organizer did not corroborate', async () => {
    await t.addPlayer({ accountId: 55 });
    const { id, url } = invite({ accountId: 88 });
    const res = await t.post(url, form({ email: 'nayra@correo.example', dota: '55' }));
    const html = await res.text();
    expect(html).toContain('Ese ID de Dota ya está en otra cuenta. Revísalo o escribe al organizador.');
    expect(html).toContain('Ese correo ya tiene una cuenta.');
    t.repo.setPlayerChecked(id, 'admin');
    expect(await (await t.post(url, form({ email: 'papu@correo.example' }))).text()).toContain('No es el ID que el organizador corroboró.');
    expect((await t.post(url, form({ email: 'papu@correo.example', dota: '88' }))).status).toBe(303);
  });

  it('keeps an ID the organizer corroborated while the code travelled', async () => {
    const { id, url } = invite({ accountId: 88 });
    const res = await t.post(url, form());
    t.repo.setPlayerChecked(id, 'admin');
    const late = await verify(cookiesOf(res), t.mail.codeFor('nayra@correo.example'));
    expect(late.headers.get('location')).toBe('/cuenta/entrar');
    expect(await (await t.get('/cuenta/entrar', cookiesOf(late))).text()).toContain('No es el ID que el organizador corroboró. Revísalo o escríbele.');
    expect(t.repo.getPoolPlayer(id)).toMatchObject({ accountId: 88, checkedBy: 'admin' });
    expect(t.repo.getPlayerAccount(id)).toBeUndefined();
    expect((await t.post(url, form({ dota: '88' }))).status).toBe(303);
  });

  it('stops working after 48 hours, even for a code already asked for', async () => {
    const { id, url } = invite();
    t.wait(48 * 60 * MINUTE - 5 * MINUTE);
    const res = await t.post(url, form());
    t.wait(6 * MINUTE);
    expect((await t.get(url)).status).toBe(410);
    const late = await verify(cookiesOf(res), t.mail.codeFor('nayra@correo.example'));
    expect(late.headers.get('location')).toBe('/cuenta/entrar');
    expect(t.repo.getPlayerAccount(id)).toBeUndefined();
  });
});

describe('without a mailbox', () => {
  it('says accounts are not available yet and still lets players in', async () => {
    const off = await makePlayerApp({ mailer: null });
    expect(await (await off.get('/cuenta/crear')).text()).toContain('Todavía no está disponible');
    expect((await off.post('/cuenta/crear', form())).status).toBe(503);
    expect((await off.post('/cuenta/recuperar', { email: 'nayra@correo.example' })).status).toBe(503);
    const { email } = await off.addPlayer();
    expect((await off.get('/cuenta', await off.enter(email))).status).toBe(200);
    off.db.close();
  });
});

describe('a change of email left unfinished', () => {
  /** Signed in, with the code for the new address already asked for. */
  const changing = async () => {
    const { id, email } = await t.addPlayer();
    const session = await t.enter(email);
    const jar = cookiesOf(await t.post('/cuenta/ficha/correo', { email: 'nueva@correo.example', mailPass: PLAYER_PASSWORD }, session), session);
    return { id, email, jar };
  };

  it('ends when the player signs out', async () => {
    const { id, email, jar } = await changing();
    const out = await t.post('/cuenta/salir', {}, jar);
    expect(cookiesOf(out, jar)).toBe('');
    expect(t.db.prepare('SELECT COUNT(*) FROM email_codes').pluck().get()).toBe(0);
    expect(t.repo.getPoolPlayer(id)!.email).toBe(email);
  });

  it('goes to no other address without the password again', async () => {
    const { id, email, jar } = await changing();
    const page = await (await t.get('/cuenta/codigo', jar)).text();
    expect(page).not.toContain('action="/cuenta/codigo/correo"');
    expect(page).toContain('href="/cuenta/ficha#email"');
    const res = await t.post('/cuenta/codigo/correo', { email: 'mallory@correo.example' }, jar);
    expect([res.status, res.headers.get('location')]).toEqual([303, '/cuenta/ficha']);
    expect(t.mail.sent.map((mail) => mail.to)).toEqual(['nueva@correo.example']);
    expect((await verify(jar, t.mail.codeFor('nueva@correo.example'))).headers.get('location')).toBe('/cuenta/ficha');
    expect([email, t.repo.getPoolPlayer(id)!.email]).toEqual([email, 'nueva@correo.example']);
  });

  it('is of no use to whoever comes next to the same browser', async () => {
    const { id, email } = await t.addPlayer();
    const rexo = await t.addPlayer({ name: 'Rexo' });
    const theirs = await t.enter(rexo.email);
    // The owner's session is gone, but not the cookie of the code: signed out from another device, or expired.
    for (const session of ['', `${theirs}; `]) {
      const attempts: [string, Record<string, string>][] = [['/cuenta/codigo', {}], ['/cuenta/codigo/reenviar', {}], ['/cuenta/codigo/correo', { email: 'mallory@correo.example' }]];
      for (const [path, body] of attempts) {
        t.wait(2 * MINUTE);
        const issued = issueCode(t.repo, { purpose: 'email', email: 'nueva@correo.example', playerId: id }, t.clock.now);
        if (!issued.ok) throw new Error(issued.error);
        const cookie = `${session}pcode=${issued.value.token}`;
        const res = path === '/cuenta/codigo' ? await t.post(path, { code: issued.value.code }, cookie) : await t.post(path, body, cookie);
        expect([path, res.headers.get('location')]).toEqual([path, '/cuenta/entrar']);
        expect((await t.get('/cuenta/codigo', cookie)).headers.get('location')).toBe('/cuenta/entrar');
      }
    }
    expect(t.mail.sent).toEqual([]);
    expect(t.repo.getPoolPlayer(id)!.email).toBe(email);
  });
});

describe('limits a stranger cannot turn against the players', () => {
  it('sends one email to who asks twice in a minute, and never locks them out for insisting', async () => {
    const { email } = await t.addPlayer();
    let cookie = cookiesOf(await t.post('/cuenta/recuperar', { email }));
    for (let i = 0; i < 6; i += 1) {
      const again = await t.post('/cuenta/recuperar', { email }, cookie);
      expect([again.status, again.headers.get('location')]).toEqual([303, '/cuenta/restablecer']);
      await t.post('/cuenta/codigo/reenviar', {}, cookie);
    }
    expect(t.mail.sent).toHaveLength(1);
    t.wait(2 * 60 * MINUTE);
    cookie = cookiesOf(await t.post('/cuenta/recuperar', { email }));
    expect(t.mail.sent).toHaveLength(2);
    expect((await t.post('/cuenta/restablecer', { code: t.mail.codeFor(email), pass: 'direwins2027' }, cookie)).status).toBe(303);
  });

  it('lets a person go back to the address they had corrected, or sign in again from another browser', async () => {
    const cookie = await signUp({ email: 'nayra@correo.example' });
    for (const email of ['nayr@correo.example', 'nayra@correo.example']) expect((await t.post('/cuenta/codigo/correo', { email }, cookie)).status).toBe(303);
    expect((await verify(cookie, t.mail.codeFor('nayra@correo.example'))).headers.get('location')).toBe('/cuenta/lista');

    const { id } = await t.addPlayer({ name: 'Rexo' });
    t.repo.setPlayerEmail(id, 'otro@correo.example', false);
    for (let i = 0; i < 2; i += 1) expect((await t.post('/cuenta/entrar', { email: 'otro@correo.example', pass: PLAYER_PASSWORD })).headers.get('location')).toBe('/cuenta/codigo');
  });

  it('leaves codes for the owner when somebody else spends theirs', async () => {
    t.db.close();
    t = await makePlayerApp({ trustProxy: true });
    const { email } = await t.addPlayer();
    const ask = (ip: string) => t.send('POST', '/cuenta/recuperar', { form: { email }, headers: { 'x-forwarded-for': ip } });
    let last = 303;
    for (let i = 0; i < 12; i += 1) {
      last = (await ask('203.0.113.9')).status;
      t.wait(11 * MINUTE);
    }
    expect(last).toBe(429);
    expect((await ask('198.51.100.7')).status).toBe(303);

    // The same for somebody who has not signed up yet.
    const join = (ip: string, dota: number) => t.send('POST', '/cuenta/crear', { form: form({ email: 'nueva@correo.example', dota: String(dota), nick: 'Nueva' }), headers: { 'x-forwarded-for': ip } });
    for (let i = 0; i < 8; i += 1) last = (await join('203.0.113.10', 700 + i)).status;
    expect(last).toBe(503);
    expect((await join('198.51.100.8', 800)).headers.get('location')).toBe('/cuenta/codigo');
  });

  it('keeps the code already received when another one could not be sent', async () => {
    const cookie = await signUp();
    const code = t.mail.codeFor('nayra@correo.example');
    await verify(cookie, code === '000000' ? '111111' : '000000');
    t.wait(2 * MINUTE);
    t.mail.fail = true;
    await t.post('/cuenta/codigo/reenviar', {}, cookie);
    expect((await t.post('/cuenta/codigo/correo', { email: 'otra@correo.example' }, cookie)).status).toBe(400);
    t.mail.fail = false;
    const page = await (await t.get('/cuenta/codigo', cookie)).text();
    expect(page).toContain('nayra@correo.example');
    // The tries already spent stay spent.
    expect(await (await verify(cookie, code === '000000' ? '111111' : '000000')).text()).toContain('Te quedan 3 intentos.');
    expect((await verify(cookie, code)).headers.get('location')).toBe('/cuenta/lista');
  });

  it('does not spend the codes of the day on emails that could not be sent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    t.db.close();
    t = await makePlayerApp();
    t.dota.answers.set(123456789, { nick: 'Nayra', rankTier: 63 });
    t.mail.fail = true;
    for (let i = 0; i < CODES_PER_EMAIL + 1; i += 1) {
      const res = await t.post('/cuenta/crear', form());
      expect([res.status, (await res.text()).includes('No pudimos enviar el correo')]).toEqual([503, true]);
      vi.advanceTimersByTime(2 * MINUTE);
      t.wait(2 * MINUTE);
    }
    t.mail.fail = false;
    const cookie = await signUp();
    // Neither do the ones asked for again.
    for (let i = 0; i < CODES_PER_EMAIL + 1; i += 1) {
      vi.advanceTimersByTime(2 * MINUTE);
      t.wait(2 * MINUTE);
      t.mail.fail = i < CODES_PER_EMAIL;
      await t.post('/cuenta/codigo/reenviar', {}, cookie);
    }
    expect((await verify(cookie, t.mail.codeFor('nayra@correo.example'))).headers.get('location')).toBe('/cuenta/lista');
    expect(t.mail.sent).toHaveLength(2);
  });

  it('counts the tries of a new password before the slow hash', async () => {
    t.db.close();
    t = await makePlayerApp({ trustProxy: true });
    const { email } = await t.addPlayer();
    const cookie = cookiesOf(await t.post('/cuenta/recuperar', { email }));
    const code = t.mail.codeFor(email);
    const save = (ip: string, typed: string) => t.send('POST', '/cuenta/restablecer', { form: { code: typed, pass: 'direwins2027' }, cookie, headers: { 'x-forwarded-for': ip } });
    const guesses = await Promise.all(Array.from({ length: 8 }, () => save('203.0.113.9', code === '000000' ? '111111' : '000000')));
    expect(guesses.map((res) => res.status).sort()).toEqual([400, 400, 400, 400, 400, 429, 429, 429]);
    const refused = await save('203.0.113.9', code);
    expect([refused.status, (await refused.text()).includes('Demasiados intentos. Espera unos minutos y vuelve a intentarlo.')]).toEqual([429, true]);
  });

  it('never lets one connection spend the codes of everybody', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    t.db.close();
    t = await makePlayerApp({ trustProxy: true });
    const ask = (ip: string, email: string) => t.send('POST', '/cuenta/recuperar', { form: { email }, headers: { 'x-forwarded-for': ip } });
    for (let i = 0; i < CODES_PER_VISITOR; i += 1) {
      expect((await ask('203.0.113.9', `inventado${i}@correo.example`)).status).toBe(303);
      vi.advanceTimersByTime(2 * MINUTE);
    }
    const refused = await ask('203.0.113.9', 'uno-mas@correo.example');
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain('Ya se pidieron muchos códigos desde tu conexión. Vuelve a intentarlo mañana o escribe al organizador.');
    expect((await ask('198.51.100.7', 'uno-mas@correo.example')).status).toBe(303);
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect((await ask('203.0.113.9', 'uno-mas@correo.example')).status).toBe(303);
  });

  it('does not count towards the mailbox what was never sent', async () => {
    const { email } = await t.addPlayer();
    const since = new Date(t.clock.now.getTime() - 60 * MINUTE).toISOString();
    await t.post('/cuenta/recuperar', { email: 'nadie@correo.example' });
    expect([t.repo.countCodeSends(since), t.repo.countCodeSends(since, 'nadie@correo.example')]).toEqual([0, 1]);
    await t.post('/cuenta/recuperar', { email });
    expect(t.repo.countCodeSends(since)).toBe(1);
  });

  it('lets the player in right after a new password, whoever was guessing before', async () => {
    const { email } = await t.addPlayer();
    const asked = await t.post('/cuenta/recuperar', { email });
    for (let i = 0; i < 12; i += 1) await t.post('/cuenta/entrar', { email, pass: 'adivinando' });
    expect((await t.post('/cuenta/entrar', { email, pass: PLAYER_PASSWORD })).status).toBe(429);
    await t.post('/cuenta/restablecer', { code: t.mail.codeFor(email), pass: 'direwins2027' }, cookiesOf(asked));
    expect((await t.post('/cuenta/entrar', { email, pass: 'direwins2027' })).status).toBe(303);
  });

  it('tells whether an address has an account only a limited number of times', async () => {
    const { email } = await t.addPlayer();
    const cookie = await signUp({ email: 'otra@correo.example' });
    const token = newToken();
    const invited = t.repo.createPoolPlayer({ name: 'Papuchini', region: 'PE', mmr: 5000, accountId: null, status: 'confirmado', notes: null, roles: [] });
    t.repo.savePlayerInvite({ playerId: invited.id, tokenHash: tokenHash(token), createdBy: 'admin', expiresAt: new Date(t.clock.now.getTime() + 60 * MINUTE).toISOString() });
    let page = '';
    for (let i = 0; i < 12; i += 1) page = await (await t.post('/cuenta/codigo/correo', { email }, cookie)).text();
    expect(page).toContain('Demasiados intentos.');
    expect(page).not.toContain('Ese correo ya tiene una cuenta');
    const activation = await t.post(`/cuenta/activar/${token}`, form({ email, dota: '999' }));
    expect(activation.status).toBe(429);
    expect(await activation.text()).not.toContain('Ese correo ya tiene una cuenta');
  });
});

describe('the screens of the visitor', () => {
  const card = async () => (await (await t.get('/cuenta/crear?torneo=relampago-enero')).text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('announce the last day to register only while registrations are open', async () => {
    const tour = openTournament(t.repo, { registrationClosesAt: '2027-01-11T05:00:00.000Z' });
    expect(await card()).toContain('inscripciones hasta el 10 de enero.');
    t.repo.updateTournament(tour.id, { registration: 'cerrada' });
    expect(await card()).not.toContain('inscripciones hasta el');
    expect(await card()).toContain('Las inscripciones están cerradas.');
    t.repo.updateTournament(tour.id, { registration: 'abierta', seats: 1 });
    setUpMethods(t.repo);
    confirmRegistration(t.repo, sendPayment(t.repo, tour.id, (await t.addPlayer()).id).id, 'admin', t.clock.now);
    expect(await card()).toContain('Los cupos están completos.');
  });

  it('hide «Mostrar» until the script that makes it work runs', async () => {
    expect(await (await t.get('/cuenta/crear')).text()).toMatch(/class="show-pass"[^>]* hidden/);
    expect(await (await t.get('/assets/portal.js')).text()).toMatch(/\[data-show\][^\n]*hidden = false/);
  });
});
