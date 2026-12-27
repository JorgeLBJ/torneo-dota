import { Hono, type Context } from 'hono';
import type { PoolPlayer, RegistrationRow } from '../../db/repository.js';
import { askingWarnings, correctionMessage, correctionReasons, isPending } from '../../domain/payment-review.js';
import { isUnchecked, mmrToCheck, normalizeRoles, parseAccountId, parseMmrInput } from '../../domain/pool.js';
import { isPayMethod } from '../../domain/registrations.js';
import { publicOrigin } from '../../security.js';
import { askDota, playerWithDotaId } from '../../services/accounts.js';
import { deliveryText, notify, sendReminder, unreachable, type Delivery, type Notice } from '../../services/notices.js';
import { keepChoices, keepMmr, newerClaim, saveRecord } from '../../services/player-admin.js';
import {
  askCorrection,
  checkSeen,
  confirmRegistration,
  endRegistration,
  paymentCase,
  remindedSince,
  setRefund,
  undoConfirmation,
} from '../../services/registrations.js';
import { positiveInt, rawStr, readBody, str, strList, type Body } from '../form.js';
import type { AdminEnv, Deps } from '../context.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { ReviewView, type CorroborateBox, type DialogState, type Done, type OpenDialog } from '../views/payment-review.js';

const DIALOGS: readonly OpenDialog[] = ['observar', 'rechazar', 'anular', 'confirmar'];
const DELIVERIES: readonly Delivery[] = ['sent', 'failed', 'none'];

/** The toast after confirming, while that confirmation still stands. */
export function doneFrom(deps: Deps, c: Context<AdminEnv>): Done | undefined {
  const registration = deps.repo.getRegistration(positiveInt(c.req.query('done') ?? '') ?? 0);
  if (!registration || registration.state !== 'confirmado' || registration.source !== 'web') return undefined;
  const delivery = DELIVERIES.find((item) => item === c.req.query('aviso')) ?? 'none';
  return {
    registration,
    confirmed: deps.repo.countRegistrations(registration.tournamentId).confirmado,
    seats: deps.repo.getTournamentById(registration.tournamentId)!.seats,
    told: deliveryText(registration, delivery),
  };
}

interface Show {
  dialog?: DialogState;
  corroborate?: Pick<CorroborateBox, 'values' | 'answer' | 'error'>;
  status?: 200 | 400;
}

const choices = (typed: { region: string; roles: string[] }, was: string, player: PoolPlayer) => {
  const { region, roles } = keepChoices(typed, was, player);
  return { region, roles: normalizeRoles(roles) };
};

