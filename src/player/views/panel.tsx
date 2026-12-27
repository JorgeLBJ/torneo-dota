import type { FC } from 'hono/jsx';
import type { PaymentMethod, PoolPlayer, RegistrationRow } from '../../db/repository.js';
import { MEDAL_ORDER, type Medal } from '../../domain/pool.js';
import { formatMoney, METHOD_NAMES, seatsLeftText } from '../../domain/registrations.js';
import { FORMAT_INFO } from '../../domain/formats.js';
import { shortDate, shortDay } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { Icon, MethodIcon } from '../../icons.js';
import type { TournamentCard } from '../../services/tournament-card.js';
import type { SignedInPlayer } from '../context.js';
import type { Flash } from '../flash.js';
import { PanelPage } from './layout.js';
import { closingText, dayMonth, playerState, registerPath, registrationPath, StateTag, STATE_TAGS } from './registration.js';

const num = (value: number) => value.toLocaleString('en-US');

/** One tournament of the panel and where the player stands in it. */
export interface Entry {
  card: TournamentCard;
  /** The live registration, or else the last one that ended. */
  registration: RegistrationRow | undefined;
  /** Whether a new registration may be made now. */
  canRegister: boolean;
  /** When the money of a cancelled registration was given back. */
  refundedAt: string | null;
  methods: PaymentMethod[];
}

export interface PanelProps {
  player: SignedInPlayer;
  flash?: Flash | undefined;
  /** The active tournament first. */
  entries: Entry[];
  medal: Medal | null;
}

const COUNTS = ['', 'un torneo', 'dos torneos', 'tres torneos'];
const sends = (registration: RegistrationRow) => (registration.method === 'gratis' ? 'solicitud' : 'captura');

/** The line under the greeting: the state of the main card, or of another one already sent. */
function lead(entries: Entry[]): string {
  const main = entries[0]!;
  const registration = main.registration ?? entries.find((entry) => entry.registration && entry.registration.state !== 'anulado')?.registration;
  if (!registration) {
    return `Hay ${COUNTS[entries.length] ?? `${entries.length} torneos`} con inscripciones abiertas y todavía no estás inscrito.`;
  }
  const { tournament } = entries.find((entry) => entry.registration === registration)!.card;
  const elsewhere = registration !== main.registration;
  switch (playerState(registration)) {
    case 'revision':
      return elsewhere
        ? `Tu inscripción a ${tournament.name} está en revisión. La respuesta te llegará por correo.`
        : `Recibimos tu ${sends(registration)}. El organizador la está revisando; la respuesta te llegará por correo y quedará aquí.`;
    case 'observado':
      return elsewhere ? `Tu inscripción a ${tournament.name} necesita una corrección para confirmarse.` : 'Tu inscripción necesita una corrección para confirmarse.';
    case 'confirmado':
      if (elsewhere) return `Tu cupo en ${tournament.name} está confirmado.`;
      return tournament.format === 'draft_league' ? 'Tu cupo está confirmado. Nos vemos en la previa.' : 'Tu cupo está confirmado.';
    case 'rechazado':
      return `El organizador rechazó tu ${registration.method === 'gratis' ? 'solicitud' : 'pago'}, así que no estás inscrito.`;
    case 'anulado':
      return 'Tu inscripción se anuló, así que no estás inscrito.';
  }
}

const Refund: FC<{ entry: Entry }> = ({ entry: { registration, refundedAt, card } }) => {
  if (!registration || registration.state !== 'anulado' || registration.refund === 'no') return null;
  const money = formatMoney(registration.amount, registration.currency);
  return (
    <p>
      {registration.refund === 'hecha'
        ? `Devuelto ${money}${refundedAt ? ` el ${dayMonth(refundedAt, card.tournament.timezone)}` : ''}`
        : `Devolución pendiente de ${money}`}
    </p>
  );
};

/** Why nothing can be done, for an ended registration of a tournament that takes no more. */
const noMore = ({ status }: TournamentCard) => (status === 'completa' ? 'Los cupos están completos.' : 'Las inscripciones están cerradas.');

const priceOf = ({ tournament }: TournamentCard) => ({
  main: tournament.feePen > 0 ? formatMoney(tournament.feePen, 'PEN') : tournament.feeEur > 0 ? formatMoney(tournament.feeEur, 'EUR') : 'Gratis',
  also: tournament.feePen > 0 && tournament.feeEur > 0 ? formatMoney(tournament.feeEur, 'EUR') : null,
});

