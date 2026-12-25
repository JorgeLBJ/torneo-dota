import type { FC } from 'hono/jsx';
import type { MedalCutRow, MmrEntry, PlayerAccount, PlayerInvite, PoolPlayer, PoolRegion } from '../../db/repository.js';
import type { PlayerSummary } from '../../dota/players.js';
import { NAME_MAX, NOTES_MAX, medalForMmr, medalFromRankTier } from '../../domain/pool.js';
import type { RegistrationState } from '../../domain/registrations.js';
import type { Lookup, RecordErrors, RecordValues } from '../../services/player-admin.js';
import { Select } from './parts.js';
import {
  AccountTag,
  CheckTag,
  FieldError,
  MatchNote,
  MedalBadge,
  RegionFlag,
  RegionOptions,
  RegistrationPill,
  RoleChecks,
  invalid,
  num,
} from './player-parts.js';

/** The activation link right after it was made: the only time it can be read. */
export interface InviteShown {
  playerId: number;
  name: string;
  token: string;
  link: string;
  /** Where «Cerrar» goes back to. */
  back: string;
  from: 'lista' | 'ficha';
  email: string;
  result?: { ok: boolean; text: string } | undefined;
}

export const inviteText = (name: string, link: string): string =>
  `Hola, ${name}. Ya estás en la lista de jugadores de Torneos Dota. Crea tu cuenta para ver los torneos e inscribirte: ${link} (vale por 48 horas).`;

export const InviteDialog: FC<InviteShown> = ({ playerId, name, token, link, back, from, email, result }) => (
  <dialog class="confirm-modal wide" id="invite" open data-open-modal aria-labelledby="invite-title">
    <h2 id="invite-title">Invitar a {name}</h2>
    <p>Con este enlace crea su cuenta y entra como el mismo jugador. Vale por 48 horas.</p>
    <div class="dlg-field">
      <label class="wa-label" for="invite-link">
        Enlace de activación
      </label>
      <div class="copyline">
        <input id="invite-link" readonly value={link} />
        <button class="btn" type="button" data-copy="invite-link" data-copied="Enlace copiado">
          Copiar enlace
        </button>
      </div>
    </div>
    <span class="wa-label">Mensaje para pegar donde conversen</span>
    <p class="wa-msg" id="invite-msg">
      Hola, <span>{name}</span>
      {inviteText(name, link).slice(`Hola, ${name}`.length)}
    </p>
    <div class="actions dlg-field">
      <button class="btn" type="button" data-copy="invite-msg" data-copied="Mensaje copiado">
        Copiar mensaje
      </button>
    </div>
    <form method="post" action={`/admin/jugadores/${playerId}/invitar/correo`} class="dlg-field" novalidate>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="desde" value={from} />
      <label class="wa-label" for="invite-mail">
        Correo (opcional)
      </label>
      <div class="copyline">
        <input id="invite-mail" name="email" type="email" value={email} placeholder="nombre@correo.example" {...invalid('invite-mail', result && !result.ok ? result.text : undefined)} />
        <button class="btn" type="submit">
          Enviar invitación
        </button>
      </div>
      <span class={result && !result.ok ? 'err-text' : 'small muted'} id="invite-mail-error" role="status">
        {result?.text}
      </span>
    </form>
    <div class="actions">
      <a class="btn pri" href={back} data-confirm-cancel>
        Cerrar
      </a>
    </div>
  </dialog>
);

export interface EnrolRow {
  tournament: string;
  state: RegistrationState | undefined;
  amount: string;
  date: string;
  action: { label: string; href: string };
}

export interface RecordProps {
  player: PoolPlayer;
  values: RecordValues;
  errors: RecordErrors;
  regions: PoolRegion[];
  cuts: MedalCutRow[];
  lookup?: Lookup | undefined;
  /** What happened with «No es su cuenta». */
  rejected?: string | undefined;
  account: (PlayerAccount & { createdText: string; lastLoginText: string }) | undefined;
  invite: (PlayerInvite & { expiresText: string; expired: boolean }) | undefined;
  history: (MmrEntry & { dateText: string })[];
  enrol: EnrolRow[];
  /** A payment waiting for review; a request for a free tournament has no amount. */
  pending: { id: number; amount: string | null; tournament: string } | undefined;
  duplicate: { fresh: PoolPlayer; old: PoolPlayer } | undefined;
  /** Why it cannot be deleted; empty when it can. */
  reasons: string[];
  open?: 'correo' | undefined;
  mail: { value: string; error?: string | undefined };
  shown?: InviteShown | undefined;
}

