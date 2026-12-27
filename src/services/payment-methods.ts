import { createHash, randomBytes } from 'node:crypto';
import type { PaymentChange, PaymentMethod, Repository, Tournament } from '../db/repository.js';
import { bare, isConfigured, METHOD_INFO, parsePaymentAccount, type AccountField, type PaymentAccount } from '../domain/payment-methods.js';
import { currencyOf, feeOf, type PayMethod } from '../domain/registrations.js';

export type SavedMethod =
  | { ok: true; changed: boolean; method: PaymentMethod }
  | { ok: false; errors: Partial<Record<AccountField, string>> };

/** A QR to store (already processed), null to remove it, undefined to leave it as it is. */
export type QrChange = { image: Uint8Array; fileName: string } | null | undefined;

const shown = (visible: boolean) => (visible ? 'Visible' : 'Oculto');

/** The data a form was filled in from: one saved from an older page must not bring an old account back. */
export const accountVersion = ({ account, cci, holder, qr }: PaymentMethod): string =>
  createHash('sha256').update(JSON.stringify([account, cci, holder, qr?.version ?? ''])).digest('hex').slice(0, 16);

/** Saves an account and writes in the history exactly what changed. The first time, players start seeing it. */
export function savePaymentMethod(repo: Repository, method: PayMethod, form: PaymentAccount, qr: QrChange, admin: string): SavedMethod {
  const parsed = parsePaymentAccount(method, form);
  if (!parsed.ok) return parsed;
  return repo.transaction(() => {
    const before = repo.getPaymentMethod(method);
    const first = !isConfigured(before);
    const next = { ...before, ...parsed.value };
    const changes: PaymentChange[] = [];
    for (const { id, short } of METHOD_INFO[method].fields) {
      // Only the separators changed: the same account.
      if (id === 'holder' ? next.holder === before.holder : bare(next[id]) === bare(before[id])) next[id] = before[id];
      else changes.push([short, before[id], next[id]]);
    }
    if (qr !== undefined && (qr !== null || before.qr !== null)) {
      const from = before.qr?.fileName ?? '';
      changes.push(['QR', from, qr === null ? 'sin QR' : qr.fileName === from ? `${from} (otra imagen)` : qr.fileName]);
      repo.setPaymentQr(method, qr && { ...qr, version: randomBytes(6).toString('hex') });
    }
    if (changes.length > 0) {
      repo.updatePaymentMethod({ ...next, visible: first || before.visible });
      repo.logPaymentChange(method, changes, admin, first);
    }
    return { ok: true, changed: changes.length > 0, method: repo.getPaymentMethod(method) };
  });
}

/** Shows or hides a method; one without its data stays hidden. Returns whether players see it now. */
export function setPaymentVisible(repo: Repository, method: PayMethod, visible: boolean, admin: string): boolean {
  return repo.transaction(() => {
    const before = repo.getPaymentMethod(method);
    const next = visible && isConfigured(before);
    if (next !== before.visible) {
      repo.updatePaymentMethod({ ...before, visible: next });
      repo.logPaymentChange(method, [['Para los jugadores', shown(before.visible), shown(next)]], admin);
    }
    return next;
  });
}

/** The accounts a player can pay this tournament to: accepted by it, with a price in their currency, visible and complete. */
export const methodsFor = (repo: Repository, tournament: Pick<Tournament, 'payMethods' | 'feePen' | 'feeEur'>): PaymentMethod[] =>
  repo
    .listPaymentMethods()
    .filter(({ method, visible, ...account }) => visible && isConfigured(account) && tournament.payMethods.includes(method) && feeOf(tournament, currencyOf(method)) > 0);
