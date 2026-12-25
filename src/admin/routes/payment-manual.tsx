import { Hono, type Context } from 'hono';
import type { PoolPlayer, Tournament } from '../../db/repository.js';
import { DEFAULT_REGION, matchesSearch, parseAccountId, parseMmrInput, parsePlayerName } from '../../domain/pool.js';
import { isFree, MESSAGE_MAX, moneyInput, parsePaidAmount } from '../../domain/registrations.js';
import { utcToZoned } from '../../format/timezone.js';
import { readPictureForm, type SentPicture } from '../../images/picture-form.js';
import { processProofImage } from '../../images/process.js';
import { publicOrigin } from '../../security.js';
import { askDota, playerWithDotaId } from '../../services/accounts.js';
import { deliveryText, notify } from '../../services/notices.js';
import { registerByHand, type ManualEntry } from '../../services/registrations.js';
import type { AdminEnv, Deps } from '../context.js';
import { setFlash } from '../flash.js';
import { isDate, positiveInt, rawStr, str } from '../form.js';
import { renderPage } from '../render.js';
import { FILTER_METHODS } from '../views/payments.js';
import { ManualView, type ManualErrors, type ManualProps, type ManualValues } from '../views/payment-manual.js';

interface Show {
  values: ManualValues;
  errors?: ManualErrors;
  answer?: ManualProps['answer'];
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
  dota: read('dota'),
  name: read('name'),
  mmr: read('mmr'),
  arrived: read('arrived'),
});

