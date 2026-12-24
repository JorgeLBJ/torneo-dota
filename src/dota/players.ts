import { DotaLookupError } from './source.js';

/** What the pool needs from a Dota account: the current nickname and the medal of its latest matches. */
export interface PlayerSummary {
  accountId: number;
  /** `profile.personaname`, shown as an alias (never overwrites the name the admin typed). */
  nick: string | null;
  /** `rank_tier` as OpenDota reports it (tier * 10 + star), or null when the player has no calibrated matches. */
  rankTier: number | null;
  /** `leaderboard_rank` (Immortal only), or null. OpenDota never exposes the MMR itself. */
  leaderboardRank: number | null;
}

/** Port: where a player profile comes from. The application never talks to a concrete service. */
export interface PlayerSource {
  fetch(accountId: number): Promise<PlayerSummary>;
}

const BASE_URL = 'https://api.opendota.com/api/players';
const USER_AGENT = 'torneo-dota (+https://github.com/JorgeLBJ/torneo-dota)';
const NICK_MAX = 40;
const TIMEOUT_MS = 10_000;

const MESSAGES = {
  not_found: 'No encuentro esa cuenta de Dota. Revisa el ID de amigo.',
  rate_limited: 'OpenDota recibió demasiadas consultas. Espera un minuto e inténtalo de nuevo.',
  unavailable: 'OpenDota no responde ahora. Inténtalo de nuevo en unos minutos o escribe el apodo a mano.',
} as const;

const lookupError = (code: keyof typeof MESSAGES) => new DotaLookupError(code, MESSAGES[code]);

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The Dota nickname, trimmed and without control characters; null when the profile has none. */
function cleanNick(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NICK_MAX).trim();
  return text === '' ? null : text;
}

/** Talks to OpenDota's player endpoint (server side only). */
export class OpenDotaPlayerSource implements PlayerSource {
  async fetch(accountId: number): Promise<PlayerSummary> {
    const res = await fetch(`${BASE_URL}/${accountId}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw lookupError('unavailable');
    });
    if (res.status === 429) throw lookupError('rate_limited');
    if (res.status === 404) throw lookupError('not_found');
    if (!res.ok) throw lookupError('unavailable');
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) throw lookupError('unavailable');
    const profile = (body.profile ?? {}) as Record<string, unknown>;
    // A player with an empty profile is what an unknown (or 64-bit) id returns: not an error, but not a person.
    if (num(profile.account_id) === null && cleanNick(profile.personaname) === null) throw lookupError('not_found');
    const rankTier = num(body.rank_tier);
    const leaderboardRank = num(body.leaderboard_rank);
    return {
      accountId,
      nick: cleanNick(profile.personaname),
      rankTier: rankTier && rankTier > 0 ? rankTier : null,
      leaderboardRank: leaderboardRank && leaderboardRank > 0 ? leaderboardRank : null,
    };
  }
}
