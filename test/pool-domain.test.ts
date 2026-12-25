import { describe, expect, it } from 'vitest';
import {
  MEDAL_NAMES,
  POOL_STATUSES,
  POSITIONS,
  medalBand,
  medalForMmr,
  medalFromRankTier,
  DEFAULT_MEDAL_CUTS,
  matchesSearch,
  medalLabel,
  normalizeRoles,
  normalizeSearch,
  validateMedalCuts,
  parseAccountId,
  parseMmrInput,
  parsePlayerName,
  positionLabel,
  roleFromText,
  starsApart,
  statusLabel,
  type MedalCut,
} from '../src/domain/pool.js';

/** The league's table, kept as one constant: it is also what the seeded database must contain. */
const CUTS: MedalCut[] = [...DEFAULT_MEDAL_CUTS];

describe('medals derived from MMR', () => {
  it('labels every medal with its Roman star, and Inmortal without one', () => {
    expect(medalLabel('divine', 4)).toBe('Divino IV');
    expect(medalLabel('ancient', 5)).toBe('Ancestral V');
    expect(medalLabel('immortal', 0)).toBe('Inmortal');
    expect(MEDAL_NAMES.herald).toBe('Heraldo');
  });

  it('maps each boundary to the medal that starts there', () => {
    const cases: [number, string][] = [
      [0, 'Heraldo I'],
      [150, 'Heraldo I'],
      [151, 'Heraldo II'],
      [769, 'Heraldo V'],
      [770, 'Guardián I'],
      [4619, 'Ancestral V'],
      [4620, 'Divino I'],
      [5100, 'Divino III'],
      [5101, 'Divino IV'],
      [5260, 'Divino IV'],
      [5261, 'Divino V'],
      [5619, 'Divino V'],
      [5620, 'Inmortal'],
      [6971, 'Inmortal'],
    ];
    for (const [mmr, label] of cases) expect(medalForMmr(mmr, CUTS)?.label).toBe(label);
  });

  it('reproduces the values typed in the stakeholder sheet', () => {
    // These three are exactly what the sheet says, which is why these cuts were chosen.
    expect(medalForMmr(5260, CUTS)?.label).toBe('Divino IV');
    expect(medalForMmr(5100, CUTS)?.label).toBe('Divino III');
    expect(medalForMmr(4940, CUTS)?.label).toBe('Divino II');
  });

  it('shows no medal without MMR', () => {
    expect(medalForMmr(null, CUTS)).toBeNull();
    expect(medalForMmr(undefined, CUTS)).toBeNull();
  });

  it('reports the band a medal covers, open-ended for Inmortal', () => {
    expect(medalBand(CUTS, 'divine', 4)).toEqual({ from: 5101, to: 5260 });
    expect(medalBand(CUTS, 'immortal', 0)).toEqual({ from: 5620, to: null });
  });

  it('reads a medal from the API rank_tier (tier * 10 + star)', () => {
    // OpenDota encodes 43 as Archon III and 63 as Ancient III (tier * 10 + star).
    expect(medalFromRankTier(43)?.label).toBe('Arconte III');
    expect(medalFromRankTier(63)?.label).toBe('Ancestral III');
    expect(medalFromRankTier(11)?.label).toBe('Heraldo I');
    expect(medalFromRankTier(80)?.label).toBe('Inmortal');
    expect(medalFromRankTier(0)).toBeNull();
    expect(medalFromRankTier(null)).toBeNull();
    expect(medalFromRankTier(99)).toBeNull();
  });
});

describe('the cut table', () => {
  it('ships 36 defaults that cover every MMR without gaps or overlaps', () => {
    expect(DEFAULT_MEDAL_CUTS).toHaveLength(36);
    const checked = validateMedalCuts([...DEFAULT_MEDAL_CUTS]);
    expect(checked.ok).toBe(true);
    // The league's own table: 0–150, 151–300, … and Divino V ending at 5619.
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'herald', 1)).toEqual({ from: 0, to: 150 });
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'herald', 5)).toEqual({ from: 601, to: 769 });
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'divine', 5)).toEqual({ from: 5261, to: 5619 });
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'immortal', 0)).toEqual({ from: 5620, to: null });
    expect(medalForMmr(5619, DEFAULT_MEDAL_CUTS)?.label).toBe('Divino V');
    expect(medalForMmr(5620, DEFAULT_MEDAL_CUTS)?.label).toBe('Inmortal');
  });

  it('keeps every MMR covered when a star starts later', () => {
    const moved = DEFAULT_MEDAL_CUTS.map((cut) => (cut.medal === 'herald' && cut.star === 2 ? { ...cut, minMmr: 120 } : cut));
    const checked = validateMedalCuts(moved);
    expect(checked.ok).toBe(true);
    // 0–119 still belongs to Heraldo I: no hole, even if the organizer writes 120 instead of 154.
    expect(medalForMmr(119, moved)?.label).toBe('Heraldo I');
    expect(medalForMmr(120, moved)?.label).toBe('Heraldo II');
    expect(medalBand(moved, 'herald', 1)).toEqual({ from: 0, to: 119 });
  });

  it('refuses a repeated or smaller cut and says which medal needs to move', () => {
    const repeated = DEFAULT_MEDAL_CUTS.map((cut) => (cut.medal === 'divine' && cut.star === 2 ? { ...cut, minMmr: 4620 } : cut));
    const result = validateMedalCuts(repeated);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('Divino II');
      expect(result.error).toContain('Divino I');
      expect(result.error).toContain('4621');
    }
    const notNumber = DEFAULT_MEDAL_CUTS.map((cut) => (cut.medal === 'herald' && cut.star === 1 ? { ...cut, minMmr: Number.NaN } : cut));
    const bad = validateMedalCuts(notNumber);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('número entero');
  });
});

