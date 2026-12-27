import { raw } from 'hono/html';
import type { FC } from 'hono/jsx';
import { assetUrl } from '../assets.js';
import type { RegistrationRow, Repository, Tournament } from '../db/repository.js';
import { medalForMmr, type MedalCut } from '../domain/pool.js';
import { METHOD_NAMES, formatMoney, seatsLeftText, type PayMethod } from '../domain/registrations.js';
import { dayList, weekdayAndDay } from '../format/human.js';
import { utcToZoned } from '../format/timezone.js';
import { MethodIcon } from '../icons.js';
import { methodsFor } from '../services/payment-methods.js';
import { tournamentCard, type TournamentCard } from '../services/tournament-card.js';
import { medalBadge, roles } from './free.js';
import { formatDayList, type PublicModel } from './model.js';

// Registrations on the public page: the block in the hero and the «Inscritos» tab. A tournament that never took
// registrations has no view at all, so its page stays as it always was.

export interface RegistrationView {
  card: TournamentCard;
  methods: PayMethod[];
  /** Registration, previa and play dates; null once games are played, when the hero tells the tournament's phases again. */
  phases: { label: string; dates: string; current: boolean }[] | null;
  /** The wheel of the previa already picked somebody: then there is something to watch there. */
  picking: boolean;
  /** `domingo 10 de enero, 23:59`, or null without a closing date. */
  closesAt: string | null;
  /** Only the confirmed ones: nobody else is public. */
  players: { name: string; region: string | null; mmr: number; roles: number[] }[];
  cuts: MedalCut[];
}

/** The closing instant as a day and time; midnight reads as the last minute of the day before. */
function closing(closesAt: string, timeZone: string): { date: string; time: string } {
  const zoned = utcToZoned(closesAt, timeZone);
  return zoned.time === '00:00' ? utcToZoned(new Date(Date.parse(closesAt) - 60_000).toISOString(), timeZone) : zoned;
}

export function registrationView(repo: Repository, tournament: Tournament, model: PublicModel, now: Date): RegistrationView | null {
  const champion = model.doubleElimination ? model.doubleElimination.champion : model.bracket.champion;
  if (tournament.registration === 'sin' || tournament.archivedAt || champion) return null;

  const card = tournamentCard(repo, tournament, now);
  const closes = tournament.registrationClosesAt ? closing(tournament.registrationClosesAt, tournament.timezone) : null;
  const started = model.live.length > 0 || model.progress.played > 0;
  const closed = card.status === 'cerrada';
  const previa = tournament.format === 'draft_league';
  const phases = [
    { label: 'Inscripciones', dates: closed ? 'cerradas' : closes ? `hasta ${formatDayList([closes.date])}` : 'abiertas', current: !closed },
    // The previa has no date of its own to tell.
    ...(previa ? [{ label: 'Previa', dates: 'Por definir', current: closed }] : []),
    { label: 'Se juega', dates: formatDayList(repo.listScheduleDays(tournament.id).map((day) => day.date)), current: closed && !previa },
  ];

  const registry = new Map(repo.listPoolPlayers().map((player) => [player.id, player]));
  const players = repo
    .listRegistrations({ tournamentId: tournament.id, state: 'confirmado' })
    .map((r) => ({ name: r.playerName, region: r.region, mmr: r.mmr ?? 0, roles: registry.get(r.playerId)?.roles ?? [] }))
    .sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name, 'es'));

  return {
    card,
    methods: methodsFor(repo, tournament).map((entry) => entry.method),
    phases: started ? null : phases,
    picking: (repo.getDraftState(tournament.id)?.picks.length ?? 0) > 0,
    closesAt: closes ? `${weekdayAndDay(closes.date)}, ${closes.time}` : null,
    players,
    cuts: repo.listMedalCuts(),
  };
}

const Price: FC<{ view: RegistrationView }> = ({ view }) => {
  const { feePen, feeEur } = view.card.tournament;
  return (
    <p>
      <b>{feePen > 0 ? formatMoney(feePen, 'PEN') : feeEur > 0 ? formatMoney(feeEur, 'EUR') : 'Gratis'}</b>
      {feePen > 0 && feeEur > 0 ? `o ${formatMoney(feeEur, 'EUR')} desde Europa` : null}
      {view.methods.length > 0 ? (
        <span class="pay-tag">
          {view.methods.map((method) => (
            <span role="img" aria-label={METHOD_NAMES[method]} title={METHOD_NAMES[method]}>
              <MethodIcon method={method} size={26} />
            </span>
          ))}
        </span>
      ) : null}
    </p>
  );
};

