import type { Context } from 'hono';
import { Hono } from 'hono';
import { rawStr, str, strList, positiveInt, type Body } from '../../admin/form.js';
import type { RegistrationRow, Tournament } from '../../db/repository.js';
import {
  currencyOf,
  DECIDES_FROM,
  feeOf,
  isFree,
  isPayMethod,
  moneyInput,
  parseOperation,
  parsePaidAmount,
  type PayMethod,
  type RegistrationState,
} from '../../domain/registrations.js';
import { mmrToCheck, normalizeRoles, ROLES_MAX, TOO_MANY_ROLES } from '../../domain/pool.js';
import { readPictureForm, type PictureForm } from '../../images/picture-form.js';
import { processProofImage } from '../../images/process.js';
import { parseOwnMmr } from '../../services/accounts.js';
import { helpLink } from '../../services/help-contact.js';
import { methodsFor } from '../../services/payment-methods.js';
import { checkCanRegister, resubmitRegistration, submitRegistration, type Payment } from '../../services/registrations.js';
import { openTournaments, tournamentCard } from '../../services/tournament-card.js';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { setFlash, takeFlash } from '../flash.js';
import {
  RegisterPage,
  registerPath,
  RegistrationPage,
  registrationPath,
  SentPage,
  UnavailablePage,
  type OwnValues,
  type PayErrors,
  type PayValues,
} from '../views/registration.js';

const TOO_MANY = 'Subiste demasiadas capturas seguidas. Espera unos minutos y vuelve a intentarlo.';
const AGAIN = { title: 'Adjunta la captura otra vez', text: 'Tienes que adjuntar la captura otra vez.' };
const HEADERS = { 'Content-Type': 'image/webp', 'X-Content-Type-Options': 'nosniff' };

type Read =
  | { kind: 'ok'; payment: Payment }
  | { kind: 'limited'; values: PayValues }
  | { kind: 'wrong'; values: PayValues; errors: PayErrors };

