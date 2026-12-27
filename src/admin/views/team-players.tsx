import { useContext } from 'hono/jsx';
import type { FC } from 'hono/jsx';
import type { TeamPlayer } from '../../db/registrations.js';
import type { PoolPlayer, Team, Tournament } from '../../db/repository.js';
import { resolveEmblem } from '../../domain/emblem.js';
import { medalForMmr, positionShort, POSITIONS, type MedalCut } from '../../domain/pool.js';
import { EmblemSourcesContext } from '../../emblem-view.js';
import { TEAM_SIZE } from '../../services/team-players.js';
import { teamColor } from './layout.js';
import { Select } from './parts.js';
import { MedalBadge, OwnMmr, num } from './player-parts.js';

export type BenchPlayer = Pick<PoolPlayer, 'id' | 'name' | 'mmr' | 'mmrDeclared' | 'roles'>;

export interface Board {
  tournament: Tournament;
  teams: Team[];
  members: TeamPlayer[];
  /** Confirmed players without a team; null when the previa builds the teams, so nothing can be moved here. */
  free: BenchPlayer[] | null;
  version: string;
  medalCuts: MedalCut[];
}

const Medal: FC<{ mmr: number | null; cuts: MedalCut[] }> = ({ mmr, cuts }) => {
  const medal = medalForMmr(mmr, cuts);
  const label = medal?.label ?? 'Sin medalla';
  return (
    <span class="tm-medal" role="img" aria-label={label} title={label}>
      <MedalBadge medal={medal} />
    </span>
  );
};

const rolesText = (roles: number[]): string => (roles.length ? roles.map(positionShort).join(', ') : 'Sin roles');

/** Where the player goes: how the form works without JavaScript, and what the page script fills in with a click. */
const MoveSelect: FC<{ player: { id: number; name: string }; teams: Team[]; current?: number }> = ({ player, teams, current }) => (
  <Select class="tm-move" name={`team:${player.id}`} aria-label={`Equipo de ${player.name}`}>
    <option value="">Sin equipo</option>
    {teams.map((team) => (
      <option value={String(team.id)} selected={team.id === current}>
        {team.code} · {team.name}
      </option>
    ))}
  </Select>
);

function benchHelp(free: number, placed: number, teams: number): string {
  if (free > 0) return teams > 0 ? 'Elige un jugador y luego el equipo.' : 'Agrega un equipo para colocarlos.';
  if (placed === 0) return 'Todavía no hay inscritos confirmados.';
  const missing = teams * TEAM_SIZE - placed;
  const rest = missing > 0 ? ` Para llenar los ${teams * TEAM_SIZE} puestos faltan ${missing} inscritos.` : '';
  return `Todos los inscritos tienen equipo.${rest}`;
}