const who = (player: PoolPlayer, entry: MmrEntry) => (entry.origin === 'player' ? `${player.name}, al crear su cuenta` : (entry.author ?? 'admin'));

const Says: FC<{ summary: PlayerSummary; mmr: string; cuts: MedalCutRow[] }> = ({ summary, mmr, cuts }) => (
  <>
    <span>
      Dota dice: <b>{summary.nick ?? 'sin apodo'}</b>
    </span>
    <MedalBadge medal={medalFromRankTier(summary.rankTier)} />
    <MatchNote mmr={/^\d+$/.test(mmr.trim()) ? Number(mmr) : null} rankTier={summary.rankTier} cuts={cuts} />
  </>
);

const ConsultButton: FC<{ action: string; form?: string }> = ({ action, form }) => (
  <button class="btn" type="submit" name="consultar" value="1" formmethod="get" formaction={action} formnovalidate form={form}>
    Consultar
  </button>
);

const DotaInput: FC<{ values: RecordValues; error: string | undefined; form?: string; id?: string }> = ({ values, error, form, id = 'accountId' }) => (
  <input id={id} name="accountId" value={values.accountId} inputmode="numeric" data-digits maxlength="10" placeholder="86745912" form={form} {...invalid(id, error)} />
);

/** For an account nobody has checked: what the player typed next to what Dota says. */
const Compare: FC<RecordProps> = ({ player, values, errors, cuts, lookup, rejected }) => (
  <section class="compare">
    <div>
      <h2>Lo que indicó al crear su cuenta</h2>
      <dl class="kv">
        <div>
          <dt>Correo</dt>
          <dd>
            {player.email} <EmailPill verified={player.emailVerified} />
          </dd>
        </div>
        <div>
          <dt>ID de Dota</dt>
          <dd>
            {player.accountId === null ? (
              <>
                <label class="sr-only" for="accountId">
                  ID de Dota
                </label>
                <DotaInput values={values} error={errors.accountId} form="ficha" />
              </>
            ) : (
              <>
                {player.accountId}
                <input type="hidden" name="accountId" value={values.accountId} form="ficha" />
              </>
            )}
            <FieldError id="accountId" error={errors.accountId} />
          </dd>
        </div>
        <div>
          <dt>MMR</dt>
          <dd class="mmr-line">
            <b class="num">{num(player.mmr)}</b>
            <MedalBadge medal={medalForMmr(player.mmr, cuts)} />
          </dd>
        </div>
      </dl>
    </div>
    <div>
      <h2>Lo que dice Dota</h2>
      {lookup && 'summary' in lookup ? (
        <div class="stack" role="status">
          <p class="nick">
            Dota dice: <b>{lookup.summary.nick ?? 'sin apodo'}</b>
          </p>
          <div>
            <MedalBadge medal={medalFromRankTier(lookup.summary.rankTier)} />
          </div>
          <div>
            <MatchNote mmr={/^\d+$/.test(values.mmr.trim()) ? Number(values.mmr) : null} rankTier={lookup.summary.rankTier} cuts={cuts} />
          </div>
          <p class="muted">¿Es su cuenta? Si lo es, revisa el MMR y corrobora. Dota solo publica la medalla.</p>
          <ConsultButton action={`/admin/jugadores/${player.id}`} form="ficha" />
        </div>
      ) : (
        <div class="stack">
          <p class="muted">Consulta el ID: mira si reconoces el apodo y si su medalla va con el MMR que indicó.</p>
          <ConsultButton action={`/admin/jugadores/${player.id}`} form="ficha" />
          {lookup ? (
            <p class="err-text" role="alert">
              {lookup.error}
            </p>
          ) : null}
          {rejected ? (
            <p class="muted" role="status">
              {rejected}
            </p>
          ) : null}
        </div>
      )}
    </div>
  </section>
);

const EmailPill: FC<{ verified: boolean }> = ({ verified }) =>
  verified ? <span class="pill ok">Verificado</span> : <span class="pill next">Por verificar</span>;

