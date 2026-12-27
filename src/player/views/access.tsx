import type { Child, FC } from 'hono/jsx';
import { maskEmail } from '../../domain/accounts.js';
import { medalForMmr, medalLabel, MEDAL_ORDER, MMR_MAX, type MedalCut } from '../../domain/pool.js';
import type { EmailCode, PoolPlayer } from '../../db/repository.js';
import { Icon } from '../../icons.js';
import type { TournamentCard } from '../../services/tournament-card.js';
import type { Flash } from '../flash.js';
import { Alert, AuthPage, EMAIL_INPUT, Field, PasswordField } from './layout.js';

/** Every screen of this file sits beside the tournament the visitor came for. */
interface Common {
  card?: TournamentCard | undefined;
  flash?: Flash | undefined;
  /** Slug of the tournament chosen before signing in, carried from form to form. */
  torneo?: string;
}

const Carry: FC<{ torneo?: string | undefined; inscripcion?: string | undefined }> = ({ torneo, inscripcion }) => (
  <>
    {torneo ? <input type="hidden" name="torneo" value={torneo} /> : null}
    {inscripcion ? <input type="hidden" name="inscripcion" value={inscripcion} /> : null}
  </>
);
const withTournament = (path: string, torneo?: string) => (torneo ? `${path}?torneo=${torneo}` : path);
/** Where the visitor was going, on the way through another screen. */
export const withDestination = (path: string, torneo?: string, inscripcion?: string): string =>
  inscripcion ? `${path}?${torneo ? `torneo=${torneo}&` : ''}inscripcion=${inscripcion}` : withTournament(path, torneo);

const PASSWORD_HELP = 'Mínimo 8 caracteres.';
const DOTA_HELP = 'Obligatorio. En Dota 2 abre tu Perfil: es el número que está debajo de tu nombre.';
const NEW_PASSWORD = { minlength: 8, maxlength: 200, autocomplete: 'new-password', required: true };

export type SignupField = 'email' | 'dota' | 'nick' | 'mmr' | 'pass';
export type FieldErrors<T extends string> = Partial<Record<T, Child>>;
const LABELS: Record<SignupField, string> = { email: 'Correo', dota: 'ID de Dota', nick: 'Apodo en Dota', mmr: 'MMR', pass: 'Contraseña' };

/** What Dota answered about the ID, when it could not give a nickname. */
export type DotaProblem = 'missing' | 'down';

const DotaBox: FC<{ found: string; problem?: DotaProblem | undefined }> = ({ found, problem }) => (
  <div class={`dota-is${problem ? ' off' : ''}`} id="dota-is" role="status" data-found={found} hidden={!problem}>
    {problem ? (
      <>
        <span>{problem === 'down' ? 'Dota no responde ahora.' : 'Dota no encuentra ese ID.'}</span>
        <small>{problem === 'down' ? 'Escribe tu apodo y sigue. El organizador revisará tu ID después.' : 'Revisa el número. Si está bien, escribe tu apodo y sigue.'}</small>
      </>
    ) : null}
  </div>
);

const MmrField: FC<{ value?: string | undefined; error?: Child; cuts: readonly MedalCut[] }> = ({ value, error, cuts }) => (
  <Field
    id="mmr"
    label="MMR"
    error={error}
    help="Obligatorio. Si todavía no tienes, escribe 0. Después solo lo cambia el organizador."
    input={{ value, inputmode: 'numeric', maxlength: 6, autocomplete: 'off', required: true }}
  >
    <span
      class="mmr-medal"
      id="mmr-medal"
      role="status"
      hidden
      data-max={MMR_MAX}
      data-cuts={JSON.stringify(cuts.map((cut) => ({ from: cut.minMmr, tier: MEDAL_ORDER.indexOf(cut.medal) + 1, label: medalLabel(cut.medal, cut.star) })))}
    ></span>
  </Field>
);

