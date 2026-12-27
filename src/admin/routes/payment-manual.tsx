import { Hono, type Context } from 'hono';
import type { Tournament } from '../../db/repository.js';
import { matchesSearch } from '../../domain/pool.js';
import { isFree, MESSAGE_MAX, moneyInput, parsePaidAmount } from '../../domain/registrations.js';
import { utcToZoned } from '../../format/timezone.js';
import { readPictureForm, type SentPicture } from '../../images/picture-form.js';
import { processProofImage } from '../../images/process.js';
import { publicOrigin } from '../../security.js';
import { deliveryText, notify } from '../../services/notices.js';
import { registerByHand, type ManualEntry } from '../../services/registrations.js';
import type { AdminEnv, Deps } from '../context.js';
import { setFlash } from '../flash.js';
import { isDate, positiveInt, rawStr, str } from '../form.js';
import { renderPage } from '../render.js';
import { FILTER_METHODS } from '../views/payments.js';
import { ManualView, type ManualErrors, type ManualValues } from '../views/payment-manual.js';

interface Show {
  values: ManualValues;
  errors?: ManualErrors;
  q?: string;
  status?: 200 | 400;
}

const valuesFrom = (read: (key: keyof ManualValues) => string): ManualValues => ({
  player: read('player'),
  kind: read('kind') === 'exonerado' ? 'exonerado' : 'efectivo',
  method: read('method'),
  amount: read('amount'),
  paidOn: read('paidOn'),
  note: read('note'),
  reason: read('reason'),
  arrived: read('arrived'),
});

