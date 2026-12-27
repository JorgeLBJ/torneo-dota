import type { Repository } from '../db/repository.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['admin', 'assets', 'api', 't', 'static']);

export { fail, ok, type Checked } from '../checked.js';
import { fail, ok, type Checked } from '../checked.js';
import type { RegistrationForm } from '../services/registration-settings.js';
import { rawStr, str, strList, type Body } from './form.js';
import { isTournamentFormat, type TournamentFormat } from '../domain/formats.js';

export function checkName(name: string): Checked<string> {
  return name.length >= 1 && name.length <= 80 ? ok(name) : fail('Escribe un nombre de hasta 80 caracteres.');
}

/** Validates a tournament slug; `ownId` is excluded from the uniqueness check. */
export function checkSlug(repo: Repository, slug: string, ownId?: number): Checked<string> {
  const value = slug.toLowerCase();
  if (value.length < 2 || value.length > 60 || !SLUG.test(value)) {
    return fail('La URL pública solo admite minúsculas, números y guiones (por ejemplo: torneo-oct-2026).');
  }
  if (RESERVED_SLUGS.has(value)) return fail(`La URL pública "${value}" está reservada.`);
  const existing = repo.getTournamentBySlug(value);
  if (existing && existing.id !== ownId) return fail(`Ya existe un torneo con la URL "${value}".`);
  return ok(value);
}

/** A tournament format key; an absent one (older forms, scripts) means the original Liga + Playoffs. */
export function checkFormat(raw: string): Checked<TournamentFormat> {
  if (raw === '') return ok('league_playoffs');
  return isTournamentFormat(raw) ? ok(raw) : fail('Elige un formato de torneo válido.');
}

/** Deleting a tournament is confirmed by typing its exact name. */
export function checkDeleteConfirmation(typed: string, name: string): Checked<string> {
  // Pages show runs of spaces as one, so a name copied from the screen may have lost some: spacing is not compared.
  const shown = (text: string) => text.trim().replace(/\s+/g, ' ');
  return shown(typed) === shown(name) ? ok(typed) : fail(`Escribe el nombre exacto del torneo ("${shown(name)}") para eliminarlo.`);
}

const USERNAME = /^[a-z0-9._-]{3,32}$/;

/** Lower-cases and validates an admin username. */
export function checkUsername(raw: string): Checked<string> {
  const value = raw.trim().toLowerCase();
  return USERNAME.test(value)
    ? ok(value)
    : fail('El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo.');
}

/** A password to set (not the one to verify): 8 to 200 characters. */
export function checkNewPassword(password: string): Checked<string> {
  return password.length >= 8 && password.length <= 200 ? ok(password) : fail('La contraseña debe tener entre 8 y 200 caracteres.');
}

/**
 * The registration fields of the create and configure forms, or null when the form does not carry them (`signup`):
 * unchecked boxes send nothing, so their absence alone cannot mean «no». Creation sends the closing as one field.
 */
export function registrationForm(body: Body): RegistrationForm | null {
  if (str(body, 'signup') === '') return null;
  const [date = '', time = ''] = str(body, 'closes').split('T');
  return {
    open: str(body, 'open') !== '',
    feePen: str(body, 'fee'),
    feeEur: str(body, 'fee_eur'),
    seats: str(body, 'seats'),
    closesDate: str(body, 'closes_date') || date,
    closesTime: str(body, 'closes_time') || time,
    methods: strList(body, 'methods'),
    message: rawStr(body, 'message'),
  };
}
