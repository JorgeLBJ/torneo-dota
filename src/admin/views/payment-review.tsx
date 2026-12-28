import type { Child, FC, PropsWithChildren } from 'hono/jsx';
import type { PoolRegion, RegistrationEvent, RegistrationEventKind, RegistrationRow } from '../../db/repository.js';
import { askingWarnings, correctionReasons, isPending, NOT_ARRIVED, suggestedReason } from '../../domain/payment-review.js';
import { POSITIONS, ROLES_MAX, medalForMmr, medalFromRankTier, mmrMark, mmrPending, mmrStory, type MedalCut } from '../../domain/pool.js';
import { amountText, formatMoney, isPayMethod, MESSAGE_MAX, METHOD_NAMES, seatsLeftText } from '../../domain/registrations.js';
import { shortDateTime, weekdayAndDay } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { Icon, MethodTag, type IconName } from '../../icons.js';
import { versionOf, type PaymentCase } from '../../services/registrations.js';
import { Select } from './parts.js';
import { BlockedTag, Drawn, MatchNote, MedalBadge, num, StatePill } from './player-parts.js';

// The review of one payment, and the pieces the inbox draws the same way.

/** `24 dic, 10:30`: the year is noise in a queue. */
export const when = (iso: string, timeZone: string): string => shortDateTime(iso, timeZone).replace(/ \d{4},/, ',');

export const proofUrl = (registrationId: number, proofId: number): string => `/admin/pagos/${registrationId}/captura/${proofId}`;

/** What the admin is told before deciding: whether the player will hear about it. */
export const told = (name: string, unreachable: string | null): string =>
  unreachable ? `${name} ${unreachable}: avísale tú.` : `${name} recibirá el aviso por correo.`;

export const Hidden: FC<{ values: Record<string, string> }> = ({ values }) => (
  <>
    {Object.entries(values).map(([name, value]) => (
      <input type="hidden" name={name} value={value} />
    ))}
  </>
);

/** What an admin still has to corroborate: a Dota ID is corroborated once, the MMR in every tournament. */
const toCheck = ({ dotaChecked }: RegistrationRow): string => (dotaChecked ? 'su MMR' : 'su ID de Dota y su MMR');

const Dialog: FC<PropsWithChildren<{ id: string; title: string; open?: boolean; wide?: boolean }>> = ({ id, title, open, wide, children }) => (
  <dialog id={id} class={`confirm-modal${wide ? ' wide' : ''}`} aria-labelledby={`${id}-title`} open={open}>
    <h2 id={`${id}-title`}>{title}</h2>
    {children}
  </dialog>
);

/** A link without JavaScript; with it, it only closes the dialog. */
const Cancel: FC<{ href: string; label?: string }> = ({ href, label = 'Cancelar' }) => (
  <a class="btn" href={href} data-confirm-cancel>
    {label}
  </a>
);

/**
 * «Confirmar inscripción». When something does not add up it asks first: with JavaScript in a dialog, without it the
 * server answers with the review and that same dialog open. `ack` carries the warnings the admin has read.
 */
export const ConfirmControl: FC<{
  review: PaymentCase;
  timeZone: string;
  unreachable: string | null;
  label?: string;
  cls?: string;
  open?: boolean;
}> = ({ review, timeZone, unreachable, label = 'Confirmar inscripción', cls = 'okay', open }) => {
  const { registration: r, tournament, reused, confirmed, warnings } = review;
  const asking = askingWarnings(warnings);
  const action = `/admin/pagos/${r.id}/confirmar`;
  const seen = versionOf(r);
  const id = `d-warn-${r.id}`;
  const onlyFull = asking.length === 1 && asking[0] === 'full';
  const lines: Record<(typeof warnings)[number], () => Child> = {
    full: () => `Ya no quedan cupos: ${confirmed} de ${tournament.seats} ocupados.`,
    reused: () => `La operación ${r.operation} ya está confirmada para ${reused?.playerName}.`,
    low: () => `Pagó ${amountText(r)} de ${formatMoney(r.fee, r.currency)}.`,
    stale: () => `Le pediste una corrección el ${when(r.decidedAt!, timeZone)} y no ha enviado otra captura.`,
    unchecked: () => `Falta corroborar ${toCheck(r)}. Puedes hacerlo después.`,
  };
  return (
    <>
      <form method="post" action={action}>
        <Hidden values={{ seen }} />
        <button class={`btn ${cls}`} type="submit" data-confirm-open={asking.length > 0 ? id : undefined}>
          {label}
        </button>
      </form>
      {asking.length > 0 ? (
        <Dialog id={id} title={onlyFull ? `¿Confirmar a ${r.playerName} sin cupos libres?` : `¿Confirmar a ${r.playerName} con avisos?`} open={open}>
          <ul>
            {warnings.map((warning) => (
              <li>{lines[warning]()}</li>
            ))}
          </ul>
          {warnings.includes('full') ? (
            <p>
              Quedarán {confirmed + 1} inscritos de {tournament.seats} cupos.
            </p>
          ) : null}
          <p>{told(r.playerName, unreachable)}</p>
          <form method="post" action={action} class="actions">
            <Hidden values={{ seen, ack: asking.join(',') }} />
            <Cancel href={`/admin/pagos/${r.id}`} label="Volver a revisar" />
            <button class="btn okay" type="submit">
              {onlyFull ? 'Confirmar de todas formas' : 'Confirmar inscripción'}
            </button>
          </form>
        </Dialog>
      ) : null}
    </>
  );
};

