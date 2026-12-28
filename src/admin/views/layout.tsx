import { Select } from './parts.js';
import type { FC, PropsWithChildren } from 'hono/jsx';
import { raw } from 'hono/html';
import { assetUrl } from '../../assets.js';
import type { Admin, Team, Tournament } from '../../db/repository.js';
import type { Flash } from '../flash.js';

// The rulebook preview uses the public site's fonts and the same rulebook stylesheet, so it renders like the page.
const RULEBOOK_FONTS =
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800;900&family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600;700&display=swap';
const FONTS =
  'https://fonts.googleapis.com/css2?family=Saira+Condensed:wght@600;700;800&family=Figtree:wght@400;500;600;700&display=swap';

const PALETTE = ['#e6b65f', '#6fa8ff', '#5fd3a2', '#c58cff', '#ff8f6b', '#e57580', '#62d0e0'];

export const teamColor = (id: number): string => PALETTE[id % PALETTE.length]!;

export const TeamBadge: FC<{ team: Pick<Team, 'id' | 'code'> }> = ({ team }) => (
  <span class="badge" style={`--tc:${teamColor(team.id)}`}>
    {team.code}
  </span>
);

export const FlashMessage: FC<{ flash?: Flash }> = ({ flash }) =>
  flash ? (
    <div class={`flash ${flash.kind}`} role={flash.kind === 'error' ? 'alert' : 'status'}>
      {flash.message}
    </div>
  ) : null;

export interface NavInfo {
  tournaments: Tournament[];
  current?: Tournament;
  teamCount: number;
  played: number;
  total: number;
  /** Public site URL of the current tournament ("/" when it is the active one). */
  publicUrl?: string;
  /** Final GSI captures no saved game uses yet (badge of "Capturas GSI"). */
  unlinkedCaptures?: number;
  /** Players in the registry (badge of «Jugadores»). */
  poolCount?: number;
  /** Payments waiting for a decision, in every tournament (badge of «Pagos»). */
  pendingPayments?: number;
  /** Places taken in the current tournament (badge of «Inscritos»). */
  confirmed?: number;
  /** A draft_league tournament whose previa is still open. */
  draftOpen?: boolean;
}

export type Section =
  | 'torneos'
  | 'config'
  | 'reglas'
  | 'banners'
  | 'equipos'
  | 'fixture'
  | 'resultados'
  | 'playoffs'
  | 'usuarios'
  | 'observadores'
  | 'capturas'
  | 'jugadores'
  | 'pagos'
  | 'medios'
  | 'inscritos'
  | 'previa'
  | 'cuenta';

interface LayoutProps {
  title: string;
  active: Section;
  admin: Admin;
  nav: NavInfo;
  flash?: Flash;
  /** Stylesheets and scripts under ./public that only this page needs. */
  assets?: string[];
}

type TournamentSection = { key: Exclude<Section, 'torneos' | 'usuarios' | 'observadores' | 'capturas' | 'cuenta' | 'jugadores' | 'pagos' | 'medios'>; path: string; label: string };

const SECTIONS: TournamentSection[] = [
  { key: 'config', path: 'config', label: 'Configuración' },
  { key: 'inscritos', path: 'inscritos', label: 'Inscritos' },
  { key: 'reglas', path: 'reglas', label: 'Reglas' },
  { key: 'banners', path: 'banners', label: 'Banners' },
  { key: 'equipos', path: 'equipos', label: 'Equipos' },
  { key: 'fixture', path: 'fixture', label: 'Fixture' },
  { key: 'resultados', path: 'resultados', label: 'Resultados' },
  { key: 'playoffs', path: 'playoffs', label: 'Playoffs' },
];

/** Where a tournament opens in the admin: Resultados, or Llaves for double elimination (it has no group stage). */
export function tournamentHomePath(tournament: Pick<Tournament, 'id' | 'format'>, draftOpen = false): string {
  if (tournament.format === 'draft_league' && draftOpen) return `/admin/t/${tournament.id}/previa`;
  return `/admin/t/${tournament.id}/${tournament.format === 'double_elimination' ? 'playoffs' : 'resultados'}`;
}

