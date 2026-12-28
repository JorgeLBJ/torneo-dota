import type { Child, FC } from 'hono/jsx';
import type { PaymentMethod, RegistrationEvent, RegistrationRow, Tournament } from '../../db/repository.js';
import { bare, METHOD_INFO } from '../../domain/payment-methods.js';
import { mmrToCheck, ROLES_MAX, type MedalCut } from '../../domain/pool.js';
import { currencyOf, feeOf, formatMoney, METHOD_NAMES, moneyInput, OPERATION_MAX, PAY_METHODS, type PayMethod, seatsLeftText } from '../../domain/registrations.js';
import { shortDate, shortDateTime, shortDay, weekdayAndDay } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { Icon, MethodIcon, MethodTag, type IconName } from '../../icons.js';
import type { TournamentCard } from '../../services/tournament-card.js';
import type { SignedInPlayer } from '../context.js';
import type { Flash } from '../flash.js';
import { Alert, Field, MmrField, PanelPage, RolePicks } from './layout.js';

export const registrationPath = (id: number) => `/cuenta/inscripciones/${id}`;
export const registerPath = (slug: string) => `/cuenta/torneos/${slug}/inscribirme`;

/** `24 dic`, on the tournament's clock. */
export const dayMonth = (iso: string, timeZone: string): string => shortDate(iso, timeZone).replace(/ \d{4}$/, '');

/** Last day and time to register: a closing time of 00:00 means the day before, up to 23:59. */
export function closing({ registrationClosesAt, timezone }: Tournament): { date: string; time: string } | null {
  if (!registrationClosesAt) return null;
  const { date, time } = utcToZoned(registrationClosesAt, timezone);
  if (time !== '00:00') return { date, time };
  return { date: utcToZoned(new Date(Date.parse(registrationClosesAt) - 1).toISOString(), timezone).date, time: '23:59' };
}

export function closingText(tournament: Tournament): string | null {
  const moment = closing(tournament);
  return moment ? `${shortDay(moment.date).replace(/ \d{4}$/, '')}, ${moment.time}` : null;
}

/** The message the organizer wrote for this tournament, or the usual one. */
const PAY_MESSAGE =
  'Sube la captura completa, donde se vean el monto y el número de operación. Tu cupo queda reservado cuando confirmemos el pago.';

const methodsOf = (currency: 'PEN' | 'EUR') => PAY_METHODS.filter((method) => currencyOf(method) === currency).join(' ');
/** `data-for` hides an element while another method is chosen (portal.css), so it works without scripts. */
const SOLES = methodsOf('PEN');
const EUROS = methodsOf('EUR');

export interface PayValues {
  method: string;
  amountPen: string;
  amountEur: string;
  operation: string;
}

export interface PayErrors {
  method?: string;
  amount?: string;
  operation?: string;
  proof?: { title: string; text: string };
}

// ---------- The payment fields, shared by the first screenshot and the corrected one ----------
const AmountAndOperation: FC<{ values: PayValues; errors: PayErrors; method?: Child }> = ({ values, errors, method }) => {
  const euro = currencyOf(values.method as PayMethod) === 'EUR';
  const amount = (name: string, currency: string, symbol: string, value: string, wrong: boolean) => (
    <div data-for={currency}>
      <Field id={name} label={`Monto que pagaste (${symbol})`} error={wrong ? errors.amount : undefined} input={{ value, inputmode: 'decimal', maxlength: 12, autocomplete: 'off' }} />
    </div>
  );
  const amounts = (
    <>
      {amount('amount_pen', SOLES, 'S/', values.amountPen, !euro)}
      {amount('amount_eur', EUROS, '€', values.amountEur, euro)}
    </>
  );
  const operation = (
    <Field
      id="operation"
      label={
        <>
          N.º de operación<span data-for={EUROS}> (si aparece)</span>
        </>
      }
      error={errors.operation}
      input={{ value: values.operation, maxlength: OPERATION_MAX, autocomplete: 'off', placeholder: 'Está en tu comprobante' }}
    />
  );
  // The corrected payment puts the method beside the amount; the first one has already chosen it above.
  return method ? (
    <>
      <div class="pt-two">
        {method}
        {amounts}
      </div>
      {operation}
    </>
  ) : (
    <div class="pt-two">
      {operation}
      {amounts}
    </div>
  );
};