/** The competitive data: the form of the record, and of a new player. */
const DataForm: FC<{
  player?: PoolPlayer | undefined;
  values: RecordValues;
  errors: RecordErrors;
  regions: PoolRegion[];
  cuts: MedalCutRow[];
  lookup?: Lookup | undefined;
}> = ({ player, values, errors, regions, cuts, lookup }) => {
  const action = player ? `/admin/jugadores/${player.id}` : '/admin/jugadores';
  const unchecked = player?.account === 'con' && !player.checkedAt;
  const own = unchecked && player.mmrDeclared;
  const hasAccount = player?.account === 'con';
  return (
    <form id="ficha" method="post" action={action} class="card stack" novalidate>
      <div>
        <h2>Datos competitivos</h2>
        <p class="muted lead">Solo los cambia un administrador; el jugador no puede editarlos.</p>
      </div>
      <div class="fields">
        {unchecked ? null : (
          <div class="f">
            <label for="accountId">ID de Dota (amigo)</label>
            <span class="row-inline">
              <DotaInput values={values} error={errors.accountId} />
              <ConsultButton action={player ? action : '/admin/jugadores/nuevo'} />
            </span>
            <FieldError id="accountId" error={errors.accountId} />
          </div>
        )}
        <div class="f">
          <label for="name">{hasAccount ? 'Nombre en el torneo' : 'Nombre'}</label>
          <input id="name" name="name" value={values.name} maxlength={NAME_MAX} required {...invalid('name', errors.name)} />
          <FieldError id="name" error={errors.name} />
          {hasAccount ? <span class="small muted">Al registrarse es su apodo de Dota. Puedes cambiarlo.</span> : null}
        </div>
        {!unchecked && lookup ? (
          <div class={`flash full lookup ${'error' in lookup ? 'error' : 'ok'}`} role="status">
            {'error' in lookup ? lookup.error : <Says summary={lookup.summary} mmr={values.mmr} cuts={cuts} />}
          </div>
        ) : null}
        <div class={own ? 'todo full' : undefined}>
          <label class="f" for="mmr">
            MMR
          </label>
          <div class="mmr-line">
            <input id="mmr" name="mmr" value={values.mmr} inputmode="numeric" data-digits maxlength="5" placeholder="Ej. 3200" required {...invalid('mmr', errors.mmr)} />
            <MedalBadge medal={medalForMmr(/^\d+$/.test(values.mmr) ? Number(values.mmr) : null, cuts)} />
          </div>
          <FieldError id="mmr" error={errors.mmr} />
          {own ? (
            <p>
              <b>Indicado al crear la cuenta: {num(player.mmr)}.</b> Corrígelo si no va con su medalla en Dota.
            </p>
          ) : null}
        </div>
        <div class="f">
          <label for="region">Región</label>
          <Select id="region" name="region" {...invalid('region', errors.region)}>
            <RegionOptions regions={regions} value={values.region} />
          </Select>
          <FieldError id="region" error={errors.region} />
        </div>
        <div class="f full">
          <span>Roles</span>
          <RoleChecks roles={values.roles} label="Roles" full />
        </div>
        <div class="f full">
          <label for="notes">Nota</label>
          <textarea id="notes" name="notes" rows={2} maxlength={NOTES_MAX} placeholder="Contacto, disponibilidad, quién lo invitó…" {...invalid('notes', errors.notes)}>
            {values.notes}
          </textarea>
          <FieldError id="notes" error={errors.notes} />
        </div>
      </div>
      <div class="actions">
        {/* First submit button of the form, so Enter saves instead of consulting Dota. */}
        <button class="btn pri" type="submit" name="accion" value={unchecked ? 'corroborar' : 'guardar'}>
          {!player ? 'Añadir jugador' : unchecked ? 'Corroborar' : 'Guardar cambios'}
        </button>
        {unchecked && lookup && 'summary' in lookup ? (
          <button class="btn" type="submit" formaction={`${action}/rechazar-id`}>
            No es su cuenta
          </button>
        ) : null}
      </div>
    </form>
  );
};

