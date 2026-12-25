import sharp from 'sharp';
import type { PoolPlayer, Repository, Tournament } from '../../src/db/repository.js';
import type { RegistrationRow } from '../../src/db/registrations.js';
import { savePaymentMethod } from '../../src/services/payment-methods.js';
import { submitRegistration, type Payment } from '../../src/services/registrations.js';

/** Yape, BCP, Bizum and IBAN with invented accounts. */
export function setUpMethods(repo: Repository): void {
  const accounts = {
    yape: { account: '900000001', cci: '', holder: 'Marco Salas' },
    bcp: { account: '19100000000001', cci: '00219100000000000109', holder: 'Marco Salas' },
    bizum: { account: '600000000', cci: '', holder: 'Lucía Ferrer' },
    iban: { account: 'ES9121000418450200051332', cci: '', holder: 'Lucía Ferrer' },
  } as const;
  for (const method of ['yape', 'bcp', 'bizum', 'iban'] as const) {
    const saved = savePaymentMethod(repo, method, accounts[method], undefined, 'admin');
    if (!saved.ok) throw new Error(JSON.stringify(saved));
  }
}

/** A tournament taking registrations at S/ 30.00 or 8.00 €. */
export function openTournament(repo: Repository, over: Partial<Tournament> & { name?: string; slug?: string } = {}): Tournament {
  const { name = 'Relámpago Enero', slug = 'relampago-enero', format, ...patch } = over;
  const created = repo.createTournament({ name, slug, ...(format ? { format } : {}) });
  repo.updateTournament(created.id, { registration: 'abierta', feePen: 3000, feeEur: 800, ...patch });
  return repo.getTournamentById(created.id)!;
}

export const addToRegistry = (repo: Repository, name: string, over: Partial<PoolPlayer> = {}): PoolPlayer =>
  repo.createPoolPlayer({ name, region: 'PE', mmr: 4000, accountId: null, status: 'confirmado', notes: null, roles: [], ...over }, { declared: over.mmrDeclared ?? false });

let picture: Promise<Buffer> | undefined;
/** A small real PNG, for the forms that take a screenshot. */
export const screenshot = (): Promise<Buffer> =>
  (picture ??= sharp({ create: { width: 60, height: 120, channels: 3, background: '#7b2fa0' } }).png().toBuffer());

/** A payment waiting for the admin; the bytes stand for the already processed screenshot. */
export function sendPayment(repo: Repository, tournamentId: number, playerId: number, over: Partial<Payment> = {}, now = new Date('2026-12-24T15:00:00.000Z')): RegistrationRow {
  const sent = submitRegistration(repo, tournamentId, playerId, { method: 'yape', amount: 3000, operation: '01289044', proof: new Uint8Array([1, 2, 3]), ...over }, now);
  if (!sent.ok) throw new Error(sent.error);
  return sent.value;
}
