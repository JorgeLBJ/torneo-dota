import type { FC } from 'hono/jsx';
import type { PaymentMethod, RegistrationCounts, ScheduleDay, Tournament } from '../../db/repository.js';
import { FORMAT_INFO } from '../../domain/formats.js';
import { currencyOf, feeOf, isFree, METHOD_NAMES, moneyInput, PAY_MESSAGE_MAX, SEATS_MAX } from '../../domain/registrations.js';
import { MAX_STREAM_URL, type StreamView } from '../../domain/stream.js';
import { TIMEZONE_CHOICES, utcToZoned } from '../../format/timezone.js';
import { MethodIcon } from '../../icons.js';
import { chargeText, methodProblem, noPrice } from '../../services/registration-settings.js';
import { PageHead, Select } from './parts.js';
import type { TournamentCard } from '../../services/tournament-card.js';

export const PHASE_LABELS: Record<ScheduleDay['phase'], string> = {
  group: 'Grupos',
  semifinal: 'Semifinales',
  final: 'Final',
};

/** Calendar phases a tournament can use: double elimination stores its series as semifinals and its grand final as the final. */
const phaseChoices = (tournament: Tournament): [ScheduleDay['phase'], string][] =>
  tournament.format === 'double_elimination'
    ? [
        ['semifinal', 'Llaves'],
        ['final', 'Gran final'],
      ]
    : (Object.keys(PHASE_LABELS) as ScheduleDay['phase'][]).map((p) => [p, PHASE_LABELS[p]]);

/** `Lima` from `America/Lima`: which clock a time is written on. */
export const zoneName = (timeZone: string): string => timeZone.split('/').at(-1)!.replaceAll('_', ' ');

export const MethodsMissing: FC<{ text: string }> = ({ text }) => (
  <div class="note" role="alert">
    {text} <a href="/admin/medios-de-pago">Configurar medios de pago</a>
  </div>
);

/** The accepted methods of a tournament, each with what it charges or why players would not see it. */
export const MethodChoices: FC<{ accounts: PaymentMethod[]; chosen: readonly string[]; feePen: number; feeEur: number }> = ({ accounts, chosen, feePen, feeEur }) => (
  <fieldset class="opts" data-paid-only>
    <legend>
      Medios de pago que aceptas. Sus datos se editan en <a href="/admin/medios-de-pago">Medios de pago</a>.
    </legend>
    <div class="methods">
      {accounts.map((account) => {
        const { method } = account;
        const currency = currencyOf(method);
        const fee = feeOf({ feePen, feeEur }, currency);
        const problem = methodProblem(account, currency, fee);
        // A missing price is told by the charge line itself, which follows the price fields.
        const unusable = problem !== null && problem !== noPrice(currency);
        return (
          <label class="opt">
            <input type="checkbox" name="methods" value={method} checked={chosen.includes(method)} />
            <MethodIcon method={method} size={34} />
            <span>
              <b>{METHOD_NAMES[method]}</b>
              <small data-charge={currency} data-no-price={noPrice(currency)}>
                {chargeText(currency, fee)}
              </small>
              {unusable ? <small class="warn">{problem}</small> : null}
            </span>
          </label>
        );
      })}
    </div>
  </fieldset>
);

export interface SignupInfo {
  accounts: PaymentMethod[];
  counts: RegistrationCounts;
  /** The public page, where players start. */
  link: string;
  card: Pick<TournamentCard, 'status' | 'over'>;
  /** Open, with a price nobody can pay. */
  broken: boolean;
  /** The last save was refused for that reason. */
  refused: boolean;
}

const SignupState: FC<{ tournament: Tournament; signup: SignupInfo }> = ({ tournament, signup }) => {
  const { revision } = signup.counts;
  const { status, over } = signup.card;
  return (
    <>
      {signup.refused ? <MethodsMissing text="Falta un medio de pago listo para cobrar." /> : null}
      {signup.broken ? <MethodsMissing text="Ahora mismo nadie puede pagar: ningún medio de pago marcado está listo para cobrar." /> : null}
      {tournament.registration === 'cerrada' ? (
        <div class="flash warn" role="status">
          Las cerraste a mano: nadie nuevo puede inscribirse.{' '}
          {revision === 0 ? (
            'No hay pagos por revisar.'
          ) : (
            <>
              {revision === 1 ? 'El pago ya enviado se puede' : `Los ${revision} pagos ya enviados se pueden`} revisar en{' '}
              <a href={`/admin/pagos?estado=revision&torneo=${tournament.id}`}>Pagos</a>.
            </>
          )}
        </div>
      ) : null}
      {tournament.registration === 'abierta' && status !== 'abierta' ? (
        <div class="flash warn" role="status">
          {status === 'completa' ? 'Los cupos están completos: nadie más puede inscribirse.' : over ? 'El torneo ya terminó: nadie nuevo puede inscribirse.' : 'La fecha de cierre ya pasó: nadie nuevo puede inscribirse.'}
        </div>
      ) : null}
    </>
  );
};

