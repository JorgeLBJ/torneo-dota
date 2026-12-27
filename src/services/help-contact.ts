import type { Repository } from '../db/repository.js';

/** Opens WhatsApp with the organizer and the message already written, or null when the organizer gave no number. */
export function helpLink(repo: Repository, message: string): string | null {
  const digits = repo.getHelpWhatsapp().replace(/\D/g, '');
  return digits === '' ? null : `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
