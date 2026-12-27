import type { Repository, Tournament } from '../db/repository.js';
import { availability, formatMoney, isFree, type Availability } from '../domain/registrations.js';
import { dayAndMonth, dayList } from '../format/human.js';
import { utcToZoned } from '../format/timezone.js';
import { signupStatus } from './state.js';

/** What every screen tells about registering in a tournament. */
export interface TournamentCard {
  tournament: Tournament;
  status: Availability;
  /** Closed because it already has a champion, though its registrations were left open. */
  over: boolean;
  /** Confirmed registrations: the places taken. */
  confirmed: number;
  /** `16 y 17 de enero`, or null while the dates are not set. */
  dates: string | null;
  /** `S/ 30.00 o 8.00 €`, or `Gratis`. */
  price: string;
  /** Last day to register, `10 de enero`, or null without a closing date. */
  closes: string | null;
}

export function priceText({ feePen, feeEur }: Pick<Tournament, 'feePen' | 'feeEur'>): string {
  if (isFree({ feePen, feeEur })) return 'Gratis';
  return [feePen > 0 ? formatMoney(feePen, 'PEN') : '', feeEur > 0 ? formatMoney(feeEur, 'EUR') : ''].filter(Boolean).join(' o ');
}

/** A closing time of 00:00 means the day before was the last one. */
function lastDay(closesAt: string, timeZone: string): string {
  return utcToZoned(new Date(Date.parse(closesAt) - 1).toISOString(), timeZone).date;
}

export function tournamentCard(repo: Repository, tournament: Tournament, now: Date): TournamentCard {
  const { confirmado } = repo.countRegistrations(tournament.id);
  const days = repo.listScheduleDays(tournament.id).map((day) => day.date);
  const status = signupStatus(repo, tournament, now);
  return {
    tournament,
    status,
    over: status === 'cerrada' && availability(tournament, confirmado, now) !== 'cerrada',
    confirmed: confirmado,
    dates: days.length > 0 ? dayList(days) : null,
    price: priceText(tournament),
    closes: tournament.registrationClosesAt ? dayAndMonth(lastDay(tournament.registrationClosesAt, tournament.timezone)) : null,
  };
}

/** Tournaments that take registrations now, the active one first. */
export function openTournaments(repo: Repository, now: Date): TournamentCard[] {
  return repo
    .listTournaments()
    .filter((tournament) => !tournament.archivedAt)
    .map((tournament) => tournamentCard(repo, tournament, now))
    .filter((card) => card.status === 'abierta')
    .sort((a, b) => Number(b.tournament.isActive) - Number(a.tournament.isActive));
}
