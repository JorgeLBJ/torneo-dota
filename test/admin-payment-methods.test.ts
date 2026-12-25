import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, type FormInput, type TestApp } from './helpers/app.js';
import { openTournament, screenshot, setUpMethods } from './helpers/registrations.js';

// Medios de pago (mockup 13): the four accounts, the Yape QR, the help number and the history.

const BASE = '/admin/medios-de-pago';
const YAPE = { account: '900 000 001', holder: 'Marco Salas' };

let t: TestApp;
let cookie: string;

beforeEach(async () => {
  t = await makeApp({ now: () => new Date('2026-12-24T18:00:00.000Z') });
  cookie = await t.login();
});
afterEach(() => t.db.close());

const page = async (path = BASE) => (await t.get(path, cookie)).text();
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const card = (html: string, method: string) => new RegExp(`id="medio-${method}"[\\s\\S]*?</article>`).exec(html)![0];
const history = (html: string) => /id="historial"[\s\S]*?<\/section>/.exec(html)![0];
const log = () => t.repo.listPaymentLog();
/** What the form carries about the data it was drawn with. */
const seen = async (method: string) => new RegExp(`id="datos-${method}"><input type="hidden" name="seen" value="([^"]*)"`).exec(await page())?.[1] ?? '';
const save = async (method: string, form: FormInput) => t.post(`${BASE}/${method}`, { seen: await seen(method), ...form }, cookie);
const after = async (res: Response) => {
  expect(res.status).toBe(303);
  return page(res.headers.get('location')!);
};

/** The Yape form as the browser sends it, with its picture. */
async function yape(over: { qr?: Buffer; fileName?: string; remove?: boolean; account?: string } = {}) {
  const form = new FormData();
  form.set('seen', await seen('yape'));
  form.set('account', over.account ?? YAPE.account);
  form.set('holder', YAPE.holder);
  if (over.remove) form.set('qr_remove', '1');
  // A file input left empty still sends a nameless empty file.
  form.set('qr', new File([new Uint8Array(over.qr ?? [])], over.fileName ?? (over.qr ? 'mi-qr-yape.png' : '')));
  return t.upload(`${BASE}/yape`, form, cookie);
}

describe('two admins at once', () => {
  it('never puts back an account from a page opened before it changed', async () => {
    const bcp = { account: '19100000000001', cci: '', holder: 'Marco Salas' };
    await save('bcp', bcp);
    const old = await seen('bcp');
    await save('bcp', { ...bcp, account: '19199999999999' });
    const entries = log().length;

    const html = await after(await t.post(`${BASE}/bcp`, { ...bcp, holder: 'Otra Persona', seen: old }, cookie));
    expect(t.repo.getPaymentMethod('bcp')).toMatchObject({ account: '19199999999999', holder: 'Marco Salas' });
    expect(log()).toHaveLength(entries);
    expect(text(card(html, 'bcp'))).toContain('BCP cambió mientras lo editabas y no se guardó nada. Revisa los datos actuales y vuelve a guardar.');
    expect(card(html, 'bcp')).toContain('value="19199999999999"');

    // From the page it is shown now, it saves.
    await save('bcp', { ...bcp, account: '19199999999999', holder: 'Otra Persona' });
    expect(t.repo.getPaymentMethod('bcp')).toMatchObject({ account: '19199999999999', holder: 'Otra Persona' });
  });

  it('counts a new picture as a change, and showing or hiding not', async () => {
    await yape();
    const old = await seen('yape');
    await t.post(`${BASE}/yape/visible`, {}, cookie);
    expect(await seen('yape')).toBe(old);
    await yape({ qr: await screenshot() });
    expect(await seen('yape')).not.toBe(old);
  });
});

