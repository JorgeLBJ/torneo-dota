import type { FC } from 'hono/jsx';
import type { PoolPlayer, RegistrationRow, Tournament } from '../../db/repository.js';
import { NOT_ARRIVED } from '../../domain/payment-review.js';
import { medalForMmr, medalFromRankTier, type MedalCut } from '../../domain/pool.js';
import { amountText, currencyOf, formatMoney, MESSAGE_MAX, METHOD_NAMES } from '../../domain/registrations.js';
import { FILTER_METHODS } from './payments.js';
import { PageHead, Select } from './parts.js';
import { AccountTag, MedalBadge, num, OwnMmr, StatePill } from './player-parts.js';

// Registering by hand: somebody who paid outside the web, or plays without paying.

export interface ManualValues {
  /** A player id, `new`, or '' while nobody is chosen. */
  player: string;
  kind: 'efectivo' | 'exonerado';
  method: string;
  amount: string;
  paidOn: string;
  note: string;
  reason: string;
  dota: string;
  name: string;
  mmr: string;
  /** Whether the money of the payment this one replaces arrived; '' until somebody answers. */
  arrived: string;
}

export type ManualErrors = Partial<Record<'player' | 'method' | 'amount' | 'paidOn' | 'proof' | 'note' | 'reason' | 'dota' | 'name' | 'mmr', string>>;

export interface ListedPlayer {
  player: PoolPlayer;
  /** Their registration that is not cancelled in this tournament. */
  live: RegistrationRow | undefined;
  /** They only have cancelled registrations here. */
  cancelled: boolean;
  regionLabel: string;
}

export interface ManualProps {
  /** The last thing that had happened to any registration: a payment that arrives later is never replaced unseen. */
  seen: number;
  tournaments: Tournament[];
  tournament: Tournament;
  players: ListedPlayer[];
  q: string;
  values: ManualValues;
  errors: ManualErrors;
  confirmed: number;
  today: string;
  cuts: MedalCut[];
  /** What «Consultar» got from Dota. */
  answer?: { nick: string | null; rankTier: number | null } | { problem: string } | undefined;
}

const replaces = (live: RegistrationRow | undefined): string =>
  live && live.state !== 'confirmado'
    ? `Su pago ${live.state === 'revision' ? 'por revisar' : 'observado'} de ${amountText(live)} (${METHOD_NAMES[live.method]}) se reemplaza por este.`
    : '';

/** The answer that comes marked when the replaced payment had money, or null when there is nothing to ask. */
const arrivedOf = (live: RegistrationRow | undefined): 'si' | 'no' | null =>
  live && live.state !== 'confirmado' && live.amount > 0 ? (live.state === 'observado' && NOT_ARRIVED.test(live.message ?? '') ? 'no' : 'si') : null;

const invalid = (errors: ManualErrors, field: keyof ManualErrors) =>
  errors[field] ? { 'aria-invalid': 'true' as const, 'aria-describedby': `${field}-error` } : {};

const Problem: FC<{ errors: ManualErrors; field: keyof ManualErrors }> = ({ errors, field }) =>
  errors[field] ? (
    <span class="err-text" id={`${field}-error`} role="alert">
      {errors[field]}
    </span>
  ) : null;

const Row: FC<{ item: ListedPlayer; checked: boolean; cuts: MedalCut[] }> = ({ item: { player, live, cancelled, regionLabel }, checked, cuts }) => {
  const inside = live?.state === 'confirmado';
  return (
    <li data-search={`${player.name} ${player.email ?? ''} ${player.accountId ?? ''}`}>
      <label>
        <input
          type="radio"
          name="player"
          value={String(player.id)}
          checked={checked && !inside}
          disabled={inside}
          data-name={player.name}
          data-replaces={replaces(live)}
          data-arrived={arrivedOf(live) ?? undefined}
        />
        <span>
          <b>{player.name}</b>
          <small>
            {player.email ? `${player.email}. ` : ''}
            {regionLabel}, {num(player.mmr)} MMR{cancelled ? '. Inscripción anulada' : ''}
          </small>
          <OwnMmr declared={player.mmrDeclared} />
        </span>
        <span class="tags">
          {live ? <StatePill state={live.state} /> : null}
          <AccountTag account={player.account} />
        </span>
      </label>
      <span hidden class="row-mmr">
        <MedalBadge medal={medalForMmr(player.mmr, cuts)} /> <span class="num">{num(player.mmr)} MMR</span>
        <OwnMmr declared={player.mmrDeclared} />
      </span>
    </li>
  );
};

