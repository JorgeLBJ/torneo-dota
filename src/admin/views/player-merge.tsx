import type { Child, FC } from 'hono/jsx';
import type { MedalCutRow, PoolPlayer, RegistrationRow, Tournament } from '../../db/repository.js';
import type { PlayerSummary } from '../../dota/players.js';
import { medalForMmr, medalFromRankTier } from '../../domain/pool.js';
import { valueOf, type Choice, type Sides } from '../../services/player-merge.js';
import type { Lookup } from '../../services/player-admin.js';
import { MedalBadge, RegionFlag, RegistrationPill, RoleTags, num } from './player-parts.js';

export interface MergeProps {
  old: PoolPlayer;
  fresh: PoolPlayer;
  sides: Sides;
  cuts: MedalCutRow[];
  tournament: Tournament | undefined;
  registrations: [RegistrationRow | undefined, RegistrationRow | undefined];
  refusal: string | null;
  lookup?: Lookup | undefined;
}

interface Row {
  label: string;
  /** The value the admin picks between; rows without it show what is there. */
  choice?: Choice;
  /** The choice whose picked side this row follows in the result. */
  follows?: Choice;
  cells: [Child, Child];
  /** For rows the admin does not choose: which side ends up in the record; null shows both. */
  keeps?: 0 | 1 | null;
}

function rows({ old, fresh, cuts, tournament, registrations }: MergeProps): Row[] {
  const both = (draw: (player: PoolPlayer) => Child): [Child, Child] => [draw(old), draw(fresh)];
  const medal = (player: PoolPlayer) => (player.mmr === null ? null : <MedalBadge medal={medalForMmr(player.mmr, cuts)} />);
  const list: Row[] = [
    { label: 'ID de Dota', choice: 'dota', cells: both((p) => p.accountId) },
    { label: 'Nombre', choice: 'name', cells: both((p) => p.name) },
    { label: 'Región', choice: 'region', cells: both((p) => (p.region ? <RegionFlag code={p.region} /> : null)) },
    {
      label: 'MMR',
      choice: 'mmr',
      cells: both((p) =>
        p.mmr === null ? null : (
          <span>
            <b class="num">{num(p.mmr)}</b>
            {p.mmrDeclared ? <small class="mmr-own">Indicado al crear la cuenta</small> : null}
          </span>
        ),
      ),
    },
    { label: 'Medalla', follows: 'mmr', cells: both(medal) },
    { label: 'Roles', choice: 'roles', cells: both((p) => (p.roles.length ? <RoleTags roles={p.roles} /> : null)) },
    { label: 'Correo', cells: both((p) => p.email), keeps: 1 },
  ];
  if (tournament) {
    list.push({
      label: tournament.name,
      cells: [<RegistrationPill state={registrations[0]?.state} />, <RegistrationPill state={registrations[1]?.state} />],
      // The one that says something stays; with two cancelled ones both do.
      keeps: registrations[1] && registrations[1].state !== 'anulado' ? 1 : registrations[0] ? 0 : registrations[1] ? 1 : 0,
    });
  }
  return list;
}

const Cell: FC<{ row: Row; side: 0 | 1; props: MergeProps }> = ({ row, side, props }) => {
  const { old, fresh, sides, lookup } = props;
  const value = row.cells[side];
  const player = side ? fresh : old;
  if (value === null || value === undefined) return <div class="cell none">Sin dato</div>;
  const ask = row.choice === 'dota' && side === 1;
  const extra = ask ? (
    <>
      <button class="btn sm" type="submit" name="consultar" value="1" formmethod="get" formaction="/admin/jugadores/unir">
        Consultar
      </button>
      {lookup ? <Says lookup={lookup} /> : null}
    </>
  ) : null;
  const otherMissing = row.cells[side ? 0 : 1] === null;
  if (row.choice) {
    const mine = valueOf(row.choice, player);
    const theirs = valueOf(row.choice, side ? old : fresh);
    if (mine !== null && theirs !== null && mine !== theirs) {
      return (
        <div class="cell pick">
          <label>
            <input type="radio" name={row.choice} value={String(side)} checked={sides[row.choice] === side} aria-label={`${row.label}: usar el de ${player.name}`} />
            {value}
          </label>
          {extra}
        </div>
      );
    }
    if (mine !== null && mine === theirs) {
      return (
        <div class="cell">
          {value}
          {side ? null : <span class="tag">Coinciden</span>}
          {extra}
        </div>
      );
    }
  }
  return (
    <div class={otherMissing ? 'cell kept' : 'cell'}>
      {value}
      {extra}
      {otherMissing ? <span class="tag">Se conserva</span> : null}
    </div>
  );
};

const Says: FC<{ lookup: Lookup }> = ({ lookup }) => (
  <div class="says" role="status">
    {'error' in lookup ? <span class="err-text">{lookup.error}</span> : <Answer summary={lookup.summary} />}
  </div>
);

const Answer: FC<{ summary: PlayerSummary }> = ({ summary }) => (
  <>
    <span>
      Dota dice: <b>{summary.nick ?? 'sin apodo'}</b>
    </span>
    <MedalBadge medal={medalFromRankTier(summary.rankTier)} />
  </>
);

