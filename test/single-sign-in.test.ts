import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD } from './helpers/app.js';
import { cookiesOf, makePlayerApp, PLAYER_PASSWORD, type PlayerApp } from './helpers/player.js';
import { openTournament } from './helpers/registrations.js';

// One door for players and admins: «Mi cuenta» and the single «Entrar» (S10).

let t: PlayerApp;
beforeEach(async () => {
  t = await makePlayerApp();
});
afterEach(() => t.db.close());

const enter = (user: string, pass: string, more: Record<string, string> = {}, cookie?: string) => t.post('/cuenta/entrar', { email: user, pass, ...more }, cookie);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('an admin at the players\' door', () => {
  it('enters with the username, in any case, and lands in the administration', async () => {
    for (const typed of ['admin', ' Admin ']) {
      const res = await enter(typed, PASSWORD);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/admin');
      const cookie = cookiesOf(res);
      expect(cookie).toMatch(/^sid=/);
      expect((await t.get('/admin/torneos', cookie)).status).toBe(200);
    }
  });

  it('goes to the administration even when the door was opened from a tournament', async () => {
    openTournament(t.repo);
    expect((await enter('admin', PASSWORD, { torneo: 'relampago-enero' })).headers.get('location')).toBe('/admin');
  });

  it('gets the same answer for a wrong password and an unknown username', async () => {
    const tries = [await enter('admin', 'otra-clave'), await enter('nadie', 'otra-clave')];
    const pages = await Promise.all(tries.map(async (res) => (await res.text()).replace(/value="[^"]*"/g, '')));
    expect(tries.map((res) => res.status)).toEqual([401, 401]);
    expect(pages[0]).toBe(pages[1]);
    expect(text(pages[0]!)).toContain('Datos incorrectos Revisa tu usuario y las mayúsculas de la contraseña. Si juegas, entra con tu correo.');
    expect(tries[0]!.headers.getSetCookie().join()).not.toContain('sid=');
  });

  it('has the same tries as at /admin/login, not five more', async () => {
    for (let i = 0; i < 3; i += 1) await enter('admin', 'mala');
    for (let i = 0; i < 2; i += 1) await t.post('/admin/login', { username: 'admin', password: 'mala' });
    const here = await enter('admin', PASSWORD);
    expect(here.status).toBe(429);
    expect(await here.text()).toContain('Demasiados intentos');
    expect((await t.post('/admin/login', { username: 'admin', password: PASSWORD })).status).toBe(429);
  });

  it('gets the tries back after entering, at both doors', async () => {
    for (let i = 0; i < 4; i += 1) await enter('admin', 'mala');
    expect((await enter('admin', PASSWORD)).status).toBe(303);
    for (let i = 0; i < 4; i += 1) expect((await t.post('/admin/login', { username: 'admin', password: 'mala' })).status).toBe(303);
    expect((await enter('admin', PASSWORD)).status).toBe(303);
  });

  it('does not spend the tries of a player at the same address', async () => {
    const { email } = await t.addPlayer();
    for (let i = 0; i < 6; i += 1) await enter('admin', 'mala');
    expect((await enter(email, PLAYER_PASSWORD)).headers.get('location')).toBe('/cuenta');
  });

  it('is not kept out by the mistakes of a player at the same address', async () => {
    const { email } = await t.addPlayer();
    for (let i = 0; i < 6; i += 1) await enter(email, 'mala');
    expect((await enter('admin', PASSWORD)).headers.get('location')).toBe('/admin');
  });
});

describe('the form', () => {
  it('has one field for the email or the username', async () => {
    const page = await (await t.get('/cuenta/entrar')).text();
    expect(page).toContain('<label for="email">Correo o usuario</label>');
    expect(text(page)).toContain('Si juegas, tu correo. Si administras los torneos, tu usuario.');
    // An email input would refuse a username before sending it.
    expect(page).toMatch(/<input id="email" name="email"(?=[^>]*type="text")(?=[^>]*inputmode="email")(?=[^>]*autocomplete="username")/);
  });

  it.each([
    ['', 'Escribe tu correo o tu usuario.'],
    ['nayra@correo', 'Escribe un correo válido.'],
    ['nayra correo.example', 'Escribe tu correo completo, con «@».'],
  ])('says what is wrong with «%s»', async (typed, message) => {
    const res = await enter(typed, 'radiant2027');
    expect(res.status).toBe(400);
    expect(text(await res.text())).toContain(message);
  });

  it('tells an admin without a password who can help', async () => {
    expect(text(await (await t.get('/cuenta/recuperar')).text())).toContain('Si administras los torneos, pide a otro administrador que te cree un usuario nuevo.');
  });
});

describe('«Mi cuenta»', () => {
  const both = async () => {
    const { email } = await t.addPlayer();
    return `${await t.enter(email)}; ${await t.login()}`;
  };

  it('opens the panel of whoever is signed in', async () => {
    expect((await t.get('/cuenta')).headers.get('location')).toBe('/cuenta/entrar');
    expect((await t.get('/cuenta', await t.login())).headers.get('location')).toBe('/admin');
    const { email } = await t.addPlayer();
    const panel = await (await t.get('/cuenta', await t.enter(email))).text();
    expect(panel).toContain('Hola, Nayra');
    expect(panel).not.toContain('Administración');
  });

  it('shows the way to the administration to a player who also manages, on every screen of the panel', async () => {
    const cookie = await both();
    for (const path of ['/cuenta', '/cuenta/pagos', '/cuenta/ficha']) {
      expect(await (await t.get(path, cookie)).text()).toMatch(/<a class="pt-admin" href="\/admin">[\s\S]*?Administración/);
    }
  });

  it('closes each session on its own', async () => {
    const cookie = await both();
    await t.post('/cuenta/salir', {}, cookie);
    expect((await t.get('/cuenta', cookie)).headers.get('location')).toBe('/admin');
    await t.post('/admin/logout', {}, cookie);
    expect((await t.get('/cuenta', cookie)).headers.get('location')).toBe('/cuenta/entrar');
  });

  it('keeps the players\' screens and their form open to an admin who also plays', async () => {
    const admin = await t.login();
    expect((await t.get('/cuenta/pagos', admin)).headers.get('location')).toBe('/cuenta/entrar');
    expect((await t.get('/cuenta/entrar', admin)).status).toBe(200);
    const { email } = await t.addPlayer();
    expect((await enter(email, PLAYER_PASSWORD, {}, admin)).headers.get('location')).toBe('/cuenta');
  });
});

describe('Entrar, for whoever left something half done', () => {
  it('takes back to the code a sign-up that is waiting for it', async () => {
    openTournament(t.repo);
    t.dota.answers.set(123456789, { nick: 'Nayra' });
    const res = await t.post('/cuenta/crear', { email: 'nayra@correo.example', dota: '123456789', nick: '', mmr: '4310', roles: '2', pass: 'radiant2027', torneo: 'relampago-enero' });
    expect(res.headers.get('location')).toBe('/cuenta/codigo');
    const cookie = res.headers.getSetCookie().map((raw) => raw.split(';')[0]).join('; ');
    for (const path of ['/cuenta/entrar', '/cuenta/tienes-cuenta?torneo=relampago-enero']) {
      const page = await (await t.get(path, cookie)).text();
      expect(text(page)).toContain('Te falta escribir tu código');
      expect(page).toContain('<a href="/cuenta/codigo">');
      expect(await (await t.get(path)).text()).not.toContain('Te falta escribir tu código');
    }
  });

  it('keeps saying it after a wrong try, which is when it explains the most', async () => {
    t.dota.answers.set(123456789, { nick: 'Nayra' });
    const form = { email: 'nayra@correo.example', dota: '123456789', nick: '', mmr: '4310', roles: '2', pass: 'radiant2027' };
    const waiting = (await t.post('/cuenta/crear', form)).headers.getSetCookie().map((raw) => raw.split(';')[0]).join('; ');
    for (const pass of ['radiant2027', '']) expect(text(await (await enter(form.email, pass, {}, waiting)).text())).toContain('Te falta escribir tu código');
    const admin = await t.login();
    expect(text(await (await enter(form.email, 'mala', {}, admin)).text())).toContain('Estás dentro como administrador');
  });

  it('forgets a sign-up that was finished in another browser', async () => {
    t.dota.answers.set(123456789, { nick: 'Nayra' });
    const form = { email: 'nayra@correo.example', dota: '123456789', nick: '', mmr: '4310', roles: '2', pass: 'radiant2027' };
    const waiting = (await t.post('/cuenta/crear', form)).headers.getSetCookie().map((raw) => raw.split(';')[0]).join('; ');
    await t.addPlayer({ email: form.email });
    expect(text(await (await t.get('/cuenta/entrar', waiting)).text())).not.toContain('Te falta escribir tu código');
  });

  it('tells an admin that this is the players\' door, and how to go back', async () => {
    const page = await (await t.get('/cuenta/entrar', await t.login())).text();
    expect(text(page)).toContain('Estás dentro como administrador');
    expect(page).toContain('<a href="/admin">');
    expect(await (await t.get('/cuenta/entrar')).text()).not.toContain('Estás dentro como administrador');
  });

  it('is reachable from the administration, for an organizer who also plays', async () => {
    expect(await (await t.get('/admin/cuenta', await t.login())).text()).toContain('<a href="/cuenta/entrar">Abrir mi panel de jugador</a>');
  });
});
