import type { FC } from 'hono/jsx';
import type { PoolPlayer, RegistrationCounts, RegistrationRow, Tournament } from '../../db/repository.js';
import { medalForMmr, type MedalCut } from '../../domain/pool.js';
import { formatMoney, isFree } from '../../domain/registrations.js';
import { listText, shortDay, weekdayAndDay } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { Icon, MethodTag } from '../../icons.js';
import { MethodsMissing } from './config.js';
import { PageHead } from './parts.js';
import { BlockedTag, MedalBadge, num, OwnMmr, RegionFlag, RoleTags, StatePill } from './player-parts.js';
import type { TournamentCard } from '../../services/tournament-card.js';

/** `10 ene, 23:59` on the tournament's clock. */
export function dayTime(iso: string, timeZone: string): string {
  const { date, time } = utcToZoned(iso, timeZone);
  return `${shortDay(date).replace(/ \d{4}$/, '')}, ${time}`;
}

/** `S/ 360.00 + 72.00 €`; a currency nobody paid in is left out. */
export const collectedText = (pen: number, eur: number): string =>
  [pen > 0 || eur === 0 ? formatMoney(pen, 'PEN') : '', eur > 0 ? formatMoney(eur, 'EUR') : ''].filter(Boolean).join(' + ');

/** Places meter: confirmed solid, payments under review hatched. */
export const SeatsBar: FC<{ confirmed: number; review: number; seats: number; label?: string }> = ({ confirmed, review, seats, label }) => {
  const taken = Math.min(100, (confirmed / seats) * 100);
  return (
    <div class="seats" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
      <span class="c" style={`width:${taken}%`}></span>
      <span class="r" style={`width:${Math.min(100 - taken, (review / seats) * 100)}%`}></span>
    </div>
  );
};

export interface RosterEntry {
  registration: RegistrationRow;
  player: PoolPlayer;
}
export interface PendingEntry extends RosterEntry {
  /** What the admin should look at before deciding. */
  warnings: string[];
}

export interface RosterProps {
  tournament: Tournament;
  counts: RegistrationCounts;
  confirmed: RosterEntry[];
  pending: PendingEntry[];
  cuts: readonly MedalCut[];
  tab: 'inscritos' | 'pendientes';
  link: string;
  now: Date;
  card: Pick<TournamentCard, 'status' | 'over'>;
  /** Reopening was refused because nobody could pay. */
  refused: boolean;
}

function subtitle({ registration, registrationClosesAt, timezone }: Tournament, over: boolean, now: Date): string {
  if (registration === 'sin') return 'Este torneo no toma inscripciones desde la web.';
  if (registration === 'cerrada') return 'Las inscripciones están cerradas.';
  if (over) return 'El torneo ya terminó: nadie nuevo puede inscribirse.';
  if (!registrationClosesAt) return 'Las inscripciones están abiertas, sin fecha de cierre.';
  const { date, time } = utcToZoned(registrationClosesAt, timezone);
  const verb = registrationClosesAt <= now.toISOString() ? 'cerraron' : 'cierran';
  return `Las inscripciones ${verb} el ${weekdayAndDay(date)}, ${time}.`;
}

const CopyButton: FC<{ link: string }> = ({ link }) => (
  // Without JavaScript it opens the page, whose address is the link.
  <a class="btn" href={link} target="_blank" rel="noopener" data-copy={link}>
    <Icon name="link" size={16} />
    <span>Copiar enlace de inscripción</span>
  </a>
);

