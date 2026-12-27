// Seeding of the playoff after the previa (odd/tasks/previa-draft.md S13, T26): confirming the previa creates the
// teams without letters, the seeding gives each one a letter (wheel or by hand) and confirming it turns the
// tournament into the six-team double elimination.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolPlayer, Tournament } from '../src/db/repository.js';
import { DE_SLOTS, type DeSlotKey } from '../src/domain/double-elimination.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';
import { newPlayer } from './helpers/players.js';

let t: TestApp;
let cookie: string;
let tournament: Tournament;
let url: string;
let seedUrl: string;
let players: PoolPlayer[] = [];

beforeEach(async () => {
  // Pin the draws: 0 always lands on the first team still without a letter.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  t = await makeApp();
  cookie = await t.login();
  tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
  url = `/admin/t/${tournament.id}/previa`;
  seedUrl = `${url}/siembra`;
  players = Array.from({ length: 36 }, (_, index) =>
    newPlayer(t.repo, {
      name: `P${index + 1}`,
      region: 'PE',
      mmr: 3000 + index * 10,
      accountId: null,
      status: 'confirmado',
      notes: null,
      roles: [2],
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  t.db.close();
});

/** A complete previa of `teams` teams: captains P1..Pn, then four picks each. */
const completePrevia = (teams = 6) => {
  t.repo.updateDraftSettings(tournament.id, { teams });
  for (const player of players.slice(0, teams * 5)) t.repo.addDraftParticipant(tournament.id, player.id);
  for (let slot = 1; slot <= teams; slot += 1) t.repo.setDraftCaptain(tournament.id, slot, players[slot - 1]!.id);
  let next = teams;
  for (let slot = 1; slot <= teams; slot += 1) {
    for (let pick = 0; pick < 4; pick += 1) t.repo.addDraftPick(tournament.id, slot, players[next++]!.id);
  }
};
const confirmPrevia = async (teams = 6) => {
  completePrevia(teams);
  return t.post(`${url}/confirmar`, {}, cookie);
};
const seeds = () => t.repo.listDraftSeeds(tournament.id);
const letters = () => Object.fromEntries(seeds().map((seed) => [seed.letter, seed.slot]));
const page = async (path = seedUrl) => (await t.get(path, cookie)).text();
const stored = (key: DeSlotKey) => {
  const slot = DE_SLOTS.find((s) => s.key === key)!;
  return t.repo.listMatches(tournament.id, slot.phase).find((m) => m.matchNumber === slot.matchNumber);
};

describe('confirming the previa opens the seeding (rule 1)', () => {
  it('creates the teams without a letter and no fixture, and redirects to the seeding', async () => {
    const res = await confirmPrevia();
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(seedUrl);
    expect(await flashText(t, res, cookie)).toContain('Previa confirmada');
    const teams = t.repo.listTeams(tournament.id);
    expect(teams.map((team) => team.code)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(teams.every((team) => team.name === 'Team ?')).toBe(true);
    expect(teams.map((team) => team.captain)).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(0);
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
    expect(t.repo.getTournamentById(tournament.id)?.format).toBe('draft_league');
  });

  it('still confirms a previa with a number of teams other than six', async () => {
    const res = await confirmPrevia(5);
    expect(res.headers.get('location')).toBe(seedUrl);
    expect(t.repo.listTeams(tournament.id)).toHaveLength(5);
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
  });

  it('reopens the previa while the seeding is not confirmed: teams, seeds and bracket go', async () => {
    await confirmPrevia();
    await t.post(`${seedUrl}/girar`, {}, cookie);
    expect(seeds()).toHaveLength(1);
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Previa reabierta');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('open');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
    expect(seeds()).toHaveLength(0);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(0);
  });
});

describe('the seeding screen (artboards 01, 03, 04)', () => {
  it('shows the six-team bracket, the free letters, the byes, the unassigned teams and the next-letter shortcut', async () => {
    await confirmPrevia();
    const res = await t.get(seedUrl, cookie);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Siembra del playoff');
    expect(html).toContain('Doble eliminación · 6 equipos');
    expect(html).toContain('Sin lugar');
    expect(html).toContain('Girar la siguiente letra (A)');
    expect(html).toContain('Pasa directo a la ronda 2');
    for (const letter of ['A', 'B', 'C', 'D', 'E', 'F']) expect(html).toContain(`data-seed-letter="${letter}"`);
    for (const captain of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6']) expect(html).toContain(captain);
    expect(html).toContain('Team ?');
    expect(html).toContain('Asignar a mano');
    expect(html).not.toContain('Confirmar siembra y generar llaves');
  });

  it('no longer refuses another number of teams: five teams get the five-team bracket (S14)', async () => {
    await confirmPrevia(5);
    const html = await page();
    expect(html).not.toContain('esta previa tiene');
    expect(html).toContain('Llave de 5 equipos · haz clic en un lugar');
    expect(html).toContain('Girar la siguiente letra (A)');
  });

  it('becomes the seeded bracket with the confirmation once the six letters are filled', async () => {
    await confirmPrevia();
    for (let index = 0; index < 5; index += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
    const html = await page();
    expect(html).toContain('Llave sembrada');
    expect(html).toContain('Confirmar siembra y generar llaves');
    expect(html).toContain('→ Team A');
    expect(html).toContain('→ Team F');
    expect(html).toContain('Quitar');
  });
});

describe('seeding routes (rule 3)', () => {
  it('draws the next free letter among the unassigned teams and answers JSON for the in-place reveal', async () => {
    await confirmPrevia();
    const res = await t.post(`${seedUrl}/girar?json=1`, {}, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, letter: 'A', slot: 1, captain: 'P1', auto: null, complete: false, next: 'B' });
    const second = await (await t.post(`${seedUrl}/girar?json=1`, {}, cookie)).json();
    // Slot 1 already has A: the draw only sees the five teams left, and 0 lands on the first of them.
    expect(second).toMatchObject({ ok: true, letter: 'B', slot: 2, captain: 'P2' });
    expect(letters()).toEqual({ A: 1, B: 2 });
  });

  it('spins for a chosen letter, and the form version redirects back to the seeding with a flash', async () => {
    await confirmPrevia();
    const res = await t.post(`${seedUrl}/girar`, { letra: 'e' }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(seedUrl);
    expect(await flashText(t, res, cookie)).toContain('P1 → lugar E');
    expect(letters()).toEqual({ E: 1 });
  });

  it('assigns by hand and refuses a taken letter, a placed team and an unknown letter in Spanish', async () => {
    await confirmPrevia();
    const ok = await t.post(`${seedUrl}/asignar`, { letra: 'C', slot: '4' }, cookie);
    expect(await flashText(t, ok, cookie)).toContain('P4 → lugar C');
    const taken = await t.post(`${seedUrl}/asignar?json=1`, { letra: 'C', slot: '5' }, cookie);
    expect(taken.status).toBe(400);
    expect(await taken.json()).toEqual({ ok: false, error: 'El lugar C ya tiene equipo: quítalo antes de cambiarlo.' });
    const placed = await t.post(`${seedUrl}/asignar`, { letra: 'D', slot: '4' }, cookie);
    expect(await flashText(t, placed, cookie)).toContain('Ese equipo ya tiene el lugar C.');
    const wrong = await t.post(`${seedUrl}/girar`, { letra: 'Z' }, cookie);
    expect(await flashText(t, wrong, cookie)).toContain('Elige un lugar de la A a la F.');
    expect(letters()).toEqual({ C: 4 });
  });

  it('places the last team by itself when one team and one letter remain', async () => {
    await confirmPrevia();
    for (const [letter, slot] of [['A', 1], ['B', 2], ['C', 3], ['D', 4]] as const) {
      await t.post(`${seedUrl}/asignar`, { letra: letter, slot: String(slot) }, cookie);
    }
    const res = await t.post(`${seedUrl}/asignar?json=1`, { letra: 'F', slot: '6' }, cookie);
    expect(await res.json()).toMatchObject({ ok: true, letter: 'F', slot: 6, auto: { letter: 'E', slot: 5, captain: 'P5' }, complete: true });
    expect(letters()).toEqual({ A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 });
  });

  it('clears a filled letter and refuses an empty one', async () => {
    await confirmPrevia();
    await t.post(`${seedUrl}/girar`, {}, cookie);
    const res = await t.post(`${seedUrl}/quitar`, { letra: 'A' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('P1 vuelve a «Sin lugar»');
    expect(seeds()).toHaveLength(0);
    const again = await t.post(`${seedUrl}/quitar`, { letra: 'A' }, cookie);
    expect(await flashText(t, again, cookie)).toContain('El lugar A ya está libre.');
  });

  it('refuses every seeding change while the previa is open, with the wrong number of teams and once confirmed', async () => {
    completePrevia();
    const open = await t.post(`${seedUrl}/girar?json=1`, {}, cookie);
    expect(open.status).toBe(400);
    expect(await open.json()).toEqual({ ok: false, error: 'Confirma la previa antes de sembrar el playoff.' });
    expect((await t.get(seedUrl, cookie)).headers.get('location')).toBe(url);
    await t.post(`${url}/confirmar`, {}, cookie);
    for (let index = 0; index < 5; index += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
    await t.post(`${seedUrl}/confirmar`, {}, cookie);
    const done = await t.post(`${seedUrl}/quitar?json=1`, { letra: 'A' }, cookie);
    expect(await done.json()).toEqual({ ok: false, error: 'La siembra ya está confirmada: las llaves están generadas.' });
    const reopen = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, reopen, cookie)).toContain('La siembra ya está confirmada');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(6);
  });

  it('seeds a previa of five teams with the letters A–E (S14)', async () => {
    await confirmPrevia(5);
    const res = await t.post(`${seedUrl}/girar?json=1`, {}, cookie);
    expect(await res.json()).toMatchObject({ ok: true, letter: 'A', fate: 'S1 · ronda 1 contra B', next: 'B' });
    const wrong = await t.post(`${seedUrl}/asignar?json=1`, { letra: 'F', slot: '2' }, cookie);
    expect(await wrong.json()).toEqual({ ok: false, error: 'Elige un lugar de la A a la E.' });
    const early = await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(await flashText(t, early, cookie)).toContain('Faltan lugares por llenar: B, C, D y E.');
    expect(t.repo.getTournamentById(tournament.id)?.format).toBe('draft_league');
    expect(seeds()).toHaveLength(1);
  });
});

describe('confirming the seeding (rule 4)', () => {
  it('refuses an incomplete seeding with the missing letters', async () => {
    await confirmPrevia();
    await t.post(`${seedUrl}/girar`, {}, cookie);
    const res = await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Faltan lugares por llenar: B, C, D, E y F.');
    expect(t.repo.getTournamentById(tournament.id)?.format).toBe('draft_league');
    expect(t.repo.listMatches(tournament.id)).toHaveLength(0);
  });

  it('renames the teams by letter, switches to double elimination and places them in A–F', async () => {
    await confirmPrevia();
    // A gets slot 3, B slot 1, C slot 6, D slot 2, E slot 5, F slot 4.
    for (const [letter, slot] of [['A', 3], ['B', 1], ['C', 6], ['D', 2], ['E', 5], ['F', 4]] as const) {
      await t.post(`${seedUrl}/asignar`, { letra: letter, slot: String(slot) }, cookie);
    }
    const res = await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/admin/t/${tournament.id}/playoffs`);
    expect(await flashText(t, res, cookie)).toContain('Siembra confirmada');
    expect(t.repo.getTournamentById(tournament.id)?.format).toBe('double_elimination');
    const teams = t.repo.listTeams(tournament.id);
    const byCaptain = Object.fromEntries(teams.map((team) => [team.captain, team]));
    expect(byCaptain.P3).toMatchObject({ code: 'A', name: 'Team A' });
    expect(byCaptain.P1).toMatchObject({ code: 'B', name: 'Team B' });
    expect(byCaptain.P6).toMatchObject({ code: 'C', name: 'Team C' });
    expect(byCaptain.P2).toMatchObject({ code: 'D', name: 'Team D' });
    expect(byCaptain.P5).toMatchObject({ code: 'E', name: 'Team E' });
    expect(byCaptain.P4).toMatchObject({ code: 'F', name: 'Team F' });
    expect(t.repo.listMatches(tournament.id)).toHaveLength(10);
    expect(stored('U1')).toMatchObject({ team1Id: byCaptain.P3!.id, team2Id: byCaptain.P1!.id });
    expect(stored('U2')).toMatchObject({ team1Id: byCaptain.P6!.id, team2Id: byCaptain.P2!.id });
    expect(stored('U3')).toMatchObject({ team1Id: null, team2Id: byCaptain.P5!.id });
    expect(stored('U4')).toMatchObject({ team1Id: byCaptain.P4!.id, team2Id: null });
    // The existing Llaves screen takes over.
    const llaves = await page(`/admin/t/${tournament.id}/playoffs`);
    expect(llaves).toContain('<h1>Llaves</h1>');
    expect(llaves).toContain('Team A');
  });

  it('a double-submitted confirmation switches once and answers the second with a flash, not a 500', async () => {
    await confirmPrevia();
    for (let index = 0; index < 5; index += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
    const [first, second] = await Promise.all([t.post(`${seedUrl}/confirmar`, {}, cookie), t.post(`${seedUrl}/confirmar`, {}, cookie)]);
    expect([first.status, second.status]).toEqual([303, 303]);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(10);
  });
});

describe('section gating during the seeding (rule 5)', () => {
  it('keeps Equipos, Fixture, Resultados and Playoffs hidden and leads the Previa entry to the seeding', async () => {
    await confirmPrevia();
    const html = await page();
    expect(html).toContain(`href="/admin/t/${tournament.id}/previa/siembra"`);
    for (const section of ['equipos', 'fixture', 'resultados', 'playoffs']) {
      expect(html).not.toContain(`href="/admin/t/${tournament.id}/${section}"`);
    }
    const res = await t.get(`/admin/t/${tournament.id}/equipos`, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(seedUrl);
    expect(await flashText(t, res, cookie)).toContain('siembra');
  });

  it('behaves as a double-elimination tournament once seeded', async () => {
    await confirmPrevia();
    for (let index = 0; index < 5; index += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
    await t.post(`${seedUrl}/confirmar`, {}, cookie);
    const html = await page(`/admin/t/${tournament.id}/playoffs`);
    expect(html).toContain(`href="/admin/t/${tournament.id}/equipos"`);
    expect(html).toMatch(/Llaves/);
    expect(html).not.toContain(`href="/admin/t/${tournament.id}/previa/siembra"`);
    expect((await t.get(`/admin/t/${tournament.id}/equipos`, cookie)).status).toBe(200);
  });
});

describe('the public site follows the seeding (rule 6)', () => {
  it('tells the public site the tournament changed after every seeding POST', async () => {
    await confirmPrevia();
    let fired = 0;
    t.events.onTournamentChanged(tournament.id, () => fired++);
    await t.post(`${seedUrl}/girar?json=1`, {}, cookie);
    expect(fired).toBe(1);
    await t.post(`${seedUrl}/asignar`, { letra: 'C', slot: '3' }, cookie);
    expect(fired).toBe(2);
    await t.post(`${seedUrl}/quitar`, { letra: 'C' }, cookie);
    expect(fired).toBe(3);
    for (let index = 0; index < 5; index += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
    await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(fired).toBe(9);
  });
});
