import { Hono } from 'hono';
import type { PoolPlayer, PoolPlayerInput } from '../../db/repository.js';
import type { PlayerSummary } from '../../dota/players.js';
import { DotaLookupError } from '../../dota/source.js';
import {
  DEFAULT_MEDAL_CUTS,
  MMR_MAX,
  isPoolStatus,
  matchesSearch,
  medalForMmr,
  medalFromRankTier,
  medalFromSheetText,
  normalizeRoles,
  parseAccountId,
  parseImport,
  parseMmrInput,
  parseNotes,
  parsePlayerName,
  validateMedalCuts,
  type ImportRow,
} from '../../domain/pool.js';
import type { AdminEnv, Deps } from '../context.js';
import { rawStr, readBody, str, strList, type Body } from '../form.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { fail, ok, type Checked } from '../validate.js';
import { ImportView, MedalsView, PlayerFormView, PoolView, type ImportPreviewRow, type PlayerFormValues, type PoolFilters } from '../views/pool.js';

const NAME_FILTER_MAX = 60;
const IMPORT_MAX_CHARS = 20_000;
const BULK_MAX = 200;

const filtersFrom = (read: (key: string) => string | undefined): PoolFilters => ({
  q: (read('q') ?? '').slice(0, NAME_FILTER_MAX),
  region: read('region') ?? '',
  role: read('role') ?? '',
  status: read('status') ?? '',
});

function matchesFilters(player: PoolPlayer, filters: PoolFilters): boolean {
  if (filters.region === 'none' && player.region !== null) return false;
  if (filters.region !== '' && filters.region !== 'none' && player.region !== filters.region) return false;
  if (filters.role !== '' && !player.roles.includes(Number(filters.role))) return false;
  if (filters.status !== '' && player.status !== filters.status) return false;
  if (filters.q !== '' && !matchesSearch(`${player.name} ${player.dotaNick ?? ''} ${player.accountId ?? ''}`, filters.q)) {
    return false;
  }
  return true;
}

/** The form values as typed, so a rejected submit can be shown again unchanged. */
const valuesFromBody = (body: Body): PlayerFormValues => ({
  name: str(body, 'name'),
  region: str(body, 'region'),
  mmr: str(body, 'mmr'),
  accountId: str(body, 'accountId'),
  status: str(body, 'status') || 'por_contactar',
  notes: rawStr(body, 'notes'),
  roles: strList(body, 'roles'),
});

const valuesFromQuery = (read: (key: string) => string | undefined, readAll: (key: string) => string[]): PlayerFormValues => ({
  name: (read('name') ?? '').slice(0, 60),
  region: read('region') ?? '',
  mmr: (read('mmr') ?? '').slice(0, 10),
  accountId: (read('accountId') ?? '').slice(0, 10),
  status: read('status') ?? 'por_contactar',
  notes: (read('notes') ?? '').slice(0, 500),
  roles: readAll('roles'),
});

const valuesFromPlayer = (player: PoolPlayer): PlayerFormValues => ({
  name: player.name,
  region: player.region ?? '',
  mmr: player.mmr === null ? '' : String(player.mmr),
  accountId: player.accountId === null ? '' : String(player.accountId),
  status: player.status,
  notes: player.notes ?? '',
  roles: player.roles.map(String),
});

function parsePlayerInput(body: Body, regions: string[], players: PoolPlayer[], ownId?: number): Checked<PoolPlayerInput> {
  const name = parsePlayerName(str(body, 'name'));
  if (!name.ok) return name;
  const region = str(body, 'region');
  if (region !== '' && !regions.includes(region)) return fail('Elige una región de la lista.');
  const mmr = parseMmrInput(str(body, 'mmr'));
  if (!mmr.ok) return mmr;
  const account = parseAccountId(str(body, 'accountId'));
  if (!account.ok) return account;
  if (account.value !== null) {
    const owner = players.find((p) => p.accountId === account.value && p.id !== ownId);
    if (owner) return fail(`Ese ID de Dota ya está vinculado a «${owner.name}».`);
  }
  const status = str(body, 'status');
  if (!isPoolStatus(status)) return fail('Elige un estado válido.');
  const notes = parseNotes(rawStr(body, 'notes'));
  if (!notes.ok) return notes;
  return ok({
    name: name.value,
    region: region === '' ? null : region,
    mmr: mmr.value,
    accountId: account.value,
    status,
    notes: notes.value,
    roles: normalizeRoles(strList(body, 'roles')),
  });
}

interface LookupOutcome {
  summary?: PlayerSummary;
  error?: string;
}

