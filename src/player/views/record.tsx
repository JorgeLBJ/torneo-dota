import type { FC } from 'hono/jsx';
import type { SignedInPlayer } from '../context.js';
import { MEDAL_ORDER, positionLabel, type Medal } from '../../domain/pool.js';
import { Icon } from '../../icons.js';
import type { Flash } from '../flash.js';
import { EMAIL_INPUT, Field, PanelPage, PasswordField } from './layout.js';

export type RecordErrors = Partial<Record<'dota' | 'email' | 'mailPass' | 'current' | 'pass', string>>;

export interface RecordPageProps {
  player: SignedInPlayer;
  flash?: Flash | undefined;
  medal: Medal | null;
  region: string | undefined;
  /** WhatsApp link to ask for a correction, or null without an organizer number. */
  help: string | null;
  dota: string;
  email?: string | undefined;
  errors?: RecordErrors;
}

/** What only the organizer writes: a plate, not a form. */
const Plate: FC<Pick<RecordPageProps, 'player' | 'medal' | 'region' | 'help'>> = ({ player, medal, region, help }) => (
  <section class="plate" aria-labelledby="org-title">
    <h2 class="pt-h2" id="org-title">
      <Icon name="lock" /> Solo lo cambia el organizador
    </h2>
    <div class="plate-rank">
      {medal ? (
        <img src={`/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal.medal) + 1}.png`} alt={`Medalla ${medal.label}`} width="104" height="104" />
      ) : (
        <span class="no-medal" aria-hidden="true"></span>
      )}
      <div>
        <span>MMR</span>
        <strong>{player.mmr === null ? '—' : player.mmr.toLocaleString('en-US')}</strong>
        <span>{medal?.label ?? 'Sin medalla'}</span>
      </div>
    </div>
    {!player.checkedAt && player.mmrDeclared ? (
      <p class="plate-note">
        <span class="pt-tag wait">Por corroborar</span> Es el MMR que indicaste al crear tu cuenta. El organizador lo revisa y puede corregirlo. No frena tu inscripción ni tu pago.
      </p>
    ) : null}
    <dl class="pt-kv">
      <div>
        <dt>Nombre en el torneo</dt>
        <dd>{player.name}</dd>
      </div>
      <div>
        <dt>Roles</dt>
        <dd class="plate-roles">{player.roles.length > 0 ? player.roles.map((role) => <span class="pt-tag">{positionLabel(role)}</span>) : 'Sin asignar'}</dd>
      </div>
      <div>
        <dt>Región</dt>
        <dd>{region ? `${region} (${player.region})` : 'Sin asignar'}</dd>
      </div>
      {player.checkedAt ? (
        <div>
          <dt>ID de Dota</dt>
          <dd>
            <span class="num">{player.accountId}</span> <span class="pt-tag ok">Corroborado</span>
          </dd>
        </div>
      ) : null}
    </dl>
    <div class="plate-fix">
      <p>Tu nombre en el torneo es el apodo que tenías en Dota al registrarte. Para cambiarlo, o si algo no está bien, pídelo al organizador.</p>
      {help ? (
        <a class="pt-btn" href={help} target="_blank" rel="noopener">
          Pedir corrección por WhatsApp
        </a>
      ) : null}
    </div>
  </section>
);

export const RecordPage: FC<RecordPageProps> = (props) => {
  const { player, flash, dota, email, errors = {} } = props;
  return (
    <PanelPage title="Mi ficha" active="ficha" player={player} flash={flash}>
      <div class="pt-head">
        <h1>Mi ficha</h1>
        <p>Así apareces en los torneos.</p>
      </div>
      <div class="record">
        <Plate {...props} />
        <div class="record-own">
          {player.checkedAt ? null : (
            <section class="pt-card" aria-labelledby="you-title">
              <h2 class="pt-h2" id="you-title">
                Tu ID de Dota <span class="pt-tag wait">Por corroborar</span>
              </h2>
              <form class="pt-form" method="post" action="/cuenta/ficha/dota" novalidate>
                <Field
                  id="dota"
                  label="ID de Dota"
                  error={errors.dota}
                  help="Obligatorio. El organizador lo corroborará para saber que eres tú. Puedes cambiarlo mientras no esté corroborado."
                  input={{ value: dota, inputmode: 'numeric', maxlength: 10, autocomplete: 'off', required: true }}
                />
                <div class="pt-actions">
                  <button type="submit" class="pt-btn pri">
                    Guardar cambios
                  </button>
                </div>
              </form>
            </section>
          )}
          <section class="pt-card" aria-labelledby="mail-title">
            <h2 class="pt-h2" id="mail-title">
              Correo
            </h2>
            <div class="record-mail">
              <b>{player.email}</b>
              <span class={`pt-tag ${player.emailVerified ? 'ok' : 'wait'}`}>{player.emailVerified ? 'Verificado' : 'Por verificar'}</span>
            </div>
            <details class="record-change" open={Boolean(errors.email || errors.mailPass)}>
              <summary class="pt-btn">Cambiar correo</summary>
              <form class="pt-form" method="post" action="/cuenta/ficha/correo" novalidate>
                <Field
                  id="email"
                  label="Correo nuevo"
                  error={errors.email}
                  help="Entrarás con el nuevo cuando lo verifiques. Hasta entonces sigue valiendo el actual."
                  input={{ ...EMAIL_INPUT, value: email, autocomplete: 'email', required: true }}
                />
                <PasswordField id="mailPass" label="Contraseña actual" error={errors.mailPass} help="Así nadie más puede quedarse con tu cuenta." input={{ autocomplete: 'current-password', required: true }} />
                <div class="pt-actions">
                  <button type="submit" class="pt-btn">
                    Enviar código
                  </button>
                  <a class="pt-btn" href="/cuenta/ficha">
                    Cancelar
                  </a>
                </div>
              </form>
            </details>
          </section>
          <section class="pt-card" aria-labelledby="pass-title">
            <h2 class="pt-h2" id="pass-title">
              Contraseña
            </h2>
            <form class="pt-form" method="post" action="/cuenta/ficha/contrasena" novalidate>
              <div class="pt-two">
                <PasswordField id="current" label="Contraseña actual" error={errors.current} input={{ autocomplete: 'current-password', required: true }} />
                <PasswordField id="pass" label="Contraseña nueva" error={errors.pass} input={{ autocomplete: 'new-password', minlength: 8, maxlength: 200, required: true }} />
              </div>
              <div class="pt-actions">
                <button type="submit" class="pt-btn">
                  Cambiar contraseña
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </PanelPage>
  );
};
