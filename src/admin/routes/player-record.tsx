import { Hono, type Context } from 'hono';
import type { PoolPlayer } from '../../db/repository.js';
import { parseEmail } from '../../domain/accounts.js';
import { amountText, formatMoney } from '../../domain/registrations.js';
import { shortDateTime } from '../../format/human.js';
import { compose } from '../../mail/messages.js';
import { sendQuietly } from '../../mail/send.js';
import { publicOrigin } from '../../security.js';
import {
  checkNewEmail,
  createInvite,
  isInviteOf,
  lookupDota,
  parseRecord,
  possibleDuplicates,
  saveRecord,
  valuesOf,
  type Lookup,
  type RecordErrors,
  type RecordValues,
} from '../../services/player-admin.js';
import type { AdminEnv, Deps } from '../context.js';
import { rawStr, readBody, str, strList, type Body } from '../form.js';
import { setFlash } from '../flash.js';
import { adminTimeZone, renderPage } from '../render.js';
import { NewPlayerView, RecordView, type EnrolRow, type InviteShown, type RecordProps } from '../views/player-record.js';
import { renderList } from './pool.js';

const ASSETS = ['players.css', 'players.js'];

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
  shown?: InviteShown;
  status?: 200 | 400;
}

function renderRecord(c: Context<AdminEnv>, deps: Deps, player: PoolPlayer, extra: Extra = {}) {
  const { repo } = deps;
  const zone = adminTimeZone(deps);
  const date = (iso: string) => shortDateTime(iso, zone);
  const account = repo.getPlayerAccount(player.id);
  const invite = repo.getPlayerInvite(player.id);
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
      account={account && { ...account, createdText: date(account.createdAt), lastLoginText: account.lastLoginAt ? date(account.lastLoginAt) : 'Todavía no entró' }}
      invite={invite && { ...invite, expiresText: date(invite.expiresAt), expired: invite.expiresAt <= deps.now().toISOString() }}
      history={repo.listMmrHistory(player.id).map((entry) => ({ ...entry, dateText: date(entry.createdAt) }))}
      enrol={enrolRows(deps, player)}
      pending={waiting && { id: waiting.id, amount: waiting.method === 'gratis' ? null : formatMoney(waiting.amount, waiting.currency), tournament: waiting.tournamentName }}
      duplicate={player.account === 'con' ? undefined : possibleDuplicates(repo.listPoolPlayers()).find(({ old }) => old.id === player.id)}
      reasons={keptBy(deps, player)}
      open={extra.open}
      mail={extra.mail ?? { value: '' }}
      shown={extra.shown}
    />,
  );
}