/**
 * A double-elimination tournament has no group stage: no Fixture or Resultados, and its playoffs are "Llaves".
 * `seeding`: a draft tournament between the previa confirmation and the bracket (S13); like the open previa it has
 * nothing to show in Equipos, Fixture, Resultados or Playoffs, and its Previa entry leads to the seeding.
 */
export function sectionsFor(tournament: Pick<Tournament, 'format'> | undefined, draftOpen = false, seeding = false): TournamentSection[] {
  if (tournament?.format === 'draft_league') {
    // The previa owns the team building: until it is confirmed there are no teams, fixture or results to show.
    const base = draftOpen || seeding ? SECTIONS.filter((s) => s.key === 'config' || s.key === 'inscritos' || s.key === 'reglas' || s.key === 'banners') : SECTIONS;
    return [...base, { key: 'previa', path: seeding ? 'previa/siembra' : 'previa', label: 'Previa' }];
  }
  if (tournament?.format !== 'double_elimination') return SECTIONS;
  return SECTIONS.filter((s) => s.key !== 'fixture' && s.key !== 'resultados').map((s) =>
    s.key === 'playoffs' ? { ...s, label: 'Llaves' } : s,
  );
}

const Document: FC<PropsWithChildren<{ title: string; assets?: string[] }>> = ({ title, assets = [], children }) => (
  <>
    {raw('<!doctype html>')}
    <html lang="es">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Torneos Admin</title>
        <meta name="robots" content="noindex, nofollow" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href={FONTS} />
        <link rel="stylesheet" href={RULEBOOK_FONTS} />
        <link rel="stylesheet" href={assetUrl('rulebook.css')} />
        <link rel="stylesheet" href={assetUrl('admin.css')} />
        {assets.filter((file) => file.endsWith('.css')).map((file) => (
          <link rel="stylesheet" href={assetUrl(file)} />
        ))}
      </head>
      <body>
        {children}
        <script src={assetUrl('admin-live-core.js')} defer></script>
        <script src={assetUrl('admin.js')} defer></script>
        <script src={assetUrl('role-limit.js')} defer></script>
        <script src={assetUrl('rulebook-editor.js')} defer></script>
        {assets.filter((file) => file.endsWith('.js')).map((file) => (
          <script src={assetUrl(file)} defer></script>
        ))}
      </body>
    </html>
  </>
);

interface NavLinkProps {
  section: Section;
  active: Section;
  href: string;
  label: string;
  badge?: string | number | undefined;
  /** Something waits for the admin: the badge stands out. */
  hot?: boolean;
  /** The badge is refreshed by the live pages. */
  live?: boolean;
}

const NavLink: FC<NavLinkProps> = ({ section, active, href, label, badge, hot, live }) => (
  <a href={href} class={active === section ? 'on' : ''} aria-current={active === section ? 'page' : undefined} data-live-nav={live ? section : undefined}>
    {label}
    {badge === undefined ? null : <span class={hot ? 'hot' : undefined}>{badge}</span>}
  </a>
);

