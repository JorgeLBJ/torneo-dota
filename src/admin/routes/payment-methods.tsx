import { Hono, type Context } from 'hono';
import { isConfigured, parseHelpWhatsapp, parsePaymentAccount, type PaymentAccount } from '../../domain/payment-methods.js';
import { currencyOf, feeOf, isPayMethod, METHOD_NAMES, type PayMethod } from '../../domain/registrations.js';
import { readPictureForm, type PictureForm } from '../../images/picture-form.js';
import { processQrImage } from '../../images/process.js';
import { accountVersion, savePaymentMethod, setPaymentVisible, type QrChange } from '../../services/payment-methods.js';
import { openTournaments } from '../../services/tournament-card.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str } from '../form.js';
import { adminTimeZone, renderPage } from '../render.js';
import { BASE, PaymentMethodsPage, type Rejected, type Screen } from '../views/payment-methods.js';

const FILE_NAME_MAX = 80;

/** Accounts where the players pay and their history: /admin/medios-de-pago. */
export function paymentMethodRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  const missing = (): PayMethod[] => {
    const taking = repo.listTournaments().filter((t) => !t.archivedAt && t.registration !== 'sin');
    return repo
      .listPaymentMethods()
      .filter((entry) => !isConfigured(entry) && taking.some((t) => t.payMethods.includes(entry.method) && feeOf(t, currencyOf(entry.method)) > 0))
      .map((entry) => entry.method);
  };

  /** What the redirect after a save asks to tell; the words come from what is stored. */
  const notice = (aviso: string | undefined, method: PayMethod | undefined): Pick<Screen, 'saved'> & { message?: string } => {
    if (aviso === 'whatsapp') {
      return { message: repo.getHelpWhatsapp() ? 'Número guardado.' : 'Guardado sin número. El botón «Escribir por WhatsApp» no se mostrará.' };
    }
    if (!method) return {};
    const { visible } = repo.getPaymentMethod(method);
    const name = METHOD_NAMES[method];
    const message =
      aviso === 'guardado'
        ? `${name} guardado. ${visible ? 'Los jugadores ya ven estos datos.' : 'Sigue oculto para los jugadores.'}`
        : aviso === 'visibilidad'
          ? `Los jugadores ${visible ? 'ya' : 'ya no'} ven ${name}.`
          : aviso === 'igual'
            ? 'No hay cambios que guardar.'
            : aviso === 'cambio'
              ? `${name} cambió mientras lo editabas y no se guardó nada. Revisa los datos actuales y vuelve a guardar.`
              : '';
    return message ? { saved: { method, message, refused: aviso === 'cambio' } } : {};
  };

  const render = (c: Context<AdminEnv>, extra: { rejected?: Rejected; phone?: Screen['phone'] } = {}) => {
    const query = c.req.query('medio') ?? '';
    const method = isPayMethod(query) ? query : undefined;
    const aviso = c.req.query('aviso');
    const { saved, message } = notice(aviso, method);
    const open = openTournaments(repo, deps.now())[0];
    const screen: Screen = {
      methods: repo.listPaymentMethods(),
      log: repo.listPaymentLog(),
      timeZone: adminTimeZone(deps),
      missing: missing(),
      rejected: extra.rejected,
      saved,
      filter: c.req.query('ver') === 'historial' ? method : saved ? undefined : method,
      highlightNewest: aviso === 'guardado' || aviso === 'visibilidad',
      player: open ? `/cuenta/torneos/${open.tournament.slug}/inscribirme` : null,
      phone: extra.phone ?? { value: repo.getHelpWhatsapp(), message },
    };
    const status = extra.rejected || extra.phone?.error ? 400 : 200;
    return renderPage(c, deps, { title: 'Medios de pago', active: 'medios', status, assets: ['payment-methods.css', 'payment-methods.js'] }, <PaymentMethodsPage screen={screen} />);
  };

  const done = (c: Context<AdminEnv>, aviso: string, method: PayMethod) => c.redirect(`${BASE}?aviso=${aviso}&medio=${method}#medio-${method}`, 303);

  app.get('/medios-de-pago', (c) => render(c));

  app.get('/medios-de-pago/qr', (c) => {
    const image = repo.getPaymentQr('yape');
    if (!image) return c.notFound();
    return c.body(new Uint8Array(image), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' });
  });

  app.post('/medios-de-pago/whatsapp', async (c) => {
    const typed = str(await readBody(c), 'phone');
    const phone = parseHelpWhatsapp(typed);
    if (!phone.ok) return render(c, { phone: { value: typed, error: phone.error } });
    repo.setHelpWhatsapp(phone.value);
    return c.redirect(`${BASE}?aviso=whatsapp#contact`, 303);
  });

  /** The picture of the Yape form: a new one, its removal, nothing, or why it cannot be used. */
  const qrChange = ({ body, picture }: PictureForm): { qr: QrChange; error?: string } => {
    if (!picture) return { qr: str(body, 'qr_remove') ? null : undefined };
    const { image, fileName } = picture;
    if (image === 'refused') return { qr: undefined, error: 'Demasiadas subidas seguidas: espera un minuto.' };
    return image.ok ? { qr: { image: image.value, fileName: fileName.slice(0, FILE_NAME_MAX) } } : { qr: undefined, error: image.error };
  };

  app.post('/medios-de-pago/:method', async (c) => {
    const method = c.req.param('method');
    if (!isPayMethod(method)) return c.notFound();
    const form: PictureForm =
      method === 'yape'
        ? await readPictureForm(c, 'qr', processQrImage, () => deps.uploadLimiter.consume(`admin:${c.get('admin').id}`))
        : { body: await readBody(c), picture: null };
    const { body } = form;
    const typed: PaymentAccount = { account: str(body, 'account'), cci: str(body, 'cci'), holder: str(body, 'holder') };
    const picture = method === 'yape' ? qrChange(form) : { qr: undefined };
    if (str(body, 'seen') !== accountVersion(repo.getPaymentMethod(method))) return done(c, 'cambio', method);

    // A bad picture stops the whole save, so the fields are checked apart to show every error at once.
    const result = picture.error ? parsePaymentAccount(method, typed) : savePaymentMethod(repo, method, typed, picture.qr, c.get('admin').username);
    if (picture.error || !result.ok) {
      const errors = { ...(result.ok ? {} : result.errors), ...(picture.error ? { qr: picture.error } : {}) };
      return render(c, { rejected: { method, typed, errors, qrDropped: !picture.error && Boolean(picture.qr) } });
    }
    return done(c, 'changed' in result && result.changed ? 'guardado' : 'igual', method);
  });

  app.post('/medios-de-pago/:method/visible', async (c) => {
    const method = c.req.param('method');
    if (!isPayMethod(method)) return c.notFound();
    setPaymentVisible(repo, method, str(await readBody(c), 'visible') === '1', c.get('admin').username);
    return done(c, 'visibilidad', method);
  });

  return app;
}