/** The part of the pass that gets stamped. */
const Stub: FC<{ entry: Entry }> = ({ entry }) => {
  const { card, registration, canRegister, methods } = entry;
  const { tournament, dates } = card;
  const again = canRegister ? (
    <a class="pt-btn pri" href={registerPath(tournament.slug)}>
      Volver a inscribirme
    </a>
  ) : (
    <p>{noMore(card)}</p>
  );
  if (!registration) {
    const price = priceOf(card);
    return (
      <>
        <div class="pase-price">{price.main}</div>
        {price.also ? <p>o {price.also} desde Europa</p> : null}
        {methods.length > 0 ? (
          <span class="pay-tag">
            {methods.map(({ method }) => (
              <>
                <MethodIcon method={method} size={26} />
                <span class="sr-only">{METHOD_NAMES[method]}</span>
              </>
            ))}
          </span>
        ) : null}
        <p class="stub-title">{seatsLeftText(tournament.seats - card.confirmed)}</p>
        <a class="pt-btn pri" href={registerPath(tournament.slug)}>
          Inscribirme
        </a>
      </>
    );
  }
  const see = (
    <a class="pt-btn" href={registrationPath(registration.id)}>
      Ver mi inscripción
    </a>
  );
  const { message, sentAt, createdAt, method } = registration;
  const state = playerState(registration);
  const moment = sentAt ?? createdAt;
  return (
    <>
      <div class="seal">{state === 'observado' ? 'Falta corregir' : STATE_TAGS[state].label}</div>
      {state === 'revision' ? (
        <>
          <p>
            {method === 'gratis' ? 'Solicitud enviada' : 'Enviada'} el {dayMonth(moment, tournament.timezone)} a las {utcToZoned(moment, tournament.timezone).time}
            {method === 'gratis' ? '' : ` con ${METHOD_NAMES[method]}`}. Tu cupo se reserva cuando el organizador confirme.
          </p>
          {method === 'gratis' ? null : see}
        </>
      ) : null}
      {state === 'observado' ? (
        <>
          <blockquote>«{message}»</blockquote>
          <a class="pt-btn pri" href={registrationPath(registration.id)}>
            Enviar otra captura
          </a>
        </>
      ) : null}
      {state === 'rechazado' || state === 'anulado' ? (
        <>
          <blockquote>«{message}»</blockquote>
          <Refund entry={entry} />
          {again}
          {see}
        </>
      ) : null}
      {state === 'confirmado' ? (
        <>
          <p class="stub-title">{dates ? `Se juega el ${dates}` : 'Tu cupo está asegurado'}</p>
          {see}
        </>
      ) : null}
    </>
  );
};

const TONES = { revision: ' wait', observado: ' bad', confirmado: ' ok', rechazado: ' bad', anulado: ' bad' } as const;

