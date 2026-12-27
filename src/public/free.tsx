import { Hono } from 'hono';
import { teamColor } from '../admin/views/previa.js';
import type { Repository, Tournament } from '../db/repository.js';
import { DRAFT_TEAM_SIZE, draftFreePlayers, draftTeams, type DraftPlayer, type DraftState, type DraftTeam } from '../domain/draft.js';
import { POSITIONS, medalForMmr, positionShort, type Medal, type MedalCut } from '../domain/pool.js';
import { errorPage } from '../http-errors.js';

// The previa of the live «Previa + Doble eliminación» tournament, shown as the «Previa» tab of its public page (L42).
// The markup is a string built here (every value escaped) and dropped into the page by views.tsx.

const RANKS = { herald: 1, guardian: 2, crusader: 3, archon: 4, legend: 5, ancient: 6, divine: 7, immortal: 8 } as const;
const rankIcon = (medal: keyof typeof RANKS): string => `/assets/ranks/rank-${RANKS[medal]}.png`;

/** Five dots, the first `star` filled: the star strip shared by the badge and the team cards. */
const starDots = (medal: Medal): string => Array.from({ length: 5 }, (_, index) => `<b class="${index < medal.star ? 'f' : ''}"></b>`).join('');

/** Medal badge for the free-players table: tier icon, its name and one dot per star. */
export function medalBadge(medal: Medal | null): string {
  if (!medal) return '<span class="medal empty">Sin medalla</span>';
  return `<span class="medal${medal.medal === 'immortal' ? ' top' : ['herald', 'guardian', 'crusader'].includes(medal.medal) ? '' : ' hi'}">
    <img src="${rankIcon(medal.medal)}" alt="" width="18" height="18" loading="lazy">
    <span>${medal.label}</span>${medal.star > 0 ? `<i>${starDots(medal)}</i>` : ''}
  </span>`;
}

/** Medal column of a team card: the same tier icon, larger, with the star strip under it. */
function medalMark(medal: Medal | null): string {
  if (!medal) return '<span class="md none" aria-label="Sin medalla"></span>';
  return `<span class="md"><img src="${rankIcon(medal.medal)}" alt="Medalla ${medal.label}" width="34" height="34" loading="lazy">${
    medal.star > 0 ? `<i class="pips" aria-hidden="true">${starDots(medal)}</i>` : ''
  }</span>`;
}

export const roles = (positions: number[]): string =>
  positions.length === 0 ? '<span class="muted">—</span>' : positions.map((p) => `<span class="role">${positionShort(p)}</span>`).join('');