/** Looks a Dota account up once, refusing an id that already belongs to another player. */
async function lookupAccount(deps: Deps, raw: string, ownId?: number): Promise<LookupOutcome> {
  const parsed = parseAccountId(raw);
  if (!parsed.ok) return { error: parsed.error };
  if (parsed.value === null) return {};
  const owner = deps.repo.findPoolPlayerByAccount(parsed.value);
  if (owner && owner.id !== ownId) return { error: `Ese ID de Dota ya está vinculado a «${owner.name}».` };
  try {
    return { summary: await deps.player.fetch(parsed.value) };
  } catch (error) {
    return { error: error instanceof DotaLookupError ? error.message : 'No se pudo consultar Dota ahora. Inténtalo de nuevo.' };
  }
}

const syncOne = async (
  deps: Deps,
  player: PoolPlayer,
): Promise<{ ok: true; nick: string | null; rankTier: number | null; leaderboardRank: number | null } | { ok: false; error: string }> => {
  if (player.accountId === null) return { ok: false, error: `«${player.name}» no tiene ID de Dota.` };
  const outcome = await lookupAccount(deps, String(player.accountId), player.id);
  if (outcome.error || !outcome.summary) return { ok: false, error: outcome.error ?? 'No se pudo consultar Dota ahora.' };
  deps.repo.syncPoolPlayer(player.id, {
    dotaNick: outcome.summary.nick ?? player.dotaNick,
    apiRankTier: outcome.summary.rankTier,
    apiLeaderboardRank: outcome.summary.leaderboardRank,
    apiSyncedAt: deps.now().toISOString(),
  });
  return {
    ok: true,
    nick: outcome.summary.nick,
    rankTier: outcome.summary.rankTier,
    leaderboardRank: outcome.summary.leaderboardRank,
  };
};

/** Preview rows carry the notes the screen shows per line; they are not stored. */
function previewRows(rows: ImportRow[], deps: Deps): ImportPreviewRow[] {
  const existing = new Set(deps.repo.listPoolPlayers().map((p) => p.name.toLowerCase()));
  const cuts = deps.repo.listMedalCuts();
  return rows.map((row) => {
    const medal = medalForMmr(row.mmr, cuts);
    const notes: string[] = [];
    if (row.mmr === null) notes.push('Falta MMR');
    if (row.region === null) notes.push(row.regionText === '' ? 'Falta región' : `Región ${row.regionText} no configurada`);
    const sheetMedal = medalFromSheetText(row.sheetMedal);
    if (sheetMedal && medal && sheetMedal.label !== medal.label) notes.push(`La hoja decía ${sheetMedal.label}`);
    if (existing.has(row.name.toLowerCase())) notes.push('Ya existe');
    return { ...row, medal, notes };
  });
}