const Pass: FC<{ entry: Entry }> = ({ entry }) => {
  const { card, registration } = entry;
  const { tournament, dates } = card;
  const closes = closingText(tournament);
  const facts = [
    ['Se juega', dates],
    ['Cierre de inscripciones', closes],
    ['Formato', FORMAT_INFO[tournament.format].name],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
  return (
    <article class={`pase${registration ? TONES[playerState(registration)] : ''}`} aria-label={tournament.isActive ? 'Torneo activo' : tournament.name}>
      <div class="pase-main">
        <div>
          <h2>{tournament.name}</h2>
        </div>
        <dl class="pase-facts">
          {facts.map(([term, value]) => (
            <div>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div class="pase-stub">
        <Stub entry={entry} />
      </div>
    </article>
  );
};

/** Every other tournament, one line each. */
const Row: FC<{ entry: Entry }> = ({ entry }) => {
  const { card, registration, canRegister } = entry;
  const { tournament, dates } = card;
  const closes = closingText(tournament);
  const ended = registration?.state === 'anulado';
  return (
    <div class="pt-row">
      <div>
        <h3>{tournament.name}</h3>
        <p>
          {closes ? `Cierra el ${closes}. ` : ''}
          {dates ? `Se juega el ${dates}.` : ''}
        </p>
        {ended ? (
          <>
            <p class="row-reason">«{registration.message}»</p>
            <Refund entry={entry} />
            {canRegister ? null : <p>{noMore(card)}</p>}
          </>
        ) : null}
      </div>
      {registration ? <StateTag registration={registration} /> : <span class="val">{priceOf(card).main}</span>}
      <div class="row-go">
        {!registration || (ended && canRegister) ? (
          <a class={`pt-btn${ended ? ' pri' : ''}`} href={registerPath(tournament.slug)}>
            {ended ? 'Volver a inscribirme' : 'Inscribirme'}
          </a>
        ) : null}
        {registration ? (
          <a class="pt-btn" href={registrationPath(registration.id)}>
            Ver mi inscripción
          </a>
        ) : null}
      </div>
    </div>
  );
};

/** The player's MMR and medal, with the mark it carries until it is corroborated. */
const MyRecord: FC<{ player: PoolPlayer; medal: Medal | null }> = ({ player, medal }) => (
  <section class="pt-quiet">
    <h2 class="pt-h2">Tu ficha</h2>
    <div class="pt-row mine-row">
      {medal ? <img src={`/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal.medal) + 1}.png`} alt="" width="52" height="52" /> : <span class="no-medal" aria-hidden="true"></span>}
      <div>
        <h3>{player.mmr === null ? 'Sin MMR' : `MMR ${num(player.mmr)}`}</h3>
        <p>{medal?.label ?? 'Sin medalla'}</p>
        {player.checkedAt ? null : (
          <p class="row-unchecked">
            <span class="pt-tag wait">Por corroborar</span>
            {player.mmrDeclared ? ' Es el que indicaste al crear tu cuenta. El organizador lo revisa y puede corregirlo.' : ''}
          </p>
        )}
        {player.roles.length > 0 ? null : <p>Todavía no elegiste tus roles. Márcalos en tu ficha.</p>}
      </div>
      <div class="row-go">
        <a class="pt-btn" href="/cuenta/ficha">
          Ver mi ficha
        </a>
      </div>
    </div>
  </section>
);

export const PanelHome: FC<PanelProps> = ({ player, flash, entries, medal }) => {
  const [main, ...rest] = entries;
  return (
    <PanelPage title="Inicio" active="panel" player={player} flash={flash}>
      <div class="pt-head">
        <h1>Hola, {player.name}</h1>
        {main ? <p>{lead(entries)}</p> : null}
      </div>
      {main ? (
        <Pass entry={main} />
      ) : (
        <section class="pt-empty">
          <h2>No hay torneos con inscripciones abiertas</h2>
          <p>Cuando el organizador abra el próximo, aparecerá aquí con su precio, sus fechas y el botón para inscribirte.</p>
          <a class="pt-btn" href="/cuenta/pagos">
            Ver mis pagos
          </a>
        </section>
      )}
      {rest.length > 0 ? (
        <section class="pt-quiet">
          <h2 class="pt-h2">{rest.every(({ card }) => card.status === 'abierta') ? 'También con inscripciones abiertas' : 'Otros torneos'}</h2>
          {rest.map((entry) => (
            <Row entry={entry} />
          ))}
        </section>
      ) : null}
      <MyRecord player={player} medal={medal} />
    </PanelPage>
  );
};

// ---------- 08 My payments ----------
export interface PaymentLine {
  registration: RegistrationRow;
  timeZone: string;
}

export const PaymentsPage: FC<{ player: SignedInPlayer; flash?: Flash | undefined; payments: PaymentLine[] }> = ({ player, flash, payments }) => (
  <PanelPage title="Mis pagos" active="pagos" player={player} flash={flash} slim>
    <div class="pt-head">
      <h1>Mis pagos</h1>
      {payments.length > 0 ? <p>Cada torneo se paga por separado. Abre un pago para ver su estado y la captura que enviaste.</p> : null}
    </div>
    {payments.length > 0 ? (
      <ul class="pays">
        {payments.map(({ registration, timeZone }) => (
          <li>
            <a href={`${registrationPath(registration.id)}?desde=pagos`}>
              <span>
                <b>{registration.tournamentName}</b>
                <small class="pay-tag">
                  <MethodIcon method={registration.method} size={18} />
                  {METHOD_NAMES[registration.method]},{' '}
                  {registration.paidOn ? shortDay(registration.paidOn) : shortDate(registration.sentAt ?? registration.createdAt, timeZone)}
                </small>
              </span>
              <span class="amt">{formatMoney(registration.amount, registration.currency)}</span>
              <StateTag registration={registration} />
              <Icon name="right" />
            </a>
          </li>
        ))}
      </ul>
    ) : (
      <section class="pt-empty">
        <h2>Todavía no tienes pagos</h2>
        <p>Cuando te inscribas en un torneo, aquí quedará cada pago con su estado.</p>
        <a class="pt-btn pri" href="/cuenta">
          Ver torneos abiertos
        </a>
      </section>
    )}
  </PanelPage>
);