type CheckKind = '' | 'warn' | 'bad';
const CHECK_ICON: Record<CheckKind, IconName> = { '': 'check', warn: 'alert', bad: 'x' };

const Check: FC<PropsWithChildren<{ kind?: CheckKind; title: string }>> = ({ kind = '', title, children }) => (
  <li class={kind}>
    <span>
      <Icon name={CHECK_ICON[kind]} size={14} />
    </span>
    <span>
      {title}
      <small>{children}</small>
    </span>
  </li>
);

/** `tu cuenta BCP`, `tu Yape`: where the admin looks for the money. */
const accountName = (method: RegistrationRow['method']): string =>
  method === 'bcp' || method === 'iban' ? `tu cuenta ${METHOD_NAMES[method]}` : `tu ${METHOD_NAMES[method]}`;

/** What to compare before deciding. */
export const Checks: FC<{ review: PaymentCase; timeZone: string }> = ({ review, timeZone }) => {
  const { registration: r, tournament, player, reused, confirmed, warnings } = review;
  const paid = r.method !== 'gratis';
  const money = (cents: number) => formatMoney(cents, r.currency);
  const closes = tournament.registrationClosesAt;
  const closing = closes ? utcToZoned(closes, tournament.timezone) : null;
  const late = closes !== null && r.sentAt !== null && r.sentAt >= closes;
  const dota = player.accountId;
  return (
    <ul class="checks">
      {paid ? (
        warnings.includes('low') ? (
          <Check kind="bad" title="El monto no alcanza">
            Pagó {amountText(r)} de {money(r.fee)}. Faltan {money(r.fee - r.amount)}.
          </Check>
        ) : (
          <Check title={r.amount === r.fee ? 'El monto coincide' : 'El monto alcanza'}>
            {amountText(r)}, {r.amount === r.fee ? 'igual que la inscripción' : `la inscripción cuesta ${money(r.fee)}`}.
          </Check>
        )
      ) : null}
      {!paid ? null : warnings.includes('stale') ? (
        <Check kind="warn" title="Sin captura nueva">
          Pediste la corrección el {when(r.decidedAt!, timeZone)} y todavía no llega otra.
        </Check>
      ) : reused ? (
        <Check kind="bad" title="La operación ya fue usada">
          {r.operation} está confirmada para {reused.playerName} desde el {when(reused.decidedAt!, timeZone)}.
        </Check>
      ) : !r.operation ? (
        <Check kind="warn" title="Sin número de operación">
          Compara la fecha, el monto y el nombre con {accountName(r.method)}.
        </Check>
      ) : (
        <Check title="Operación sin usar">Ningún otro pago confirmado tiene este número.</Check>
      )}
      {paid && closing ? (
        <Check kind={late ? 'warn' : ''} title={late ? 'Enviado después del cierre' : 'Enviado antes del cierre'}>
          Las inscripciones {late ? 'cerraron' : 'cierran'} el {weekdayAndDay(closing.date)}, {closing.time}.
        </Check>
      ) : null}
      {r.dotaChecked ? (
        <Check title="ID de Dota corroborado">{dota === null ? 'Corroborado por el organizador.' : `Es el ${dota}.`}</Check>
      ) : (
        <Check kind="warn" title="ID de Dota por corroborar">
          {dota === null ? 'Todavía no tiene ID de Dota.' : `Es el ${dota}. Puedes confirmar y consultarlo después.`}
        </Check>
      )}
      {r.checked ? (
        <Check title="MMR corroborado">{num(r.mmr)} MMR.</Check>
      ) : (
        <Check kind="warn" title="MMR por corroborar">
          {mmrStory(r)}
        </Check>
      )}
      {warnings.includes('full') ? (
        <Check kind="bad" title="No quedan cupos">
          {confirmed} de {tournament.seats} ocupados.
        </Check>
      ) : (
        <Check title={seatsLeftText(tournament.seats - confirmed)}>
          {confirmed} de {tournament.seats} ocupados.
        </Check>
      )}
    </ul>
  );
};

