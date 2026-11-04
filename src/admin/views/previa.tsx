import type { Child, FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import {
  DRAFT_CAP_DEFAULT,
  DRAFT_TEAM_SIZE,
  DRAFT_TEAMS_MAX,
  DRAFT_TEAMS_MIN,
  directSlot,
  draftReadiness,
  draftTeams,
  teamName,
  type DraftPlayer,
  type DraftState,
  type DraftTeam,
} from '../../domain/draft.js';
import {
  DEFAULT_MEDAL_CUTS,
  MEDAL_NAMES,
  MEDAL_ORDER,
  POOL_STATUSES,
  POSITIONS,
  medalForMmr,
  positionShort,
  statusLabel,
  type Medal,
  type MedalCut,
  type MedalKey,
  type PoolStatus,
} from '../../domain/pool.js';
import { Select } from './parts.js';

const fmt = (value: number) => value.toLocaleString('es-PE');
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/**
 * One accent per team, the panel palette first (the same order the team badges use) and then more hues for
 * up to 16 teams. The loss red is left out on purpose: red means "over the cap" on these screens.
 */
const TEAM_COLORS = [
  '#e6b65f',
  '#6fa8ff',
  '#5fd3a2',
  '#c58cff',
  '#ff8f6b',
  '#62d0e0',
  '#b5d86a',
  '#f29ad8',
  '#9fa8ff',
  '#ffcf70',
  '#7fe0c0',
  '#d9a0ff',
  '#f4a582',
  '#8fd0ff',
  '#d8c08a',
  '#a3e3a0',
];

/** The colour of a team: its wheel slice, badge, budget bar and strip card read as the same team. */
export const teamColor = (slot: number) => TEAM_COLORS[(slot - 1) % TEAM_COLORS.length]!;

/** Letter of a slot (1 → A). */
export const slotLetter = (slot: number) => teamName(slot).replace(/^Team\s+/, '');

// ---------------------------------------------------------------------------------------------------------
// Medals: the badge follows the editable cut table of the pool (S3 of the bolsa); the defaults only cover a
// caller that did not pass the table.

type MedalOf = (mmr: number) => Medal | null;
const medalReader = (cuts?: readonly MedalCut[]): MedalOf => {
  const table = cuts && cuts.length > 0 ? cuts : DEFAULT_MEDAL_CUTS;
  return (mmr) => medalForMmr(mmr, table);
};

const TIER: Record<MedalKey, string> = {
  herald: 'low',
  guardian: 'low',
  crusader: 'low',
  archon: 'low',
  legend: 'low',
  ancient: 'anc',
  divine: 'div',
  immortal: 'imm',
};
const SHORT: Record<MedalKey, string> = {
  herald: 'Her',
  guardian: 'Gua',
  crusader: 'Cru',
  archon: 'Arc',
  legend: 'Ley',
  ancient: 'Anc',
  divine: 'Div',
  immortal: 'Inm',
};
const shortMedal = (medal: Medal) => {
  const star = medal.label.split(' ').slice(1).join(' ');
  return star ? `${SHORT[medal.medal]} ${star}` : SHORT[medal.medal];
};
const rankIcon = (medal: MedalKey) => `/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal) + 1}.png`;

/** A compact medal pill (the bolsa's rank icon + its name) that fits in a list row. */
const MedalPill: FC<{ medal: Medal | null; short?: boolean }> = ({ medal, short = false }) => {
  if (!medal) return <span class="draft-medal none">Sin medalla</span>;
  return (
    <span class={`draft-medal ${TIER[medal.medal]}${short ? ' short' : ''}`} title={medal.label}>
      <img src={rankIcon(medal.medal)} alt="" width="14" height="14" loading="lazy" />
      {short ? (
        <>
          <span aria-hidden="true">{shortMedal(medal)}</span>
          <span class="sr-only">{medal.label}</span>
        </>
      ) : (
        medal.label
      )}
    </span>
  );
};

const Roles: FC<{ roles: number[] }> = ({ roles }) =>
  roles.length === 0 ? null : (
    <span class="draft-roles">
      {roles.map((position) => (
        <span class="draft-role">{positionShort(position)}</span>
      ))}
    </span>
  );

const Badge: FC<{ slot: number; title?: string; off?: boolean }> = ({ slot, title, off = false }) => (
  <span class={`badge draft-badge${off ? ' off' : ''}`} style={`--tc:${teamColor(slot)}`} title={title} aria-hidden={title ? undefined : 'true'}>
    {slotLetter(slot)}
  </span>
);

const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6" />
    <path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
  </svg>
);

const LockIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="5.2" width="8" height="5.6" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.3" />
    <path d="M4 5.2V3.8a2 2 0 0 1 4 0v1.4" fill="none" stroke="currentColor" stroke-width="1.3" />
  </svg>
);

/** Text the client-side filters search: name, Dota alias, account id and pool id, folded in the browser. */
const searchText = (player: { id: number; name: string; dotaNick: string | null; accountId?: number | null }) =>
  [player.name, player.dotaNick ?? '', player.accountId ?? '', player.id].join(' ');

/** Search box shared by every filterable list (participants, add modal, free players, turn picker). */
const SearchBox: FC<{ placeholder: string; label: string }> = ({ placeholder, label }) => (
  <label class="draft-search">
    <SearchIcon />
    <input type="search" placeholder={placeholder} aria-label={label} autocomplete="off" data-filter-q />
  </label>
);

const RoleChips: FC<{ label?: string }> = ({ label }) => (
  <>
    {label ? <span class="draft-filters-l">{label}</span> : null}
    <button class="draft-filter" type="button" aria-pressed="true" data-filter-role="">
      Todos
    </button>
    {POSITIONS.map((position) => (
      <button class="draft-filter" type="button" aria-pressed="false" data-filter-role={String(position.position)} title={position.label}>
        {position.short}
      </button>
    ))}
  </>
);

const RegionChips: FC<{ regions: string[]; label?: string }> = ({ regions, label }) =>
  regions.length === 0 ? null : (
    <>
      {label ? <span class="draft-filters-l">{label}</span> : <span class="draft-filters-sep" aria-hidden="true" />}
      {regions.map((region) => (
        <button class="draft-filter" type="button" aria-pressed="false" data-filter-region={region}>
          {region}
        </button>
      ))}
    </>
  );

const regionsOf = (players: { region: string | null }[]) =>
  [...new Set(players.map((player) => player.region).filter((region): region is string => !!region))].sort();

/** The bolsa's status pill (same labels and colours as the pool list), compacted for list rows. */
const StatusPill: FC<{ status: string }> = ({ status }) => {
  const tone = status === 'confirmado' ? 'ok' : status === 'en_duda' ? 'next' : status === 'descartado' ? 'off' : '';
  return <span class={['pill', tone, 'draft-status'].filter(Boolean).join(' ')}>{statusLabel(status)}</span>;
};

/**
 * Pool status chips (S12): they add up like regions, and a row shows only when its status is pressed.
 * `pressed` decides the opening state, which the server also applies to the rows so the page starts filtered.
 */
const StatusChips: FC<{ pressed: (status: PoolStatus) => boolean; counts: Map<string, number>; label?: string; onlyPresent?: boolean }> = ({
  pressed,
  counts,
  label,
  onlyPresent = false,
}) => (
  <>
    {label ? <span class="draft-filters-l">{label}</span> : <span class="draft-filters-sep" aria-hidden="true" />}
    {/* The narrow participants card keeps only the statuses somebody has; the add dialog lists all four so
        «Descartado» is always there to enable. */}
    {POOL_STATUSES.filter((status) => !onlyPresent || counts.has(status)).map((status) => (
      <button class="draft-filter" type="button" aria-pressed={String(pressed(status))} data-filter-status={status}>
        {statusLabel(status)} <span class="n">{counts.get(status) ?? 0}</span>
      </button>
    ))}
  </>
);

const countBy = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
};

/** Data attributes every filterable row carries; the browser does the filtering (role, region, medal, status, text). */
const filterAttrs = (
  player: { id: number; name: string; region: string | null; roles: number[]; dotaNick: string | null; accountId?: number | null },
  medal: Medal | null,
  status?: string,
) => ({
  'data-filter-row': '',
  'data-q': searchText(player),
  'data-roles': player.roles.join(' '),
  'data-region': player.region ?? '',
  'data-tier': medal?.medal ?? '',
  'data-name': player.name,
  ...(status === undefined ? {} : { 'data-status': status }),
});

// ---------------------------------------------------------------------------------------------------------
// Steps: the four stages of the previa with their real progress, shared by config, board and review.

