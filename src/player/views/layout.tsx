import { raw } from 'hono/html';
import type { Child, FC, PropsWithChildren } from 'hono/jsx';
import { assetUrl } from '../../assets.js';
import { Icon, type IconName } from '../../icons.js';
import { medalLabel, MEDAL_ORDER, MMR_MAX, NO_ROLES, POSITIONS, ROLES_MAX, TOO_MANY_ROLES, type MedalCut, type MmrStanding } from '../../domain/pool.js';
import type { TournamentCard } from '../../services/tournament-card.js';
import type { SignedInPlayer } from '../context.js';
import type { Flash } from '../flash.js';

const FONTS =
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800;900&family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600;700&display=swap';

const PlayerDocument: FC<PropsWithChildren<{ title: string; scripts?: string[] }>> = ({ title, scripts = [], children }) => (
  <>
    {raw('<!doctype html>')}
    <html lang="es">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#07080a" />
        <meta name="robots" content="noindex" />
        <title>{title} · Torneos Dota</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link rel="stylesheet" href={FONTS} />
        <link rel="stylesheet" href={assetUrl('site.css')} />
        <link rel="stylesheet" href={assetUrl('portal.css')} />
      </head>
      <body>
        {children}
        {['portal.js', 'role-limit.js', ...scripts].map((script) => (
          <script src={assetUrl(script)} defer></script>
        ))}
      </body>
    </html>
  </>
);

const Brand: FC = () => (
  <a class="pt-brand" href="/">
    Torneos <em>Dota</em>
  </a>
);

const ALERT_ICON: Record<Flash['kind'], IconName> = { ok: 'check', error: 'alert', warn: 'alert' };

/** A boxed message; `title` goes in bold on its own line. */
export const Alert: FC<PropsWithChildren<{ kind: Flash['kind']; title?: string; icon?: IconName }>> = ({ kind, title, icon, children }) => (
  <div class={`pt-alert${kind === 'ok' ? ' ok' : kind === 'error' ? ' bad' : ''}`} role={kind === 'ok' ? 'status' : 'alert'}>
    <Icon name={icon ?? ALERT_ICON[kind]} size={20} />
    <p>
      {title ? <b>{title}</b> : null}
      {children}
    </p>
  </div>
);

/** Screens without a session: the tournament on one side, the form on the other. */
export const AuthPage: FC<PropsWithChildren<{ title: string; card?: TournamentCard | undefined; flash?: Flash | undefined }>> = ({ title, card, flash, children }) => (
  <PlayerDocument title={title}>
    <div class="pt-auth">
      <div class="pt-auth-art">
        <Brand />
        {card ? (
          <>
            <h2>{card.tournament.name}</h2>
            <p>
              {card.dates ? `Se juega el ${card.dates}. ` : ''}
              {card.price === 'Gratis' ? 'La inscripción es gratis' : `${card.price} por jugador`}
              {card.status === 'abierta' && card.closes ? `, inscripciones hasta el ${card.closes}` : ''}.
              {card.status === 'cerrada' ? ' Las inscripciones están cerradas.' : card.status === 'completa' ? ' Los cupos están completos.' : ''}
            </p>
          </>
        ) : (
          <>
            <h2>Torneos de Dota 2</h2>
            <p>Crea tu cuenta una vez y úsala para inscribirte en cada torneo.</p>
          </>
        )}
      </div>
      <main>
        {flash ? <Alert kind={flash.kind}>{flash.message}</Alert> : null}
        {children}
      </main>
    </div>
  </PlayerDocument>
);

export type PanelSection = 'panel' | 'pagos' | 'ficha';
const SECTIONS: { key: PanelSection; label: string; href: string; icon: IconName }[] = [
  { key: 'panel', label: 'Inicio', href: '/cuenta', icon: 'home' },
  { key: 'pagos', label: 'Mis pagos', href: '/cuenta/pagos', icon: 'card' },
  { key: 'ficha', label: 'Mi ficha', href: '/cuenta/ficha', icon: 'user' },
];

export interface PanelPageProps {
  title: string;
  active: PanelSection;
  player: SignedInPlayer;
  flash?: Flash | undefined;
  /** Narrow column, for lists and single forms. */
  slim?: boolean;
  /** Extra scripts under ./public. */
  scripts?: string[];
}