export const CompareNote: FC<{ method: RegistrationRow['method']; holder: string | null }> = ({ method, holder }) =>
  isPayMethod(method) ? (
    <p class="note">
      Solo tú puedes comprobar que el dinero llegó. Revisa {accountName(method)}
      {holder ? ` (${holder})` : ''} antes de confirmar.{method === 'iban' ? ' Una transferencia puede tardar un día hábil en llegar.' : ''}
    </p>
  ) : null;

const EVENT_LABELS: Record<RegistrationEventKind, string> = {
  enviado: 'Enviado por el jugador',
  reenviado: 'Captura nueva del jugador',
  observado: 'Corrección pedida',
  recordatorio: 'Recordatorio enviado',
  confirmado: 'Confirmado',
  reabierto: 'Volvió a revisión',
  rechazado: 'Rechazado',
  anulado: 'Anulado',
  devuelto: 'Devolución hecha',
  por_devolver: 'Devolución pendiente',
};

const History: FC<{ events: RegistrationEvent[]; timeZone: string }> = ({ events, timeZone }) => (
  <section class="history" aria-label="Historial del pago">
    <h3>Historial</h3>
    <ol>
      {events.map((event) => (
        <li>
          <b>{EVENT_LABELS[event.kind]}</b>
          <small>
            {when(event.createdAt, timeZone)}
            {event.author ? `, por ${event.author}` : ''}
          </small>
          {event.message ? <p>{event.message}</p> : null}
        </li>
      ))}
    </ol>
  </section>
);

const Shot: FC<{ registration: RegistrationRow; caption?: string }> = ({ registration: r, caption }) => (
  <figure class="shot">
    {caption ? (
      <figcaption>
        <b>{r.playerName}</b>
        {caption}
      </figcaption>
    ) : null}
    <div class="turn">
      <img src={proofUrl(r.id, r.proofId!)} alt={`Captura del pago de ${r.playerName}`} />
    </div>
    <a class="btn sm" href={proofUrl(r.id, r.proofId!)} target="_blank" rel="noopener">
      <Icon name="zoom" size={15} /> Abrir la imagen
    </a>
  </figure>
);

/** The screenshot, or both when another confirmed payment has the same operation number. */
const Viewer: FC<{ review: PaymentCase; timeZone: string }> = ({ review: { registration: r, reused, earlier }, timeZone }) => (
  <section class="viewer" aria-label="Captura del pago">
    <div class="tools" data-tools hidden>
      <button class="btn sm" type="button" data-tool="out" aria-label="Alejar">
        −
      </button>
      <output aria-live="polite">100 %</output>
      <button class="btn sm" type="button" data-tool="in" aria-label="Acercar">
        +
      </button>
      <button class="btn sm" type="button" data-tool="rotate">
        Girar
      </button>
    </div>
    <div class="stage" tabindex={0}>
      {r.proofId === null ? (
        <p class="no-shot">Sin captura{r.method === 'exonerado' ? ': está exonerado.' : r.method === 'efectivo' ? ': pagó en efectivo.' : '.'}</p>
      ) : reused?.proofId != null ? (
        <>
          <Shot registration={r} caption={`Por revisar, enviado el ${when(r.sentAt!, timeZone)}`} />
          <Shot registration={reused} caption={`Ya confirmado el ${when(reused.decidedAt!, timeZone)}`} />
        </>
      ) : (
        <Shot registration={r} />
      )}
    </div>
    {earlier.length > 0 ? (
      <p class="earlier">
        {earlier.length === 1 ? 'Captura anterior:' : 'Capturas anteriores:'}
        {earlier.map((proof) => (
          <a href={proofUrl(r.id, proof.id)} target="_blank" rel="noopener">
            {when(proof.createdAt, timeZone)}
          </a>
        ))}
      </p>
    ) : null}
  </section>
);

