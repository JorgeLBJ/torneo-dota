import type { Child, FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import {
  DRAFT_CAP_DEFAULT,
  DRAFT_TEAM_SIZE,
  DRAFT_TEAMS_MAX,
  DRAFT_TEAMS_MIN,
  SKIP_WORD,
  TEAM_UNKNOWN,
  directSlot,
  draftOpenSlots,
  draftReadiness,
  draftRound,
  draftRounds,
  draftTeams,
  invalidateRoundWord,
  roundPicks,
  roundToInvalidate,
  teamLabel,
  type DraftPlayer,
  type DraftRound,
  type DraftRoundKind,
  type DraftRoundSummary,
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

/** «Prom. 4,840» or «Prom. —»: the average MMR per player of a team (L42). */
const avgText = (average: number | null) => `Prom. ${average === null ? '—' : fmt(average)}`;

/**
 * The team title of every previa card (L42): the captain's name is the title, «Team ?» the small subtitle (the
 * letters are reserved for the playoff). A team without captain reads «Sin capitán».
 */
const TeamTitle: FC<{ team: DraftTeam; withAverage?: boolean }> = ({ team, withAverage = false }) => (
  <div class="draft-tt">
    <h3>{team.captain ?? 'Sin capitán'}</h3>
    {withAverage ? (
      <small class="tq">
        {TEAM_UNKNOWN} ·{' '}
        <span class="draft-avg" title="MMR promedio por jugador del equipo">
          {avgText(team.average)}
        </span>
      </small>
    ) : (
      <small class="tq">{TEAM_UNKNOWN}</small>
    )}
  </div>
);

/** «P1, P2 y P3» for a list of team labels. */
const joinLabels = (labels: string[]) => labels.join(', ').replace(/, ([^,]+)$/, ' y $1');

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
    ?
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
  const missingCaptains = readiness.captainsMissing;
  const captainsText = (n: number) => plural(n, 'Falta el capitán de 1 equipo', `Faltan los capitanes de ${n} equipos`);
  const diff = needed - count;
  return (
    <>
      <div class="head draft-head">
        <div>
          <Crumb>
            {tournament.name} <span aria-hidden="true">·</span> Previa + Doble eliminación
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
              const where = captainOf ? 'capitán de su equipo' : picked ? `jugador del equipo de ${teamLabel(state, picked.slot)}` : null;
              const status = participantStatus[player.id];
              return (
                <li class="draft-prow" {...filterAttrs(player, medal, status ?? '')}>
                  <div class="who">
                    <span class="nm">
                      <b>{player.name}</b>
                      {captainOf ? (
                        <span class="draft-capt" style={`--tc:${teamColor(captainOf.slot)}`}>
                          Capitán
                        </span>
                      ) : picked ? (
                        <span class="draft-capt" style={`--tc:${teamColor(picked.slot)}`}>
                          Equipo de {teamLabel(state, picked.slot)}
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
                    {DRAFT_TEAM_SIZE} jugadores por equipo (capitán + {DRAFT_TEAM_SIZE - 1}). Cada equipo se muestra con su capitán: las letras
                    se reservan para el playoff.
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
                      aria-label={team.captain ?? 'Equipo sin capitán'}
                    >
                      <div class="top">
                        <Badge slot={team.slot} />
                        <TeamTitle team={team} />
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
                        aria-label={team.captain ? `Capitán del equipo de ${team.captain}` : 'Capitán de este equipo'}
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
                        <span class="draft-avg" title="MMR promedio por jugador del equipo">
                          {avgText(team.average)}
                        </span>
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
                  <p>Ronda 1 con ruleta; desde la 2 eliges ruleta o inversa en cada ronda.</p>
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
                          : `${captainsText(missingCaptains.length)}.`}{' '}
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
                          Bloqueado: {plural(missingCaptains.length, 'falta 1 capitán', `faltan ${missingCaptains.length} capitanes`)}. Los participantes
                          que faltan solo generan aviso.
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
                  El <b>equipo queda incompleto</b>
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
                  Sin MMR: no puede participar. <a href={`/admin/jugadores/${player.id}/editar`}>Cargar MMR en la Bolsa</a>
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
      aria-label={`${team.captain ?? 'Equipo sin capitán'}, ${count} de ${DRAFT_TEAM_SIZE}${team.full ? ', completo' : ''}, ${fmt(team.mmr)} de ${fmt(cap)} MMR`}
      data-team-slot={String(team.slot)}
    >
      <header>
        <Badge slot={team.slot} />
        <TeamTitle team={team} withAverage />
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
  const rf = roundFacts(state);
  const { round } = rf;
  // 09 wording only when a single team has room overall; otherwise the round decides who picks.
  const solo = open.length === 1;
  const captainName = (team: DraftTeam) => team.captain ?? 'Sin capitán';
  const roundLine = `Ronda ${round.number} de ${round.total} · ${kindWord(round.kind)}`;
  const label = (slot: number) => teamLabel(state, slot);
  const names = (slots: number[]) => joinLabels(slots.map(label));
  // From round 2 on, the round waits for «ruleta» or «inversa» before anybody picks (L42).
  const choosing = !confirmed && open.length > 0 && round.kind === null;
  const invalidRound = confirmed ? null : roundToInvalidate(state);
  return (
    <>
      <div class="head draft-head">
        <div>
          <Crumb>
            {confirmed ? <span class="draft-pill ok">Confirmada</span> : <span class="draft-pill live">En vivo</span>} {tournament.name} ·{' '}
            {confirmed ? 'equipos de la liga' : open.length === 0 ? 'Ruleta terminada' : roundLine}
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
              <button class="btn" type="submit" title={`Deshacer #${last.pickNumber} ${lastPlayer?.name ?? ''} → ${label(last.slot)}`}>
                ↶ Deshacer #{last.pickNumber} · {lastPlayer?.name ?? '—'}
              </button>
            </form>
          ) : null}
          {confirmed ? (
            // S13: after the previa comes the seeding; once seeded the tournament is a double elimination.
            tournament.format === 'double_elimination' ? (
              <a class="btn pri draft-spin-link" href={`/admin/t/${tournament.id}/playoffs`}>
                Ir a las llaves
              </a>
            ) : (
              <a class="btn pri draft-spin-link" href={`${base}/siembra`}>
                Ir a la siembra
              </a>
            )
          ) : open.length === 0 ? (
            <a class="btn pri draft-spin-link" href={`${base}/confirmar`}>
              Revisar y confirmar
            </a>
          ) : pending !== null && !pendingIsDirect ? (
            <a class="btn pri draft-spin-link" href="?turno=1">
              Continuar turno · {label(pending)}
            </a>
          ) : pendingIsDirect && solo ? (
            <a class="btn pri draft-spin-link" href="?pantalla=1">
              Asignar a {label(pending!)}
            </a>
          ) : choosing && readiness.canSpin ? (
            <a class="btn pri draft-spin-link" href="?pantalla=1">
              Elegir modo de la ronda {round.number}
            </a>
          ) : readiness.canSpin ? (
            <a class="btn pri draft-spin-link" href="?pantalla=1">
              {round.kind === 'reverse' ? 'Continuar la ronda inversa' : 'Girar la ruleta'}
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
                  {open.length === 0 ? 'Ruleta terminada · todos completos' : `${roundLine} · ${round.remaining.length} por elegir`}
                </h3>
                <p>
                  {open.length === 0
                    ? 'Cada equipo tiene sus cinco jugadores: revisa y confirma para pasar a la siembra del playoff.'
                    : solo
                      ? `Solo ${open[0]!.label} tiene cupo: elige uno tras otro sin girar hasta llenarse.`
                      : choosing
                        ? `Antes de seguir, elige si la ronda ${round.number} es con ruleta (sorteo entre los que faltan) o inversa (orden inverso de la ronda ${round.number - 1}).`
                        : round.kind === 'reverse'
                          ? `Sin ruleta: eligen en el orden inverso de la ronda ${round.number - 1}, quien eligió último elige primero.`
                          : round.remaining.length === 1
                            ? `${label(round.remaining[0]!)} es el último de la ronda: elige sin girar.`
                            : `Cada giro sortea entre ${names(round.remaining)}; quien ya eligió en esta ronda no sale y el último elige sin girar.`}
                  {open.length > 0 && !solo && fullTeams.length > 0
                    ? ` ${joinLabels(fullTeams.map((team) => team.label))} ${plural(fullTeams.length, 'está completo y queda fuera', 'están completos y quedan fuera')}.`
                    : ''}
                </p>
              </div>
              <div class="inwheel" aria-label={round.kind === 'reverse' ? 'Orden de la ronda' : 'En la ruleta'}>
                {open.length > 0 && !solo && round.kind === 'reverse'
                  ? [...round.order, ...round.queue].map((slot) => (
                      <Badge
                        slot={slot}
                        off={round.order.includes(slot)}
                        title={round.order.includes(slot) ? `${label(slot)} ya eligió en esta ronda` : `${label(slot)}: turno ${ord(rf.turnOf(slot) ?? 0)}`}
                      />
                    ))
                  : teams.map((team) => {
                      const out = team.full || (open.length > 0 && !solo && round.order.includes(team.slot));
                      return (
                        <Badge
                          slot={team.slot}
                          off={out}
                          title={team.full ? `${team.label} completo: fuera de la ruleta` : out ? `${team.label} ya eligió en esta ronda` : `${team.label} en la ruleta`}
                        />
                      );
                    })}
              </div>
              {open.length > 0 ? <RoundGrid state={state} teams={teams} facts={rf} captainOf={captainName} compact /> : null}
              {overOpen.map((team) => (
                <p class="warnline">
                  <span aria-hidden="true">▲</span> {team.label} ya está <b>+{fmt(team.mmr - cap)} sobre el tope</b>: si sale, cualquier elección pedirá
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
                  <span>{pendingTeam.label} · eligiendo…</span>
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
                      {fact?.completes ? <span class="flag ok"> · completa el equipo de {label(pick.slot)}</span> : null}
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
              ? 'La previa está confirmada: sigue la siembra del playoff.'
              : 'Todos los equipos están completos: revisa y confirma.'}
        </span>
        <div class="actions">
          <a class="btn" href={base}>
            Ver configuración
          </a>
          {invalidRound !== null ? (
            <button class="btn danger-ghost" type="button" data-draft-round-open aria-haspopup="dialog">
              Invalidar ronda {invalidRound}…
            </button>
          ) : null}
          {confirmed && tournament.format !== 'double_elimination' ? (
            <details class="pool-confirm">
              <summary class="btn danger">Reabrir previa</summary>
              <form method="post" action={`${base}/reabrir`}>
                <p class="err-text">Quita los equipos y las letras de la siembra para corregir elecciones. Deja de funcionar al confirmar la siembra.</p>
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
      {/* The turn screen renders its own copy when it is open: one dialog id per page. */}
      {invalidRound !== null && !turnOpen ? <InvalidateRoundDialog state={state} round={invalidRound} base={base} /> : null}
    </>
  );
};

/**
 * «Invalidar ronda N» (L42): only the most recent round with picks. The dialog lists who goes back to the free
 * list and asks to type the round, in the style of «Invalidar giro»; the server checks the text again.
 */
const InvalidateRoundDialog: FC<{ state: DraftState; round: number; base: string }> = ({ state, round, base }) => {
  const freed = roundPicks(state, round);
  const word = invalidateRoundWord(round);
  return (
    <dialog class="draft-modal draft-invalidate draft-invround" id="draftInvalidateRound" aria-labelledby="invRoundTitle">
      <form method="post" action={`${base}/ruleta/invalidar-ronda`}>
        <header>
          <div>
            <h2 id="invRoundTitle">Invalidar la ronda {round}</h2>
          </div>
          <button class="close" type="button" data-draft-round-close aria-label="Cerrar">
            ×
          </button>
        </header>
        <div class="draft-invalidate-body">
          <p>
            {freed.length === 1 ? 'Se borra la única elección' : `Se borran las ${freed.length} elecciones`} de la ronda {round}
            {round > 1 ? ', sus movimientos de contingencia y el modo elegido' : ' y sus movimientos'}. La ronda {round} vuelve a empezar
            {round > 1 ? ' y se vuelve a preguntar si es con ruleta o inversa' : ' con la ruleta'}.
          </p>
          <p class="muted">Vuelven a la lista de libres:</p>
          <ul class="draft-freed">
            {freed.map((entry) => (
              <li style={`--tc:${teamColor(entry.slot)}`}>
                <Badge slot={entry.slot} />
                <b>{entry.player.name}</b>
                <span class="muted">equipo de {teamLabel(state, entry.slot)}</span>
                <span class="num">{fmt(entry.player.mmr)}</span>
              </li>
            ))}
          </ul>
          <p class="muted">Solo se puede invalidar la última ronda con elecciones, nunca una anterior.</p>
          <label class="f">
            <span>
              Escribe <b>{word}</b> para confirmar
            </span>
            <input name="confirmar" placeholder={word} data-draft-round-word={word} autocomplete="off" />
          </label>
        </div>
        <footer>
          <button class="btn" type="button" data-draft-round-close>
            Cancelar
          </button>
          <button class="btn danger" type="submit" disabled data-draft-round-button>
            Invalidar ronda {round}
          </button>
        </footer>
      </form>
    </dialog>
  );
};

// ---------------------------------------------------------------------------------------------------------
// 04 / 09 · Full-screen turn by rounds (design/ruleta-rondas 01, 04 and 05): the wheel or the reverse queue on
// the left, the round grid and the scalable picker on the right, the budgets at the bottom. When a single team
// has room overall the screen keeps the direct assignment of design/previa-flujo/09.

const WHEEL_R = 262;

/** Turn of a team inside a round: 1.º, 2.º… */
const ord = (n: number) => `${n}.º`;

const kindLabel = (kind: DraftRoundKind | null) => (kind === 'wheel' ? 'Ruleta' : kind === 'reverse' ? 'Inversa' : 'Por elegir modo');
/** Lower-case kind for running text: «Ronda 2 de 4 · inversa». */
const kindWord = (kind: DraftRoundKind | null) => (kind === 'wheel' ? 'ruleta' : kind === 'reverse' ? 'inversa' : 'por elegir modo');

/** The two round kinds have their own icon so the strip, the grid and the queue read the same at a glance. */
const RoundIcon: FC<{ kind: DraftRoundKind }> = ({ kind }) =>
  kind === 'wheel' ? (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6" />
      <path d="M8 1.8v12.4M1.8 8h12.4M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" stroke="currentColor" stroke-width="1.1" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path
        d="M4.5 2v11M2 10.5l2.5 2.5L7 10.5M11.5 14V3M9 5.5L11.5 3 14 5.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );

/**
 * What every rounds view reads, computed once so the grid, the queue, the wheel and the strip never disagree:
 * the current round, the summary of all four, and the turn each team has (or will have) in it.
 */
interface RoundFacts {
  round: DraftRound;
  rounds: DraftRoundSummary[];
  /** Every team is full: the last round is over and nothing is «en curso». */
  closed: boolean;
  /** Teams taking part in the current round: the ones that picked plus the ones still to pick. */
  size: number;
  /** Turn of a team in the current round: its place if it already picked, its queue place in a reverse round. */
  turnOf: (slot: number) => number | null;
  /** Turn a team would have if the next round is chosen as inversa (the last to pick here is 1.º there). */
  projected: (slot: number) => number | null;
}

function roundFacts(state: DraftState): RoundFacts {
  const round = draftRound(state);
  const rounds = draftRounds(state);
  const closed = draftOpenSlots(state).length === 0;
  const size = round.order.length + round.remaining.length;
  const turnOf = (slot: number) => {
    const done = round.order.indexOf(slot);
    if (done >= 0) return done + 1;
    if (round.kind !== 'reverse') return null;
    const queued = round.queue.indexOf(slot);
    return queued >= 0 ? round.order.length + queued + 1 : null;
  };
  const projected = (slot: number) => {
    if (closed || round.kind === null || round.number >= round.total) return null;
    const index = round.order.indexOf(slot);
    return index < 0 ? null : size - index;
  };
  return { round, rounds, closed, size, turnOf, projected };
}

const MovedTag = () => <span class="draft-moved">movido</span>;

/** «Ronda 3 de 4 · ruleta» plus the R1..R4 strip with each round's kind and a ✓ once it is over. */
const RoundStrip: FC<{ facts: RoundFacts }> = ({ facts }) => {
  const { round, closed } = facts;
  return (
    <>
      <span class="draft-rnd">
        <b>
          Ronda {round.number} de {round.total} · {kindWord(round.kind)}
        </b>
      </span>
      <ol class="draft-rs" aria-label="Rondas del draft">
        {facts.rounds.map((entry) => {
          const done = entry.number < round.number || (closed && entry.number === round.number);
          const current = !done && entry.number === round.number;
          // A round without a chosen kind reads «R2 · ?» until the organizer picks ruleta or inversa (L42).
          return (
            <li class={[done ? 'd' : current ? 'c' : '', entry.kind === null ? 'q' : ''].filter(Boolean).join(' ') || undefined} aria-current={current ? 'step' : undefined}>
              {entry.kind === null ? (
                <>
                  <b>R{entry.number}</b>· ?
                </>
              ) : (
                <>
                  <RoundIcon kind={entry.kind} />
                  <b>R{entry.number}</b>
                  {kindLabel(entry.kind)}
                  {done ? ' ✓' : ''}
                </>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
};

/**
 * The round grid of the stakeholder's spreadsheet: captains on top, one row per round with each pick, its MMR
 * and its turn. The current row is highlighted; its waiting cells carry `data-grid-cur` so the in-place spin
 * can mark the winner without a reload.
 */
const RoundGrid: FC<{
  state: DraftState;
  teams: DraftTeam[];
  facts: RoundFacts;
  captainOf: (team: DraftTeam) => string;
  compact?: boolean;
  /** Player of the pick just made (T28): its cell carries `data-fresh-cell` so the browser plays its entrance. */
  freshPlayer?: number | null;
}> = ({ state, teams, facts, captainOf, compact = false, freshPlayer = null }) => {
  const { round, rounds, closed } = facts;
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const pending = state.settings.pendingSlot;
  const pendingDirect = pending !== null && pending === directSlot(state);
  const cell = (team: DraftTeam, number: number) => {
    const summary = rounds[number - 1]!;
    const pick = summary.picks.find((entry) => entry.slot === team.slot);
    const moved = summary.skipped.includes(team.slot);
    if (pick) {
      const player = byId.get(pick.playerId);
      const fresh = freshPlayer !== null && pick.playerId === freshPlayer;
      return (
        <td class="filled" style={fresh ? `--tc:${teamColor(team.slot)}` : undefined} data-fresh-cell={fresh ? '1' : undefined}>
          <div class="p">
            <span>{player?.name ?? '—'}</span>
            <span class="m">{player ? fmt(player.mmr) : ''}</span>
          </div>
          <span class="o">
            {ord(pick.ordinal)}
            {moved ? <MovedTag /> : null}
          </span>
        </td>
      );
    }
    const current = !closed && number === round.number;
    if (current && round.remaining.includes(team.slot)) {
      const turn = facts.turnOf(team.slot);
      if (team.slot === pending) {
        const sub =
          round.kind === 'reverse'
            ? `${ord(turn ?? round.order.length + 1)} de ${facts.size}${moved ? ' · movido' : ''}`
            : pendingDirect
              ? `${ord(round.order.length + 1)} · sin girar`
              : `${ord(round.order.length + 1)} · salió`;
        return (
          <td class="now" style={`--tc:${teamColor(team.slot)}`} data-grid-cur={String(team.slot)}>
            {round.kind === 'wheel' && pendingDirect ? 'Último' : 'Eligiendo'}
            <span>{sub}</span>
          </td>
        );
      }
      if (round.kind === null) {
        return (
          <td class="wait" data-grid-cur={String(team.slot)}>
            Por elegir
            <span>falta el modo</span>
          </td>
        );
      }
      if (round.kind === 'reverse') {
        return (
          <td class="turnc" data-grid-cur={String(team.slot)}>
            Turno {ord(turn ?? 0)}
            <span>{moved ? <MovedTag /> : 'en la cola'}</span>
          </td>
        );
      }
      return (
        <td class="wait" data-grid-cur={String(team.slot)}>
          Por elegir
          <span>sigue en la ruleta</span>
        </td>
      );
    }
    if (!closed && number === round.number + 1) {
      const turn = facts.projected(team.slot);
      if (turn !== null) {
        return (
          <td class="proj">
            Turno {ord(turn)}
            <span>si es inversa</span>
          </td>
        );
      }
    }
    return <td class="none">—</td>;
  };
  const rowSub = (summary: DraftRoundSummary, past: boolean, current: boolean) => {
    if (past) return '✓ completa';
    if (current && summary.kind === null) return 'elige ruleta o inversa';
    if (current) return `en curso · ${round.order.length}/${facts.size}`;
    if (summary.kind === 'reverse') return `orden inverso de R${summary.number - 1}`;
    return 'pendiente';
  };
  return (
    <div class={`draft-gridwrap${compact ? ' compact' : ''}`}>
      <table class="draft-rgrid" data-round-grid style={`--n:${teams.length}`}>
        <caption class="sr-only">Elecciones por ronda y equipo, con el turno de cada una en su ronda</caption>
        <thead>
          <tr>
            <th class="rh" scope="col">
              Ronda
            </th>
            {teams.map((team) => (
              <th scope="col">
                <span class="tn">
                  <Badge slot={team.slot} />
                  <span class="tl">
                    {team.captain ?? 'Sin capitán'}
                    <small>
                      {/* The «?» badge already says Team ?: the narrow column keeps room for the average. */}
                      {avgText(team.average)}
                    </small>
                  </span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr class="capr">
            <th class="rh" scope="row">
              Capitán
            </th>
            {teams.map((team) => {
              const captain = team.captainId === null ? undefined : byId.get(team.captainId);
              return (
                <td>
                  <div class="p">
                    <span>
                      <span class="capm" style={`--tc:${teamColor(team.slot)}`} aria-hidden="true">
                        C
                      </span>
                      {captainOf(team)}
                    </span>
                  </div>
                  <span class="o">{captain ? `${fmt(captain.mmr)} MMR` : ''}</span>
                </td>
              );
            })}
          </tr>
          {rounds.map((summary) => {
            const past = summary.number < round.number || (closed && summary.number === round.number);
            const current = !past && summary.number === round.number;
            return (
              <tr class={past ? 'past' : current ? 'cur' : 'next'} aria-current={current ? 'step' : undefined}>
                <th class={`rh${summary.kind === null ? ' q' : ''}`} scope="row">
                  R{summary.number} <span class="ty">·</span>{' '}
                  {summary.kind === null ? <span class="kq">{kindLabel(summary.kind)}</span> : kindLabel(summary.kind)}
                  <small>{rowSub(summary, past, current)}</small>
                </th>
                {teams.map((team) => cell(team, summary.number))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

/**
 * Where a slice label sits for a given disc rotation: the labels live outside the rotating group, so they
 * stay upright; the browser moves them with the same formula on every frame of a spin.
 */
const labelPos = (slot: number, count: number, rotation: number, radius: number) => {
  const angle = (((slot - 0.5) * 360) / count + rotation) * (Math.PI / 180);
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
};

/** The hub shows a count or a captain's name: long names shrink so they stay inside the hub. */
const hubSize = (text: string) => String(text.length <= 2 ? 64 : Math.max(18, Math.min(40, Math.round(230 / text.length))));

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
  /** Teams that already picked in this wheel round, with their turn: hatched, labelled and never drawn. */
  done?: Map<number, number>;
  roundNumber?: number;
  /** The last team of a wheel round picks without spinning: its caption says so instead of the captain. */
  last?: { slot: number; turn: number } | null;
}> = ({ teams, captainOf, landed, calm, hubKicker, hubLetter, done = new Map(), roundNumber = 1, last = null }) => {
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
  const fontSize = count <= 4 ? 34 : count <= 6 ? 31 : count <= 8 ? 24 : count <= 12 ? 30 : 24;
  const labelRadius = count <= 4 ? 150 : count <= 8 ? 172 : 200;
  const color = landed !== null ? teamColor(landed) : 'var(--gold)';
  const isOff = (team: DraftTeam) => team.full || done.has(team.slot) || (calm && team.slot !== landed);
  const offNames = teams.filter((team) => team.full || done.has(team.slot)).map((team) => team.label);
  return (
    <div class={`draft-wheel${calm ? ' calm' : ''}`} style={`--tc:${color}`} data-wheel data-count={String(count)} data-label-r={String(labelRadius)}>
      <svg
        viewBox="-300 -300 600 600"
        role="img"
        aria-label={`Ruleta de la ronda ${roundNumber}${offNames.length > 0 ? `; no pueden salir ${offNames.join(', ')}` : ''}`}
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
              fill={isOff(team) ? 'url(#draftHatch)' : teamColor(team.slot)}
              stroke="var(--bg)"
              stroke-width="3"
              data-slice={String(team.slot)}
              data-off={team.full || done.has(team.slot) ? '1' : undefined}
            />
          ))}
          <path class="w-win" d={landed !== null ? slice(landed) : 'M0 0'} fill="none" stroke="var(--fg)" stroke-width="6" stroke-linejoin="round" data-wheel-win />
        </g>
        <circle r={WHEEL_R} fill="none" stroke="var(--gold)" stroke-width="3" opacity={calm ? '.5' : undefined} />
        <g class="w-labels" aria-hidden="true">
          {teams.map((team) => {
            const position = labelPos(team.slot, count, rotation, labelRadius);
            const turn = done.get(team.slot);
            const off = isOff(team);
            const lit = calm && team.slot === landed;
            // The captain is the slice title (L42); with more than eight slices only a short form fits.
            const title = team.captain ?? 'Sin capitán';
            const name = big ? title : title.slice(0, 5);
            const fitted = Math.round(fontSize * Math.min(1, 8 / Math.max(name.length, 1)));
            const nameSize = calm && !lit && turn === undefined ? Math.round(fitted * 0.75) : fitted;
            // A team that already picked keeps its name, struck through, and the turn it had in the round.
            const pill = turn !== undefined ? `✓ ${ord(turn)} · R${roundNumber}` : team.full ? 'COMPLETO' : null;
            const pillWidth = turn !== undefined ? 96 : 104;
            return (
              <g
                class={`w-label${off ? ' off' : ''}${lit ? ' lit' : ''}`}
                data-wheel-label={String(team.slot)}
                transform={`translate(${position.x.toFixed(1)} ${position.y.toFixed(1)})`}
              >
                <text class="t" text-anchor="middle" y={big ? '-4' : '0'} dominant-baseline={big ? undefined : 'central'} font-size={String(nameSize)}>
                  {name}
                </text>
                {(turn !== undefined || team.full) && big ? (
                  <line class="strike" x1={String(-name.length * nameSize * 0.24)} x2={String(name.length * nameSize * 0.24)} y1="-13" y2="-13" />
                ) : null}
                {big ? (
                  pill !== null ? (
                    <g class={`pill${team.full && turn === undefined ? ' lock' : ''}`} transform="translate(0 22)">
                      <rect x={String(-pillWidth / 2)} y="-13" width={String(pillWidth)} height="26" rx="13" />
                      <text text-anchor="middle" y="6">
                        {pill}
                      </text>
                    </g>
                  ) : (
                    <text class="s" text-anchor="middle" y="20">
                      {last && last.slot === team.slot ? `${ord(last.turn)} · sin girar` : TEAM_UNKNOWN}
                    </text>
                  )
                ) : null}
              </g>
            );
          })}
        </g>
        <g class="w-hub">
          <circle r="80" fill="var(--panel)" stroke="var(--tc)" stroke-width="6" />
          <text class="k" text-anchor="middle" y="-34" data-wheel-kicker>
            {hubKicker}
          </text>
          <text class="l" text-anchor="middle" y="34" data-wheel-hub font-size={hubSize(hubLetter)}>
            {hubLetter}
          </text>
        </g>
        <polygon points="-20,-304 20,-304 0,-252" fill="var(--gold)" stroke="var(--bg)" stroke-width="4" stroke-linejoin="round" />
      </svg>
    </div>
  );
};

/** One status per team for the bottom strip: in the wheel, picking, done in this round or its queue turn. */
interface StripStatus {
  text: string;
  cls: string;
  /** Out of the current round (already picked in it or full): drawn dashed and grey. */
  out: boolean;
}

/** The team of the pick just made, as it was before the pick: the strip card counts up from it (T28). */
interface StripFresh {
  slot: number;
  fromMmr: number;
  fromAvg: number | null;
}

/** Bottom strip of the turn screen: every team with its budget and where it stands in the round. */
const TeamStrip: FC<{
  teams: DraftTeam[];
  cap: number;
  captainOf: (team: DraftTeam) => string;
  now: number | null;
  status: (team: DraftTeam) => StripStatus;
  fresh?: StripFresh | null;
}> = ({ teams, cap, captainOf, now, status, fresh = null }) => (
  <footer class="draft-strip" aria-label="Presupuesto de los equipos" style={`--cols:${Math.min(Math.max(teams.length, 6), 8)}`}>
    {teams.map((team) => {
      const over = team.mmr > cap;
      const state = status(team);
      const marked = fresh !== null && fresh.slot === team.slot;
      return (
        <div
          class={`st${team.full ? ' full' : ''}${state.out ? ' out' : ''}${team.slot === now ? ' now' : ''}${over ? ' over' : ''}`}
          style={`--tc:${teamColor(team.slot)}`}
          data-strip-slot={String(team.slot)}
          data-fresh-strip={marked ? '1' : undefined}
          data-from-mmr={marked ? String(fresh.fromMmr) : undefined}
          data-from-avg={marked ? (fresh.fromAvg === null ? '' : String(fresh.fromAvg)) : undefined}
          data-to-mmr={marked ? String(team.mmr) : undefined}
          data-to-avg={marked ? (team.average === null ? '' : String(team.average)) : undefined}
        >
          <Badge slot={team.slot} />
          <span class="n">
            {captainOf(team)} · {team.players.length}/{DRAFT_TEAM_SIZE}
            <small>
              {TEAM_UNKNOWN} ·{' '}
              <span class={`tag ${state.cls}`} data-strip-tag>
                {state.text}
              </span>
            </small>
          </span>
          <span class="v">
            <b class={over ? 'bad-text' : undefined} data-strip-total>
              {fmt(team.mmr)}
            </b>
            {over ? (
              <span class="bad-text" data-strip-left>
                +{fmt(team.mmr - cap)}
              </span>
            ) : (
              <span data-strip-left>quedan {fmt(cap - team.mmr)}</span>
            )}
            <span class="avg" title="MMR promedio por jugador del equipo" data-strip-avg>
              {avgText(team.average)}
            </span>
          </span>
          <BudgetBar mmr={team.mmr} cap={cap} slot={team.slot} />
        </div>
      );
    })}
  </footer>
);

/** Fit of a pick against the cap, as the row tag shows it. */
const fitText = (teamMmr: number, playerMmr: number, cap: number) => {
  const excess = teamMmr + playerMmr - cap;
  return excess > 0 ? { cls: 'fout', text: `+${fmt(excess)} sobre tope` } : { cls: 'fin', text: `entra · sobran ${fmt(-excess)}` };
};

/**
 * The scalable picker list (L36): one compact row per free player, a hidden radio inside so the form still
 * posts without JavaScript. The browser filters, sorts and recounts it in place.
 */
const PickerRows: FC<{ free: DraftPlayer[]; team: DraftTeam | null; cap: number; medalOf: MedalOf }> = ({ free, team, cap, medalOf }) => (
  <div class="draft-pklist" role="radiogroup" aria-label="Jugadores libres" data-draft-options>
    {free.map((player, index) => {
      const medal = medalOf(player.mmr);
      const fit = team ? fitText(team.mmr, player.mmr, cap) : null;
      const alias = player.dotaNick && player.dotaNick !== player.name ? player.dotaNick : '';
      return (
        <label
          class="draft-pkrow"
          data-pk-row
          data-q={searchText(player)}
          data-roles={player.roles.join(' ')}
          data-id={String(player.id)}
          data-name={player.name}
          data-mmr={String(player.mmr)}
          data-medal={medal?.label ?? ''}
          data-role-text={player.roles.map(positionShort).join(' ')}
        >
          <input type="radio" name="playerId" value={String(player.id)} checked={index === 0} class="sr-only" />
          <span class="nm">
            {player.name}
            <small>{[alias, player.region ?? ''].filter(Boolean).join(' · ')}</small>
          </span>
          <MedalPill medal={medal} />
          {/* The row is a grid: a player without roles keeps an empty cell so MMR and fit stay in their columns. */}
          {player.roles.length > 0 ? <Roles roles={player.roles} /> : <span />}
          <span class="mm">{fmt(player.mmr)}</span>
          <span class={`ft ${fit?.cls ?? ''}`} data-fit>
            {fit?.text ?? ''}
          </span>
        </label>
      );
    })}
  </div>
);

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

/** Preview of the next reverse round under the wheel: it fills from the END, the last to pick here is 1.º there. */
const NextReverse: FC<{ facts: RoundFacts; label: (slot: number) => string }> = ({ facts, label }) => {
  const { round, size } = facts;
  const next = round.number + 1;
  const slots = Array.from({ length: size }, (_, index) => round.order[size - 1 - index] ?? null);
  const known = slots.filter((slot): slot is number => slot !== null).map(label);
  return (
    <section class="draft-nx" aria-labelledby="nxTitle">
      <div class="nx-h">
        <h3 id="nxTitle">Ronda {next} si es inversa</h3>
        <span>la ronda {next} se elige al terminar esta</span>
      </div>
      <ol class="nxq">
        {slots.map((slot, index) => (
          <li class={slot !== null ? 'k' : undefined}>
            <span class="o">{ord(index + 1)}</span>
            {slot !== null ? (
              <Badge slot={slot} title={label(slot)} />
            ) : (
              <span class="badge draft-badge q" aria-label="por definir">
                ?
              </span>
            )}
          </li>
        ))}
      </ol>
      <p>
        Si es inversa: <b>{known.length > 0 ? known.join(', ') : '—'}</b>
        {known.length < size ? ' … ' : ' '}según el orden de esta ronda: quien elige {ord(size)} ahora, elige 1.º en la ronda {next}.
      </p>
    </section>
  );
};

export const DraftTurnDialog: FC<{
  state: DraftState;
  teams: DraftTeam[];
  free: DraftPlayer[];
  tournament: Tournament;
  animate: boolean;
  /** Number of the pick just made (the route already checked it is the latest one): plays the pick moment (T28). */
  fresh?: number | null;
  medalCuts?: readonly MedalCut[];
}> = ({ state, teams, free, tournament, animate, fresh = null, medalCuts }) => {
  const medalOf = medalReader(medalCuts);
  const facts = roundFacts(state);
  const { round, rounds } = facts;
  const pending = state.settings.pendingSlot;
  const team = teams.find((candidate) => candidate.slot === pending) ?? null;
  const direct = team !== null && directSlot(state) === team.slot;
  const confirmed = state.settings.status === 'confirmed';
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const captainName = (entry: DraftTeam) => entry.captain ?? 'Sin capitán';
  const label = (slot: number) => teamLabel(state, slot);
  const captainMedal = (entry: DraftTeam) => (entry.captainId === null ? null : medalOf(byId.get(entry.captainId)?.mmr ?? 0));
  const cap = state.settings.mmrCap;
  const picksTotal = teams.length * (DRAFT_TEAM_SIZE - 1);
  const openTeams = teams.filter((entry) => !entry.full);
  const allFull = openTeams.length === 0;
  // 09: with a single team with room overall the rounds decide nothing, it picks one after another.
  const solo = team !== null && direct && openTeams.length === 1;
  const reverse = !allFull && !solo && round.kind === 'reverse';
  const wheelRound = !allFull && !solo && round.kind === 'wheel';
  // From round 2 on the round waits for «ruleta» or «inversa» (L42): the screen asks instead of spinning.
  const choosing = !allFull && !solo && round.kind === null;
  // The chosen kind can still change while the round has no picks (the organizer's «retroceder»).
  const storedKind = state.roundKinds.find((entry) => entry.round === round.number)?.kind ?? null;
  const canChangeKind = !confirmed && !allFull && round.number > 1 && storedKind !== null && round.order.length === 0;
  const reversePreview = choosing
    ? draftRound({ ...state, roundKinds: [...state.roundKinds, { round: round.number, kind: 'reverse' }] }).queue.map(label)
    : [];
  const invalidRound = confirmed ? null : roundToInvalidate(state);
  // The last team of a wheel round picks without spinning; any other pending team of a wheel round was drawn.
  const last = wheelRound && direct;
  const spun = wheelRound && team !== null && !direct;
  const freeSorted = [...free].sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));
  const first = freeSorted[0] ?? null;
  const base = `/admin/t/${tournament.id}/previa`;
  // A reopened pending turn is drawn already landed; an animated reveal (?giro=1, the no-fetch path) starts
  // from rest and spins to the winner in the browser.
  const landed = spun && !animate ? team!.slot : last ? team!.slot : null;
  const turnNo = round.order.length + 1;
  const spinsInRound = Math.max(1, facts.size - 1);
  const doneInRound = new Map(round.order.map((slot, index) => [slot, index + 1]));
  const remainingNames = round.remaining.map(label);
  const remaining = team ? cap - team.mmr : 0;
  const fitting = team ? free.filter((player) => team.mmr + player.mmr <= cap).length : 0;
  const andGo = reverse || solo;
  const kicker = !team
    ? ''
    : solo
      ? `Asignación directa · elección ${state.picks.length + 1} de ${picksTotal}`
      : reverse
        ? `Ahora elige · ${ord(facts.turnOf(team.slot) ?? turnNo)} de ${facts.size} · orden inverso`
        : last
          ? `Último de la ronda ${round.number} · se asigna sin girar`
          : `Turno pendiente · giro ${turnNo} de ${spinsInRound} · ronda ${round.number}`;
  const stripStatus = (entry: DraftTeam): StripStatus => {
    if (allFull) return { text: '✓ completo', cls: '', out: false };
    if (entry.full) return { text: 'completo', cls: '', out: true };
    const moved = rounds[round.number - 1]!.skipped.includes(entry.slot) ? ' · movido' : '';
    if (entry.slot === pending) {
      if (solo) return { text: 'eligiendo · sin girar', cls: 'gold-text', out: false };
      if (last) return { text: 'último · sin girar', cls: 'gold-text', out: false };
      return { text: `eligiendo · ${ord(facts.turnOf(entry.slot) ?? turnNo)}${moved}`, cls: 'gold-text', out: false };
    }
    const done = doneInRound.get(entry.slot);
    if (done !== undefined) return { text: `✓ R${round.number} · ${ord(done)}${moved}`, cls: '', out: true };
    if (round.kind === 'reverse') return { text: `turno ${ord(facts.turnOf(entry.slot) ?? 0)}${moved}`, cls: 'fg', out: false };
    return { text: 'en la ruleta', cls: 'ok-text', out: false };
  };
  const queue = [...round.order, ...round.queue];
  const canSkip = reverse && !confirmed && team !== null && round.queue[0] === team.slot && round.queue.length >= 2;
  const skipOrder = canSkip ? [...round.order, ...round.queue.slice(1), team!.slot] : [];
  const prevOrder = round.number > 1 ? rounds[round.number - 2]!.picks.map((entry) => label(entry.slot)) : [];
  // T28 · the pick moment: who joined which team, and the team as it was before, so the strip counts up from it.
  const freshPick = fresh === null ? null : (state.picks.find((entry) => entry.pickNumber === fresh) ?? null);
  const freshPlayer = freshPick ? (byId.get(freshPick.playerId) ?? null) : null;
  const freshTeam = freshPick ? (teams.find((entry) => entry.slot === freshPick.slot) ?? null) : null;
  const moment =
    freshPick && freshPlayer && freshTeam
      ? {
          slot: freshTeam.slot,
          playerId: freshPlayer.id,
          name: freshPlayer.name,
          mmr: freshPlayer.mmr,
          captain: captainName(freshTeam),
          excess: freshTeam.mmr - cap,
          fromMmr: freshTeam.mmr - freshPlayer.mmr,
          fromAvg:
            freshTeam.players.length > 1 ? Math.round((freshTeam.mmr - freshPlayer.mmr) / (freshTeam.players.length - 1)) : null,
        }
      : null;
  const changeKind = canChangeKind ? (
    <form method="post" action={`${base}/ruleta/modo`} class="draft-kind-change">
      <input type="hidden" name="modo" value={storedKind === 'wheel' ? 'inversa' : 'ruleta'} />
      <button class="draft-ghost" type="submit" title="Se puede cambiar mientras la ronda no tenga elecciones">
        Cambiar a {storedKind === 'wheel' ? 'inversa' : 'ruleta'}
      </button>
    </form>
  ) : null;

  const grid = (
    <section class="card draft-gridcard" aria-labelledby="gridTitle">
      <div class="grid-h">
        <h2 id="gridTitle">Grilla de rondas</h2>
        <p>La ronda 1 es con ruleta; desde la 2 eliges ruleta o inversa en cada ronda. 1.º, 2.º… = turno en esa ronda.</p>
      </div>
      <RoundGrid state={state} teams={teams} facts={facts} captainOf={captainName} freshPlayer={moment?.playerId ?? null} />
    </section>
  );

  return (
    <dialog
      class={`draft-turn${solo ? ' direct' : ''}${reverse ? ' reverse' : ''}`}
      open
      data-teams={String(state.settings.teams)}
      data-pending={String(team?.slot ?? 0)}
      data-animate={animate ? '1' : '0'}
      data-picks={String(state.picks.length)}
      data-cap={String(cap)}
      data-round={String(round.number)}
      data-turn-no={String(turnNo)}
      data-spins={String(spinsInRound)}
      aria-labelledby="turnTitle"
    >
      <canvas id="confetti" aria-hidden="true" />
      <header class="draft-turn-top">
        <h2 id="turnTitle" class="ttl">
          Previa{solo ? <em> · Asignación directa</em> : null}
        </h2>
        {confirmed ? <span class="draft-pill ok">Confirmada</span> : <span class="draft-pill live">En vivo</span>}
        <RoundStrip facts={facts} />
        <span class="sp" />
        <span class="meta">
          <b>
            {state.picks.length} de {picksTotal} elecciones
          </b>{' '}
          ·{' '}
          {allFull
            ? 'todos los equipos completos'
            : solo
              ? `solo ${team!.label} tiene cupo`
              : `quedan ${round.remaining.length} en la ronda`}
        </span>
        {invalidRound !== null ? (
          <button class="btn sm danger-ghost" type="button" data-draft-round-open aria-haspopup="dialog">
            Invalidar ronda {invalidRound}…
          </button>
        ) : null}
        {wheelRound ? (
          <button class="btn sm draft-sound" type="button" data-draft-sound aria-pressed="true" title="Sonido del sorteo" aria-label="Sonido del sorteo">
            ♪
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
              data-name={entry.label}
              data-captain={captainName(entry)}
              data-avg={avgText(entry.average)}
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
        <section class="draft-lcol" aria-label={reverse ? 'Orden de la ronda inversa' : solo ? 'Ruleta en pausa' : 'Ruleta'}>
          {allFull ? (
            <section class="card draft-finish" aria-labelledby="finishTitle">
              <h3 id="finishTitle">
                Todos los equipos completos · {state.picks.length} de {picksTotal} elecciones
              </h3>
              <p>
                {confirmed
                  ? 'La previa ya está confirmada: sigue la siembra del playoff.'
                  : `Los ${teams.length} equipos tienen sus cinco jugadores. Revisa los equipos sobre el tope y confirma para pasar a la siembra del playoff.`}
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
          ) : reverse ? (
            <section class="card draft-queue" aria-labelledby="queueTitle">
              <div class="q-h">
                <span class="k">
                  Ronda {round.number} de {round.total} · sin ruleta
                </span>
                <h2 id="queueTitle">Orden de elección</h2>
                <p>
                  Orden inverso de la ronda {round.number - 1} (<b>{prevOrder.join(', ')}</b>): quien eligió último, elige primero.
                </p>
              </div>
              <ol class="draft-qlist" aria-labelledby="queueTitle">
                {queue.map((slot, index) => {
                  const entry = teams.find((candidate) => candidate.slot === slot)!;
                  const pick = rounds[round.number - 1]!.picks.find((candidate) => candidate.slot === slot);
                  const player = pick ? byId.get(pick.playerId) : undefined;
                  const now = slot === pending && !pick;
                  const nextUp = !pick && !now && index === round.order.length + (pending !== null ? 1 : 0);
                  const moved = rounds[round.number - 1]!.skipped.includes(slot);
                  return (
                    <li
                      class={`qi${pick ? ' done' : ''}${now ? ' now' : ''}${nextUp ? ' nx1' : ''}`}
                      style={`--tc:${teamColor(slot)}`}
                      aria-current={now ? 'step' : undefined}
                    >
                      <span class="qn">{index + 1}</span>
                      <Badge slot={slot} />
                      <span class="qt">
                        {now ? (
                          <span class="qk">
                            Ahora elige: {entry.label} · {ord(index + 1)} de {facts.size}
                          </span>
                        ) : null}
                        {captainName(entry)}
                        <small>
                          {avgText(entry.average)}
                          {moved ? (
                            <>
                              {' '}
                              <MovedTag />
                            </>
                          ) : null}
                        </small>
                      </span>
                      <span class="qs">
                        {pick ? (
                          <>
                            <b>
                              {player?.name ?? '—'} <span class="num">{player ? fmt(player.mmr) : ''}</span>
                            </b>
                            ✓ eligió
                          </>
                        ) : now ? (
                          'Eligiendo ahora'
                        ) : nextUp ? (
                          'Siguiente'
                        ) : (
                          'En espera'
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <div class="q-f">
                <span class="nowheel">
                  <RoundIcon kind="reverse" />
                  {round.remaining.length} por elegir ·{' '}
                  {round.number < round.total ? `luego vuelve la ruleta en la ronda ${round.number + 1}` : 'es la última ronda'}
                </span>
                {changeKind}
                {canSkip ? (
                  <button class="draft-ghost" type="button" data-draft-skip-open aria-haspopup="dialog">
                    Contingencia…
                  </button>
                ) : null}
              </div>
            </section>
          ) : choosing ? (
            <section class="card draft-kind" aria-labelledby="kindTitle">
              <span class="k">
                Ronda {round.number} de {round.total} · {round.remaining.length} por elegir
              </span>
              <h2 id="kindTitle">¿Cómo se elige la ronda {round.number}?</h2>
              <p class="muted">
                Elige el modo antes de la primera elección. Puedes cambiarlo mientras la ronda no tenga elecciones.
              </p>
              <form method="post" action={`${base}/ruleta/modo`} class="draft-kind-opts">
                <button class="draft-kind-opt" type="submit" name="modo" value="ruleta" disabled={confirmed}>
                  <RoundIcon kind="wheel" />
                  <b>Ruleta</b>
                  <span>Sorteo entre los que faltan.</span>
                </button>
                <button class="draft-kind-opt" type="submit" name="modo" value="inversa" disabled={confirmed}>
                  <RoundIcon kind="reverse" />
                  <b>Inversa</b>
                  <span>
                    Orden inverso de la ronda {round.number - 1} ({reversePreview.join(', ')}).
                  </span>
                </button>
              </form>
            </section>
          ) : (
            <>
              <DraftWheel
                teams={teams}
                captainOf={captainName}
                landed={solo ? team!.slot : landed}
                calm={solo}
                hubKicker={solo || last ? 'Elige' : landed !== null ? 'Salió' : 'Quedan'}
                hubLetter={solo || last ? label(team!.slot) : landed !== null ? label(landed) : String(round.remaining.length)}
                done={solo ? new Map() : doneInRound}
                roundNumber={round.number}
                last={last ? { slot: team!.slot, turn: turnNo } : null}
              />
              {solo ? (
                <div class="draft-solo">
                  <b>
                    Solo <em>{team!.label}</em> tiene cupo · elige sin girar
                  </b>
                  <p>
                    {openTeams.length === 1 && teams.length > 1 ? `Los otros ${teams.length - 1} equipos están completos.` : 'Es el único equipo con cupo.'} La
                    ruleta tendría un único resultado, así que no gira: {team!.label} elige uno tras otro hasta llenar sus cupos.
                  </p>
                </div>
              ) : (
                <>
                  {team === null ? (
                    <form method="post" action={`${base}/ruleta/girar`} data-draft-spin class="draft-spin-form">
                      <button
                        class="btn pri draft-spinbtn"
                        type="submit"
                        data-draft-spin-button
                        data-label={`Girar · ${round.remaining.length} en la ruleta`}
                        disabled={confirmed}
                      >
                        Girar · {round.remaining.length} en la ruleta
                      </button>
                    </form>
                  ) : (
                    <button
                      class="btn pri draft-spinbtn"
                      type="button"
                      disabled
                      title={last ? 'El último de la ronda elige sin girar' : 'Asigna al jugador o invalida el giro para volver a girar'}
                      data-draft-spin-button
                    >
                      {last ? `Sin giro: ${team.label} es el último` : `Girar · ${round.remaining.length} en la ruleta`}
                    </button>
                  )}
                  {changeKind}
                  <div class="draft-legend" aria-hidden="true">
                    <span>
                      <i class="on" />
                      Puede salir
                    </span>
                    <span>
                      <i class="off" />
                      Ya eligió en esta ronda (con su turno)
                    </span>
                  </div>
                  {round.number < round.total ? <NextReverse facts={facts} label={label} /> : null}
                </>
              )}
            </>
          )}
        </section>

        <div class="draft-rcol2" aria-live="polite">
          {solo && team ? (
            <section class="draft-dteam" aria-label={`${team.label} eligiendo`}>
              <span class="k">
                Asignación directa ·{' '}
                {team.slotsLeft === 1
                  ? `elección ${state.picks.length + 1} de ${picksTotal}`
                  : `elecciones ${Array.from({ length: team.slotsLeft }, (_, index) => state.picks.length + 1 + index).join(', ').replace(/, (\d+)$/, ' y $1')} de ${picksTotal}`}
              </span>
              <h2>{captainName(team)}</h2>
              <div class="cap">
                <span class="muted">{TEAM_UNKNOWN}</span>
                <span>
                  {avgText(team.average)} <MedalPill medal={captainMedal(team)} />
                </span>
              </div>
              <div class="left">
                <b>{team.slotsLeft}</b>
                <span>{plural(team.slotsLeft, 'falta', 'faltan')}</span>
              </div>
              <ol class="roster" aria-label={`Plantel del equipo de ${team.label}`}>
                {team.players.map((player) => (
                  <li
                    style={moment?.playerId === player.id ? `--tc:${teamColor(team.slot)}` : undefined}
                    data-fresh-cell={moment?.playerId === player.id ? '1' : undefined}
                  >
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
                  <li class={`empty${index === 0 ? ' next' : ''}`} data-fly-target={index === 0 ? '1' : undefined}>
                    <b>Cupo {team.players.length + index + 1}</b>
                    <span>{index === 0 ? 'siguiente' : 'libre'}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : (
            grid
          )}

          {/* While the round waits for its kind there is nobody to pick for: no picker. */}
          {allFull || choosing ? null : (
            <>
              {wheelRound ? (
                <section class="card draft-pkph" data-turn-idle hidden={team !== null}>
                  <span class="k">
                    Ronda {round.number} de {round.total} · {round.remaining.length} por elegir
                  </span>
                  <h2>Gira la ruleta</h2>
                  <p>
                    Sortea entre {remainingNames.join(', ').replace(/, ([^,]+)$/, ' y $1')}.
                    {round.order.length > 0 ? ' Los que ya eligieron en esta ronda no pueden salir.' : ''} El capitán que salga elige entre {free.length}{' '}
                    {plural(free.length, 'jugador libre', 'jugadores libres')}.
                  </p>
                </section>
              ) : null}
              <p class="draft-turn-error" data-turn-error role="alert" hidden />

              {/* Always rendered: after an in-place spin the browser fills the team and shows it, no reload. */}
              <form
                method="post"
                action={`${base}/ruleta/asignar`}
                class="card draft-picker"
                data-draft-assign
                data-turn-panel
                hidden={team === null}
                data-direct={andGo ? '1' : '0'}
                data-team-mmr={String(team?.mmr ?? 0)}
                data-team-name={team?.label ?? ''}
                data-team-size={String(team?.players.length ?? 0)}
                aria-label="Elegir jugador libre"
              >
                {solo ? null : (
                  <div class="pk-head" data-turn-winner>
                    <div>
                      <span class="pk-k" data-turn-kicker>
                        {kicker}
                      </span>
                      <div class="pk-name">
                        <span data-turn-name>{team?.label ?? ''}</span>
                        <small>
                          {TEAM_UNKNOWN} · <b data-turn-avg>{team ? avgText(team.average) : ''}</b>
                        </small>
                      </div>
                    </div>
                    <div class="pk-nums">
                      <div>
                        <b data-turn-mmr>{team ? fmt(team.mmr) : ''}</b>
                        <span>de {fmt(cap)}</span>
                      </div>
                      <div>
                        <b class={`rem${remaining < 0 ? ' over' : ''}`} data-turn-rem>
                          {team ? (remaining >= 0 ? fmt(remaining) : `+${fmt(-remaining)}`) : ''}
                        </b>
                        <span data-turn-reml>{remaining >= 0 ? 'le quedan' : 'sobre tope'}</span>
                      </div>
                      <div>
                        <b data-turn-size>
                          {team ? team.players.length : 0}/{DRAFT_TEAM_SIZE}
                        </b>
                        <span>jugadores</span>
                      </div>
                    </div>
                  </div>
                )}
                <div class="pk-tools">
                  <div class="trow">
                    <label class="draft-search pk-search">
                      <SearchIcon />
                      <input type="search" placeholder="Buscar por nombre o alias de Dota (sin tildes)" aria-label="Buscar jugador libre" autocomplete="off" data-pk-q />
                    </label>
                    <span class="lbl" id="pkSortL">
                      Ordenar
                    </span>
                    <div class="draft-filters nowrap" role="group" aria-labelledby="pkSortL">
                      <button class="draft-filter" type="button" aria-pressed="true" data-pk-sort="mmr">
                        MMR ↓
                      </button>
                      <button class="draft-filter" type="button" aria-pressed="false" data-pk-sort="name">
                        Nombre
                      </button>
                    </div>
                  </div>
                  <div class="trow">
                    <span class="lbl" id="pkRoleL">
                      Rol
                    </span>
                    <div class="draft-filters nowrap" role="group" aria-labelledby="pkRoleL">
                      <button class="draft-filter" type="button" aria-pressed="true" data-pk-role="">
                        Todos
                      </button>
                      {POSITIONS.map((position) => (
                        <button class="draft-filter" type="button" aria-pressed="false" data-pk-role={String(position.position)} title={position.label}>
                          {position.short}
                        </button>
                      ))}
                    </div>
                    <span class="draft-filters-sep" aria-hidden="true" />
                    <button class="draft-tgl" type="button" role="switch" aria-checked="false" data-pk-fit>
                      <i aria-hidden="true" />
                      Solo los que entran en el tope
                    </button>
                    <span class="cnt" aria-live="polite" data-pk-count>
                      <b>{free.length}</b> {plural(free.length, 'libre', 'libres')} · <b>{fitting}</b> {plural(fitting, 'entra', 'entran')}
                    </span>
                  </div>
                </div>
                <PickerRows free={freeSorted} team={team} cap={cap} medalOf={medalOf} />
                <p class="draft-pk-empty" data-pk-empty hidden>
                  Nadie coincide con los filtros.{' '}
                  <button class="btn sm" type="button" data-pk-clear>
                    Limpiar filtros
                  </button>
                </p>
                {solo && team && free.length === team.slotsLeft && free.length > 1 ? (
                  <p class="hint">
                    Quedan {free.length} libres para {team.slotsLeft} cupos: entran todos y el orden solo decide quién ocupa cada cupo.
                  </p>
                ) : null}
                {/* Enabled by «Asignar igual» in the over-cap dialog; without JavaScript the checkbox does the same. */}
                <input type="hidden" name="confirmarSobreTope" value="1" disabled data-draft-over />
                <noscript>
                  <label class="f check">
                    <input type="checkbox" name="confirmarSobreTope" value="1" /> Asignar aunque pase el tope
                  </label>
                </noscript>
                <div class="pk-foot" data-draft-preview>
                  <div>
                    <span class="eq">
                      <span data-pv-base>{fmt(team?.mmr ?? 0)}</span> + <b data-pv-player>{first ? `${first.name} ${fmt(first.mmr)}` : '—'}</b> ={' '}
                      <b data-pv-total>{fmt((team?.mmr ?? 0) + (first?.mmr ?? 0))}</b> / {fmt(cap)}
                    </span>
                    <span
                      class={`verdict ${(team?.mmr ?? 0) + (first?.mmr ?? 0) > cap ? 'bad-text' : 'ok-text'}`}
                      data-pv-verdict
                    >
                      {first && team
                        ? team.mmr + first.mmr > cap
                          ? `Se pasa por ${fmt(team.mmr + first.mmr - cap)} · pide confirmación`
                          : `Entra · sobran ${fmt(cap - team.mmr - first.mmr)}`
                        : ''}
                    </span>
                  </div>
                  <div class="acts">
                    {solo ? (
                      <button class="btn sm" type="submit" form="draftUndo" disabled={state.picks.length === 0}>
                        ↶ Deshacer última
                      </button>
                    ) : wheelRound && !last ? (
                      <button class="btn sm danger" type="button" data-draft-invalidate-open>
                        Invalidar giro…
                      </button>
                    ) : null}
                    <button class="btn pri" type="submit" data-draft-assign-button disabled={first === null}>
                      {first && team
                        ? `Asignar ${first.name} a ${team.label}${andGo ? ' y seguir' : ''}${team.mmr + first.mmr > cap ? '…' : ''}`
                        : 'Asignar'}
                    </button>
                  </div>
                </div>
              </form>
              {solo ? <form id="draftUndo" method="post" action={`${base}/ruleta/deshacer`} hidden /> : null}
            </>
          )}
        </div>
      </div>

      {/* T28 · the big notice of the pick just made: shown and faded by the browser, never in the way of a click. */}
      {moment ? (
        <div class={`draft-pickfx${moment.excess > 0 ? ' over' : ''}`} style={`--tc:${teamColor(moment.slot)}`} data-pick-notice hidden>
          <span class="k">{moment.excess > 0 ? 'Elección sobre el tope' : 'Nuevo integrante'}</span>
          <b>{`${moment.name} → equipo de ${moment.captain}`}</b>
          <span class="mm">
            {`${fmt(moment.mmr)} MMR`}
            {moment.excess > 0 ? <span class="ov">{`sobre el tope por ${fmt(moment.excess)}`}</span> : null}
          </span>
        </div>
      ) : null}

      <TeamStrip
        teams={teams}
        cap={cap}
        captainOf={captainName}
        now={team?.slot ?? null}
        status={stripStatus}
        fresh={moment ? { slot: moment.slot, fromMmr: moment.fromMmr, fromAvg: moment.fromAvg } : null}
      />

      <OverCapDialog cap={cap} />

      {wheelRound && !last ? (
        <dialog class="draft-modal draft-invalidate" id="draftInvalidate" aria-labelledby="invalidateTitle">
          <form method="post" action={`${base}/ruleta/invalidar`}>
            <header>
              <div>
                <h2 id="invalidateTitle">
                  Invalidar el giro de <span data-turn-name>{team?.label ?? ''}</span>
                </h2>
              </div>
              <button class="close" type="button" data-draft-invalidate-close aria-label="Cerrar">
                ×
              </button>
            </header>
            <div class="draft-invalidate-body">
              <p>
                El giro {turnNo} de la ronda {round.number} se descarta y se vuelve a sortear entre los equipos que aún no eligieron en ella.{' '}
                <b>No se asigna ningún jugador</b> y no se borra ninguna elección.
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

      {canSkip && team ? (
        <dialog class="draft-modal draft-invalidate draft-skip" id="draftSkip" aria-labelledby="skipTitle">
          <form method="post" action={`${base}/ruleta/saltar`}>
            <header>
              <div>
                <h2 id="skipTitle">Pasar a {team.label} al final de la cola</h2>
              </div>
              <button class="close" type="button" data-draft-skip-close aria-label="Cerrar">
                ×
              </button>
            </header>
            <div class="draft-invalidate-body">
              <p>
                <b>{team.label}</b> no pierde su elección: pasa al último lugar del orden de esta ronda (por ejemplo, si el capitán no está) y los demás suben
                un turno. El orden queda así:
              </p>
              <ol class="draft-neworder" aria-label={`Nuevo orden: ${skipOrder.map(label).join(', ')}`}>
                {skipOrder.map((slot, index) => (
                  <li class={slot === team.slot ? 'mvd' : undefined}>
                    {index > 0 ? <span aria-hidden="true">→</span> : null}
                    <Badge slot={slot} />
                    {label(slot)}
                    {slot === team.slot ? ' · movido' : ''}
                  </li>
                ))}
              </ol>
              <label class="f">
                <span>
                  Escribe <b>{SKIP_WORD}</b> para confirmar
                </span>
                <input name="confirmar" placeholder={SKIP_WORD} data-draft-skip-word autocomplete="off" />
              </label>
            </div>
            <footer>
              <button class="btn" type="button" data-draft-skip-close>
                Cancelar
              </button>
              <button class="btn danger" type="submit" disabled data-draft-skip-button>
                Pasar a {team.label} al final
              </button>
            </footer>
          </form>
        </dialog>
      ) : null}

      {invalidRound !== null ? <InvalidateRoundDialog state={state} round={invalidRound} base={base} /> : null}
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
            <b>¿Hace falta un cambio después?</b> «Reabrir previa» borra los equipos y las letras de la siembra y vuelve al tablero con estas
            elecciones. Deja de estar disponible al confirmar la siembra.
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
                        {teamLabel(state, entry.slot)} · {plural(entry.missing, 'falta 1 jugador', `faltan ${entry.missing} jugadores`)}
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
                          {teamLabel(state, entry.slot)} · +{fmt(entry.excess)} sobre el tope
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
                Se crean <b>los {n} equipos</b> con estos {DRAFT_TEAM_SIZE} jugadores.
              </li>
              <li>
                Siguen como <b>«Team ?»</b>: no hay fixture todavía.
              </li>
              <li>
                Se abre la <b>siembra del playoff</b>: cada equipo recibe su letra de la llave, por ruleta o a mano.
              </li>
              <li>
                Al confirmar la siembra el torneo sigue como <b>doble eliminación</b>
                {n === 6 ? '.' : ` (por ahora solo para 6 equipos; esta previa tiene ${n}).`}
              </li>
            </ol>
            <form method="post" action={`${base}/confirmar`} class="draft-confirm-form">
              {missing.length > 0 ? (
                <p class="err-text">Faltan jugadores: {missing.map((entry) => `${teamLabel(state, entry.slot)} (${entry.missing})`).join(', ')}.</p>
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
                Confirmar equipos e ir a la siembra
              </button>
            </form>
          </section>
        </div>
      </div>
    </>
  );
};
