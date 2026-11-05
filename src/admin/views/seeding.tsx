import type { Child, FC } from 'hono/jsx';
import type { Tournament } from '../../db/repository.js';
import { bracketOpening, buildDeSlots, findDeSlot, type DeSlot, type DeSlotKey, type Position } from '../../domain/double-elimination.js';
import { TEAM_UNKNOWN, type DraftState, type DraftTeam } from '../../domain/draft.js';
import {
  checkSeedTeamCount,
  freeLetters,
  letterFate,
  letterFateText,
  nextFreeLetter,
  seedAt,
  seedLetters,
  seedingComplete,
  unassignedSlots,
  type SeedingState,
} from '../../domain/seeding.js';
import { teamColor } from './previa.js';

// Seeding of the playoff after the previa (S13, S14): design/siembra-playoff 01 «Lugares por clic» (bracket with
// clickable free letters, unassigned teams on the left, «Girar la siguiente letra»), 04 «Lugar elegido» (a centred
// wheel of ONLY the unassigned teams, or «Asignar a mano») and 03 «Llave sembrada» (every letter filled, confirm).
// The bracket is the one of the previa's size (2–16 teams, letters A…P). Every action is a plain form post;
// admin.js spins in place, refreshes the page content without navigating and opens the stage without a reload.