export function playerRecordRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  const renderNew = (c: Context<AdminEnv>, values: RecordValues, errors: RecordErrors, lookup?: Lookup) =>
    renderPage(
      c,
      deps,
      { title: 'Nuevo jugador', active: 'jugadores', assets: ASSETS, status: Object.keys(errors).length ? 400 : 200 },
      <NewPlayerView values={values} errors={errors} regions={repo.listPoolRegions()} cuts={repo.listMedalCuts()} lookup={lookup} />,
    );

  app.get('/jugadores/nuevo', async (c) => {
    const values = queryValues(c, { name: '', accountId: '', mmr: '', region: 'PE', notes: '', roles: [] });
    const lookup = c.req.query('consultar') || values.accountId ? await lookupDota(repo, deps.player, values.accountId) : undefined;
    if (lookup && 'summary' in lookup && values.name === '') values.name = lookup.summary.nick ?? '';
    return renderNew(c, values, {}, lookup);
  });

  app.post('/jugadores', async (c) => {
    const values = bodyValues(await readBody(c));
    const parsed = parseRecord(repo, values, { dotaRequired: 'Falta el ID de Dota. Es obligatorio.' });
    if (!parsed.ok) return renderNew(c, values, parsed.errors);
    repo.createPoolPlayer({ ...parsed.value, status: 'confirmado' }, { author: c.get('admin').username });
    setFlash(c, 'ok', `«${parsed.value.name}» se añadió a la lista de jugadores.`);
    return c.redirect('/admin/jugadores', 303);
  });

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
      const values = queryValues(c, valuesOf(player));
      return renderRecord(c, deps, player, { values, lookup: await lookupDota(repo, deps.player, values.accountId, player.id) });
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}',
    withPlayer(async (c, player) => {
      const body = await readBody(c);
      const values = bodyValues(body);
      const hasAccount = player.account === 'con';
      const check = hasAccount && str(body, 'accion') === 'corroborar';
      const required = check ? 'Falta el ID de Dota. Es obligatorio para corroborar.' : 'Falta el ID de Dota. Es obligatorio.';
      const parsed = parseRecord(repo, values, { ownId: player.id, ...(hasAccount ? { dotaRequired: required } : {}) });
      if (!parsed.ok) return renderRecord(c, deps, player, { values, errors: parsed.errors, status: 400 });
      saveRecord(repo, player, parsed.value, c.get('admin').username, check);
      // The public pages show the name and the MMR.
      deps.events.registrationsChanged();
      return back(c, player, 'ok', check ? 'Datos corroborados.' : 'Cambios guardados.');
    }),
  );

  // The ID is not theirs: it is forgotten, and the player writes it again in their own record.
  app.post(
    '/jugadores/:id{[0-9]+}/rechazar-id',
    withPlayer(async (c, player) => {
      if (player.account !== 'con' || player.checkedAt) return back(c, player, 'error', `«${player.name}» ya está corroborado o no tiene cuenta.`);
      const body = await readBody(c);
      const updated = repo.updatePoolPlayer(player.id, { ...player, accountId: null });
      const sent = await sendQuietly(
        deps.mailer,
        compose(
          player.email!,
          'Escribe otra vez tu ID de Dota',
          [`Hola, ${player.name}.`, 'El ID de Dota que indicaste no parece ser tu cuenta. Escríbelo otra vez en tu ficha: es el número de «amigo» del juego.'],
          { label: 'Ir a mi ficha', url: `${publicOrigin(c, deps.config)}/cuenta/ficha` },
        ),
      );
      const typed = bodyValues(body);
      // What the admin had typed stays on screen, unsaved.
      const values = { ...valuesOf(updated), ...(typed.name ? typed : {}), ...(typed.mmr ? { mmr: typed.mmr } : {}), ...(typed.notes ? { notes: typed.notes } : {}), accountId: '' };
      const rejected = sent
        ? `Se borró el ID y le pedimos por correo a ${player.name} que lo vuelva a escribir.`
        : `Se borró el ID, pero no salió el correo a ${player.name}: pídele que lo vuelva a escribir en su ficha.`;
      return renderRecord(c, deps, updated, { values, rejected });
    }),
  );

  const invitation = (c: Context<AdminEnv>, player: PoolPlayer, token: string, from: 'lista' | 'ficha'): InviteShown => ({
    playerId: player.id,
    name: player.name,
    token,
    link: `${publicOrigin(c, deps.config)}/cuenta/activar/${token}`,
    back: from === 'lista' ? '/admin/jugadores?ver=sincuenta' : `/admin/jugadores/${player.id}`,
    from,
    email: '',
  });

  const showInvite = (c: Context<AdminEnv>, player: PoolPlayer, shown: InviteShown) =>
    shown.from === 'lista' ? renderList(c, deps, 'sincuenta', { invite: shown }) : renderRecord(c, deps, player, { shown });

  app.post(
    '/jugadores/:id{[0-9]+}/invitar',
    withPlayer(async (c, player) => {
      if (player.account === 'con') return back(c, player, 'error', `«${player.name}» ya tiene cuenta.`);
      const from = str(await readBody(c), 'desde') === 'lista' ? 'lista' : 'ficha';
      const token = createInvite(repo, player.id, c.get('admin').username, deps.now());
      // Read again: the player is «Invitado» now.
      const invited = repo.getPoolPlayer(player.id)!;
      return showInvite(c, invited, invitation(c, invited, token, from));
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/invitar/correo',
    withPlayer(async (c, player) => {
      const body = await readBody(c);
      const token = str(body, 'token');
      if (!isInviteOf(repo, player.id, token)) return back(c, player, 'error', 'Ese enlace ya no sirve. Genera uno nuevo.');
      const shown = invitation(c, player, token, str(body, 'desde') === 'lista' ? 'lista' : 'ficha');
      const typed = str(body, 'email');
      const parsed = parseEmail(typed);
      const email = parsed.ok ? checkNewEmail(repo, player.id, parsed.value) : parsed;
      if (!email.ok) return showInvite(c, player, { ...shown, email: typed, result: { ok: false, text: email.error } });
      const sent = await sendQuietly(
        deps.mailer,
        compose(
          email.value,
          'Crea tu cuenta de Torneos Dota',
          [`Hola, ${player.name}. Ya estás en la lista de jugadores de Torneos Dota.`, 'Crea tu cuenta para ver los torneos e inscribirte. El enlace vale por 48 horas.'],
          { label: 'Crear mi cuenta', url: shown.link },
        ),
      );
      const result = sent
        ? { ok: true, text: `Invitación enviada a ${email.value}.` }
        : { ok: false, text: 'No se pudo enviar el correo. Copia el enlace y envíaselo por donde conversen.' };
      return showInvite(c, player, { ...shown, email: email.value, result });
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/invitar/anular',
    withPlayer((c, player) => {
      repo.deletePlayerInvite(player.id);
      return back(c, player, 'ok', 'Invitación anulada.');
    }),
  );

  const onAccount = (handle: (c: Context<AdminEnv>, player: PoolPlayer) => Response | Promise<Response>) =>
    withPlayer((c, player) => (player.account === 'con' ? handle(c, player) : back(c, player, 'error', `«${player.name}» no tiene cuenta.`)));

  app.post(
    '/jugadores/:id{[0-9]+}/correo',
    onAccount(async (c, player) => {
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
    onAccount((c, player) => {
      repo.setPlayerBlocked(player.id, true);
      return back(c, player, 'ok', `La cuenta de ${player.name} quedó bloqueada.`);
    }),
  );

  app.post(
    '/jugadores/:id{[0-9]+}/desbloquear',
    onAccount((c, player) => {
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