describe('the screen', () => {
  it('needs a signed-in admin, to read and to write', async () => {
    for (const res of [await t.get(BASE), await t.get(`${BASE}/qr`), await t.post(`${BASE}/bizum`, { account: '600000000', holder: 'X' })]) {
      expect([302, 303]).toContain(res.status);
      expect(res.headers.get('location')).toBe('/admin/login');
    }
    expect(log()).toHaveLength(0);
  });

  it('shows the four methods, each with its fields, and nothing configured yet', async () => {
    const html = await page();
    for (const [method, place] of [['yape', 'Perú, en soles'], ['bcp', 'Perú, en soles'], ['bizum', 'España, en euros'], ['iban', 'Italia, Alemania']] as const) {
      const one = card(html, method);
      expect(one).toContain(place);
      expect(one).toContain('Todavía sin configurar.');
      expect(one).toMatch(/type="checkbox"[^>]*role="switch"[^>]*disabled/);
      expect(one).toContain(`action="${BASE}/${method}"`);
    }
    expect(card(html, 'bcp')).toContain('name="cci"');
    expect(card(html, 'yape')).toContain('name="qr"');
    expect(card(html, 'bizum')).not.toContain('name="qr"');
    expect(history(html)).toContain('Todavía no hay cambios.');
    expect(html).not.toContain('flash warn');
  });

  it('warns about a method a tournament accepts that players cannot see yet', async () => {
    openTournament(t.repo);
    let html = await page();
    expect(html).toContain('Los jugadores no ven Bizum hasta que guardes su número y su titular.');
    await save('bizum', { account: '600000000', holder: 'Lucía Ferrer' });
    html = await page();
    expect(html).not.toContain('Los jugadores no ven Bizum');
    expect(html).toContain('Los jugadores no ven IBAN hasta que guardes su IBAN y su titular.');
  });
});

describe('saving a method', () => {
  it('stores it, shows it to the players and records the first configuration', async () => {
    const html = await after(await save('yape', { account: '900000001', holder: ' Marco   Salas ' }));
    expect(t.repo.getPaymentMethod('yape')).toMatchObject({ account: '900 000 001', holder: 'Marco Salas', visible: true });
    expect(text(card(html, 'yape'))).toContain('Yape guardado. Los jugadores ya ven estos datos.');
    expect(text(card(html, 'yape'))).toContain('Último cambio: 24 dic 2026, 13:00, por admin Ver historial');
    expect(log()).toEqual([expect.objectContaining({ method: 'yape', first: true, author: 'admin', changes: [['Número', '', '900 000 001'], ['Titular', '', 'Marco Salas']] })]);
    expect(text(history(html))).toContain('Primera configuración Número: 900 000 001 Titular: Marco Salas admin');
  });

  it('records what changed, before and after', async () => {
    await save('bizum', { account: '600000000', holder: 'Lucía Ferrer' });
    const html = await after(await save('bizum', { account: '600000000', holder: 'Lucía Mora' }));
    expect(log()[0]).toMatchObject({ first: false, changes: [['Titular', 'Lucía Ferrer', 'Lucía Mora']] });
    expect(history(html)).toMatch(/Titular: <del>Lucía Ferrer<\/del>.*<ins>Lucía Mora<\/ins>/);
  });

  it('says so and adds nothing when nothing changed', async () => {
    await save('yape', YAPE);
    const html = await after(await save('yape', { account: '900-000-001', holder: 'Marco Salas' }));
    expect(text(card(html, 'yape'))).toContain('No hay cambios que guardar.');
    expect(log()).toHaveLength(1);
  });

  it.each([
    ['yape', { account: '800000000', holder: '' }, ['El número de Yape tiene 9 dígitos y empieza en 9.', 'Escribe el nombre que sale al pagar con Yape.']],
    ['bizum', { account: '912345678', holder: 'L' }, ['El número de Bizum tiene 9 dígitos y empieza en 6 o 7.']],
    ['bcp', { account: '', cci: '', holder: 'M' }, ['Escribe el número de cuenta, el CCI o los dos.']],
    ['bcp', { account: 'abc', cci: '123', holder: 'M' }, ['El número de cuenta solo lleva dígitos y guiones.', 'El CCI tiene 20 dígitos.']],
    ['iban', { account: 'ES82 0000 0000 0000 00', holder: '' }, ['Ese IBAN no es válido. Revisa que esté completo y sin errores.', 'Escribe el nombre del titular de la cuenta.']],
  ])('shows the errors of %s under each field, keeps what was typed and stores nothing', async (method, form, messages) => {
    const res = await save(method, form);
    expect(res.status).toBe(400);
    const one = card(await res.text(), method);
    for (const message of messages) expect(one).toMatch(new RegExp(`class="err-text" id="${method}-\\w+-e"[^>]*>${message.replaceAll('.', '\\.')}`));
    for (const value of Object.values(form)) if (value) expect(one).toContain(`value="${value}"`);
    expect(one).toContain('aria-invalid="true"');
    expect(t.repo.getPaymentMethod(method as 'yape')).toMatchObject({ account: '', holder: '', visible: false });
    expect(log()).toHaveLength(0);
  });

  it('escapes what was typed', async () => {
    await save('yape', { account: YAPE.account, holder: '<script>x</script>' });
    const html = await page();
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
  });

  it('answers 404 for a method that does not exist', async () => {
    expect((await save('plin', { account: '900000001', holder: 'X' })).status).toBe(404);
    expect((await save('plin/visible', { visible: '1' })).status).toBe(404);
    expect(log()).toHaveLength(0);
  });
});