export function poolRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  app.get('/bolsa', (c) => {
    const filters = filtersFrom((key) => c.req.query(key));
    const cuts = repo.listMedalCuts();
    const all = repo.listPoolPlayers();
    const shown = all.filter((player) => matchesFilters(player, filters));
    const immortal = all.filter((player) => medalForMmr(player.mmr, cuts)?.medal === 'immortal').length;
    return renderPage(
      c,
      deps,
      { title: 'Bolsa de jugadores', active: 'bolsa' },
      <PoolView
        players={shown}
        filters={filters}
        regions={repo.listPoolRegions()}
        cuts={cuts}
        counts={{
          total: all.length,
          shown: shown.length,
          immortal,
          noMmr: all.filter((player) => player.mmr === null).length,
          noRegion: all.filter((player) => player.region === null).length,
        }}
        hasAccounts={all.some((player) => player.accountId !== null)}
      />,
    );
  });

  app.get('/bolsa/nuevo', async (c) => {
    const values = valuesFromQuery(
      (key) => c.req.query(key),
      (key) => c.req.queries(key) ?? [],
    );
    const lookup = values.accountId === '' ? {} : await lookupAccount(deps, values.accountId);
    if (lookup.summary && values.name === '') values.name = lookup.summary.nick ?? '';
    return renderPage(
      c,
      deps,
      { title: 'Nuevo jugador', active: 'bolsa' },
      <PlayerFormView
        values={values}
        regions={repo.listPoolRegions()}
        cuts={repo.listMedalCuts()}
        lookup={lookup.summary}
        lookupError={lookup.error}
      />,
    );
  });

  app.post('/bolsa', async (c) => {
    const regions = repo.listPoolRegions().map((region) => region.code);
    const parsed = parsePlayerInput(await readBody(c), regions, repo.listPoolPlayers());
    if (!parsed.ok) {
      setFlash(c, 'error', parsed.error);
      return c.redirect('/admin/bolsa/nuevo', 303);
    }
    repo.createPoolPlayer(parsed.value);
    setFlash(c, 'ok', `«${parsed.value.name}» se añadió a la bolsa.`);
    return c.redirect('/admin/bolsa', 303);
  });

  app.get('/bolsa/:id/editar', async (c) => {
    const player = repo.getPoolPlayer(Number(c.req.param('id')));
    if (!player) {
      setFlash(c, 'error', 'Ese jugador no existe.');
      return c.redirect('/admin/bolsa', 303);
    }
    const fromQuery = c.req.query('accion') === 'consultar';
    const values = fromQuery
      ? valuesFromQuery(
          (key) => c.req.query(key),
          (key) => c.req.queries(key) ?? [],
        )
      : valuesFromPlayer(player);
    const lookup = fromQuery && values.accountId !== '' ? await lookupAccount(deps, values.accountId, player.id) : {};
    if (lookup.summary && values.name === '') values.name = lookup.summary.nick ?? '';
    return renderPage(
      c,
      deps,
      { title: `Editar ${player.name}`, active: 'bolsa' },
      <PlayerFormView
        player={player}
        values={values}
        regions={repo.listPoolRegions()}
        cuts={repo.listMedalCuts()}
        lookup={lookup.summary}
        lookupError={lookup.error}
      />,
    );
  });

  app.post('/bolsa/actualizar', async (c) => {
    const ids = strList(await readBody(c), 'ids').slice(0, BULK_MAX);
    const players = ids.map((id) => repo.getPoolPlayer(Number(id))).filter((player): player is PoolPlayer => player !== undefined);
    let updated = 0;
    const failed: string[] = [];
    for (const player of players) {
      const result = await syncOne(deps, player);
      if (result.ok) updated += 1;
      else failed.push(player.name);
    }
    if (updated === 0 && failed.length === 0) {
      setFlash(c, 'error', 'No hay jugadores con ID de Dota que actualizar.');
    } else if (failed.length > 0) {
      setFlash(c, 'warn', `Actualizados ${updated} de ${players.length} (apodo y medalla de referencia; el MMR no cambia). Fallaron: ${failed.join(', ')}.`);
    } else {
      setFlash(c, 'ok', `Actualizados ${updated} jugadores: apodo y medalla de referencia. OpenDota no publica el MMR, así que se mantiene el registrado.`);
    }
    return c.redirect('/admin/bolsa', 303);
  });

  app.get('/bolsa/medallas', (c) => {
    const cuts = repo.listMedalCuts();
    const probeText = (c.req.query('probar') ?? '').slice(0, 7);
    const parsed = probeText === '' ? null : parseMmrInput(probeText);
    const probe =
      parsed === null
        ? undefined
        : { raw: probeText, mmr: parsed.ok ? parsed.value : null, medal: parsed.ok ? medalForMmr(parsed.value, cuts) : null };
    return renderPage(
      c,
      deps,
      { title: 'Medallas y regiones', active: 'bolsa' },
      <MedalsView cuts={cuts} regions={repo.listPoolRegions()} players={repo.listPoolPlayers()} probe={probe} />,
    );
  });

  app.post('/bolsa/medallas', async (c) => {
    const body = await readBody(c);
    const submitted = repo.listMedalCuts().map((cut) => {
      const raw = str(body, `mmr:${cut.medal}:${cut.star}`);
      return { ...cut, minMmr: /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN };
    });
    const checked = validateMedalCuts(submitted);
    if (!checked.ok) {
      setFlash(c, 'error', checked.error);
      return c.redirect('/admin/bolsa/medallas', 303);
    }
    repo.saveMedalCuts(checked.value);
    setFlash(c, 'ok', 'Tabla de medallas guardada: los jugadores ya usan los nuevos cortes.');
    return c.redirect('/admin/bolsa/medallas', 303);
  });

  app.post('/bolsa/medallas/restaurar', (c) => {
    repo.saveMedalCuts([...DEFAULT_MEDAL_CUTS]);
    setFlash(c, 'ok', 'Tabla de medallas restaurada a los valores por defecto.');
    return c.redirect('/admin/bolsa/medallas', 303);
  });

  app.post('/bolsa/regiones', async (c) => {
    const body = await readBody(c);
    const code = str(body, 'code').toUpperCase();
    const label = str(body, 'label');
    if (!/^[A-Z]{2,6}$/.test(code)) {
      setFlash(c, 'error', 'El código de la región usa de 2 a 6 letras (por ejemplo PE o EU).');
      return c.redirect('/admin/bolsa/medallas', 303);
    }
    if (label.length < 2 || label.length > 40) {
      setFlash(c, 'error', 'El nombre de la región debe tener entre 2 y 40 caracteres.');
      return c.redirect('/admin/bolsa/medallas', 303);
    }
    if (repo.listPoolRegions().some((region) => region.code === code)) {
      setFlash(c, 'error', `La región ${code} ya existe.`);
      return c.redirect('/admin/bolsa/medallas', 303);
    }
    repo.createPoolRegion(code, label);
    setFlash(c, 'ok', `Región ${code} agregada.`);
    return c.redirect('/admin/bolsa/medallas', 303);
  });

  app.post('/bolsa/regiones/:code/eliminar', (c) => {
    const code = c.req.param('code').toUpperCase();
    if (repo.poolRegionInUse(code)) {
      setFlash(c, 'error', `No se puede quitar ${code}: tiene jugadores asignados.`);
    } else if (repo.listPoolRegions().some((region) => region.code === code)) {
      repo.deletePoolRegion(code);
      setFlash(c, 'ok', `Región ${code} quitada.`);
    } else {
      setFlash(c, 'error', 'Esa región no existe.');
    }
    return c.redirect('/admin/bolsa/medallas', 303);
  });

  app.get('/bolsa/importar', (c) =>
    renderPage(c, deps, { title: 'Importar hoja', active: 'bolsa' }, <ImportView text="" />),
  );

  app.post('/bolsa/importar', async (c) => {
    const body = await readBody(c);
    const text = rawStr(body, 'text').slice(0, IMPORT_MAX_CHARS);
    const action = str(body, 'accion');
    const regions = repo.listPoolRegions().map((region) => region.code);
    const preview = parseImport(text, regions);
    const rows = previewRows(preview.rows, deps);
    if (action !== 'importar') {
      return renderPage(c, deps, { title: 'Importar hoja', active: 'bolsa' }, <ImportView text={text} rows={rows} warnings={preview.warnings} />);
    }
    let imported = 0;
    let skipped = 0;
    const existing = new Set(repo.listPoolPlayers().map((player) => player.name.toLowerCase()));
    for (const row of rows) {
      if (row.name.length > 60 || existing.has(row.name.toLowerCase())) {
        skipped += 1;
        continue;
      }
      repo.createPoolPlayer({
        name: row.name,
        region: row.region,
        mmr: row.mmr,
        accountId: null,
        status: 'por_contactar',
        notes: null,
        roles: row.roles,
      });
      existing.add(row.name.toLowerCase());
      imported += 1;
    }
    setFlash(c, imported > 0 ? 'ok' : 'error', imported > 0 ? `Se importaron ${imported} jugadores${skipped > 0 ? `; ${skipped} se omitieron por ya existir` : ''}.` : 'No se importó ningún jugador.');
    return c.redirect('/admin/bolsa', 303);
  });

  app.post('/bolsa/:id/traer', async (c) => {
    const player = repo.getPoolPlayer(Number(c.req.param('id')));
    if (!player) {
      setFlash(c, 'error', 'Ese jugador no existe.');
      return c.redirect('/admin/bolsa', 303);
    }
    const result = await syncOne(deps, player);
    if (!result.ok) {
      setFlash(c, 'error', result.error);
    } else {
      const reference = result.rankTier === null ? 'sin medalla calibrada' : `medalla de referencia ${medalFromRankTier(result.rankTier)?.label ?? result.rankTier}`;
      const leader = result.leaderboardRank === null ? '' : `, líder #${result.leaderboardRank}`;
      setFlash(c, 'ok', `${player.name}: apodo «${result.nick ?? 'sin apodo'}», ${reference}${leader}. OpenDota no publica el MMR: se mantiene el registrado.`);
    }
    return c.redirect('/admin/bolsa', 303);
  });

  app.post('/bolsa/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const player = Number.isInteger(id) ? repo.getPoolPlayer(id) : undefined;
    if (!player) {
      setFlash(c, 'error', 'Ese jugador no existe.');
      return c.redirect('/admin/bolsa', 303);
    }
    const regions = repo.listPoolRegions().map((region) => region.code);
    const parsed = parsePlayerInput(await readBody(c), regions, repo.listPoolPlayers(), id);
    if (!parsed.ok) {
      setFlash(c, 'error', parsed.error);
      return c.redirect(`/admin/bolsa/${id}/editar`, 303);
    }
    repo.updatePoolPlayer(id, parsed.value);
    setFlash(c, 'ok', `«${parsed.value.name}» se guardó.`);
    return c.redirect('/admin/bolsa', 303);
  });

  app.post('/bolsa/:id/eliminar', (c) => {
    const id = Number(c.req.param('id'));
    const player = Number.isInteger(id) ? repo.getPoolPlayer(id) : undefined;
    if (!player) {
      setFlash(c, 'error', 'Ese jugador no existe.');
      return c.redirect('/admin/bolsa', 303);
    }
    repo.deletePoolPlayer(player.id);
    setFlash(c, 'ok', `«${player.name}» se quitó de la bolsa.`);
    return c.redirect('/admin/bolsa', 303);
  });

  return app;
}
