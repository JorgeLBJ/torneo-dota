import type { FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import {
  DRAFT_CAP_DEFAULT,
  DRAFT_TEAM_SIZE,
  WHEEL_MODES,
  capCheck,
  draftTeams,
  teamName,
  type DraftPlayer,
  type DraftState,
  type DraftTeam,
} from '../../domain/draft.js';
import { positionShort } from '../../domain/pool.js';
import { Select } from './parts.js';

const Roles: FC<{ roles: number[] }> = ({ roles }) =>
  roles.length === 0 ? (
    <span class="muted">—</span>
  ) : (
    <span class="tag-row">
      {roles.map((position) => (
        <span class="pool-role">{positionShort(position)}</span>
      ))}
    </span>
  );

const PlayerLine: FC<{ player: DraftPlayer }> = ({ player }) => (
  <span class="pool-who">
    <b>{player.name}</b>
    <small>
      {player.region ?? 'Sin región'} · {player.mmr.toLocaleString('es-PE')} MMR
    </small>
  </span>
);

/** An SVG disc with one slice per team; the pointer sits at the top. */
export const WheelSvg: FC<{ count: number; className?: string; id?: string }> = ({ count, className = 'draft-wheel', id }) => {
  const cx = 160;
  const cy = 160;
  const r = 150;
  const point = (angle: number) => {
    const rad = (angle * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };
  const slices = Array.from({ length: count }, (_, index) => {
    const start = -90 + (360 / count) * index;
    const end = start + 360 / count;
    const a = point(start);
    const b = point(end);
    const midAngle = start + 360 / count / 2;
    const mid = point(midAngle);
    return {
      d: `M${cx} ${cy} L${a.x.toFixed(1)} ${a.y.toFixed(1)} A${r} ${r} 0 0 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)} Z`,
      mid,
      angle: midAngle + 90,
      label: teamName(index + 1),
    };
  });
  return (
    <svg class={className} id={id} viewBox="0 0 320 320" role="img" aria-label={`Ruleta de ${count} equipos`}>
      <circle cx={cx} cy={cy} r={r + 2} fill="#12141f" stroke="#272c45" />
      {slices.map((slice, index) => (
        <path d={slice.d} fill={index % 2 === 0 ? '#e6b65f' : '#1a1e2e'} fill-opacity={index % 2 === 0 ? '.24' : '1'} />
      ))}
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#e6b65f" stroke-opacity=".4" />
      {slices.map((slice) => (
        <text
          x={slice.mid.x}
          y={slice.mid.y}
          text-anchor="middle"
          dominant-baseline="middle"
          transform={`rotate(${slice.angle} ${slice.mid.x} ${slice.mid.y})`}
          class="draft-wheel-label"
        >
          {slice.label}
        </text>
      ))}
      <circle cx={cx} cy={cy} r="48" fill="#12141f" stroke="#e6b65f" />
      <text x={cx} y={cy + 5} text-anchor="middle" class="draft-wheel-center">
        GIRAR
      </text>
    </svg>
  );
};

const Steps: FC<{ active: 1 | 2 | 3 | 4 }> = ({ active }) => (
  <nav class="steps" aria-label="Pasos de la previa">
    {[
      ['1', 'Participantes'],
      ['2', 'Equipos y capitanes'],
      ['3', 'Ruleta'],
      ['4', 'Confirmar y jugar'],
    ].map(([number, label], index) => (
      <span class={`step${Number(number) === active ? ' on' : Number(number) < active ? ' done' : ''}`}>
        <b>{number}</b> {label}
      </span>
    ))}
  </nav>
);

export const PreviaView: FC<{
  tournament: Tournament;
  state: DraftState;
  available: { id: number; name: string; mmr: number; region: string | null; roles: number[]; dotaNick: string | null }[];
  teams: DraftTeam[];
  missing: { slot: number; missing: number }[];
  capDefault: number;
  removing?: DraftPlayer;
  removingWhere?: string;
}> = ({ tournament, state, available, teams, missing, removing, removingWhere }) => {
  const participants = state.participants;
  const captains = state.captains;
  const open = state.settings.status === 'open';
  const filled = teams.filter((team) => team.full).length;
  const removeWhere = removingWhere ?? 'participante de un equipo';
  return (
    <>
      <div class="head">
        <div>
          <h1>Previa <em>·</em> equipos</h1>
          <p class="sub">
            Antes de la liga se arman los equipos: eliges participantes de la bolsa, defines cuántos equipos, un capitán por equipo y el
            tope de MMR. Después se abre la ruleta.
          </p>
        </div>
        <div class="actions">
          <a class="btn" href={`/t/${tournament.slug}/libres`} target="_blank" rel="noopener">
            Ver link público
          </a>
          <a class="btn pri" href={`/admin/t/${tournament.id}/previa/ruleta`}>
            {open ? 'Abrir la ruleta' : 'Ver el armado'}
          </a>
        </div>
      </div>

      <Steps active={open ? 2 : 4} />

      <div class="cols draft-cols">
        <section class="card">
          <div class="card-head">
            <h2>
              Participantes <span>{participants.length}</span>
            </h2>
            {open ? (
              <button class="btn pri sm" type="button" data-draft-open>
                Añadir participantes
              </button>
            ) : null}
          </div>
          <p class="muted">
            Solo jugadores con MMR. La ✕ quita al jugador; si es capitán o ya está en un equipo, primero pide confirmación y avisa de lo
            que cambia.
          </p>
          <div class="draft-list">
            {participants.length === 0 ? <p class="muted">Todavía no hay participantes. Añádelos desde la bolsa.</p> : null}
            {participants.map((player) => {
              const captainOf = captains.find((captain) => captain.playerId === player.id);
              const picked = state.picks.find((pick) => pick.playerId === player.id);
              return (
                <div class="draft-row">
                  <PlayerLine player={player} />
                  {captainOf ? (
                    <span class="cap" title={`Capitán de ${teamName(captainOf.slot)}`}>
                      Capitán · {teamName(captainOf.slot)}
                    </span>
                  ) : picked ? (
                    <span class="tag" title={`Jugador de ${teamName(picked.slot)}`}>
                      {teamName(picked.slot)}
                    </span>
                  ) : null}
                  <Roles roles={player.roles} />
                  <span class="mmr">{player.mmr.toLocaleString('es-PE')}</span>
                  {open ? (
                    captainOf || picked ? (
                      <a
                        class="x"
                        href={`?quitar=${player.id}`}
                        data-remove-player={String(player.id)}
                        data-remove-name={player.name}
                        data-remove-where={captainOf ? `capitán de ${teamName(captainOf.slot)}` : `jugador de ${teamName(picked!.slot)}`}
                        data-tid={String(tournament.id)}
                        aria-label={`Quitar a ${player.name}`}
                      >
                        ×
                      </a>
                    ) : (
                      <form method="post" action={`/admin/t/${tournament.id}/previa/participantes/${player.id}/eliminar`}>
                        <button class="x" type="submit" aria-label={`Quitar a ${player.name}`}>
                          ×
                        </button>
                      </form>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>
          <div class="count">
            <span>
              <b>{participants.length}</b> participantes
            </span>
            <span>
              <b>{state.settings.teams}</b> equipos × {DRAFT_TEAM_SIZE} = <b>{state.settings.teams * DRAFT_TEAM_SIZE}</b>
            </span>
            {missing.length > 0 ? (
              <span class="bad">
                Faltan {missing.reduce((sum, item) => sum + item.missing, 0)} para completar los equipos
              </span>
            ) : (
              <span class="ok-text">Todos los equipos completos</span>
            )}
          </div>
        </section>

        <section class="card">
          <h2>Equipos y reglas</h2>
          <form method="post" action={`/admin/t/${tournament.id}/previa`} class="stack">
            <div class="grid2">
              <label class="f">
                Cantidad de equipos
                <input name="teams" value={String(state.settings.teams)} inputmode="numeric" data-digits pattern="[0-9]{1,2}" maxlength="2" />
              </label>
              <label class="f">
                Tope de MMR por equipo
                <input name="mmrCap" value={String(state.settings.mmrCap)} inputmode="numeric" data-digits pattern="[0-9]{1,6}" maxlength="6" />
              </label>
            </div>
            <div class="f">
              <span>Modo de la ruleta</span>
              <div class="draft-modes">
                {WHEEL_MODES.map((mode) => (
                  <label class="radio">
                    <input type="radio" name="wheelMode" value={mode.key} checked={state.settings.wheelMode === mode.key} />
                    <span>
                      <b>{mode.label}</b>
                      <small>{mode.description}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div class="f">
              <span>Capitanes (uno por equipo)</span>
              <div class="draft-captains">
                {Array.from({ length: state.settings.teams }, (_, index) => {
                  const slot = index + 1;
                  const current = captains.find((captain) => captain.slot === slot)?.playerId ?? null;
                  return (
                    <label class="row">
                      <small>{teamName(slot)}</small>
                      <Select name={`captain:${slot}`} data-combobox>
                        <option value="" selected={current === null}>
                          Sin capitán
                        </option>
                        {participants.map((player) => (
                          <option value={String(player.id)} selected={player.id === current}>
                            {player.name} · {player.mmr.toLocaleString('es-PE')}
                          </option>
                        ))}
                      </Select>
                      {current === null ? <span class="missing">Falta capitán</span> : <span class="ok-text">✓</span>}
                    </label>
                  );
                })}
              </div>
            </div>
            <div class="actions">
              <button class="btn pri" type="submit" disabled={!open}>
                Guardar previa
              </button>
              <span class="muted">El tope se avisa al elegir, no bloquea.</span>
            </div>
          </form>
        </section>
      </div>

      <dialog class="draft-modal" id="addParticipants" aria-labelledby="addTitle">
        <header>
          <div>
            <h2 id="addTitle">Añadir participantes</h2>
            <p class="muted">Busca y añade de uno en uno. Solo aparecen jugadores con MMR; los que ya están no figuran.</p>
          </div>
          <button class="close" type="button" data-draft-close aria-label="Cerrar">
            ×
          </button>
        </header>
        <label class="f">
          Buscar
          <input data-draft-search placeholder="Nombre, apodo o ID" />
        </label>
        <div class="draft-modal-list" data-draft-candidates>
          {available.length === 0 ? <p class="muted">No quedan jugadores con MMR fuera de la previa.</p> : null}
          {available.map((player) => (
            <div class="draft-row" data-name={`${player.name} ${player.dotaNick ?? ''}`}>
              <PlayerLine player={{ ...player, dotaNick: player.dotaNick, roles: player.roles }} />
              <Roles roles={player.roles} />
              <span class="mmr">{player.mmr.toLocaleString('es-PE')}</span>
              <form method="post" action={`/admin/t/${tournament.id}/previa/participantes`}>
                <input type="hidden" name="playerId" value={String(player.id)} />
                <button class="btn sm" type="submit">
                  Añadir
                </button>
              </form>
            </div>
          ))}
        </div>
        <footer>
          <span class="muted">{participants.length} participantes en la previa</span>
          <button class="btn" type="button" data-draft-close>
            Cerrar
          </button>
        </footer>
      </dialog>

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
            <span class="cap" data-remove-where />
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
        <p class="note">El aviso solo aparece si el jugador es capitán o ya está en un equipo.</p>
      </dialog>

      {removing ? (
        <>
        <dialog class="draft-modal draft-remove" id="removeDialog" data-auto-open open aria-labelledby="removeTitle">
          <header>
            <div>
              <h2 id="removeTitle">Quitar a {removing.name}</h2>
            </div>
            <a class="close" href={`/admin/t/${tournament.id}/previa`} aria-label="Cerrar">
              ×
            </a>
          </header>
          <div class="draft-remove-body">
            <div class="draft-remove-who">
              <span class="pool-who">
                <b>{removing.name}</b>
                <small>
                  {removing.dotaNick ? `Dota: ${removing.dotaNick}` : 'Sin ID de Dota'} · {removing.region ?? 'sin región'} ·{' '}
                  {removing.mmr.toLocaleString('es-PE')} MMR
                </small>
              </span>
              {removeWhere ? <span class="cap">{removeWhere}</span> : null}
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
            <a class="btn" href={`/admin/t/${tournament.id}/previa`}>
              Cancelar
            </a>
            <form method="post" action={`/admin/t/${tournament.id}/previa/participantes/${removing.id}/eliminar`}>
              <input type="hidden" name="confirmar" value="1" />
              <button class="btn danger" type="submit">
                Quitar de todas formas
              </button>
            </form>
          </footer>
          <p class="note">El aviso solo aparece si el jugador es capitán o ya está en un equipo.</p>
        </dialog>
        <noscript>
          <div class="card stack">
            <h2>Quitar a {removing.name}</h2>
            <p>{removing.name} es {removeWhere}. Si lo quitas, su equipo queda incompleto.</p>
            <div class="actions">
              <a class="btn" href={`/admin/t/${tournament.id}/previa`}>
                Cancelar
              </a>
              <form method="post" action={`/admin/t/${tournament.id}/previa/participantes/${removing.id}/eliminar`}>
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

const TeamCard: FC<{ team: DraftTeam; cap: number; highlight?: boolean }> = ({ team, cap, highlight }) => {
  const over = team.mmr > cap;
  const pct = Math.min(100, Math.round((team.mmr / cap) * 100));
  return (
    <div class={`draft-team${highlight ? ' turn' : ''}`}>
      <header>
        <b>{team.name}</b>
        <small class={over ? 'over' : ''}>
          {team.mmr.toLocaleString('es-PE')} / {cap.toLocaleString('es-PE')}
        </small>
      </header>
      <div class="budget">
        <i class={over ? 'over' : ''} style={`width:${pct}%`} />
      </div>
      <div class="draft-slots">
        {team.players.map((player, index) => (
          <div>
            <span>
              {player.name}
              {index === 0 ? <em> · capitán</em> : null}
            </span>
            <span>{player.mmr.toLocaleString('es-PE')}</span>
          </div>
        ))}
        {Array.from({ length: team.slotsLeft }, () => (
          <div class="empty">
            <span>—</span>
            <span>libre</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const DraftBoardView: FC<{
  state: DraftState;
  teams: DraftTeam[];
  free: DraftPlayer[];
  missing: { slot: number; missing: number }[];
  turnOpen: boolean;
  tournament: Tournament;
}> = ({ state, teams, free, missing, turnOpen, tournament }) => {
  const pending = state.settings.pendingSlot;
  const confirmed = state.settings.status === 'confirmed';
  return (
    <>
      <div class="head">
        <div>
          <h1>Previa <em>·</em> ruleta</h1>
          <p class="sub">
            {confirmed
              ? 'La previa está confirmada: los equipos juegan la liga. Puedes volver a la lista para casos extraordinarios.'
              : 'Gira la ruleta entre los capitanes que todavía tienen cupo; se abre maximizada, el que sale elige un jugador libre y vuelve a girar. Todo se guarda al instante.'}
          </p>
        </div>
        <div class="actions">
          {!confirmed ? <span class="live-badge">EN VIVO</span> : null}
          <a class="btn" href={`/t/${tournament.slug}/libres`} target="_blank" rel="noopener">
            Link público
          </a>
          {!confirmed ? (
            <form method="post" action={`/admin/t/${tournament.id}/previa/confirmar`}>
              <button class="btn pri" type="submit" disabled={missing.length > 0}>
                Confirmar equipos
              </button>
            </form>
          ) : (
            <a class="btn pri" href={`/admin/t/${tournament.id}/resultados`}>
              Ir a Resultados
            </a>
          )}
        </div>
      </div>

      <div class="draft-board">
        <section class="card draft-wheel-card">
          <h2>Ruleta</h2>
          <div class="draft-wheel-wrap">
            <WheelSvg count={state.settings.teams} />
          </div>
          {pending !== null && !turnOpen ? (
            <a class="btn pri" href={`?turno=1`}>
              Turno pendiente: {teamName(pending)} · continuar
            </a>
          ) : confirmed ? null : (
            <a class="btn pri" href={`?pantalla=1`}>
              Abrir la ruleta
            </a>
          )}
          <p class="muted">
            {state.settings.wheelMode === 'repeat'
              ? 'Puede repetirse el mismo capitán.'
              : state.settings.wheelMode === 'round'
                ? 'Nadie repite hasta que todos elijan una vez.'
                : 'Serpentina fija: A, B, C… y de vuelta.'}
          </p>
        </section>

        <section class="card">
          <h2>
            Libres <span>{free.length}</span>
          </h2>
          <p class="muted">Participantes que todavía no están asignados a ningún equipo.</p>
          <div class="draft-list">
            {free.length === 0 ? <p class="muted">No quedan jugadores libres.</p> : null}
            {free.map((player) => (
              <div class="draft-row">
                <PlayerLine player={player} />
                <Roles roles={player.roles} />
                <span class="mmr">{player.mmr.toLocaleString('es-PE')}</span>
              </div>
            ))}
          </div>
        </section>

        <section class="card">
          <h2>
            Equipos <span>{teams.filter((team) => team.full).length} de {teams.length} completos</span>
          </h2>
          <div class="draft-teams">
            {teams.map((team) => (
              <TeamCard team={team} cap={state.settings.mmrCap} highlight={pending === team.slot} />
            ))}
          </div>
        </section>
      </div>

      <div class="draft-foot">
        <span class="muted">Cada elección se guarda al instante. Si cierras la página, al volver sigues donde estabas.</span>
        <div class="actions">
          {!confirmed && pending === null && state.picks.length > 0 ? (
            <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/deshacer`}>
              <button class="btn" type="submit">
                Deshacer última elección
              </button>
            </form>
          ) : null}
          <a class="btn" href={`/admin/t/${tournament.id}/previa`}>
            Ver configuración
          </a>
          {confirmed ? (
            <details class="pool-confirm">
              <summary class="btn danger">Reabrir previa</summary>
              <form method="post" action={`/admin/t/${tournament.id}/previa/reabrir`}>
                <p class="err-text">
                  Quita los equipos y el fixture generados para corregir elecciones. Solo funciona si no hay resultados cargados.
                </p>
                <button class="btn danger" type="submit">
                  Reabrir y corregir
                </button>
              </form>
            </details>
          ) : null}
          {pending !== null && !turnOpen ? <a class="btn pri" href="?turno=1">Continuar turno</a> : null}
        </div>
      </div>
    </>
  );
};

export const DraftTurnDialog: FC<{
  state: DraftState;
  teams: DraftTeam[];
  free: DraftPlayer[];
  tournament: Tournament;
  animate: boolean;
}> = ({ state, teams, free, tournament, animate }) => {
  const pending = state.settings.pendingSlot;
  const team = teams.find((candidate) => candidate.slot === pending) ?? null;
  const byId = new Map(state.participants.map((player) => [player.id, player]));
  const history = [...state.picks].sort((a, b) => b.pickNumber - a.pickNumber).slice(0, 5);
  const candidate = free[0] ?? null;
  const cap = team && candidate ? capCheck(state, team.slot, candidate) : null;
  return (
    <dialog
      class="draft-turn"
      open
      data-teams={String(state.settings.teams)}
      data-pending={String(team?.slot ?? 0)}
      data-animate={animate ? '1' : '0'}
      aria-labelledby="turnTitle"
    >
      <canvas id="confetti" aria-hidden="true" />
      <header class="draft-turn-top">
        <h2 id="turnTitle">Previa · ruleta</h2>
        <div class="meta">
          <span class="live-badge">EN VIVO</span>
          <span>Ronda {state.settings.round}</span>
          <span>·</span>
          <span>{state.participants.length - free.length} de {state.participants.length} asignados</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn sm ghost" type="button" data-draft-sound aria-pressed="true" title="Sonido del sorteo">
            🔊 Sonido
          </button>
          <a class="btn sm ghost" href={`/admin/t/${tournament.id}/previa/ruleta`}>
            Cerrar (se guarda)
          </a>
        </div>
      </header>

      <div class="draft-turn-body">
        <section class="draft-turn-wheel">
          <WheelSvg count={state.settings.teams} id="draftDisc" className={team === null ? 'disc idle' : 'disc'} />
          <span class="pointer" aria-hidden="true" />
          {team === null ? (
            <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/girar`} data-draft-spin style="width:min(430px,100%)">
              <button class="btn pri" type="submit" style="width:100%">
                Girar la ruleta
              </button>
            </form>
          ) : (
            <button class="btn" type="button" disabled title="Asigna al jugador para volver a girar">
              Girar de nuevo
            </button>
          )}
          <ul class="draft-history">
            {history.length === 0 ? (
              <li>
                <span>Sin elecciones todavía</span>
                <span />
              </li>
            ) : (
              history.map((pick) => (
                <li>
                  <span>Ronda {pick.round}</span>
                  <span>
                    <b>{teamName(pick.slot)}</b> eligió a {byId.get(pick.playerId)?.name ?? '—'}
                  </span>
                </li>
              ))
            )}
            {team ? (
              <li>
                <span>Ronda {state.settings.round}</span>
                <span>
                  <b>{team.name}</b> · esperando elección
                </span>
              </li>
            ) : null}
          </ul>
        </section>

        <section class="draft-turn-side">
          {team === null ? (
            <div class="draft-winner">
              <small>La ruleta está lista</small>
              <b>Gira para empezar</b>
              <span>El capitán que salga elige entre {free.length} jugadores libres.</span>
            </div>
          ) : (
            <>
              <div class="draft-winner">
                <small>Turno pendiente · salió</small>
                <b>{team.name}</b>
                <span>
                  Capitán: <b>{team.players[0]?.name ?? 'sin capitán'}</b> · {team.mmr.toLocaleString('es-PE')} /{' '}
                  {state.settings.mmrCap.toLocaleString('es-PE')}
                </span>
              </div>
              <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/asignar`} class="stack" data-draft-assign>
                <label class="f">
                  Elegir jugador para {team.name}
                  <Select name="playerId" data-draft-pick data-combobox>
                    {free.map((player) => (
                      <option value={String(player.id)} data-mmr={String(player.mmr)}>
                        {player.name} · {player.mmr.toLocaleString('es-PE')} MMR
                      </option>
                    ))}
                  </Select>
                </label>
                <div class="cap-box" data-draft-cap data-team-mmr={String(team.mmr)} data-cap={String(state.settings.mmrCap)}>
                  <span class="big" data-draft-cap-big>
                    {cap?.over ? `Se pasa del tope por ${cap.excess.toLocaleString('es-PE')}` : 'Dentro del tope'}
                  </span>
                  <p class="muted" data-draft-cap-note>
                    El tope se comprueba con el jugador elegido; si se pasa, se avisa en grande y se puede confirmar igual.
                  </p>
                  <input type="hidden" name="confirmarSobreTope" value="0" data-draft-over />
                </div>
                <div class="actions">
                  <button class="btn pri" type="submit">
                    Asignar al equipo
                  </button>
                </div>
              </form>
              <button class="btn sm ghost danger" type="button" data-draft-invalidate-open>
                Invalidar giro…
              </button>
              <dialog class="draft-modal draft-invalidate" id="draftInvalidate" aria-labelledby="invalidateTitle">
                <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/invalidar`}>
                  <header>
                    <div>
                      <h2 id="invalidateTitle">Invalidar el giro</h2>
                    </div>
                    <button class="close" type="button" data-draft-invalidate-close aria-label="Cerrar">
                      ×
                    </button>
                  </header>
                  <div class="draft-invalidate-body">
                    <div class="draft-invalidate-team">
                      <b>{team.name}</b>
                      <span>{team.players[0]?.name ?? 'sin capitán'} · capitán</span>
                      <span class="tag">Giro vigente</span>
                    </div>
                    <p>
                      Se anula el turno de <b>{team.name}</b> y la ruleta vuelve a girar. <b>No se asigna ningún jugador</b> y no se
                      descuenta nada del tope.
                    </p>
                    <p class="muted">
                      Solo para emergencias: el capitán no está, la ruleta salió mal por un error técnico o se transmitió el turno
                      equivocado.
                    </p>
                    <label class="f">
                      <span>
                        Escribe <b style="color:var(--fg)">INVALIDAR</b> para confirmar
                      </span>
                      <input name="confirmar" placeholder="INVALIDAR" data-draft-word autocomplete="off" />
                    </label>
                    <p class="muted">Se escribe para que nadie invalide un giro por accidente. El botón se activa solo cuando coincide.</p>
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
            </>
          )}
        </section>
      </div>
    </dialog>
  );
};