const DraftSteps: FC<{ state: DraftState; tournament: Tournament; current: 1 | 2 | 3 | 4 }> = ({ state, tournament, current }) => {
  const teams = draftTeams(state);
  const needed = state.settings.teams * DRAFT_TEAM_SIZE;
  const participants = state.participants.length;
  const captains = teams.filter((team) => team.captainId !== null).length;
  const picksTotal = state.settings.teams * (DRAFT_TEAM_SIZE - 1);
  const full = teams.filter((team) => team.full).length;
  const confirmed = state.settings.status === 'confirmed';
  const readiness = draftReadiness(state);
  const base = `/admin/t/${tournament.id}/previa`;
  const steps: { n: number; title: string; sub: string; cls: string; pct: number; href: string }[] = [
    {
      n: 1,
      title: 'Participantes',
      sub:
        participants === needed
          ? `${participants} de ${needed}`
          : participants < needed
            ? `${participants} de ${needed} · faltan ${needed - participants}`
            : `${participants} de ${needed} · sobran ${participants - needed}`,
      cls: participants === needed ? 'done' : 'warn',
      pct: needed === 0 ? 0 : Math.min(100, (participants / needed) * 100),
      href: `${base}#participantes`,
    },
    {
      n: 2,
      title: 'Equipos y capitanes',
      sub: `${captains} de ${teams.length} capitanes`,
      cls: captains === teams.length ? 'done' : 'bad',
      pct: (captains / teams.length) * 100,
      href: `${base}#equipos`,
    },
    {
      n: 3,
      title: 'Ruleta',
      sub: `${state.picks.length} de ${picksTotal} elecciones`,
      cls: full === teams.length ? 'done' : readiness.canSpin || confirmed ? '' : 'lock',
      pct: picksTotal === 0 ? 0 : Math.min(100, (state.picks.length / picksTotal) * 100),
      href: `${base}/ruleta`,
    },
    {
      n: 4,
      title: 'Confirmar y jugar',
      sub: confirmed ? 'Previa confirmada' : `${full} de ${teams.length} equipos completos`,
      cls: confirmed ? 'done' : full === teams.length ? '' : 'lock',
      pct: confirmed ? 100 : (full / teams.length) * 100,
      href: confirmed ? `${base}/ruleta` : `${base}/confirmar`,
    },
  ];
  return (
    <ol class="draft-steps" aria-label="Pasos de la previa" data-draft-live="steps">
      {steps.map((step) => {
        const cur = step.n === current;
        const done = step.cls === 'done';
        return (
          <li>
            <a href={step.href} class={`${step.cls}${cur ? ' cur' : ''}`} aria-current={cur ? 'step' : undefined}>
              <span class="n">{done && !cur ? '✓' : step.n}</span>
              <b>{step.title}</b>
              <small>{step.sub}</small>
              <span class="draft-bar prog">
                <i style={`width:${step.pct.toFixed(1)}%`} />
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
};

const Crumb: FC<{ children: Child }> = ({ children }) => <div class="draft-crumb">{children}</div>;

/** A budget bar: the team colour up to the cap, red once the roster passes it. */
const BudgetBar: FC<{ mmr: number; cap: number; slot: number; label?: string }> = ({ mmr, cap, slot, label }) => {
  const over = mmr > cap;
  const pct = cap > 0 ? Math.min(100, (mmr / cap) * 100) : 0;
  return (
    <span class={`draft-bar${over ? ' over' : ''}`} role={label ? 'img' : undefined} aria-label={label}>
      <i style={`width:${pct.toFixed(1)}%;--tc:${teamColor(slot)}`} />
    </span>
  );
};

/** Small pie of the wheel for the rules card: one slice per team, the complete ones greyed out. */
const MiniWheel: FC<{ teams: DraftTeam[] }> = ({ teams }) => {
  const step = 360 / teams.length;
  const at = (angle: number) => {
    const rad = (angle * Math.PI) / 180;
    return `${(20 + 17 * Math.sin(rad)).toFixed(2)} ${(20 - 17 * Math.cos(rad)).toFixed(2)}`;
  };
  return (
    <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" fill="none" stroke="var(--line)" stroke-width="2" />
      {teams.map((team, index) => (
        <path
          d={`M20 20 L${at(index * step)} A17 17 0 ${step > 180 ? 1 : 0} 1 ${at((index + 1) * step)} Z`}
          fill={team.full ? '#8d93b0' : teamColor(team.slot)}
          opacity={team.full ? '.35' : undefined}
        />
      ))}
      <circle cx="20" cy="20" r="5" fill="var(--panel)" stroke="var(--gold)" stroke-width="1.5" />
    </svg>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 01 · Configuration

export interface AvailablePlayer {
  id: number;
  name: string;
  mmr: number;
  region: string | null;
  roles: number[];
  dotaNick: string | null;
  accountId?: number | null;
  /** Pool status (S12): shown as a pill and filtered in the add dialog. */
  status?: string;
}

export interface NoMmrPlayer {
  id: number;
  name: string;
  region: string | null;
  dotaNick: string | null;
  accountId: number | null;
  status?: string;
}

export const PreviaView: FC<{
  tournament: Tournament;
  state: DraftState;
  available: AvailablePlayer[];
  teams: DraftTeam[];
  missing: { slot: number; missing: number }[];
  capDefault: number;
  removing?: DraftPlayer;
  removingWhere?: string;
  /** The pool's editable medal table; the default table is only a fallback. */
  medalCuts?: readonly MedalCut[];
  /** Pool players without MMR (not in the previa): listed disabled in the add modal with the reason. */
  withoutMmr?: NoMmrPlayer[];
  /** Pool status of each participant by id (S12): the draft state does not carry it. */
  participantStatus?: Record<number, string>;
}> = ({ tournament, state, available, teams, removing, removingWhere, medalCuts, withoutMmr = [], participantStatus = {} }) => {
  const medalOf = medalReader(medalCuts);
  const participants = [...state.participants].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const captains = state.captains;
  const open = state.settings.status === 'open';
  const cap = state.settings.mmrCap;
  const needed = state.settings.teams * DRAFT_TEAM_SIZE;
  const count = participants.length;
  const average = count === 0 ? 0 : Math.round(participants.reduce((sum, player) => sum + player.mmr, 0) / count);
  const readiness = draftReadiness(state);
  const pickedIds = new Set(state.picks.map((pick) => pick.playerId));
  const removeWhere = removingWhere ?? 'participante de un equipo';
  const base = `/admin/t/${tournament.id}/previa`;
  const lastLetter = slotLetter(state.settings.teams);
  const missingCaptains = readiness.captainsMissing;
  const diff = needed - count;
  return (
    <>
      <div class="head draft-head">
        <div>
          <Crumb>
            {tournament.name} <span aria-hidden="true">·</span> Previa + Liga + Playoffs
          </Crumb>
          <h1>
            Previa <em>·</em> Configurar
          </h1>
        </div>
        <div class="actions">
          <span class="draft-saved" data-draft-saved role="status" aria-live="polite" hidden />
          <a class="btn" href={`/t/${tournament.slug}/libres`} target="_blank" rel="noopener">
            Ver link público
          </a>
          {!open ? (
            <a class="btn pri" href={`${base}/ruleta`}>
              Ver el armado
            </a>
          ) : null}
        </div>
      </div>
      <p class="draft-save-error" data-draft-save-error role="alert" hidden />

      <DraftSteps state={state} tournament={tournament} current={count === 0 ? 1 : 2} />

      <div class="draft-config">
        <section class="card draft-parts" id="participantes" aria-labelledby="partsTitle" data-filter-scope>
          <header>
            <h2 id="partsTitle">
              Participantes{' '}
              <span class="draft-count" data-draft-live="pcount">
                {count}
              </span>
            </h2>
            {open ? (
              <button class="btn sm pri" type="button" data-draft-open>
                ＋ Añadir participantes
              </button>
            ) : null}
          </header>
          <div class="draft-tools">
            <SearchBox placeholder="Buscar por nombre o alias" label="Buscar participante" />
            <div class="draft-filters nowrap" role="group" aria-label="Filtrar por rol y región">
              <RoleChips />
              <RegionChips regions={regionsOf(participants)} />
            </div>
            {participants.length > 0 ? (
              <div class="draft-filters" role="group" aria-label="Filtrar por estado en la bolsa">
                <StatusChips
                  label="Estado"
                  pressed={() => true}
                  counts={countBy(participants.map((player) => participantStatus[player.id] ?? ''))}
                  onlyPresent
                />
              </div>
            ) : null}
          </div>
          <ul class="draft-plist" aria-label="Participantes ordenados por MMR" data-draft-live="plist">
            {participants.length === 0 ? <li class="draft-empty">Todavía no hay participantes. Añádelos desde la bolsa.</li> : null}
            {participants.map((player) => {
              const captainOf = captains.find((captain) => captain.playerId === player.id);
              const picked = state.picks.find((pick) => pick.playerId === player.id);
              const medal = medalOf(player.mmr);
              const where = captainOf ? `capitán de ${teamName(captainOf.slot)}` : picked ? `jugador de ${teamName(picked.slot)}` : null;
              const status = participantStatus[player.id];
              return (
                <li class="draft-prow" {...filterAttrs(player, medal, status ?? '')}>
                  <div class="who">
                    <span class="nm">
                      <b>{player.name}</b>
                      {captainOf ? (
                        <span class="draft-capt" style={`--tc:${teamColor(captainOf.slot)}`}>
                          Capitán · {teamName(captainOf.slot)}
                        </span>
                      ) : picked ? (
                        <span class="draft-capt" style={`--tc:${teamColor(picked.slot)}`}>
                          {teamName(picked.slot)}
                        </span>
                      ) : null}
                      {status ? <StatusPill status={status} /> : null}
                    </span>
                    <span class="meta">
                      <MedalPill medal={medal} />
                      <Roles roles={player.roles} />
                      <span>{player.region ?? 'sin región'}</span>
                    </span>
                  </div>
                  <span class="mmr">{fmt(player.mmr)}</span>
                  {open ? (
                    where ? (
                      <a
                        class="draft-x"
                        href={`?quitar=${player.id}`}
                        data-remove-player={String(player.id)}
                        data-remove-name={player.name}
                        data-remove-where={where}
                        data-tid={String(tournament.id)}
                        aria-label={`Quitar a ${player.name} de la previa`}
                      >
                        ×
                      </a>
                    ) : (
                      <form method="post" action={`${base}/participantes/${player.id}/eliminar`}>
                        <button class="draft-x" type="submit" aria-label={`Quitar a ${player.name} de la previa`}>
                          ×
                        </button>
                      </form>
                    )
                  ) : (
                    <span />
                  )}
                </li>
              );
            })}
          </ul>
          <p class="draft-filter-empty" data-filter-empty hidden>
            Nadie coincide con el filtro.
          </p>
          <div class="draft-totals" role="status" data-draft-live="ptotals">
            <div>
              <b>{count}</b>
              <span>participantes</span>
            </div>
            <div>
              <b>{fmt(average)}</b>
              <span>MMR promedio</span>
            </div>
            <div>
              <b class={diff === 0 ? 'ok-text' : 'gold-text'}>{diff === 0 ? 'Completo' : diff > 0 ? `Faltan ${diff}` : `Sobran ${-diff}`}</b>
              <span>
                para {state.settings.teams} × {DRAFT_TEAM_SIZE} = {needed}
              </span>
            </div>
          </div>
        </section>

        <form class="draft-right" id="draftSettings" method="post" action={base} data-draft-autosave>
          <fieldset class="draft-fieldset" disabled={!open}>
            <legend class="sr-only">Equipos, capitanes y reglas</legend>
            <section class="card draft-teams-card" id="equipos" aria-labelledby="teamsTitle">
              <header>
                <div>
                  <h2 id="teamsTitle">Equipos y capitanes</h2>
                  <p class="muted" data-draft-live="teams-sub">
                    {DRAFT_TEAM_SIZE} jugadores por equipo (capitán + {DRAFT_TEAM_SIZE - 1}). Los nombres quedan como Team A–{lastLetter} hasta
                    confirmar.
                  </p>
                </div>
                <div class="draft-teams-count">
                  <span class="muted" id="teamsLabel">
                    Equipos
                  </span>
                  {/* Without JavaScript the input still takes a typed number; the server bounds it to 2..16. */}
                  <span class="draft-stepper" data-draft-stepper data-min={String(DRAFT_TEAMS_MIN)} data-max={String(DRAFT_TEAMS_MAX)}>
                    <button type="button" data-step="-1" aria-label="Quitar un equipo" disabled={state.settings.teams <= DRAFT_TEAMS_MIN}>
                      −
                    </button>
                    <input
                      name="teams"
                      value={String(state.settings.teams)}
                      inputmode="numeric"
                      data-digits
                      pattern="[0-9]{1,2}"
                      maxlength="2"
                      aria-labelledby="teamsLabel"
                    />
                    <button type="button" data-step="1" aria-label="Añadir un equipo" disabled={state.settings.teams >= DRAFT_TEAMS_MAX}>
                      +
                    </button>
                  </span>
                </div>
              </header>
              <div class="draft-tgrid" data-draft-live="teams">
                {teams.map((team) => {
                  const current = team.captainId;
                  const over = team.mmr > cap;
                  const left = cap - team.mmr;
                  return (
                    <article
                      class={`draft-tcard${current === null ? ' miss' : ''}${over ? ' over' : ''}`}
                      style={`--tc:${teamColor(team.slot)}`}
                      aria-label={team.name}
                    >
                      <div class="top">
                        <Badge slot={team.slot} />
                        <h3>{team.name}</h3>
                        {current === null ? (
                          <span class="draft-pill bad">Falta capitán</span>
                        ) : (
                          <span class={`tot${over ? ' over' : ''}`}>
                            <b>{fmt(team.mmr)}</b> / {fmt(cap)}
                          </span>
                        )}
                      </div>
                      <Select
                        name={`captain:${team.slot}`}
                        data-combobox
                        data-combobox-icon="search"
                        data-placeholder="Buscar capitán…"
                        data-captain-slot={String(team.slot)}
                        aria-label={`Capitán de ${team.name}`}
                      >
                        <option value="" selected={current === null}>
                          Sin capitán
                        </option>
                        {participants
                          .filter((player) => !pickedIds.has(player.id))
                          .map((player) => {
                            const otherTeam = captains.find((captain) => captain.playerId === player.id && captain.slot !== team.slot);
                            const medal = medalOf(player.mmr);
                            return (
                              <option
                                value={String(player.id)}
                                selected={player.id === current}
                                disabled={otherTeam !== undefined}
                                data-label={player.name}
                                data-hint={medal?.label ?? ''}
                                data-tier={medal ? TIER[medal.medal] : ''}
                                data-meta={fmt(player.mmr)}
                              >
                                {player.name} · {fmt(player.mmr)}
                              </option>
                            );
                          })}
                      </Select>
                      <div class="budget">
                        {current === null ? (
                          <span class="muted">Elige capitán para calcular el presupuesto</span>
                        ) : (
                          <>
                            <BudgetBar mmr={team.mmr} cap={cap} slot={team.slot} label={`${fmt(team.mmr)} de ${fmt(cap)} MMR`} />
                            <span class="muted">
                              {over ? (
                                <b class="bad-text">+{fmt(-left)} sobre el tope</b>
                              ) : team.slotsLeft === 0 ? (
                                <>
                                  Completo · sobran <b>{fmt(left)}</b>
                                </>
                              ) : (
                                <>
                                  Quedan <b>{fmt(left)}</b> · ~{fmt(Math.round(left / team.slotsLeft))} por jugador
                                </>
                              )}
                            </span>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <div class="draft-lower">
              <section class="card draft-rules" aria-labelledby="rulesTitle">
                <h2 id="rulesTitle">Reglas del draft</h2>
                <div class="draft-field">
                  <span id="capLabel">Tope de MMR por equipo</span>
                  <div class="draft-capin">
                    <span class="draft-capbox" data-draft-stepper data-min="1000" data-max="100000" data-by="500">
                      <button type="button" data-step="-1" aria-label="Bajar 500">
                        −
                      </button>
                      <input
                        name="mmrCap"
                        value={String(cap)}
                        inputmode="numeric"
                        data-digits
                        pattern="[0-9]{1,6}"
                        maxlength="6"
                        aria-labelledby="capLabel"
                      />
                      <button type="button" data-step="1" aria-label="Subir 500">
                        +
                      </button>
                    </span>
                    <small>
                      Pasos de 500 · por defecto {fmt(DRAFT_CAP_DEFAULT)}.
                      <br />
                      Pasarse <b>avisa y pide confirmación</b>, no bloquea.
                    </small>
                  </div>
                </div>
                <div class="draft-capstat" data-draft-live="capstat">
                  <div>
                    <b>~{fmt(Math.round(cap / DRAFT_TEAM_SIZE))}</b>
                    <span>por jugador al tope</span>
                  </div>
                  <div>
                    <b>{fmt(average)}</b>
                    <span>promedio actual</span>
                  </div>
                </div>
                <div class="draft-chance" data-draft-live="chance">
                  <MiniWheel teams={teams} />
                  <p>La ruleta sortea al azar entre los equipos con cupo; los completos quedan fuera.</p>
                </div>
              </section>

              <section class="card draft-ready" aria-labelledby="readyTitle" data-draft-live="ready">
                <h2 id="readyTitle">Listo para girar</h2>
                <ul>
                  <li>
                    <span class={`ic ${readiness.participantsOk ? 'ok' : 'warn'}`} aria-hidden="true">
                      {readiness.participantsOk ? '✓' : '!'}
                    </span>
                    <div>
                      <b>
                        Participantes: {count} de {needed}
                      </b>
                      <small>
                        {diff === 0
                          ? `Justo ${state.settings.teams} × ${DRAFT_TEAM_SIZE}.`
                          : diff > 0
                            ? `${plural(diff, 'Falta', 'Faltan')} ${diff} para ${state.settings.teams} × ${DRAFT_TEAM_SIZE}. Se puede girar; ${plural(diff, 'quedaría 1 cupo vacío', `quedarían ${diff} cupos vacíos`)}.`
                            : `${plural(-diff, 'Sobra', 'Sobran')} ${-diff} para ${state.settings.teams} × ${DRAFT_TEAM_SIZE}: ${plural(-diff, 'quedará 1 jugador', `quedarán ${-diff} jugadores`)} sin equipo.`}{' '}
                        {open && diff > 0 ? (
                          <a href="#participantes" data-draft-open>
                            Añadir
                          </a>
                        ) : null}
                      </small>
                    </div>
                  </li>
                  <li>
                    <span class={`ic ${missingCaptains.length === 0 ? 'ok' : 'bad'}`} aria-hidden="true">
                      {missingCaptains.length === 0 ? '✓' : '✕'}
                    </span>
                    <div>
                      <b>
                        Capitanes: {teams.length - missingCaptains.length} de {teams.length}
                      </b>
                      <small>
                        {missingCaptains.length === 0
                          ? 'Todos los equipos tienen capitán.'
                          : `${plural(missingCaptains.length, 'Falta el capitán de', 'Faltan los capitanes de')} ${missingCaptains.map(teamName).join(', ')}.`}{' '}
                        {open && missingCaptains.length > 0 ? (
                          <a href="#equipos" data-draft-pick-captain={String(missingCaptains[0])}>
                            Elegir ahora
                          </a>
                        ) : null}
                      </small>
                    </div>
                  </li>
                  <li>
                    <span class="ic ok" aria-hidden="true">
                      ✓
                    </span>
                    <div>
                      <b>Tope: {fmt(cap)} MMR</b>
                      <small>Avisa y pide confirmación al pasarse.</small>
                    </div>
                  </li>
                </ul>
                <div class="why">
                  {!open ? (
                    <a class="btn pri block" href={`${base}/ruleta`}>
                      Ver el armado
                    </a>
                  ) : readiness.canSpin ? (
                    <a class="btn pri block" href={`${base}/ruleta`}>
                      Abrir la ruleta
                    </a>
                  ) : (
                    <>
                      <span class="btn pri block" aria-disabled="true" aria-describedby="whyText">
                        Abrir la ruleta
                      </span>
                      <p id="whyText">
                        <span aria-hidden="true">●</span>
                        <span>
                          Bloqueado: {plural(missingCaptains.length, 'falta 1 capitán', `faltan ${missingCaptains.length} capitanes`)} (
                          {missingCaptains.map(teamName).join(', ')}). Los participantes que faltan solo generan aviso.
                        </span>
                      </p>
                    </>
                  )}
                </div>
              </section>
            </div>
            {/* Autosave needs JavaScript; without it this button sends the same form. */}
            <noscript>
              <div class="actions">
                <button class="btn pri" type="submit">
                  Guardar cambios
                </button>
              </div>
            </noscript>
          </fieldset>
        </form>
      </div>

      <AddParticipantsDialog
        tournament={tournament}
        state={state}
        available={available}
        withoutMmr={withoutMmr}
        medalOf={medalOf}
        needed={needed}
      />

      <dialog class="draft-modal draft-remove" id="removeTemplate" aria-labelledby="removeTplTitle">
        <header>
          <div>
            <h2 id="removeTplTitle">Quitar jugador</h2>
          </div>
          <button class="close" type="button" data-remove-close aria-label="Cerrar">
            ×
          </button>
        </header>
        <div class="draft-remove-body">
          <div class="draft-remove-who">
            <b data-remove-name />
            <span class="draft-pill" data-remove-where />
          </div>
          <p>
            <b data-remove-name /> participa y además es <b data-remove-where />. Si lo quitas:
          </p>
          <ul>
            <li>El equipo queda incompleto y su cupo vuelve a la lista.</li>
            <li>Su MMR deja de contar para el tope del equipo.</li>
            <li>Puedes volver a añadirlo desde «Añadir participantes».</li>
          </ul>
          <p class="warn">Esta acción se puede deshacer: vuelve a añadirlo y reasigna el capitán si hacía falta.</p>
        </div>
        <footer>
          <button class="btn" type="button" data-remove-close>
            Cancelar
          </button>
          <form method="post" data-remove-form>
            <input type="hidden" name="confirmar" value="1" />
            <button class="btn danger" type="submit">
              Quitar de todas formas
            </button>
          </form>
        </footer>
      </dialog>

      {removing ? (
        <>
          <dialog class="draft-modal draft-remove" id="removeDialog" data-auto-open open aria-labelledby="removeTitle">
            <header>
              <div>
                <h2 id="removeTitle">Quitar a {removing.name}</h2>
              </div>
              <a class="close" href={base} aria-label="Cerrar">
                ×
              </a>
            </header>
            <div class="draft-remove-body">
              <div class="draft-remove-who">
                <span class="draft-who">
                  <b>{removing.name}</b>
                  <small>
                    {removing.dotaNick ? `Dota: ${removing.dotaNick}` : 'Sin ID de Dota'} · {removing.region ?? 'sin región'} ·{' '}
                    {fmt(removing.mmr)} MMR
                  </small>
                </span>
                {removeWhere ? <span class="draft-pill">{removeWhere}</span> : null}
              </div>
              <p>
                {removing.name} participa y además es <b>{removeWhere}</b>. Si lo quitas:
              </p>
              <ul>
                <li>
                  El <b>{removeWhere.replace(/^(capitán|jugador) de /, '')} queda incompleto</b>
                  {removeWhere.startsWith('capitán') ? ' y no podrás girar la ruleta hasta elegir otro capitán' : ' y su cupo vuelve a la lista'}.
                </li>
                <li>Su MMR deja de contar para el tope del equipo.</li>
                <li>Puedes volver a añadirlo desde «Añadir participantes».</li>
              </ul>
              <p class="warn">Esta acción se puede deshacer: vuelve a añadirlo y reasigna el capitán si hacía falta.</p>
            </div>
            <footer>
              <a class="btn" href={base}>
                Cancelar
              </a>
              <form method="post" action={`${base}/participantes/${removing.id}/eliminar`}>
                <input type="hidden" name="confirmar" value="1" />
                <button class="btn danger" type="submit">
                  Quitar de todas formas
                </button>
              </form>
            </footer>
          </dialog>
          <noscript>
            <div class="card stack">
              <h2>Quitar a {removing.name}</h2>
              <p>
                {removing.name} es {removeWhere}. Si lo quitas, su equipo queda incompleto.
              </p>
              <div class="actions">
                <a class="btn" href={base}>
                  Cancelar
                </a>
                <form method="post" action={`${base}/participantes/${removing.id}/eliminar`}>
                  <input type="hidden" name="confirmar" value="1" />
                  <button class="btn danger" type="submit">
                    Quitar de todas formas
                  </button>
                </form>
              </div>
            </div>
          </noscript>
        </>
      ) : null}
    </>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 02 · Add participants (modal): search plus role, region, medal and pool status filters, all in the browser,
// and «Añadir los N filtrados», which confirms the exact list before adding it in one request (S12).

const AddParticipantsDialog: FC<{
  tournament: Tournament;
  state: DraftState;
  available: AvailablePlayer[];
  withoutMmr: NoMmrPlayer[];
  medalOf: MedalOf;
  needed: number;
}> = ({ tournament, state, available, withoutMmr, medalOf, needed }) => {
  const rows = [...available].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const medals = new Map(rows.map((player) => [player.id, medalOf(player.mmr)]));
  // Medal chips only for the tiers somebody is in, highest first: an empty chip would filter to nothing.
  const tiers = MEDAL_ORDER.filter((key) => rows.some((player) => medals.get(player.id)?.medal === key)).reverse();
  const inPrevia = [...state.participants].sort((a, b) => b.mmr - a.mmr);
  const count = state.participants.length;
  const diff = needed - count;
  // Descartado starts off (user choice, L32): those rows are rendered hidden and appear when the chip is pressed.
  const statusOn = (status: string) => status !== 'descartado';
  const visible = rows.filter((player) => statusOn(player.status ?? '')).length;
  return (
    <>
    <dialog class="draft-modal draft-add" id="addParticipants" aria-labelledby="addTitle" aria-describedby="addDesc" data-filter-scope>
      <header>
        <div>
          <h2 id="addTitle">Añadir participantes</h2>
          <p id="addDesc">Bolsa de jugadores · solo se pueden añadir jugadores con MMR.</p>
        </div>
        <button class="close" type="button" data-draft-close aria-label="Cerrar">
          ×
        </button>
      </header>
      <div class="draft-add-filters">
        <SearchBox placeholder="Buscar por nombre o alias de Dota (sin tildes también)" label="Buscar en la bolsa" />
        <div class="draft-add-frow">
          <div class="draft-filters" role="group" aria-label="Rol">
            <RoleChips label="Rol" />
          </div>
          <div class="draft-filters" role="group" aria-label="Región">
            <RegionChips regions={regionsOf([...rows, ...withoutMmr])} label="Región" />
          </div>
        </div>
        {tiers.length > 0 ? (
          <div class="draft-filters" role="group" aria-label="Medalla">
            <span class="draft-filters-l">Medalla</span>
            {tiers.map((key) => (
              <button class="draft-filter" type="button" aria-pressed="false" data-filter-tier={key}>
                {MEDAL_NAMES[key]}
              </button>
            ))}
          </div>
        ) : null}
        <div class="draft-add-frow draft-add-bulkrow">
          <div class="draft-filters" role="group" aria-label="Estado en la bolsa">
            <StatusChips label="Estado" pressed={statusOn} counts={countBy(rows.map((player) => player.status ?? ''))} />
          </div>
          <button class="btn sm pri" type="button" data-draft-bulk-open disabled={visible === 0}>
            ＋ Añadir los <span data-draft-bulk-count>{visible}</span> filtrados
          </button>
        </div>
      </div>
      <div class="draft-modal-list" data-draft-candidates>
        <div class="draft-grp">
          <span>
            Disponibles · <span data-filter-count>{visible}</span>
          </span>
          <span>Orden: MMR ↓</span>
        </div>
        {rows.length === 0 ? <p class="draft-empty">No quedan jugadores con MMR fuera de la previa.</p> : null}
        {rows.map((player) => {
          const medal = medals.get(player.id) ?? null;
          return (
            <div
              class="draft-mrow"
              {...filterAttrs(player, medal, player.status ?? '')}
              data-id={String(player.id)}
              data-mmr={String(player.mmr)}
              hidden={!statusOn(player.status ?? '')}
            >
              <span class="nm">
                {player.name}
                <small>
                  {player.region ?? 'sin región'} · {player.dotaNick ? `Dota: ${player.dotaNick}` : 'sin ID de Dota'}
                  <span class="ok-text" data-draft-added-note hidden>
                    {' '}
                    · añadido ahora
                  </span>
                </small>
              </span>
              {player.status ? <StatusPill status={player.status} /> : <span />}
              <MedalPill medal={medal} />
              <Roles roles={player.roles} />
              <span class="mmr">{fmt(player.mmr)}</span>
              <form method="post" action={`/admin/t/${tournament.id}/previa/participantes`} class="act">
                <input type="hidden" name="playerId" value={String(player.id)} />
                <button class="btn sm" type="submit" aria-label={`Añadir a ${player.name}`}>
                  ＋ Añadir
                </button>
              </form>
              <p class="draft-row-error" data-draft-row-error role="alert" hidden />
            </div>
          );
        })}
        <p class="draft-filter-empty" data-filter-empty hidden>
          Ningún jugador coincide con la búsqueda.
        </p>
        {inPrevia.length > 0 ? (
          <details class="draft-fold">
            <summary>
              <span>
                <b>Ya en la previa · {inPrevia.length}</b>
                <span class="names">
                  {inPrevia
                    .slice(0, 8)
                    .map((player) => player.name)
                    .join(', ')}
                  {inPrevia.length > 8 ? '…' : ''}
                </span>
              </span>
              <span class="btn sm" aria-hidden="true">
                <span class="show">Mostrar</span>
                <span class="hide">Ocultar</span>
              </span>
            </summary>
            <p>{inPrevia.map((player) => `${player.name} (${fmt(player.mmr)})`).join(' · ')}</p>
          </details>
        ) : null}
        {withoutMmr.length > 0 ? (
          <>
            <div class="draft-grp">
              <span>Sin MMR · {withoutMmr.length}</span>
              <span>no se pueden añadir</span>
            </div>
            {withoutMmr.map((player) => (
              <div class="draft-mrow dis" aria-disabled="true">
                <span class="nm">
                  {player.name} <small>· {player.region ?? 'sin región'}</small>{' '}
                  {player.status ? <StatusPill status={player.status} /> : null}
                </span>
                <span class="nommr">
                  Sin MMR: no puede participar. <a href={`/admin/bolsa/${player.id}/editar`}>Cargar MMR en la Bolsa</a>
                </span>
              </div>
            ))}
          </>
        ) : null}
      </div>
      <footer>
        <div class="cnt" role="status" aria-live="polite">
          <span>
            <b data-draft-count>{count}</b> en la previa
          </span>
          <span class="ok-text" data-draft-added hidden />
          <span class={diff === 0 ? 'ok-text' : 'gold-text'} data-draft-missing data-needed={String(needed)} data-teams={String(state.settings.teams)}>
            {diff === 0 ? 'Justo para' : diff > 0 ? `${plural(diff, 'Falta', 'Faltan')} ${diff} para` : `${plural(-diff, 'Sobra', 'Sobran')} ${-diff} para`}{' '}
            {state.settings.teams} × {DRAFT_TEAM_SIZE}
          </span>
        </div>
        <div class="end">
          <button class="btn pri" type="button" data-draft-close>
            Listo
          </button>
          <span class="draft-note">
            No se cierra al hacer clic fuera: usa <kbd>Esc</kbd>, ✕ o «Listo».
          </span>
        </div>
      </footer>
    </dialog>

    {/* Filled by the browser with the rows visible when «Añadir los N filtrados» is clicked; it opens on top of the
        add dialog and, like it, never closes on a backdrop click. */}
    <dialog class="draft-modal draft-bulk" id="addBulkConfirm" aria-labelledby="bulkTitle" aria-describedby="bulkDesc" data-action={`/admin/t/${tournament.id}/previa/participantes/lote`}>
      <header>
        <div>
          <h2 id="bulkTitle">Añadir los filtrados</h2>
          <p id="bulkDesc">
            Se añadirán <b data-bulk-count>0</b> <span data-bulk-noun>jugadores</span> a la previa.
          </p>
        </div>
        <button class="close" type="button" data-bulk-close aria-label="Cerrar">
          ×
        </button>
      </header>
      <ol class="draft-bulk-list" data-bulk-list />
      <p class="draft-bulk-total">
        MMR sumado: <b data-bulk-mmr>0</b>
      </p>
      <p class="draft-row-error draft-bulk-error" data-bulk-error role="alert" hidden />
      <footer>
        <span class="draft-note">Los que no se puedan añadir quedan en la lista con el motivo.</span>
        <div class="draft-bulk-actions">
          <button class="btn" type="button" data-bulk-close>
            Cancelar
          </button>
          <button class="btn pri" type="button" data-bulk-confirm>
            Añadir <span data-bulk-count>0</span>
          </button>
        </div>
      </footer>
    </dialog>
    </>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 03 · Board

/** Pick history with the facts the organizer cares about: who completed a team and who passed the cap. */
function pickFacts(state: DraftState) {
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const cap = state.settings.mmrCap;
  const facts = new Map<number, { completes: boolean; over: boolean }>();
  for (const team of draftTeams(state)) {
    let total = team.captainId === null ? 0 : (byId.get(team.captainId)?.mmr ?? 0);
    let size = team.captainId === null ? 0 : 1;
    for (const pick of state.picks.filter((entry) => entry.slot === team.slot).sort((a, b) => a.pickNumber - b.pickNumber)) {
      total += byId.get(pick.playerId)?.mmr ?? 0;
      size += 1;
      facts.set(pick.pickNumber, { completes: size === DRAFT_TEAM_SIZE, over: total > cap });
    }
  }
  return facts;
}

const TeamCard: FC<{
  team: DraftTeam;
  cap: number;
  medalOf: MedalOf;
  mode: 'board' | 'confirm';
  turn?: boolean;
}> = ({ team, cap, medalOf, mode, turn = false }) => {
  const over = team.mmr > cap;
  const left = cap - team.mmr;
  const count = team.players.length;
  const board = mode === 'board';
  const fullOut = board && team.full;
  return (
    <article
      class={`draft-team${over ? ' over' : ''}${fullOut ? ' full' : ''}${turn ? ' turn' : ''}`}
      style={`--tc:${teamColor(team.slot)}`}
      aria-label={`${team.name}, ${count} de ${DRAFT_TEAM_SIZE}${team.full ? ', completo' : ''}, ${fmt(team.mmr)} de ${fmt(cap)} MMR`}
      data-team-slot={String(team.slot)}
    >
      <header>
        <Badge slot={team.slot} />
        <h3>{team.name}</h3>
        {board ? (
          team.full ? (
            <span class="draft-pill ok">
              <LockIcon />
              Completo {count}/{DRAFT_TEAM_SIZE}
            </span>
          ) : (
            <span class={`draft-pill${over ? ' bad' : ''}`}>
              {count}/{DRAFT_TEAM_SIZE}
            </span>
          )
        ) : over ? (
          <span class="draft-pill bad">Sobre tope</span>
        ) : team.full ? (
          <span class="draft-pill ok">✓ Completo</span>
        ) : (
          <span class="draft-pill bad">
            {plural(team.slotsLeft, 'Falta', 'Faltan')} {team.slotsLeft}
          </span>
        )}
      </header>
      <ol>
        {team.players.map((player, index) => (
          <li class="draft-slot">
            <span class="i">{index + 1}</span>
            <span class="nm">
              {player.id === team.captainId ? (
                <span class="capm" title="Capitán" aria-label="Capitán">
                  C
                </span>
              ) : null}
              <b>{player.name}</b>
              <MedalPill medal={medalOf(player.mmr)} short />
            </span>
            <span class="num">{fmt(player.mmr)}</span>
          </li>
        ))}
        {Array.from({ length: team.slotsLeft }, (_, index) => (
          <li class="draft-slot empty">
            <span class="i">{count + index + 1}</span>
            <span class="nm">Cupo libre</span>
            <span class="num">{over ? 'ya sobre el tope' : `≤ ${fmt(left)}`}</span>
          </li>
        ))}
      </ol>
      <div class="sum">
        <div class="l">
          <span>
            <b>{fmt(team.mmr)}</b> / {fmt(cap)}
          </span>
          {over ? (
            <span class="bad-text">+{fmt(-left)} sobre el tope</span>
          ) : mode === 'confirm' ? (
            <span class="ok-text">dentro · sobran {fmt(left)}</span>
          ) : team.full ? (
            <span>sobran {fmt(left)}</span>
          ) : (
            <span>quedan {fmt(left)}</span>
          )}
        </div>
        <BudgetBar mmr={team.mmr} cap={cap} slot={team.slot} label={`${Math.round((team.mmr / cap) * 100)} % del tope`} />
      </div>
      {fullOut ? (
        <div class="out">
          <LockIcon />
          Fuera de la ruleta · ya no puede salir
        </div>
      ) : null}
    </article>
  );
};

export const DraftBoardView: FC<{
  state: DraftState;
  teams: DraftTeam[];
  free: DraftPlayer[];
  missing: { slot: number; missing: number }[];
  turnOpen: boolean;
  tournament: Tournament;
  medalCuts?: readonly MedalCut[];
}> = ({ state, teams, free, missing, turnOpen, tournament, medalCuts }) => {
  const medalOf = medalReader(medalCuts);
  const pending = state.settings.pendingSlot;
  const confirmed = state.settings.status === 'confirmed';
  const direct = directSlot(state);
  const pendingIsDirect = pending !== null && pending === direct;
  const base = `/admin/t/${tournament.id}/previa`;
  const cap = state.settings.mmrCap;
  const readiness = draftReadiness(state);
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const history = [...state.picks].sort((a, b) => b.pickNumber - a.pickNumber);
  const facts = pickFacts(state);
  const last = history[0];
  const lastPlayer = last ? byId.get(last.playerId) : undefined;
  const canUndo = !confirmed && last !== undefined && (pending === null || pendingIsDirect);
  const open = teams.filter((team) => !team.full);
  const fullTeams = teams.filter((team) => team.full);
  const overOpen = open.filter((team) => team.mmr > cap);
  const freeSorted = [...free].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const publicPath = `/t/${tournament.slug}/libres`;
  const pendingTeam = teams.find((team) => team.slot === pending);
  return (
    <>
      <div class="head draft-head">
        <div>
          <Crumb>
            {confirmed ? <span class="draft-pill ok">Confirmada</span> : <span class="draft-pill live">En vivo</span>} {tournament.name} ·{' '}
            {confirmed ? 'equipos de la liga' : 'Ruleta al azar'}
          </Crumb>
          <h1>
            Previa <em>·</em> Tablero
          </h1>
        </div>
        <div class="actions">
          <div class="draft-copy" role="group" aria-label="Link público">
            <span>Link público&nbsp;</span>
            <a href={publicPath} target="_blank" rel="noopener">
              <code>{publicPath}</code>
            </a>
            <button class="btn sm" type="button" data-draft-copy={publicPath}>
              Copiar
            </button>
          </div>
          {canUndo && last ? (
            <form method="post" action={`${base}/ruleta/deshacer`}>
              <button class="btn" type="submit" title={`Deshacer #${last.pickNumber} ${lastPlayer?.name ?? ''} → ${teamName(last.slot)}`}>
                ↶ Deshacer #{last.pickNumber} · {lastPlayer?.name ?? '—'}
              </button>
            </form>
          ) : null}
          {confirmed ? (
            <a class="btn pri draft-spin-link" href={`/admin/t/${tournament.id}/resultados`}>
              Ir a Resultados
            </a>
          ) : open.length === 0 ? (
            <a class="btn pri draft-spin-link" href={`${base}/confirmar`}>
              Revisar y confirmar
            </a>
          ) : pending !== null && !pendingIsDirect ? (
            <a class="btn pri draft-spin-link" href="?turno=1">
              Continuar turno · {teamName(pending)}
            </a>
          ) : pendingIsDirect ? (
            <a class="btn pri draft-spin-link" href="?pantalla=1">
              Asignar a {teamName(pending!)}
            </a>
          ) : readiness.canSpin ? (
            <a class="btn pri draft-spin-link" href="?pantalla=1">
              Girar la ruleta
            </a>
          ) : (
            <a class="btn pri draft-spin-link" href={`${base}#equipos`} title="Falta elegir capitanes">
              Elegir capitanes
            </a>
          )}
        </div>
      </div>

      <DraftSteps state={state} tournament={tournament} current={confirmed ? 4 : 3} />

      <div class="draft-board">
        <div class="draft-board-main">
          <section class="draft-tgrid board" aria-label="Equipos">
            {teams.map((team) => (
              <TeamCard team={team} cap={cap} medalOf={medalOf} mode="board" turn={pending === team.slot} />
            ))}
          </section>
          {!confirmed ? (
            <section class="card draft-round" aria-labelledby="roundTitle">
              <div>
                <h3 id="roundTitle">
                  {open.length === 0 ? 'Ruleta terminada · todos completos' : `En la ruleta · ${open.length} ${plural(open.length, 'equipo', 'equipos')} con cupo`}
                </h3>
                <p>
                  {open.length === 0
                    ? 'Cada equipo tiene sus cinco jugadores: revisa y confirma para pasar a Liga + Playoffs.'
                    : open.length === 1
                      ? `Solo ${open[0]!.name} tiene cupo: elige uno tras otro sin girar hasta llenarse.`
                      : `Azar puro: cada giro sortea entre los equipos con cupo y uno puede volver a salir.${
                          fullTeams.length > 0
                            ? ` ${fullTeams.map((team) => team.name).join(', ')} ${plural(fullTeams.length, 'está completo y queda fuera', 'están completos y quedan fuera')}.`
                            : ''
                        }`}
                </p>
              </div>
              <div class="inwheel">
                {teams.map((team) => (
                  <Badge slot={team.slot} off={team.full} title={team.full ? `${team.name} completo: fuera de la ruleta` : `${team.name} en la ruleta`} />
                ))}
              </div>
              {overOpen.map((team) => (
                <p class="warnline">
                  <span aria-hidden="true">▲</span> {team.name} ya está <b>+{fmt(team.mmr - cap)} sobre el tope</b>: si sale, cualquier elección pedirá
                  confirmación.
                </p>
              ))}
            </section>
          ) : null}
        </div>

        <div class="draft-side-col">
          <section class="card draft-free" aria-labelledby="freeTitle" data-filter-scope>
            <header>
              <h2 id="freeTitle">
                Libres <span class="draft-count">{free.length}</span>
              </h2>
              <div class="draft-seg" role="group" aria-label="Ordenar">
                <button type="button" aria-pressed="true" data-sort="mmr">
                  MMR ↓
                </button>
                <button type="button" aria-pressed="false" data-sort="name">
                  Nombre
                </button>
              </div>
            </header>
            <div class="draft-tools">
              <div class="draft-filters" role="group" aria-label="Filtrar por rol">
                <RoleChips />
              </div>
            </div>
            <div class="draft-free-list" data-sort-list>
              {freeSorted.length === 0 ? <p class="draft-empty">No quedan jugadores libres.</p> : null}
              {freeSorted.map((player) => {
                const medal = medalOf(player.mmr);
                return (
                  <div class="draft-frow" {...filterAttrs(player, medal)} data-mmr={String(player.mmr)}>
                    <div>
                      <div class="nm">
                        {player.name} <small>{player.region ?? ''}</small>
                      </div>
                      <div class="meta">
                        <MedalPill medal={medal} />
                        <Roles roles={player.roles} />
                      </div>
                    </div>
                    <span class="mmr">{fmt(player.mmr)}</span>
                  </div>
                );
              })}
              <p class="draft-filter-empty" data-filter-empty hidden>
                Nadie con ese rol.
              </p>
            </div>
          </section>

          <section class="card draft-hist" aria-labelledby="histTitle">
            <header>
              <h2 id="histTitle">Historial</h2>
              <span class="muted">
                {history.length} {plural(history.length, 'elección', 'elecciones')}
              </span>
            </header>
            <ol>
              {pendingTeam ? (
                <li class="next">
                  <span class="no">#{state.picks.length + 1}</span>
                  <Badge slot={pendingTeam.slot} />
                  <span>{pendingTeam.name} · eligiendo…</span>
                  <span />
                </li>
              ) : null}
              {history.length === 0 && !pendingTeam ? <li class="draft-empty">Sin elecciones todavía.</li> : null}
              {history.map((pick) => {
                const player = byId.get(pick.playerId);
                const fact = facts.get(pick.pickNumber);
                return (
                  <li>
                    <span class="no">#{pick.pickNumber}</span>
                    <Badge slot={pick.slot} />
                    <span>
                      {player?.name ?? '—'}
                      {fact?.completes ? <span class="flag ok"> · completa {teamName(pick.slot)}</span> : null}
                      {fact?.over ? <span class="flag"> · sobre tope, confirmado</span> : null}
                    </span>
                    <span class="num muted">{player ? fmt(player.mmr) : ''}</span>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>

      <div class="draft-foot">
        <span class="muted">
          {missing.length > 0 && !confirmed
            ? 'Cada elección se guarda al instante. Si cierras la página, al volver sigues donde estabas.'
            : confirmed
              ? 'La previa está confirmada: los equipos juegan la liga.'
              : 'Todos los equipos están completos: revisa y confirma.'}
        </span>
        <div class="actions">
          <a class="btn" href={base}>
            Ver configuración
          </a>
          {confirmed ? (
            <details class="pool-confirm">
              <summary class="btn danger">Reabrir previa</summary>
              <form method="post" action={`${base}/reabrir`}>
                <p class="err-text">Quita los equipos y el fixture generados para corregir elecciones. Solo funciona si no hay resultados cargados.</p>
                <button class="btn danger" type="submit">
                  Reabrir y corregir
                </button>
              </form>
            </details>
          ) : null}
          {pending !== null && !turnOpen && !pendingIsDirect ? (
            <a class="btn pri" href="?turno=1">
              Continuar turno
            </a>
          ) : null}
        </div>
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 04 / 09 · Full-screen wheel, the turn and the direct assignment

const WHEEL_R = 262;

/**
 * Where a slice label sits for a given disc rotation: the labels live outside the rotating group, so they
 * stay upright; the browser moves them with the same formula on every frame of a spin.
 */
const labelPos = (slot: number, count: number, rotation: number, radius: number) => {
  const angle = (((slot - 0.5) * 360) / count + rotation) * (Math.PI / 180);
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
};

/** Rotation that leaves a slot centred under the pointer (angles clockwise from the top). */
const landedRotation = (slot: number, count: number) => (360 - ((slot - 0.5) * 360) / count) % 360;

const DraftWheel: FC<{
  teams: DraftTeam[];
  captainOf: (team: DraftTeam) => string;
  /** The team the wheel shows as landed (or lit in a direct assignment). */
  landed: number | null;
  calm: boolean;
  hubKicker: string;
  hubLetter: string;
}> = ({ teams, captainOf, landed, calm, hubKicker, hubLetter }) => {
  const count = teams.length;
  const step = 360 / count;
  const rotation = landed !== null ? landedRotation(landed, count) : 0;
  const at = (angle: number, radius: number) => {
    const rad = (angle * Math.PI) / 180;
    return `${(radius * Math.sin(rad)).toFixed(2)} ${(-radius * Math.cos(rad)).toFixed(2)}`;
  };
  const slice = (slot: number) =>
    `M0 0 L${at((slot - 1) * step, WHEEL_R)} A${WHEEL_R} ${WHEEL_R} 0 ${step > 180 ? 1 : 0} 1 ${at(slot * step, WHEEL_R)} Z`;
  // Fewer slices leave room for bigger labels; past eight teams only the letter fits.
  const big = count <= 8;
  const fontSize = count <= 4 ? 30 : count <= 6 ? 26 : count <= 8 ? 21 : count <= 12 ? 30 : 24;
  const labelRadius = count <= 4 ? 150 : count <= 8 ? 168 : 200;
  const color = landed !== null ? teamColor(landed) : 'var(--gold)';
  return (
    <div class={`draft-wheel${calm ? ' calm' : ''}`} style={`--tc:${color}`} data-wheel data-count={String(count)} data-label-r={String(labelRadius)}>
      <svg
        viewBox="-300 -300 600 600"
        role="img"
        aria-label={`Ruleta de ${count} equipos${teams.some((team) => team.full) ? `; ${teams.filter((team) => team.full).map((team) => team.name).join(', ')} sin cupo` : ''}`}
      >
        <defs>
          <pattern id="draftHatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="12" height="12" fill="var(--panel-2)" />
            <line x1="0" y1="0" x2="0" y2="12" stroke="var(--line)" stroke-width="5" />
          </pattern>
        </defs>
        <circle r="296" fill="var(--panel)" stroke="var(--line)" stroke-width="2" />
        <g class="w-ticks" stroke="var(--gold)" stroke-width="2" opacity=".55">
          {Array.from({ length: 72 }, (_, index) => (
            <line x1="0" y1="-276" x2="0" y2={index % 6 === 0 ? '-290' : '-284'} transform={`rotate(${index * 5})`} />
          ))}
        </g>
        <g class="w-disc" id="draftDisc" transform={`rotate(${rotation.toFixed(2)})`} data-rotation={rotation.toFixed(2)}>
          {teams.map((team) => (
            <path
              d={slice(team.slot)}
              fill={team.full || (calm && team.slot !== landed) ? 'url(#draftHatch)' : teamColor(team.slot)}
              stroke="var(--bg)"
              stroke-width="3"
              data-slice={String(team.slot)}
              data-off={team.full ? '1' : undefined}
            />
          ))}
          <path class="w-win" d={landed !== null ? slice(landed) : 'M0 0'} fill="none" stroke="var(--fg)" stroke-width="6" stroke-linejoin="round" data-wheel-win />
        </g>
        <circle r={WHEEL_R} fill="none" stroke="var(--gold)" stroke-width="3" opacity={calm ? '.5' : undefined} />
        <g class="w-labels" aria-hidden="true">
          {teams.map((team) => {
            const position = labelPos(team.slot, count, rotation, labelRadius);
            const off = team.full || (calm && team.slot !== landed);
            const lit = calm && team.slot === landed;
            return (
              <g
                class={`w-label${off ? ' off' : ''}${lit ? ' lit' : ''}`}
                data-wheel-label={String(team.slot)}
                transform={`translate(${position.x.toFixed(1)} ${position.y.toFixed(1)})`}
              >
                <text class="t" text-anchor="middle" y={big ? '-4' : '0'} dominant-baseline={big ? undefined : 'central'} font-size={String(calm && !lit ? Math.round(fontSize * 0.75) : fontSize)}>
                  {big ? team.name.toUpperCase() : slotLetter(team.slot)}
                </text>
                {big ? (
                  off ? (
                    <g class="lock" transform="translate(0 17)">
                      <rect x="-46" y="-10" width="92" height="20" rx="10" />
                      <path d="M-39 -1.5h8v6h-8z M-37 -1.5v-2a2 2 0 0 1 4 0v2" fill="none" stroke="currentColor" stroke-width="1.3" />
                      <text text-anchor="middle" x="8" y="4">
                        COMPLETO
                      </text>
                    </g>
                  ) : (
                    <text class="s" text-anchor="middle" y="16">
                      {captainOf(team)}
                    </text>
                  )
                ) : null}
              </g>
            );
          })}
        </g>
        <g class="w-hub">
          <circle r="66" fill="var(--panel)" stroke="var(--tc)" stroke-width="4" />
          <text class="k" text-anchor="middle" y="-28" data-wheel-kicker>
            {hubKicker}
          </text>
          <text class="l" text-anchor="middle" y="24" data-wheel-hub>
            {hubLetter}
          </text>
        </g>
        <polygon points="-20,-304 20,-304 0,-252" fill="var(--gold)" stroke="var(--bg)" stroke-width="4" stroke-linejoin="round" />
      </svg>
    </div>
  );
};

/** Bottom strip of the turn screen: every team with its budget, the one picking highlighted. */
const TeamStrip: FC<{ teams: DraftTeam[]; cap: number; captainOf: (team: DraftTeam) => string; now: number | null }> = ({
  teams,
  cap,
  captainOf,
  now,
}) => (
  <footer class="draft-strip" aria-label="Presupuesto de los equipos" style={`--cols:${Math.min(Math.max(teams.length, 6), 8)}`}>
    {teams.map((team) => {
      const over = team.mmr > cap;
      return (
        <div
          class={`st${team.full ? ' full' : ''}${team.slot === now ? ' now' : ''}${over ? ' over' : ''}`}
          style={`--tc:${teamColor(team.slot)}`}
          data-strip-slot={String(team.slot)}
        >
          <Badge slot={team.slot} />
          <span class="n">
            {team.name}
            <span class="who" data-strip-who>
              {team.slot === now ? (
                <>
                  {' '}
                  · <span class="gold-text">eligiendo</span>
                </>
              ) : null}
            </span>
            <small>
              {captainOf(team)} · {team.players.length}/{DRAFT_TEAM_SIZE}
              {team.full && over ? ' · sobre tope' : ''}
            </small>
          </span>
          <span class="v">
            <b>{fmt(team.mmr)}</b>
            {team.full ? (
              <span class="done">
                <LockIcon />
                Completo
              </span>
            ) : over ? (
              <span class="bad-text">+{fmt(team.mmr - cap)}</span>
            ) : (
              <span>quedan {fmt(cap - team.mmr)}</span>
            )}
          </span>
          <BudgetBar mmr={team.mmr} cap={cap} slot={team.slot} />
        </div>
      );
    })}
  </footer>
);

/** Cap preview of a pick: the equation, the verdict and a bar where the gold part fits and the red one passes. */
const fitText = (teamMmr: number, playerMmr: number, cap: number) => {
  const excess = teamMmr + playerMmr - cap;
  return excess > 0 ? { cls: 'fout', text: `+${fmt(excess)} sobre tope` } : { cls: 'fin', text: `entra · sobran ${fmt(-excess)}` };
};

const PickerOptions: FC<{ free: DraftPlayer[]; team: DraftTeam | null; cap: number; medalOf: MedalOf }> = ({ free, team, cap, medalOf }) => (
  <div class="draft-opts" role="radiogroup" aria-label="Jugadores libres" data-draft-options>
    {free.map((player, index) => {
      const medal = medalOf(player.mmr);
      const fit = team ? fitText(team.mmr, player.mmr, cap) : null;
      return (
        <label
          class="draft-opt"
          {...filterAttrs(player, medal)}
          data-id={String(player.id)}
          data-mmr={String(player.mmr)}
          data-medal={medal?.label ?? ''}
          data-role-text={player.roles.map(positionShort).join(' ')}
        >
          <input type="radio" name="playerId" value={String(player.id)} checked={index === 0} class="sr-only" />
          <span class="nm">
            <b>{player.name}</b> <small>{player.region ?? ''}</small> <MedalPill medal={medal} /> <Roles roles={player.roles} />
          </span>
          <span class="mmr">{fmt(player.mmr)}</span>
          <span class={`fit ${fit?.cls ?? ''}`} data-fit>
            {fit?.text ?? ''}
          </span>
        </label>
      );
    })}
  </div>
);

const CapPreview: FC<{ team: DraftTeam | null; first: DraftPlayer | null; cap: number }> = ({ team, first, cap }) => {
  // The bar spans 125 % of the cap, so the cap line sits at 80 % and an excess still shows.
  const scale = cap * 1.25;
  const base = team?.mmr ?? 0;
  const total = base + (first?.mmr ?? 0);
  const excess = total - cap;
  const pct = (value: number) => `${((Math.max(0, Math.min(scale, value)) / scale) * 100).toFixed(2)}%`;
  return (
    <div class="draft-prev" data-draft-preview data-scale={String(scale)}>
      <div class="eq">
        <span>
          <span data-pv-base>{fmt(base)}</span> + <b data-pv-player>{first ? `${first.name} ${fmt(first.mmr)}` : '—'}</b> ={' '}
          <b data-pv-total>{fmt(total)}</b> / {fmt(cap)}
        </span>
        <span class={`verdict ${excess > 0 ? 'bad-text' : 'ok-text'}`} data-pv-verdict>
          {first ? (excess > 0 ? `Se pasa por ${fmt(excess)}` : `Entra · sobran ${fmt(-excess)}`) : ''}
        </span>
      </div>
      <div class="pbar" aria-hidden="true">
        <i data-pv-bar-base style={`left:0;width:${pct(Math.min(base, cap))};background:var(--tc)`} />
        <i data-pv-bar-in style={`left:${pct(Math.min(base, cap))};width:${pct(Math.max(0, Math.min(cap, total) - base))};background:var(--gold)`} />
        <i data-pv-bar-out style={`left:${pct(cap)};width:${pct(Math.max(0, total - cap))};background:var(--loss)`} />
        <span class="capl" style="left:80%" />
      </div>
    </div>
  );
};

/** 05 · The over-cap warning, big enough for the stream; the browser fills it with the chosen pick. */
const OverCapDialog: FC<{ cap: number }> = ({ cap }) => (
  <dialog class="draft-overcap" id="draftOverCap" aria-labelledby="overTitle" aria-describedby="overBody" data-cap={String(cap)}>
    <div class="head">
      <span class="ico" aria-hidden="true">
        !
      </span>
      <span class="k">Aviso de tope · no bloquea</span>
      <h2 id="overTitle">
        <span data-oc-team /> se pasa del tope{' '}
        <em>
          por <span data-oc-excess />
        </em>
      </h2>
    </div>
    <div class="body" id="overBody">
      <div class="math" aria-label="Cálculo">
        <div>
          <b data-oc-base />
          <span data-oc-base-l />
        </div>
        <i aria-hidden="true">+</i>
        <div>
          <b data-oc-mmr />
          <span data-oc-player-l />
        </div>
        <i aria-hidden="true">=</i>
        <div>
          <b data-oc-total />
          <span data-oc-total-l />
        </div>
        <i aria-hidden="true">−</i>
        <div class="x">
          <b>{fmt(cap)}</b>
          <span data-oc-cap-l />
        </div>
      </div>
      <div>
        <div class="bigbar" role="img" data-oc-bar>
          <i data-oc-b1 />
          <i data-oc-b2 />
          <i data-oc-b3 />
          <span class="capl" data-oc-capl />
        </div>
        <div class="scale">
          <span>0</span>
          <span>Tope {fmt(cap)}</span>
          <span data-oc-max />
        </div>
      </div>
      <div class="alt" data-oc-alt />
    </div>
    <div class="foot">
      <p>
        Si lo asignas, <span data-oc-team /> queda marcado en rojo en el tablero, en la revisión final y en el link público.
      </p>
      <div class="btns">
        <button class="btn force" type="button" data-oc-force>
          Asignar igual
        </button>
        <button class="btn pri" type="button" data-oc-other autofocus>
          Elegir a otro
        </button>
      </div>
    </div>
  </dialog>
);

export const DraftTurnDialog: FC<{
  state: DraftState;
  teams: DraftTeam[];
  free: DraftPlayer[];
  tournament: Tournament;
  animate: boolean;
  medalCuts?: readonly MedalCut[];
}> = ({ state, teams, free, tournament, animate, medalCuts }) => {
  const medalOf = medalReader(medalCuts);
  const pending = state.settings.pendingSlot;
  const team = teams.find((candidate) => candidate.slot === pending) ?? null;
  const direct = team !== null && directSlot(state) === team.slot;
  const confirmed = state.settings.status === 'confirmed';
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const captainName = (entry: DraftTeam) => (entry.captainId === null ? 'sin capitán' : (byId.get(entry.captainId)?.name ?? 'sin capitán'));
  const captainMedal = (entry: DraftTeam) => (entry.captainId === null ? null : medalOf(byId.get(entry.captainId)?.mmr ?? 0));
  const cap = state.settings.mmrCap;
  const picksTotal = teams.length * (DRAFT_TEAM_SIZE - 1);
  const openTeams = teams.filter((entry) => !entry.full);
  const fullTeams = teams.filter((entry) => entry.full);
  const allFull = openTeams.length === 0;
  const freeSorted = [...free].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const first = freeSorted[0] ?? null;
  const base = `/admin/t/${tournament.id}/previa`;
  // A reopened pending turn is drawn already landed; an animated reveal (?giro=1, the no-fetch path) starts
  // from rest and spins to the winner in the browser.
  const landed = team !== null && !animate ? team.slot : null;
  const meta = (
    <span class="meta">
      <b>
        {state.picks.length} de {picksTotal} elecciones
      </b>{' '}
      ·{' '}
      {allFull
        ? 'todos los equipos completos'
        : direct
          ? `solo ${team!.name} tiene cupo`
          : `al azar entre ${plural(openTeams.length, 'el equipo', `los ${openTeams.length} equipos`)} con cupo`}
    </span>
  );
  const remaining = team ? cap - team.mmr : 0;
  const nextSlot = team ? team.players.length + 1 : 0;
  return (
    <dialog
      class={`draft-turn${direct ? ' direct' : ''}`}
      open
      data-teams={String(state.settings.teams)}
      data-pending={String(team?.slot ?? 0)}
      data-animate={animate ? '1' : '0'}
      data-picks={String(state.picks.length)}
      data-cap={String(cap)}
      aria-labelledby="turnTitle"
    >
      <canvas id="confetti" aria-hidden="true" />
      <header class="draft-turn-top">
        <h2 id="turnTitle" class="ttl">
          Previa <em>·</em> {direct ? 'Asignación directa' : 'Ruleta'}
        </h2>
        {confirmed ? <span class="draft-pill ok">Confirmada</span> : <span class="draft-pill live">En vivo</span>}
        {meta}
        <span class="sp" />
        {!direct ? (
          <button class="btn sm draft-sound" type="button" data-draft-sound aria-pressed="true" title="Sonido del sorteo">
            ♪ Sonido: sí
          </button>
        ) : null}
        <a class="btn sm" href={`${base}/ruleta`}>
          Cerrar (se guarda)
        </a>
      </header>

      {/* Per-slot data for the in-place reveal: the spin answer only carries the slot, name, captain and MMR. */}
      <ul hidden data-turn-teams>
        {teams.map((entry) => {
          const medal = captainMedal(entry);
          return (
            <li
              data-slot={String(entry.slot)}
              data-name={entry.name}
              data-captain={captainName(entry)}
              data-medal={medal?.label ?? ''}
              data-medal-key={medal?.medal ?? ''}
              data-tier={medal ? TIER[medal.medal] : ''}
              data-mmr={String(entry.mmr)}
              data-size={String(entry.players.length)}
              data-left={String(entry.slotsLeft)}
              data-color={teamColor(entry.slot)}
            />
          );
        })}
      </ul>

      <div class="draft-stage" style={`--tc:${team ? teamColor(team.slot) : 'var(--gold)'}`}>
        <section class="draft-wcol" aria-label={direct ? 'Ruleta en pausa' : 'Ruleta'}>
          <DraftWheel
            teams={teams}
            captainOf={captainName}
            landed={direct ? team!.slot : landed}
            calm={direct || allFull}
            hubKicker={direct ? 'Elige' : allFull ? 'Listo' : landed !== null ? 'Salió' : 'Ruleta'}
            hubLetter={direct ? slotLetter(team!.slot) : allFull ? '✓' : landed !== null ? slotLetter(landed) : '?'}
          />
          {direct ? (
            <div class="draft-solo">
              <b>
                Solo <em>{team!.name}</em> tiene cupo · elige sin girar
              </b>
              <p>
                {fullTeams.length === teams.length - 1 ? `Los otros ${teams.length - 1} equipos están completos.` : 'Es el único equipo con cupo.'} La ruleta
                tendría un único resultado, así que no gira: {team!.name} elige uno tras otro hasta llenar sus cupos.
              </p>
            </div>
          ) : allFull ? null : (
            <>
              {team === null ? (
                <form method="post" action={`${base}/ruleta/girar`} data-draft-spin class="draft-spin-form">
                  <button class="btn pri draft-spinbtn" type="submit" data-draft-spin-button disabled={confirmed}>
                    Girar
                  </button>
                </form>
              ) : (
                <button class="btn pri draft-spinbtn" type="button" disabled title="Asigna al jugador o invalida el giro para volver a girar" data-draft-spin-button>
                  Girar
                </button>
              )}
              <small class="draft-wnote">
                Sortea al azar entre {plural(openTeams.length, 'el equipo', `los ${openTeams.length} equipos`)} con cupo.
                {fullTeams.length > 0
                  ? ` ${fullTeams.map((entry) => entry.name).join(', ')} ${plural(fullTeams.length, 'está completo y nunca sale', 'están completos y nunca salen')}.`
                  : ''}
              </small>
            </>
          )}
        </section>

        <div class="draft-pcol" aria-live="polite">
          {allFull ? (
            <section class="card draft-finish" aria-labelledby="finishTitle">
              <h3 id="finishTitle">
                Todos los equipos completos · {state.picks.length} de {picksTotal} elecciones
              </h3>
              <p>
                {confirmed
                  ? 'La previa ya está confirmada: los equipos juegan la liga.'
                  : `Los ${teams.length} equipos tienen sus cinco jugadores. Revisa los equipos sobre el tope y confirma para pasar a Liga + Playoffs.`}
              </p>
              {confirmed ? (
                <a class="btn pri" href={`${base}/ruleta`}>
                  Ver el tablero
                </a>
              ) : (
                <>
                  <a class="btn pri" href={`${base}/confirmar`}>
                    Revisar y confirmar
                  </a>
                  {state.picks.length > 0 ? (
                    <form method="post" action={`${base}/ruleta/deshacer`}>
                      <button class="btn sm" type="submit">
                        ↶ Deshacer la última elección
                      </button>
                    </form>
                  ) : null}
                </>
              )}
            </section>
          ) : (
            <>
              {direct && team ? (
                <section class="draft-dteam" aria-label={`${team.name} eligiendo`}>
                  <span class="k">
                    Asignación directa ·{' '}
                    {team.slotsLeft === 1
                      ? `elección ${state.picks.length + 1} de ${picksTotal}`
                      : `elecciones ${Array.from({ length: team.slotsLeft }, (_, index) => state.picks.length + 1 + index).join(', ').replace(/, (\d+)$/, ' y $1')} de ${picksTotal}`}
                  </span>
                  <h2>{team.name}</h2>
                  <div class="cap">
                    <span class="muted">Capitán</span>
                    <span>
                      <b>{captainName(team)}</b> <MedalPill medal={captainMedal(team)} />
                    </span>
                  </div>
                  <div class="left">
                    <b>{team.slotsLeft}</b>
                    <span>{plural(team.slotsLeft, 'falta', 'faltan')}</span>
                  </div>
                  <ol class="roster" aria-label={`Plantel de ${team.name}`}>
                    {team.players.map((player) => (
                      <li>
                        <b>
                          {player.id === team.captainId ? (
                            <span class="capm" title="Capitán" aria-label="Capitán">
                              C
                            </span>
                          ) : null}
                          {player.name}
                        </b>
                        <span>{fmt(player.mmr)}</span>
                      </li>
                    ))}
                    {Array.from({ length: team.slotsLeft }, (_, index) => (
                      <li class={`empty${index === 0 ? ' next' : ''}`}>
                        <b>Cupo {team.players.length + index + 1}</b>
                        <span>{index === 0 ? 'siguiente' : 'libre'}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : (
                <>
                  <section class="draft-winner idle" data-turn-idle hidden={team !== null}>
                    <span class="k">La ruleta está lista</span>
                    <h2>Gira para empezar</h2>
                    <p>
                      El capitán que salga elige entre {free.length} {plural(free.length, 'jugador libre', 'jugadores libres')}.
                    </p>
                  </section>
                  <section class="draft-winner" data-turn-winner hidden={team === null} aria-label="Resultado del giro">
                    <span class="k" data-turn-kicker>
                      {team ? `Turno pendiente · giro #${state.picks.length + 1}` : ''}
                    </span>
                    <h2 data-turn-name>{team?.name ?? ''}</h2>
                    <div class="cap">
                      <span class="muted">Capitán</span>
                      <span>
                        <b data-turn-captain>{team ? captainName(team) : ''}</b>{' '}
                        <span data-turn-medal>{team ? <MedalPill medal={captainMedal(team)} /> : null}</span>
                      </span>
                    </div>
                    <div class="nums">
                      <div>
                        <b data-turn-mmr>{team ? fmt(team.mmr) : ''}</b>
                        <span>de {fmt(cap)} MMR</span>
                      </div>
                      <div>
                        <b class="rem" data-turn-rem>
                          {team ? (remaining >= 0 ? fmt(remaining) : `+${fmt(-remaining)}`) : ''}
                        </b>
                        <span data-turn-reml>{remaining >= 0 ? 'le quedan antes del tope' : 'ya sobre el tope'}</span>
                      </div>
                      <div>
                        <b data-turn-slots>{team ? team.slotsLeft : ''}</b>
                        <span data-turn-slotl>{team && team.slotsLeft === 1 ? 'cupo libre' : 'cupos libres'}</span>
                      </div>
                    </div>
                  </section>
                </>
              )}
              <p class="draft-turn-error" data-turn-error role="alert" hidden />

              {/* Always rendered: after an in-place spin the browser fills the team and shows it, no reload. */}
              <form
                method="post"
                action={`${base}/ruleta/asignar`}
                class="card draft-picker"
                data-draft-assign
                data-turn-panel
                data-filter-scope
                hidden={team === null}
                data-direct={direct ? '1' : '0'}
                data-team-mmr={String(team?.mmr ?? 0)}
                data-team-name={team?.name ?? ''}
                data-team-size={String(team?.players.length ?? 0)}
              >
                <div class="lbl2">
                  <h3>
                    Elegir jugador para <span data-turn-name>{team?.name ?? ''}</span>
                    {direct ? ` · cupo ${nextSlot} de ${DRAFT_TEAM_SIZE}` : ''}
                  </h3>
                  <span class="muted">
                    {free.length} {plural(free.length, 'libre', 'libres')} · MMR ↓
                  </span>
                </div>
                <SearchBox placeholder="Buscar libre por nombre o alias" label="Buscar jugador libre" />
                <PickerOptions free={freeSorted} team={team} cap={cap} medalOf={medalOf} />
                <p class="draft-filter-empty" data-filter-empty hidden>
                  Ningún libre coincide con la búsqueda.
                </p>
                {direct && team && free.length === team.slotsLeft && free.length > 1 ? (
                  <p class="hint">
                    Quedan {free.length} libres para {team.slotsLeft} cupos: entran todos y el orden solo decide quién ocupa cada cupo.
                  </p>
                ) : null}
                <CapPreview team={team} first={first} cap={cap} />
                {/* Enabled by «Asignar igual» in the over-cap dialog; without JavaScript the checkbox does the same. */}
                <input type="hidden" name="confirmarSobreTope" value="1" disabled data-draft-over />
                <noscript>
                  <label class="f check">
                    <input type="checkbox" name="confirmarSobreTope" value="1" /> Asignar aunque pase el tope
                  </label>
                </noscript>
                <div class="acts">
                  {direct ? (
                    <button class="btn" type="submit" form="draftUndo" disabled={state.picks.length === 0}>
                      ↶ Deshacer última
                    </button>
                  ) : (
                    <button class="btn danger" type="button" data-draft-invalidate-open>
                      Invalidar giro…
                    </button>
                  )}
                  <button class="btn pri" type="submit" data-draft-assign-button disabled={first === null}>
                    {first && team ? (direct ? `Asignar ${first.name} y seguir` : `Asignar ${first.name} a ${team.name}`) : 'Asignar'}
                  </button>
                </div>
              </form>
              {direct ? <form id="draftUndo" method="post" action={`${base}/ruleta/deshacer`} hidden /> : null}
            </>
          )}
        </div>
      </div>

      <TeamStrip teams={teams} cap={cap} captainOf={captainName} now={team?.slot ?? null} />

      <OverCapDialog cap={cap} />

      {!direct && !allFull ? (
        <dialog class="draft-modal draft-invalidate" id="draftInvalidate" aria-labelledby="invalidateTitle">
          <form method="post" action={`${base}/ruleta/invalidar`}>
            <header>
              <div>
                <h2 id="invalidateTitle">
                  Invalidar el giro de <span data-turn-name>{team?.name ?? ''}</span>
                </h2>
              </div>
              <button class="close" type="button" data-draft-invalidate-close aria-label="Cerrar">
                ×
              </button>
            </header>
            <div class="draft-invalidate-body">
              <p>
                El giro #{state.picks.length + 1} se descarta y se vuelve a sortear entre los equipos con cupo. <b>No se asigna ningún jugador</b> y no se
                borra ninguna elección.
              </p>
              <p class="muted">Solo para emergencias: el capitán no está, la ruleta falló o se transmitió el turno equivocado.</p>
              <label class="f">
                <span>
                  Escribe <b>INVALIDAR</b> para confirmar
                </span>
                <input name="confirmar" placeholder="INVALIDAR" data-draft-word autocomplete="off" />
              </label>
            </div>
            <footer>
              <button class="btn" type="button" data-draft-invalidate-close>
                Cancelar
              </button>
              <button class="btn danger" type="submit" disabled data-draft-invalidate-button>
                Invalidar giro
              </button>
            </footer>
          </form>
        </dialog>
      ) : null}
    </dialog>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 06 · Review before confirming (S7, S11)

/**
 * Every team with its players and total against the cap. The «Revisé los equipos sobre el tope» checkbox
 * exists only when some team passed the cap; the server refuses the confirmation without it.
 */
export const DraftConfirmView: FC<{
  tournament: Tournament;
  state: DraftState;
  teams: DraftTeam[];
  missing: { slot: number; missing: number }[];
  overCap: { slot: number; excess: number }[];
  medalCuts?: readonly MedalCut[];
}> = ({ tournament, state, teams, missing, overCap, medalCuts }) => {
  const medalOf = medalReader(medalCuts);
  const cap = state.settings.mmrCap;
  const base = `/admin/t/${tournament.id}/previa`;
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const facts = pickFacts(state);
  const complete = teams.filter((team) => team.full).length;
  const assigned = teams.reduce((sum, team) => sum + team.players.length, 0);
  const totals = teams.map((team) => team.mmr);
  const average = Math.round(totals.reduce((sum, value) => sum + value, 0) / teams.length);
  const spread = Math.max(...totals) - Math.min(...totals);
  const n = teams.length;
  const legs = tournament.groupLegs ?? 1;
  const matches = ((n * (n - 1)) / 2) * legs;
  const rounds = (n % 2 === 0 ? n - 1 : n) * legs;
  return (
    <>
      <div class="head draft-head">
        <div>
          <Crumb>
            {tournament.name} · {missing.length === 0 ? 'Ruleta terminada' : 'Faltan elecciones'}
          </Crumb>
          <h1>
            Previa <em>·</em> Confirmar equipos
          </h1>
        </div>
        <div class="actions">
          <a class="btn" href={`${base}/ruleta`}>
            ← Volver al tablero
          </a>
        </div>
      </div>

      <DraftSteps state={state} tournament={tournament} current={4} />

      <div class="draft-ccols">
        <div class="draft-board-main">
          <section class="draft-tgrid board" aria-label="Equipos finales">
            {teams.map((team) => (
              <TeamCard team={team} cap={cap} medalOf={medalOf} mode="confirm" />
            ))}
          </section>
          <p class="card draft-reopen">
            <b>¿Hace falta un cambio después?</b> «Reabrir previa» borra los equipos y el fixture generados y vuelve al tablero con estas elecciones. Deja de
            estar disponible en cuanto haya un resultado cargado.
          </p>
        </div>
        <div class="draft-rcol">
          <section class="card" aria-labelledby="sumTitle">
            <h2 id="sumTitle">Resumen</h2>
            <div class="draft-stats">
              <div class="stat">
                <b>
                  {complete} / {n}
                </b>
                <span>equipos completos</span>
              </div>
              <div class="stat">
                <b>{assigned}</b>
                <span>jugadores asignados</span>
              </div>
              <div class="stat">
                <b>{fmt(average)}</b>
                <span>MMR promedio por equipo</span>
              </div>
              <div class="stat">
                <b>{fmt(spread)}</b>
                <span>entre el más fuerte y el más débil</span>
              </div>
            </div>
            {overCap.length > 0 || missing.length > 0 ? (
              <ul class="draft-warns" aria-label="Avisos">
                {missing.map((entry) => (
                  <li>
                    <span class="bad-text" aria-hidden="true">
                      ▲
                    </span>
                    <div>
                      <b>
                        {teamName(entry.slot)} · {plural(entry.missing, 'falta 1 jugador', `faltan ${entry.missing} jugadores`)}
                      </b>
                      <small>Completa la ruleta antes de confirmar.</small>
                    </div>
                  </li>
                ))}
                {overCap.map((entry) => {
                  const accepted = state.picks
                    .filter((pick) => pick.slot === entry.slot && facts.get(pick.pickNumber)?.over)
                    .sort((a, b) => a.pickNumber - b.pickNumber)
                    .map((pick) => `#${pick.pickNumber} ${byId.get(pick.playerId)?.name ?? ''}`.trim());
                  return (
                    <li>
                      <span class="bad-text" aria-hidden="true">
                        ▲
                      </span>
                      <div>
                        <b>
                          {teamName(entry.slot)} · +{fmt(entry.excess)} sobre el tope
                        </b>
                        <small>
                          {accepted.length > 0 ? `Aceptado en ${accepted.join(', ').replace(/, ([^,]+)$/, ' y $1')}.` : 'Aceptado al elegir.'} No bloquea.
                        </small>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
          <section class="card draft-what" aria-labelledby="whatTitle">
            <h2 id="whatTitle">Al confirmar</h2>
            <ol>
              <li>
                Se crean{' '}
                <b>
                  Team A–{slotLetter(n)}
                </b>{' '}
                con estos {DRAFT_TEAM_SIZE} jugadores.
              </li>
              <li>
                Se genera el fixture <b>todos contra todos</b>
                {legs === 2 ? ' (ida y vuelta)' : ''}: {matches} partidos en {rounds} fechas.
              </li>
              <li>
                El torneo sigue como <b>Liga + Playoffs</b>: tabla, top 4, semifinales y final.
              </li>
              <li>Se abren Equipos, Fixture, Resultados y Playoffs.</li>
            </ol>
            <form method="post" action={`${base}/confirmar`} class="draft-confirm-form">
              {missing.length > 0 ? (
                <p class="err-text">Faltan jugadores: {missing.map((entry) => `${teamName(entry.slot)} (${entry.missing})`).join(', ')}.</p>
              ) : null}
              {overCap.length > 0 ? (
                <label class="draft-ack">
                  <input type="checkbox" name="revisado" value="1" required />
                  <span>
                    Revisé {overCap.length === 1 ? 'el equipo' : `los ${overCap.length} equipos`} sobre el tope y {overCap.length === 1 ? 'lo' : 'los'} confirmo así.
                  </span>
                </label>
              ) : null}
              <button class="btn pri block draft-go" type="submit" disabled={missing.length > 0}>
                Confirmar equipos y generar fixture
              </button>
            </form>
          </section>
        </div>
      </div>
    </>
  );
};
