import { utcToZoned } from './timezone.js';

// Dates the way people say them, for the player area and the payment screens: «24 dic 2026, 10:30», «16 y 17 de enero».

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const split = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return { year, month: MONTHS[month - 1] ?? '', day };
};

/** `24 dic 2026` from a calendar date (YYYY-MM-DD). */
export function shortDay(date: string): string {
  const { year, month, day } = split(date);
  return `${day} ${month.slice(0, 3)} ${year}`;
}

/** `24 dic 2026, 10:30` from an instant, on the clock of a time zone. */
export function shortDateTime(iso: string, timeZone: string): string {
  const { date, time } = utcToZoned(iso, timeZone);
  return `${shortDay(date)}, ${time}`;
}

export const shortDate = (iso: string, timeZone: string): string => shortDay(utcToZoned(iso, timeZone).date);

/** `10 de enero`. */
export function dayAndMonth(date: string): string {
  const { month, day } = split(date);
  return `${day} de ${month}`;
}

/** `sábado 16 de enero`. */
export const weekdayAndDay = (date: string): string => `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${dayAndMonth(date)}`;

/** «a», «a y b», «a, b y c». */
export const listText = (items: readonly string[]): string => items.join(', ').replace(/, ([^,]+)$/, ' y $1');

/** `16 y 17 de enero`, or `31 de enero y 1 de febrero`; repeated days count once. */
export function dayList(dates: readonly string[]): string {
  const days = [...new Set(dates)].sort().map((date) => ({ ...split(date), text: dayAndMonth(date) }));
  // A day names its month only when the next one is of another month.
  return listText(days.map((day, i) => (days[i + 1]?.month === day.month ? String(day.day) : day.text)));
}

/** `hoy`, `hace 1 día`, `hace 3 días`: calendar days on the clock of a time zone. */
export function daysAgo(iso: string, now: Date, timeZone: string): string {
  const day = (value: string) => Date.parse(`${utcToZoned(value, timeZone).date}T00:00:00Z`) / 86_400_000;
  const days = day(now.toISOString()) - day(iso);
  return days <= 0 ? 'hoy' : days === 1 ? 'hace 1 día' : `hace ${days} días`;
}
