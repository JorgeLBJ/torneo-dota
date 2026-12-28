import type { FC } from 'hono/jsx';
import type { PoolPlayer, PoolRegion } from '../../db/repository.js';
import { MEDAL_GAP, MEDAL_ORDER, POSITIONS, ROLES_MAX, medalForMmr, mmrMark, positionLabel, positionShort, starsApart, type Medal, type MedalCut, type MedalKey, type MmrStanding } from '../../domain/pool.js';
import { STATE_LABELS, type RegistrationState } from '../../domain/registrations.js';
import { Icon } from '../../icons.js';
import { choicesOf } from '../../services/player-admin.js';

// Pieces about a player that several admin screens draw the same way.

const rankIcon = (medal: MedalKey): string => `/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal) + 1}.png`;

/**
 * A player's rank, drawn as in the game: the tier medal and, under it, the stars that tier has.
 * The game ships them as two assets, so the badge is the icon plus one star strip per star count.
 */
export const MedalBadge: FC<{ medal: Medal | null }> = ({ medal }) => {
  if (!medal) return <span class="pool-rank empty">Sin medalla</span>;
  const high = medal.medal === 'divine' || medal.medal === 'immortal';
  return (
    <span class={`pool-rank${high ? ' hi' : ''}${medal.medal === 'immortal' ? ' top' : ''}`}>
      <img class="pool-rank-medal" src={rankIcon(medal.medal)} alt="" width="34" height="34" loading="lazy" />
      <span class="pool-rank-text">
        <b>{medal.label}</b>
        {medal.star > 0 ? (
          <img class="pool-rank-stars" src={`/assets/ranks/stars-${medal.star}.png`} alt={`${medal.star} de 5 estrellas`} loading="lazy" />
        ) : null}
      </span>
    </span>
  );
};

/** Region code of a player; a dash while it is not set. */
export const RegionFlag: FC<{ code: string | null }> = ({ code }) =>
  code ? <span class="pool-flag">{code}</span> : <span class="pool-flag none">—</span>;

export const RoleTags: FC<{ roles: number[] }> = ({ roles }) =>
  roles.length === 0 ? (
    <span class="muted">—</span>
  ) : (
    <span class="tag-row">
      {roles.map((position) => (
        <span class="pool-role" title={positionLabel(position)}>
          {positionShort(position)}
        </span>
      ))}
    </span>
  );

/** Numbers as the organizer writes them: 4,310. */
export const num = (value: number | null): string => (value === null ? '—' : value.toLocaleString('es-PE'));

const STATE_PILL: Record<RegistrationState, string> = { revision: 'next', observado: 'off', confirmado: 'ok', anulado: '' };
export const StatePill: FC<{ state: RegistrationState }> = ({ state }) => <span class={`pill ${STATE_PILL[state]}`}>{STATE_LABELS[state]}</span>;

/** Marks who cannot sign in because an admin blocked them; nothing for everybody else. */
export const BlockedTag: FC<{ player: Pick<PoolPlayer, 'blocked'> }> = ({ player }) => (player.blocked ? <span class="pill off">Bloqueado</span> : null);

/** Whether an admin corroborated the Dota ID; the MMR carries its own mark (`OwnMmr`). */
export const CheckTag: FC<{ player: Pick<PoolPlayer, 'checkedAt'> }> = ({ player }) =>
  player.checkedAt ? <span class="pill ok">Corroborado</span> : <span class="pill next">Por corroborar</span>;

/** The mark an MMR carries until an admin corroborates it. Always these words, right by the number. */
export const OwnMmr: FC<{ player: MmrStanding }> = ({ player }) => {
  const mark = mmrMark(player);
  return mark ? <small class="mmr-own">{mark}</small> : null;
};

/** Does the medal Dota shows belong to this MMR? Nothing when either is unknown. */
export const MatchNote: FC<{ mmr: number | null; rankTier: number | null; cuts: readonly MedalCut[] }> = ({ mmr, rankTier, cuts }) => {
  const apart = starsApart(mmr, rankTier, cuts);
  if (apart === null) return null;
  return Math.abs(apart) >= MEDAL_GAP ? (
    <span class="match warn">
      <Icon name="alert" size={15} /> No coincide: con {num(mmr)} MMR sería {medalForMmr(mmr, cuts)!.label}.
    </span>
  ) : (
    <span class="match ok">
      <Icon name="check" size={15} /> {apart === 0 ? 'Coincide' : 'Casi coincide'} con {num(mmr)} MMR.
    </span>
  );
};

/** A player's name and, under it, the address they sign in with. */
export const PlayerWho: FC<{ player: Pick<PoolPlayer, 'name' | 'email'> }> = ({ player }) => (
  <span class="pool-who">
    <b>{player.name}</b>
    <small>{player.email}</small>
  </span>
);

/** The registration of a player in one tournament; without one they are «No inscrito». */
export const RegistrationPill: FC<{ state: RegistrationState | undefined }> = ({ state }) =>
  state ? <StatePill state={state} /> : <span class="pill">No inscrito</span>;

/** What marks a field as wrong for screen readers and ties the message to it. */
export const invalid = (id: string, error: string | undefined) =>
  error ? ({ 'aria-invalid': 'true', 'aria-describedby': `${id}-error` } as const) : {};

export const FieldError: FC<{ id: string; error: string | undefined }> = ({ id, error }) =>
  error ? (
    <span class="err-text" id={`${id}-error`} role="alert">
      {error}
    </span>
  ) : null;

export const RegionOptions: FC<{ regions: PoolRegion[]; value: string }> = ({ regions, value }) => (
  <>
    <option value="" selected={value === ''}>
      Sin región
    </option>
    {regions.map((region) => (
      <option value={region.code} selected={value === region.code}>
        {region.code} · {region.label}
      </option>
    ))}
  </>
);

/**
 * What the player had when a form about them was drawn, because they may change it meanwhile: their roles and region (see
 * `keepChoices`), and which registration asked for the MMR to be corroborated (see `setPlayerChecked`).
 */
export const Drawn: FC<{ player: Pick<PoolPlayer, 'region' | 'roles' | 'recheckAt'> }> = ({ player }) => (
  <>
    <input type="hidden" name="was" value={choicesOf(player)} />
    <input type="hidden" name="asked" value={player.recheckAt ?? ''} />
  </>
);

/** The five positions as checkboxes, three at most (role-limit.js); `full` writes their names next to the number. */
export const RoleChecks: FC<{ roles: string[]; label: string; full?: boolean; form?: string; describedby?: string | undefined }> = ({ roles, label, full, form, describedby }) => (
  <div class="pool-checks" role="group" aria-label={label} data-max-checked={ROLES_MAX} aria-describedby={describedby}>
    {POSITIONS.map(({ position, label: name, short }) => (
      <label class="pool-check" title={name}>
        <input type="checkbox" name="roles" value={String(position)} checked={roles.includes(String(position))} form={form} />
        {full ? `${position} · ${name}` : short}
      </label>
    ))}
  </div>
);
