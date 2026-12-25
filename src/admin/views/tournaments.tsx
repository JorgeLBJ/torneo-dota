import type { FC } from 'hono/jsx';
import type { PaymentMethod, RegistrationCounts, Tournament } from '../../db/repository.js';
import { FORMAT_INFO, TOURNAMENT_FORMATS } from '../../domain/formats.js';
import { PAY_METHODS, SEATS_MAX, type Availability } from '../../domain/registrations.js';
import { formatDateTime } from '../../format/datetime.js';
import { NO_USABLE_METHOD } from '../../services/registration-settings.js';
import { DEFAULT_ADMIN_TIME_ZONE, publicUrlFor } from '../render.js';
import { MethodChoices, MethodsMissing, zoneName } from './config.js';
import { tournamentHomePath } from './layout.js';
import { PageHead } from './parts.js';
import { collectedText, dayTime, SeatsBar } from './registrations.js';

export interface TournamentRow {
  tournament: Tournament;
  teamCount: number;
  status: string;
  statusClass: 'ok' | 'next' | '';
  counts: RegistrationCounts;
  /** What a player can do right now. */
  signup: Availability;
}

const PublicLink: FC<{ t: Tournament }> = ({ t }) => (
  <td data-label="Página pública" class="muted">
    <a href={publicUrlFor(t)} target="_blank" rel="noopener">
      /t/{t.slug}
    </a>
  </td>
);

const SIGNUP_LABELS: Record<Exclude<Availability, 'sin'>, string> = { abierta: 'Abiertas', completa: 'Cupos completos', cerrada: 'Cerradas' };

const SignupCell: FC<{ row: TournamentRow }> = ({ row: { tournament: t, signup } }) =>
  signup === 'sin' ? (
    <span class="muted">Sin inscripciones</span>
  ) : (
    <>
      {SIGNUP_LABELS[signup]}
      {signup === 'abierta' ? (
        <small>{t.registrationClosesAt ? `Hasta el ${dayTime(t.registrationClosesAt, t.timezone)}` : 'Sin fecha de cierre'}</small>
      ) : null}
    </>
  );

/** Places taken, payments waiting and money collected; nothing for a tournament that never had a registration. */
const FillCell: FC<{ row: TournamentRow }> = ({ row: { tournament: t, counts, signup } }) => {
  const { confirmado, revision, collectedPen, collectedEur } = counts;
  if (signup === 'sin' && confirmado + revision === 0) return <span class="muted">—</span>;
  return (
    <div class="fill">
      <a class="num" href={`/admin/t/${t.id}/inscritos`} aria-label={`Ver inscritos de ${t.name}: ${confirmado} de ${t.seats}`}>
        <b>
          {confirmado}/{t.seats}
        </b>
      </a>
      <SeatsBar confirmed={confirmado} review={revision} seats={t.seats} />
      {revision > 0 ? <a href={`/admin/pagos?estado=revision&torneo=${t.id}`}>{revision} por revisar</a> : <small>Nada por revisar</small>}
      {collectedPen + collectedEur > 0 ? <small>{collectedText(collectedPen, collectedEur)} recaudado</small> : null}
    </div>
  );
};