const CloseDialog: FC<{ tournament: Tournament; counts: RegistrationCounts }> = ({ tournament, counts }) => {
  const free = Math.max(0, tournament.seats - counts.confirmado);
  const waiting = counts.revision;
  return (
    <form method="post" action={`/admin/t/${tournament.id}/inscritos/cerrar`}>
      <button class="btn danger-ghost" type="submit" data-confirm-open="closeDialog">
        Cerrar inscripciones
      </button>
      <dialog class="confirm-modal" id="closeDialog" aria-labelledby="closeTitle">
        <h2 id="closeTitle">¿Cerrar las inscripciones?</h2>
        <p>
          {counts.confirmado + waiting === 0
            ? 'Nadie podrá inscribirse desde la página pública. Todavía no hay inscritos.'
            : `Nadie nuevo podrá inscribirse desde la página pública${free > 0 ? `, aunque ${free === 1 ? 'queda 1 cupo libre' : `quedan ${free} cupos libres`}` : ''}.${
                waiting === 0 ? '' : waiting === 1 ? ' El pago ya enviado se puede seguir revisando.' : ` Los ${waiting} pagos ya enviados se pueden seguir revisando.`
              }`}
        </p>
        <p>Puedes volver a abrirlas desde Configuración.</p>
        <div class="actions">
          <button class="btn" type="button" autofocus data-confirm-cancel>
            Cancelar
          </button>
          <button class="btn pri" type="submit">
            Cerrar inscripciones
          </button>
        </div>
      </dialog>
    </form>
  );
};

const ModeAction: FC<{ tournament: Tournament; counts: RegistrationCounts }> = ({ tournament, counts }) => {
  if (tournament.registration === 'abierta') return <CloseDialog tournament={tournament} counts={counts} />;
  if (tournament.registration === 'sin') {
    return (
      <a class="btn" href={`/admin/t/${tournament.id}/config`}>
        Configurar inscripciones
      </a>
    );
  }
  return (
    <form method="post" action={`/admin/t/${tournament.id}/inscritos/abrir`}>
      <button class="btn" type="submit">
        Abrir inscripciones
      </button>
    </form>
  );
};

/** Confirmed players whose MMR is still their own word. */
const Unchecked: FC<{ tournament: Tournament; entries: RosterEntry[] }> = ({ tournament, entries }) => {
  const players = entries.filter(({ player }) => player.mmrDeclared).map(({ player }) => player);
  const [first] = players;
  if (!first) return null;
  const one = players.length === 1;
  const names = players.map((player) => player.name);
  const listed = names.length > 5 ? [...names.slice(0, 5), `${names.length - 5} más`] : names;
  const where = tournament.format === 'draft_league' ? 'a la previa' : 'a los equipos';
  return (
    <div class="note alert-line" role="status">
      <span>
        {`Falta corroborar a ${listText(listed)}. ${one ? 'Entra' : 'Entran'} ${where} con el MMR que ${one ? 'indicó' : 'indicaron'} al crear su cuenta.`}
      </span>
      <a class="btn sm" href={one ? `/admin/jugadores/${first.id}` : '/admin/jugadores?ver=porcorroborar'}>
        Corroborar
      </a>
    </div>
  );
};