const SignupCard: FC<{ tournament: Tournament; signup: SignupInfo }> = ({ tournament, signup }) => {
  const { registration, feePen, feeEur } = tournament;
  const open = registration === 'abierta';
  const closes = tournament.registrationClosesAt ? utcToZoned(tournament.registrationClosesAt, tournament.timezone) : null;
  const confirmed = signup.counts.confirmado;
  return (
    <section class="card pay-card" aria-labelledby="payTitle">
      <input type="hidden" name="signup" value="1" />
      <div class="pay-head">
        <h2 id="payTitle">Inscripciones y pago</h2>
        <label class="switch">
          <input type="checkbox" role="switch" name="open" checked={open} data-switch="signupState" />{' '}
          <span id="signupState" data-on="Inscripciones abiertas" data-off="Inscripciones cerradas">
            {open ? 'Inscripciones abiertas' : 'Inscripciones cerradas'}
          </span>
        </label>
      </div>
      <SignupState tournament={tournament} signup={signup} />
      <div class="note" data-free-only hidden={!isFree(tournament) || registration === 'sin'}>
        Sin costo: los jugadores se inscriben sin captura y tú confirmas a cada uno.
      </div>
      <div class="fields">
        <label class="f">
          Costo en soles (S/)
          <input name="fee" inputmode="decimal" value={moneyInput(feePen)} data-fee="PEN" />
          <span class="hint">Con 0 la inscripción es gratis.</span>
        </label>
        <label class="f">
          Costo en euros (€)
          <input name="fee_eur" inputmode="decimal" value={moneyInput(feeEur)} data-fee="EUR" />
          <span class="hint">Para quien paga con Bizum o IBAN.</span>
        </label>
        <label class="f">
          Cupos
          <input name="seats" type="number" min="1" max={SEATS_MAX} required value={String(tournament.seats)} />
          <span class="hint">{confirmed === 1 ? '1 ya inscrito.' : `${confirmed} ya inscritos.`}</span>
        </label>
        <div class="f" role="group" aria-labelledby="closesLabel">
          <span id="closesLabel">Cierre de inscripciones</span>
          <span class="pair-in">
            <input type="date" name="closes_date" value={closes?.date ?? ''} aria-label="Fecha de cierre" />
            <input type="time" name="closes_time" value={closes?.time ?? ''} aria-label="Hora de cierre" />
          </span>
          <span class="hint">Hora de {zoneName(tournament.timezone)}. Sin fecha no cierra sola; sin hora, a las 23:59.</span>
        </div>
      </div>
      <MethodChoices accounts={signup.accounts} chosen={tournament.payMethods} feePen={feePen} feeEur={feeEur} />
      <div class="share">
        <label class="f" data-paid-only>
          Mensaje para los jugadores
          <textarea name="message" rows={3} maxlength={PAY_MESSAGE_MAX}>
            {tournament.payMessage}
          </textarea>
          <span>Lo ven al momento de pagar. Máximo {PAY_MESSAGE_MAX} caracteres.</span>
        </label>
        <div class="f">
          <label class="f" for="signupLink">
            Enlace de inscripción
          </label>
          <div class="copyline">
            <input id="signupLink" readonly value={signup.link} />
            <button class="btn" type="button" data-copy={signup.link} hidden>
              <span>Copiar enlace</span>
            </button>
          </div>
          <span>
            {registration === 'abierta'
              ? 'Compártelo en el grupo de WhatsApp.'
              : registration === 'cerrada'
                ? 'Quien lo abra verá que las inscripciones están cerradas.'
                : 'Compártelo cuando abras las inscripciones.'}{' '}
            <a href={`/t/${tournament.slug}`} target="_blank" rel="noopener">
              Ver la página pública
            </a>
          </span>
        </div>
      </div>
    </section>
  );
};