/** The review of one payment, what the admin decides about it, and its screenshot: /admin/pagos/:id. */
export function paymentReviewRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  const found = (c: Context<AdminEnv>): RegistrationRow | undefined => repo.getRegistration(positiveInt(c.req.param('id') ?? '') ?? 0);
  const adminName = (c: Context<AdminEnv>) => c.get('admin').username;
  const playerUrl = (c: Context<AdminEnv>, id: number) => `${publicOrigin(c, deps.config)}/cuenta/inscripciones/${id}`;
  const listUrl = (registration: RegistrationRow, state: string) => `/admin/pagos?estado=${state}&torneo=${registration.tournamentId}`;
  const reviewUrl = (id: number) => `/admin/pagos/${id}`;
  const queueOf = (tournamentId: number) => repo.listRegistrations({ tournamentId, state: 'revision' });

  const changed = (registration: RegistrationRow) => {
    deps.events.registrationsChanged();
    deps.events.tournamentChanged(registration.tournamentId);
  };

  /** Where cancelling leaves the player, said before doing it. */
  function leaves(registration: RegistrationRow): string {
    const { tournamentId, playerId, tournamentName } = registration;
    const draft = repo.getDraftState(tournamentId);
    if (draft?.participants.some((participant) => participant.id === playerId)) {
      if (draft.settings.status !== 'open') return 'La previa ya se sorteó: si tiene equipo, sigue en él hasta que lo cambies.';
      if (draft.captains.some((captain) => captain.playerId === playerId)) return 'Es capitán en la previa: sale de ella y su equipo queda sin capitán.';
      if (draft.picks.some((pick) => pick.playerId === playerId)) return 'Ya le tocó equipo en la previa: sale de ella y su equipo queda con un lugar vacío.';
      return 'La previa aún no se sorteó: sale de sus participantes.';
    }
    const member = repo.listTeamPlayers(tournamentId).find((item) => item.playerId === playerId);
    const team = member && repo.listTeams(tournamentId).find((item) => item.id === member.teamId);
    return team
      ? `Sale del equipo «${team.name}» y, si es su capitán, deja la capitanía. El equipo queda con un lugar vacío.`
      : `Sale de los jugadores disponibles de ${tournamentName}.`;
  }

  function show(c: Context<AdminEnv>, registration: RegistrationRow, { dialog, corroborate, status }: Show = {}) {
    const review = paymentCase(repo, registration);
    const { player, tournament } = review;
    const box: CorroborateBox | undefined =
      !registration.checked && isPending(registration.state)
        ? {
            values: { dota: String(player.accountId ?? ''), mmr: String(mmrToCheck(player) ?? ''), region: player.region ?? '', roles: player.roles },
            ...corroborate,
            regions: repo.listPoolRegions(),
            cuts: repo.listMedalCuts(),
          }
        : undefined;
    return renderPage(
      c,
      deps,
      { title: `Pago de ${registration.playerName}`, active: 'pagos', assets: ['payments.css', 'payments.js'], status },
      <ReviewView
        review={review}
        timeZone={tournament.timezone}
        unreachable={unreachable(repo, registration.playerId)}
        events={repo.listRegistrationEvents(registration.id)}
        holder={isPayMethod(registration.method) ? repo.getPaymentMethod(registration.method).holder : null}
        queue={queueOf(registration.tournamentId)}
        leaves={leaves(registration)}
        reminded={remindedSince(repo, registration.id, deps.now())}
        dialog={dialog ?? { open: DIALOGS.find((item) => item === c.req.query('abrir')) }}
        corroborate={box}
        done={doneFrom(deps, c)}
      />,
    );
  }

  const notFound = (c: Context<AdminEnv>) =>
    renderPage(
      c,
      deps,
      { title: 'Pago no encontrado', active: 'pagos', status: 404 },
      <>
        <p>
          <a href="/admin/pagos">← Pagos</a>
        </p>
        <h1>Pago no encontrado</h1>
        <p class="sub">Ese pago no existe.</p>
      </>,
    );

  app.get('/pagos/:id{[0-9]+}', async (c) => {
    const registration = found(c);
    if (!registration) return notFound(c);
    if (c.req.query('consultar') !== '1') return show(c, registration);
    const dota = (c.req.query('dota') ?? '').trim();
    const valuesFor = (player: PoolPlayer) => ({
      dota,
      mmr: keepMmr((c.req.query('mmr') ?? '').trim(), c.req.query('asked'), player),
      ...choices({ region: c.req.query('region') ?? '', roles: c.req.queries('roles') ?? [] }, c.req.query('was') ?? '', player),
    });
    const id = parseAccountId(dota);
    if (!id.ok || id.value === null) {
      return show(c, registration, { corroborate: { values: valuesFor(repo.getPoolPlayer(registration.playerId)!), error: { field: 'dota', text: id.ok ? 'Falta el ID de Dota. Es el número de «amigo» del juego.' : id.error } } });
    }
    const answer = await askDota(deps.player, id.value);
    // Read only now: the player may have changed their record while Dota answered.
    const player = repo.getPoolPlayer(registration.playerId)!;
    // Asking saves nothing about somebody else's ID: only the player's own is brought up to date.
    if (answer.ok && id.value === player.accountId) {
      repo.syncPoolPlayer(player.id, {
        dotaNick: answer.summary.nick ?? player.dotaNick,
        apiRankTier: answer.summary.rankTier,
        apiLeaderboardRank: answer.summary.leaderboardRank,
        apiSyncedAt: deps.now().toISOString(),
      });
    }
    return show(c, registration, {
      corroborate: {
        values: valuesFor(player),
        answer: answer.ok ? answer.summary : { problem: answer.reason === 'missing' ? 'Dota no encuentra ese ID. Revísalo.' : 'Dota no responde ahora. Inténtalo de nuevo.' },
      },
    });
  });

  app.get('/pagos/:id{[0-9]+}/captura/:proof{[0-9]+}', (c) => {
    const image = repo.getRegistrationProof(Number(c.req.param('id')), Number(c.req.param('proof')));
    if (!image) return c.text('No encontrado.', 404);
    return c.body(new Uint8Array(image), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  });

  /**
   * A decision on the payment the admin was looking at: `seen` is its state and screenshot then, so a form filled in
   * before it changed applies nothing.
   */
  const decision = (verb: string, run: (c: Context<AdminEnv>, registration: RegistrationRow, body: Body) => Response | Promise<Response>) =>
    app.post(`/pagos/:id{[0-9]+}/${verb}`, async (c) => {
      const registration = found(c);
      if (!registration) return notFound(c);
      const body = await readBody(c);
      const seen = checkSeen(repo, registration.id, str(body, 'seen'));
      if (!seen.ok) {
        setFlash(c, 'error', seen.error);
        return c.redirect(reviewUrl(registration.id), 303);
      }
      return run(c, registration, body);
    });

  const refuse = (c: Context<AdminEnv>, id: number, error: string) => {
    setFlash(c, 'error', error);
    return c.redirect(reviewUrl(id), 303);
  };

  /** After a decision: everybody watching learns it, the player is told, and the admin reads what happened with the email. */
  async function tell(c: Context<AdminEnv>, registration: RegistrationRow, notice: Notice, happened: string, to: string) {
    changed(registration);
    const delivery = await notify({ repo, mailer: deps.mailer }, registration, notice, playerUrl(c, registration.id));
    setFlash(c, delivery === 'sent' ? 'ok' : 'warn', `${happened} ${deliveryText(registration, delivery)}`);
    return c.redirect(to, 303);
  }

  decision('confirmar', async (c, registration, body) => {
    const read = str(body, 'ack').split(',');
    if (askingWarnings(paymentCase(repo, registration).warnings).some((warning) => !read.includes(warning))) {
      return c.redirect(`${reviewUrl(registration.id)}?abrir=confirmar`, 303);
    }
    const before = queueOf(registration.tournamentId);
    const confirmed = confirmRegistration(repo, registration.id, adminName(c), deps.now());
    if (!confirmed.ok) return refuse(c, registration.id, confirmed.error);
    changed(registration);
    const delivery = await notify({ repo, mailer: deps.mailer }, confirmed.value.registration, 'confirmado', playerUrl(c, registration.id));
    // On to the next one waiting: the one that followed it, or else the oldest.
    const at = before.findIndex((item) => item.id === registration.id);
    const next = before[at + 1] ?? before.find((item) => item.id !== registration.id);
    const done = `done=${registration.id}&aviso=${delivery}`;
    return c.redirect(next ? `${reviewUrl(next.id)}?${done}` : `/admin/pagos?torneo=${registration.tournamentId}&${done}`, 303);
  });

  const keptNote = (keptInTeam: boolean): string => (keptInTeam ? ' Sigue en su equipo del sorteo: cámbialo en la previa.' : '');

  decision('deshacer', (c, registration) => {
    const undone = undoConfirmation(repo, registration.id, adminName(c));
    if (!undone.ok) return refuse(c, registration.id, undone.error);
    return tell(c, undone.value.registration, 'reabierto', `El pago de ${registration.playerName} volvió a revisión.${keptNote(undone.value.keptInTeam)}`, reviewUrl(registration.id));
  });

  decision('observar', (c, registration, body) => {
    const reasons = correctionReasons(registration);
    const reason = Number(str(body, 'reason'));
    const message = correctionMessage(reasons, reason, Number(str(body, 'suggested')), rawStr(body, 'message'));
    const asked = askCorrection(repo, registration.id, message, adminName(c), deps.now());
    if (!asked.ok) return show(c, registration, { dialog: { open: 'observar', error: asked.error, typed: message, reason }, status: 400 });
    return tell(c, asked.value, 'observado', `Pediste la corrección a ${registration.playerName}.`, listUrl(registration, 'observado'));
  });

  decision('rechazar', (c, registration, body) => {
    const reason = rawStr(body, 'reason');
    const refund = str(body, 'arrived') === 'no' ? 'no' : str(body, 'refunded') === '1' ? 'hecha' : 'pendiente';
    const ended = endRegistration(repo, registration.id, 'rechazar', { reason, refund }, adminName(c), deps.now());
    if (!ended.ok) return show(c, registration, { dialog: { open: 'rechazar', error: ended.error, typed: reason, arrived: str(body, 'arrived') !== 'no', answered: str(body, 'answered') === '1', refunded: str(body, 'refunded') === '1' }, status: 400 });
    return tell(c, ended.value.registration, 'rechazado', `Rechazaste el pago de ${registration.playerName}.${keptNote(ended.value.keptInTeam)}`, listUrl(registration, 'anulado'));
  });

  decision('anular', (c, registration, body) => {
    const reason = rawStr(body, 'reason');
    const refund = str(body, 'refunded') === '1' ? 'hecha' : 'pendiente';
    const ended = endRegistration(repo, registration.id, 'anular', { reason, refund }, adminName(c), deps.now());
    if (!ended.ok) return show(c, registration, { dialog: { open: 'anular', error: ended.error, typed: reason, refunded: refund === 'hecha' }, status: 400 });
    return tell(c, ended.value.registration, 'anulado', `Anulaste la inscripción de ${registration.playerName}.${keptNote(ended.value.keptInTeam)}`, listUrl(registration, 'anulado'));
  });

  app.post('/pagos/:id{[0-9]+}/recordatorio', async (c) => {
    const registration = found(c);
    if (!registration) return notFound(c);
    const body = await readBody(c);
    const sent = await sendReminder({ repo, mailer: deps.mailer }, registration.id, playerUrl(c, registration.id), adminName(c), deps.now());
    if (sent.ok) deps.events.registrationsChanged();
    setFlash(c, sent.ok ? 'ok' : 'error', sent.ok ? sent.value : sent.error);
    return c.redirect(str(body, 'volver') === 'lista' ? listUrl(registration, 'observado') : reviewUrl(registration.id), 303);
  });

  app.post('/pagos/:id{[0-9]+}/devolucion', async (c) => {
    const registration = found(c);
    if (!registration) return notFound(c);
    const body = await readBody(c);
    const refunded = setRefund(repo, registration.id, true, adminName(c));
    if (refunded.ok) changed(registration);
    setFlash(c, refunded.ok ? 'ok' : 'error', refunded.ok ? `Devolución a ${registration.playerName} marcada como hecha.` : refunded.error);
    return c.redirect(str(body, 'volver') === 'lista' ? listUrl(registration, 'anulado') : reviewUrl(registration.id), 303);
  });

  decision('corroborar', (c, registration, body) => {
    const player = repo.getPoolPlayer(registration.playerId)!;
    const values = { dota: str(body, 'dota'), mmr: str(body, 'mmr'), ...choices({ region: str(body, 'region'), roles: strList(body, 'roles') }, str(body, 'was'), player) };
    const wrong = (field: 'dota' | 'mmr', text: string) =>
      show(c, registration, { corroborate: { values: { ...values, mmr: keepMmr(values.mmr, str(body, 'asked'), player) }, error: { field, text } }, status: 400 });
    const dota = parseAccountId(values.dota);
    if (!dota.ok) return wrong('dota', dota.error);
    if (dota.value === null) return wrong('dota', 'Falta el ID de Dota. Es obligatorio para corroborar.');
    const owner = playerWithDotaId(repo, dota.value);
    if (owner && owner.id !== player.id) return wrong('dota', `Ese ID de Dota ya es de ${owner.name}.`);
    const mmr = parseMmrInput(values.mmr);
    if (!mmr.ok) return wrong('mmr', mmr.error);
    const region = repo.listPoolRegions().some((item) => item.code === values.region) ? values.region : null;
    const { name, notes } = player;
    const saved = saveRecord(repo, player, { name, notes, region, roles: values.roles, accountId: dota.value, mmr: mmr.value }, adminName(c), { asked: str(body, 'asked') || null });
    changed(registration);
    if (isUnchecked(saved)) {
      setFlash(c, 'warn', newerClaim(saved));
      return c.redirect(reviewUrl(registration.id), 303);
    }
    const said = registration.mmrDeclared ? registration.mmr : registration.mmrStated;
    const was = said !== null && said !== mmr.value ? ` (el jugador indicó ${said.toLocaleString('es-PE')})` : '';
    setFlash(c, 'ok', `Corroboraste a ${player.name}: ID de Dota ${dota.value}, ${mmr.value.toLocaleString('es-PE')} MMR${was}.`);
    return c.redirect(reviewUrl(registration.id), 303);
  });

  return app;
}