export interface CorroborateValues {
  dota: string;
  mmr: string;
  region: string;
  roles: number[];
}

export interface CorroborateBox {
  values: CorroborateValues;
  regions: PoolRegion[];
  cuts: MedalCut[];
  /** What «Consultar» got from Dota. */
  answer?: { nick: string | null; rankTier: number | null } | { problem: string };
  error?: { field: 'dota' | 'mmr' | 'roles'; text: string };
}

const Corroborate: FC<{ review: PaymentCase; box: CorroborateBox }> = ({ review: { registration: r, player }, box }) => {
  const { values, regions, cuts, answer, error } = box;
  const invalid = (field: 'dota' | 'mmr') => (error?.field === field ? { 'aria-invalid': 'true' as const, 'aria-describedby': `${field}-error` } : {});
  const problem = (field: 'dota' | 'mmr' | 'roles') =>
    error?.field === field ? (
      <span class="err-text" id={`${field}-error`} role="alert">
        {error.text}
      </span>
    ) : null;
  const mmr = /^\d+$/.test(values.mmr) ? Number(values.mmr) : null;
  return (
    <form class="mmr-box" method="post" action={`/admin/pagos/${r.id}/corroborar`} novalidate>
      <Hidden values={{ seen: versionOf(r) }} />
      <Drawn player={player} />
      <h3>Corroborar {toCheck(r)}</h3>
      <p>{r.dotaChecked ? 'El jugador lo indica en cada inscripción.' : 'Los indicó el jugador.'} Consulta el ID y corrige lo que haga falta.</p>
      <label class="f" for="dota">
        ID de Dota
      </label>
      <div class="copyline">
        <input id="dota" name="dota" inputmode="numeric" maxlength={12} data-digits value={values.dota} {...invalid('dota')} />
        <button class="btn" type="submit" name="consultar" value="1" formmethod="get" formaction={`/admin/pagos/${r.id}`}>
          Consultar
        </button>
      </div>
      {problem('dota')}
      {answer ? (
        <p class="said" role="status">
          {'problem' in answer ? (
            answer.problem
          ) : (
            <>
              <span>
                Dota dice: <b>{answer.nick ?? 'sin apodo'}</b>
              </span>
              <MedalBadge medal={medalFromRankTier(answer.rankTier)} />
              <MatchNote mmr={mmr} rankTier={answer.rankTier} cuts={cuts} />
            </>
          )}
        </p>
      ) : null}
      <div class="mmr-row">
        <label class="f">
          MMR
          <input name="mmr" inputmode="numeric" maxlength={5} data-digits value={values.mmr} {...invalid('mmr')} />
        </label>
        <MedalBadge medal={medalForMmr(mmr, cuts)} />
      </div>
      {problem('mmr')}
      {mmrPending(r) ? <small class="mmr-own">{mmrStory(r)}</small> : null}
      <label class="f">
        Región
        <Select name="region">
          <option value="">Sin región</option>
          {regions.map((region) => (
            <option value={region.code} selected={region.code === values.region}>
              {region.code} · {region.label}
            </option>
          ))}
        </Select>
      </label>
      <fieldset data-max-checked={ROLES_MAX} aria-describedby={error?.field === 'roles' ? 'roles-error' : undefined}>
        <legend>Roles</legend>
        <div class="pool-checks">
          {POSITIONS.map(({ position, label }) => (
            <label class="pool-check">
              <input type="checkbox" name="roles" value={String(position)} checked={values.roles.includes(position)} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {problem('roles')}
      <button class="btn pri" type="submit">
        Corroborar
      </button>
      <p>
        Puedes confirmar a {r.playerName} sin corroborar: mientras tanto cuenta con {num(r.mmr)} MMR, marcado como «{r.mmrDeclared ? mmrMark(r) : 'Por corroborar'}».
      </p>
    </form>
  );
};

export type OpenDialog = 'observar' | 'rechazar' | 'anular' | 'confirmar';

export interface DialogState {
  open?: OpenDialog | undefined;
  /** Why the open dialog was not accepted, and what had been typed and chosen in it. */
  error?: string;
  typed?: string;
  reason?: number;
  arrived?: boolean;
  /** The admin chose it, instead of leaving what the page guessed. */
  answered?: boolean;
  refunded?: boolean;
}

const FieldError: FC<{ id: string; error: string | undefined }> = ({ id, error }) =>
  error ? (
    <p class="err-text" id={id} role="alert">
      {error}
    </p>
  ) : null;

const invalidBy = (id: string, error: string | undefined) => (error ? { 'aria-invalid': 'true' as const, 'aria-describedby': id } : {});

const ObserveDialog: FC<{ review: PaymentCase; unreachable: string | null; dialog: DialogState }> = ({ review, unreachable, dialog }) => {
  const { registration: r, warnings } = review;
  const reasons = correctionReasons(r);
  const suggested = suggestedReason(warnings);
  const mine = dialog.open === 'observar';
  const chosen = mine && dialog.reason !== undefined && reasons[dialog.reason] ? dialog.reason : suggested;
  const error = mine ? dialog.error : undefined;
  return (
    <Dialog id="d-observar" title={`Pedir corrección a ${r.playerName}`} open={mine} wide>
      <form method="post" action={`/admin/pagos/${r.id}/observar`} novalidate>
        <Hidden values={{ seen: versionOf(r), suggested: String(suggested) }} />
        <fieldset class="opts">
          <legend>Motivo</legend>
          {reasons.map((reason, index) => (
            <label class="opt">
              <input type="radio" name="reason" value={String(index)} checked={index === chosen} data-message={reason.message} />
              <span>{reason.label}</span>
            </label>
          ))}
        </fieldset>
        <label class="f">
          Mensaje que leerá {r.playerName}
          <textarea name="message" rows={3} maxlength={MESSAGE_MAX} placeholder="Explica qué debe corregir" {...invalidBy('msg-error', error)}>
            {mine && dialog.typed !== undefined ? dialog.typed : reasons[suggested]!.message}
          </textarea>
        </label>
        <FieldError id="msg-error" error={error} />
        <p>El mensaje queda en su panel. {told(r.playerName, unreachable)}</p>
        <div class="actions">
          <Cancel href={`/admin/pagos/${r.id}`} />
          <button class="btn pri" type="submit">
            Pedir corrección
          </button>
        </div>
      </form>
    </Dialog>
  );
};

const RefundTick: FC<{ amount: string; checked: boolean }> = ({ amount, checked }) => (
  <label class="tick">
    <input type="checkbox" name="refunded" value="1" checked={checked} />
    Ya devolví {amount}
  </label>
);

const RejectDialog: FC<{ review: PaymentCase; unreachable: string | null; dialog: DialogState }> = ({ review, unreachable, dialog }) => {
  const { registration: r, warnings, tournament } = review;
  const free = r.method === 'gratis';
  const mine = dialog.open === 'rechazar';
  const error = mine ? dialog.error : undefined;
  const reason = mine && dialog.typed !== undefined ? dialog.typed : warnings.includes('full') ? `Ya no quedan cupos en ${tournament.name}.` : '';
  const guess = NOT_ARRIVED.test(reason || (r.state === 'observado' ? (r.message ?? '') : ''));
  const missed = mine && dialog.arrived !== undefined ? !dialog.arrived : guess;
  const answered = missed !== guess || (mine && dialog.answered === true);
  return (
    <Dialog id="d-rechazar" title={`Rechazar ${free ? 'la solicitud' : 'el pago'} de ${r.playerName}`} open={mine} wide>
      <form method="post" action={`/admin/pagos/${r.id}/rechazar`} novalidate>
        <Hidden values={{ seen: versionOf(r) }} />
        <label class="f">
          Motivo que leerá {r.playerName}
          <textarea
            name="reason"
            rows={3}
            maxlength={MESSAGE_MAX}
            placeholder={free ? 'Ej. Este torneo es solo para jugadores invitados' : 'Ej. No encontramos tu pago en la cuenta'}
            {...invalidBy('why-error', error)}
          >
            {reason}
          </textarea>
        </label>
        <FieldError id="why-error" error={error} />
        {r.amount > 0 ? (
          <>
            <fieldset class="opts arrived" data-not-arrived={NOT_ARRIVED.source} data-answered={answered ? '' : undefined}>
              <input type="hidden" name="answered" value={answered ? '1' : ''} />
              <legend>¿Llegó el dinero?</legend>
              <label class="opt">
                <input type="radio" name="arrived" value="no" checked={missed} />
                <span>No recibí el dinero</span>
              </label>
              <label class="opt">
                <input type="radio" name="arrived" value="si" checked={!missed} />
                <span>Sí llegó</span>
              </label>
            </fieldset>
            <RefundTick amount={amountText(r)} checked={mine && dialog.refunded === true} />
          </>
        ) : null}
        <p>
          {told(r.playerName, unreachable)} Podrá inscribirse otra vez.
        </p>
        <div class="actions">
          <Cancel href={`/admin/pagos/${r.id}`} />
          <button class="btn danger" type="submit">
            {free ? 'Rechazar solicitud' : 'Rechazar pago'}
          </button>
        </div>
      </form>
    </Dialog>
  );
};

const CancelDialog: FC<{ review: PaymentCase; unreachable: string | null; dialog: DialogState; leaves: string }> = ({ review, unreachable, dialog, leaves }) => {
  const { registration: r, tournament, confirmed } = review;
  const mine = dialog.open === 'anular';
  const error = mine ? dialog.error : undefined;
  return (
    <Dialog id="d-anular" title={`Anular la inscripción de ${r.playerName}`} open={mine} wide>
      <p>Al anularla:</p>
      <ul class="consequences">
        <li>
          Se libera su cupo: quedarán {confirmed - 1} de {tournament.seats} ocupados.
        </li>
        <li>{leaves}</li>
        {r.amount > 0 ? <li>Si no marcas la devolución, queda como «Devolución pendiente» en Anulados.</li> : null}
        <li>Podrá inscribirse otra vez.</li>
      </ul>
      <p>{told(r.playerName, unreachable)}</p>
      <form method="post" action={`/admin/pagos/${r.id}/anular`} novalidate>
        <Hidden values={{ seen: versionOf(r) }} />
        <label class="f">
          Motivo
          <textarea name="reason" rows={3} maxlength={MESSAGE_MAX} placeholder="Ej. No podrá jugar en esas fechas" {...invalidBy('cancel-error', error)}>
            {mine ? dialog.typed : ''}
          </textarea>
        </label>
        <FieldError id="cancel-error" error={error} />
        {r.amount > 0 ? <RefundTick amount={amountText(r)} checked={mine && dialog.refunded === true} /> : null}
        <div class="actions">
          <Cancel href={`/admin/pagos/${r.id}`} />
          <button class="btn danger" type="submit">
            Anular inscripción
          </button>
        </div>
      </form>
    </Dialog>
  );
};

export const Trigger: FC<{ id: number; dialog: OpenDialog; cls?: string; label: string }> = ({ id, dialog, cls = '', label }) => (
  <a class={`btn ${cls}`} href={`/admin/pagos/${id}?abrir=${dialog}`} data-confirm-open={`d-${dialog}`}>
    {label}
  </a>
);

export const RemindButton: FC<{ id: number; seen: string; sent: boolean; cls?: string; from?: 'lista' }> = ({ id, seen, sent, cls = '', from }) => (
  <form method="post" action={`/admin/pagos/${id}/recordatorio`}>
    <Hidden values={{ seen, ...(from ? { volver: from } : {}) }} />
    <button class={`btn ${cls}`} type="submit" disabled={sent}>
      {sent ? 'Recordatorio enviado' : 'Enviar recordatorio'}
    </button>
  </form>
);

export const RefundButton: FC<{ id: number; cls?: string; from?: 'lista' }> = ({ id, cls = '', from }) => (
  <form method="post" action={`/admin/pagos/${id}/devolucion`}>
    {from ? <Hidden values={{ volver: from }} /> : null}
    <button class={`btn pri ${cls}`} type="submit">
      Marcar como devuelto
    </button>
  </form>
);

export interface Done {
  registration: RegistrationRow;
  confirmed: number;
  seats: number;
  /** What happened with the email. */
  told: string;
}

/** Right after confirming: what happened, and the way back. */
export const DoneToast: FC<{ done: Done }> = ({ done: { registration: r, confirmed, seats, told: email } }) => (
  <div class="toast done" role="status">
    <Icon name="check" />
    <span>
      <b>{r.playerName}</b> quedó inscrito. Van {confirmed} de {seats}. {email}
      {r.checked ? null : (
        <>
          {' '}
          Todavía falta <a href={`/admin/jugadores/${r.playerId}`}>corroborar {toCheck(r)}</a>.
        </>
      )}
    </span>
    <form method="post" action={`/admin/pagos/${r.id}/deshacer`}>
      <Hidden values={{ seen: versionOf(r) }} />
      <button class="btn sm" type="submit">
        Deshacer
      </button>
    </form>
  </div>
);

const CRUMBS: Record<RegistrationRow['state'], string> = { revision: 'Por revisar', observado: 'Observados', confirmado: 'Confirmados', anulado: 'Anulados' };
const REFUNDS = { hecha: 'Devuelto.', pendiente: 'Devolución pendiente.', no: 'Sin devolución.' } as const;
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

export const ReviewView: FC<{
  review: PaymentCase;
  timeZone: string;
  unreachable: string | null;
  events: RegistrationEvent[];
  holder: string | null;
  /** The payments waiting in this tournament, oldest first. */
  queue: RegistrationRow[];
  /** What happens to the player's place in the tournament when cancelling. */
  leaves: string;
  reminded: boolean;
  dialog: DialogState;
  corroborate?: CorroborateBox | undefined;
  done?: Done | undefined;
}> = ({ review, timeZone, unreachable, events, holder, queue, leaves, reminded, dialog, corroborate, done }) => {
  const { registration: r, tournament, player, reused, warnings } = review;
  const free = r.method === 'gratis';
  const pending = isPending(r.state);
  const at = queue.findIndex((item) => item.id === r.id);
  const inbox = `/admin/pagos?estado=${r.state}&torneo=${tournament.id}`;
  const full = warnings.includes('full');
  const confirm = (label?: string, cls?: string) => (
    <ConfirmControl review={review} timeZone={timeZone} unreachable={unreachable} label={label} cls={cls} open={dialog.open === 'confirmar'} />
  );
  const reject = (cls: string) => <Trigger id={r.id} dialog="rechazar" cls={cls} label={free ? 'Rechazar solicitud' : 'Rechazar pago'} />;
  const observe = (cls: string) => <Trigger id={r.id} dialog="observar" cls={cls} label="Pedir corrección" />;
  const step = (other: RegistrationRow | undefined, label: string, side: 'left' | 'right') => (
    <a class="btn sm" href={other ? `/admin/pagos/${other.id}` : undefined} aria-disabled={other ? undefined : 'true'}>
      {side === 'left' ? <Icon name="left" size={15} /> : null}
      {label}
      {side === 'right' ? <Icon name="right" size={15} /> : null}
    </a>
  );

  return (
    <>
      {done ? <DoneToast done={done} /> : null}
      <div class="head">
        <div>
          <p class="crumb">
            <a href={inbox}>Pagos</a> <span aria-hidden="true">/</span> <span>{CRUMBS[r.state]}</span>
          </p>
          <div class="title">
            <h1>{r.playerName}</h1>
            <StatePill state={r.state} />
            <BlockedTag player={player} />
          </div>
          <p class="sub">
            {tournament.name}. {free ? 'Torneo sin costo. ' : ''}
            {r.sentAt ? `Enviado el ${when(r.sentAt, timeZone)}` : `Registrado el ${when(r.createdAt, timeZone)}`}.
          </p>
        </div>
        <nav class="pager" aria-label="Cola de pagos por revisar">
          {at >= 0 ? (
            <>
              {step(queue[at - 1], 'Anterior', 'left')}
              <span>
                {at + 1} de {queue.length}
              </span>
              {step(queue[at + 1], 'Siguiente', 'right')}
            </>
          ) : (
            <a class="btn sm" href={inbox}>
              Volver a Pagos
            </a>
          )}
        </nav>
      </div>

      <div class={`work${free ? ' solo' : ''}`}>
        {free ? null : <Viewer review={review} timeZone={timeZone} />}
        <section class="card panel">
          {r.state === 'observado' ? (
            <figure class="message">
              <figcaption>Mensaje que recibió {r.playerName}</figcaption>
              <blockquote>{r.message}</blockquote>
              <small>Enviado el {when(r.decidedAt!, timeZone)}. Esperando una captura nueva.</small>
            </figure>
          ) : null}
          {pending && full ? (
            <p class="flash warn">
              Ya no quedan cupos.{r.amount > 0 ? ` Si rechazas el pago, devuélvele ${amountText(r)}.` : ''}
            </p>
          ) : null}
          {r.state === 'anulado' ? (
            <p class="flash">
              {r.outcome === 'rechazado' ? 'Rechazado' : 'Anulado'} el {when(r.decidedAt!, timeZone)}. {sentence(r.message ?? '')} {r.amount > 0 ? REFUNDS[r.refund] : ''}
            </p>
          ) : null}
          {r.state === 'confirmado' ? <p class="flash ok">Inscripción confirmada el {when(r.decidedAt!, timeZone)}.</p> : null}
          {reused ? <p class="flash error">Este número de operación ya confirmó la inscripción de {reused.playerName}. Compara las dos capturas.</p> : null}
          <dl class="kv">
            <div>
              <dt>Correo</dt>
              <dd>
                <a href={`mailto:${r.email}`}>{r.email}</a>
              </dd>
            </div>
            {free ? (
              <div>
                <dt>Inscripción</dt>
                <dd>Sin costo</dd>
              </div>
            ) : (
              <>
                <div>
                  <dt>Medio</dt>
                  <dd>
                    <MethodTag method={r.method} />
                  </dd>
                </div>
                <div>
                  <dt>Monto</dt>
                  <dd class="num">
                    <b>{amountText(r)}</b>
                  </dd>
                </div>
                <div>
                  <dt>N.º de operación</dt>
                  <dd class="num">{r.operation ?? '—'}</dd>
                </div>
              </>
            )}
            {r.paidOn ? (
              <div>
                <dt>Fecha del pago</dt>
                <dd>{when(`${r.paidOn}T12:00:00.000Z`, 'UTC').split(',')[0]}</dd>
              </div>
            ) : null}
            {r.note ? (
              <div>
                <dt>Nota</dt>
                <dd>{r.note}</dd>
              </div>
            ) : null}
            <div>
              <dt>Ficha</dt>
              <dd>
                <a href={`/admin/jugadores/${r.playerId}`}>Ver ficha del jugador</a>
              </dd>
            </div>
          </dl>
          {corroborate ? <Corroborate review={review} box={corroborate} /> : null}
          {pending ? <Checks review={review} timeZone={timeZone} /> : null}
          {pending ? <CompareNote method={r.method} holder={holder} /> : null}
          {pending && unreachable ? <p class="note">{told(r.playerName, unreachable)}</p> : null}
          <div class="decide">
            {pending && full && !free ? (
              <>
                {reject('pri')}
                {confirm('Confirmar de todas formas', '')}
              </>
            ) : r.state === 'revision' && reused ? (
              <>
                {observe('pri')}
                {confirm('Confirmar de todas formas', '')}
                {reject('quiet')}
              </>
            ) : r.state === 'revision' ? (
              <>
                {confirm()}
                {free ? null : observe('')}
                {reject('quiet')}
              </>
            ) : r.state === 'observado' ? (
              <>
                {confirm()}
                <RemindButton id={r.id} seen={versionOf(r)} sent={reminded} />
                {reject('quiet')}
              </>
            ) : r.state === 'confirmado' ? (
              <>
                <Trigger id={r.id} dialog="anular" cls="danger" label="Anular inscripción" />
                <a class="btn" href={`/admin/t/${tournament.id}/inscritos`}>
                  Ver inscritos
                </a>
              </>
            ) : r.refund === 'pendiente' ? (
              <RefundButton id={r.id} />
            ) : null}
          </div>
          <History events={events} timeZone={timeZone} />
        </section>
      </div>

      {r.state === 'revision' && !free ? <ObserveDialog review={review} unreachable={unreachable} dialog={dialog} /> : null}
      {pending ? <RejectDialog review={review} unreachable={unreachable} dialog={dialog} /> : null}
      {r.state === 'confirmado' ? <CancelDialog review={review} unreachable={unreachable} dialog={dialog} leaves={leaves} /> : null}
    </>
  );
};