const Bench: FC<{ board: Board; free: BenchPlayer[] }> = ({ board, free }) => (
  <section class="card tm-bench" id="bench" aria-labelledby="benchTitle">
    <h2 id="benchTitle">
      Sin equipo <span class="draft-count">{free.length}</span>
    </h2>
    <p data-bench-help role="status">
      {benchHelp(free.length, board.members.length, board.teams.length)}
    </p>
    <ul>
      {free.map((player) => (
        <li>
          <button type="button" class="tm-free" data-sel={String(player.id)} data-name={player.name} aria-pressed="false" disabled>
            <Medal mmr={player.mmr} cuts={board.medalCuts} />
            <b>{player.name}</b>
            <span class="num">{num(player.mmr)}</span>
            {player.mmrDeclared ? <OwnMmr declared /> : <small>{rolesText(player.roles)}</small>}
          </button>
          <MoveSelect player={player} teams={board.teams} />
          {player.mmrDeclared ? (
            <a class="btn sm tm-check" href={`/admin/jugadores/${player.id}`} aria-label={`Corroborar a ${player.name}`}>
              Corroborar
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  </section>
);

const Slot: FC<{ board: Board; team: Team; member: TeamPlayer }> = ({ board, team, member }) => (
  <li class={`tm-slot${board.free ? '' : ' fixed'}`}>
    <Medal mmr={member.mmr} cuts={board.medalCuts} />
    <span class="nm" title={member.name}>
      {member.name}
    </span>
    <span class="num">{num(member.mmr)}</span>
    {board.free ? (
      <>
        <label class="tm-round" title={member.captain ? 'Capitán' : 'Marcar capitán'}>
          <input
            type="radio"
            name={`captain:${team.id}`}
            value={String(member.playerId)}
            checked={member.captain}
            aria-label={member.captain ? `${member.name} es el capitán` : `Marcar capitán a ${member.name}`}
          />
          <span aria-hidden="true">C</span>
        </label>
        <button type="button" class="tm-round rm" data-rm={String(member.playerId)} aria-label={`Quitar a ${member.name} de ${team.name}`} title="Quitar del equipo">
          ✕
        </button>
        <MoveSelect player={{ id: member.playerId, name: member.name }} teams={board.teams} current={team.id} />
      </>
    ) : member.captain ? (
      <span class="tm-round on" title="Capitán" role="img" aria-label="Capitán">
        C
      </span>
    ) : null}
    <OwnMmr declared={member.mmrDeclared} />
  </li>
);

const CaptainLine: FC<{ team: Team; players: TeamPlayer[]; editable: boolean }> = ({ team, players, editable }) => {
  const marked = players.find((player) => player.captain);
  if (editable && players.length > 0 && !marked) return <p class="tm-cap miss">Falta marcar capitán</p>;
  const name = marked?.name ?? team.captain;
  if (name) {
    return (
      <p class="tm-cap">
        Capitán: <b>{name}</b>
      </p>
    );
  }
  return <p class="tm-cap">{players.length === 0 ? 'Sin jugadores todavía' : 'Sin capitán'}</p>;
};

const Emblem: FC<{ team: Team }> = ({ team }) => {
  const emblem = resolveEmblem(team, useContext(EmblemSourcesContext));
  return emblem.kind === 'image' || emblem.kind === 'hero' ? (
    <img class="tm-emb" src={emblem.src} alt={`Emblema de ${team.name}`} />
  ) : (
    <span class="tm-emb none" role="img" aria-label="Sin emblema" title="Sin emblema">
      —
    </span>
  );
};

const TeamCard: FC<{ board: Board; team: Team }> = ({ board, team }) => {
  const players = board.members.filter((member) => member.teamId === team.id);
  const empty = Math.max(0, TEAM_SIZE - players.length);
  const rated = players.filter((player) => player.mmr !== null);
  const average = rated.length ? Math.round(rated.reduce((sum, player) => sum + player.mmr!, 0) / rated.length) : null;
  return (
    <article class="tm-card" id={`card-${team.id}`} style={`--tc:${teamColor(team.id)}`} aria-label={team.name}>
      <header>
        <span class="badge">{team.code}</span>
        <Emblem team={team} />
        <h2 title={team.name}>{team.name}</h2>
      </header>
      <div class="tm-cap-row">
        <CaptainLine team={team} players={players} editable={board.free !== null} />
        <a class="btn sm" href={`/admin/t/${board.tournament.id}/equipos?editar=${team.id}`} data-edit-open={`edit-${team.id}`} aria-label={`Editar equipo ${team.name}`}>
          Editar equipo
        </a>
      </div>
      <ol>
        {players.map((member) => (
          <Slot board={board} team={team} member={member} />
        ))}
        {board.free
          ? Array.from({ length: empty }, () => (
              <li class="tm-empty">
                <button type="button" class="tm-add" data-add={String(team.id)} data-team-name={team.name} data-room={String(empty)}>
                  ＋ Añadir jugador
                </button>
              </li>
            ))
          : null}
      </ol>
      {board.free || players.length > 0 ? (
        <footer>
          <span>
            MMR promedio <b>{num(average)}</b>
          </span>
          <span class={empty ? '' : 'tm-full'}>{empty ? `${empty === 1 ? 'Falta' : 'Faltan'} ${empty}` : 'Completo'}</span>
        </footer>
      ) : null}
    </article>
  );
};

/** Several players at once into one team. Only the page script opens it; its boxes are not part of the form. */
const PickDialog: FC<{ board: Board; free: BenchPlayer[] }> = ({ board, free }) => (
  <dialog class="confirm-modal wide" id="pickDialog" aria-labelledby="pickTitle">
    <h2 id="pickTitle"></h2>
    <p data-pick-lead></p>
    <div class="tm-pick-tools">
      <label class="f">
        Buscar jugador
        <input type="search" data-pick-search placeholder="Nombre" />
      </label>
      <div class="draft-filters" role="group" aria-label="Filtrar por rol">
        <button type="button" class="draft-filter" data-role="0" aria-pressed="true">
          Todos
        </button>
        {POSITIONS.map(({ position, label, short }) => (
          <button type="button" class="draft-filter" data-role={String(position)} aria-pressed="false" title={label}>
            {short}
          </button>
        ))}
      </div>
    </div>
    <div class="tm-pick-list">
      {free.map((player) => (
        <label class="opt" data-pick-row data-name={player.name} data-roles={player.roles.join(',')}>
          <input type="checkbox" data-pick value={String(player.id)} />
          <Medal mmr={player.mmr} cuts={board.medalCuts} />
          <span>
            {player.name}
            <small>{rolesText(player.roles)}</small>
            <OwnMmr declared={player.mmrDeclared} />
          </span>
          <b>{num(player.mmr)}</b>
        </label>
      ))}
      <p class="muted" data-pick-empty hidden={free.length > 0}>
        {free.length > 0 ? 'Nadie coincide con el filtro.' : 'No queda ningún inscrito sin equipo. Quita a alguien de otro equipo para moverlo.'}
      </p>
    </div>
    <div class="actions">
      <button class="btn" type="button" data-pick-close>
        Cancelar
      </button>
      <button class="btn pri" type="button" data-pick-add></button>
    </div>
  </dialog>
);

const Cards: FC<{ board: Board }> = ({ board }) => (
  <div class="team-grid">
    {board.teams.length === 0 ? <p class="empty-box">Todavía no hay equipos. Agrega el primero.</p> : null}
    {board.teams.map((team) => (
      <TeamCard board={board} team={team} />
    ))}
  </div>
);

/** Bench and team cards. One form for the whole board, so everything is saved at once, with or without JavaScript. */
export const TeamBoard: FC<{ board: Board }> = ({ board }) =>
  board.free ? (
    <form method="post" action={`/admin/t/${board.tournament.id}/equipos/jugadores`} data-board>
      <input type="hidden" name="version" value={board.version} />
      <div class="tm-board">
        <Bench board={board} free={board.free} />
        <Cards board={board} />
      </div>
      {board.teams.length > 0 ? (
        <div class="actions tm-board-save">
          <button class="btn pri" type="submit">
            Guardar jugadores
          </button>
        </div>
      ) : null}
      <PickDialog board={board} free={board.free} />
    </form>
  ) : (
    <div data-board>
      <Cards board={board} />
    </div>
  );