const ActiveTable: FC<{ rows: TournamentRow[] }> = ({ rows }) => (
  <div class="card scroll-x">
    <table class="cards tours">
      <thead>
        <tr>
          <th>Nombre</th>
          <th>Formato</th>
          <th>Página pública</th>
          <th>Estado</th>
          <th>Inscripciones</th>
          <th>Inscritos</th>
          <th>
            <span class="sr-only">Acciones</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colspan={7} class="muted">
              Todavía no hay torneos. Crea el primero abajo.
            </td>
          </tr>
        ) : null}
        {rows.map((row) => {
          const { tournament: t, teamCount, status, statusClass } = row;
          return (
          <tr>
            <td data-label="Nombre" class="name">
              <b>{t.name}</b> {t.isActive ? <span class="pill next">Activo</span> : null}
            </td>
            <td data-label="Formato">
              {FORMAT_INFO[t.format].name}
              <small>{teamCount === 1 ? '1 equipo' : `${teamCount} equipos`}</small>
            </td>
            <PublicLink t={t} />
            <td data-label="Estado">
              <span class={`pill ${statusClass}`}>{status}</span>
            </td>
            <td data-label="Inscripciones">
              <SignupCell row={row} />
            </td>
            <td data-label="Inscritos">
              <FillCell row={row} />
            </td>
            <td>
              <div class="actions">
                <a class="btn sm" href={tournamentHomePath(t)}>
                  Abrir
                </a>
                {t.isActive ? null : (
                  <>
                    <form method="post" action={`/admin/t/${t.id}/activar`}>
                      <button class="btn sm" type="submit">
                        Marcar como activo
                      </button>
                    </form>
                    <form method="post" action={`/admin/t/${t.id}/archivar`}>
                      <button class="btn sm" type="submit">
                        Archivar
                      </button>
                    </form>
                  </>
                )}
              </div>
            </td>
          </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

const ArchivedTable: FC<{ rows: TournamentRow[]; timeZone: string }> = ({ rows, timeZone }) => (
  <section class="card scroll-x" aria-labelledby="archived-title">
    <h2 id="archived-title">Archivados</h2>
    <p class="sub">No aparecen en el selector de torneos. Su página pública sigue funcionando.</p>
    <table class="cards">
      <thead>
        <tr>
          <th>Nombre</th>
          <th>Formato</th>
          <th>Página pública</th>
          <th>Equipos</th>
          <th>Archivado</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ tournament: t, teamCount }) => (
          <tr>
            <td data-label="Nombre">
              <b>{t.name}</b>
            </td>
            <td data-label="Formato">{FORMAT_INFO[t.format].name}</td>
            <PublicLink t={t} />
            <td data-label="Equipos">{teamCount}</td>
            <td data-label="Archivado" class="muted">
              {t.archivedAt ? formatDateTime(t.archivedAt, { timeZone }) : ''}
            </td>
            <td>
              <div class="actions">
                <a class="btn sm" href={tournamentHomePath(t)}>
                  Abrir
                </a>
                <form method="post" action={`/admin/t/${t.id}/restaurar`}>
                  <button class="btn sm" type="submit">
                    Restaurar
                  </button>
                </form>
                <details class="tour-delete">
                  <summary class="btn sm danger">Eliminar…</summary>
                  <form class="stack" method="post" action={`/admin/t/${t.id}/eliminar`}>
                    <p class="err-text">Se borran sus equipos, partidos, inscripciones con sus pagos, banners e imágenes. No se puede deshacer.</p>
                    <label class="f">
                      Escribe «{t.name}» para confirmar
                      <input name="confirm_name" required autocomplete="off" />
                    </label>
                    <button class="btn sm danger" type="submit">
                      Eliminar definitivamente
                    </button>
                  </form>
                </details>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);

interface CreateProps {
  accounts: PaymentMethod[];
  /** Some method is ready to charge, so a new tournament can open at once. */
  canCharge: boolean;
  refused: boolean;
}

const NewTournament: FC<CreateProps> = ({ accounts, canCharge, refused }) => (
  <form class="card stack" method="post" action="/admin/torneos" id="nuevo" data-create>
    <h2>Nuevo torneo</h2>
    <div class="grid2">
      <label class="f">
        Nombre
        <input name="name" required maxlength={80} placeholder="Torneo All vs All · Oct 2026" />
      </label>
      <label class="f">
        URL pública (slug)
        <input name="slug" required maxlength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="torneo-oct-2026" />
      </label>
    </div>
    <fieldset class="format-cards">
      <legend>Formato (no se puede cambiar después)</legend>
      {TOURNAMENT_FORMATS.map((key) => (
        <label class="format-card">
          <input type="radio" name="format" value={key} checked={key === 'league_playoffs'} />
          <span>
            <b>{FORMAT_INFO[key].name}</b>
            <small>{FORMAT_INFO[key].description}</small>
          </span>
        </label>
      ))}
    </fieldset>
    <fieldset class="signup">
      <legend>Inscripción</legend>
      <p class="lead">Vale para los tres formatos. Puedes cambiarla después en Configuración.</p>
      <input type="hidden" name="signup" value="1" />
      {refused ? <MethodsMissing text={NO_USABLE_METHOD} /> : null}
      <label class="switch">
        <input type="checkbox" role="switch" name="open" checked={canCharge} data-switch="createState" />{' '}
        <span id="createState" data-on="Inscripciones abiertas" data-off="Inscripciones cerradas">
          {canCharge ? 'Inscripciones abiertas' : 'Inscripciones cerradas'}
        </span>
      </label>
      <div class="fields">
        <label class="f">
          Costo en soles (S/)
          <input name="fee" inputmode="decimal" value="30.00" data-fee="PEN" />
          <span class="hint">Con 0 es gratis y no se pide captura.</span>
        </label>
        <label class="f">
          Costo en euros (€)
          <input name="fee_eur" inputmode="decimal" value="8.00" data-fee="EUR" />
          <span class="hint">Para quien paga con Bizum o IBAN.</span>
        </label>
        <label class="f">
          Equipos
          <input name="teams" type="number" min="2" max="16" value="6" data-teams />
          <span class="hint">5 jugadores por equipo.</span>
        </label>
        <label class="f">
          Cupos
          <input name="seats" type="number" min="1" max={SEATS_MAX} value="30" data-seats />
          <span class="hint" data-seats-hint>
            Sugeridos: 30.
          </span>
        </label>
        <label class="f">
          Cierre de inscripciones
          <input name="closes" type="datetime-local" />
          <span class="hint">Hora de {zoneName(DEFAULT_ADMIN_TIME_ZONE)}.</span>
        </label>
      </div>
      <MethodChoices accounts={accounts} chosen={PAY_METHODS} feePen={3000} feeEur={800} />
    </fieldset>
    <div class="actions">
      <button class="btn pri" type="submit" data-confirm-open="createdDialog">
        + Crear torneo
      </button>
      <a class="btn" href="/admin/torneos">
        Cancelar
      </a>
    </div>
    <dialog class="confirm-modal" id="createdDialog" aria-labelledby="createdTitle">
      <h2 id="createdTitle">¿Crear el torneo?</h2>
      <p>
        El formato no se puede cambiar después. <span data-created-note>Las inscripciones quedan abiertas hasta la fecha de cierre que pusiste.</span>
      </p>
      <div class="actions">
        <button class="btn" type="button" data-confirm-cancel>
          Cancelar
        </button>
        <button class="btn pri" type="submit">
          Crear torneo
        </button>
      </div>
    </dialog>
  </form>
);

export const TournamentsView: FC<{ rows: TournamentRow[]; timeZone: string } & CreateProps> = ({ rows, timeZone, ...create }) => {
  const current = rows.filter((row) => !row.tournament.archivedAt);
  const archived = rows.filter((row) => row.tournament.archivedAt);
  return (
    <>
      <PageHead title="Torneos" sub="Cada torneo tiene su propia URL pública. El torneo activo se muestra en la portada.">
        <a class="btn pri" href="#nuevo" data-new-tournament>
          + Nuevo torneo
        </a>
      </PageHead>
      <ActiveTable rows={current} />
      {archived.length > 0 ? <ArchivedTable rows={archived} timeZone={timeZone} /> : null}
      <NewTournament {...create} />
    </>
  );
};