export const ConfigView: FC<{ tournament: Tournament; days: ScheduleDay[]; stream: StreamView | null; signup: SignupInfo }> = ({ tournament, days, stream, signup }) => (
  <>
  <form method="post" action={`/admin/t/${tournament.id}/config`} class="stack">
    {/* First submit button = default action for the Enter key. */}
    <button type="submit" name="action" value="save" class="sr-only" tabindex={-1} aria-hidden="true">
      Guardar
    </button>
    <PageHead title="Configuración" sub="Datos del torneo, inscripciones y calendario.">
      <button class="btn pri" type="submit" name="action" value="save">
        Guardar
      </button>
    </PageHead>
    <div class="card general-card">
      <h2>General</h2>
      <div class="format-ro" style="grid-column:1 / -1">
        <span class="muted" style="font-size:12px">Formato</span>
        <b>{FORMAT_INFO[tournament.format].name}</b>
        <span class="muted" style="font-size:12px">
          {FORMAT_INFO[tournament.format].description} Se elige al crear el torneo y no se puede cambiar.
        </span>
      </div>
      <label class="f">
        Nombre
        <input name="name" value={tournament.name} required maxlength={80} />
      </label>
      <label class="f">
        URL pública (slug)
        <input name="slug" value={tournament.slug} required maxlength={60} />
      </label>
      <label class="f">
        Juego
        <input name="game" value={tournament.game} required maxlength={60} />
      </label>
      <label class="f">
        Zona horaria
        <Select name="timezone">
          {(TIMEZONE_CHOICES.includes(tournament.timezone) ? TIMEZONE_CHOICES : [tournament.timezone, ...TIMEZONE_CHOICES]).map((zone) => (
            <option value={zone} selected={zone === tournament.timezone}>
              {zone}
            </option>
          ))}
        </Select>
      </label>
      <p class="muted" style="margin:0;font-size:12px;grid-column:1 / -1">
        Las horas del calendario y de los partidos se escriben en esta zona. La web pública las muestra en la hora
        local de cada visitante. Cambiarla no mueve los partidos ya creados en el tiempo.
      </p>
      <p class="muted" style="margin:0;font-size:12px">
        {tournament.format === 'double_elimination' ? 'Partidas por serie y reglamento' : 'Puntos, desempates, playoffs y reglamento'} se editan en{' '}
        <a href={`/admin/t/${tournament.id}/reglas`}>Reglas</a>.
      </p>
    </div>
    <SignupCard tournament={tournament} signup={signup} />
    <div class="card stack cal-card">
      <h2>Calendario</h2>
      <div class="scroll-x">
        <table class="cal cards">
          <thead>
            <tr>
              <th>Fase</th>
              <th>Fecha</th>
              <th>Horarios</th>
              <th>Min. c/u</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {days.length === 0 ? (
              <tr>
                <td colspan={5} class="muted">
                  Sin días. Agrega los días de juego para repartir el fixture.
                </td>
              </tr>
            ) : null}
            {days.map((d, i) => (
              <tr>
                <td data-label="Fase">
                  <Select name="day_phase" aria-label="Fase">
                    {phaseChoices(tournament).map(([p, label]) => (
                      <option value={p} selected={p === d.phase}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </td>
                <td data-label="Fecha">
                  <input type="date" name="day_date" value={d.date} aria-label="Fecha" />
                </td>
                <td data-label="Horarios">
                  <input name="day_times" value={d.startTimes.join(', ')} placeholder="14:00, 15:00" aria-label="Horarios" />
                </td>
                <td data-label="Min. c/u">
                  <input
                    name="day_minutes"
                    value={String(d.slotMinutes)}
                    inputmode="numeric"
                    aria-label="Minutos por partido"
                  />
                </td>
                <td>
                  <button class="btn sm danger" type="submit" name="action" value={`remove:${i}`}>
                    Quitar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button class="btn sm" type="submit" name="action" value="add" style="justify-self:start">
        + Agregar día
      </button>
    </div>
  </form>
  <form class="card stack stream-card" method="post" action={`/admin/t/${tournament.id}/stream`}>
    <h2>Transmisión en vivo</h2>
    <p class="muted" style="margin:0;font-size:12px">
      Un enlace por torneo, que se muestra en la pestaña "En vivo" de la web. Acepta Kick, Twitch y YouTube.
    </p>
    <div class="stream-row">
      <label class="f">
        Enlace de la transmisión
        <input
          name="stream_url"
          type="text"
          value={tournament.streamUrl ?? ''}
          placeholder="https://kick.com/tu-canal"
          maxlength={MAX_STREAM_URL}
          autocomplete="off"
          spellcheck={false}
        />
      </label>
      <div class="actions">
        <button class="btn pri" type="submit" name="action" value="save">
          Guardar
        </button>
        {tournament.streamUrl !== null ? (
          <button class="btn danger" type="submit" name="action" value="clear" data-confirm-open="streamClearDialog">
            Quitar stream
          </button>
        ) : null}
      </div>
    </div>
    {stream ? (
      <div class="stream-preview">
        <p style="margin:0">
          Plataforma detectada: <b>{stream.label}</b> ·{' '}
          <a href={stream.openUrl} target="_blank" rel="noopener">
            Abrir en {stream.label}
          </a>
        </p>
        <div class="stream-frame">
          <iframe
            src={stream.embedUrl}
            title={`Vista previa de la transmisión en ${stream.label}`}
            allow="autoplay; fullscreen; picture-in-picture"
            allowfullscreen
            loading="lazy"
            referrerpolicy="strict-origin-when-cross-origin"
          ></iframe>
        </div>
      </div>
    ) : null}
    {tournament.streamUrl !== null && !stream ? (
      <div class="note" role="alert">
        El link guardado ya no es válido: ya no se muestra en la web. Corrígelo o quítalo.
      </div>
    ) : null}
    {tournament.streamUrl !== null ? (
      <dialog id="streamClearDialog" class="confirm-modal" aria-labelledby="streamClearTitle">
        <h2 id="streamClearTitle">¿Quitar la transmisión?</h2>
        <p>La pestaña "En vivo" de la web volverá a mostrar "Transmisión no disponible".</p>
        <div class="actions">
          <button class="btn" type="button" autofocus data-confirm-cancel>
            Cancelar
          </button>
          <button class="btn pri" type="submit" name="action" value="clear">
            Quitar stream
          </button>
        </div>
      </dialog>
    ) : null}
  </form>
  </>
);
