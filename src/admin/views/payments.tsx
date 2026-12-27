import type { FC } from 'hono/jsx';
import type { RegistrationRow, Tournament } from '../../db/repository.js';
import { queueWarning } from '../../domain/payment-review.js';
import { amountText, METHOD_NAMES, PAY_METHODS, type RegistrationState } from '../../domain/registrations.js';
import { daysAgo, weekdayAndDay } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { Icon, MethodTag } from '../../icons.js';
import { versionOf, type PaymentCase } from '../../services/registrations.js';
import { Checks, CompareNote, ConfirmControl, DoneToast, Hidden, proofUrl, RefundButton, RemindButton, when, type Done } from './payment-review.js';
import { PageHead, Select } from './parts.js';
import { BlockedTag, StatePill } from './player-parts.js';

// The payment inbox: one queue per state.

const TABS: { state: RegistrationState; label: string; many: string }[] = [
  { state: 'revision', label: 'Por revisar', many: 'pagos por revisar' },
  { state: 'observado', label: 'Observados', many: 'pagos observados' },
  { state: 'confirmado', label: 'Confirmados', many: 'pagos confirmados' },
  { state: 'anulado', label: 'Anulados', many: 'pagos anulados' },
];

export const FILTER_METHODS = [...PAY_METHODS, 'efectivo'] as const;

export interface InboxFilters {
  state: RegistrationState;
  /** 0: every tournament. */
  tournamentId: number;
  q: string;
  method: string;
}

export interface InboxProps {
  filters: InboxFilters;
  /** The tournaments that have, or take, registrations. */
  tournaments: Tournament[];
  confirmed: number;
  counts: Record<RegistrationState, number>;
  /** The rows of the tab, filtered. */
  rows: RegistrationRow[];
  /** Waiting payments of the chosen tournament, whatever the tab: the open page is told when one arrives. */
  waiting: RegistrationRow[];
  /** Waiting payments the tournament filter leaves out. */
  elsewhere: number;
  /** The open request of «Por revisar», the observed ones with what each warns of. */
  open: { review: PaymentCase; unreachable: string | null; holder: string | null } | undefined;
  observed: { review: PaymentCase; unreachable: string | null; reminded: boolean }[];
  now: Date;
  timeZone: (tournamentId: number) => string;
  done: Done | undefined;
}

const Thumb: FC<{ registration: RegistrationRow }> = ({ registration: r }) => (
  <span class="thumbbox">{r.proofId === null ? <Icon name="image" /> : <img src={proofUrl(r.id, r.proofId)} alt="" loading="lazy" />}</span>
);

const review = (r: RegistrationRow): string => `/admin/pagos/${r.id}`;

const Queue: FC<InboxProps & { cases: (r: RegistrationRow) => string }> = ({ rows, open, now, timeZone, cases }) => (
  <ul class="queue" aria-label="Pagos por revisar, del más antiguo al más reciente">
    {rows.map((r) => (
      <li>
        <a class="req" href={review(r)} data-id={r.id} aria-current={open?.review.registration.id === r.id ? 'true' : undefined}>
          <Thumb registration={r} />
          <span>
            <b>{r.playerName}</b>
            <BlockedTag player={r} />
          </span>
          <span class="amt">{amountText(r)}</span>
          <small>{r.method === 'gratis' ? 'Sin costo' : <MethodTag method={r.method} size={16} />}</small>
          <time datetime={r.sentAt!}>{daysAgo(r.sentAt!, now, timeZone(r.tournamentId))}</time>
          {cases(r) ? (
            <small class="warn">
              <Icon name="alert" size={13} /> {cases(r)}
            </small>
          ) : null}
        </a>
      </li>
    ))}
  </ul>
);

const Detail: FC<{ open: NonNullable<InboxProps['open']>; now: Date; timeZone: string }> = ({ open: { review: item, unreachable, holder }, now, timeZone }) => {
  const { registration: r, tournament, player } = item;
  const free = r.method === 'gratis';
  return (
    <section class="card detail" id="detail" aria-live="polite">
      <div class="who">
        <h2>{r.playerName}</h2>
        <StatePill state={r.state} />
        <BlockedTag player={player} />
      </div>
      <div class={`review${free ? ' solo' : ''}`}>
        {r.proofId === null ? null : (
          <div class="proofbox">
            <img src={proofUrl(r.id, r.proofId)} alt={`Captura del pago de ${r.playerName}`} />
            <a class="btn sm" href={review(r)}>
              <Icon name="zoom" size={15} /> Abrir en grande
            </a>
          </div>
        )}
        <div class="side-col">
          <dl class="kv">
            <div>
              <dt>Torneo</dt>
              <dd>{tournament.name}</dd>
            </div>
            <div>
              <dt>Correo</dt>
              <dd>
                <a href={`mailto:${r.email}`}>{r.email}</a>
              </dd>
            </div>
            <div>
              <dt>Medio</dt>
              <dd>{free ? 'Sin costo' : <MethodTag method={r.method} />}</dd>
            </div>
            <div>
              <dt>Monto</dt>
              <dd class="num">
                <b>{amountText(r)}</b>
              </dd>
            </div>
            <div>
              <dt>N.º de operación</dt>
              <dd class="num">{r.operation ?? <span class="muted">No aparece</span>}</dd>
            </div>
            <div>
              <dt>Enviado</dt>
              <dd>
                {when(r.sentAt!, timeZone)}, {daysAgo(r.sentAt!, now, timeZone)}
              </dd>
            </div>
          </dl>
          <Checks review={item} timeZone={timeZone} />
          <CompareNote method={r.method} holder={holder} />
          {unreachable ? (
            <p class="note">
              {r.playerName} {unreachable}: avísale tú.
            </p>
          ) : null}
        </div>
      </div>
      <div class="decide">
        <ConfirmControl review={item} timeZone={timeZone} unreachable={unreachable} />
        {free ? null : (
          <a class="btn" href={`${review(r)}?abrir=observar`}>
            Pedir corrección
          </a>
        )}
        <a class="btn quiet" href={`${review(r)}?abrir=rechazar`}>
          {free ? 'Rechazar solicitud' : 'Rechazar pago'}
        </a>
      </div>
    </section>
  );
};