/** Registering somebody by hand: /admin/pagos/manual. */
export function paymentManualRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  const tournaments = () => repo.listTournaments().filter((t) => !t.archivedAt);
  const today = (tournament: Tournament) => utcToZoned(deps.now().toISOString(), tournament.timezone).date;

  function show(c: Context<AdminEnv>, tournament: Tournament, { values, errors = {}, q = '', status }: Show) {
    const regions = new Map(repo.listPoolRegions().map((region) => [region.code, region.label]));
    const registrations = repo.listRegistrations({ tournamentId: tournament.id });
    const live = new Map(registrations.filter((r) => r.state !== 'anulado').map((r) => [r.playerId, r]));
    const known = new Set(registrations.map((r) => r.playerId));
    const registry = repo.listPoolPlayers();
    // Those who can be chosen first; whoever is already in, last. Whoever the search leaves out is sent hidden: the
    // browser filters over these rows, also after another tournament is chosen with something typed.
    const players = registry
      .map((player) => ({ player, match: matchesSearch(`${player.name} ${player.email} ${player.accountId ?? ''}`, q), live: live.get(player.id), cancelled: known.has(player.id) && !live.has(player.id), regionLabel: regions.get(player.region ?? '') ?? 'Sin región' }))
      .sort((a, b) => Number(a.live?.state === 'confirmado') - Number(b.live?.state === 'confirmado'));
    return renderPage(
      c,
      deps,
      { title: 'Inscribir a mano', active: 'pagos', assets: ['payments.css', 'payments.js'], status },
      <ManualView
        seen={repo.lastRegistrationEvent()}
        tournaments={tournaments()}
        tournament={tournament}
        players={players}
        empty={registry.length === 0}
        q={q}
        values={values}
        errors={errors}
        confirmed={repo.countRegistrations(tournament.id).confirmado}
        today={today(tournament)}
        cuts={repo.listMedalCuts()}
      />,
    );
  }

  const blank = (tournament: Tournament): ManualValues => ({
    ...valuesFrom(() => ''),
    method: 'efectivo',
    amount: moneyInput(tournament.feePen),
    paidOn: today(tournament),
  });

  app.get('/pagos/manual', (c) => {
    const list = tournaments();
    const asked = positiveInt(c.req.query('torneo') ?? '');
    const tournament = list.find((t) => t.id === asked) ?? list.find((t) => t.isActive) ?? list[0];
    if (!tournament) {
      setFlash(c, 'error', 'Crea un torneo antes de inscribir a alguien.');
      return c.redirect('/admin/torneos', 303);
    }
    const q = (c.req.query('q') ?? '').trim().slice(0, 60);
    const player = String(positiveInt(c.req.query('jugador') ?? '') ?? '');
    return show(c, tournament, { values: { ...blank(tournament), player }, q });
  });

  function entryFrom(tournament: Tournament, picture: SentPicture | null, values: ManualValues, errors: ManualErrors): ManualEntry | null {
    if (values.kind === 'exonerado') {
      if (values.reason === '') errors.reason = 'Falta el motivo. Escribe por qué no paga.';
      else if (values.reason.length > MESSAGE_MAX) errors.reason = `El motivo admite hasta ${MESSAGE_MAX} caracteres.`;
      return { method: 'exonerado', amount: 0, paidOn: null, note: values.reason, proof: null };
    }
    const method = FILTER_METHODS.find((item) => item === values.method);
    if (!method) errors.method = 'Elige el medio de pago.';
    // A tournament without cost may take 0.
    const amount = isFree(tournament) && /^0([.,]0{1,2})?$/.test(values.amount) ? { ok: true as const, value: 0 } : parsePaidAmount(values.amount, 'Escribe el monto que recibiste, en números.');
    if (!amount.ok) errors.amount = amount.error;
    if (!isDate(values.paidOn) || values.paidOn > today(tournament)) errors.paidOn = 'Escribe la fecha del pago; no puede ser futura.';
    if (values.note.length > MESSAGE_MAX) errors.note = `La nota admite hasta ${MESSAGE_MAX} caracteres.`;
    let proof: Uint8Array | null = null;
    if (picture && picture.image !== 'refused') {
      if (picture.image.ok) proof = picture.image.value;
      else errors.proof = picture.image.error;
    }
    if (!method || !amount.ok) return null;
    return { method, amount: amount.value, paidOn: values.paidOn, note: values.note || null, proof };
  }

  app.post('/pagos/manual', async (c) => {
    const { body, picture } = await readPictureForm(c, 'proof', processProofImage);
    const tournament = tournaments().find((t) => t.id === positiveInt(str(body, 'torneo')));
    if (!tournament) {
      setFlash(c, 'error', 'Ese torneo ya no existe.');
      return c.redirect('/admin/pagos/manual', 303);
    }
    const values = valuesFrom((key) => (key === 'note' || key === 'reason' ? rawStr(body, key).trim() : str(body, key)));
    const errors: ManualErrors = {};
    const entry = entryFrom(tournament, picture, values, errors);
    const player = repo.getPoolPlayer(positiveInt(values.player) ?? 0);
    if (!player) errors.player = 'Elige un jugador de la lista.';
    const live = player && repo.getLiveRegistration(tournament.id, player.id);
    if (live && live.state !== 'confirmado' && repo.lastRegistrationEvent(live.id) > (positiveInt(str(body, 'seen')) ?? 0)) {
      errors.player = `El pago de ${player.name} cambió mientras llenabas el formulario. Revisa y vuelve a inscribir.`;
      // Whatever was answered about the money was about another payment, or about none.
      values.arrived = '';
    }
    const again = () => show(c, tournament, { values, errors, status: 400 });
    if (Object.keys(errors).length > 0 || !entry || !player) return again();

    const done = registerByHand(repo, tournament.id, player, { ...entry, replacedArrived: values.arrived !== 'no' }, c.get('admin').username, deps.now());
    if (!done.ok) {
      errors.player = done.error;
      return again();
    }
    deps.events.registrationsChanged();
    deps.events.tournamentChanged(tournament.id);
    const { registration } = done.value;
    const url = `${publicOrigin(c, deps.config)}/cuenta/inscripciones/${registration.id}`;
    const delivery = await notify({ repo, mailer: deps.mailer }, registration, 'confirmado', url);
    setFlash(c, delivery === 'sent' ? 'ok' : 'warn', `${registration.playerName} quedó inscrito en ${tournament.name}. ${deliveryText(registration, delivery)}`);
    return c.redirect(`/admin/t/${tournament.id}/inscritos`, 303);
  });

  return app;
}