describe('showing and hiding', () => {
  it('records both and nothing on a repeated submit', async () => {
    setUpMethods(t.repo);
    const count = log().length;
    let html = await after(await save('bcp/visible', {}));
    expect(t.repo.getPaymentMethod('bcp').visible).toBe(false);
    expect(text(card(html, 'bcp'))).toContain('Los jugadores ya no ven BCP.');
    expect(card(html, 'bcp')).toContain('Oculto para los jugadores');
    expect(log()[0]).toMatchObject({ method: 'bcp', changes: [['Para los jugadores', 'Visible', 'Oculto']] });
    await save('bcp/visible', {});
    expect(log()).toHaveLength(count + 1);
    html = await after(await save('bcp/visible', { visible: '1' }));
    expect(text(card(html, 'bcp'))).toContain('Los jugadores ya ven BCP.');
    expect(log()).toHaveLength(count + 2);
  });

  it('keeps a hidden method hidden when it is saved', async () => {
    setUpMethods(t.repo);
    await save('yape/visible', {});
    const html = await after(await save('yape', { account: '900000002', holder: 'Marco Salas' }));
    expect(text(card(html, 'yape'))).toContain('Yape guardado. Sigue oculto para los jugadores.');
    expect(t.repo.getPaymentMethod('yape').visible).toBe(false);
  });

  it('cannot show a method without its data', async () => {
    await save('yape/visible', { visible: '1' });
    expect(t.repo.getPaymentMethod('yape').visible).toBe(false);
    expect(log()).toHaveLength(0);
  });
});