export const JoinBlock: FC<{ view: RegistrationView }> = ({ view }) => {
  const { card } = view;
  const { tournament, status } = card;
  const open = status === 'abierta';
  const left = tournament.seats - card.confirmed;
  // What comes after closing is only news while nothing has been played.
  const next = !view.phases ? '' : tournament.format === 'draft_league' ? 'Lo que sigue es la previa.' : card.dates ? `El torneo se juega el ${card.dates}.` : '';
  return (
    <div class="join" data-join={tournament.slug} data-closes={open ? (tournament.registrationClosesAt ?? undefined) : undefined}>
      {status === 'cerrada' ? (
        <p class="wide">
          <b>Inscripciones cerradas</b>
          {next}
        </p>
      ) : null}
      {status === 'completa' ? (
        <p class="wide">
          <b>Cupos completos</b>Si se anula una inscripción, vuelve a abrirse un cupo.
        </p>
      ) : null}
      {open ? (
        <>
          <Price view={view} />
          <p class="places">
            <b>{seatsLeftText(left)}</b>
            {view.closesAt ? `Cierra el ${view.closesAt}` : null}
          </p>
        </>
      ) : null}
      {/* The site is embedded in Google Sites and the player area refuses to be framed: a new tab. */}
      {open ? (
        <div class="join-go">
          <a class="pt-btn pri" href={`/cuenta/torneos/${tournament.slug}/inscribirme`} target="_blank" rel="noopener">
            Inscribirme
          </a>
        </div>
      ) : null}
    </div>
  );
};

/**
 * What a signed-in player sees instead of that box: their own registration, whatever happens to the places. It travels
 * from /cuenta/yo to account.js, never inside the public page.
 */
export const OwnJoinBlock: FC<{ registration: RegistrationRow; dates: string | null }> = ({ registration, dates }) => {
  const { id, state, method } = registration;
  const [title, text, action] =
    state === 'confirmado'
      ? ['Ya estás inscrito', `Tu cupo está confirmado.${dates ? ` El torneo se juega el ${dates}.` : ''}`, 'Ver mi inscripción']
      : state === 'observado'
        ? ['Tu inscripción necesita una corrección', 'Mira qué falta y envíalo para asegurar tu cupo.', 'Corregir mi inscripción']
        : [`Tu ${method === 'gratis' ? 'solicitud' : 'pago'} está en revisión`, 'Tu cupo se asegura cuando el organizador lo confirme. Te avisamos por correo.', 'Ver mi inscripción'];
  return (
    <div class="join" data-own="">
      <p class="wide">
        <b>{title}</b> {text}
      </p>
      <div class="join-go">
        <a class={state === 'observado' ? 'pt-btn pri' : 'pt-btn'} href={`/cuenta/inscripciones/${id}`} target="_blank" rel="noopener">
          {action}
        </a>
      </div>
    </div>
  );
};

/** The buttons of the player area; inside #app so a live refresh that opens registrations brings them along. */
export const RegistrationStyles: FC = () => <link rel="stylesheet" href={assetUrl('portal.css')} />;

/** A meter wider than this wraps into rows. */
const MAX_CELLS_PER_ROW = 40;

export const InscritosPanel: FC<{ view: RegistrationView }> = ({ view }) => {
  const { players, cuts, card } = view;
  const { seats } = card.tournament;
  return (
    <>
      <div class="sec">
        <h2>Inscritos</h2>
        <span>
          {players.length} de {seats}
        </span>
      </div>
      <div class="places-meter">
        <ol aria-hidden="true" style={`--cells:${Math.min(seats, MAX_CELLS_PER_ROW)}`}>
          {Array.from({ length: seats }, (_, i) => (
            <li class={i < players.length ? 'on' : ''}></li>
          ))}
        </ol>
        <p>
          <strong>
            {players.length} de {seats} cupos ocupados
          </strong>
          {card.status === 'abierta' ? (
            <span data-before-joining="">Tu cupo se asegura cuando el organizador confirma tu {card.price === 'Gratis' ? 'inscripción' : 'pago'}.</span>
          ) : null}
        </p>
      </div>
      <div class="tbl-wrap">
        <table class="pv-free">
          <colgroup>
            <col />
            <col class="c-reg" />
            <col class="c-mmr" />
            <col class="c-med" />
            <col class="c-rol" />
          </colgroup>
          <thead>
            <tr>
              <th class="l">Jugador</th>
              <th class="l reg">Región</th>
              <th class="r">MMR</th>
              <th class="l">Medalla</th>
              <th class="l">Roles</th>
            </tr>
          </thead>
          <tbody>
            {players.map((player) => (
              <tr>
                <td class="who">
                  <b>{player.name}</b>
                </td>
                <td class="reg">
                  <span class="flag">{player.region || '—'}</span>
                </td>
                <td class="r mmr">{player.mmr.toLocaleString('en-US')}</td>
                <td class="med">{raw(medalBadge(medalForMmr(player.mmr, cuts)))}</td>
                <td class="rol">
                  <span class="roles">{raw(roles(player.roles))}</span>
                </td>
              </tr>
            ))}
            {players.length === 0 ? (
              <tr>
                <td colspan={5} class="empty">
                  Todavía no hay inscritos.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
};
