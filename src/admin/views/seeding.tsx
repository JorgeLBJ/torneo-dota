import type { Child, FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import { DE_SLOTS, deSlotForKey, type DeSlot, type DeSlotKey, type Position } from '../../domain/double-elimination.js';
import { TEAM_UNKNOWN, type DraftState, type DraftTeam } from '../../domain/draft.js';
import {
  LETTER_FATES,
  SEED_LETTERS,
  SEED_TEAMS,
  checkSeedTeamCount,
  freeLetters,
  letterFateText,
  nextFreeLetter,
  seedAt,
  seedingComplete,
  unassignedSlots,
  type SeedingState,
} from '../../domain/seeding.js';
import { teamColor } from './previa.js';

// Seeding of the playoff after the previa (S13): design/siembra-playoff 01 «Lugares por clic» (bracket with clickable
// free letters, unassigned teams on the left, «Girar la siguiente letra»), 04 «Lugar elegido» (a centred wheel of
// ONLY the unassigned teams, or «Asignar a mano») and 03 «Llave sembrada» (all six letters filled, confirm). Every
// action is a plain form post; admin.js spins in place, refreshes the page content without navigating and opens
// the stage without a reload.

const fmt = (value: number) => value.toLocaleString('es-PE');
const avgText = (average: number | null) => (average === null ? '—' : fmt(average));

// ---------------------------------------------------------------------------------------------------------
// The six-team bracket, laid out once at the design size of the artboards (the browser scales it to fit). The
// geometry follows the generic template of design/siembra-playoff: four round-1 rows in the upper bracket (A–B,
// E, C–D, F), two in the lower one, the grand final between the two finals.

/** Design sizes: the bracket of 01 shares the screen with the teams panel; the seeded bracket of 03 is taller. */
const SIZE = { seed: { w: 930, h: 560 }, result: { w: 950, h: 715 } } as const;
const BW = 226;
const SH = 30;
const HH = 18;
const LAB = 18;
const ZG = 20;
const GHOST_H = 34;
const BH = HH + 2 * SH;

interface Box {
  x: number;
  y: number;
}

/** Rows of the bye ghosts in the round-1 column: E waits under A–B, F under C–D. */
const BYE_ROW: Partial<Record<Position, number>> = { E: 1, F: 3 };
const seatY = (box: Box, seat: number) => box.y - BH / 2 + HH + SH * (seat + 0.5);

interface Geometry {
  w: number;
  h: number;
  boxes: Record<DeSlotKey, Box>;
  /** Centre of a round-1 row of the upper bracket (0 = A–B, 1 = E, 2 = C–D, 3 = F). */
  rowY: (row: number) => number;
  /** Top of the lower bracket's column labels. */
  lowerTop: number;
  colX: (col: number) => number;
  solid: string;
  dashed: string;
}

function geometry(w: number, h: number): Geometry {
  const pitch = (h - LAB * 2 - ZG) / 6;
  const rowY = (row: number) => LAB + pitch * (row + 0.5);
  const colX = (col: number) => (col * (w - BW)) / 3;
  const yL0 = LAB + pitch * 4 + ZG + LAB;
  const U1 = { x: colX(0), y: rowY(0) };
  const U2 = { x: colX(0), y: rowY(2) };
  const U3 = { x: colX(1), y: (U1.y + rowY(1)) / 2 };
  const U4 = { x: colX(1), y: (rowY(3) + U2.y) / 2 };
  const U5 = { x: colX(2), y: (U3.y + U4.y) / 2 };
  const L1 = { x: colX(0), y: yL0 + (h - yL0) * 0.25 };
  const L2 = { x: colX(0), y: yL0 + (h - yL0) * 0.75 };
  const L3 = { x: colX(1), y: (L1.y + L2.y) / 2 };
  const L4 = { x: colX(2), y: L3.y };
  const GF = { x: colX(3), y: (U5.y + L4.y) / 2 };
  const boxes = { U1, U2, U3, U4, U5, L1, L2, L3, L4, GF };
  // The connectors: winners move right (solid); the bye letters join their round-2 seat (dashed).
  let solid = '';
  let dashed = '';
  for (const slot of DE_SLOTS) {
    const to = boxes[slot.key];
    slot.sources.forEach((source, seat) => {
      const y2 = seatY(to, seat);
      if ('winnerOf' in source) {
        const from = boxes[source.winnerOf];
        const x1 = from.x + BW;
        const y1 = from.y + HH / 2;
        const mid = to.x - Math.min(18, (to.x - x1) / 2);
        solid += `M${x1.toFixed(1)} ${y1.toFixed(1)}H${mid.toFixed(1)}V${y2.toFixed(1)}H${to.x.toFixed(1)}`;
      } else if ('position' in source && BYE_ROW[source.position] !== undefined) {
        const y = rowY(BYE_ROW[source.position]!);
        const mid = (BW + to.x) / 2;
        dashed += `M${BW} ${y.toFixed(1)}H${mid.toFixed(1)}V${y2.toFixed(1)}H${to.x.toFixed(1)}`;
      }
    });
  }
  return { w, h, boxes, rowY, lowerTop: yL0 - LAB, colX, solid, dashed };
}

const GEOMETRY = { seed: geometry(SIZE.seed.w, SIZE.seed.h), result: geometry(SIZE.result.w, SIZE.result.h) };

/** «Ganador S1 (A/B)»: the letters only when the source series is a round-1 pair. */
function sourceText(slot: DeSlot, seat: number): Child {
  const source = slot.sources[seat]!;
  if ('position' in source) return source.position;
  const from = deSlotForKey('winnerOf' in source ? source.winnerOf : source.loserOf);
  const pair = from.sources.every((s) => 'position' in s) ? from.sources.map((s) => ('position' in s ? s.position : '')).join('/') : '';
  return (
    <>
      {'winnerOf' in source ? 'Ganador' : 'Perdedor'} {from.code}
      {pair ? <small> ({pair})</small> : null}
    </>
  );
}

const COLUMN_LABELS: { text: string; col: number; lower: boolean }[] = [
  { text: 'Superior · R1', col: 0, lower: false },
  { text: 'Superior · R2', col: 1, lower: false },
  { text: 'Final superior', col: 2, lower: false },
  { text: 'Inferior · R1', col: 0, lower: true },
  { text: 'Inferior · R2', col: 1, lower: true },
  { text: 'Final inferior', col: 2, lower: true },
];

const px = (value: number) => `${value.toFixed(1)}px`;

// ---------------------------------------------------------------------------------------------------------

interface SeedFacts {
  base: string;
  teams: DraftTeam[];
  seeding: SeedingState;
  /** The team on each letter. */
  teamAt: (letter: Position) => DraftTeam | undefined;
  /** The letter of each team slot, if it has one. */
  letterOf: (slot: number) => Position | undefined;
  next: Position | null;
  /** Seeding is possible (six teams); otherwise the screen only explains why not. */
  usable: boolean;
  complete: boolean;
}

const LetterBadge: FC<{ letter: string; team?: DraftTeam; big?: boolean }> = ({ letter, team, big = false }) => (
  <span class={`badge seed-b${big ? '' : ' sm'}${team ? '' : ' q'}`} style={team ? `--tc:${teamColor(team.slot)}` : undefined}>
    {letter}
  </span>
);

/** A letter seat: the team with «Quitar», or a free place that opens the stage of that letter. */
const LetterSeat: FC<{ facts: SeedFacts; letter: Position; mode: 'seed' | 'result' }> = ({ facts, letter, mode }) => {
  const team = facts.teamAt(letter);
  const bye = LETTER_FATES[letter].bye;
  if (team) {
    return (
      <div class={`seat filled${bye ? ' bye' : ''}`} style={`height:${SH}px`} data-seed-letter={letter}>
        <LetterBadge letter={letter} team={team} />
        <span class="who" style={`color:${teamColor(team.slot)}`}>
          {team.captain ?? TEAM_UNKNOWN}
          {mode === 'result' && !bye ? <small>{TEAM_UNKNOWN}</small> : null}
        </span>
        {mode === 'seed' ? (
          <span class="av num" title="Promedio de MMR">
            {avgText(team.average)}
          </span>
        ) : bye ? (
          <span class="bye-t">★ bye</span>
        ) : null}
        <form method="post" action={`${facts.base}/quitar`} class="seed-rmf" data-seed-quitar>
          <input type="hidden" name="letra" value={letter} />
          <button class="seed-rm" type="submit" aria-label={`Quitar a ${team.captain ?? TEAM_UNKNOWN} del lugar ${letter}`}>
            Quitar
          </button>
        </form>
      </div>
    );
  }
  // Without six teams nothing can be seeded, so no letter is marked as the next one.
  const next = facts.usable && letter === facts.next;
  const label = mode === 'result' ? 'Libre · elegir equipo' : next ? 'Siguiente · elegir' : 'Elegir equipo';
  return (
    <div class={`seat slot${bye ? ' bye' : ''}${next ? ' next' : ''}`} style={`height:${SH}px`} data-seed-letter={letter}>
      {facts.usable ? (
        <a
          class="seed-pick"
          href={`${facts.base}?lugar=${letter}`}
          data-seed-open={letter}
          data-tip={`Elegir equipo para ${letter}`}
          aria-label={`Elegir equipo para ${letter} · ${letterFateText(letter)}`}
        >
          <LetterBadge letter={letter} />
          <span>{label}</span>
          <span class="plus" aria-hidden="true">
            +
          </span>
        </a>
      ) : (
        <span class="seed-pick off">
          <LetterBadge letter={letter} />
          <span>Lugar libre</span>
        </span>
      )}
    </div>
  );
};

const ORDINAL = ['Primer', 'Segundo'];

const Bracket: FC<{ facts: SeedFacts; mode: 'seed' | 'result' }> = ({ facts, mode }) => {
  const g = GEOMETRY[mode];
  const gf = g.boxes.GF;
  return (
    <div class="seed-bbody" data-seed-fit>
      <div class="seed-bk" style={`width:${g.w}px;height:${g.h}px`} data-w={String(g.w)} data-h={String(g.h)}>
        <svg class="cn" width={String(g.w)} height={String(g.h)} aria-hidden="true">
          <path d={g.solid} fill="none" stroke="var(--line)" stroke-width="2" />
          <path d={g.dashed} fill="none" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="4 4" opacity=".75" />
        </svg>
        {COLUMN_LABELS.map((label) => (
          <span class="cl" style={`left:${px(g.colX(label.col))};top:${px(label.lower ? g.lowerTop : 0)}`}>
            {label.text}
          </span>
        ))}
        <span class="cl gold" style={`left:${px(gf.x)};top:${px(gf.y - BH / 2 - LAB)}`}>
          Gran final
        </span>
        {(['E', 'F'] as const).map((letter) => {
          const team = facts.teamAt(letter);
          const y = g.rowY(BYE_ROW[letter]!);
          return (
            <div class="ghost" style={`left:0;top:${px(y - GHOST_H / 2)};width:${BW}px;height:${GHOST_H}px`}>
              <LetterBadge letter={letter} team={team} />
              <span>{team ? `${team.captain ?? TEAM_UNKNOWN} pasa directo a R2` : 'Pasa directo a la ronda 2'}</span>
            </div>
          );
        })}
        {DE_SLOTS.map((slot) => {
          const box = g.boxes[slot.key];
          const first = mode === 'result' && (slot.key === 'U1' || slot.key === 'U2');
          return (
            <div
              class={`bm${first ? ' first' : ''}`}
              role="group"
              aria-label={`${slot.code} · ${slot.label}`}
              style={`left:${px(box.x)};top:${px(box.y - BH / 2)};width:${BW}px;height:${BH}px`}
            >
              <div class="hd" style={`height:${HH}px`}>
                <span>{slot.code}</span>
                {first ? <span class="tg">{ORDINAL[slot.matchNumber - 1]} partido</span> : null}
              </div>
              {slot.sources.map((source, seat) =>
                'position' in source ? (
                  <LetterSeat facts={facts} letter={source.position} mode={mode} />
                ) : (
                  <div class="seat" style={`height:${SH}px`}>
                    <span class="src">{sourceText(slot, seat)}</span>
                  </div>
                ),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** Team row of the «Sin lugar» list and of the «Asignar a mano» list: captain big, «Team ?», average and total. */
const TeamFacts: FC<{ team: DraftTeam; cap: number }> = ({ team, cap }) => (
  <>
    <span class="nm">
      {team.captain ?? TEAM_UNKNOWN}
      <small>{TEAM_UNKNOWN}</small>
    </span>
    <span class="mm">
      Prom. <b class="num">{avgText(team.average)}</b>
      <span class={`num${team.mmr > cap ? ' bad-text' : ''}`}>Total {fmt(team.mmr)}</span>
    </span>
  </>
);

/** Bottom strip: the six teams with their letter (or «?»), average and total. */
const Strip: FC<{ facts: SeedFacts; cap: number }> = ({ facts, cap }) => (
  <footer class="seed-strip" aria-label="Equipos de la previa" style={`--cols:${Math.max(facts.teams.length, 1)}`}>
    {facts.teams.map((team) => {
      const letter = facts.letterOf(team.slot);
      const over = team.mmr - cap;
      return (
        <div class={`st${letter ? ' k' : ''}`} style={`--tc:${teamColor(team.slot)}`} data-seed-strip={String(team.slot)}>
          <span class="badge" style={`--tc:${teamColor(team.slot)}`}>
            {letter ?? '?'}
          </span>
          <span class="n">
            {team.captain ?? TEAM_UNKNOWN}
            <small>
              {TEAM_UNKNOWN} · {letter ? <>lugar <b>{letter}</b></> : 'sin lugar'}
            </small>
          </span>
          <span class="v">
            <span>
              Prom. <b class="num">{avgText(team.average)}</b>
            </span>
            <span>
              Total <b class={`num${over > 0 ? ' bad-text' : ''}`}>{fmt(team.mmr)}</b>
              {over > 0 ? <span class="bad-text"> +{fmt(over)}</span> : null}
            </span>
          </span>
        </div>
      );
    })}
  </footer>
);

/** The wheel of one letter: only the unassigned teams, the same pieces and classes as the previa wheel. */
const WHEEL_R = 262;
const SeedWheel: FC<{ teams: DraftTeam[]; letter: string }> = ({ teams, letter }) => {
  const count = teams.length;
  const step = 360 / count;
  const at = (angle: number, radius: number) => {
    const rad = (angle * Math.PI) / 180;
    return `${(radius * Math.sin(rad)).toFixed(2)} ${(-radius * Math.cos(rad)).toFixed(2)}`;
  };
  const slice = (index: number) =>
    `M0 0 L${at((index - 1) * step, WHEEL_R)} A${WHEEL_R} ${WHEEL_R} 0 ${step > 180 ? 1 : 0} 1 ${at(index * step, WHEEL_R)} Z`;
  const labelRadius = count <= 2 ? 150 : count <= 4 ? 162 : 172;
  const fontSize = count <= 4 ? 34 : 31;
  const labelAt = (index: number) => {
    const angle = (((index - 0.5) * 360) / count) * (Math.PI / 180);
    return { x: labelRadius * Math.sin(angle), y: -labelRadius * Math.cos(angle) };
  };
  return (
    <div class="draft-wheel seed-wheel" style="--tc:var(--gold)" data-wheel data-count={String(count)} data-label-r={String(labelRadius)}>
      <svg viewBox="-300 -300 600 600" role="img" aria-label={`Ruleta del lugar ${letter} con ${teams.map((team) => team.captain ?? TEAM_UNKNOWN).join(', ')}`}>
        <circle r="296" fill="var(--panel)" stroke="var(--line)" stroke-width="2" />
        <g class="w-ticks" stroke="var(--gold)" stroke-width="2" opacity=".55">
          {Array.from({ length: 72 }, (_, index) => (
            <line x1="0" y1="-276" x2="0" y2={index % 6 === 0 ? '-290' : '-284'} transform={`rotate(${index * 5})`} />
          ))}
        </g>
        <g class="w-disc" id="seedDisc" transform="rotate(0)" data-rotation="0">
          {teams.map((team, index) => (
            <path d={slice(index + 1)} fill={teamColor(team.slot)} stroke="var(--bg)" stroke-width="3" data-slice={String(index + 1)} />
          ))}
          <path class="w-win" d="M0 0" fill="none" stroke="var(--fg)" stroke-width="6" stroke-linejoin="round" data-wheel-win />
        </g>
        <circle r={WHEEL_R} fill="none" stroke="var(--gold)" stroke-width="3" />
        <g class="w-labels" aria-hidden="true">
          {teams.map((team, index) => {
            const position = labelAt(index + 1);
            const name = team.captain ?? TEAM_UNKNOWN;
            const size = Math.round(fontSize * Math.min(1, 8 / Math.max(name.length, 1)));
            return (
              <g class="w-label" data-wheel-label={String(index + 1)} data-team-slot={String(team.slot)} transform={`translate(${position.x.toFixed(1)} ${position.y.toFixed(1)})`}>
                <text class="t" text-anchor="middle" y="-4" font-size={String(size)}>
                  {name}
                </text>
                <text class="s" text-anchor="middle" y="20">
                  {TEAM_UNKNOWN}
                </text>
              </g>
            );
          })}
        </g>
        <g class="w-hub">
          <circle r="80" fill="var(--panel)" stroke="var(--tc)" stroke-width="6" />
          <text class="k" text-anchor="middle" y="-34" data-wheel-kicker>
            Lugar
          </text>
          <text class="l" text-anchor="middle" y="34" data-wheel-hub font-size="64">
            {letter}
          </text>
        </g>
        <polygon points="-20,-304 20,-304 0,-252" fill="var(--gold)" stroke="var(--bg)" stroke-width="4" stroke-linejoin="round" />
      </svg>
    </div>
  );
};

/**
 * Artboard 04: the stage of one letter, over the dimmed screen. Rendered for `letter`; the script reuses it for any
 * other free letter (every `[data-seed-l]` and letter input follows), so opening a slot never reloads the page.
 */
const Stage: FC<{ facts: SeedFacts; letter: Position; open: boolean; cap: number }> = ({ facts, letter, open, cap }) => {
  const free = unassignedSlots(facts.seeding).map((slot) => facts.teams.find((team) => team.slot === slot)!);
  const L = () => <span data-seed-l>{letter}</span>;
  const letterInput = <input type="hidden" name="letra" value={letter} data-seed-letter-input />;
  const fates = Object.fromEntries(SEED_LETTERS.map((each) => [each, { series: LETTER_FATES[each].series, text: letterFateText(each) }]));
  const solo = free.length === 1 ? free[0]! : null;
  return (
    <div class="seed-ov" hidden={!open} data-seed-stage data-letter={letter} data-fates={JSON.stringify(fates)}>
      <a class="seed-scrim" href={facts.base} aria-label="Cerrar sin cambiar el lugar" tabindex={-1} />
      <section class="seed-stg" role="dialog" aria-modal="true" aria-labelledby="seedStageTitle" aria-describedby="seedStageText">
        <header class="sh">
          <span class="badge lbig" data-seed-lbig>
            {letter}
          </span>
          <div>
            <h2 id="seedStageTitle">
              Lugar <L /> · <span data-seed-series>{LETTER_FATES[letter].series}</span>
            </h2>
            <p id="seedStageText">
              <span data-seed-fate>{letterFateText(letter)}</span>. Gira la ruleta o asígnalo a mano.
            </p>
          </div>
          <span class="sp" />
          <button class="btn sm draft-sound seed-snd" type="button" data-seed-sound aria-pressed="true">
            ♪ Sonido y confeti
          </button>
          <a class="btn x" href={facts.base} data-seed-close aria-label="Cerrar sin cambiar el lugar">
            ✕
          </a>
        </header>
        <div class="sb">
          <section class="wcol" aria-labelledby="seedWheelTitle">
            {solo ? (
              <div class="solo" style={`--tc:${teamColor(solo.slot)}`}>
                <h3 id="seedWheelTitle" class="sr-only">
                  Último equipo
                </h3>
                <span class="badge lbig" style={`--tc:${teamColor(solo.slot)}`}>
                  ?
                </span>
                <span class="nm">{solo.captain ?? TEAM_UNKNOWN}</span>
                <p>
                  Es el único equipo sin lugar: entra en <b><L /></b> sin girar.
                </p>
                <form method="post" action={`${facts.base}/asignar`} data-seed-assign>
                  {letterInput}
                  <input type="hidden" name="slot" value={String(solo.slot)} />
                  <button class="btn pri seed-spin" type="submit">
                    Colocar a {solo.captain ?? TEAM_UNKNOWN} en <L />
                  </button>
                </form>
              </div>
            ) : free.length > 1 ? (
              <>
                <div class="wcol-h">
                  <h3 id="seedWheelTitle">
                    Girar para el lugar <L />
                  </h3>
                  <span class="pill next">{free.length} sin lugar</span>
                </div>
                <SeedWheel teams={free} letter={letter} />
                <div class="wres" aria-live="polite" data-seed-wres>
                  <p>
                    El puntero elige al azar entre los <b>{free.length} equipos sin lugar</b>; los que ya tienen letra no están en la ruleta.
                  </p>
                </div>
                <p class="seed-err" role="alert" hidden data-seed-error />
                <div class="seed-wact" data-seed-wact>
                  <form method="post" action={`${facts.base}/girar`} data-seed-spin>
                    {letterInput}
                    <button class="btn pri seed-spin" type="submit" data-seed-spin-button>
                      Girar para el lugar <L />
                    </button>
                  </form>
                </div>
              </>
            ) : (
              <p class="muted" id="seedWheelTitle">
                No quedan equipos sin lugar.
              </p>
            )}
          </section>
          <section class="mcol" aria-labelledby="seedHandTitle">
            <h3 id="seedHandTitle">Asignar a mano</h3>
            <p data-seed-mcp>
              Elige directamente quién ocupa <b><L /></b>, sin ruleta.
            </p>
            <ul class="ml">
              {free.length === 0 ? <li class="empty">No quedan equipos sin lugar.</li> : null}
              {free.map((team) => (
                <li>
                  <form method="post" action={`${facts.base}/asignar`} data-seed-assign>
                    {letterInput}
                    <input type="hidden" name="slot" value={String(team.slot)} />
                    <button class="mb" type="submit" style={`--tc:${teamColor(team.slot)}`} data-seed-hand={String(team.slot)}>
                      <span class="badge" style={`--tc:${teamColor(team.slot)}`}>
                        ?
                      </span>
                      <TeamFacts team={team} cap={cap} />
                      <span class="go2">
                        Asignar a <L /> →
                      </span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <footer class="sf">
          <span data-seed-sfn>Esc o Cancelar cierra sin cambiar el lugar.</span>
          <span class="sp" />
          <a class="btn" href={facts.base} data-seed-close>
            Cancelar
          </a>
        </footer>
      </section>
    </div>
  );
};

export const SeedingView: FC<{
  tournament: Tournament;
  state: DraftState;
  teams: DraftTeam[];
  seeding: SeedingState;
  /** `?lugar=X`: the letter whose stage opens without JavaScript. */
  open: string;
}> = ({ tournament, state, teams, seeding, open }) => {
  const base = `/admin/t/${tournament.id}/previa/siembra`;
  const cap = state.settings.mmrCap;
  const count = checkSeedTeamCount(teams.length);
  const facts: SeedFacts = {
    base,
    teams,
    seeding,
    teamAt: (letter) => {
      const seed = seedAt(seeding, letter);
      return seed ? teams.find((team) => team.slot === seed.slot) : undefined;
    },
    letterOf: (slot) => seeding.seeds.find((seed) => seed.slot === slot)?.letter,
    next: nextFreeLetter(seeding),
    usable: count.ok,
    complete: seedingComplete(seeding),
  };
  const free = unassignedSlots(seeding).map((slot) => teams.find((team) => team.slot === slot)!);
  const filled = seeding.seeds.length;
  const openLetter = SEED_LETTERS.find((letter) => letter === open && !seedAt(seeding, letter));
  const stageLetter = openLetter ?? facts.next ?? 'A';
  const lastOne = free.length === 1 && freeLetters(seeding).length === 1 ? free[0]! : null;
  return (
    <div
      class={`seed-page${facts.complete ? ' done' : ''}`}
      data-seed-page
      data-base={base}
      data-next={facts.next ?? ''}
      data-free={String(free.length)}
    >
      <canvas id="confetti" aria-hidden="true" />
      <header class="seed-tb">
        <h1 class="ttl">Siembra del playoff</h1>
        {facts.complete ? (
          <span class="pill next">Siembra lista · sin confirmar</span>
        ) : (
          <span class="pill ok">✓ Previa confirmada</span>
        )}
        <span class="seed-fmt">
          <b>Doble eliminación · {SEED_TEAMS} equipos</b>
        </span>
        <span class="meta">
          <b>
            {filled} de {SEED_TEAMS}
          </b>{' '}
          lugares · {DE_SLOTS.length} series
        </span>
        <span class="sp" />
        <a class="btn sm" href={`/admin/t/${tournament.id}/previa/ruleta`}>
          Cerrar (se guarda)
        </a>
      </header>

      {facts.complete ? (
        // Artboard 03: the seeded bracket, the letters drawn and the confirmation.
        <main class="seed-main result">
          <section class="card seed-bcard" aria-labelledby="seedBkTitle">
            <div class="bc-h">
              <div>
                <h2 id="seedBkTitle">Llave sembrada · lista para jugar</h2>
                <p>Cada lugar muestra letra, capitán y color. E y F esperan en la ronda 2; A–B y C–D juegan primero.</p>
              </div>
              <div class="lg" aria-hidden="true">
                <span>
                  <i class="i-first" />
                  Abren la llave
                </span>
                <span>
                  <i class="i-bye" />
                  Bye: pasa directo a la ronda 2
                </span>
              </div>
            </div>
            <Bracket facts={facts} mode="result" />
          </section>
          <section class="seed-side" aria-label="Letras y acciones">
            <section class="card seed-lcard" aria-labelledby="seedLetters">
              <div class="lcard-h">
                <h2 id="seedLetters">Letras sorteadas</h2>
                <span>en el orden de la siembra</span>
              </div>
              <ol class="ls">
                {SEED_LETTERS.map((letter) => {
                  const team = facts.teamAt(letter)!;
                  const fate = LETTER_FATES[letter];
                  return (
                    <li class="li" style={`--tc:${teamColor(team.slot)}`}>
                      <LetterBadge letter={letter} team={team} big />
                      <span class="nm">
                        {team.captain ?? TEAM_UNKNOWN}
                        <small>
                          {TEAM_UNKNOWN} → <span class="to">Team {letter}</span>
                        </small>
                      </span>
                      <span class="mm">
                        Prom. <b class="num">{avgText(team.average)}</b>
                        <span class={`num${team.mmr > cap ? ' bad-text' : ''}`}>Total {fmt(team.mmr)}</span>
                        <span class={`wh${fate.bye ? ' gold-text' : ''}`}>
                          {fate.bye ? `★ bye · espera a ${fate.against}` : `${fate.series} · contra ${fate.against}`}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
            <section class="card seed-acard">
              <form method="post" action={`${base}/confirmar`}>
                <button class="btn pri block" type="submit" data-seed-confirm-open="seedConfirm">
                  Confirmar siembra y generar llaves
                </button>
                <dialog id="seedConfirm" class="confirm-modal seed-confirm" aria-labelledby="seedConfirmTitle">
                  <h2 id="seedConfirmTitle">¿Confirmar la siembra?</h2>
                  <p>
                    Se generan <b>{DE_SLOTS.length} series</b> (5 superiores, 4 inferiores y la gran final) y cada equipo pasa de «Team ?» a
                    su letra:
                  </p>
                  <ol class="map">
                    {SEED_LETTERS.map((letter) => {
                      const team = facts.teamAt(letter)!;
                      return (
                        <li>
                          <LetterBadge letter={letter} team={team} />
                          <span style={`color:${teamColor(team.slot)}`}>{team.captain ?? TEAM_UNKNOWN}</span>
                          <span class="ar">→ Team {letter}</span>
                        </li>
                      );
                    })}
                  </ol>
                  <p>Después de confirmar la siembra queda fija y la previa ya no se puede reabrir.</p>
                  <div class="actions">
                    <button class="btn" type="button" data-seed-confirm-cancel>
                      Cancelar
                    </button>
                    <button class="btn pri" type="submit">
                      Confirmar y generar llaves
                    </button>
                  </div>
                </dialog>
              </form>
              <p>
                Para corregir un solo lugar pasa el cursor sobre él y usa <b>Quitar</b>; las demás letras se quedan.
              </p>
              <p>
                Al confirmar se crean las <b>{DE_SLOTS.length} series</b> y cada equipo recibe su letra: <b>Team A, Team B…</b> Hasta
                entonces todos siguen como «Team ?».
              </p>
            </section>
          </section>
        </main>
      ) : (
        // Artboard 01: places by click, the teams without a place and the next-letter shortcut.
        <main class="seed-main">
          <section class="seed-lcol" aria-label="Equipos sin lugar">
            {!count.ok ? (
              <p class="flash warn seed-count" role="alert">
                {count.error} Se podrá sembrar cuando la plantilla dinámica de llaves esté aprobada; mientras tanto, reabre la previa con 6
                equipos.
              </p>
            ) : null}
            <section class="card seed-fcard" aria-labelledby="seedFreeTitle">
              <div class="fc-h">
                <h2 id="seedFreeTitle">Sin lugar</h2>
                <span>{free.length > 0 ? `${free.length} de ${teams.length} equipos` : 'ninguno'}</span>
              </div>
              <p>Todavía son «Team ?»: se reconocen por capitán y color.</p>
              <ul class="fl">
                {free.map((team) => (
                  <li class="fr" style={`--tc:${teamColor(team.slot)}`} data-seed-free={String(team.slot)}>
                    <span class="badge" style={`--tc:${teamColor(team.slot)}`}>
                      ?
                    </span>
                    <TeamFacts team={team} cap={cap} />
                  </li>
                ))}
              </ul>
            </section>
            {count.ok ? (
              <div class="go">
                {lastOne ? (
                  <form method="post" action={`${base}/asignar`}>
                    <input type="hidden" name="letra" value={facts.next ?? ''} />
                    <input type="hidden" name="slot" value={String(lastOne.slot)} />
                    <button class="btn pri" type="submit">
                      Colocar a {lastOne.captain ?? TEAM_UNKNOWN} en {facts.next} · último, sin girar
                    </button>
                  </form>
                ) : (
                  <form method="post" action={`${base}/girar`} data-seed-next-form>
                    <button class="btn pri" type="submit" data-seed-next={facts.next ?? ''}>
                      Girar la siguiente letra ({facts.next})
                    </button>
                  </form>
                )}
                <p>
                  {lastOne
                    ? 'Solo queda un equipo: entra sin ruleta.'
                    : `Abre la ruleta con los ${free.length} equipos sin lugar · llena A → B → C… en orden. O haz clic en cualquier lugar de la llave.`}
                </p>
              </div>
            ) : null}
            <div class="seed-res" aria-live="polite" data-seed-res>
              Cada giro llena un solo lugar, para que la transmisión lo vea de uno en uno.
            </div>
          </section>
          <div class="seed-rcol">
            <section class="card seed-bcard" aria-labelledby="seedBkTitle">
              <div class="bc-h">
                <div>
                  <h2 id="seedBkTitle">Llave de {SEED_TEAMS} equipos · haz clic en un lugar</h2>
                  <p>Cada letra tiene un lugar fijo: elige uno para girarlo o asignarlo a mano.</p>
                </div>
                <div class="lg" aria-hidden="true">
                  <span>
                    <i class="i-nx" />
                    Siguiente letra
                  </span>
                  <span>
                    <i class="i-bye" />
                    Bye: pasa directo a la ronda 2
                  </span>
                  <span>
                    <span class="badge seed-b q xs">D</span>
                    Lugar libre
                  </span>
                </div>
              </div>
              <Bracket facts={facts} mode="seed" />
              <p class="note">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" />
                  <path d="M8 7v4.2M8 4.6v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
                <span>
                  <b>Convención del organizador:</b> A–B y C–D abren la llave; E espera al ganador de A–B y F al de C–D. Los equipos siguen
                  como «Team ?» y reciben su letra (Team A, Team B…) al confirmar la siembra.
                </span>
              </p>
            </section>
          </div>
        </main>
      )}
      {facts.complete ? null : <Strip facts={facts} cap={cap} />}
      {count.ok && !facts.complete ? <Stage facts={facts} letter={stageLetter} open={openLetter !== undefined} cap={cap} /> : null}
      <p class="sr-only" aria-live="assertive" data-seed-live />
    </div>
  );
};