const Observed: FC<InboxProps> = ({ observed, timeZone }) => (
  <ul class="obs">
    {observed.map(({ review: item, unreachable, reminded }) => {
      const r = item.registration;
      const zone = timeZone(r.tournamentId);
      return (
        <li class="card">
          <Thumb registration={r} />
          <div>
            <div class="who">
              <b>{r.playerName}</b>
              <BlockedTag player={item.player} />
              <span class="num">{amountText(r)}</span>
              <span class="muted">
                <MethodTag method={r.method} size={18} />
              </span>
            </div>
            <p>{r.message}</p>
            <p class="muted small">Pediste la corrección el {when(r.decidedAt!, zone)}. Esperando una captura nueva.</p>
            {unreachable ? (
              <p class="muted small">
                {r.playerName} {unreachable}: avísale tú.
              </p>
            ) : null}
          </div>
          <div class="actions">
            <a class="btn sm" href={review(r)}>
              Ver pago
            </a>
            <ConfirmControl review={item} timeZone={zone} unreachable={unreachable} cls="sm okay" />
            {unreachable ? null : <RemindButton id={r.id} seen={versionOf(r)} sent={reminded} cls="sm" from="lista" />}
            <a class="btn sm quiet" href={`${review(r)}?abrir=rechazar`}>
              Rechazar pago
            </a>
          </div>
        </li>
      );
    })}
  </ul>
);

const REFUND_PILLS = {
  pendiente: ['off', 'Devolución pendiente'],
  no: ['', 'Sin devolución'],
  hecha: ['ok', 'Devuelto'],
} as const;