export const ManualView: FC<ManualProps> = ({ seen, tournaments, tournament, players, q, values, errors, confirmed, today, cuts, answer }) => {
  const chosen = players.find((item) => String(item.player.id) === values.player && item.live?.state !== 'confirmado');
  const creating = values.player === 'new';
  const full = confirmed >= tournament.seats;
  const inscritos = `/admin/t/${tournament.id}/inscritos`;
  const replaced = chosen ? replaces(chosen.live) : '';
  const asks = chosen ? arrivedOf(chosen.live) : null;
  const arrived = values.arrived === 'no' || values.arrived === 'si' ? values.arrived : (asks ?? 'si');
  const name = creating ? values.name : (chosen?.player.name ?? '');
  const prices = `${formatMoney(tournament.feePen, 'PEN')} o ${formatMoney(tournament.feeEur, 'EUR')}`;
  return (
    <>
      <PageHead title="Inscribir a mano" sub="Para quien pagó fuera de la web o no tiene que pagar.">
        <a class="btn" href={inscritos}>
          Volver a Inscritos
        </a>
      </PageHead>

      <form id="manual-find" method="get" action="/admin/pagos/manual"></form>

      <form class="manual" method="post" action="/admin/pagos/manual" enctype="multipart/form-data" novalidate data-full={full ? '1' : undefined}>
        <input type="hidden" name="torneo" value={String(tournament.id)} />
        <input type="hidden" name="seen" value={String(seen)} />
        {/* Enter presses the first submit button of a form: without this one, it would be «Consultar». */}
        <button class="sr-only" type="submit" tabindex={-1} aria-hidden="true" />
        <div class="forms">
          <section class="card">
            <h2>Jugador</h2>
            <label class="f tournament">
              Torneo
              <Select name="torneo" form="manual-find" data-autosubmit>
                {tournaments.map((t) => (
                  <option value={String(t.id)} selected={t.id === tournament.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </label>
            <div class="copyline">
              <label class="sr-only" for="search">
                Buscar en el registro de jugadores
              </label>
              <input id="search" name="q" form="manual-find" type="search" value={q} placeholder="Buscar por nombre, correo o ID de Dota" autocomplete="off" />
              <button class="btn" type="submit" form="manual-find" data-filter-submit>
                Buscar
              </button>
              <input class="sr-only" type="radio" id="p-new" name="player" value="new" checked={creating} />
              <label class="btn" for="p-new">
                Nuevo jugador
              </label>
            </div>
            <ul class="results">
              {players.map((item) => (
                <Row item={item} checked={item === chosen} cuts={cuts} />
              ))}
              <li class="none" hidden={players.length > 0}>
                <p>Ningún jugador coincide con esa búsqueda. Créalo con «Nuevo jugador».</p>
              </li>
            </ul>
            <Problem errors={errors} field="player" />
            <p class="hint">También puedes elegir a quien tiene un pago por revisar u observado, por si te pagó en efectivo. Ese pago pendiente se reemplaza por este.</p>
            <div class="newp">
              <div class="f">
                <label for="new-dota">ID de Dota</label>
                <div class="copyline">
                  <input id="new-dota" name="dota" inputmode="numeric" maxlength={12} data-digits autocomplete="off" value={values.dota} {...invalid(errors, 'dota')} />
                  <button class="btn" type="submit" name="consultar" value="1" formmethod="get" formaction="/admin/pagos/manual">
                    Consultar
                  </button>
                </div>
                <Problem errors={errors} field="dota" />
              </div>
              <div>
                <label class="f">
                  Nombre en el torneo
                  <input name="name" autocomplete="off" maxlength={60} value={values.name} {...invalid(errors, 'name')} />
                </label>
                <Problem errors={errors} field="name" />
              </div>
              <div>
                <label class="f">
                  MMR
                  <input name="mmr" inputmode="numeric" maxlength={5} data-digits placeholder="Ej. 3200" value={values.mmr} {...invalid(errors, 'mmr')} />
                </label>
                <p class="small muted">Si no tiene, pon 0.</p>
                <Problem errors={errors} field="mmr" />
              </div>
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
                      <span class="muted">No publica el MMR, escríbelo tú.</span>
                    </>
                  )}
                </p>
              ) : null}
            </div>
          </section>

          <section class="card">
            <h2>Inscripción</h2>
            <fieldset class="opts pair-opts">
              <legend class="sr-only">Tipo de inscripción</legend>
              <label class="opt">
                <input type="radio" name="kind" value="efectivo" checked={values.kind === 'efectivo'} />
                <span>
                  <b>Pagó fuera de la web</b>
                  <small>En efectivo o directo a una de tus cuentas.</small>
                </span>
              </label>
              <label class="opt">
                <input type="radio" name="kind" value="exonerado" checked={values.kind === 'exonerado'} />
                <span>
                  <b>Exonerado</b>
                  <small>Juega sin pagar.</small>
                </span>
              </label>
            </fieldset>

            <div class="fields paid">
              <div>
                <label class="f">
                  Medio
                  <Select name="method" {...invalid(errors, 'method')}>
                    {[...FILTER_METHODS].reverse().map((method) => (
                      <option
                        value={method}
                        selected={method === values.method}
                        data-currency={currencyOf(method) === 'EUR' ? '€' : 'S/'}
                        data-fee={((currencyOf(method) === 'EUR' ? tournament.feeEur : tournament.feePen) / 100).toFixed(2)}
                      >
                        {METHOD_NAMES[method]}
                      </option>
                    ))}
                  </Select>
                </label>
                <Problem errors={errors} field="method" />
              </div>
              <div>
                <label class="f">
                  Monto recibido
                  <span class="money">
                    <span data-currency-mark>{currencyOf(values.method === 'bizum' || values.method === 'iban' ? values.method : 'efectivo') === 'EUR' ? '€' : 'S/'}</span>
                    <input name="amount" inputmode="decimal" value={values.amount} {...invalid(errors, 'amount')} />
                  </span>
                </label>
                <Problem errors={errors} field="amount" />
              </div>
              <div>
                <label class="f">
                  Fecha del pago
                  <input type="date" name="paidOn" value={values.paidOn} max={today} {...invalid(errors, 'paidOn')} />
                </label>
                <Problem errors={errors} field="paidOn" />
              </div>
              <div class="all">
                <label class="f">
                  Captura (opcional)
                  <input type="file" name="proof" accept="image/jpeg,image/png,image/webp" {...invalid(errors, 'proof')} />
                </label>
                <Problem errors={errors} field="proof" />
              </div>
              <div class="all">
                <label class="f">
                  Nota (opcional)
                  <textarea name="note" rows={2} maxlength={MESSAGE_MAX} placeholder="Ej. Me pagó en persona" {...invalid(errors, 'note')}>
                    {values.note}
                  </textarea>
                </label>
                <Problem errors={errors} field="note" />
              </div>
            </div>

            <div class="exempt">
              <label class="f">
                Motivo de la exoneración
                <textarea name="reason" rows={3} maxlength={MESSAGE_MAX} placeholder="Ej. Ganador del torneo anterior" {...invalid(errors, 'reason')}>
                  {values.reason}
                </textarea>
              </label>
              <Problem errors={errors} field="reason" />
            </div>
          </section>
        </div>

        <section class="card sum" aria-live="polite">
          <h2 data-sum="who">{creating ? name || 'Nuevo jugador' : name || 'Elige un jugador'}</h2>
          <div data-sum="data">
            {chosen ? (
              <>
                <MedalBadge medal={medalForMmr(chosen.player.mmr, cuts)} /> <span class="num">{num(chosen.player.mmr)} MMR</span>
                <OwnMmr declared={chosen.player.mmrDeclared} />
              </>
            ) : null}
          </div>
          <p class="muted">
            {tournament.name}, inscripción de {prices}.
          </p>
          <p class="result">
            {full
              ? `Entra directo como inscrito, por encima de los cupos: quedarán ${confirmed + 1} de ${tournament.seats}.`
              : `Entra directo como inscrito y ocupa el cupo ${confirmed + 1} de ${tournament.seats}.`}
          </p>
          {full ? (
            <p class="note">
              Los cupos están completos ({confirmed} de {tournament.seats}). Puedes inscribir de todas formas.
            </p>
          ) : null}
          <p class="note" data-sum="replaces" hidden={!replaced}>
            {replaced}
          </p>
          <fieldset class="opts" data-sum="arrived" hidden={!asks}>
            <legend>¿Llegó ese dinero?</legend>
            <label class="opt">
              <input type="radio" name="arrived" value="no" checked={arrived === 'no'} />
              <span>No recibí el dinero</span>
            </label>
            <label class="opt">
              <input type="radio" name="arrived" value="si" checked={arrived === 'si'} />
              <span>
                Sí llegó
                <small>Quedará como devolución pendiente.</small>
              </span>
            </label>
          </fieldset>
          <button class="btn pri" type="submit">
            {name ? `Inscribir a ${name}` : 'Inscribir jugador'}
          </button>
        </section>
      </form>
    </>
  );
};