export const Layout: FC<PropsWithChildren<LayoutProps>> = ({ title, active, admin, nav, flash, assets, children }) => {
  const { current } = nav;
  const section = SECTIONS.find((s) => s.key === active)?.path ?? 'config';
  // Confirmed (not open) draft tournament with no league fixture: it is waiting for its seeding. A draft tournament
  // confirmed before S13 has group matches and keeps every section.
  const seeding = current?.format === 'draft_league' && !nav.draftOpen && nav.total === 0;
  const sections = sectionsFor(current, nav.draftOpen, seeding);
  return (
    <Document title={title} assets={assets}>
      <div class="shell">
        <aside>
          <div class="brand">
            Torneos <em>Admin</em>
          </div>
          <nav class="side nav-top" aria-label="Pendientes">
            <NavLink section="pagos" active={active} href="/admin/pagos" label="Pagos" badge={nav.pendingPayments || undefined} hot live />
          </nav>
          <div class="tsel">
            <small>
              Torneo
              {current?.isActive ? <span class="pill next">Activo</span> : null}
            </small>
            {nav.tournaments.length === 0 ? (
              // With no tournament there is nothing to navigate: a select whose only option is "+ Nuevo torneo…"
              // is already selected, so choosing it fires no change event and looks broken. Link instead.
              <a class="btn sm" href="/admin/torneos">
                + Nuevo torneo…
              </a>
            ) : (
              <Select data-nav-select aria-label="Torneo">
                {nav.tournaments.map((t) => (
                  <option value={`/admin/t/${t.id}/${section}`} selected={t.id === current?.id}>
                    {t.isActive ? '● ' : ''}
                    {t.name}
                  </option>
                ))}
                <option value="/admin/torneos">+ Nuevo torneo…</option>
              </Select>
            )}
          </div>
          {current ? (
            <nav class="side" aria-label="Secciones del torneo">
              {sections.map((item) => (
                <NavLink
                  section={item.key}
                  active={active}
                  href={`/admin/t/${current.id}/${item.path}`}
                  label={item.label}
                  badge={{ equipos: nav.teamCount, resultados: `${nav.played}/${nav.total}`, inscritos: `${nav.confirmed ?? 0}/${current.seats}` }[item.key as string]}
                />
              ))}
            </nav>
          ) : null}
          <nav class="side" aria-label="General">
            <span class="navlbl">General</span>
            <NavLink section="jugadores" active={active} href="/admin/jugadores" label="Jugadores" badge={nav.poolCount || undefined} />
            <NavLink section="torneos" active={active} href="/admin/torneos" label="Torneos" />
            <NavLink section="medios" active={active} href="/admin/medios-de-pago" label="Medios de pago" />
            <NavLink section="observadores" active={active} href="/admin/observadores" label="Observadores" />
            <NavLink section="capturas" active={active} href="/admin/capturas" label="Capturas GSI" badge={nav.unlinkedCaptures ? `${nav.unlinkedCaptures} sin vincular` : undefined} live />
            <NavLink section="usuarios" active={active} href="/admin/usuarios" label="Administradores" />
          </nav>
          {nav.publicUrl ? (
            <a class="btn sm" href={nav.publicUrl} target="_blank" rel="noopener">
              ↗ Ver página pública
            </a>
          ) : null}
          <div class="side-foot">
            <a class="btn sm change-pass" href="/admin/cuenta" aria-label="Cambiar contraseña" title="Cambiar contraseña">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="7.5" cy="15.5" r="4.5" />
                <path d="m10.7 12.3 9.8-9.8M17 6l3 3M14.5 8.5l2 2" />
              </svg>
              <span class="logout-text">Cambiar contraseña</span>
            </a>
            <form method="post" action="/admin/logout" class="stack">
              <small class="muted">Sesión: {admin.username}</small>
              <button class="btn logout" type="submit" data-logout-open aria-label="Cerrar sesión">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <path d="m16 17 5-5-5-5" />
                  <path d="M21 12H9" />
                </svg>
                <span class="logout-text">Cerrar sesión</span>
              </button>
              <dialog id="logoutDialog" class="confirm-modal" aria-labelledby="logoutTitle">
                <h2 id="logoutTitle">¿Cerrar sesión?</h2>
                <p>Tendrás que volver a ingresar con tu usuario y contraseña.</p>
                <div class="actions">
                  <button class="btn" type="button" autofocus data-logout-cancel>
                    Cancelar
                  </button>
                  <button class="btn pri" type="submit">
                    Cerrar sesión
                  </button>
                </div>
              </dialog>
            </form>
          </div>
        </aside>
        <main>
          <FlashMessage flash={flash} />
          {children}
        </main>
      </div>
    </Document>
  );
};

export const AuthLayout: FC<PropsWithChildren<{ title: string }>> = ({ title, children }) => (
  <Document title={title}>{children}</Document>
);