const Table: FC<InboxProps> = ({ rows, filters, tournaments, timeZone }) => {
  const cancelled = filters.state === 'anulado';
  const all = filters.tournamentId === 0;
  const dateLabel = cancelled ? 'Anulado' : 'Confirmado';
  return (
    <div class={`card list-card scroll-x${cancelled ? ' cancel-list' : ''}`}>
      <table class="cards">
        <thead>
          <tr>
            <th>Jugador</th>
            {all ? <th>Torneo</th> : null}
            {cancelled ? <th>Motivo</th> : <th>Medio</th>}
            {cancelled ? null : <th>N.º de operación</th>}
            <th class="right">Monto</th>
            <th>{dateLabel}</th>
            {cancelled ? <th>Devolución</th> : null}
            <th>
              <span class="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td data-label="Jugador">
                <b>{r.playerName}</b>
                <BlockedTag player={r} />
              </td>
              {all ? <td data-label="Torneo">{tournaments.find((t) => t.id === r.tournamentId)?.name}</td> : null}
              {cancelled ? (
                <td data-label="Motivo" class="why">
                  {r.message}
                </td>
              ) : (
                <>
                  <td data-label="Medio">{r.method === 'gratis' || r.method === 'exonerado' ? METHOD_NAMES[r.method] : <MethodTag method={r.method} />}</td>
                  <td data-label="N.º de operación" class="num">
                    {r.operation ?? '—'}
                  </td>
                </>
              )}
              <td data-label="Monto" class="right num">
                {amountText(r)}
              </td>
              <td data-label={dateLabel} class="num">
                {when(r.decidedAt!, timeZone(r.tournamentId))}
              </td>
              {cancelled ? (
                <td data-label="Devolución">
                  {r.amount > 0 ? <span class={`pill ${REFUND_PILLS[r.refund][0]}`}>{REFUND_PILLS[r.refund][1]}</span> : <span class="muted">—</span>}
                </td>
              ) : null}
              <td data-label="" class="right">
                <div class="row-actions">
                  {cancelled && r.refund === 'pendiente' ? <RefundButton id={r.id} cls="sm" from="lista" /> : null}
                  <a class="btn sm" href={review(r)} aria-label={`Ver el pago de ${r.playerName}`}>
                    Ver pago
                  </a>
                  {cancelled ? null : (
                    <a class="btn sm danger" href={`${review(r)}?abrir=anular`} aria-label={`Anular la inscripción de ${r.playerName}`}>
                      Anular
                    </a>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/** «Cierra el domingo 10 de enero, 23:59.» */
function closing(tournament: Tournament): string {
  if (!tournament.registrationClosesAt) return '';
  const { date, time } = utcToZoned(tournament.registrationClosesAt, tournament.timezone);
  return ` Cierra el ${weekdayAndDay(date)}, ${time}.`;
}

const UpToDate: FC<InboxProps> = ({ filters, counts, elsewhere }) => {
  const id = filters.tournamentId;
  return (
    <div class="empty-box">
      <Icon name="check" size={34} />
      <h2>Estás al día</h2>
      <p>
        No hay pagos por revisar.
        {counts.observado === 1
          ? ' El observado sigue esperando una captura nueva del jugador.'
          : counts.observado > 1
            ? ` Los ${counts.observado} observados siguen esperando una captura nueva del jugador.`
            : ''}
      </p>
      {elsewhere > 0 ? (
        <p>
          <a href="/admin/pagos?torneo=0">Hay {elsewhere} por revisar en otros torneos.</a>
        </p>
      ) : null}
      <div class="actions">
        {id ? (
          <a class="btn pri" href={`/admin/t/${id}/inscritos`}>
            Ver inscritos
          </a>
        ) : null}
        {counts.observado > 0 ? (
          <a class="btn" href={`/admin/pagos?estado=observado&torneo=${id}`}>
            Ver observados
          </a>
        ) : null}
      </div>
    </div>
  );
};

export const PaymentsView: FC<InboxProps & { warningOf: (r: RegistrationRow) => ReturnType<typeof queueWarning> }> = (props) => {
  const { filters, tournaments, confirmed, counts, rows, waiting, open, done, timeZone } = props;
  const { state, tournamentId, q, method } = filters;
  const tournament = tournaments.find((t) => t.id === tournamentId);
  const searching = q !== '' || method !== '';
  const query = new URLSearchParams({ torneo: String(tournamentId), ...(q ? { q } : {}), ...(method ? { medio: method } : {}) });
  const tab = TABS.find((item) => item.state === state)!;
  return (
    <>
      {done ? <DoneToast done={done} /> : null}
      <div data-live="head">
        <PageHead
          title="Pagos"
          sub={tournament ? `${tournament.name}: ${confirmed} de ${tournament.seats} cupos ocupados.${closing(tournament)}` : 'Pagos de todos los torneos con inscripciones.'}
        >
          <a class="btn" href="/admin/medios-de-pago">
            Medios de pago
          </a>
          <a class="btn" href={`/admin/pagos/manual${tournament ? `?torneo=${tournamentId}` : ''}`}>
            Inscribir a mano
          </a>
        </PageHead>
      </div>

      <nav class="qtabs" aria-label="Estado de los pagos" data-live="tabs">
        {TABS.map((item) => (
          <a
            href={`/admin/pagos?estado=${item.state}&${query}`}
            class={item.state === 'revision' && counts.revision > 0 ? 'hot' : undefined}
            aria-current={item.state === state ? 'page' : undefined}
          >
            {item.label} <b>{counts[item.state]}</b>
          </a>
        ))}
      </nav>

      <form class="filters" method="get" action="/admin/pagos" data-filters>
        <Hidden values={{ estado: state }} />
        <label class="f">
          Torneo
          <Select name="torneo">
            <option value="0">Todos los torneos</option>
            {tournaments.map((t) => (
              <option value={String(t.id)} selected={t.id === tournamentId}>
                {t.name}
              </option>
            ))}
          </Select>
        </label>
        <label class="f">
          Buscar
          <input name="q" type="search" value={q} placeholder="Jugador o número de operación" autocomplete="off" />
        </label>
        <label class="f">
          Medio
          <Select name="medio">
            <option value="">Todos</option>
            {FILTER_METHODS.map((key) => (
              <option value={key} selected={key === method}>
                {METHOD_NAMES[key]}
              </option>
            ))}
          </Select>
        </label>
        <button class="btn" type="submit" data-filter-submit>
          Filtrar
        </button>
      </form>

      <div data-live="list" data-state={state}>
        {rows.length === 0 ? (
          state === 'revision' && !searching ? (
            <UpToDate {...props} />
          ) : (
            <p class="card none-match">
              {tournament && !searching ? `No hay ${tab.many} en ${tournament.name}.` : 'Ningún pago coincide. Cambia la búsqueda o los filtros.'}
            </p>
          )
        ) : state === 'revision' ? (
          <div class="inbox">
            <Queue {...props} cases={props.warningOf} />
            {open ? <Detail open={open} now={props.now} timeZone={timeZone(open.review.registration.tournamentId)} /> : null}
          </div>
        ) : state === 'observado' ? (
          <Observed {...props} />
        ) : (
          <Table {...props} />
        )}
      </div>

      <ul hidden data-live="waiting">
        {waiting.map((r) => (
          <li data-waiting={r.id} data-name={r.playerName}></li>
        ))}
      </ul>
    </>
  );
};
