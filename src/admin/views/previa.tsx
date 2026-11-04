import type { FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import {
  DRAFT_CAP_DEFAULT,
  DRAFT_TEAM_SIZE,
  capCheck,
  directSlot,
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

// The team chip sits next to the name (artboard 01) so the roles, MMR and ✕ columns stay aligned
// whether or not the player already belongs to a team.
const PlayerLine: FC<{ player: Pick<DraftPlayer, 'name' | 'region' | 'dotaNick'>; chip?: unknown }> = ({ player, chip }) => (
  <span class="pool-who draft-who">
    <span class="draft-who-name">
      <b>{player.name}</b>
      {chip ?? null}
    </span>
    <small>
      {player.dotaNick ? `Dota: ${player.dotaNick}` : 'Sin ID de Dota'} · {player.region ?? 'sin región'}
    </small>
  </span>
);

/**
 * One hue per slice, ordered so neighbours never look alike; deep jewel tones that sit on the
 * dark/gold panel. Each colour carries the label ink with the higher contrast (all ≥ 4.5:1).
 */
const WHEEL_COLORS: { fill: string; ink: string }[] = [
  { fill: '#c99a45', ink: '#12141f' },
  { fill: '#3d6fd6', ink: '#ffffff' },
  { fill: '#2f9a76', ink: '#12141f' },
  { fill: '#8a5ad0', ink: '#ffffff' },
  { fill: '#d2683c', ink: '#12141f' },
  { fill: '#c2425a', ink: '#ffffff' },
  { fill: '#2794ad', ink: '#12141f' },
  { fill: '#6e8a2c', ink: '#12141f' },
  { fill: '#b4479b', ink: '#ffffff' },
  { fill: '#4b56b8', ink: '#ffffff' },
  { fill: '#cf8a2e', ink: '#12141f' },
  { fill: '#3f8f5a', ink: '#12141f' },
  { fill: '#9e4b3a', ink: '#ffffff' },
  { fill: '#5a6fa0', ink: '#ffffff' },
  { fill: '#a0457a', ink: '#ffffff' },
  { fill: '#24786e', ink: '#ffffff' },
];

/** The colour of a team's slice, reused by the history chips so both read as the same team. */
export const wheelColor = (slot: number) => WHEEL_COLORS[(slot - 1) % WHEEL_COLORS.length]!;

/** Letter of a slot (1 → A): what the hub shows once the wheel lands. */
export const slotLetter = (slot: number) => teamName(slot).replace(/^Team\s+/, '');

/**
 * The wheel: a rotating group (slices, separators and labels) under a static layer (gold rim, ticks,
 * hub and pointer), so only the slices spin and the hub text stays upright. Angles are measured
 * clockwise from the top, where the pointer sits; slot k's centre is at (k − ½)·360/n.
 */
export const WheelSvg: FC<{ count: number; className?: string; id?: string; idle?: boolean; hub?: string; landedSlot?: number | null }> = ({
  count,
  className = 'draft-wheel',
  id,
  idle = false,
  hub = 'GIRAR',
  landedSlot = null,
}) => {
  const cx = 160;
  const cy = 160;
  const r = 146;
  const step = 360 / count;
  const at = (angle: number, radius: number) => {
    const rad = (angle * Math.PI) / 180;
    return { x: cx + radius * Math.sin(rad), y: cy - radius * Math.cos(rad) };
  };
  const fmt = (value: number) => value.toFixed(1);
  // Fewer slices leave room for a bigger label; 16 slices still fit a 10.5-unit font across the slice.
  const fontSize = count <= 4 ? 17 : count <= 8 ? 14.5 : count <= 12 ? 12.5 : 10.5;
  const slices = Array.from({ length: count }, (_, index) => {
    const start = step * index;
    const mid = start + step / 2;
    const a = at(start, r);
    const b = at(start + step, r);
    const large = step > 180 ? 1 : 0;
    // Labels run along the radius, starting near the rim and reading inward, the same way on every
    // slice, so the winner reads top-to-bottom under the pointer and nothing is upside down there.
    const anchor = at(mid, r - 20);
    return {
      d: `M${cx} ${cy} L${fmt(a.x)} ${fmt(a.y)} A${r} ${r} 0 ${large} 1 ${fmt(b.x)} ${fmt(b.y)} Z`,
      edge: a,
      anchor,
      rotate: mid + 90,
      color: wheelColor(index + 1),
      label: teamName(index + 1),
    };
  });
  // A pending turn reopened without animation is drawn already landed, so nothing jumps on load.
  const initial = landedSlot ? `transform:rotate(${(360 - step * (landedSlot - 0.5)).toFixed(2)}deg)` : undefined;
  return (
    <svg class={className} viewBox="0 0 320 320" role="img" aria-label={`Ruleta de ${count} equipos`}>
      <circle cx={cx} cy={cy} r={r + 8} fill="#0b0d16" />
      <g class={`wheel-rot${idle ? ' idle' : ''}`} id={id} style={initial}>
        {slices.map((slice) => (
          <path d={slice.d} fill={slice.color.fill} />
        ))}
        {count > 1
          ? slices.map((slice) => (
              <line x1={cx} y1={cy} x2={fmt(slice.edge.x)} y2={fmt(slice.edge.y)} stroke="#0b0d16" stroke-opacity=".55" stroke-width="1.2" />
            ))
          : null}
        {slices.map((slice) => (
          <text
            x={fmt(slice.anchor.x)}
            y={fmt(slice.anchor.y)}
            text-anchor="start"
            dominant-baseline="central"
            transform={`rotate(${fmt(slice.rotate)} ${fmt(slice.anchor.x)} ${fmt(slice.anchor.y)})`}
            class="draft-wheel-label"
            fill={slice.color.ink}
            font-size={String(fontSize)}
          >
            {slice.label}
          </text>
        ))}
      </g>
      <g class="wheel-static" aria-hidden="true">
        <circle cx={cx} cy={cy} r={r + 1.5} fill="none" stroke="#e6b65f" stroke-width="3" />
        <circle cx={cx} cy={cy} r={r + 6.5} fill="none" stroke="#e6b65f" stroke-opacity=".25" />
        {Array.from({ length: 48 }, (_, index) => {
          const outer = at(index * 7.5, r + 6);
          const inner = at(index * 7.5, r + (index % 2 === 0 ? 3.5 : 4.6));
          return <line x1={fmt(outer.x)} y1={fmt(outer.y)} x2={fmt(inner.x)} y2={fmt(inner.y)} stroke="#e6b65f" stroke-opacity=".55" />;
        })}
        <circle cx={cx} cy={cy} r="44" fill="#12141f" stroke="#e6b65f" stroke-width="2" />
        <circle cx={cx} cy={cy} r="38" fill="none" stroke="#e6b65f" stroke-opacity=".25" />
        <text x={cx} y={cy} text-anchor="middle" dominant-baseline="central" class={`draft-wheel-center${hub.length <= 2 ? ' letter' : ''}`} data-wheel-hub>
          {hub}
        </text>
        <path d="M147 0 H173 L160 26 Z" fill="#e6b65f" stroke="#0b0d16" stroke-width="1.5" stroke-linejoin="round" class="draft-wheel-pointer" />
      </g>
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
  available: {
    id: number;
    name: string;
    mmr: number;
    region: string | null;
    roles: number[];
    dotaNick: string | null;
    accountId?: number | null;
  }[];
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
          <div class="draft-list draft-participants">
            {participants.length === 0 ? <p class="muted">Todavía no hay participantes. Añádelos desde la bolsa.</p> : null}
            {participants.map((player) => {
              const captainOf = captains.find((captain) => captain.playerId === player.id);
              const picked = state.picks.find((pick) => pick.playerId === player.id);
              const chip = captainOf ? (
                <span class="cap" title={`Capitán de ${teamName(captainOf.slot)}`}>
                  Capitán · {teamName(captainOf.slot)}
                </span>
              ) : picked ? (
                <span class="tag" title={`Jugador de ${teamName(picked.slot)}`}>
                  {teamName(picked.slot)}
                </span>
              ) : null;
              return (
                <div class="draft-row">
                  <PlayerLine player={player} chip={chip} />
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
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </div>
          <div class="count draft-count">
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
              <div class="f">
                <span id="teamsLabel">Cantidad de equipos</span>
                {/* Without JavaScript the input still takes a typed number; the server bounds it to 2..16. */}
                <div class="draft-stepper" data-draft-stepper data-min="2" data-max="16">
                  <button type="button" data-step="-1" aria-label="Menos equipos" disabled={state.settings.teams <= 2}>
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
                  <button type="button" data-step="1" aria-label="Más equipos" disabled={state.settings.teams >= 16}>
                    +
                  </button>
                </div>
              </div>
              <label class="f">
                Tope de MMR por equipo
                <input name="mmrCap" value={String(state.settings.mmrCap)} inputmode="numeric" data-digits pattern="[0-9]{1,6}" maxlength="6" />
              </label>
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
            <p class="draft-modal-hint">No se cierra al pulsar fuera: solo con ✕, Cerrar o Esc.</p>
          </div>
          <button class="close" type="button" data-draft-close aria-label="Cerrar">
            ×
          </button>
        </header>
        <label class="f">
          Buscar
          <input type="search" data-draft-search placeholder="Nombre, apodo o ID" autocomplete="off" />
        </label>
        <div class="draft-modal-list" data-draft-candidates>
          {available.length === 0 ? <p class="muted">No quedan jugadores con MMR fuera de la previa.</p> : null}
          {available.map((player) => (
            <div class="draft-row" data-name={[player.name, player.dotaNick ?? '', player.accountId ?? '', player.id].join(' ')}>
              <PlayerLine player={player} />
              <Roles roles={player.roles} />
              <span class="mmr">{player.mmr.toLocaleString('es-PE')}</span>
              <form method="post" action={`/admin/t/${tournament.id}/previa/participantes`}>
                <input type="hidden" name="playerId" value={String(player.id)} />
                <button class="btn sm" type="submit">
                  Añadir
                </button>
              </form>
              <p class="draft-row-error" data-draft-row-error hidden />
            </div>
          ))}
          <p class="muted draft-modal-empty" data-draft-empty hidden>
            Ningún jugador coincide con la búsqueda.
          </p>
        </div>
        <footer>
          <span class="muted">
            <b data-draft-count>{participants.length}</b> participantes en la previa
          </span>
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
        <b>
          <span class="draft-chip" style={`--tc:${wheelColor(team.slot).fill}`} aria-hidden="true">
            {slotLetter(team.slot)}
          </span>
          {team.name}
        </b>
        <small class={over ? 'over' : ''}>
          {team.mmr.toLocaleString('es-PE')} / {cap.toLocaleString('es-PE')}
        </small>
      </header>
      <div class="budget">
        <i class={over ? 'over' : ''} style={`width:${pct}%`} />
      </div>
      <div class="draft-slots">
        {team.players.map((player) => (
          <div>
            <span>
              {player.name}
              {player.id === team.captainId ? <em> · capitán</em> : null}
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
            missing.length > 0 ? (
              <span class="btn pri" aria-disabled="true">
                Confirmar equipos
              </span>
            ) : (
              <a class="btn pri" href={`/admin/t/${tournament.id}/previa/confirmar`}>
                Revisar y confirmar
              </a>
            )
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
            <WheelSvg
              count={state.settings.teams}
              landedSlot={pending}
              hub={pending !== null ? slotLetter(pending) : confirmed ? '✓' : 'GIRAR'}
            />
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
          <p class="muted">Al azar entre los equipos con cupo; puede repetirse el mismo capitán.</p>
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
          {!confirmed && (pending === null || pending === directSlot(state)) && state.picks.length > 0 ? (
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
  const captainName = (entry: DraftTeam) => (entry.captainId === null ? null : (byId.get(entry.captainId)?.name ?? null));
  const history = [...state.picks].sort((a, b) => b.pickNumber - a.pickNumber).slice(0, 5);
  const candidate = free[0] ?? null;
  const cap = team && candidate ? capCheck(state, team.slot, candidate) : null;
  const mmrCap = state.settings.mmrCap;
  const fmt = (value: number) => value.toLocaleString('es-PE');
  // A reopened pending turn is drawn already landed; an animated reveal (?giro=1, the no-fetch path)
  // starts idle and spins to the winner in the browser.
  const landed = team !== null && !animate;
  return (
    <dialog
      class="draft-turn"
      open
      data-teams={String(state.settings.teams)}
      data-pending={String(team?.slot ?? 0)}
      data-animate={animate ? '1' : '0'}
      data-picks={String(state.picks.length)}
      aria-labelledby="turnTitle"
    >
      <canvas id="confetti" aria-hidden="true" />
      <header class="draft-turn-top">
        <h2 id="turnTitle">
          Previa <em>·</em> ruleta
        </h2>
        <div class="meta">
          <span class="live-badge">EN VIVO</span>
          <span>
            {state.participants.length - free.length} de {state.participants.length} asignados
          </span>
        </div>
        <div class="draft-turn-tools">
          <button class="btn sm ghost" type="button" data-draft-sound aria-pressed="true" title="Sonido del sorteo">
            🔊 Sonido
          </button>
          <a class="btn sm ghost" href={`/admin/t/${tournament.id}/previa/ruleta`}>
            Cerrar (se guarda)
          </a>
        </div>
      </header>

      {/* Fallback data per slot: if the spin answer lacks the team details, the reveal reads them here. */}
      <ul hidden data-turn-teams>
        {teams.map((entry) => (
          <li
            data-slot={String(entry.slot)}
            data-name={entry.name}
            data-captain={captainName(entry) ?? ''}
            data-mmr={String(entry.mmr)}
            data-color={wheelColor(entry.slot).fill}
          />
        ))}
      </ul>

      <div class="draft-turn-body">
        <section class="draft-turn-wheel" aria-label="Ruleta">
          <div class="draft-turn-disc">
            <WheelSvg
              count={state.settings.teams}
              id="draftDisc"
              className="disc"
              idle={team === null || animate}
              hub={landed && team ? slotLetter(team.slot) : 'GIRAR'}
              landedSlot={landed && team ? team.slot : null}
            />
          </div>
          {team === null ? (
            <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/girar`} data-draft-spin class="draft-spin-form">
              <button class="btn pri draft-spin" type="submit" data-draft-spin-button>
                Girar la ruleta
              </button>
            </form>
          ) : (
            <button class="btn draft-spin" type="button" disabled title="Asigna al jugador para volver a girar">
              Girar de nuevo
            </button>
          )}
          <ol class="draft-history" data-draft-history aria-label="Últimas elecciones">
            {team ? (
              <li class="pending">
                <span class="n">#{state.picks.length + 1}</span>
                <span class="draft-chip" style={`--tc:${wheelColor(team.slot).fill}`} title={team.name}>
                  {slotLetter(team.slot)}
                </span>
                <span class="who">{team.name} · esperando elección…</span>
                <span class="mmr" />
              </li>
            ) : null}
            {history.map((pick) => {
              const player = byId.get(pick.playerId);
              return (
                <li>
                  <span class="n">#{pick.pickNumber}</span>
                  <span class="draft-chip" style={`--tc:${wheelColor(pick.slot).fill}`} title={teamName(pick.slot)}>
                    {slotLetter(pick.slot)}
                  </span>
                  <span class="who">{player?.name ?? '—'}</span>
                  <span class="mmr">{player ? fmt(player.mmr) : ''}</span>
                </li>
              );
            })}
            {history.length === 0 && team === null ? (
              <li class="empty" data-draft-history-empty>
                <span class="who">Sin elecciones todavía</span>
              </li>
            ) : null}
          </ol>
        </section>

        <section class="draft-turn-side">
          <div class="draft-winner" data-turn-idle hidden={team !== null}>
            <small>La ruleta está lista</small>
            <b class="draft-winner-team">Gira para empezar</b>
            <span class="draft-winner-cap">El capitán que salga elige entre {free.length} jugadores libres.</span>
          </div>
          <p class="draft-turn-error" data-turn-error role="alert" hidden />

          {/* Always rendered: after an in-place spin the browser fills the team and shows it, no reload. */}
          <div class="draft-turn-panel" data-turn-panel hidden={team === null}>
            <div class="draft-winner">
              <small data-turn-state>{team ? 'Turno pendiente · salió' : ''}</small>
              <b class="draft-winner-team" data-turn-name>
                {team?.name ?? ''}
              </b>
              <span class="draft-winner-cap">
                Capitán: <strong data-turn-captain>{team ? (captainName(team) ?? 'sin capitán') : ''}</strong> ·{' '}
                <span data-turn-mmr>{team ? fmt(team.mmr) : ''}</span> / {fmt(mmrCap)} MMR
              </span>
            </div>
            <form method="post" action={`/admin/t/${tournament.id}/previa/ruleta/asignar`} class="draft-assign" data-draft-assign>
              <label class="f">
                <span>
                  Elegir jugador para <span data-turn-name>{team?.name ?? ''}</span>
                </span>
                <Select name="playerId" data-draft-pick data-combobox>
                  {free.map((player) => (
                    <option value={String(player.id)} data-mmr={String(player.mmr)}>
                      {player.name} · {fmt(player.mmr)} MMR
                    </option>
                  ))}
                </Select>
              </label>
              <div class={`cap-box${cap?.over ? ' over' : ''}`} data-draft-cap data-team-mmr={String(team?.mmr ?? 0)} data-cap={String(mmrCap)}>
                <span class="big" data-draft-cap-big>
                  {cap?.over ? `Se pasa del tope por ${fmt(cap.excess)}` : 'Dentro del tope'}
                </span>
                <span class="cap-math" data-draft-cap-math />
                <p class="muted" data-draft-cap-note>
                  El tope se comprueba con el jugador elegido; si se pasa, se avisa en grande y se puede confirmar igual.
                </p>
                <input type="hidden" name="confirmarSobreTope" value="0" data-draft-over />
              </div>
              <div class="draft-assign-actions">
                <button class="btn ghost danger sm" type="button" data-draft-invalidate-open>
                  Invalidar giro…
                </button>
                <button class="btn pri" type="submit">
                  Asignar al equipo
                </button>
              </div>
            </form>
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
                    <b data-turn-name>{team?.name ?? ''}</b>
                    <span>
                      <span data-turn-captain>{team ? (captainName(team) ?? 'sin capitán') : ''}</span> · capitán
                    </span>
                    <span class="tag">Giro vigente</span>
                  </div>
                  <p>
                    Se anula el turno de <b data-turn-name>{team?.name ?? ''}</b> y la ruleta vuelve a girar.{' '}
                    <b>No se asigna ningún jugador</b> y no se descuenta nada del tope.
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
          </div>
        </section>
      </div>
    </dialog>
  );
};

/**
 * Review before confirming (S7, S11): every team with its players and total against the cap. The
 * «Revisé los equipos sobre el tope» checkbox exists only when some team passed the cap; the server refuses
 * the confirmation without it. Minimal markup: the styled screen follows artboard 06.
 */
export const DraftConfirmView: FC<{
  tournament: Tournament;
  state: DraftState;
  teams: DraftTeam[];
  missing: { slot: number; missing: number }[];
  overCap: { slot: number; excess: number }[];
}> = ({ tournament, state, teams, missing, overCap }) => {
  const cap = state.settings.mmrCap;
  const fmt = (value: number) => value.toLocaleString('es-PE');
  const over = new Map(overCap.map((entry) => [entry.slot, entry.excess]));
  return (
    <>
      <div class="head">
        <div>
          <h1>
            Previa <em>·</em> confirmar equipos
          </h1>
        </div>
        <div class="actions">
          <a class="btn" href={`/admin/t/${tournament.id}/previa/ruleta`}>
            Volver al tablero
          </a>
        </div>
      </div>
      <div class="draft-confirm">
        {teams.map((team) => (
          <section class="card" data-team-slot={String(team.slot)}>
            <h2>
              {team.name} {over.has(team.slot) ? <span class="err-text">Sobre tope</span> : team.full ? <span>Completo</span> : null}
            </h2>
            <ol>
              {team.players.map((player) => (
                <li>
                  <b>{player.name}</b> <span class="mmr">{fmt(player.mmr)}</span>
                </li>
              ))}
            </ol>
            <p>
              {fmt(team.mmr)} / {fmt(cap)}
              {over.has(team.slot) ? ` · +${fmt(over.get(team.slot)!)} sobre el tope` : ''}
            </p>
          </section>
        ))}
      </div>
      <form method="post" action={`/admin/t/${tournament.id}/previa/confirmar`} class="stack">
        {missing.length > 0 ? (
          <p class="err-text">
            Faltan jugadores: {missing.map((entry) => `${teamName(entry.slot)} (${entry.missing})`).join(', ')}.
          </p>
        ) : null}
        {overCap.length > 0 ? (
          <label class="check">
            <input type="checkbox" name="revisado" value="1" required />
            <span>
              Revisé {overCap.length === 1 ? 'el equipo' : `los ${overCap.length} equipos`} sobre el tope y {overCap.length === 1 ? 'lo' : 'los'}{' '}
              confirmo así.
            </span>
          </label>
        ) : null}
        <button class="btn pri" type="submit" disabled={missing.length > 0}>
          Confirmar equipos y generar fixture
        </button>
      </form>
    </>
  );
};