/** Registering and paying, one registration, and the private pictures behind them. */
export function registrationRoutes(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  const { repo, now, limits, events } = deps;

  const typed = (body: Body): PayValues => ({
    method: str(body, 'method'),
    amountPen: str(body, 'amount_pen').slice(0, 20),
    amountEur: str(body, 'amount_eur').slice(0, 20),
    operation: rawStr(body, 'operation').trim().slice(0, 60),
  });

  const readForm = (c: Context, playerId: number) => readPictureForm(c, 'proof', processProofImage, () => limits.uploads.consume(`player:${playerId}`));

  /** Checks what was sent; `accepted` are the methods this form may name. */
  function checkPayment({ body, picture }: PictureForm, accepted: readonly PayMethod[]): Read {
    const values = typed(body);
    const proof = picture?.image;
    if (proof === 'refused') return { kind: 'limited', values };
    const errors: PayErrors = {};
    const method = isPayMethod(values.method) && accepted.includes(values.method) ? values.method : null;
    if (!method) errors.method = 'Elige un medio de pago.';
    const amount = parsePaidAmount(method && currencyOf(method) === 'EUR' ? values.amountEur : values.amountPen);
    if (!amount.ok) errors.amount = amount.error;
    const operation = method ? parseOperation(method, values.operation) : null;
    if (operation && !operation.ok) errors.operation = operation.error;
    if (!proof) errors.proof = { title: 'Falta la captura', text: 'Adjunta la captura de tu pago.' };
    else if (!proof.ok) errors.proof = { title: `${picture!.fileName.slice(0, 80)} no se puede adjuntar`, text: proof.error };
    if (method && amount.ok && operation?.ok && proof?.ok) return { kind: 'ok', payment: { method, amount: amount.value, operation: operation.value, proof: proof.value } };
    // A browser never fills a file back in.
    return { kind: 'wrong', values, errors: { ...errors, proof: errors.proof ?? AGAIN } };
  }

  // ---------- 06 Register and pay ----------
  /** The tournament of the address, only while it can be spoken of to players. */
  const tournamentAt = (slug: string): Tournament | undefined => {
    const tournament = repo.getTournamentBySlug(slug);
    return tournament && !tournament.archivedAt && tournament.registration !== 'sin' ? tournament : undefined;
  };
  const gone = (c: Context) => {
    setFlash(c, 'error', 'Ese torneo no está disponible.');
    return c.redirect('/cuenta', 303);
  };

  const registerPage = (
    c: Context<PlayerEnv>,
    tournament: Tournament,
    over: { own?: OwnValues; values?: PayValues; errors?: PayErrors; alert?: string; status?: 400 | 429 } = {},
  ) => {
    const player = c.get('player');
    const card = tournamentCard(repo, tournament, now());
    const data = { player, card, flash: takeFlash(c) };
    if (card.status !== 'abierta') {
      const other = openTournaments(repo, now()).find((item) => item.tournament.id !== tournament.id && !repo.getLiveRegistration(item.tournament.id, player.id));
      return c.html(<UnavailablePage {...data} other={other} />);
    }
    const methods = methodsFor(repo, tournament);
    const wanted = over.values?.method ?? c.req.query('medio');
    const values: PayValues = {
      amountPen: moneyInput(tournament.feePen),
      amountEur: moneyInput(tournament.feeEur),
      operation: '',
      ...over.values,
      method: methods.find((item) => item.method === wanted)?.method ?? methods[0]?.method ?? '',
    };
    const help = helpLink(repo, `Hola, quiero inscribirme en ${tournament.name} y no veo cómo pagar.`);
    const own = over.own ?? { mmr: String(mmrToCheck(player) ?? ''), roles: player.roles };
    return c.html(<RegisterPage {...data} own={own} cuts={repo.listMedalCuts()} methods={methods} values={values} errors={over.errors} alert={over.alert} help={help} />, over.status ?? 200);
  };

  app.get('/torneos/:slug/inscribirme', (c) => {
    const tournament = tournamentAt(c.req.param('slug'));
    if (!tournament) return gone(c);
    const live = repo.getLiveRegistration(tournament.id, c.get('player').id);
    if (!live) return registerPage(c, tournament);
    if (c.req.query('enviada') && live.state === 'revision') {
      return c.html(<SentPage player={c.get('player')} card={tournamentCard(repo, tournament, now())} flash={takeFlash(c)} registration={live} />);
    }
    return c.redirect(registrationPath(live.id), 303);
  });

  app.post('/torneos/:slug/inscribirme', async (c) => {
    const tournament = tournamentAt(c.req.param('slug'));
    if (!tournament) return gone(c);
    const playerId = c.get('player').id;
    const back = registerPath(tournament.slug);
    const live = repo.getLiveRegistration(tournament.id, playerId);
    if (live) {
      setFlash(c, 'warn', 'Ya tienes una inscripción en este torneo.');
      return c.redirect(registrationPath(live.id), 303);
    }
    // Full or closed: the page says so.
    if (!checkCanRegister(repo, tournament, playerId, now()).ok) return c.redirect(back, 303);

    const form = await readForm(c, playerId);
    const typedMmr = str(form.body, 'mmr').slice(0, 20);
    const stated = parseOwnMmr(typedMmr);
    const roles = normalizeRoles(strList(form.body, 'roles'));
    const wrongRoles = roles.length === 0 ? 'Marca al menos un rol.' : roles.length > ROLES_MAX ? TOO_MANY_ROLES : undefined;
    const own: OwnValues = { mmr: typedMmr, roles, errors: { mmr: stated.ok ? undefined : stated.error, roles: wrongRoles } };
    const told = stated.ok && !wrongRoles;
    let payment: Payment | null = null;
    if (isFree(tournament)) {
      // Sent from a page opened while it still had a price: the payment must not vanish without a word.
      if (form.body.method !== undefined) {
        return registerPage(c, tournament, { own, alert: 'Este torneo ahora es gratis: no tienes que pagar. Si ya pagaste, escribe al organizador.', status: 400 });
      }
    } else {
      const read = checkPayment(form, methodsFor(repo, tournament).map((item) => item.method));
      if (read.kind === 'limited') return registerPage(c, tournament, { own, values: read.values, alert: TOO_MANY, status: 429 });
      if (read.kind === 'wrong') return registerPage(c, tournament, { own, values: read.values, errors: read.errors, status: 400 });
      if (!told) return registerPage(c, tournament, { own, values: typed(form.body), errors: { proof: AGAIN }, status: 400 });
      payment = read.payment;
    }
    if (!stated.ok || !told) return registerPage(c, tournament, { own, status: 400 });
    const sent = submitRegistration(repo, tournament.id, playerId, { mmr: stated.value, roles, payment }, now());
    if (!sent.ok) {
      // The price, the places or another submit got in first: show the page as it is now.
      setFlash(c, 'error', sent.error);
      return c.redirect(back, 303);
    }
    events.registrationsChanged();
    return c.redirect(`${back}?enviada=1`, 303);
  });

  // ---------- 07 One registration ----------
  /** The registration of the address, only for its owner: anybody else gets the same 404 as an unknown one. */
  const owned = (c: Context<PlayerEnv>, raw: string): RegistrationRow | undefined => {
    const id = positiveInt(raw);
    const registration = id === null ? undefined : repo.getRegistration(id);
    return registration?.playerId === c.get('player').id ? registration : undefined;
  };

  /** What a corrected payment may name: what the tournament takes now, and what was used the first time. */
  const methodsOfCorrection = (registration: RegistrationRow, tournament: Tournament): PayMethod[] => {
    const accepted = methodsFor(repo, tournament).map((item) => item.method);
    const { method } = registration;
    return isPayMethod(method) && !accepted.includes(method) ? [method, ...accepted] : accepted;
  };

  const registrationPage = (
    c: Context<PlayerEnv>,
    registration: RegistrationRow,
    over: { values?: PayValues; errors?: PayErrors; alert?: string; status?: 400 | 429 } = {},
  ) => {
    const tournament = repo.getTournamentById(registration.tournamentId)!;
    const methods = methodsOfCorrection(registration, tournament);
    const allowed = checkCanRegister(repo, tournament, registration.playerId, now());
    const confirmed = repo
      .listRegistrations({ tournamentId: tournament.id, state: 'confirmado' })
      .sort((a, b) => (a.decidedAt ?? '').localeCompare(b.decidedAt ?? '') || a.id - b.id);
    const place = confirmed.findIndex((row) => row.id === registration.id) + 1;
    const method = isPayMethod(registration.method) && methods.includes(registration.method) ? registration.method : (methods[0] ?? 'yape');
    // What was sent the first time, or the price for who now pays in the other currency.
    const amount = (currency: 'PEN' | 'EUR') => moneyInput(currency === registration.currency ? registration.amount : feeOf(tournament, currency));
    const values = over.values ?? { method, amountPen: amount('PEN'), amountEur: amount('EUR'), operation: registration.operation ?? '' };
    return c.html(
      <RegistrationPage
        player={c.get('player')}
        flash={takeFlash(c)}
        registration={registration}
        tournament={tournament}
        events={repo.listRegistrationEvents(registration.id)}
        dates={tournamentCard(repo, tournament, now()).dates}
        blocked={tournament.archivedAt ? 'Las inscripciones están cerradas.' : allowed.ok ? null : allowed.error}
        place={place > 0 && place <= tournament.seats ? place : null}
        methods={methods}
        values={values}
        errors={over.errors}
        alert={over.alert}
        resent={Boolean(c.req.query('reenviada')) && registration.state === 'revision'}
        fromPayments={c.req.query('desde') === 'pagos'}
      />,
      over.status ?? 200,
    );
  };

  app.get('/inscripciones/:id', (c) => {
    const registration = owned(c, c.req.param('id'));
    return registration ? registrationPage(c, registration) : c.notFound();
  });

  app.post('/inscripciones/:id', async (c) => {
    const registration = owned(c, c.req.param('id'));
    if (!registration) return c.notFound();
    const path = registrationPath(registration.id);
    // Decided meanwhile (or never paid): the service says why, without reading the picture.
    const open: readonly RegistrationState[] = DECIDES_FROM.reenviar;
    if (!open.includes(registration.state) || registration.method === 'gratis') {
      setFlash(c, 'error', 'Este pago ya cambió de estado. Mira cómo quedó antes de seguir.');
      return c.redirect(path, 303);
    }
    const tournament = repo.getTournamentById(registration.tournamentId)!;
    if (tournament.archivedAt) {
      setFlash(c, 'error', 'Las inscripciones están cerradas.');
      return c.redirect(path, 303);
    }
    const read = checkPayment(await readForm(c, registration.playerId), methodsOfCorrection(registration, tournament));
    if (read.kind === 'limited') return registrationPage(c, registration, { values: read.values, alert: TOO_MANY, status: 429 });
    if (read.kind === 'wrong') return registrationPage(c, registration, { values: read.values, errors: read.errors, status: 400 });
    const sent = resubmitRegistration(repo, registration.id, read.payment, now());
    if (!sent.ok) {
      setFlash(c, 'error', sent.error);
      return c.redirect(path, 303);
    }
    events.registrationsChanged();
    return c.redirect(`${path}?reenviada=1`, 303);
  });

  // ---------- Private pictures ----------
  app.get('/capturas/:registration/:proof', (c) => {
    const registration = owned(c, c.req.param('registration'));
    const proof = positiveInt(c.req.param('proof'));
    const image = registration && proof !== null ? repo.getRegistrationProof(registration.id, proof) : undefined;
    return image ? c.body(new Uint8Array(image), 200, HEADERS) : c.notFound();
  });

  app.get('/qr/yape', (c) => {
    // A hidden account is not shown, and neither is its QR.
    const image = repo.getPaymentMethod('yape').visible ? repo.getPaymentQr('yape') : undefined;
    return image ? c.body(new Uint8Array(image), 200, HEADERS) : c.notFound();
  });

  return app;
}