const AccountBox: FC<RecordProps> = ({ player, account, invite }) => {
  const base = `/admin/jugadores/${player.id}`;
  const unchecked = !player.checkedAt;
  return (
    <section class="card stack account">
      <h2>Cuenta</h2>
      <dl class="kv">
        {account ? (
          <>
            {unchecked ? null : (
              <>
                <div>
                  <dt>Correo</dt>
                  <dd>
                    {account.email} <EmailPill verified={player.emailVerified} />
                  </dd>
                </div>
                <div>
                  <dt>ID de Dota</dt>
                  <dd>
                    {player.accountId} <CheckTag player={player} />
                  </dd>
                </div>
              </>
            )}
            <div>
              <dt>Registrado</dt>
              <dd>{account.createdText}</dd>
            </div>
            <div>
              <dt>Último ingreso</dt>
              <dd>{account.lastLoginText}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Cuenta</dt>
            <dd>{invite ? 'Invitado, aún sin usar el enlace' : 'Sin cuenta'}</dd>
          </div>
        )}
      </dl>
      {account ? (
        <>
          <div class="actions">
            <a class="btn" href={`${base}?abrir=correo`} data-confirm-open="email">
              Cambiar correo
            </a>
            {player.blocked ? (
              <form method="post" action={`${base}/desbloquear`}>
                <button class="btn" type="submit">
                  Desbloquear cuenta
                </button>
              </form>
            ) : (
              <form method="post" action={`${base}/bloquear`} id="block-form">
                <button class="btn danger" type="submit" data-confirm-open="block">
                  Bloquear cuenta
                </button>
                <dialog class="confirm-modal" id="block" aria-labelledby="block-title">
                  <h2 id="block-title">Bloquear la cuenta de {player.name}</h2>
                  <p>No podrá entrar hasta que la desbloquees. Sus datos y sus inscripciones no cambian.</p>
                  <div class="actions">
                    <button class="btn" type="button" data-confirm-cancel>
                      Cancelar
                    </button>
                    <button class="btn danger" type="submit">
                      Bloquear cuenta
                    </button>
                  </div>
                </dialog>
              </form>
            )}
          </div>
          <p class="muted small note-line">Si olvida su contraseña, la recupera con su correo.</p>
        </>
      ) : (
        <div class="stack">
          <p class="muted note-line">Está en la lista, pero todavía no puede entrar ni inscribirse desde la web.</p>
          {invite ? (
            <p class="muted small note-line">
              El enlace {invite.expired ? 'venció' : 'vence'} el {invite.expiresText}.
            </p>
          ) : null}
          <form method="post" action={`${base}/invitar`}>
            <button class="btn pri" type="submit">
              {invite ? 'Reenviar invitación' : 'Invitar a crear su cuenta'}
            </button>
          </form>
          {invite ? (
            <form method="post" action={`${base}/invitar/anular`}>
              <button class="btn" type="submit">
                Cancelar invitación
              </button>
            </form>
          ) : null}
        </div>
      )}
    </section>
  );
};