const ProofField: FC<{ error?: PayErrors['proof'] }> = ({ error }) => (
  <div class="pt-form" data-proof>
    {error ? (
      <div class="pt-alert bad" role="alert" id="proof-error">
        <Icon name="alert" size={20} />
        <p>
          <b>{error.title}</b>
          {error.text}
        </p>
      </div>
    ) : null}
    <div class="pt-alert bad" role="alert" data-proof-wrong hidden>
      <Icon name="alert" size={20} />
      <p>
        <b></b>
        <span></span>
      </p>
    </div>
    <label class={`pt-drop${error ? ' bad' : ''}`} for="proof">
      <Icon name="upload" size={28} />
      <b>Elige la captura o arrástrala aquí</b>
      <small id="proof-help">JPG, PNG o WebP de hasta 8 MB</small>
      <input id="proof" name="proof" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={error ? 'proof-error proof-help' : 'proof-help'} aria-invalid={error ? 'true' : undefined} />
    </label>
    <div class="pay-file" hidden>
      <img alt="Vista previa de tu captura" />
      <div>
        <b></b>
        <small></small>
        <div class="pt-actions">
          <button type="button" class="pt-btn" data-change>
            Cambiar
          </button>
          <button type="button" class="pt-btn" data-remove>
            Quitar
          </button>
        </div>
      </div>
    </div>
  </div>
);

const SendRow: FC<{ label: string }> = ({ label }) => (
  <div class="pay-send">
    <button type="submit" class="pt-btn pri">
      {label}
    </button>
    <p id="why" hidden>
      Adjunta la captura para poder enviarla.
    </p>
  </div>
);

// ---------- 06 Register and pay ----------
const Back: FC<{ href?: string; label?: string }> = ({ href = '/cuenta', label = 'Inicio' }) => (
  <a class="pt-back" href={href}>
    <Icon name="left" /> {label}
  </a>
);

const Head: FC<{ title: string; children: Child }> = ({ title, children }) => (
  <div class="pt-head">
    <h1>{title}</h1>
    <p>{children}</p>
  </div>
);

export interface RegisterData {
  player: SignedInPlayer;
  card: TournamentCard;
  flash?: Flash | undefined;
}

const freeSeats = ({ tournament, confirmed }: TournamentCard) => Math.max(0, tournament.seats - confirmed);

const Summary: FC<{ card: TournamentCard }> = ({ card }) => {
  const free = card.price === 'Gratis';
  const price = free ? 'Sin costo' : card.price;
  const closes = closingText(card.tournament);
  const seats = freeSeats(card);
  return (
    <aside class="pt-card pay-summary" aria-label="Resumen">
      <h2>{card.tournament.name}</h2>
      <p class="sm-line">
        {price}. {seatsLeftText(seats)}{closes ? ` y cierra el ${closes}` : ''}.
      </p>
      <dl class="pt-kv">
        <div>
          <dt>Inscripción</dt>
          <dd class="num">{price}</dd>
        </div>
        <div>
          <dt>Cupos libres</dt>
          <dd class="num">
            {seats} de {card.tournament.seats}
          </dd>
        </div>
        {closes ? (
          <div>
            <dt>Cierra</dt>
            <dd>{closes}</dd>
          </div>
        ) : null}
      </dl>
      <p>Tu cupo queda reservado cuando el organizador confirme {free ? 'tu inscripción' : 'el pago, no al enviar la captura'}.</p>
    </aside>
  );
};

