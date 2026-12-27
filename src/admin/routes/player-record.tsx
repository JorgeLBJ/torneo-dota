import { Hono, type Context } from 'hono';
import type { PoolPlayer } from '../../db/repository.js';
import { parseEmail } from '../../domain/accounts.js';
import { holdsMmr, isUnchecked, mmrToCheck } from '../../domain/pool.js';
import { amountText, formatMoney } from '../../domain/registrations.js';
import { shortDateTime } from '../../format/human.js';
import { compose } from '../../mail/messages.js';
import { sendQuietly } from '../../mail/send.js';
import { publicOrigin } from '../../security.js';
import { checkNewEmail, keepChoices, keepMmr, lookupDota, newerClaim, parseRecord, saveRecord, valuesOf, type Lookup, type RecordErrors, type RecordValues } from '../../services/player-admin.js';
import type { AdminEnv, Deps } from '../context.js';
import { rawStr, readBody, str, strList, type Body } from '../form.js';
import { setFlash } from '../flash.js';
import { adminTimeZone, renderPage } from '../render.js';
import { RecordView, type EnrolRow, type RecordProps } from '../views/player-record.js';

const ASSETS = ['players.css', 'players.js'];
/** Subject and headline of the email that asks for the ID again. */
const ID_AGAIN = 'Escribe otra vez tu ID de Dota';

const bodyValues = (body: Body): RecordValues => ({
  name: str(body, 'name'),
  accountId: str(body, 'accountId'),
  mmr: str(body, 'mmr'),
  region: str(body, 'region'),
  notes: rawStr(body, 'notes'),
  roles: strList(body, 'roles'),
});

/** The values of a «Consultar»: the form sent by GET, so nothing is lost and nothing saved. */
const queryValues = (c: Context<AdminEnv>, base: RecordValues): RecordValues => {
  const read = (key: keyof RecordValues, max: number) => c.req.query(key)?.slice(0, max) ?? base[key];
  return {
    name: read('name', 60) as string,
    accountId: read('accountId', 10) as string,
    mmr: read('mmr', 10) as string,
    region: read('region', 6) as string,
    notes: read('notes', 500) as string,
    roles: c.req.queries('roles') ?? (c.req.query('name') === undefined ? base.roles : []),
  };
};

/** Why the player cannot be deleted: what would be lost or silently changed with them. */
function keptBy(deps: Deps, player: PoolPlayer) {
  const { repo } = deps;
  const paid = [...new Set(repo.listRegistrations({ playerId: player.id }).map((registration) => registration.tournamentName))];
  const teams = repo.listTournaments().flatMap((tournament) => {
    const member = repo.listTeamPlayers(tournament.id).find((item) => item.playerId === player.id);
    const team = member && repo.listTeams(tournament.id).find((item) => item.id === member.teamId);
    return team ? [`${team.name} de ${tournament.name}`] : [];
  });
  return [
    paid.length ? `tiene pagos en ${paid.join(' y ')}` : '',
    teams.length ? `juega en ${teams.join(' y ')}` : '',
    ...repo.listDraftTournamentsOfPlayer(player.id).map((name) => `está en la previa de ${name}`),
  ].filter(Boolean);
}

/** The player's registrations, then the tournaments still taking them where they have none. */
function enrolRows(deps: Deps, player: PoolPlayer): EnrolRow[] {
  const { repo } = deps;
  const tournaments = repo.listTournaments();
  const zoneOf = new Map(tournaments.map((tournament) => [tournament.id, tournament.timezone]));
  const mine = repo.listRegistrations({ playerId: player.id });
  const rows: EnrolRow[] = mine.map((registration) => ({
    tournament: registration.tournamentName,
    state: registration.state,
    amount: amountText(registration),
    date: shortDateTime(registration.decidedAt ?? registration.sentAt ?? registration.createdAt, zoneOf.get(registration.tournamentId)!),
    action: { label: `${registration.state === 'revision' ? 'Revisar' : 'Ver'} ${registration.method === 'gratis' ? 'solicitud' : 'pago'}`, href: `/admin/pagos/${registration.id}` },
  }));
  const open = tournaments.filter(
    (tournament) =>
      tournament.registration === 'abierta' && !tournament.archivedAt && !mine.some((r) => r.tournamentId === tournament.id && r.state !== 'anulado'),
  );
  return [
    ...rows,
    ...open.map((tournament) => ({
      tournament: tournament.name,
      state: undefined,
      amount: '—',
      date: '—',
      action: { label: 'Inscribir a mano', href: `/admin/pagos/manual?torneo=${tournament.id}&jugador=${player.id}` },
    })),
  ];
}

