import type Database from 'better-sqlite3';
import type { PaymentAccount } from '../domain/payment-methods.js';
import { PAY_METHODS, type PayMethod } from '../domain/registrations.js';

// SQL of the organizer's accounts and their history. The history only grows: the database refuses to change it.

export interface PaymentMethod extends PaymentAccount {
  method: PayMethod;
  visible: boolean;
  /** The uploaded QR, or null. `version` changes with every picture. */
  qr: { fileName: string; version: string } | null;
}

/** What changed, how it was and how it is; '' is «empty». */
export type PaymentChange = [label: string, before: string, after: string];

export interface PaymentLogEntry {
  id: number;
  method: PayMethod;
  first: boolean;
  changes: PaymentChange[];
  author: string;
  createdAt: string;
}

type MethodRow = Omit<PaymentMethod, 'visible' | 'qr'> & { visible: 0 | 1; fileName: string | null; version: string | null };

export function createPaymentMethodStore(db: Database.Database, now: () => Date) {
  const q = {
    list: db.prepare(
      `SELECT m.method, m.account, m.cci, m.holder, m.visible, q.file_name AS fileName, q.version
       FROM payment_methods m LEFT JOIN payment_method_qr q ON q.method = m.method`,
    ),
    update: db.prepare('UPDATE payment_methods SET account = @account, cci = @cci, holder = @holder, visible = @visible WHERE method = @method'),
    setQr: db.prepare(
      `INSERT INTO payment_method_qr (method, image, file_name, version) VALUES (@method, @image, @fileName, @version)
       ON CONFLICT(method) DO UPDATE SET image = excluded.image, file_name = excluded.file_name, version = excluded.version`,
    ),
    deleteQr: db.prepare('DELETE FROM payment_method_qr WHERE method = ?'),
    qrImage: db.prepare('SELECT image FROM payment_method_qr WHERE method = ?').pluck(),
    insertLog: db.prepare('INSERT INTO payment_method_log (method, first, changes, author, created_at) VALUES (?, ?, ?, ?, ?)'),
    listLog: db.prepare('SELECT id, method, first, changes, author, created_at AS createdAt FROM payment_method_log ORDER BY id DESC'),
    setting: db.prepare('SELECT value FROM organizer_settings WHERE key = ?').pluck(),
    setSetting: db.prepare('INSERT INTO organizer_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };

  const listPaymentMethods = (): PaymentMethod[] =>
    (q.list.all() as MethodRow[])
      .map(({ fileName, version, visible, ...row }) => ({ ...row, visible: visible === 1, qr: fileName !== null && version !== null ? { fileName, version } : null }))
      .sort((a, b) => PAY_METHODS.indexOf(a.method) - PAY_METHODS.indexOf(b.method));

  return {
    /** Always the four of them, in the order of the screens, configured or not. */
    listPaymentMethods,
    getPaymentMethod: (method: PayMethod): PaymentMethod => listPaymentMethods().find((entry) => entry.method === method)!,
    updatePaymentMethod({ method, account, cci, holder, visible }: PaymentAccount & { method: PayMethod; visible: boolean }): void {
      q.update.run({ method, account, cci, holder, visible: visible ? 1 : 0 });
    },
    setPaymentQr(method: PayMethod, qr: { image: Uint8Array; fileName: string; version: string } | null): void {
      if (qr) q.setQr.run({ method, ...qr });
      else q.deleteQr.run(method);
    },
    /** The picture (WebP), or undefined. */
    getPaymentQr: (method: PayMethod) => q.qrImage.get(method) as Buffer | undefined,
    logPaymentChange(method: PayMethod, changes: PaymentChange[], author: string, first = false): void {
      q.insertLog.run(method, first ? 1 : 0, JSON.stringify(changes), author, now().toISOString());
    },
    /** Newest first. */
    listPaymentLog: (): PaymentLogEntry[] =>
      (q.listLog.all() as (Omit<PaymentLogEntry, 'first' | 'changes'> & { first: 0 | 1; changes: string })[]).map((row) => ({
        ...row,
        first: row.first === 1,
        changes: JSON.parse(row.changes) as PaymentChange[],
      })),
    /** The number players write to for help, or '' when the organizer gave none. */
    getHelpWhatsapp: () => (q.setting.get('help_whatsapp') as string | undefined) ?? '',
    setHelpWhatsapp(phone: string): void {
      q.setSetting.run('help_whatsapp', phone);
    },
  };
}