const CopyRow: FC<{ label: string; value: string; copy?: string }> = ({ label, value, copy = value }) => (
  <div class="pt-copy">
    <span>
      <small>{label}</small>
      <b>{value}</b>
    </span>
    <button type="button" data-copy={copy} aria-label={`Copiar ${label.toLowerCase()}`} hidden>
      <Icon name="copy" size={16} /> <em>Copiar</em>
    </button>
  </div>
);

/** One account: who receives it, then everything to copy. */
const Account: FC<{ account: PaymentMethod; tournament: Tournament }> = ({ account, tournament }) => {
  const { method, holder, qr } = account;
  const currency = currencyOf(method);
  const fee = feeOf(tournament, currency);
  const amount = formatMoney(fee, currency);
  const src = qr ? `/cuenta/qr/yape?v=${qr.version}` : '';
  return (
    <div class="pay-data" data-for={method}>
      <p class="pay-holder">
        <small>Tiene que salir a nombre de</small>
        <b>{holder}</b>
        <small>Si tu app muestra otro nombre, no pagues y avisa al organizador.</small>
      </p>
      {method === 'yape' && qr ? (
        <>
          <div class="pay-qr">
            <img src={src} width="176" height="176" alt={`QR de Yape de ${holder}`} />
            <div>
              <b>Escanéalo con Yape</b>
              <p>Toca «Escanear QR» y escribe el monto: {amount}.</p>
              <p>¿Estás en el mismo celular? Guarda el QR y súbelo desde «Escanear QR».</p>
              <a class="pt-btn" href={src} download="qr-yape.webp">
                Guardar QR
              </a>
            </div>
          </div>
          <p class="pay-or">O yapea al número:</p>
        </>
      ) : null}
      {/* A transfer asks for the holder's name, and European banks compare it with the account. */}
      {method === 'iban' ? <CopyRow label="Titular" value={holder} /> : null}
      {METHOD_INFO[method].fields
        .filter(({ id }) => id !== 'holder' && account[id] !== '')
        .map(({ id, label, when }) => (
          <CopyRow label={when ? `${label}. ${when}` : label} value={account[id]} copy={bare(account[id])} />
        ))}
      <CopyRow label="Monto a pagar" value={amount} copy={moneyInput(fee)} />
      {method === 'iban' ? <p class="pay-slow">Una transferencia puede tardar un día hábil en llegar. El organizador confirma cuando la recibe.</p> : null}
    </div>
  );
};

/** What every registration asks the player about themselves, as typed. */
export interface OwnValues {
  mmr: string;
  roles: number[];
  errors?: { mmr?: string | undefined; roles?: string | undefined };
}

export interface PayPageProps extends RegisterData {
  own: OwnValues;
  cuts: readonly MedalCut[];
  methods: PaymentMethod[];
  values: PayValues;
  errors?: PayErrors;
  alert?: string | undefined;
  help: string | null;
}