interface Extra {
  values?: RecordValues;
  errors?: RecordErrors;
  lookup?: Lookup;
  rejected?: string;
  open?: 'correo';
  mail?: RecordProps['mail'];
  status?: 200 | 400;
}

function renderRecord(c: Context<AdminEnv>, deps: Deps, player: PoolPlayer, extra: Extra = {}) {
  const { repo } = deps;
  const zone = adminTimeZone(deps);
  const date = (iso: string) => shortDateTime(iso, zone);
  const account = repo.getPlayerAccount(player.id)!;
  const waiting = repo.listRegistrations({ playerId: player.id, state: 'revision' })[0];
  return renderPage(
    c,
    deps,
    { title: player.name, active: 'jugadores', assets: ASSETS, status: extra.status ?? 200 },
    <RecordView
      player={player}
      values={extra.values ?? valuesOf(player)}
      errors={extra.errors ?? {}}
      regions={repo.listPoolRegions()}
      cuts={repo.listMedalCuts()}
      lookup={extra.lookup}
      rejected={extra.rejected}
      account={{ ...account, createdText: date(account.createdAt), lastLoginText: account.lastLoginAt ? date(account.lastLoginAt) : 'Todavía no entró' }}
      history={repo.listMmrHistory(player.id).map((entry) => ({ ...entry, dateText: date(entry.createdAt) }))}
      enrol={enrolRows(deps, player)}
      pending={waiting && { id: waiting.id, amount: waiting.method === 'gratis' ? null : formatMoney(waiting.amount, waiting.currency), tournament: waiting.tournamentName }}
      reasons={keptBy(deps, player)}
      open={extra.open}
      mail={extra.mail ?? { value: '' }}
    />,
  );
}