describe('search normalization', () => {
  it('ignores case, accents and punctuation', () => {
    expect(normalizeSearch('Watsúbro')).toBe('watsubro');
    expect(normalizeSearch('  iKeizy. ')).toBe('ikeizy');
    expect(matchesSearch('iKeizy', 'KEIZY')).toBe(true);
    expect(matchesSearch('Watsubro', 'watsúbro')).toBe(true);
    expect(matchesSearch('Tradeo', 'tradeo-')).toBe(true);
    expect(matchesSearch('Negrito Wtf', 'wtf negrito')).toBe(true);
    expect(matchesSearch('Vonn', 'vonn eu')).toBe(false);
    expect(matchesSearch('Vonn', '')).toBe(true);
  });

  it('reads every alphabet, and symbols only as they are', () => {
    expect(matchesSearch('Дмитрий', 'дмитрии')).toBe(true);
    expect(matchesSearch('中文 Player', '中')).toBe(true);
    expect(matchesSearch('Vonn', 'Дмитрий')).toBe(false);
    expect(matchesSearch('Vonn', '%')).toBe(false);
    expect(matchesSearch('100%_real', '%_')).toBe(true);
  });
});

describe('roles', () => {
  it('names the five positions', () => {
    expect(POSITIONS.map((p) => [p.position, p.label])).toEqual([
      [1, 'Hard Carry'],
      [2, 'Mid'],
      [3, 'Off Lane'],
      [4, 'Support 4'],
      [5, 'Support 5'],
    ]);
    expect(positionLabel(4)).toBe('Support 4');
  });

  it('understands the words the sheet uses', () => {
    const cases: [string, number | null][] = [
      ['Hard Carry', 1],
      ['Mid', 2],
      ['Off Lane', 3],
      ['Support 4', 4],
      ['Support 5', 5],
      ['s5', 5],
      ['offlane', 3],
      ['4', 4],
      ['carry', 1],
      ['Cochino', null],
    ];
    for (const [text, position] of cases) expect(roleFromText(text)).toBe(position);
  });

  it('keeps only valid positions, sorted and unique', () => {
    expect(normalizeRoles(['4', '1', '4', '9', 'x'])).toEqual([1, 4]);
    expect(normalizeRoles([])).toEqual([]);
  });
});

describe('statuses', () => {
  it('offers the four states with Spanish labels', () => {
    expect(POOL_STATUSES).toEqual(['por_contactar', 'confirmado', 'en_duda', 'descartado']);
    expect(statusLabel('por_contactar')).toBe('Por contactar');
    expect(statusLabel('en_duda')).toBe('En duda');
  });
});

describe('player input', () => {
  it('accepts a MMR written with spaces or dots and rejects nonsense with one message', () => {
    expect(parseMmrInput('5260')).toEqual({ ok: true, value: 5260 });
    expect(parseMmrInput('5 260')).toEqual({ ok: true, value: 5260 });
    expect(parseMmrInput('5.260')).toEqual({ ok: true, value: 5260 });
    expect(parseMmrInput('0')).toEqual({ ok: true, value: 0 });
    expect(parseMmrInput(' ')).toEqual({ ok: false, error: 'Escribe el MMR. Si no tiene, pon 0.' });
    for (const bad of ['-5', 'abc', '20001', '10.5']) {
      const result = parseMmrInput(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain('MMR');
    }
  });

  it('accepts a 32-bit Dota friend id and rejects the 64-bit SteamID', () => {
    expect(parseAccountId('86745912')).toEqual({ ok: true, value: 86745912 });
    expect(parseAccountId('')).toEqual({ ok: true, value: null });
    for (const bad of ['0', 'abc', '76561197960265728', '99999999999']) {
      const result = parseAccountId(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain('ID de Dota');
    }
  });

  it('requires a name of at most 60 characters', () => {
    expect(parsePlayerName(' Vonn ')).toEqual({ ok: true, value: 'Vonn' });
    expect(parsePlayerName('').ok).toBe(false);
    expect(parsePlayerName('x'.repeat(61)).ok).toBe(false);
  });
});

describe('the medal of Dota against the MMR', () => {
  it('counts the stars between them, across tiers', () => {
    // Ancestral IV starts at 4301; 63 is Ancestral III, 71 Divino I, 80 Inmortal.
    expect([63, 64, 65, 71].map((rank) => starsApart(4310, rank, DEFAULT_MEDAL_CUTS))).toEqual([-1, 0, 1, 2]);
    expect(starsApart(5700, 80, DEFAULT_MEDAL_CUTS)).toBe(0);
    expect(starsApart(5300, 80, DEFAULT_MEDAL_CUTS)).toBe(1);
  });

  it('says nothing when one of them is unknown', () => {
    expect(starsApart(null, 63, DEFAULT_MEDAL_CUTS)).toBeNull();
    expect(starsApart(4310, null, DEFAULT_MEDAL_CUTS)).toBeNull();
  });
});