export const RegisterPage: FC<PayPageProps> = ({ player, card, flash, own, cuts, methods, values, errors = {}, alert, help }) => {
  const { tournament } = card;
  const free = card.price === 'Gratis';
  const action = registerPath(tournament.slug);
  const known = own.mmr !== '' && own.mmr === String(mmrToCheck(player) ?? '');
  const mmrHelp = `${known ? 'Es el último que tenemos. Si cambió, escribe el de hoy' : 'Escribe el que tienes hoy'}: el organizador lo corrobora en cada torneo.`;
  const today = (step?: number) => (
    <section class="pt-card">
      <h2 class="pt-h2">
        {step ? <i>{step}</i> : null} Tu MMR y tus roles
      </h2>
      <MmrField value={own.mmr} error={own.errors?.mmr} help={mmrHelp} cuts={cuts} />
      <RolePicks roles={own.roles} error={own.errors?.roles} help={`Marca de 1 a ${ROLES_MAX}. El organizador los mira al armar los equipos.`} />
    </section>
  );
  return (
    <PanelPage title="Inscribirme" active="panel" player={player} flash={flash} scripts={['portal-pay.js']}>
      <Back />
      <Head title="Inscribirme">
        {free
          ? 'Este torneo no tiene costo. Indica tu MMR y tus roles y envía tu solicitud: el organizador la confirma.'
          : 'Indica tu MMR y tus roles, paga con el medio que prefieras y adjunta la captura para que el organizador la confirme.'}
      </Head>
      {alert ? <Alert kind="error">{alert}</Alert> : null}
      <div class="pay">
        {free ? (
          <form class="pay-steps" method="post" action={action} data-roles-first novalidate>
            {today()}
            <section class="pt-card">
              <h2 class="pt-h2">Sin costo</h2>
              <p class="muted">No tienes que pagar ni adjuntar ninguna captura.</p>
              <div class="pay-send">
                <button type="submit" class="pt-btn pri">
                  Inscribirme
                </button>
              </div>
            </section>
          </form>
        ) : methods.length === 0 ? (
          <div class="pay-steps">
            <section class="pt-card">
              <h2 class="pt-h2">Todavía no hay medios de pago</h2>
              <p class="muted">El organizador aún no configuró dónde pagar este torneo. Vuelve más tarde o escríbele.</p>
              {help ? (
                <div class="pt-actions">
                  <a class="pt-btn" href={help} target="_blank" rel="noopener">
                    Escribir por WhatsApp
                  </a>
                </div>
              ) : null}
            </section>
          </div>
        ) : (
          <form class="pay-steps pay-form" method="post" action={action} enctype="multipart/form-data" data-roles-first novalidate>
            {today(1)}
            <section class="pt-card">
              <h2 class="pt-h2">
                <i>2</i>
                {methods.map(({ method }) => {
                  const amount = formatMoney(feeOf(tournament, currencyOf(method)), currencyOf(method));
                  return <span data-for={method}>{method === 'iban' ? `Paga ${amount} por transferencia` : `Paga ${amount} con ${METHOD_NAMES[method]}`}</span>;
                })}
              </h2>
              <fieldset class="pt-methods" aria-label="Medio de pago" aria-describedby={errors.method ? 'method-error' : undefined}>
                {methods.map(({ method }) => (
                  <label class="pt-method">
                    <input type="radio" name="method" value={method} checked={method === values.method} />
                    <MethodIcon method={method} size={40} />
                    <span>
                      {METHOD_NAMES[method]}
                      <small>{formatMoney(feeOf(tournament, currencyOf(method)), currencyOf(method))}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {errors.method ? (
                <p class="pay-wrong" id="method-error" role="alert">
                  {errors.method}
                </p>
              ) : null}
              {methods.map((account) => (
                <Account account={account} tournament={tournament} />
              ))}
            </section>
            <section class="pt-card">
              <h2 class="pt-h2">
                <i>3</i> Adjunta la captura
              </h2>
              <Alert kind="warn" title="Mensaje del organizador">
                {tournament.payMessage || PAY_MESSAGE}
              </Alert>
              <ProofField error={errors.proof} />
              <AmountAndOperation values={values} errors={errors} />
              <SendRow label="Enviar para revisión" />
            </section>
          </form>
        )}
        <Summary card={card} />
      </div>
    </PanelPage>
  );
};

/** Full or closed: nothing to pay here, so offer another open tournament. */
export const UnavailablePage: FC<RegisterData & { other: TournamentCard | undefined }> = ({ player, card, flash, other }) => {
  const { tournament, status, dates } = card;
  const full = status === 'completa';
  const free = card.price === 'Gratis';
  // Closed by the admin before its date: there is no closing moment to tell.
  const moment = closing(tournament);
  const past = moment && tournament.registration === 'abierta' ? moment : null;
  const title = full ? 'Cupos completos' : card.over ? 'Torneo terminado' : 'Inscripciones cerradas';
  return (
    <PanelPage title={title} active="panel" player={player} flash={flash} slim>
      <Back />
      <Head title={title}>
        {full
          ? `${tournament.name} ya tiene ${card.confirmed} de ${tournament.seats} inscritos confirmados, así que no puedes ${free ? 'inscribirte' : 'pagar'} ahora.`
          : card.over
            ? `${tournament.name} ya terminó, así que ya no puedes ${free ? 'inscribirte' : 'pagar'}.`
            : `Las inscripciones de ${tournament.name} ${past ? `cerraron el ${weekdayAndDay(past.date)} a las ${past.time}` : 'están cerradas'}, así que ya no puedes ${free ? 'inscribirte' : 'pagar'}.`}
      </Head>
      {full ? (
        <Alert kind="warn" icon="user" title="Si se anula una inscripción, el cupo vuelve a abrirse">
          Cuando eso pase, podrás inscribirte desde aquí hasta que cierren las inscripciones.
        </Alert>
      ) : dates && !card.over ? (
        <Alert kind="warn" icon="clock" title={`Se juega el ${dates}`}>
          {''}
        </Alert>
      ) : null}
      {other ? (
        <section class="pt-card pay-other">
          <h2 class="pt-h2">También con inscripciones abiertas</h2>
          <div>
            <h3>{other.tournament.name}</h3>
            <p>
              {other.price}. {seatsLeftText(freeSeats(other))}{closingText(other.tournament) ? ` y cierra el ${closingText(other.tournament)}` : ''}.
            </p>
          </div>
          <div class="pt-actions">
            <a class="pt-btn pri" href={registerPath(other.tournament.slug)}>
              Inscribirme
            </a>
          </div>
        </section>
      ) : null}
    </PanelPage>
  );
};

// ---------- Steps ----------
export interface Step {
  tone: 'done' | 'now' | 'bad' | 'todo';
  icon: IconName;
  title: string;
  detail?: string;
}

export const Steps: FC<{ steps: Step[] }> = ({ steps }) => (
  <ol class="pt-steps">
    {steps.map(({ tone, icon, title, detail }) => (
      <li class={tone}>
        <span>
          <Icon name={icon} size={15} />
        </span>
        <b>{title}</b>
        {detail ? <small>{detail}</small> : null}
      </li>
    ))}
  </ol>
);

export const SentPage: FC<RegisterData & { registration: RegistrationRow }> = ({ player, card, flash, registration }) => {
  const free = registration.method === 'gratis';
  const title = free ? 'Solicitud enviada' : 'Captura enviada';
  return (
    <PanelPage title={title} active="panel" player={player} flash={flash} slim>
      <Head title={title}>Tu inscripción a {card.tournament.name} está en revisión.</Head>
      <section class="pt-card">
        <Steps
          steps={[
            { tone: 'done', icon: 'check', title: free ? 'Enviaste tu solicitud' : 'Enviaste tu captura', detail: shortDateTime(registration.sentAt ?? registration.createdAt, card.tournament.timezone) },
            {
              tone: 'now',
              icon: 'clock',
              title: free ? 'El organizador revisa tu solicitud' : 'El organizador revisa el pago',
              detail: `La respuesta te llegará por correo y quedará en tu panel.${free ? '' : ' Si falta algo, podrás enviar otra captura.'}`,
            },
            { tone: 'todo', icon: 'user', title: 'Cupo confirmado', detail: 'Recién entonces queda reservado tu lugar.' },
          ]}
        />
      </section>
      <div class="pt-actions">
        {free ? null : (
          <a class="pt-btn pri" href={registrationPath(registration.id)}>
            Ver mi inscripción
          </a>
        )}
        <a class="pt-btn" href="/cuenta">
          Volver al inicio
        </a>
      </div>
    </PanelPage>
  );
};

// ---------- 07 My registration ----------
export const STATE_TAGS = {
  revision: { tone: 'wait', icon: 'clock', label: 'En revisión' },
  observado: { tone: 'bad', icon: 'alert', label: 'Necesita corrección' },
  confirmado: { tone: 'ok', icon: 'check', label: 'Inscrito' },
  rechazado: { tone: 'bad', icon: 'x', label: 'Rechazado' },
  anulado: { tone: '', icon: 'x', label: 'Anulada' },
} as const;

/** The state as the player reads it: a cancelled registration was either rejected or cancelled. */
export const playerState = ({ state, outcome }: RegistrationRow): keyof typeof STATE_TAGS =>
  state === 'anulado' && outcome === 'rechazado' ? 'rechazado' : state;

export const StateTag: FC<{ registration: RegistrationRow }> = ({ registration }) => {
  const { tone, icon, label } = STATE_TAGS[playerState(registration)];
  return (
    <span class={`pt-tag ${tone}`}>
      <Icon name={icon} size={15} /> {label}
    </span>
  );
};

/** What happened, oldest first, and what is still to come. */
function history(registration: RegistrationRow, events: RegistrationEvent[], tournament: Tournament, dates: string | null): Step[] {
  const { state, method, source, refund, amount, currency } = registration;
  const free = method === 'gratis';
  const money = formatMoney(amount, currency);
  const steps: Step[] = events.map(({ kind, createdAt }) => {
    const day = shortDate(createdAt, tournament.timezone);
    const moment = shortDateTime(createdAt, tournament.timezone);
    const done = (title: string, detail = day): Step => ({ tone: 'done', icon: 'check', title, detail });
    switch (kind) {
      case 'enviado':
        return done(free ? 'Enviaste tu solicitud' : 'Enviaste tu captura', moment);
      case 'reenviado':
        return done('Enviaste otra captura', moment);
      case 'observado':
        return { tone: 'bad', icon: 'alert', title: 'El organizador pidió una corrección', detail: day };
      case 'recordatorio':
        return done('El organizador te envió un recordatorio');
      case 'confirmado':
        return done(source === 'manual' ? 'El organizador te inscribió' : free ? 'Inscripción confirmada' : 'Pago confirmado');
      case 'reabierto':
        return done('El organizador volvió a revisar tu inscripción');
      case 'rechazado':
        return { tone: 'bad', icon: 'x', title: free ? 'Solicitud rechazada' : 'Pago rechazado', detail: day };
      case 'anulado':
        return { tone: 'bad', icon: 'x', title: 'Inscripción anulada', detail: day };
      case 'devuelto':
        return done(`Devolución de ${money}`);
      case 'por_devolver':
        return { tone: 'now', icon: 'clock', title: `Devolución de ${money} pendiente`, detail: day };
    }
  });
  const spot: Step = { tone: 'todo', icon: 'user', title: 'Cupo confirmado' };
  if (state === 'revision') {
    steps.push({ tone: 'now', icon: 'clock', title: free ? 'El organizador revisa tu solicitud' : 'El organizador revisa el pago', detail: 'La respuesta te llegará por correo y quedará aquí.' });
    steps.push({ ...spot, detail: 'Recién entonces queda reservado tu lugar.' });
  } else if (state === 'observado') {
    steps.push({ tone: 'now', icon: 'upload', title: 'Envía una nueva captura', detail: 'Volverá a revisión.' }, spot);
  } else if (state === 'confirmado' && dates && !tournament.archivedAt) {
    steps.push({ tone: 'now', icon: 'clock', title: 'Partidos', detail: dates });
  } else if (refund === 'pendiente' && events.at(-1)?.kind !== 'por_devolver') {
    steps.push({ tone: 'now', icon: 'clock', title: `Devolución de ${money} pendiente`, detail: 'La hace el organizador.' });
  }
  return steps;
}

const SentData: FC<{ registration: RegistrationRow; timeZone: string }> = ({ registration, timeZone }) => {
  const { method, source, amount, currency, operation, sentAt, paidOn } = registration;
  const rows: [string, Child][] =
    method === 'gratis'
      ? [['Costo', 'Sin costo']]
      : [
          ['Medio', <MethodTag method={method} />],
          ['Monto', method === 'exonerado' ? 'Exonerado' : formatMoney(amount, currency)],
        ];
  if (method !== 'gratis' && method !== 'exonerado' && method !== 'efectivo') rows.push(['N.º de operación', operation ?? 'No aparece']);
  if (source === 'web' && sentAt) rows.push(['Enviada', shortDateTime(sentAt, timeZone)]);
  else if (paidOn) rows.push(['Pagado', shortDay(paidOn)]);
  return (
    <dl class="pt-kv">
      {rows.map(([term, value]) => (
        <div>
          <dt>{term}</dt>
          <dd class="num">{value}</dd>
        </div>
      ))}
    </dl>
  );
};

export interface RegistrationPageProps {
  player: SignedInPlayer;
  flash?: Flash | undefined;
  registration: RegistrationRow;
  tournament: Tournament;
  events: RegistrationEvent[];
  dates: string | null;
  /** Why the player cannot register again, or null when they can. */
  blocked: string | null;
  /** Their number among the confirmed, when they are within the places. */
  place: number | null;
  /** Accounts the corrected payment may be made to. */
  methods: PayMethod[];
  values: PayValues;
  errors?: PayErrors;
  alert?: string | undefined;
  resent?: boolean;
  fromPayments?: boolean;
}

export const RegistrationPage: FC<RegistrationPageProps> = (props) => {
  const { player, flash, registration, tournament, events, dates, blocked, place, methods, values, errors = {}, alert, resent, fromPayments } = props;
  const { id, state, message, method, refund, amount, currency, proofId } = registration;
  const shown = playerState(registration);
  const observed = state === 'observado';
  const money = formatMoney(amount, currency);
  const past = Boolean(tournament.archivedAt);
  const returned = events.filter((event) => event.kind === 'devuelto').at(-1);
  const fixable = (state === 'revision' || observed) && method !== 'gratis' && !past && methods.length > 0;

  const again = blocked ? (
    <p class="reg-why">{blocked}</p>
  ) : (
    <div class="pt-actions">
      <a class="pt-btn pri" href={registerPath(tournament.slug)}>
        Volver a inscribirme
      </a>
    </div>
  );

  const form = (
    <form class="pt-form pay-form" method="post" action={registrationPath(id)} enctype="multipart/form-data" novalidate>
      {alert ? <Alert kind="error">{alert}</Alert> : null}
      <ProofField error={errors.proof} />
      <AmountAndOperation
        values={values}
        errors={errors}
        method={
          <div class={`pt-field${errors.method ? ' bad' : ''}`}>
            <label for="method">Medio</label>
            <select id="method" name="method" aria-describedby={errors.method ? 'method-error' : undefined}>
              {methods.map((key) => (
                <option value={key} selected={key === values.method}>
                  {METHOD_NAMES[key]}
                </option>
              ))}
            </select>
            {errors.method ? (
              <span class="err" id="method-error">
                <span>{errors.method}</span>
              </span>
            ) : null}
          </div>
        }
      />
      <SendRow label="Enviar otra captura" />
    </form>
  );

  return (
    <PanelPage title="Mi inscripción" active={fromPayments || past ? 'pagos' : 'panel'} player={player} flash={flash} scripts={['portal-pay.js']}>
      {fromPayments || past ? <Back href="/cuenta/pagos" label="Mis pagos" /> : <Back />}
      <div class="pt-head">
        <div class="reg-head">
          <h1>Mi inscripción</h1>
          <StateTag registration={registration} />
        </div>
        <p>{tournament.name}</p>
      </div>
      {resent ? (
        <Alert kind="ok" title="Captura enviada">
          El organizador la revisará. La respuesta te llegará por correo y quedará aquí.
        </Alert>
      ) : null}
      <div class="enrol">
        <div class="reg-col">
          {observed && message ? (
            <Alert kind="error" title="El organizador pidió una corrección">
              «{message}»
            </Alert>
          ) : null}
          {shown === 'rechazado' ? (
            <section class="pt-card">
              <Alert kind="error" title={method === 'gratis' ? 'El organizador rechazó tu solicitud' : 'El organizador rechazó tu pago'}>
                «{message}»
              </Alert>
              {blocked ? null : <p class="reg-why">Puedes inscribirte otra vez mientras queden cupos.</p>}
              {again}
            </section>
          ) : null}
          {fixable && state === 'revision' ? (
            <details class="reg-swap" open={Boolean(alert || Object.keys(errors).length)}>
              <summary>Reemplazar captura</summary>
              <section class="pt-card">
                <p class="reg-why">Si subiste una captura equivocada, envía la correcta. Tu inscripción sigue en revisión.</p>
                {form}
              </section>
            </details>
          ) : null}
          {fixable && observed ? (
            <section class="pt-card">
              <h2 class="pt-h2">Envía una nueva captura</h2>
              <p class="reg-why">Que se vea la pantalla completa del comprobante, con el número de operación entero.</p>
              {form}
            </section>
          ) : null}
          {state === 'confirmado' ? (
            <section class="pt-card">
              <div>
                <p class="reg-place">{past ? 'Jugaste este torneo' : place ? `Eres el jugador ${place} de ${tournament.seats}` : 'Estás inscrito'}</p>
                <p class="reg-why">{past ? (amount > 0 ? 'Tu pago quedó confirmado.' : 'Tu inscripción quedó confirmada.') : 'Tu cupo está asegurado.'}</p>
              </div>
              {dates && !past ? (
                <dl class="pt-kv">
                  <div>
                    <dt>Partidos</dt>
                    <dd>{dates}</dd>
                  </div>
                </dl>
              ) : null}
            </section>
          ) : null}
          {shown === 'anulado' ? (
            <section class="pt-card">
              <h2 class="pt-h2">Tu inscripción se anuló</h2>
              <dl class="pt-kv">
                <div>
                  <dt>Motivo</dt>
                  <dd>{message}</dd>
                </div>
              </dl>
              {refund === 'hecha' ? (
                <Alert kind="ok" title={`Devuelto ${money}${returned ? ` el ${dayMonth(returned.createdAt, tournament.timezone)}` : ''}`}>
                  {''}
                </Alert>
              ) : refund === 'pendiente' ? (
                <Alert kind="warn" icon="clock" title={`Devolución pendiente: el organizador te devolverá ${money}`}>
                  {''}
                </Alert>
              ) : null}
              {blocked ? null : <p class="reg-why">Si cambian tus planes, puedes inscribirte otra vez mientras queden cupos.</p>}
              {again}
            </section>
          ) : null}
          <section class="pt-card">
            <h2 class="pt-h2">Lo que pasó</h2>
            <Steps steps={history(registration, events, tournament, dates)} />
          </section>
        </div>
        <div class="reg-col">
          <section class="pt-card">
            <h2 class="pt-h2">{registration.source === 'manual' ? 'Lo que registró el organizador' : 'Lo que enviaste'}</h2>
            <SentData registration={registration} timeZone={tournament.timezone} />
            {proofId ? (
              <>
                {observed ? <h3 class="reg-prev">Captura anterior</h3> : null}
                <a class="reg-shot" href={`/cuenta/capturas/${id}/${proofId}`}>
                  <img src={`/cuenta/capturas/${id}/${proofId}`} alt="Captura de tu pago" />
                </a>
              </>
            ) : null}
          </section>
        </div>
      </div>
    </PanelPage>
  );
};

