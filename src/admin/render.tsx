import { getCookie } from 'hono/cookie';
import { emblemSourcesFor } from '../emblem-sources.js';
import { EmblemSourcesContext } from '../emblem-view.js';
import type { Context } from 'hono';
import type { Child } from 'hono/jsx';
import type { Tournament } from '../db/repository.js';
import type { AdminEnv, Deps } from './context.js';
import { takeFlash } from './flash.js';
import { Layout, type NavInfo, type Section } from './views/layout.js';

export function publicUrlFor(t: Tournament): string {
  return t.isActive ? '/' : `/t/${t.slug}`;
}

export function navFor(deps: Deps, current?: Tournament): NavInfo {
  const { repo } = deps;
  // Archived tournaments leave the selector, except the one being viewed (so its own pages stay navigable).
  const tournaments = repo.listTournaments().filter((t) => !t.archivedAt || t.id === current?.id);
  const unlinkedCaptures = repo.countUnlinkedFinalGsiCaptures();
  const poolCount = repo.listPoolPlayers().length;
  const pendingPayments = repo.countRegistrations(null).revision;
  const draftOpen = current?.format === 'draft_league' ? repo.getDraftSettings(current.id)?.status === 'open' : false;
  if (!current) return { tournaments, teamCount: 0, played: 0, total: 0, unlinkedCaptures, poolCount, pendingPayments };
  const group = repo.listMatches(current.id, 'group');
  return {
    tournaments,
    current,
    teamCount: repo.listTeams(current.id).length,
    played: group.filter((m) => m.winnerId !== null).length,
    total: group.length,
    publicUrl: publicUrlFor(current),
    unlinkedCaptures,
    poolCount,
    pendingPayments,
    confirmed: repo.countRegistrations(current.id).confirmado,
    draftOpen,
  };
}

/** Zone used on the global (not per-tournament) admin screens: the active tournament's, else Lima. */
export const DEFAULT_ADMIN_TIME_ZONE = 'America/Lima';
export function adminTimeZone(deps: Deps): string {
  return deps.repo.getActiveTournament()?.timezone || DEFAULT_ADMIN_TIME_ZONE;
}

export interface PageOptions {
  title: string;
  active: Section;
  tournament?: Tournament;
  status?: 200 | 400 | 404 | 409;
  /** Stylesheets and scripts under ./public that only this page needs, such as `payments.css`. */
  assets?: string[];
}

export const WORKING_TOURNAMENT_COOKIE = 'admin_tid';

/**
 * The tournament the organizer is working on: the last one opened under /admin/t/:id (remembered in a cookie),
 * else the public active one. The public active tournament is a separate choice made in Torneos.
 */
export function workingTournament(c: Context<AdminEnv>, deps: Deps): Tournament | undefined {
  const id = Number(getCookie(c, WORKING_TOURNAMENT_COOKIE));
  const remembered = Number.isInteger(id) && id > 0 ? deps.repo.getTournamentById(id) : undefined;
  return remembered ?? deps.repo.getActiveTournament();
}

/** Renders a backoffice page inside the shared shell. Global pages get the working tournament in the selector. */
export function renderPage(c: Context<AdminEnv>, deps: Deps, opts: PageOptions, body: Child) {
  const html = (
    <Layout
      title={opts.title}
      active={opts.active}
      admin={c.get('admin')}
      nav={navFor(deps, opts.tournament ?? workingTournament(c, deps))}
      flash={takeFlash(c)}
      assets={opts.assets}
    >
      <EmblemSourcesContext.Provider value={emblemSourcesFor(deps.images)}>{body}</EmblemSourcesContext.Provider>
    </Layout>
  );
  return c.html(html, opts.status ?? 200);
}
