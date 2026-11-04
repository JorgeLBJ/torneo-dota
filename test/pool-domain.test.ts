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
  medalFromSheetText,
  medalLabel,
  normalizeRoles,
  normalizeSearch,
  validateMedalCuts,
  parseAccountId,
  parseImport,
  parseMmrInput,
  parsePlayerName,
  positionLabel,
  roleFromText,
  statusLabel,
  type MedalCut,
} from '../src/domain/pool.js';

/** The cuts seeded by migration 018: 154 per star to Ancestral V, 161 in Divino, Inmortal from 5425. */
const CUTS: MedalCut[] = [
  { medal: 'herald', star: 1, minMmr: 0 },
  { medal: 'herald', star: 2, minMmr: 154 },
  { medal: 'herald', star: 3, minMmr: 308 },
  { medal: 'herald', star: 4, minMmr: 462 },
  { medal: 'herald', star: 5, minMmr: 616 },
  { medal: 'guardian', star: 1, minMmr: 770 },
  { medal: 'guardian', star: 2, minMmr: 924 },
  { medal: 'guardian', star: 3, minMmr: 1078 },
  { medal: 'guardian', star: 4, minMmr: 1232 },
  { medal: 'guardian', star: 5, minMmr: 1386 },
  { medal: 'crusader', star: 1, minMmr: 1540 },
  { medal: 'crusader', star: 2, minMmr: 1694 },
  { medal: 'crusader', star: 3, minMmr: 1848 },
  { medal: 'crusader', star: 4, minMmr: 2002 },
  { medal: 'crusader', star: 5, minMmr: 2156 },
  { medal: 'archon', star: 1, minMmr: 2310 },
  { medal: 'archon', star: 2, minMmr: 2464 },
  { medal: 'archon', star: 3, minMmr: 2618 },
  { medal: 'archon', star: 4, minMmr: 2772 },
  { medal: 'archon', star: 5, minMmr: 2926 },
  { medal: 'legend', star: 1, minMmr: 3080 },
  { medal: 'legend', star: 2, minMmr: 3234 },
  { medal: 'legend', star: 3, minMmr: 3388 },
  { medal: 'legend', star: 4, minMmr: 3542 },
  { medal: 'legend', star: 5, minMmr: 3696 },
  { medal: 'ancient', star: 1, minMmr: 3850 },
  { medal: 'ancient', star: 2, minMmr: 4004 },
  { medal: 'ancient', star: 3, minMmr: 4158 },
  { medal: 'ancient', star: 4, minMmr: 4312 },
  { medal: 'ancient', star: 5, minMmr: 4466 },
  { medal: 'divine', star: 1, minMmr: 4620 },
  { medal: 'divine', star: 2, minMmr: 4781 },
  { medal: 'divine', star: 3, minMmr: 4942 },
  { medal: 'divine', star: 4, minMmr: 5103 },
  { medal: 'divine', star: 5, minMmr: 5264 },
  { medal: 'immortal', star: 0, minMmr: 5425 },
];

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
      [153, 'Heraldo I'],
      [154, 'Heraldo II'],
      [4619, 'Ancestral V'],
      [4620, 'Divino I'],
      [5102, 'Divino III'],
      [5103, 'Divino IV'],
      [5263, 'Divino IV'],
      [5264, 'Divino V'],
      [5424, 'Divino V'],
      [5425, 'Inmortal'],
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
    expect(medalBand(CUTS, 'divine', 4)).toEqual({ from: 5103, to: 5263 });
    expect(medalBand(CUTS, 'immortal', 0)).toEqual({ from: 5425, to: null });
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
    // Nothing is missing between two stars: the band of each one ends right before the next start.
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'herald', 1)).toEqual({ from: 0, to: 153 });
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'divine', 5)).toEqual({ from: 5264, to: 5424 });
    expect(medalBand(DEFAULT_MEDAL_CUTS, 'immortal', 0)).toEqual({ from: 5425, to: null });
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
      expect(result.error).toContain('divino I'.toUpperCase().replace('DIVINO', 'Divino'));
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
    expect(parseMmrInput('')).toEqual({ ok: true, value: null });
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

describe('importing the sheet', () => {
  const text = [
    'Players\tRegion\tRango de Medalla\tMmr\tRoles',
    'Vonn\teu\tDivine 4\t5260\tMid, Off Lane, Support 4',
    'Gremory\tpe\tImmortal\t\tMid',
    'Jomakato\tUs\tLegend 2\t3380\tOff Lane, Support 4, Support 5',
    'Cristiano\tpe\tImmortal\t6500\tMid',
    '',
  ].join('\n');

  it('skips the header row and keeps the four columns it needs', () => {
    const preview = parseImport(text, ['PE', 'EU']);
    expect(preview.rows).toHaveLength(4);
    expect(preview.rows[0]).toEqual({ line: 2, name: 'Vonn', region: 'EU', regionText: 'eu', sheetMedal: 'Divine 4', mmr: 5260, roles: [2, 3, 4] });
    expect(preview.rows[1]).toMatchObject({ name: 'Gremory', region: 'PE', mmr: null, roles: [2] });
  });

  it('flags a region it does not know instead of inventing it', () => {
    const preview = parseImport(text, ['PE', 'EU']);
    expect(preview.rows[2]).toMatchObject({ name: 'Jomakato', region: null, regionText: 'Us', mmr: 3380 });
    expect(preview.warnings.join(' ')).toContain('Línea 4');
    expect(preview.warnings.join(' ')).toContain('Us');
  });

  it('accepts a four-column paste without the medal column', () => {
    const preview = parseImport('Vonn\tEU\t5260\tMid\n', ['PE', 'EU']);
    expect(preview.rows[0]).toMatchObject({ name: 'Vonn', region: 'EU', sheetMedal: '', mmr: 5260, roles: [2] });
  });

  it('reads the sheet medal only to compare it later', () => {
    expect(medalFromSheetText('Divine 4')?.label).toBe('Divino IV');
    expect(medalFromSheetText('Immortal')?.label).toBe('Inmortal');
    expect(medalFromSheetText('Ancient II')?.label).toBe('Ancestral II');
    expect(medalFromSheetText('Leyenda V')?.label).toBe('Leyenda V');
    expect(medalFromSheetText('basura')).toBeNull();
    expect(medalFromSheetText('Divine')).toBeNull();
  });

  it('flags a row with an unreadable MMR or role but still imports the rest', () => {
    const preview = parseImport('X\tpe\tImmortal\tmil\tMid, Cucaracha', ['PE', 'EU']);
    expect(preview.rows[0]).toMatchObject({ name: 'X', mmr: null, roles: [2] });
    expect(preview.warnings.join(' ')).toContain('MMR');
    expect(preview.warnings.join(' ')).toContain('Cucaracha');
  });

  it('ignores blank lines and rows without a name', () => {
    const preview = parseImport('\n\tpe\tImmortal\t5000\tMid\n', ['PE', 'EU']);
    expect(preview.rows).toHaveLength(0);
  });
});
