import { afterEach, describe, expect, it, vi } from 'vitest';
import { DotaLookupError } from '../src/dota/source.js';
import { OpenDotaPlayerSource } from '../src/dota/players.js';

const source = new OpenDotaPlayerSource();

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('OpenDota player lookup', () => {
  it('reads the nickname, the reference medal and the Immortal leaderboard position', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ profile: { account_id: 86745912, personaname: 'radiation' }, rank_tier: 80, leaderboard_rank: 77 })),
    );
    await expect(source.fetch(86745912)).resolves.toEqual({
      accountId: 86745912,
      nick: 'radiation',
      rankTier: 80,
      leaderboardRank: 77,
    });
  });

  it('never invents a MMR: the response has no such field and the summary has none either', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          profile: { account_id: 1, personaname: 'x' },
          rank_tier: 43,
          leaderboard_rank: null,
          competitive_rank: null,
          solo_competitive_rank: null,
          mmr_estimate: null,
        }),
      ),
    );
    const summary = await source.fetch(1);
    expect(summary).not.toHaveProperty('mmr');
    expect(summary.rankTier).toBe(43);
    expect(summary.leaderboardRank).toBeNull();
  });

  it('treats an empty profile as a missing account and maps HTTP errors to Spanish messages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ profile: {}, rank_tier: null })));
    await expect(source.fetch(42)).rejects.toBeInstanceOf(DotaLookupError);

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'rate' }, 429)));
    await expect(source.fetch(42)).rejects.toMatchObject({ code: 'rate_limited' });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'nope' }, 404)));
    await expect(source.fetch(42)).rejects.toMatchObject({ code: 'not_found' });
  });
});
