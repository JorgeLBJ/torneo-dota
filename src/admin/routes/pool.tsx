import { Hono, type Context } from 'hono';
import type { PoolPlayer } from '../../db/repository.js';
import { DEFAULT_MEDAL_CUTS, DEFAULT_REGION, isUnchecked, matchesSearch, medalForMmr, parseMmrInput, validateMedalCuts } from '../../domain/pool.js';
import { dayAndMonth, shortDateTime } from '../../format/human.js';
import { utcToZoned } from '../../format/timezone.js';
import { askDota } from '../../services/accounts.js';
import { driftedPlayers, keepChoices, keepMmr, lookupDota, newerClaim, parseRecord, saveRecord, valuesOf } from '../../services/player-admin.js';
import { openTournaments } from '../../services/tournament-card.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str, strList } from '../form.js';
import { setFlash } from '../flash.js';
import { adminTimeZone, renderPage, workingTournament } from '../render.js';
import { MedalsView, PoolView, VIEWS, viewPath, type CheckRow, type ListProps, type PoolFilters, type View } from '../views/pool.js';

const NAME_FILTER_MAX = 60;
const BULK_MAX = 200;

const filtersFrom = (read: (key: string) => string | undefined): PoolFilters => ({
  q: (read('q') ?? '').slice(0, NAME_FILTER_MAX),
  region: read('region') ?? '',
  role: read('role') ?? '',
});

function matchesFilters(player: PoolPlayer, filters: PoolFilters): boolean {
  if (filters.region !== '' && player.region !== filters.region) return false;
  if (filters.role !== '' && !player.roles.includes(Number(filters.role))) return false;
  return matchesSearch(`${player.name} ${player.dotaNick ?? ''} ${player.email} ${player.accountId ?? ''}`, filters.q);
}

/** The tournament whose registrations the list shows: the one being worked on, else one taking them. */
function listTournament(c: Context<AdminEnv>, deps: Deps) {
  const working = workingTournament(c, deps);
  return working && working.registration !== 'sin' ? working : openTournaments(deps.repo, deps.now())[0]?.tournament;
}

type Extra = Partial<Pick<ListProps, 'typed'>> & { driftError?: ListProps['drift']['error']; status?: 200 | 400 };

function renderList(c: Context<AdminEnv>, deps: Deps, view: View, extra: Extra = {}) {
  const { repo } = deps;
  const players = repo.listPoolPlayers();
  const cuts = repo.listMedalCuts();
  const filters = filtersFrom((key) => c.req.query(key));
  const tournament = listTournament(c, deps);
  // Cancelled ones are history: the live registration, else the last cancelled, says where the player stands.
  const registrations = new Map(
    tournament
      ? repo
          .listRegistrations({ tournamentId: tournament.id })
          .sort((a, b) => Number(b.state === 'anulado') - Number(a.state === 'anulado'))
          .map((registration) => [registration.playerId, registration])
      : [],
  );
  const waiting = (player: PoolPlayer) => Number(registrations.get(player.id)?.state !== 'revision');
  const lists: Record<View, PoolPlayer[]> = {
    todos: players,
    porcorroborar: players.filter(isUnchecked).sort((a, b) => waiting(a) - waiting(b)),
    revisar: driftedPlayers(players, cuts),
    bloqueados: players.filter((player) => player.blocked),
  };
  const zone = adminTimeZone(deps);
  const synced = players.map((player) => player.apiSyncedAt).filter((at): at is string => at !== null).sort().at(-1);
  const since = new Map(
    (view === 'revisar' ? lists.revisar : []).flatMap((player) => {
      const last = repo.listMmrHistory(player.id)[0];
      return last ? [[player.id, dayAndMonth(utcToZoned(last.createdAt, zone).date)] as const] : [];
    }),
  );
  return renderPage(
    c,
    deps,
    { title: 'Jugadores', active: 'jugadores', assets: ['players.css', 'players.js'], status: extra.status ?? 200 },
    <PoolView
      view={view}
      players={players}
      shown={view === 'todos' ? players.filter((player) => matchesFilters(player, filters)) : lists[view]}
      counts={{ todos: players.length, porcorroborar: lists.porcorroborar.length, revisar: lists.revisar.length, bloqueados: lists.bloqueados.length }}
      filters={filters}
      regions={repo.listPoolRegions()}
      cuts={cuts}
      tournament={tournament}
      registrations={registrations}
      typed={extra.typed}
      drift={{ since, lastSync: synced ? shortDateTime(synced, zone) : null, error: extra.driftError }}
    />,
  );
}

