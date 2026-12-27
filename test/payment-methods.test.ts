import { beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type Database from 'better-sqlite3';
import { openDatabase } from '../src/db/open.js';
import { createRepository, type Repository } from '../src/db/repository.js';
import { isIban, parseHelpWhatsapp, parsePaymentAccount } from '../src/domain/payment-methods.js';
import { MAX_PAYMENT_IMAGE_BYTES, processProofImage, processQrImage } from '../src/images/process.js';
import { methodsFor, savePaymentMethod, setPaymentVisible } from '../src/services/payment-methods.js';

let db: Database.Database;
let repo: Repository;
const form = (over: Partial<Record<'account' | 'cci' | 'holder', string>> = {}) => ({ account: '900000001', cci: '', holder: 'Marco Salas Ríos', ...over });
const errorsOf = (...args: Parameters<typeof parsePaymentAccount>) => {
  const parsed = parsePaymentAccount(...args);
  return parsed.ok ? null : parsed.errors;
};

beforeEach(() => {
  db = openDatabase(':memory:');
  repo = createRepository(db, () => new Date('2026-12-25T15:00:00.000Z'));
});

describe('what each account accepts', () => {
  it('checks the phone numbers of Yape and Bizum', () => {
    expect(parsePaymentAccount('yape', form({ account: '900-000 001' }))).toEqual({ ok: true, value: { account: '900 000 001', cci: '', holder: 'Marco Salas Ríos' } });
    expect(errorsOf('yape', form({ account: '800000001' }))).toEqual({ account: 'El número de Yape tiene 9 dígitos y empieza en 9.' });
    expect(errorsOf('yape', form({ account: '' }))).toEqual({ account: 'El número de Yape tiene 9 dígitos y empieza en 9.' });
    expect(errorsOf('bizum', form({ account: '900000001' }))).toEqual({ account: 'El número de Bizum tiene 9 dígitos y empieza en 6 o 7.' });
    expect(errorsOf('bizum', form({ account: '600000000', holder: ' ' }))).toEqual({ holder: 'Escribe el nombre que sale al pagar con Bizum.' });
  });

  it('takes the BCP account, the CCI or both', () => {
    expect(parsePaymentAccount('bcp', form({ account: '000-00000000-0-00' })).ok).toBe(true);
    expect(parsePaymentAccount('bcp', form({ account: '', cci: '002 000 000000000000 00' })).ok).toBe(true);
    expect(errorsOf('bcp', form({ account: '' }))).toEqual({ account: 'Escribe el número de cuenta, el CCI o los dos.' });
    expect(errorsOf('bcp', form({ account: '12A', cci: '123' }))).toEqual({ account: 'El número de cuenta solo lleva dígitos y guiones.', cci: 'El CCI tiene 20 dígitos.' });
  });

  it('checks an IBAN with its country, length and check digits', () => {
    // Published examples of each country, not real accounts.
    for (const good of ['ES91 2100 0418 4502 0005 1332', 'DE89370400440532013000', 'it60 x054 2811 1010 0000 0123 456', 'FR1420041010050500013M02606']) expect(isIban(good)).toBe(true);
    for (const bad of ['ES92 2100 0418 4502 0005 1332', 'ES91 2100 0418 4502 0005 133', '2100 0418 4502 0005 1332', '']) expect(isIban(bad)).toBe(false);
    expect(parsePaymentAccount('iban', form({ account: 'es9121000418450200051332' }))).toMatchObject({ value: { account: 'ES91 2100 0418 4502 0005 1332' } });
    expect(errorsOf('iban', form({ account: 'ES00', holder: '' }))).toEqual({ account: 'Ese IBAN no es válido. Revisa que esté completo y sin errores.', holder: 'Escribe el nombre del titular de la cuenta.' });
  });

  it('checks the help number', () => {
    expect(parseHelpWhatsapp(' +51 900 000 001 ')).toEqual({ ok: true, value: '+51 900 000 001' });
    expect(parseHelpWhatsapp('')).toEqual({ ok: true, value: '' });
    for (const bad of ['12345', 'llámame', '1234567890123456']) expect(parseHelpWhatsapp(bad).ok).toBe(false);
    expect(repo.getHelpWhatsapp()).toBe('');
    repo.setHelpWhatsapp('+51 900 000 001');
    repo.setHelpWhatsapp('+51 900 000 002');
    expect(repo.getHelpWhatsapp()).toBe('+51 900 000 002');
  });
});

describe('saving an account', () => {
  it('starts empty and hidden, and shows itself the first time it is saved', () => {
    expect(repo.listPaymentMethods().map((m) => [m.method, m.account, m.visible, m.qr])).toEqual([['yape', '', false, null], ['bcp', '', false, null], ['bizum', '', false, null], ['iban', '', false, null]]);
    expect(setPaymentVisible(repo, 'yape', true, 'admin')).toBe(false);
    expect(repo.listPaymentLog()).toEqual([]);
    expect(savePaymentMethod(repo, 'yape', form(), undefined, 'admin')).toMatchObject({ ok: true, changed: true, method: { account: '900 000 001', visible: true } });
    expect(repo.listPaymentLog()).toEqual([
      { id: 1, method: 'yape', first: true, changes: [['Número', '', '900 000 001'], ['Titular', '', 'Marco Salas Ríos']], author: 'admin', createdAt: '2026-12-25T15:00:00.000Z' },
    ]);
  });

  it('writes only what changed, and nothing when nothing did', () => {
    savePaymentMethod(repo, 'yape', form(), undefined, 'admin');
    expect(savePaymentMethod(repo, 'yape', form({ account: '900 00 00 01' }), undefined, 'admin')).toMatchObject({ changed: false });
    expect(savePaymentMethod(repo, 'yape', form({ account: '12' }), undefined, 'admin').ok).toBe(false);
    expect(repo.listPaymentLog()).toHaveLength(1);
    savePaymentMethod(repo, 'yape', form({ holder: 'Lucía Ferrer' }), undefined, 'otra');
    expect(repo.listPaymentLog()[0]).toMatchObject({ first: false, author: 'otra', changes: [['Titular', 'Marco Salas Ríos', 'Lucía Ferrer']] });
  });

  it('keeps a hidden method hidden when it is edited', () => {
    savePaymentMethod(repo, 'yape', form(), undefined, 'admin');
    expect(setPaymentVisible(repo, 'yape', false, 'admin')).toBe(false);
    setPaymentVisible(repo, 'yape', false, 'admin');
    expect(repo.listPaymentLog()).toHaveLength(2);
    expect(repo.listPaymentLog()[0]!.changes).toEqual([['Para los jugadores', 'Visible', 'Oculto']]);
    expect(savePaymentMethod(repo, 'yape', form({ holder: 'Otra' }), undefined, 'admin')).toMatchObject({ method: { visible: false } });
  });

  it('stores, replaces and removes the QR, and says so in the history', () => {
    const qr = (text: string, fileName = 'mi-qr.png') => ({ image: Buffer.from(text), fileName });
    savePaymentMethod(repo, 'yape', form(), qr('one'), 'admin');
    const first = repo.getPaymentMethod('yape').qr!;
    expect(first.fileName).toBe('mi-qr.png');
    savePaymentMethod(repo, 'yape', form(), qr('two'), 'admin');
    expect(repo.getPaymentQr('yape')!.toString()).toBe('two');
    expect(repo.getPaymentMethod('yape').qr!.version).not.toBe(first.version);
    savePaymentMethod(repo, 'yape', form(), null, 'admin');
    expect(repo.getPaymentQr('yape')).toBeUndefined();
    // Removing what is not there changes nothing.
    expect(savePaymentMethod(repo, 'yape', form(), null, 'admin')).toMatchObject({ changed: false });
    expect(repo.listPaymentLog().map((entry) => entry.changes.at(-1))).toEqual([
      ['QR', 'mi-qr.png', 'sin QR'],
      ['QR', 'mi-qr.png', 'mi-qr.png (otra imagen)'],
      ['QR', '', 'mi-qr.png'],
    ]);
  });

  it('never lets anybody rewrite the history', () => {
    savePaymentMethod(repo, 'yape', form(), undefined, 'admin');
    expect(() => db.exec("UPDATE payment_method_log SET author = 'x'")).toThrow(/cannot be changed/);
    expect(() => db.exec('DELETE FROM payment_method_log')).toThrow(/cannot be deleted/);
    expect(repo.listPaymentLog()).toHaveLength(1);
  });

  it('offers a player only what is accepted, visible and complete', () => {
    savePaymentMethod(repo, 'yape', form(), undefined, 'admin');
    savePaymentMethod(repo, 'bizum', form({ account: '600000000' }), undefined, 'admin');
    savePaymentMethod(repo, 'bcp', form({ account: '123' }), undefined, 'admin');
    setPaymentVisible(repo, 'bcp', false, 'admin');
    const offered = (over = {}) => methodsFor(repo, { payMethods: ['yape', 'bcp', 'iban'], feePen: 3000, feeEur: 800, ...over }).map((m) => m.method);
    expect(offered()).toEqual(['yape']);
    expect(offered({ payMethods: ['yape', 'bizum'] })).toEqual(['yape', 'bizum']);
    // Without a price in euros nobody can pay with Bizum.
    expect(offered({ payMethods: ['yape', 'bizum'], feeEur: 0 })).toEqual(['yape']);
  });
});

describe('payment pictures', () => {
  const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();

  it('keeps a screenshot whole and drops its size', async () => {
    const result = await processProofImage(await picture(1080, 2400));
    if (!result.ok) throw new Error(result.error);
    expect(await sharp(result.value).metadata()).toMatchObject({ format: 'webp', width: 900, height: 2000, hasAlpha: false });
  });

  it('keeps every pixel of a QR and gives it a white background', async () => {
    const result = await processQrImage(await picture(300, 300));
    if (!result.ok) throw new Error(result.error);
    const { data, info } = await sharp(result.value).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, data[0], data[1], data[2]]).toEqual([300, 300, 255, 255, 255]);
  });

  it('refuses what is not a picture or is too heavy', async () => {
    const bad = { ok: false, error: 'Ese archivo no se puede adjuntar. Sube una imagen JPG, PNG o WebP de hasta 8 MB.' };
    expect(await processProofImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual(bad);
    expect(await processProofImage(new Uint8Array(0))).toEqual({ ok: false, error: 'El archivo está vacío. Elige otra captura.' });
    expect(await processProofImage(new Uint8Array(MAX_PAYMENT_IMAGE_BYTES + 1))).toEqual(bad);
  });
});