const History: FC<RecordProps> = ({ player, history, cuts }) => (
  <section class="card enrol">
    <h2>Historial de MMR</h2>
    {history.length === 0 ? (
      <p class="muted empty">Todavía no tiene MMR.</p>
    ) : (
      <table class="cards mmr-log">
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">MMR</th>
            <th scope="col">Medalla</th>
            <th scope="col">Quién</th>
          </tr>
        </thead>
        <tbody>
          {history.map((entry) => (
            <tr>
              <td data-label="Fecha">{entry.dateText}</td>
              <td data-label="MMR">
                <b>{num(entry.mmr)}</b>
              </td>
              <td data-label="Medalla">
                <MedalBadge medal={medalForMmr(entry.mmr, cuts)} />
              </td>
              <td data-label="Quién">{who(player, entry)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </section>
);

const Registrations: FC<{ rows: EnrolRow[] }> = ({ rows }) => (
  <section class="card enrol">
    <h2>Inscripciones</h2>
    {rows.length === 0 ? (
      <p class="muted empty">No tiene inscripciones y ningún torneo las está recibiendo.</p>
    ) : (
      <table class="cards">
        <thead>
          <tr>
            <th scope="col">Torneo</th>
            <th scope="col">Estado</th>
            <th scope="col" class="num">
              Monto
            </th>
            <th scope="col">Fecha</th>
            <th scope="col">
              <span class="sr-only">Pago</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr>
              <td data-label="Torneo">
                <b>{row.tournament}</b>
              </td>
              <td data-label="Estado">
                <RegistrationPill state={row.state} />
              </td>
              <td data-label="Monto" class="num">
                {row.amount}
              </td>
              <td data-label="Fecha" class="muted">
                {row.date}
              </td>
              <td data-label="Pago">
                <a class="btn sm ghost" href={row.action.href}>
                  {row.action.label}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </section>
);

const DangerZone: FC<RecordProps> = ({ player, reasons }) => {
  const hasAccount = player.account === 'con';
  return (
    <section class="card danger-zone pool-delete">
      <div>
        <h2>Eliminar jugador</h2>
        <p>
          {reasons.length
            ? `No se puede eliminar a ${player.name} porque ${reasons.join(', y ')}.${
                !hasAccount ? '' : player.blocked ? ' Su cuenta ya está bloqueada.' : ' Si no quieres que entre, bloquea su cuenta: sus datos y sus inscripciones no cambian.'
              }`
            : `${player.name} no tiene pagos ni equipo. Se borran sus datos${hasAccount ? ', sus roles y su cuenta' : ' y sus roles'}.`}
        </p>
      </div>
      {reasons.length === 0 ? (
        <details>
          <summary class="btn danger">Eliminar a {player.name}</summary>
          <form method="post" action={`/admin/jugadores/${player.id}/eliminar`}>
            <p class="err-text">No se puede deshacer.</p>
            <button class="btn danger" type="submit">
              Sí, eliminar del todo
            </button>
          </form>
        </details>
      ) : hasAccount && !player.blocked ? (
        <button class="btn danger" type="submit" form="block-form" data-confirm-open="block">
          Bloquear cuenta
        </button>
      ) : null}
    </section>
  );
};

export const RecordView: FC<RecordProps> = (props) => {
  const { player, values, errors, account, pending, duplicate, mail, open, shown } = props;
  const unchecked = player.account === 'con' && !player.checkedAt;
  return (
    <>
      <div class="head">
        <div>
          <div class="crumb">
            <a href="/admin/jugadores">Jugadores</a> <span aria-hidden="true">/</span> <span>Ficha</span>
          </div>
          <h1>{player.name}</h1>
          <div class="who-line">
            <AccountTag account={player.account} /> <RegionFlag code={player.region} />
          </div>
        </div>
        <div class="actions">
          <a class="btn" href="/admin/jugadores">
            Volver a Jugadores
          </a>
        </div>
      </div>

      {unchecked && pending ? (
        <div class="note alert-line" role="status">
          <span>
            {pending.amount === null ? (
              `Su solicitud para ${pending.tournament} está por revisar.`
            ) : (
              <>
                Su pago de <b>{pending.amount}</b> por {pending.tournament} está por revisar.
              </>
            )}
          </span>
          <a class="btn sm" href={`/admin/pagos/${pending.id}`}>
            {pending.amount === null ? 'Revisar solicitud' : 'Revisar pago'}
          </a>
        </div>
      ) : null}
      {duplicate ? (
        <div class="note alert-line" role="status">
          <span>
            <b>{duplicate.fresh.name}</b> se registró hace poco y podría ser esta misma persona.
          </span>
          <a class="btn sm" href={`/admin/jugadores/unir?cuenta=${duplicate.fresh.id}&con=${duplicate.old.id}`}>
            Comparar
          </a>
        </div>
      ) : null}
      {player.blocked ? (
        <div class="note alert-line" role="status">
          <span>
            <b>Cuenta bloqueada.</b> {player.name} no puede entrar hasta que la desbloquees. Sus inscripciones no cambian.
          </span>
        </div>
      ) : null}

      {unchecked ? <Compare {...props} /> : null}

      <div class="ficha">
        <DataForm {...props} />
        <AccountBox {...props} />
      </div>
      <History {...props} />
      <Registrations rows={props.enrol} />
      <DangerZone {...props} />

      {account ? (
        <dialog class="confirm-modal wide" id="email" open={open === 'correo'} data-open-modal={open === 'correo' ? '' : undefined} aria-labelledby="email-title">
          <h2 id="email-title">Cambiar el correo de {player.name}</h2>
          <p>
            Úsalo si perdió el acceso a <b>{account.email}</b>. El correo nuevo se aplica al guardar y queda como «Por verificar»: {player.name} lo verifica con un
            código la próxima vez que entre.
          </p>
          <form method="post" action={`/admin/jugadores/${player.id}/correo`} novalidate>
            <div class="dlg-field">
              <label class="wa-label" for="new-mail">
                Correo nuevo
              </label>
              <input id="new-mail" name="email" type="email" value={mail.value} placeholder="nombre@correo.example" required {...invalid('new-mail', mail.error)} />
              <FieldError id="new-mail" error={mail.error} />
            </div>
            <div class="actions">
              <a class="btn" href={`/admin/jugadores/${player.id}`} data-confirm-cancel>
                Cerrar
              </a>
              <button class="btn pri" type="submit">
                Cambiar correo
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
      {shown ? <InviteDialog {...shown} /> : null}
    </>
  );
};

export const NewPlayerView: FC<{ values: RecordValues; errors: RecordErrors; regions: PoolRegion[]; cuts: MedalCutRow[]; lookup?: Lookup | undefined }> = (props) => (
  <>
    <div class="head">
      <div>
        <div class="crumb">
          <a href="/admin/jugadores">Jugadores</a> <span aria-hidden="true">/</span> <span>Nuevo</span>
        </div>
        <h1>Nuevo jugador</h1>
        <p class="sub">Consulta el ID de Dota primero: trae el apodo y la medalla, y evita duplicados.</p>
      </div>
      <div class="actions">
        <a class="btn" href="/admin/jugadores">
          Volver a Jugadores
        </a>
      </div>
    </div>
    <div class="new-player">
      <DataForm {...props} />
    </div>
  </>
);