export function poolRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  // The registry used to be called Bolsa: old bookmarks keep working.
  app.get('/bolsa/*', (c) => c.redirect(c.req.path.replace('/admin/bolsa', '/admin/jugadores') + new URL(c.req.url).search, 301));

  app.get('/jugadores', async (c) => {
    const view = VIEWS.find((item) => item === c.req.query('ver')) ?? (c.req.query('consultar') ? 'porcorroborar' : 'todos');
    // «Consultar» of a row of «Por corroborar»: what was typed comes back, nothing is saved.
    const player = c.req.query('consultar') ? repo.getPoolPlayer(Number(c.req.query('consultar'))) : undefined;
    let typed: CheckRow | undefined;
    if (player) {
      const accountId = (c.req.query('accountId') ?? '').slice(0, 10);
      const lookup = await lookupDota(repo, deps.player, accountId, player.id, deps.now);
      // Read again: the player may have chosen their roles or region while Dota answered.
      const current = repo.getPoolPlayer(player.id) ?? player;
      typed = {
        id: player.id,
        accountId,
        mmr: keepMmr((c.req.query('mmr') ?? '').slice(0, 5), c.req.query('asked'), current),
        ...keepChoices({ region: c.req.query('region') ?? '', roles: c.req.queries('roles') ?? [] }, c.req.query('was') ?? '', current),
        lookup,
      };
    }
    return renderList(c, deps, view, { typed });
  });

  const missing = (c: Context<AdminEnv>, view: View, text: string) => {
    setFlash(c, 'error', text);
    return c.redirect(viewPath(view), 303);
  };

  app.post('/jugadores/:id{[0-9]+}/corroborar', async (c) => {
    const body = await readBody(c);
    const player = repo.getPoolPlayer(Number(c.req.param('id')));
    if (!player) return missing(c, 'porcorroborar', 'Ese jugador no existe.');
    if (!isUnchecked(player)) return missing(c, 'porcorroborar', `«${player.name}» ya estaba corroborado.`);
    const typed = keepChoices({ accountId: str(body, 'accountId'), mmr: str(body, 'mmr'), region: str(body, 'region'), roles: strList(body, 'roles') }, str(body, 'was'), player);
    const parsed = parseRecord(repo, { ...valuesOf(player), ...typed }, { ownId: player.id, dotaRequired: 'Falta el ID de Dota. Es obligatorio para corroborar.' });
    if (!parsed.ok) {
      const mmr = keepMmr(typed.mmr, str(body, 'asked'), player);
      return renderList(c, deps, 'porcorroborar', { typed: { id: player.id, ...typed, mmr, errors: parsed.errors }, status: 400 });
    }
    const saved = saveRecord(repo, player, parsed.value, c.get('admin').username, { asked: str(body, 'asked') || null });
    deps.events.registrationsChanged();
    if (isUnchecked(saved)) setFlash(c, 'warn', newerClaim(saved));
    else setFlash(c, 'ok', `Datos de ${player.name} corroborados.`);
    return c.redirect(viewPath('porcorroborar'), 303);
  });

  app.post('/jugadores/:id{[0-9]+}/mmr', async (c) => {
    const body = await readBody(c);
    const player = repo.getPoolPlayer(Number(c.req.param('id')));
    if (!player || driftedPlayers([player], repo.listMedalCuts()).length === 0) return missing(c, 'revisar', 'Ese jugador ya no está por revisar.');
    const admin = c.get('admin').username;
    const before = player.mmr!.toLocaleString('es-PE');
    if (str(body, 'accion') === 'igual') {
      // Reviewing it again is what takes it off the list until Dota is consulted next.
      repo.setPlayerChecked(player.id, admin);
      setFlash(c, 'ok', `${player.name} se queda con ${before} MMR.`);
      return c.redirect(viewPath('revisar'), 303);
    }
    const value = str(body, 'mmr');
    const mmr = parseMmrInput(value);
    if (value === '' || !mmr.ok || mmr.value === null) {
      const text = value === '' || mmr.ok ? 'Escribe el MMR nuevo.' : mmr.error;
      return renderList(c, deps, 'revisar', { driftError: { id: player.id, text, value }, status: 400 });
    }
    saveRecord(repo, player, { ...player, mmr: mmr.value }, admin, { asked: null });
    deps.events.registrationsChanged();
    setFlash(c, 'ok', `MMR de ${player.name}: de ${before} a ${mmr.value.toLocaleString('es-PE')}.`);
    return c.redirect(viewPath('revisar'), 303);
  });

  app.post('/jugadores/actualizar', async (c) => {
    const ids = strList(await readBody(c), 'ids').slice(0, BULK_MAX);
    const players = ids.map((id) => repo.getPoolPlayer(Number(id))).filter((player): player is PoolPlayer => player !== undefined);
    let updated = 0;
    const failed: string[] = [];
    for (const player of players) {
      const answer = player.accountId === null ? null : await askDota(deps.player, player.accountId);
      if (!answer?.ok) {
        failed.push(player.name);
        continue;
      }
      repo.syncPoolPlayer(player.id, {
        dotaNick: answer.summary.nick ?? player.dotaNick,
        apiRankTier: answer.summary.rankTier,
        apiLeaderboardRank: answer.summary.leaderboardRank,
        apiSyncedAt: deps.now().toISOString(),
      });
      updated += 1;
    }
    if (updated === 0 && failed.length === 0) {
      setFlash(c, 'error', 'No hay jugadores con ID de Dota que actualizar.');
    } else if (failed.length > 0) {
      setFlash(c, 'warn', `Actualizados ${updated} de ${players.length} (apodo y medalla de referencia; el MMR no cambia). Fallaron: ${failed.join(', ')}.`);
    } else {
      setFlash(c, 'ok', `Actualizados ${updated} jugadores: apodo y medalla de referencia. Dota no publica el MMR, así que se mantiene el registrado.`);
    }
    return c.redirect(viewPath('revisar'), 303);
  });

  app.get('/jugadores/medallas', (c) => {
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
      { title: 'Medallas y regiones', active: 'jugadores' },
      <MedalsView cuts={cuts} regions={repo.listPoolRegions()} players={repo.listPoolPlayers()} probe={probe} />,
    );
  });

  app.post('/jugadores/medallas', async (c) => {
    const body = await readBody(c);
    const submitted = repo.listMedalCuts().map((cut) => {
      const raw = str(body, `mmr:${cut.medal}:${cut.star}`);
      return { ...cut, minMmr: /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN };
    });
    const checked = validateMedalCuts(submitted);
    if (!checked.ok) {
      setFlash(c, 'error', checked.error);
      return c.redirect('/admin/jugadores/medallas', 303);
    }
    repo.saveMedalCuts(checked.value);
    setFlash(c, 'ok', 'Tabla de medallas guardada: los jugadores ya usan los nuevos cortes.');
    return c.redirect('/admin/jugadores/medallas', 303);
  });

  app.post('/jugadores/medallas/restaurar', (c) => {
    repo.saveMedalCuts([...DEFAULT_MEDAL_CUTS]);
    setFlash(c, 'ok', 'Tabla de medallas restaurada a los valores por defecto.');
    return c.redirect('/admin/jugadores/medallas', 303);
  });

  app.post('/jugadores/regiones', async (c) => {
    const body = await readBody(c);
    const code = str(body, 'code').toUpperCase();
    const label = str(body, 'label');
    if (!/^[A-Z]{2,6}$/.test(code)) {
      setFlash(c, 'error', 'El código de la región usa de 2 a 6 letras (por ejemplo PE o EU).');
      return c.redirect('/admin/jugadores/medallas', 303);
    }
    if (label.length < 2 || label.length > 40) {
      setFlash(c, 'error', 'El nombre de la región debe tener entre 2 y 40 caracteres.');
      return c.redirect('/admin/jugadores/medallas', 303);
    }
    if (repo.listPoolRegions().some((region) => region.code === code)) {
      setFlash(c, 'error', `La región ${code} ya existe.`);
      return c.redirect('/admin/jugadores/medallas', 303);
    }
    repo.createPoolRegion(code, label);
    setFlash(c, 'ok', `Región ${code} agregada.`);
    return c.redirect('/admin/jugadores/medallas', 303);
  });

  app.post('/jugadores/regiones/:code/eliminar', (c) => {
    const code = c.req.param('code').toUpperCase();
    if (code === DEFAULT_REGION) {
      setFlash(c, 'error', `No se puede quitar ${code}: es la región con la que empieza cada jugador nuevo.`);
    } else if (repo.poolRegionInUse(code)) {
      setFlash(c, 'error', `No se puede quitar ${code}: tiene jugadores asignados.`);
    } else if (repo.listPoolRegions().some((region) => region.code === code)) {
      repo.deletePoolRegion(code);
      setFlash(c, 'ok', `Región ${code} quitada.`);
    } else {
      setFlash(c, 'error', 'Esa región no existe.');
    }
    return c.redirect('/admin/jugadores/medallas', 303);
  });

  return app;
}
