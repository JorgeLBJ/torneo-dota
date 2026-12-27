import { beforeEach, describe, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.js';

// The admin selector must follow the tournament the organizer is working on, not the one the public site shows:
// opening a global page (Usuarios, Bolsa…) used to jump the selector to the public active tournament.
let t: TestApp;
let cookie: string;
let active: { id: number };
let other: { id: number };

/** The option the selector marks as selected, by its target URL. */
const selectedTournament = async (path: string, cookies: string): Promise<string | null> => {
  const html = await (await t.get(path, cookies)).text();
  return /<option value="\/admin\/t\/(\d+)\/[^"]*" selected/.exec(html)?.[1] ?? null;
};

/** The cookie a tournament page sets, merged into the session cookie like a browser would. */
const visit = async (path: string, cookies: string): Promise<string> => {
  const res = await t.get(path, cookies);
  expect(res.status).toBe(200);
  const set = res.headers.getSetCookie().find((c) => c.startsWith('admin_tid='));
  return set ? `${cookies}; ${set.split(';')[0]}` : cookies;
};

beforeEach(async () => {
  t = await makeApp();
  cookie = await t.login();
  active = t.repo.createTournament({ name: 'Copa Activa', slug: 'copa-activa', qualifiers: 4 });
  t.repo.setActiveTournament(active.id);
  other = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', qualifiers: 4 });
});

describe('the tournament selector on global admin pages', () => {
  it('keeps the tournament the organizer was working on when opening Usuarios, Bolsa or Torneos', async () => {
    const working = await visit(`/admin/t/${other.id}/config`, cookie);
    for (const page of ['/admin/usuarios', '/admin/jugadores', '/admin/torneos']) {
      expect(await selectedTournament(page, working), page).toBe(String(other.id));
    }
  });

  it('falls back to the public active tournament when nothing was opened yet', async () => {
    expect(await selectedTournament('/admin/usuarios', cookie)).toBe(String(active.id));
  });

  it('ignores a remembered tournament that no longer exists', async () => {
    const working = await visit(`/admin/t/${other.id}/config`, cookie);
    t.repo.deleteTournament(other.id);
    expect(await selectedTournament('/admin/usuarios', working)).toBe(String(active.id));
  });
});