export function playerRecordRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  app.get('/jugadores/:id{[0-9]+}/editar', (c) => c.redirect(`/admin/jugadores/${c.req.param('id')}`, 301));

  /** Every action below is about an existing player; an unknown one goes back to the list. */
  const withPlayer = (handle: (c: Context<AdminEnv>, player: PoolPlayer) => Response | Promise<Response>) => (c: Context<AdminEnv>) => {
    const player = repo.getPoolPlayer(Number(c.req.param('id')));
    if (player) return handle(c, player);
    setFlash(c, 'error', 'Ese jugador no existe.');
    return c.redirect('/admin/jugadores', 303);
  };

  const back = (c: Context<AdminEnv>, player: PoolPlayer, kind: 'ok' | 'error' | 'warn', text: string) => {
    setFlash(c, kind, text);
    return c.redirect(`/admin/jugadores/${player.id}`, 303);
  };

  app.get(
    '/jugadores/:id{[0-9]+}',
    withPlayer(async (c, player) => {
      const open = c.req.query('abrir') === 'correo' ? 'correo' : undefined;
      if (!c.req.query('consultar')) return renderRecord(c, deps, player, { open });
      const sent = queryValues(c, valuesOf(player));
      const lookup = await lookupDota(repo, deps.player, sent.accountId, player.id, deps.now);
      // Read again: the player may have changed their record or registered while Dota answered.
      const current = repo.getPoolPlayer(player.id) ?? player;
      const typed = keepChoices(sent, c.req.query('was') ?? '', current);
      return renderRecord(c, deps, current, { values: { ...typed, mmr: keepMmr(typed.mmr, c.req.query('asked'), current) }, lookup });
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}',
    withPlayer(async (c, player) => {
      const body = await readBody(c);
      const values = keepChoices(bodyValues(body), str(body, 'was'), repo.getPoolPlayer(player.id) ?? player);
      const check = str(body, 'accion') === 'corroborar';
      const dotaRequired = check ? 'Falta el ID de Dota. Es obligatorio para corroborar.' : 'Falta el ID de Dota. Es obligatorio.';
      // Drawn with an MMR waiting: saving anything else leaves the one in force, because only «Corroborar» decides on it.
      const held = !check && str(body, 'asked') !== '' && holdsMmr(player);
      const parsed = parseRecord(repo, held ? { ...values, mmr: String(player.mmr) } : values, { ownId: player.id, dotaRequired });
      if (!parsed.ok) return renderRecord(c, deps, player, { values: { ...values, mmr: keepMmr(values.mmr, str(body, 'asked'), player) }, errors: parsed.errors, status: 400 });
      const saved = saveRecord(repo, player, parsed.value, c.get('admin').username, check ? { asked: str(body, 'asked') || null } : undefined);
      // The public pages show the name and the MMR.
      deps.events.registrationsChanged();
      if (check && isUnchecked(saved)) return back(c, player, 'warn', newerClaim(saved));
      if (check) return back(c, player, 'ok', 'Datos corroborados.');
      const waits = held && isUnchecked(saved);
      if (held && ![player.mmr, mmrToCheck(player)].includes(Number(values.mmr))) {
        return back(c, player, 'warn', `Cambios guardados, menos el MMR: sigue en ${player.mmr!.toLocaleString('es-PE')}${waits ? ' hasta que lo corrobores' : ''}.`);
      }
      return back(c, player, 'ok', `Cambios guardados.${waits ? ' Su MMR sigue por corroborar.' : ''}`);
    }),
  );

  // The ID is not theirs: it is forgotten, and the player writes it again in their own record.
  app.post(
    '/jugadores/:id{[0-9]+}/rechazar-id',
    withPlayer(async (c, player) => {
      if (player.checkedAt) return back(c, player, 'error', `«${player.name}» ya está corroborado.`);
      const body = await readBody(c);
      const updated = repo.updatePoolPlayer(player.id, { ...player, accountId: null });
      const sent = await sendQuietly(
        deps.mailer,
        compose(player.email, ID_AGAIN, {
          title: ID_AGAIN,
          greeting: `Hola, ${player.name}.`,
          lines: ['El ID de Dota que indicaste no parece ser tu cuenta. Escríbelo otra vez en tu ficha: es el número de «amigo» del juego.'],
          action: { label: 'Ir a mi ficha', url: `${publicOrigin(c, deps.config)}/cuenta/ficha` },
        }),
      );
      const typed = keepChoices(bodyValues(body), str(body, 'was'), updated);
      // What the admin had typed stays on screen, unsaved.
      const values = { ...valuesOf(updated), ...(typed.name ? typed : {}), ...(typed.mmr ? { mmr: keepMmr(typed.mmr, str(body, 'asked'), updated) } : {}), ...(typed.notes ? { notes: typed.notes } : {}), accountId: '' };
      const rejected = sent
        ? `Se borró el ID y le pedimos por correo a ${player.name} que lo vuelva a escribir.`
        : `Se borró el ID, pero no salió el correo a ${player.name}: pídele que lo vuelva a escribir en su ficha.`;
      return renderRecord(c, deps, updated, { values, rejected });
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/correo',
    withPlayer(async (c, player) => {
      const typed = str(await readBody(c), 'email');
      const parsed = parseEmail(typed);
      const email = parsed.ok ? checkNewEmail(repo, player.id, parsed.value) : parsed;
      if (!email.ok) return renderRecord(c, deps, player, { open: 'correo', mail: { value: typed, error: email.error }, status: 400 });
      repo.setPlayerEmail(player.id, email.value, false);
      return back(c, player, 'ok', 'Correo cambiado.');
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/bloquear',
    withPlayer((c, player) => {
      repo.setPlayerBlocked(player.id, true);
      return back(c, player, 'ok', `La cuenta de ${player.name} quedó bloqueada.`);
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/desbloquear',
    withPlayer((c, player) => {
      repo.setPlayerBlocked(player.id, false);
      return back(c, player, 'ok', `La cuenta de ${player.name} quedó desbloqueada.`);
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/eliminar',
    withPlayer((c, player) => {
      // The previa tables cascade from the pool: deleting would silently change a roster, even a confirmed one.
      const previas = repo.listDraftTournamentsOfPlayer(player.id);
      if (previas.length > 0) {
        return back(c, player, 'error', `No se puede borrar: participa en la previa de ${previas.map((name) => `«${name}»`).join(', ')}. Quítalo de la previa primero.`);
      }
      const teams = repo.listTeamTournamentsOfPlayer(player.id);
      if (teams.length > 0) {
        return back(c, player, 'error', `No se puede borrar: tiene equipo en ${teams.map((name) => `«${name}»`).join(', ')}. Quítalo del equipo primero.`);
      }
      // Payments are the organizer's record: they outlive the player's wish to leave.
      if (repo.listRegistrations({ playerId: player.id }).length > 0) {
        return back(c, player, 'error', `No se puede borrar: «${player.name}» tiene inscripciones o pagos registrados.`);
      }
      repo.deletePoolPlayer(player.id);
      setFlash(c, 'ok', `«${player.name}» se quitó de la lista de jugadores.`);
      return c.redirect('/admin/jugadores', 303);
    }),
  );

  return app;
}