/** Registering somebody by hand: /admin/pagos/manual. */
export function paymentManualRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  const tournaments = () => repo.listTournaments().filter((t) => !t.archivedAt);
  const today = (tournament: Tournament) => utcToZoned(deps.now().toISOString(), tournament.timezone).date;

  function show(c: Context<AdminEnv>, tournament: Tournament, { values, errors = {}, answer, q = '', status }: Show) {
    const regions = new Map(repo.listPoolRegions().map((region) => [region.code, region.label]));
    const registrations = repo.listRegistrations({ tournamentId: tournament.id });
    const live = new Map(registrations.filter((r) => r.state !== 'anulado').map((r) => [r.playerId, r]));
    const known = new Set(registrations.map((r) => r.playerId));
    // Those who can be chosen first; whoever is already in, last.
    const players = repo
      .listPoolPlayers()
      .filter((player) => matchesSearch(`${player.name} ${player.email ?? ''} ${player.accountId ?? ''}`, q))
      .map((player) => ({ player, live: live.get(player.id), cancelled: known.has(player.id) && !live.has(player.id), regionLabel: regions.get(player.region ?? '') ?? 'Sin región' }))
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
        q={q}
        values={values}
        errors={errors}
        confirmed={repo.countRegistrations(tournament.id).confirmado}
        today={today(tournament)}
        cuts={repo.listMedalCuts()}
        answer={answer}
      />,
    );
  }

  const blank = (tournament: Tournament): ManualValues => ({
    ...valuesFrom(() => ''),
    method: 'efectivo',
    amount: moneyInput(tournament.feePen),
    paidOn: today(tournament),
  });

  app.get('/pagos/manual', async (c) => {
    const list = tournaments();
    const asked = positiveInt(c.req.query('torneo') ?? '');
    const tournament = list.find((t) => t.id === asked) ?? list.find((t) => t.isActive) ?? list[0];
    if (!tournament) {
      setFlash(c, 'error', 'Crea un torneo antes de inscribir a alguien.');
      return c.redirect('/admin/torneos', 303);
    }
    const q = (c.req.query('q') ?? '').trim().slice(0, 60);
    if (c.req.query('consultar') !== '1') {
      const player = String(positiveInt(c.req.query('jugador') ?? '') ?? '');
      return show(c, tournament, { values: { ...blank(tournament), player }, q });
    }

    const values = valuesFrom((key) => c.req.query(key) ?? '');
    const id = parseAccountId(values.dota);
    if (!id.ok || id.value === null) {
      return show(c, tournament, { values, errors: { dota: id.ok ? 'Escribe el ID de Dota para consultarlo: es el número de «amigo» del juego.' : id.error } });
    }
    const owner = playerWithDotaId(repo, id.value);
    if (owner) return show(c, tournament, { values, errors: { dota: taken(tournament, owner) } });
    const answer = await askDota(deps.player, id.value);
    if (!answer.ok) {
      return show(c, tournament, { values, answer: { problem: answer.reason === 'missing' ? 'Dota no encuentra ese ID. Revísalo.' : 'Dota no responde ahora. Escribe tú el nombre.' } });
    }
    // The nickname fills the name in; one already typed stays.
    return show(c, tournament, { values: { ...values, name: values.name || (answer.summary.nick ?? '') }, answer: answer.summary });
  });

  function taken(tournament: Tournament, owner: PoolPlayer): string {
    const inside = repo.getLiveRegistration(tournament.id, owner.id)?.state === 'confirmado';
    return `Ese ID de Dota ya es de ${owner.name}${inside ? `, que ya está inscrito en ${tournament.name}.` : '. Búscalo en la lista.'}`;
  }

  /** The data of a new player, or what is wrong with each field. */
  function newPlayer(tournament: Tournament, values: ManualValues, errors: ManualErrors) {
    const dota = parseAccountId(values.dota);
    if (values.dota === '') errors.dota = 'Falta el ID de Dota. Es obligatorio para registrar a un jugador.';
    else if (!dota.ok) errors.dota = dota.error;
    else {
      const owner = playerWithDotaId(repo, dota.value!);
      if (owner) errors.dota = taken(tournament, owner);
    }
    const name = parsePlayerName(values.name);
    if (!name.ok) errors.name = values.name === '' ? 'Falta el nombre en el torneo.' : name.error;
    const mmr = parseMmrInput(values.mmr);
    if (!mmr.ok) errors.mmr = values.mmr === '' ? 'Falta el MMR. Es obligatorio; si no tiene, pon 0.' : mmr.error;
    if (errors.dota || !dota.ok || !name.ok || !mmr.ok) return null;
    return { name: name.value, accountId: dota.value, mmr: mmr.value, region: DEFAULT_REGION, status: 'confirmado' as const, notes: null, roles: [] };
  }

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
    const creating = values.player === 'new';
    const input = creating ? newPlayer(tournament, values, errors) : null;
    const existing = creating ? undefined : repo.getPoolPlayer(positiveInt(values.player) ?? 0);
    if (!creating && !existing) errors.player = 'Elige un jugador de la lista.';
    const live = existing && repo.getLiveRegistration(tournament.id, existing.id);
    if (existing && live && live.state !== 'confirmado' && repo.lastRegistrationEvent(live.id) > (positiveInt(str(body, 'seen')) ?? 0)) {
      errors.player = `El pago de ${existing.name} cambió mientras llenabas el formulario. Revisa y vuelve a inscribir.`;
      // Whatever was answered about the money was about another payment, or about none.
      values.arrived = '';
    }
    const again = () => show(c, tournament, { values, errors, status: 400 });
    if (Object.keys(errors).length > 0 || !entry) return again();

    const admin = c.get('admin').username;
    // The new player and their registration are one step: never a player left behind without it.
    const done = repo.transaction(() => {
      const player = existing ?? repo.createPoolPlayer(input!, { author: admin });
      const result = registerByHand(repo, tournament.id, player, { ...entry, replacedArrived: values.arrived !== 'no' }, admin, deps.now());
      // A refusal is an answer, not an exception, so it does not undo what was written before it.
      if (!result.ok && !existing) repo.deletePoolPlayer(player.id);
      return result;
    });
    if (!done.ok) {
      errors.player = done.error;
      return again();
    }
    deps.events.registrationsChanged();
    deps.events.tournamentChanged(tournament.id);
    const { registration } = done.value;
    const url = `${publicOrigin(c, deps.config)}/cuenta/inscripciones/${registration.id}`;
    const delivery = await notify({ repo, mailer: deps.mailer }, registration, 'confirmado', url);
    setFlash(c, delivery === 'failed' ? 'warn' : 'ok', `${registration.playerName} quedó inscrito en ${tournament.name}. ${deliveryText(repo, registration, delivery)}`);
    return c.redirect(`/admin/t/${tournament.id}/inscritos`, 303);
  });

  return app;
}