const Figures: FC<Pick<RosterProps, 'tournament' | 'counts'>> = ({ tournament, counts }) => {
  const { confirmado, revision, observado, exonerados } = counts;
  const free = Math.max(0, tournament.seats - confirmado);
  const over = confirmado - tournament.seats;
  const reviewText = revision === 1 ? '1 pago por revisar' : `${revision} pagos por revisar`;
  const meterLabel = `${confirmado} inscritos y ${free} cupos libres de ${tournament.seats}${
    revision > 0 ? `. Hay ${reviewText}, que todavía no ${revision === 1 ? 'ocupa' : 'ocupan'} cupo` : ''
  }`;
  return (
    <>
      <div class="facts">
        <div>
          <b>
            {confirmado} de {tournament.seats}
          </b>
          <span>inscritos</span>
        </div>
        <div class="act">
          <b>{revision}</b>
          <span>
            <a href={`/admin/pagos?estado=revision&torneo=${tournament.id}`}>por revisar en Pagos</a>
          </span>
        </div>
        <div>
          <b>{observado}</b>
          <span>{observado === 1 ? 'observado' : 'observados'}</span>
        </div>
        <div class="money">
          <b>{collectedText(counts.collectedPen, counts.collectedEur)}</b>
          <span>recaudado</span>
        </div>
        <div>
          <b>{exonerados}</b>
          <span>{exonerados === 1 ? 'exonerado' : 'exonerados'}</span>
        </div>
      </div>
      <div>
        <SeatsBar confirmed={confirmado} review={revision} seats={tournament.seats} label={meterLabel} />
        <div class="seats-key">
          <span class="c">
            <i></i>
            {confirmado} inscritos
          </span>
          <span>
            <i></i>
            {over > 0 ? `${over} sobre el cupo` : `${free} ${free === 1 ? 'libre' : 'libres'}`}
          </span>
          {revision > 0 ? (
            <span class="r">
              <i></i>
              {reviewText}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
};

const Who: FC<{ player: PoolPlayer }> = ({ player }) => (
  <td data-label="Jugador" class="who">
    <b>{player.name}</b>
    <BlockedTag player={player} />
    <RegionFlag code={player.region} />
  </td>
);
const amountText = ({ amount, currency }: RegistrationRow) => (amount > 0 ? formatMoney(amount, currency) : '—');
const ActionsHead = () => (
  <th>
    <span class="sr-only">Acciones</span>
  </th>
);

const Roster: FC<Pick<RosterProps, 'tournament' | 'confirmed' | 'cuts'>> = ({ tournament, confirmed, cuts }) =>
  confirmed.length === 0 ? (
    <div class="empty-box">
      <h2>Todavía no hay inscritos confirmados</h2>
      <p>Aparecerán aquí cuando confirmes su pago.</p>
    </div>
  ) : (
    <div class="card scroll-x">
      <table class="cards roster">
        <thead>
          <tr>
            <th>Jugador</th>
            <th>MMR</th>
            <th>Medalla</th>
            <th class="opt-col">Roles</th>
            <th>Medio</th>
            <th>Monto</th>
            <th>Confirmado</th>
            <ActionsHead />
          </tr>
        </thead>
        <tbody>
          {confirmed.map(({ registration: r, player }) => (
            <tr>
              <Who player={player} />
              <td data-label="MMR" class="num">
                {num(player.mmr)}
                <OwnMmr declared={player.mmrDeclared} />
              </td>
              <td data-label="Medalla">
                <MedalBadge medal={medalForMmr(player.mmr, cuts)} />
              </td>
              <td data-label="Roles" class="opt-col">
                <RoleTags roles={player.roles} />
              </td>
              <td data-label="Medio">
                <MethodTag method={r.method} />
              </td>
              <td data-label="Monto" class="money">
                {amountText(r)}
              </td>
              <td data-label="Confirmado" class="muted">
                {r.decidedAt ? dayTime(r.decidedAt, tournament.timezone) : '—'}
              </td>
              <td>
                <div class="actions">
                  <a class="btn sm" href={`/admin/pagos/${r.id}`} aria-label={`Ver pago de ${player.name}`}>
                    Ver pago
                  </a>
                  <a class="btn sm danger" href={`/admin/pagos/${r.id}?abrir=anular`} aria-label={`Anular la inscripción de ${player.name}`}>
                    Anular
                  </a>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

/** What keeps a pending registration from being confirmed, and who has to do it. */
const Missing: FC<{ entry: PendingEntry }> = ({ entry: { registration: r, warnings } }) => {
  const free = r.method === 'gratis';
  if (r.state === 'observado') {
    return (
      <>
        <span>{r.message}</span>
        <span class="muted small">{free ? 'Falta que envíe su solicitud otra vez.' : 'Falta que envíe una captura nueva.'}</span>
      </>
    );
  }
  return (
    <>
      <span>{free ? 'Falta que confirmes su solicitud.' : 'Falta que revises el pago.'}</span>
      {warnings.map((warning) => (
        <span class="warn small">{warning}</span>
      ))}
    </>
  );
};

const Pending: FC<Pick<RosterProps, 'tournament' | 'pending'>> = ({ tournament, pending }) =>
  pending.length === 0 ? (
    <div class="empty-box">
      <h2>No hay pendientes</h2>
      <p>Todos los pagos de este torneo ya están revisados.</p>
    </div>
  ) : (
    <div class="card scroll-x">
      <table class="cards roster pend">
        <thead>
          <tr>
            <th>Jugador</th>
            <th>Estado</th>
            <th>Qué falta</th>
            <th>Medio</th>
            <th>Monto</th>
            <th>Enviado</th>
            <ActionsHead />
          </tr>
        </thead>
        <tbody>
          {pending.map((entry) => {
            const { registration: r, player } = entry;
            const label = r.state === 'revision' ? 'Revisar pago' : 'Ver pago';
            return (
              <tr>
                <Who player={player} />
                <td data-label="Estado">
                  <StatePill state={r.state} />
                </td>
                <td data-label="Qué falta" class="missing">
                  <Missing entry={entry} />
                </td>
                <td data-label="Medio">
                  <MethodTag method={r.method} />
                </td>
                <td data-label="Monto" class="money">
                  {amountText(r)}
                </td>
                <td data-label="Enviado" class="muted">
                  {r.sentAt ? dayTime(r.sentAt, tournament.timezone) : '—'}
                </td>
                <td>
                  <div class="actions">
                    <a class="btn sm" href={`/admin/pagos/${r.id}`} aria-label={`${label} de ${player.name}`}>
                      {label}
                    </a>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

const Empty: FC<Pick<RosterProps, 'tournament' | 'link'>> = ({ tournament, link }) => (
  <div class="empty-box">
    <h2>Todavía no hay inscritos</h2>
    <p>
      {tournament.registration === 'sin'
        ? 'Abre las inscripciones en Configuración para que los jugadores se apunten desde la web, o inscribe a mano a quien ya tenga cuenta.'
        : tournament.registration === 'cerrada'
          ? 'Las inscripciones están cerradas: ábrelas para que los jugadores puedan inscribirse.'
          : `Comparte el enlace con los jugadores. Cuando envíen su ${isFree(tournament) ? 'solicitud' : 'pago'} lo verás en Pagos, y aparecerán aquí cuando lo confirmes.`}{' '}
      Hay {tournament.seats} cupos.
    </p>
    <div class="copyline">
      <input readonly aria-label="Enlace de inscripción" value={link} />
      <CopyButton link={link} />
    </div>
  </div>
);

export const RegistrationsView: FC<RosterProps> = (props) => {
  const { tournament, counts, confirmed, pending, tab, link, now, card } = props;
  const base = `/admin/t/${tournament.id}/inscritos`;
  const nobody = confirmed.length === 0 && pending.length === 0;
  return (
    <>
      <PageHead title="Inscritos" sub={`${subtitle(tournament, card.over, now)}${card.status === 'completa' ? ' Los cupos están completos.' : ''}`}>
        <a class="btn pri" href={`/admin/pagos/manual?torneo=${tournament.id}`}>
          Inscribir a mano
        </a>
        {nobody ? null : (
          <>
            <a class="btn" href={`${base}/lista.csv`} download>
              <Icon name="download" size={16} />
              <span>Descargar lista</span>
            </a>
            <CopyButton link={link} />
          </>
        )}
        <ModeAction tournament={tournament} counts={counts} />
      </PageHead>
      {props.refused ? <MethodsMissing text="Falta un medio de pago listo para cobrar." /> : null}
      {nobody ? (
        <Empty tournament={tournament} link={link} />
      ) : (
        <>
          {tab === 'inscritos' ? <Unchecked tournament={tournament} entries={confirmed} /> : null}
          <Figures tournament={tournament} counts={counts} />
          <nav class="qtabs" aria-label="Ver">
            <a href={base} aria-current={tab === 'inscritos' ? 'page' : undefined}>
              Inscritos <b>{confirmed.length}</b>
            </a>
            <a href={`${base}?ver=pendientes`} aria-current={tab === 'pendientes' ? 'page' : undefined}>
              Pendientes <b>{pending.length}</b>
            </a>
          </nav>
          {tab === 'inscritos' ? <Roster {...props} /> : <Pending {...props} />}
        </>
      )}
    </>
  );
};