/** What the record will hold. Both sides are written when the admin chooses, and the script shows the chosen one. */
const Result: FC<{ list: Row[]; sides: Sides }> = ({ list, sides }) => {
  const entry = (row: Row) => {
    const choice = row.choice ?? row.follows;
    const present = ([0, 1] as const).filter((side) => row.cells[side] !== null && row.cells[side] !== undefined);
    const chosen = choice ? sides[choice] : (row.keeps ?? 0);
    const side = present.includes(chosen) ? chosen : present[0];
    return (
      <div>
        <dt>{row.label}</dt>
        <dd>
          {side === undefined ? (
            <span class="muted">Sin dato</span>
          ) : choice && present.length === 2 ? (
            present.map((option) => (
              <span data-of={choice} data-side={String(option)} hidden={option !== side}>
                {row.cells[option]}
              </span>
            ))
          ) : (
            row.cells[side]
          )}
        </dd>
      </div>
    );
  };
  const half = Math.ceil(list.length / 2);
  return (
    <div class="result-grid">
      <dl class="kv">{list.slice(0, half).map(entry)}</dl>
      <dl class="kv">{list.slice(half).map(entry)}</dl>
    </div>
  );
};

const Crumb: FC = () => (
  <div class="crumb">
    <a href="/admin/jugadores">Jugadores</a> <span aria-hidden="true">/</span> <span>Unir</span>
  </div>
);

export const CompareView: FC<MergeProps> = (props) => {
  const { old, fresh, sides, refusal } = props;
  const list = rows(props);
  return (
    <>
      <div class="head">
        <div>
          <Crumb />
          <h1>¿Es la misma persona?</h1>
          <p class="sub">
            {old.account === 'con'
              ? `${old.name} y ${fresh.name} tienen cada uno su propia cuenta.`
              : `${old.name} ya estaba en la lista sin cuenta y alguien se registró como ${fresh.name}. Elige qué dato se conserva. La pista más fuerte es el ID de Dota: consúltalo antes de unir.`}
          </p>
        </div>
      </div>
      <form class="merge" method="post" action="/admin/jugadores/unir">
        <input type="hidden" name="cuenta" value={String(fresh.id)} />
        <input type="hidden" name="con" value={String(old.id)} />
        {refusal ? (
          <div class="flash error" role="alert">
            {refusal}
          </div>
        ) : null}
        <div class="card stack">
          <div class="cmp">
            <span class="cmp-corner" />
            <div class="cmp-head">
              <b>{old.name}</b>
              <small>{old.account === 'con' ? 'Con cuenta' : 'Ya estaba en la lista, sin cuenta'}</small>
            </div>
            <div class="cmp-head">
              <b>{fresh.name}</b>
              <small>Cuenta nueva</small>
            </div>
            {list.map((row) => (
              <>
                <span class="cmp-label">{row.label}</span>
                <Cell row={row} side={0} props={props} />
                <Cell row={row} side={1} props={props} />
              </>
            ))}
          </div>
        </div>
        {refusal ? null : (
          <section class="card result">
            <h2>Así quedará</h2>
            <Result list={list} sides={sides} />
          </section>
        )}
        <div class="decide">
          {refusal ? null : (
            <>
              <p>Quedará un solo jugador y el registro que no se conserva se elimina. No se puede deshacer.</p>
              <button class="btn pri" type="submit">
                Unir en un solo jugador
              </button>
            </>
          )}
          <a class="btn" href="/admin/jugadores">
            Son personas distintas
          </a>
        </div>
      </form>
    </>
  );
};

export const JoinedView: FC<{ player: PoolPlayer; cuts: MedalCutRow[]; tournament: Tournament | undefined; registration: RegistrationRow | undefined }> = ({
  player,
  cuts,
  tournament,
  registration,
}) => {
  const entries: [string, Child][] = [
    ['ID de Dota', player.accountId],
    ['Nombre', player.name],
    ['Región', <RegionFlag code={player.region} />],
    [
      'MMR',
      <span>
        <b class="num">{num(player.mmr)}</b>
        {player.mmrDeclared ? <small class="mmr-own">Indicado al crear la cuenta</small> : null}
      </span>,
    ],
    ['Medalla', <MedalBadge medal={medalForMmr(player.mmr, cuts)} />],
    ['Roles', <RoleTags roles={player.roles} />],
    ['Correo', player.email],
  ];
  if (tournament) entries.push([tournament.name, <RegistrationPill state={registration?.state} />]);
  const half = Math.ceil(entries.length / 2);
  const list = (part: [string, Child][]) => (
    <dl class="kv">
      {part.map(([label, value]) => (
        <div>
          <dt>{label}</dt>
          <dd>{value ?? <span class="muted">Sin dato</span>}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <>
      <div class="head">
        <div>
          <Crumb />
          <h1>Jugadores unidos</h1>
        </div>
      </div>
      <div class="merge">
        <div class="flash ok" role="status">
          Listo. {player.name} ahora entra con el correo <b>{player.email}</b> y queda un solo jugador en la lista.
        </div>
        <section class="card result">
          <h2>Ficha resultante</h2>
          <div class="result-grid">
            {list(entries.slice(0, half))}
            {list(entries.slice(half))}
          </div>
        </section>
        <div class="done-actions">
          <a class="btn pri" href={`/admin/jugadores/${player.id}`}>
            Ver ficha de {player.name}
          </a>
          <a class="btn" href="/admin/jugadores">
            Volver a Jugadores
          </a>
        </div>
      </div>
    </>
  );
};