const COUNT_WORDS = ['', 'un dato', '2 datos', '3 datos', '4 datos', '5 datos'];
/** The wrong fields of a form, each one a link to it. */
const WrongFields: FC<{ errors: FieldErrors<SignupField>; to: string }> = ({ errors, to }) => {
  const wrong = (Object.keys(LABELS) as SignupField[]).filter((id) => errors[id]);
  if (wrong.length === 0) return null;
  return (
    <div class="pt-alert bad summary" role="alert">
      <Icon name="alert" size={20} />
      <div>
        <b>
          Revisa {COUNT_WORDS[wrong.length]} para {to}
        </b>
        <ul>
          {wrong.map((id) => (
            <li>
              <a href={`#${id}`}>{LABELS[id]}</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export interface SignupValues {
  email: string;
  dota: string;
  nick: string;
  mmr: string;
}

/** `problem`: Dota gave no nickname, so the player writes it. */
export const SignupPage: FC<Common & { values?: Partial<SignupValues>; errors?: FieldErrors<SignupField>; problem?: DotaProblem | undefined; cuts: readonly MedalCut[]; alert?: string | undefined }> = ({
  card, flash, torneo, values = {}, errors = {}, problem, cuts, alert,
}) => (
  <AuthPage title="Crear cuenta" card={card} flash={flash}>
    <h1>Crea tu cuenta</h1>
    <p>
      ¿Ya tienes una? <a href={withTournament('/cuenta/entrar', torneo)}>Entrar</a>
    </p>
    {alert ? <Alert kind="error">{alert}</Alert> : null}
    {Object.keys(errors).length > 0 ? <WrongFields errors={errors} to="crear tu cuenta" /> : <p class="required">Son cuatro datos y todos son obligatorios.</p>}
    <form class="pt-form" method="post" action="/cuenta/crear" novalidate>
      <Carry torneo={torneo} />
      <Field id="email" label={LABELS.email} error={errors.email} help="Con él entras a tu cuenta. Te enviaremos un código para verificarlo." input={{ ...EMAIL_INPUT, value: values.email, autocomplete: 'username', required: true }} />
      <Field id="dota" label={LABELS.dota} error={errors.dota} help={DOTA_HELP} input={{ value: values.dota, inputmode: 'numeric', maxlength: 20, autocomplete: 'off', required: true }}>
        <DotaBox found="Así aparecerás en el torneo. Si no eres tú, revisa el número." problem={problem} />
      </Field>
      <div id="nick-field" hidden={!problem && !errors.nick}>
        {problem ? <input type="hidden" name="sin_apodo" value="1" /> : null}
        <Field id="nick" label={LABELS.nick} error={errors.nick} help="Con este nombre aparecerás en el torneo." input={{ value: values.nick, maxlength: 40, autocomplete: 'off' }} />
      </div>
      <MmrField value={values.mmr} error={errors.mmr} cuts={cuts} />
      <PasswordField id="pass" label={LABELS.pass} error={errors.pass} help={PASSWORD_HELP} input={NEW_PASSWORD} />
      <button type="submit" class="pt-btn pri block">
        Crear cuenta
      </button>
      <p class="note-line">Al crear tu cuenta aceptas que el organizador vea tu correo y las capturas de tus pagos. Él corrobora tu ID y tu MMR.</p>
    </form>
  </AuthPage>
);

/** Emails are switched off: nobody can prove an address, so there is nothing to fill in. */
export const NoMailPage: FC<Common & { title: string }> = ({ card, title }) => (
  <AuthPage title={title} card={card}>
    <h1>{title}</h1>
    <Alert kind="warn" title="Todavía no está disponible">
      Ahora mismo no podemos enviar correos, y hace falta uno para verificar el tuyo. Vuelve a intentarlo más tarde.
    </Alert>
    <div class="pt-actions">
      <a class="pt-btn block" href="/cuenta/entrar">
        Ya tengo cuenta, entrar
      </a>
    </div>
  </AuthPage>
);

/** That Dota ID is already in the registry. It is never linked by itself: the organizer gives the activation link. */
export const AlreadyRegisteredPage: FC<Common & { values: SignupValues; message: string; help: string | null }> = ({ card, torneo, values, message, help }) => (
  <AuthPage title="Crear cuenta" card={card}>
    <h1>Ese ID de Dota ya está registrado</h1>
    <p>Puede que ya hayas jugado un torneo con nosotros. No necesitas registrarte otra vez.</p>
    <div class="pt-actions">
      <a class="pt-btn pri block" href={withTournament('/cuenta/entrar', torneo)}>
        Entrar
      </a>
      <a class="pt-btn block" href={withTournament('/cuenta/recuperar', torneo)}>
        Recuperar mi contraseña
      </a>
    </div>
    <p>
      Si nunca creaste tu cuenta, pide al organizador tu enlace de activación.
      {help ? ' Este es el mensaje que se enviará:' : ''}
    </p>
    {help ? <p class="wa-msg">{message}</p> : null}
    <form class="pt-actions" method="post" action="/cuenta/crear" novalidate>
      {help ? (
        <a class="pt-btn block" href={help} target="_blank" rel="noopener">
          Escribir por WhatsApp
        </a>
      ) : null}
      <Carry torneo={torneo} />
      <input type="hidden" name="email" value={values.email} />
      <input type="hidden" name="mmr" value={values.mmr} />
      <button type="submit" class="pt-btn block" name="corregir" value="1">
        Corregir mi ID de Dota
      </button>
    </form>
  </AuthPage>
);

const CodeField: FC<{ error?: Child }> = ({ error }) => (
  <Field id="code" label="Código de verificación" error={error} input={{ class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true, autofocus: true }} />
);

/** «Enviar otro código», with the seconds left before it can be asked for. */
const Resend: FC<{ wait: number }> = ({ wait }) => (
  <>
    <p>¿No te llega? Revisa la carpeta de spam.</p>
    <form method="post" action="/cuenta/codigo/reenviar">
      <button type="submit" class="code-link" data-wait={wait}>
        Enviar otro código
      </button>
    </form>
    <p role="status" id="resend-status"></p>
  </>
);

export const CodePage: FC<Common & { pending: EmailCode; wait: number; error?: Child; emailError?: Child }> = ({ card, flash, pending, wait, error, emailError }) => (
  <AuthPage title="Verifica tu correo" card={card} flash={flash}>
    <h1>Verifica tu correo</h1>
    {pending.purpose === 'login' ? (
      <Alert kind="warn" title="Tu correo todavía no está verificado">
        Tu contraseña está bien. Para entrar, falta escribir el código.
      </Alert>
    ) : null}
    <p>
      Te enviamos un código de 6 dígitos a <b class="sent-to">{pending.purpose === 'login' ? maskEmail(pending.email) : pending.email}</b>. Vale por 10 minutos.
    </p>
    <form class="pt-form" method="post" action="/cuenta/codigo" novalidate>
      <CodeField error={error} />
      <button type="submit" class="pt-btn pri block">
        Verificar correo
      </button>
    </form>
    <div class="code-help">
      <Resend wait={wait} />
      {pending.purpose === 'login' ? null : pending.purpose === 'email' ? (
        <a class="code-link" href="/cuenta/ficha#email">
          Cambiar mi correo
        </a>
      ) : (
        <details class="change-mail" open={Boolean(emailError)}>
          <summary class="code-link">Cambiar mi correo</summary>
          <form class="pt-form" method="post" action="/cuenta/codigo/correo" novalidate>
            <Field id="email" label="Correo" error={emailError} input={{ ...EMAIL_INPUT, autocomplete: 'email', required: true }} />
            <button type="submit" class="pt-btn block">
              Enviar código
            </button>
          </form>
        </details>
      )}
    </div>
  </AuthPage>
);

/** `torneo` only when it takes registrations now. */
export const ReadyPage: FC<Common> = ({ card, torneo }) => (
  <AuthPage title="Tu cuenta está lista" card={card}>
    <span class="done-mark">
      <Icon name="check" size={30} />
    </span>
    <h1>Tu cuenta está lista</h1>
    <Alert kind="ok" title="Tu correo está verificado">
      El organizador todavía tiene que corroborar tu ID de Dota y tu MMR.{card?.status === 'abierta' ? ' Mientras tanto ya puedes inscribirte y pagar.' : ''}
    </Alert>
    <p>Todavía no estás inscrito en ningún torneo. Elige uno, paga y tu cupo se asegura cuando el organizador confirma el pago.</p>
    <div class="pt-actions">
      {torneo && card ? (
        <a class="pt-btn pri block" href={`/cuenta/torneos/${torneo}/inscribirme`}>
          Inscribirme en {card.tournament.name}
        </a>
      ) : null}
      <a class={`pt-btn block${torneo && card ? '' : ' pri'}`} href="/cuenta">
        Ver torneos abiertos
      </a>
    </div>
  </AuthPage>
);

/** What this browser left open, told to whoever is about to sign in. */
export interface HalfDone {
  /** A sign-up that is waiting for its code: until then that account does not exist. */
  code: boolean;
  /** An admin's session. */
  admin: boolean;
}

const HalfDoneNotice: FC<{ halfDone?: HalfDone | undefined }> = ({ halfDone }) =>
  halfDone?.code ? (
    <Alert kind="warn" title="Te falta escribir tu código">
      Te lo enviamos por correo para terminar de crear tu cuenta. <a href="/cuenta/codigo">Escribir el código</a>
    </Alert>
  ) : halfDone?.admin ? (
    <Alert kind="warn" icon="user" title="Estás dentro como administrador">
      Para entrar como jugador, usa tu correo. <a href="/admin">Volver a la administración</a>
    </Alert>
  ) : null;

/** The two ways on for somebody who wants to register; both keep the tournament. */
export const AskPage: FC<{ card: TournamentCard; flash?: Flash | undefined; torneo: string; halfDone: HalfDone }> = ({ card, flash, torneo, halfDone }) => (
  <AuthPage title="¿Ya tienes cuenta?" card={card} flash={flash}>
    <h1>¿Ya tienes cuenta?</h1>
    <p>La necesitas para inscribirte en {card.tournament.name}.</p>
    <HalfDoneNotice halfDone={halfDone} />
    <nav class="ask" aria-label="¿Ya tienes cuenta?">
      <a href={withTournament('/cuenta/entrar', torneo)}>
        <b>Sí, ya tengo cuenta</b>
        <small>Entra y sigue con tu inscripción.</small>
        <Icon name="right" size={22} />
      </a>
      <a href={withTournament('/cuenta/crear', torneo)}>
        <b>No, quiero crearla</b>
        <small>Con tu correo, tu ID de Dota y tu MMR.</small>
        <Icon name="right" size={22} />
      </a>
    </nav>
  </AuthPage>
);

export type LoginProblem = 'wrong' | 'wrongUser' | 'wait' | 'blocked';
const LOGIN_ALERTS: Record<LoginProblem, { title: string; text: string; icon: 'alert' | 'lock' }> = {
  wrong: { title: 'Datos incorrectos', text: 'Revisa tu correo y las mayúsculas de la contraseña.', icon: 'alert' },
  // Said of whatever was typed without «@», whether or not an admin has that username.
  wrongUser: { title: 'Datos incorrectos', text: 'Revisa tu usuario y las mayúsculas de la contraseña. Si juegas, entra con tu correo.', icon: 'alert' },
  wait: { title: 'Demasiados intentos', text: 'Espera unos minutos y vuelve a intentarlo.', icon: 'lock' },
  blocked: { title: 'Tu cuenta está bloqueada', text: 'Escribe al organizador si crees que es un error.', icon: 'lock' },
};

export const LoginPage: FC<Common & { halfDone?: HalfDone; inscripcion?: string; email?: string; problem?: LoginProblem; alert?: string; errors?: FieldErrors<'email' | 'pass'> }> = ({ card, flash, torneo, halfDone, inscripcion, email, problem, alert, errors = {} }) => (
  <AuthPage title="Entrar" card={card} flash={flash}>
    <h1>Entrar</h1>
    <HalfDoneNotice halfDone={halfDone} />
    {problem ? (
      <Alert kind="error" title={LOGIN_ALERTS[problem].title} icon={LOGIN_ALERTS[problem].icon}>
        {LOGIN_ALERTS[problem].text}
      </Alert>
    ) : null}
    {alert ? <Alert kind="error">{alert}</Alert> : null}
    <form class="pt-form" method="post" action="/cuenta/entrar" novalidate>
      <Carry torneo={torneo} inscripcion={inscripcion} />
      <Field
        id="email"
        label="Correo o usuario"
        error={errors.email}
        help="Si juegas, tu correo. Si administras los torneos, tu usuario."
        input={{ ...EMAIL_INPUT, type: 'text', inputmode: 'email', value: email, autocomplete: 'username', required: true }}
      />
      <PasswordField id="pass" label="Contraseña" error={errors.pass} input={{ autocomplete: 'current-password', maxlength: 200, required: true }} />
      <button type="submit" class="pt-btn pri block">
        Entrar
      </button>
    </form>
    <p>
      <a href={withDestination('/cuenta/recuperar', torneo, inscripcion)}>Olvidé mi contraseña</a>
    </p>
    <p>
      ¿No tienes cuenta? <a href={withTournament('/cuenta/crear', torneo)}>Crear cuenta</a>
    </p>
  </AuthPage>
);

export const ForgotPage: FC<Common & { inscripcion?: string; email?: string; error?: Child; alert?: string }> = ({ card, flash, torneo, inscripcion, email, error, alert }) => (
  <AuthPage title="Recupera tu contraseña" card={card} flash={flash}>
    <h1>Recupera tu contraseña</h1>
    {alert ? <Alert kind="error">{alert}</Alert> : null}
    <p>Te enviaremos un código para crear una contraseña nueva.</p>
    <form class="pt-form" method="post" action="/cuenta/recuperar" novalidate>
      <Carry torneo={torneo} inscripcion={inscripcion} />
      <Field id="email" label="Tu correo" error={error} input={{ ...EMAIL_INPUT, value: email, autocomplete: 'email', required: true }} />
      <button type="submit" class="pt-btn pri block">
        Enviar código
      </button>
      <a class="pt-btn block" href={withDestination('/cuenta/entrar', torneo, inscripcion)}>
        Volver a Entrar
      </a>
    </form>
    <p>Si administras los torneos, pide a otro administrador que te cree un usuario nuevo.</p>
  </AuthPage>
);

/** The same words whether or not the address has an account: this screen never tells which ones exist. */
export const ResetPage: FC<Common & { pending: EmailCode; wait: number; errors?: FieldErrors<'code' | 'pass'> }> = ({ card, flash, pending, wait, errors = {} }) => (
  <AuthPage title="Crea una contraseña nueva" card={card} flash={flash}>
    <h1>Crea una contraseña nueva</h1>
    <p>
      Si <b class="sent-to">{maskEmail(pending.email)}</b> tiene una cuenta, le enviamos un código de 6 dígitos. Vale por 10 minutos.
    </p>
    <form class="pt-form" method="post" action="/cuenta/restablecer" novalidate>
      <CodeField error={errors.code} />
      <PasswordField id="pass" label="Contraseña nueva" error={errors.pass} help={PASSWORD_HELP} input={NEW_PASSWORD} />
      <button type="submit" class="pt-btn pri block">
        Guardar contraseña nueva
      </button>
    </form>
    <div class="code-help">
      <Resend wait={wait} />
    </div>
  </AuthPage>
);

export type ActivationField = 'email' | 'dota' | 'mmr' | 'pass';
export const ActivatePage: FC<
  Common & { player: PoolPlayer; values?: Partial<Record<ActivationField, string>>; errors?: FieldErrors<ActivationField>; cuts: readonly MedalCut[]; alert?: string | undefined }
> = ({ card, player, values = {}, errors = {}, cuts, alert }) => {
  const medal = medalForMmr(player.mmr, cuts);
  return (
    <AuthPage title="Activar cuenta" card={card}>
      <h1>Hola, {player.name}</h1>
      <p>Ya estás en el registro de jugadores. Activa tu cuenta para inscribirte y pagar desde aquí.</p>
      {medal || player.region ? (
        <div class="known pv">
          <dl class="pt-kv">
            {medal ? (
              <div>
                <dt>Medalla</dt>
                <dd>
                  <span class="medal hi">
                    <img src={`/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal.medal) + 1}.png`} alt="" width="18" height="18" />
                    <span>{medal.label}</span>
                  </span>
                </dd>
              </div>
            ) : null}
            {player.region ? (
              <div>
                <dt>Región</dt>
                <dd>
                  <span class="flag">{player.region}</span>
                </dd>
              </div>
            ) : null}
          </dl>
          <p>Solo el organizador puede cambiar estos datos. Si algo no coincide, avísale.</p>
        </div>
      ) : null}
      {alert ? <Alert kind="error">{alert}</Alert> : null}
      {Object.keys(errors).length > 0 ? <WrongFields errors={errors} to="activar tu cuenta" /> : <p class="required">Son {player.mmr === null ? 'cuatro' : 'tres'} datos y todos son obligatorios.</p>}
      <form class="pt-form" method="post" novalidate>
        <Field id="email" label="Correo" error={errors.email} help="Con él entras a tu cuenta. Te enviaremos un código para verificarlo." input={{ ...EMAIL_INPUT, value: values.email, autocomplete: 'username', required: true }} />
        <Field id="dota" label="ID de Dota" error={errors.dota} help={DOTA_HELP} input={{ value: values.dota, inputmode: 'numeric', maxlength: 20, autocomplete: 'off', required: true }}>
          <DotaBox found="Si no eres tú, revisa el número." />
        </Field>
        {player.mmr === null ? <MmrField value={values.mmr} error={errors.mmr} cuts={cuts} /> : null}
        <PasswordField id="pass" label="Contraseña" error={errors.pass} help={PASSWORD_HELP} input={NEW_PASSWORD} />
        <button type="submit" class="pt-btn pri block">
          Activar mi cuenta
        </button>
        <p class="note-line">Al activar tu cuenta aceptas que el organizador vea tu correo y las capturas de tus pagos.</p>
      </form>
    </AuthPage>
  );
};

export const ExpiredInvitePage: FC<Common & { message: string; help: string | null }> = ({ card, message, help }) => (
  <AuthPage title="Este enlace ya no sirve" card={card}>
    <h1>Este enlace ya no sirve</h1>
    <p>Ya se usó o pasaron más de 48 horas desde que te lo enviaron. Pide uno nuevo al organizador.</p>
    {help ? (
      <>
        <p class="wa-label">Mensaje que se enviará</p>
        <p class="wa-msg">{message}</p>
      </>
    ) : null}
    <div class="pt-actions">
      {help ? (
        <a class="pt-btn pri block" href={help} target="_blank" rel="noopener">
          Escribir por WhatsApp
        </a>
      ) : null}
      <a class="pt-btn block" href="/cuenta/entrar">
        Ya tengo contraseña, entrar
      </a>
    </div>
  </AuthPage>
);