describe('the Yape QR', () => {
  it('is uploaded, served privately, replaced and removed, each time in the history', async () => {
    expect((await t.get(`${BASE}/qr`, cookie)).status).toBe(404);

    let html = await after(await yape({ qr: await screenshot() }));
    expect(log()[0]!.changes).toContainEqual(['QR', '', 'mi-qr-yape.png']);
    expect(card(html, 'yape')).toMatch(/<img[^>]+src="\/admin\/medios-de-pago\/qr\?v=[0-9a-f]+" alt="QR que verán los jugadores"/);
    const image = await t.get(`${BASE}/qr`, cookie);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(image.headers.get('cache-control')).toBe('private, no-store');
    expect((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format).toBe('webp');

    // Saving again without choosing a picture keeps it.
    html = await after(await yape());
    expect(text(card(html, 'yape'))).toContain('No hay cambios que guardar.');
    expect(t.repo.getPaymentMethod('yape').qr).not.toBeNull();

    await yape({ qr: await screenshot() });
    expect(log()[0]!.changes).toEqual([['QR', 'mi-qr-yape.png', 'mi-qr-yape.png (otra imagen)']]);

    html = await after(await yape({ remove: true }));
    expect(log()[0]!.changes).toEqual([['QR', 'mi-qr-yape.png', 'sin QR']]);
    expect(t.repo.getPaymentMethod('yape').qr).toBeNull();
    expect((await t.get(`${BASE}/qr`, cookie)).status).toBe(404);
    expect(card(html, 'yape')).not.toContain(`${BASE}/qr`);
  });

  it('refuses a file that is not a picture and stores nothing at all', async () => {
    const res = await yape({ qr: Buffer.from('<svg/>'), fileName: 'qr.png' });
    expect(res.status).toBe(400);
    const one = card(await res.text(), 'yape');
    expect(one).toContain('Ese archivo no sirve. Sube una imagen JPG, PNG o WebP de hasta 8 MB.');
    expect(one).toContain('value="900 000 001"');
    expect(t.repo.getPaymentMethod('yape')).toMatchObject({ holder: '', qr: null });
    expect(log()).toHaveLength(0);
  });

  it('says that a chosen file is empty instead of saving without it', async () => {
    const res = await yape({ fileName: 'mi-qr.png' });
    expect(res.status).toBe(400);
    expect(text(card(await res.text(), 'yape'))).toContain('El archivo está vacío. Elige otra imagen.');
    expect(t.repo.getPaymentMethod('yape').account).toBe('');
  });

  it('asks for the picture again when another field was wrong', async () => {
    const res = await yape({ qr: await screenshot(), account: '1' });
    expect(res.status).toBe(400);
    expect(card(await res.text(), 'yape')).toContain('Vuelve a elegir la imagen: todavía no se guardó.');
    expect(t.repo.getPaymentMethod('yape').qr).toBeNull();
  });
});

describe('WhatsApp de ayuda', () => {
  const phone = (value: string) => t.post(`${BASE}/whatsapp`, { phone: value }, cookie);
  const contact = (html: string) => /id="contact"[\s\S]*?<\/form>/.exec(html)![0];

  it('saves the number, or none', async () => {
    let html = await after(await phone('+51 900 000 001'));
    expect(t.repo.getHelpWhatsapp()).toBe('+51 900 000 001');
    expect(contact(html)).toContain('value="+51 900 000 001"');
    expect(contact(html)).toContain('Número guardado.');
    html = await after(await phone('  '));
    expect(t.repo.getHelpWhatsapp()).toBe('');
    expect(contact(html)).toContain('Guardado sin número. El botón «Escribir por WhatsApp» no se mostrará.');
  });

  it('keeps a wrong number on screen with its error and stores nothing', async () => {
    t.repo.setHelpWhatsapp('+51 900 000 001');
    const res = await phone('llámame');
    expect(res.status).toBe(400);
    const form = contact(await res.text());
    expect(form).toContain('value="llámame"');
    expect(form).toContain('Escribe un número válido, con el código del país. Por ejemplo: +51 900 000 001.');
    expect(t.repo.getHelpWhatsapp()).toBe('+51 900 000 001');
  });
});

describe('history', () => {
  it('filters by method and counts each one', async () => {
    await save('yape', YAPE);
    await save('bizum', { account: '600000000', holder: 'Lucía Ferrer' });
    await save('bizum', { account: '600000001', holder: 'Lucía Ferrer' });
    const all = history(await page(`${BASE}?ver=historial`));
    expect(text(all)).toContain('Todos 3 Yape 1 BCP 0 Bizum 2 IBAN 0');
    const bizum = history(await page(`${BASE}?ver=historial&medio=bizum`));
    expect(bizum).toContain('600 000 001');
    expect(bizum).not.toContain('900 000 001');
    expect(bizum).toMatch(/aria-current="true"[^>]*>Bizum/);
    expect(text(history(await page(`${BASE}?medio=iban`)))).toContain('Todavía no hay cambios de IBAN.');
    expect(history(await page(`${BASE}?medio=nada`))).toContain('900 000 001');
  });
});