const escape = (text: string | null): string =>
  (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Lower case without accents: what the search in the browser compares against (site-core `fold` does the same). */
const fold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** `24 000`: thousands grouped with a narrow non-breaking space (U+202F) so a total never wraps. */
const fmt = (value: number): string => {
  const digits = String(Math.abs(Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  return value < 0 ? `-${digits}` : digits;
};

/** Stakeholder rule (L42): the letters belong to the playoff fixture, so during the previa every team is «Team ?». */
const UNKNOWN_TEAM = 'Team ?';

/** The captain names the team during the previa; a team still without one says so. */
const teamTitle = (team: DraftTeam): string => {
  const captain = team.players.find((player) => player.id === team.captainId);
  return captain ? captain.name : 'Capitán por definir';
};

/** Average MMR of the players a team has right now, rounded; null while it has nobody. */
const averageMmr = (team: DraftTeam): number | null => (team.players.length === 0 ? null : Math.round(team.mmr / team.players.length));

/** Anchors by slot, never by letter: the letter is not public during the previa. */
const teamAnchor = (team: DraftTeam): string => `pv-team-${team.slot}`;

/** The coloured «?» badge that stands in for the team's letter. */
const badge = (team: DraftTeam): string => `<span class="pv-badge" style="--tc:${teamColor(team.slot)}" aria-hidden="true">?</span>`;

/** «El equipo de Ana pasa el tope» / «Los equipos de Ana y Beto pasan el tope». */
function overAlert(over: DraftTeam[]): string {
  if (over.length === 0) return '';
  const names = over.map((team) => escape(teamTitle(team)));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  return `<span class="alert">${over.length === 1 ? `El equipo de ${list} pasa` : `Los equipos de ${list} pasan`} el tope</span>`;
}

function teamCard(team: DraftTeam, cap: number, cuts: MedalCut[]): string {
  const over = team.mmr > cap;
  const left = cap - team.mmr;
  const pct = cap > 0 ? Math.min(100, (team.mmr / cap) * 100) : 100;
  const size = team.players.length + team.slotsLeft;
  const average = averageMmr(team);
  const rows = team.players
    .map((player) => {
      const isCaptain = player.id === team.captainId;
      const medal = medalForMmr(player.mmr, cuts);
      const tags = player.roles.map((p) => `<span class="tg">${positionShort(p)}</span>`).join('');
      return `
        <li class="tp${isCaptain ? ' cap' : ''}">${medalMark(medal)}
          <div class="who"><div class="nm"><span class="name">${escape(player.name)}</span>${isCaptain ? '<span class="captain">Capitán</span>' : ''}${player.region ? `<span class="reg">${escape(player.region)}</span>` : ''}</div>
            <div class="meta"><span class="ml">${medal ? medal.label : 'Sin medalla'}</span>${tags}</div></div>
          <span class="mmr">${fmt(player.mmr)}</span>
        </li>`;
    })
    .join('');
  // A team without a captain keeps that seat at the top instead of promoting its first pick.
  const noCaptain = team.captainId === null && team.slotsLeft > 0;
  const captainSlot = noCaptain ? '<li class="tp free cap-missing">Capitán por definir</li>' : '';
  const freeSlot = left > 0 ? `<li class="tp free">Cupo libre · hasta <b>${fmt(left)}</b></li>` : '<li class="tp free">Cupo libre</li>';
  const slots = Array.from({ length: team.slotsLeft - (noCaptain ? 1 : 0) }, () => freeSlot).join('');
  const id = teamAnchor(team);
  return `
    <article class="tc${team.full ? ' full' : ''}${over ? ' over' : ''}" id="${id}" aria-labelledby="${id}-h" style="--tc:${teamColor(team.slot)}">
      <header>
        <div class="ttl">${badge(team)}<div><h3 id="${id}-h">${escape(teamTitle(team))}</h3><span class="tsub">${UNKNOWN_TEAM}</span></div></div>
        <div class="tot"><b>${fmt(team.mmr)}</b>/ ${fmt(cap)}<small>Promedio ${average === null ? '—' : fmt(average)}</small></div>
        <span class="bar" role="img" aria-label="${fmt(team.mmr)} de ${fmt(cap)} MMR"><i style="width:${pct.toFixed(1)}%"></i></span>
        <div class="sub"><span>${team.players.length}/${size} jugadores</span>${over ? `<span class="ov">Excede por ${fmt(-left)}</span>` : `<span>Quedan ${fmt(left)}</span>`}</div>
      </header>
      <ol>${captainSlot}${rows}${slots}</ol>
    </article>`;
}

/** One free player. The data-* attributes are what site.js filters and sorts on: every row is always in the page. */
const playerRow = (player: DraftPlayer, cuts: MedalCut[]): string => `
    <tr data-free-row data-name="${escape(fold(`${player.name} ${player.dotaNick ?? ''}`.trim()))}" data-mmr="${player.mmr}" data-roles="${player.roles.join(' ')}">
      <td class="who"><b>${escape(player.name)}</b><small>${player.dotaNick ? `Dota: ${escape(player.dotaNick)}` : 'Sin ID de Dota'}</small></td>
      <td class="reg"><span class="flag">${escape(player.region) || '—'}</span></td>
      <td class="r mmr">${fmt(player.mmr)}</td>
      <td class="med">${medalBadge(medalForMmr(player.mmr, cuts))}</td>
      <td class="rol"><span class="roles">${roles(player.roles)}</span></td>
    </tr>`;

/** Everything the «Previa» tab needs, or null when the tab must not exist. */
export interface PreviaView {
  state: DraftState;
  cuts: MedalCut[];
  /** True while the wheel is still running: then the tab opens first. */
  open: boolean;
}

/** True once a playoff has a result: from then on the previa is history and leaves the public site. */
const playoffsStarted = (repo: Repository, tournament: Tournament): boolean =>
  repo.listMatches(tournament.id, 'semifinal').some((match) => match.winnerId !== null);

/**
 * The previa is published only for the tournament marked live (the one the root shows), only for the
 * «Previa + Doble eliminación» format and only until the playoffs start (L42).
 */
export function previaView(repo: Repository, tournament: Tournament): PreviaView | null {
  if (tournament.format !== 'draft_league') return null;
  if (repo.getActiveTournament()?.id !== tournament.id) return null;
  const state = repo.getDraftState(tournament.id);
  if (!state || playoffsStarted(repo, tournament)) return null;
  return { state, cuts: repo.listMedalCuts(), open: state.settings.status === 'open' };
}

/** The content of the «Previa» panel: two views, Equipos and Jugadores libres, switched in the browser. */
export function previaPanelHtml({ state, cuts, open }: PreviaView): string {
  const free = [...draftFreePlayers(state)].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const teams = draftTeams(state);
  const cap = state.settings.mmrCap;
  const picksTotal = state.settings.teams * (DRAFT_TEAM_SIZE - 1);
  const roleChip = (position: string, text: string, title: string) =>
    `<button type="button" class="pv-chip" data-pv-role="${position}" aria-pressed="${position === ''}" title="${title}">${text}</button>`;
  const freeView = `
    <div class="pv-view" data-pv-pane="libres" hidden>
      <div class="pv-tools">
        <div class="pv-group" role="group" aria-label="Filtrar por rol"><span class="pv-lbl">Rol</span>${roleChip('', 'Todos', 'Todos los roles')}${POSITIONS.map((p) =>
          roleChip(String(p.position), p.short, `${p.position} · ${p.label}`),
        ).join('')}</div>
        <div class="pv-group" role="group" aria-label="Ordenar"><span class="pv-lbl">Orden</span><button type="button" class="pv-chip" data-pv-sort="mmr" aria-pressed="true">MMR ↓</button><button type="button" class="pv-chip" data-pv-sort="nombre" aria-pressed="false">Nombre</button></div>
        <input class="pv-search" type="search" data-pv-search placeholder="Buscar por nombre…" aria-label="Buscar jugador por nombre" autocomplete="off">
      </div>
      <p class="pv-count" data-pv-count aria-live="polite">${free.length} ${free.length === 1 ? 'jugador libre' : 'jugadores libres'}</p>
      <div class="tbl-wrap">
        <table class="pv-free">
          <colgroup><col><col class="c-reg"><col class="c-mmr"><col class="c-med"><col class="c-rol"></colgroup>
          <thead><tr><th class="l">Jugador</th><th class="l reg">Región</th><th class="r">MMR</th><th class="l">Medalla</th><th class="l">Roles</th></tr></thead>
          <tbody data-pv-rows>${free.map((player) => playerRow(player, cuts)).join('')}<tr class="pv-none" data-pv-none${free.length === 0 ? '' : ' hidden'}><td colspan="5" class="empty">${
            free.length === 0 ? 'No quedan jugadores libres.' : 'Ningún jugador libre coincide con ese filtro.'
          }</td></tr></tbody>
        </table>
      </div>
      <p class="pv-note">Solo aparecen los jugadores libres: los capitanes y los ya elegidos no figuran.</p>
    </div>`;
  const teamsView = `
    <div class="pv-view on" data-pv-pane="equipos">
      <nav class="pv-jump" aria-label="Ir a un equipo">${teams
        .map((team) => `<a href="#${teamAnchor(team)}"${team.mmr > cap ? ' class="over"' : ''}>${badge(team)}<span>${escape(teamTitle(team))}</span><b>${fmt(team.mmr)}</b></a>`)
        .join('')}</nav>
      <div class="pv-grid" aria-label="Equipos">${teams.map((team) => teamCard(team, cap, cuts)).join('')}</div>
      <p class="pv-note">Cada equipo tiene cinco jugadores: el capitán y cuatro elegidos en la ruleta. Las letras de los equipos se conocen al armar los playoffs. Pasarse del tope está permitido con la confirmación del organizador y queda marcado en rojo.</p>
    </div>`;
  return `
    <div class="sec"><h2>Previa</h2><span>${state.picks.length} de ${picksTotal} elecciones · ${open ? 'en vivo' : 'cerrada'}</span></div>
    <div class="pv-rules"><span>Tope <b>${fmt(cap)}</b> MMR por equipo</span><span>${DRAFT_TEAM_SIZE} jugadores · capitán + ${DRAFT_TEAM_SIZE - 1}</span>${overAlert(
      teams.filter((team) => team.mmr > cap),
    )}</div>
    <div class="pv-subtabs" role="group" aria-label="Secciones de la previa">
      <button type="button" class="pv-subtab" data-pv-view="equipos" aria-pressed="true">Equipos</button>
      <button type="button" class="pv-subtab" data-pv-view="libres" aria-pressed="false">Jugadores libres <span class="n">${free.length}</span></button>
    </div>
    ${teamsView}
    ${freeView}`;
}

/** The old standalone link: now a redirect to the tab, so links already shared keep working. */
export function freeRoutes({ repo }: { repo: Repository }) {
  const app = new Hono();

  app.get('/t/:slug/libres', (c) => {
    const tournament = repo.getTournamentBySlug(c.req.param('slug'));
    if (!tournament || tournament.format !== 'draft_league') return c.html(errorPage({ status: 404, detail: 'La previa de ese torneo no existe.' }), 404);
    if (repo.getActiveTournament()?.id !== tournament.id) {
      return c.html(errorPage({ status: 404, detail: 'La previa solo se publica en el torneo en vivo.' }), 404);
    }
    if (!previaView(repo, tournament)) return c.html(errorPage({ status: 404, detail: 'La previa ya terminó.' }), 404);
    const view = c.req.query('ver') === 'equipos' ? 'equipos' : 'libres';
    return c.redirect(`/t/${tournament.slug}#previa-${view}`, 302);
  });

  return app;
}