/** The shell of every signed-in screen. */
export const PanelPage: FC<PropsWithChildren<PanelPageProps>> = ({ title, active, player, flash, slim, scripts, children }) => (
  <PlayerDocument title={title} scripts={scripts}>
    <header class="pt-bar">
      <div class="pt-bar-in">
        <Brand />
        <nav class="pt-nav" aria-label="Tu cuenta">
          {SECTIONS.map(({ key, label, href, icon }) => (
            <a href={href} aria-current={key === active ? 'page' : undefined}>
              <Icon name={icon} size={20} />
              <span>{label}</span>
            </a>
          ))}
          {player.alsoAdmin ? (
            <a class="pt-admin" href="/admin">
              <Icon name="sliders" size={20} />
              <span>Administración</span>
            </a>
          ) : null}
        </nav>
        <div class="pt-me">
          <span title={player.name}>{player.name}</span>
          <form method="post" action="/cuenta/salir">
            <button type="submit" class="pt-out">
              <Icon name="exit" size={17} />
              <span>Salir</span>
            </button>
          </form>
        </div>
      </div>
    </header>
    <main class={`pt-main${slim ? ' slim' : ''}`}>
      {flash ? <Alert kind={flash.kind}>{flash.message}</Alert> : null}
      {children}
    </main>
  </PlayerDocument>
);

interface FieldProps {
  id: string;
  label: Child;
  error?: Child;
  help?: Child;
  /** Attributes of the input itself. */
  input?: Record<string, unknown>;
}

const describedBy = (id: string, error: Child, help: Child) => [error ? `${id}-error` : '', help ? `${id}-help` : ''].filter(Boolean).join(' ') || undefined;

/** A labelled input with its help and its error; the id is also the field's name. */
export const Field: FC<PropsWithChildren<FieldProps>> = ({ id, label, error, help, input, children }) => (
  <div class={`pt-field${error ? ' bad' : ''}`}>
    <label for={id}>{label}</label>
    <input id={id} name={id} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, help)} {...input} />
    {error ? (
      <span class="err" id={`${id}-error`}>
        <span>{error}</span>
      </span>
    ) : null}
    {children}
    {help ? <small id={`${id}-help`}>{help}</small> : null}
  </div>
);

/** The MMR as typed, with the medal it gives beside it (portal.js): a quick way to notice a mistyped number. */
export const MmrField: FC<{ value?: string | undefined; error?: Child; help: string; cuts: readonly MedalCut[] }> = ({ value, error, help, cuts }) => (
  <Field id="mmr" label="MMR" error={error} help={help} input={{ value, inputmode: 'numeric', maxlength: 6, autocomplete: 'off', required: true }}>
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

/** The roles the player plays, as big checkboxes. A form with `data-roles-first` checks them before it is sent (role-limit.js). */
export const RolePicks: FC<{ roles: readonly number[]; error?: Child; help: string }> = ({ roles, error, help }) => (
  <fieldset class={`role-picks${error ? ' bad' : ''}`} data-max-checked={ROLES_MAX} data-none={NO_ROLES} data-too-many={TOO_MANY_ROLES} aria-describedby={error ? 'roles-help roles-error' : 'roles-help'}>
    <legend>Roles que juegas</legend>
    <div>
      {POSITIONS.map(({ position, label }, i) => (
        <label>
          <input id={i === 0 ? 'roles' : undefined} type="checkbox" name="roles" value={String(position)} checked={roles.includes(position)} />
          {label}
        </label>
      ))}
    </div>
    {error ? (
      <span class="err" id="roles-error" role="alert">
        {error}
      </span>
    ) : null}
    <small id="roles-help">{help}</small>
  </fieldset>
);

/** What a player reads about their own MMR while it waits to be corroborated; empty when nothing else needs saying. */
export function ownMmrNote({ mmr, mmrDeclared, recheckAt, mmrStated }: MmrStanding): string {
  if (mmrDeclared) return 'Es el que indicaste. El organizador lo revisa y puede corregirlo.';
  if (recheckAt === null) return '';
  const every = 'El organizador lo corrobora en cada torneo.';
  if (mmrStated === null) return every;
  const said = `Indicaste ${mmrStated.toLocaleString('en-US')} MMR.`;
  if (mmrStated === mmr || mmr === null) return `${said} ${every}`;
  return `${said} Hasta que el organizador lo corrobore cuenta el de antes, ${mmr.toLocaleString('en-US')}.`;
}

/** A password that can be read with «Mostrar», which the script brings in because it does nothing without it. */
export const PasswordField: FC<FieldProps> = ({ id, label, error, help, input }) => (
  <div class={`pt-field${error ? ' bad' : ''}`}>
    <label for={id}>{label}</label>
    <div class="pass-line">
      <input id={id} name={id} type="password" aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, help)} {...input} />
      <button type="button" class="show-pass" data-show={id} aria-pressed="false" hidden>
        Mostrar
      </button>
    </div>
    {error ? (
      <span class="err" id={`${id}-error`}>
        <span>{error}</span>
      </span>
    ) : null}
    {help ? <small id={`${id}-help`}>{help}</small> : null}
  </div>
);

export const EMAIL_INPUT = { type: 'email', maxlength: 254, autocapitalize: 'none', spellcheck: 'false' } as const;
