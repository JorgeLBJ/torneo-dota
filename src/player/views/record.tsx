import type { FC } from 'hono/jsx';
import type { PoolRegion } from '../../db/repository.js';
import type { SignedInPlayer } from '../context.js';
import { MEDAL_ORDER, mmrPending, POSITIONS, type Medal } from '../../domain/pool.js';
import { Icon } from '../../icons.js';
import type { Flash } from '../flash.js';
import { EMAIL_INPUT, Field, ownMmrNote, PanelPage, PasswordField } from './layout.js';

export type RecordErrors = Partial<Record<'dota' | 'region' | 'email' | 'mailPass' | 'current' | 'pass', string>>;

export interface RecordPageProps {
  player: SignedInPlayer;
  flash?: Flash | undefined;
  medal: Medal | null;
  regions: PoolRegion[];
  /** What the form of roles and region shows: the saved ones, or what was sent and refused. */
  choices: { roles: number[]; region: string };
  /** WhatsApp link to ask for a correction, or null without an organizer number. */
  help: string | null;
  dota: string;
  email?: string | undefined;
  errors?: RecordErrors;
}

/** What the organizer looks after: a plate, not a form. */
const Plate: FC<Pick<RecordPageProps, 'player' | 'medal' | 'help'>> = ({ player, medal, help }) => (
  <section class="plate" aria-labelledby="org-title">
    <h2 class="pt-h2" id="org-title">
      <Icon name="lock" /> Lo revisa el organizador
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
    {mmrPending(player) ? (
      <p class="plate-note">
        <span class="pt-tag wait">Por corroborar</span> {ownMmrNote(player)} No frena tu inscripción ni tu pago.
      </p>
    ) : null}
    <dl class="pt-kv">
      <div>
        <dt>Nombre en el torneo</dt>
        <dd>{player.name}</dd>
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
      <p>Tu nombre en el torneo es el apodo que tenías en Dota al registrarte. Para cambiarlo, o si algo no está bien, pídelo al organizador. En cada inscripción indicas tu MMR de hoy y el organizador lo corrobora.</p>
      {help ? (
        <a class="pt-btn" href={help} target="_blank" rel="noopener">
          Pedir corrección por WhatsApp
        </a>
      ) : null}
    </div>
  </section>
);

const Choices: FC<{ choices: RecordPageProps['choices']; regions: PoolRegion[]; error: string | undefined }> = ({ choices, regions, error }) => (
  <section class="pt-card" aria-labelledby="roles-title">
    <h2 class="pt-h2" id="roles-title">
      Tus roles y tu región
    </h2>
    <form class="pt-form" method="post" action="/cuenta/ficha/roles" novalidate>
      <fieldset class="role-picks" aria-describedby="roles-help">
        <legend>Roles que juegas</legend>
        <div>
          {POSITIONS.map(({ position, label }) => (
            <label>
              <input type="checkbox" name="roles" value={String(position)} checked={choices.roles.includes(position)} />
              {label}
            </label>
          ))}
        </div>
        <small id="roles-help">Marca todos los que quieras. El organizador los mira al armar los equipos y se ven en la página del torneo.</small>
      </fieldset>
      <div class={`pt-field${error ? ' bad' : ''}`}>
        <label for="region">Región</label>
        <select id="region" name="region" required aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'region-error' : undefined}>
          {regions.some((region) => region.code === choices.region) ? null : (
            <option value="" selected>
              Elige tu región
            </option>
          )}
          {regions.map((region) => (
            <option value={region.code} selected={region.code === choices.region}>
              {region.label}
            </option>
          ))}
        </select>
        {error ? (
          <span class="err" id="region-error">
            <span>{error}</span>
          </span>
        ) : null}
      </div>
      <div class="pt-actions">
        <button type="submit" class="pt-btn pri">
          Guardar roles y región
        </button>
      </div>
    </form>
  </section>
);

export const RecordPage: FC<RecordPageProps> = (props) => {
  const { player, flash, dota, choices, regions, email, errors = {} } = props;
  return (
    <PanelPage title="Mi ficha" active="ficha" player={player} flash={flash}>
      <div class="pt-head">
        <h1>Mi ficha</h1>
        <p>Así apareces en los torneos.</p>
      </div>
      <div class="record">
        <Plate {...props} />
        <div class="record-own">
          <Choices choices={choices} regions={regions} error={errors.region} />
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
                    Guardar ID de Dota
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