const fmt = (value: number) => value.toLocaleString('es-PE');
const avgText = (average: number | null) => (average === null ? '—' : fmt(average));
const listText = (items: string[]): string => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`);

// ---------------------------------------------------------------------------------------------------------
// The bracket of the previa's size, laid out once at the design size of the artboards (the browser scales it to
// fit). The geometry follows the generic template of design/siembra-playoff/02: one upper row per round-1 place (a
// pair or a bye, interleaved: A–B, E, C–D, F with six teams), the lower rows below, a column per round and the
// grand final last. Six teams give exactly the artboards; larger brackets grow the design size with the same row
// pitch and column step, so boxes and text keep their size before the browser scales the whole drawing.

/** Design sizes: the bracket of 01 shares the screen with the teams panel; the seeded bracket of 03 is taller. */
const SIZE = { seed: { w: 930, h: 560 }, result: { w: 950, h: 715 } } as const;
const BW = 226;
const SH = 30;
const HH = 18;
const LAB = 18;
const ZG = 20;
const GHOST_H = 34;
const BH = HH + 2 * SH;
/** Rows (four upper, two lower) and columns (three rounds and the grand final) of the six-team artboards. */
const BASE_ROWS = 6;
const BASE_COLS = 4;

interface Box {
  x: number;
  y: number;
}

const seatY = (box: Box, seat: number) => box.y - BH / 2 + HH + SH * (seat + 0.5);

interface Geometry {
  w: number;
  h: number;
  slots: readonly DeSlot[];
  boxes: Map<DeSlotKey, Box>;
  /** Bye letters waiting in the round-1 column, in letter order, with the centre of their row. */
  byes: { letter: Position; y: number }[];
  labels: { text: string; x: number; y: number }[];
  /** Where «Gran final» is written: over its box. */
  grandLabel: Box;
  solid: string;
  dashed: string;
}

function geometry(teams: number, size: { w: number; h: number }): Geometry {
  const slots = buildDeSlots(teams);
  const boxes = new Map<DeSlotKey, Box>();
  const gf = slots[slots.length - 1]!;
  if (teams === 2) {
    // Two teams: no bracket, only the final in the middle.
    const box = { x: (size.w - BW) / 2, y: size.h / 2 };
    boxes.set(gf.key, box);
    return { ...size, slots, boxes, byes: [], labels: [], grandLabel: { x: box.x, y: box.y - BH / 2 - LAB }, solid: '', dashed: '' };
  }
  const upper = slots.filter((s) => s.side === 'upper');
  const lower = slots.filter((s) => s.side === 'lower');
  const upperCols = Math.max(...upper.map((s) => s.round));
  const lowerCols = Math.max(...lower.map((s) => s.round));
  const cols = Math.max(upperCols, lowerCols) + 1;
  const { rows } = bracketOpening(teams);
  const lowerRows = Math.max(...Array.from({ length: lowerCols }, (_, i) => lower.filter((s) => s.round === i + 1).length));
  const rowCount = rows.length + lowerRows;
  const basePitch = (size.h - LAB * 2 - ZG) / BASE_ROWS;
  const baseStep = (size.w - BW) / (BASE_COLS - 1);
  const w = cols > BASE_COLS ? BW + baseStep * (cols - 1) : size.w;
  const h = rowCount > BASE_ROWS ? LAB * 2 + ZG + basePitch * rowCount : size.h;

  const pitch = (h - LAB * 2 - ZG) / rowCount;
  const rowY = (row: number) => LAB + pitch * (row + 0.5);
  const colX = (col: number) => (col * (w - BW)) / (cols - 1);
  const yL0 = LAB + pitch * rows.length + ZG + LAB;
  const rowOfKey = new Map<string, number>();
  const rowOfBye = new Map<string, number>();
  rows.forEach((row, i) => ('key' in row ? rowOfKey.set(row.key, i) : rowOfBye.set(row.bye, i)));
  const feedY = (slot: DeSlot, seat: number): number => {
    const src = slot.sources[seat]!;
    if ('winnerOf' in src) return boxes.get(src.winnerOf)!.y;
    if ('position' in src) return rowY(rowOfBye.get(src.position)!);
    return 0;
  };
  for (const s of upper) {
    const x = colX(s.round - 1);
    if (s.round === 1) boxes.set(s.key, { x, y: rowY(rowOfKey.get(s.key)!) });
    else boxes.set(s.key, { x, y: (feedY(s, 0) + feedY(s, 1)) / 2 });
  }
  // A lower series sits between the lower series that feed it. A round where some series are fed only by drops
  // spreads all of its series evenly instead, so a series in line with its feed never overlaps a sibling.
  const lowerFeeds = (s: DeSlot) => s.sources.flatMap((src) => ('winnerOf' in src && src.winnerOf.startsWith('L') ? [src.winnerOf] : []));
  for (const s of lower) {
    const inRound = lower.filter((x) => x.round === s.round);
    const k = inRound.indexOf(s);
    const fed = inRound.every((x) => lowerFeeds(x).length > 0);
    const feeds = lowerFeeds(s).map((key) => boxes.get(key)!.y);
    const y = fed ? feeds.reduce((a, b) => a + b, 0) / feeds.length : yL0 + ((h - yL0) * (k + 0.5)) / inRound.length;
    boxes.set(s.key, { x: colX(s.round - 1), y });
  }
  const upperFinal = boxes.get(upper[upper.length - 1]!.key)!;
  const lowerFinal = boxes.get(lower[lower.length - 1]!.key)!;
  const gfBox = { x: colX(cols - 1), y: (upperFinal.y + lowerFinal.y) / 2 };
  boxes.set(gf.key, gfBox);

  // The connectors: winners move right (solid); the bye letters join their round-2 seat (dashed).
  let solid = '';
  let dashed = '';
  for (const slot of slots) {
    const to = boxes.get(slot.key)!;
    slot.sources.forEach((source, seat) => {
      const y2 = seatY(to, seat);
      if ('winnerOf' in source) {
        const from = boxes.get(source.winnerOf)!;
        const x1 = from.x + BW;
        const y1 = from.y + HH / 2;
        const mid = to.x - Math.min(18, (to.x - x1) / 2);
        solid += `M${x1.toFixed(1)} ${y1.toFixed(1)}H${mid.toFixed(1)}V${y2.toFixed(1)}H${to.x.toFixed(1)}`;
      } else if ('position' in source && rowOfBye.has(source.position)) {
        const y = rowY(rowOfBye.get(source.position)!);
        const mid = (BW + to.x) / 2;
        dashed += `M${BW} ${y.toFixed(1)}H${mid.toFixed(1)}V${y2.toFixed(1)}H${to.x.toFixed(1)}`;
      }
    });
  }
  const byes = [...rowOfBye.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([letter, row]) => ({ letter: letter as Position, y: rowY(row) }));
  const labels = [
    ...Array.from({ length: upperCols }, (_, c) => ({ text: c === upperCols - 1 ? 'Final superior' : `Superior · R${c + 1}`, x: colX(c), y: 0 })),
    ...Array.from({ length: lowerCols }, (_, c) => ({ text: c === lowerCols - 1 ? 'Final inferior' : `Inferior · R${c + 1}`, x: colX(c), y: yL0 - LAB })),
  ];
  return { w, h, slots, boxes, byes, labels, grandLabel: { x: gfBox.x, y: gfBox.y - BH / 2 - LAB }, solid, dashed };
}

const GEOMETRIES = new Map<string, Geometry>();
const geometryFor = (teams: number, mode: 'seed' | 'result'): Geometry => {
  const id = `${teams}:${mode}`;
  let g = GEOMETRIES.get(id);
  if (!g) {
    g = geometry(teams, SIZE[mode]);
    GEOMETRIES.set(id, g);
  }
  return g;
};

/** «Ganador S1 (A/B)»: the letters only when the source series is a round-1 pair. */
function sourceText(slot: DeSlot, seat: number, teams: number): Child {
  const source = slot.sources[seat]!;
  if ('position' in source) return source.position;
  const from = findDeSlot('winnerOf' in source ? source.winnerOf : source.loserOf, teams)!;
  const pair = from.sources.every((s) => 'position' in s) ? from.sources.map((s) => ('position' in s ? s.position : '')).join('/') : '';
  return (
    <>
      {'winnerOf' in source ? 'Ganador' : 'Perdedor'} {from.code}
      {pair ? <small> ({pair})</small> : null}
    </>
  );
}

const px = (value: number) => `${value.toFixed(1)}px`;

/** «E y F esperan en la ronda 2; A–B y C–D juegan primero.» for the bracket of `teams` teams. */
function openingSummary(teams: number): string {
  if (teams === 2) return 'A y B juegan directamente la gran final.';
  const { pairs, waits, meets } = bracketOpening(teams);
  const byes = [...waits.map((w) => w.bye), ...meets.flat()].sort();
  const first = `${listText(pairs.map((p) => p.join('–')))} ${pairs.length > 1 ? 'juegan' : 'juega'} primero.`;
  if (byes.length === 0) return first;
  return `${listText(byes)} ${byes.length > 1 ? 'esperan' : 'espera'} en la ronda 2; ${first}`;
}

/** «A–B y C–D abren la llave; E espera al ganador de A–B y F al de C–D.» for the bracket of `teams` teams. */
function conventionText(teams: number): string {
  if (teams === 2) return 'A y B juegan directamente la gran final.';
  const { pairs, waits, meets } = bracketOpening(teams);
  const opens = `${listText(pairs.map((p) => p.join('–')))} ${pairs.length > 1 ? 'abren' : 'abre'} la llave`;
  const waiting = waits.map(({ bye, pair }, i) => (i === 0 ? `${bye} espera al ganador de ${pair.join('–')}` : `${bye} al de ${pair.join('–')}`));
  const meeting = meets.map(([a, b]) => `${a} y ${b} se cruzan en la ronda 2`);
  return [opens, ...(waiting.length > 0 ? [listText(waiting)] : []), ...meeting].join('; ') + '.';
}

/** «(5 superiores, 4 inferiores y la gran final)». */
function seriesBreakdown(slots: readonly DeSlot[]): string {
  const upper = slots.filter((s) => s.side === 'upper').length;
  const lower = slots.filter((s) => s.side === 'lower').length;
  if (upper === 0) return '(solo la gran final)';
  const word = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `(${word(upper, 'superior', 'superiores')}, ${word(lower, 'inferior', 'inferiores')} y la gran final)`;
}

// ---------------------------------------------------------------------------------------------------------

interface SeedFacts {
  base: string;
  teams: DraftTeam[];
  seeding: SeedingState;
  /** Teams of the bracket: the previa's size. */
  size: number;
  /** The team on each letter. */
  teamAt: (letter: Position) => DraftTeam | undefined;
  /** The letter of each team slot, if it has one. */
  letterOf: (slot: number) => Position | undefined;
  next: Position | null;
  /** Seeding is possible (2–16 teams); otherwise the screen only explains why not. */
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
  const bye = letterFate(letter, facts.size).bye;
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
          aria-label={`Elegir equipo para ${letter} · ${letterFateText(letter, facts.size)}`}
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

const ORDINAL = ['Primer', 'Segundo', 'Tercer', 'Cuarto', 'Quinto', 'Sexto', 'Séptimo', 'Octavo'];

const Bracket: FC<{ facts: SeedFacts; mode: 'seed' | 'result' }> = ({ facts, mode }) => {
  const g = geometryFor(facts.size, mode);
  // The series that open the bracket (round 1; with two teams, the final itself).
  const openers = g.slots.filter((s) => s.round === 1 && s.sources.every((src) => 'position' in src)).map((s) => s.key);
  return (
    <div class="seed-bbody" data-seed-fit>
      <div class="seed-bk" style={`width:${g.w}px;height:${g.h}px`} data-w={String(g.w)} data-h={String(g.h)}>
        <svg class="cn" width={String(g.w)} height={String(g.h)} aria-hidden="true">
          <path d={g.solid} fill="none" stroke="var(--line)" stroke-width="2" />
          <path d={g.dashed} fill="none" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="4 4" opacity=".75" />
        </svg>
        {g.labels.map((label) => (
          <span class="cl" style={`left:${px(label.x)};top:${px(label.y)}`}>
            {label.text}
          </span>
        ))}
        <span class="cl gold" style={`left:${px(g.grandLabel.x)};top:${px(g.grandLabel.y)}`}>
          Gran final
        </span>
        {g.byes.map(({ letter, y }) => {
          const team = facts.teamAt(letter);
          return (
            <div class="ghost" style={`left:0;top:${px(y - GHOST_H / 2)};width:${BW}px;height:${GHOST_H}px`}>
              <LetterBadge letter={letter} team={team} />
              <span>{team ? `${team.captain ?? TEAM_UNKNOWN} pasa directo a R2` : 'Pasa directo a la ronda 2'}</span>
            </div>
          );
        })}
        {g.slots.map((slot) => {
          const box = g.boxes.get(slot.key)!;
          const first = mode === 'result' && openers.includes(slot.key);
          return (
            <div
              class={`bm${first ? ' first' : ''}`}
              role="group"
              aria-label={`${slot.code} · ${slot.label}`}
              style={`left:${px(box.x)};top:${px(box.y - BH / 2)};width:${BW}px;height:${BH}px`}
            >
              <div class="hd" style={`height:${HH}px`}>
                <span>{slot.code}</span>
                {first ? <span class="tg">{ORDINAL[openers.indexOf(slot.key)] ?? `${openers.indexOf(slot.key) + 1}.º`} partido</span> : null}
              </div>
              {slot.sources.map((source, seat) =>
                'position' in source ? (
                  <LetterSeat facts={facts} letter={source.position} mode={mode} />
                ) : (
                  <div class="seat" style={`height:${SH}px`}>
                    <span class="src">{sourceText(slot, seat, facts.size)}</span>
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
  const fates = Object.fromEntries(
    seedLetters(facts.size).map((each) => [each, { series: letterFate(each, facts.size).series, text: letterFateText(each, facts.size) }]),
  );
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
              Lugar <L /> · <span data-seed-series>{letterFate(letter, facts.size).series}</span>
            </h2>
            <p id="seedStageText">
              <span data-seed-fate>{letterFateText(letter, facts.size)}</span>. Gira la ruleta o asígnalo a mano.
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
  // The bracket is the previa's size (S14); an impossible size still draws the six-team one behind its refusal.
  const size = count.ok ? seeding.slots.length : 6;
  const letters = seedLetters(size);
  const slots = buildDeSlots(size);
  const hasByes = bracketOpening(size).rows.some((row) => 'bye' in row);
  const facts: SeedFacts = {
    base,
    teams,
    seeding,
    size,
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
  const openLetter = letters.find((letter) => letter === open && !seedAt(seeding, letter));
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
          <b>Doble eliminación · {size} equipos</b>
        </span>
        <span class="meta">
          <b>
            {filled} de {size}
          </b>{' '}
          lugares · {slots.length} series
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
                <p>Cada lugar muestra letra, capitán y color. {openingSummary(size)}</p>
              </div>
              <div class="lg" aria-hidden="true">
                <span>
                  <i class="i-first" />
                  Abren la llave
                </span>
                {hasByes ? (
                  <span>
                    <i class="i-bye" />
                    Bye: pasa directo a la ronda 2
                  </span>
                ) : null}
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
                {letters.map((letter) => {
                  const team = facts.teamAt(letter)!;
                  const fate = letterFate(letter, size);
                  // A bye waits for a series' winner («espera a S1») or meets another bye letter («contra E»).
                  const meetsBye = fate.bye && (letters as readonly string[]).includes(fate.against);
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
                          {fate.bye ? `★ bye · ${meetsBye ? 'contra' : 'espera a'} ${fate.against}` : `${fate.series} · contra ${fate.against}`}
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
                    Se generan <b>{slots.length} series</b> {seriesBreakdown(slots)} y cada equipo pasa de «Team ?» a su letra:
                  </p>
                  <ol class="map">
                    {letters.map((letter) => {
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
                Al confirmar se crean las <b>{slots.length} series</b> y cada equipo recibe su letra: <b>Team A, Team B…</b> Hasta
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
                {count.error} Reabre la previa y elige ese número de equipos.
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
                  <h2 id="seedBkTitle">Llave de {size} equipos · haz clic en un lugar</h2>
                  <p>Cada letra tiene un lugar fijo: elige uno para girarlo o asignarlo a mano.</p>
                </div>
                <div class="lg" aria-hidden="true">
                  <span>
                    <i class="i-nx" />
                    Siguiente letra
                  </span>
                  {hasByes ? (
                    <span>
                      <i class="i-bye" />
                      Bye: pasa directo a la ronda 2
                    </span>
                  ) : null}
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
                  <b>Convención del organizador:</b> {conventionText(size)} Los equipos siguen como «Team ?» y reciben su letra (Team A,
                  Team B…) al confirmar la siembra.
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
