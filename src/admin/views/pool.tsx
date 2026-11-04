import type { FC } from 'hono/jsx';
import type { PoolPlayer, PoolRegion, MedalCutRow } from '../../db/repository.js';
import {
  MEDAL_NAMES,
  MEDAL_ORDER,
  POOL_STATUSES,
  POSITIONS,
  medalBand,
  medalForMmr,
  medalFromRankTier,
  medalLabel,
  positionLabel,
  positionShort,
  statusLabel,
  type Medal,
  type MedalKey,
  type PoolStatus,
} from '../../domain/pool.js';
import { Select } from './parts.js';

export interface PoolFilters {
  q: string;
  region: string;
  role: string;
  status: string;
}

export interface PoolCounts {
  total: number;
  shown: number;
  immortal: number;
  noMmr: number;
  noRegion: number;
}

const rankIcon = (medal: MedalKey): string => `/assets/ranks/rank-${MEDAL_ORDER.indexOf(medal) + 1}.png`;

/**
 * A player's rank, drawn as in the game: the tier medal and, under it, the stars that tier has.
 * The game ships them as two assets, so the badge is the icon plus one star strip per star count.
 */
export const MedalBadge: FC<{ medal: Medal | null }> = ({ medal }) => {
  if (!medal) return <span class="pool-rank empty">Sin medalla</span>;
  const high = medal.medal === 'divine' || medal.medal === 'immortal';
  return (
    <span class={`pool-rank${high ? ' hi' : ''}${medal.medal === 'immortal' ? ' top' : ''}`}>
      <img class="pool-rank-medal" src={rankIcon(medal.medal)} alt="" width="34" height="34" loading="lazy" />
      <span class="pool-rank-text">
        <b>{medal.label}</b>
        {medal.star > 0 ? (
          <img class="pool-rank-stars" src={`/assets/ranks/stars-${medal.star}.png`} alt={`${medal.star} de 5 estrellas`} loading="lazy" />
        ) : null}
      </span>
    </span>
  );
};

const RegionFlag: FC<{ code: string | null }> = ({ code }) =>
  code ? <span class="pool-flag">{code}</span> : <span class="pool-flag none">—</span>;

const RoleTags: FC<{ roles: number[] }> = ({ roles }) =>
  roles.length === 0 ? (
    <span class="muted">—</span>
  ) : (
    <span class="tag-row">
      {roles.map((position) => (
        <span class="pool-role" title={positionLabel(position)}>
          {positionShort(position)}
        </span>
      ))}
    </span>
  );

const StatusPill: FC<{ status: PoolStatus }> = ({ status }) => (
  <span class={`pill ${status === 'confirmado' ? 'ok' : status === 'en_duda' ? 'next' : status === 'descartado' ? 'off' : ''}`}>
    {statusLabel(status)}
  </span>
);

const syncLabel = (player: PoolPlayer): string => {
  if (player.accountId === null) return 'Sin ID de Dota';
  return player.dotaNick ? `Dota: ${player.dotaNick}` : 'Cuenta vinculada';
};

/** One row: name + Dota alias, region, account, MMR, derived medal, roles, status and the row actions. */
const PoolRow: FC<{ player: PoolPlayer; cuts: MedalCutRow[] }> = ({ player, cuts }) => {
  const medal = medalForMmr(player.mmr, cuts);
  const reference = medalFromRankTier(player.apiRankTier);
  return (
    <tr>
      <td data-label="Jugador">
        <span class="pool-who">
          <b>{player.name}</b>
          <small class={player.accountId === null ? 'muted' : ''}>{syncLabel(player)}</small>
          {reference && medal && reference.label !== medal.label ? (
            <small class="pool-ref" title="Medalla de sus últimas partidas según la API; el MMR registrado manda.">
              Dota dice {reference.label}
            </small>
          ) : null}
          {player.apiLeaderboardRank === null ? null : <small class="pool-ref">Líder #{player.apiLeaderboardRank}</small>}
        </span>
      </td>
      <td data-label="Región">
        <RegionFlag code={player.region} />
      </td>
      <td data-label="ID de Dota">
        <span class={`pool-acc${player.accountId === null ? ' none' : ''}`}>{player.accountId ?? '—'}</span>
      </td>
      <td data-label="MMR" class="n" style="text-align:right">
        {player.mmr === null ? <span class="muted">—</span> : player.mmr.toLocaleString('es-PE')}
      </td>
      <td data-label="Medalla">
        <MedalBadge medal={medal} />
      </td>
      <td data-label="Roles">
        <RoleTags roles={player.roles} />
      </td>
      <td data-label="Estado">
        <StatusPill status={player.status} />
      </td>
      <td data-label="Acciones">
        <div class="pool-actions">
          {player.accountId === null ? null : (
            <form method="post" action={`/admin/bolsa/${player.id}/traer`}>
              <button class="btn sm" type="submit">
                Traer
              </button>
            </form>
          )}
          <a class="btn sm ghost" href={`/admin/bolsa/${player.id}/editar`}>
            Editar
          </a>
        </div>
      </td>
    </tr>
  );
};

const filtersQuery = (filters: PoolFilters, patch: Partial<PoolFilters>): string => {
  const next = { ...filters, ...patch };
  const params = new URLSearchParams();
  if (next.q) params.set('q', next.q);
  if (next.region) params.set('region', next.region);
  if (next.role) params.set('role', next.role);
  if (next.status) params.set('status', next.status);
  const query = params.toString();
  return query === '' ? '/admin/bolsa' : `/admin/bolsa?${query}`;
};

export const PoolView: FC<{
  players: PoolPlayer[];
  filters: PoolFilters;
  regions: PoolRegion[];
  cuts: MedalCutRow[];
  counts: PoolCounts;
  hasAccounts: boolean;
}> = ({ players, filters, regions, cuts, counts, hasAccounts }) => (
  <>
    <div class="head">
      <div>
        <h1>Bolsa de jugadores</h1>
        <p class="sub">
          Quién está disponible para entrar a un torneo. El MMR que registras manda la medalla; Dota solo se consulta para contrastar, cuando tú lo pides.
        </p>
      </div>
      <div class="actions">
        {hasAccounts ? (
          <form method="post" action="/admin/bolsa/actualizar" class="inline">
            {players
              .filter((p) => p.accountId !== null)
              .map((p) => (
                <input type="hidden" name="ids" value={String(p.id)} />
              ))}
            <button class="btn" type="submit">
              Actualizar desde Dota
            </button>
          </form>
        ) : null}
        <a class="btn" href="/admin/bolsa/medallas">
          Medallas
        </a>
        <a class="btn" href="/admin/bolsa/importar">
          Importar hoja
        </a>
        <a class="btn pri" href="/admin/bolsa/nuevo">
          Nuevo jugador
        </a>
      </div>
    </div>

    <section class="card" style="padding:14px 18px">
      <form method="get" action="/admin/bolsa" class="pool-filters">
        <label class="f grow">
          Buscar
          <input name="q" value={filters.q} placeholder="Nombre, apodo de Dota o ID" maxlength="60" />
        </label>
        <label class="f">
          Región
          <Select name="region">
            <option value="" selected={filters.region === ''}>
              Todas
            </option>
            {regions.map((region) => (
              <option value={region.code} selected={filters.region === region.code}>
                {region.code} · {region.label}
              </option>
            ))}
            <option value="none" selected={filters.region === 'none'}>
              Sin región
            </option>
          </Select>
        </label>
        <div class="f">
          <span>Rol</span>
          <div class="chips" role="group" aria-label="Filtrar por rol">
            <a class={`btn sm${filters.role === '' ? ' on' : ''}`} href={filtersQuery(filters, { role: '' })}>
              Todos
            </a>
            {POSITIONS.map((position) => (
              <a class={`btn sm${filters.role === String(position.position) ? ' on' : ''}`} href={filtersQuery(filters, { role: String(position.position) })} title={position.label}>
                {position.position}
              </a>
            ))}
          </div>
        </div>
        <label class="f">
          Estado
          <Select name="status">
            <option value="" selected={filters.status === ''}>
              Todos
            </option>
            {POOL_STATUSES.map((status) => (
              <option value={status} selected={filters.status === status}>
                {statusLabel(status)}
              </option>
            ))}
          </Select>
        </label>
        {filters.role ? <input type="hidden" name="role" value={filters.role} /> : null}
        <button class="btn sm" type="submit">
          Filtrar
        </button>
      </form>
    </section>

    <section class="card" style="padding:0">
      <div class="scroll-x">
        <table class="cards pool-table">
          <caption class="sr-only">
            Bolsa de jugadores: {counts.shown} de {counts.total} jugadores con los filtros actuales
          </caption>
          <thead>
            <tr>
              <th scope="col" style="padding-left:18px">
                Jugador
              </th>
              <th scope="col">Región</th>
              <th scope="col">ID de Dota</th>
              <th scope="col" style="text-align:right">
                MMR
              </th>
              <th scope="col">Medalla</th>
              <th scope="col">Roles</th>
              <th scope="col">Estado</th>
              <th scope="col">
                <span class="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {players.length === 0 ? (
              <tr>
                <td colspan="8" class="muted" style="padding:22px 18px">
                  {counts.total === 0
                    ? 'Todavía no hay jugadores. Usa «Nuevo jugador» o «Importar hoja» para cargar la lista.'
                    : 'Ningún jugador coincide con esos filtros.'}
                </td>
              </tr>
            ) : (
              players.map((player) => <PoolRow player={player} cuts={cuts} />)
            )}
          </tbody>
        </table>
      </div>
    </section>

    <div class="foot">
      <span class="pool-counters">
        Mostrando <b>{counts.shown}</b> de <b>{counts.total}</b> · <b>{counts.immortal}</b> Inmortal · <b>{counts.noMmr}</b> sin MMR ·{' '}
        <b>{counts.noRegion}</b> sin región
      </span>
      <div class="note">
        <span>
          La medalla se calcula desde el MMR con la tabla de <b>Medallas</b>; el apodo de Dota se guarda como alias y nunca cambia el nombre.
        </span>{' '}
        <a href="/admin/bolsa/medallas">Ver tabla de medallas</a>
      </div>
    </div>
  </>
);

export interface PlayerFormValues {
  name: string;
  region: string;
  mmr: string;
  accountId: string;
  status: string;
  notes: string;
  roles: string[];
}

export interface LookupResult {
  nick: string | null;
  rankTier: number | null;
  leaderboardRank: number | null;
}

export const PlayerFormView: FC<{
  player?: PoolPlayer;
  values: PlayerFormValues;
  regions: PoolRegion[];
  cuts: MedalCutRow[];
  lookup?: LookupResult;
  lookupError?: string;
}> = ({ player, values, regions, cuts, lookup, lookupError }) => {
  const editing = player !== undefined;
  const action = editing ? `/admin/bolsa/${player.id}` : '/admin/bolsa';
  const previewMedal = medalForMmr(Number(values.mmr.replace(/[.\s]/g, '')) || null, cuts);
  const reference = lookup ? medalFromRankTier(lookup.rankTier) : null;
  return (
    <>
      <div class="head">
        <div>
          <h1>{editing ? 'Editar jugador' : 'Nuevo jugador'}</h1>
          <p class="sub">
            Consulta el ID de Dota primero: trae el apodo, la medalla de referencia y evita duplicados. El MMR y la medalla de la liga los pones tú.
          </p>
        </div>
        <div class="actions">
          <a class="btn" href="/admin/bolsa">
            Volver a la bolsa
          </a>
        </div>
      </div>

      {lookupError ? (
        <div class="flash error" role="alert">
          {lookupError}
        </div>
      ) : null}
      {lookup ? (
        <div class="flash ok" role="status">
          Dota dice: <b>{lookup.nick ?? 'sin apodo'}</b>
          {reference ? ` · medalla de referencia ${reference.label}` : ' · sin medalla calibrada'}
          {lookup.leaderboardRank === null ? '' : ` · líder #${lookup.leaderboardRank}`}
          {lookup.nick && values.name === '' ? ' · usa ese apodo como nombre si lo dejas vacío.' : ''}
        </div>
      ) : null}

      <form method="post" action={action} class="card row-form" data-pool-form>
        <h2>{editing ? `Datos de ${player.name}` : 'Datos del jugador'}</h2>
        <label class="f">
          ID de Dota (amigo)
          <span class="row-inline">
            <input name="accountId" value={values.accountId} inputmode="numeric" data-digits pattern="[0-9]{1,10}" title="Solo números: el ID de amigo, por ejemplo 86745912" placeholder="86745912" maxlength="10" />
            <button class="btn sm" type="submit" name="accion" value="consultar" formmethod="get" formnovalidate formaction={editing ? `/admin/bolsa/${player.id}/editar` : '/admin/bolsa/nuevo'}>
              Consultar
            </button>
          </span>
        </label>
        <label class="f">
          Nombre
          <input name="name" value={values.name} maxlength="60" required placeholder="Cómo lo conoces" />
        </label>
        <label class="f">
          Región
          <Select name="region">
            <option value="" selected={values.region === ''}>
              Sin región
            </option>
            {regions.map((region) => (
              <option value={region.code} selected={values.region === region.code}>
                {region.code} · {region.label}
              </option>
            ))}
          </Select>
        </label>
        <label class="f">
          MMR
          <input name="mmr" value={values.mmr} inputmode="numeric" data-digits pattern="[0-9. ]{1,7}" title="Solo números: por ejemplo 5260" placeholder="5260" maxlength="7" />
          <small class="muted">Dota no publica el MMR: solo su medalla. Este número lo pones tú.</small>
        </label>
        <label class="f">
          Estado
          <Select name="status">
            {POOL_STATUSES.map((status) => (
              <option value={status} selected={values.status === status}>
                {statusLabel(status)}
              </option>
            ))}
          </Select>
        </label>
        <div class="f" style="grid-column:1 / -1">
          <span>Roles</span>
          <div class="pool-checks">
            {POSITIONS.map((position) => (
              <label class="pool-check">
                <input type="checkbox" name="roles" value={String(position.position)} checked={values.roles.includes(String(position.position))} />
                {position.position} · {position.label}
              </label>
            ))}
          </div>
        </div>
        <label class="f" style="grid-column:1 / -1">
          Nota
          <textarea name="notes" rows="2" maxlength="500" placeholder="Contacto, disponibilidad, quién lo invitó…">{values.notes}</textarea>
        </label>
        <div class="actions" style="grid-column:1 / -1">
          <button class="btn pri" type="submit">
            {editing ? 'Guardar cambios' : 'Añadir a la bolsa'}
          </button>
          <span class="muted">{previewMedal ? `Con ese MMR la medalla es ${previewMedal.label}.` : 'Sin MMR la medalla queda pendiente.'}</span>
        </div>
      </form>

      {editing ? (
        <section class="card pool-delete">
          <h2>Quitar de la bolsa</h2>
          <details>
            <summary class="btn danger">Eliminar a {player.name}</summary>
            <form method="post" action={`/admin/bolsa/${player.id}/eliminar`}>
              <p class="err-text">Se borran sus datos y sus roles. No se puede deshacer.</p>
              <button class="btn danger" type="submit">
                Sí, eliminar del todo
              </button>
            </form>
          </details>
        </section>
      ) : null}
    </>
  );
};

export const MedalsView: FC<{
  cuts: MedalCutRow[];
  regions: PoolRegion[];
  players: PoolPlayer[];
  probe?: { raw: string; mmr: number | null; medal: Medal | null };
}> = ({ cuts, regions, players, probe }) => {
  // One row per medal: its five star starts side by side, each with the range it ends up covering.
  const byMedal = MEDAL_ORDER.map((medal) => ({
    medal,
    cuts: cuts.filter((cut) => cut.medal === medal).sort((a, b) => a.star - b.star),
    players: players.filter((player) => medalForMmr(player.mmr, cuts)?.medal === medal).length,
  }));
  const probeBand = probe?.medal ? medalBand(cuts, probe.medal.medal, probe.medal.star) : null;
  const rangeText = probeBand
    ? probeBand.to === null
      ? `${probeBand.from.toLocaleString('es-PE')} o más`
      : `${probeBand.from.toLocaleString('es-PE')} – ${probeBand.to.toLocaleString('es-PE')}`
    : '';
  const probeNote =
    probe === undefined
      ? 'Escribe un MMR y pulsa Probar.'
      : probe.mmr === null
        ? 'Ese MMR no es un número válido.'
        : probe.medal
          ? `Rango ${rangeText}`
          : 'Queda por debajo del primer corte.';
  return (
    <>
      <div class="head">
        <div>
          <h1>Medallas y regiones</h1>
          <p class="sub">
            Cada corte es el MMR donde empieza una estrella y termina un MMR antes de la siguiente, así que ningún MMR
            puede quedarse sin medalla. Se aplica al instante a todos los jugadores.
          </p>
        </div>
        <div class="actions">
          <a class="btn" href="/admin/bolsa">
            Volver a la bolsa
          </a>
        </div>
      </div>

      <div class="pool-settings">
        <form method="post" action="/admin/bolsa/medallas" class="card stack" data-medals-form>
          <h2>Tabla de medallas</h2>
          <p class="muted">
            Escribe solo el inicio de cada estrella. El final se calcula: si Heraldo II empieza en 120, Heraldo I llega
            hasta 119 y no queda ningún hueco.
          </p>
          <div class="scroll-x">
            <table class="medals-table">
              <thead>
                <tr>
                  <th scope="col">Medalla</th>
                  {['I', 'II', 'III', 'IV', 'V'].map((star) => (
                    <th scope="col">{star}</th>
                  ))}
                  <th scope="col">Jugadores</th>
                </tr>
              </thead>
              <tbody>
                {byMedal.map((row) => (
                  <tr>
                    <td>
                      <b>{MEDAL_NAMES[row.medal]}</b>
                    </td>
                    {row.cuts.map((cut) => {
                      const band = medalBand(cuts, cut.medal, cut.star);
                      const label = medalLabel(cut.medal, cut.star);
                      return (
                        <td>
                          <input
                            name={`mmr:${cut.medal}:${cut.star}`}
                            value={String(cut.minMmr)}
                            inputmode="numeric"
                            data-digits
                            data-medal-start
                            data-medal-label={label}
                            pattern="[0-9]{1,5}"
                            maxlength="5"
                            class="code-input"
                            aria-label={`Desde qué MMR empieza ${label}`}
                          />
                          <small class="medals-range" data-medal-end>
                            {band === null ? '—' : band.to === null ? 'sin techo' : `hasta ${band.to.toLocaleString('es-PE')}`}
                          </small>
                        </td>
                      );
                    })}
                    {row.medal === 'immortal' ? (
                      <td colspan="4" class="muted">
                        sin estrellas
                      </td>
                    ) : null}
                    <td>{row.players}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="err-text" data-medals-error hidden></p>
          <div class="actions">
            <button class="btn pri" type="submit">
              Guardar tabla
            </button>
            <span class="muted">Los cortes deben ser crecientes; el formulario te avisa antes de enviar.</span>
          </div>
        </form>

        <div class="stack" style="min-width:0">
          <form method="get" action="/admin/bolsa/medallas" class="card stack">
            <h2>Probar un MMR</h2>
            <p class="muted">Escribe un MMR y mira qué medalla le toca. Sin JavaScript pulsa Probar; con JavaScript responde mientras escribes.</p>
            <label class="f">
              MMR
              <input
                name="probar"
                value={probe?.raw ?? ''}
                inputmode="numeric"
                data-digits
                data-probe-input
                pattern="[0-9 ]{1,7}"
                maxlength="7"
                placeholder="5260"
              />
            </label>
            <div class="probe-box">
              <output class="probe-out" data-probe-out aria-live="polite">
                {probe?.medal?.label ?? '—'}
              </output>
              <small data-probe-note>{probeNote}</small>
            </div>
            <div class="actions">
              <button class="btn" type="submit">
                Probar
              </button>
            </div>
          </form>

          <section class="card stack">
            <h2>Restaurar</h2>
            <p class="muted">
              Vuelve a los 36 cortes con los que se creó la liga: 154 por estrella hasta Ancestral V, 161 en Divino e
              Inmortal desde 5 425.
            </p>
            <details class="pool-delete">
              <summary class="btn danger">Restaurar valores por defecto</summary>
              <form method="post" action="/admin/bolsa/medallas/restaurar">
                <p class="err-text">Se sobrescribe la tabla actual y todos los jugadores se recalculan.</p>
                <button class="btn danger" type="submit">
                  Sí, restaurar
                </button>
              </form>
            </details>
          </section>

          <section class="card stack">
            <h2>Regiones</h2>
            <p class="muted">Hoy se usan PE y EU. Agrega otra cuando haga falta; una región con jugadores no se puede borrar.</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">Código</th>
                  <th scope="col">Nombre</th>
                  <th scope="col">Jugadores</th>
                  <th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {regions.map((region) => {
                  const inUse = players.filter((p) => p.region === region.code).length;
                  return (
                    <tr>
                      <td>
                        <span class="pool-flag">{region.code}</span>
                      </td>
                      <td>{region.label}</td>
                      <td>{inUse}</td>
                      <td>
                        {inUse === 0 ? (
                          <form method="post" action={`/admin/bolsa/regiones/${region.code}/eliminar`}>
                            <button class="btn sm ghost danger" type="submit">
                              Quitar
                            </button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <form method="post" action="/admin/bolsa/regiones" class="row-form">
              <label class="f">
                Código
                <input name="code" maxlength="6" placeholder="BR" />
              </label>
              <label class="f">
                Nombre
                <input name="label" maxlength="40" placeholder="Brasil" />
              </label>
              <button class="btn" type="submit">
                Agregar región
              </button>
            </form>
          </section>
        </div>
      </div>
    </>
  );
};

export interface ImportPreviewRow {
  line: number;
  name: string;
  region: string | null;
  regionText: string;
  mmr: number | null;
  roles: number[];
  sheetMedal: string;
  medal: Medal | null;
  notes: string[];
}

export const ImportView: FC<{ text: string; rows?: ImportPreviewRow[]; warnings?: string[]; imported?: number; skipped?: number }> = ({
  text,
  rows,
  warnings,
  imported,
  skipped,
}) => (
  <>
    <div class="head">
      <div>
        <h1>Importar hoja</h1>
        <p class="sub">Pega las filas de la hoja de cálculo: Jugador · Región · Medalla · MMR · Roles. La medalla se calcula desde el MMR; la columna de la hoja solo se usa para avisar si no coincide.</p>
      </div>
      <div class="actions">
        <a class="btn" href="/admin/bolsa">
          Volver a la bolsa
        </a>
      </div>
    </div>

    <form method="post" action="/admin/bolsa/importar" class="card stack">
      <h2>Filas pegadas</h2>
      <label class="f">
        Pega aquí (columnas separadas por tabulación)
        <textarea name="text" rows="8" spellcheck="false" placeholder="Vonn	eu	Divine 4	5260	Mid, Off Lane, Support 4">
          {text}
        </textarea>
      </label>
      <div class="actions">
        <button class="btn" type="submit" name="accion" value="ver">
          Ver vista previa
        </button>
        <button class="btn pri" type="submit" name="accion" value="importar">
          Importar jugadores
        </button>
        {imported !== undefined ? (
          <span class="muted">
            {imported} importados{skipped ? `, ${skipped} omitidos` : ''}.
          </span>
        ) : null}
      </div>
    </form>

    {rows && warnings ? (
      <section class="card stack">
        <h2>Vista previa · {rows.length} filas</h2>
        {warnings.length > 0 ? (
          <div class="flash warn" role="status">
            {warnings.map((warning) => (
              <div>{warning}</div>
            ))}
          </div>
        ) : null}
        <div class="scroll-x">
          <table class="cards">
            <thead>
              <tr>
                <th scope="col">Línea</th>
                <th scope="col">Jugador</th>
                <th scope="col">Región</th>
                <th scope="col">MMR</th>
                <th scope="col">Medalla calculada</th>
                <th scope="col">Roles</th>
                <th scope="col">Avisos</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr>
                  <td data-label="Línea">{row.line}</td>
                  <td data-label="Jugador">{row.name}</td>
                  <td data-label="Región">{row.region ? row.region : <span class="muted">{row.regionText === '' ? '—' : row.regionText}</span>}</td>
                  <td data-label="MMR">{row.mmr === null ? '—' : row.mmr.toLocaleString('es-PE')}</td>
                  <td data-label="Medalla">
                    <MedalBadge medal={row.medal} />
                  </td>
                  <td data-label="Roles">
                    <RoleTags roles={row.roles} />
                  </td>
                  <td data-label="Avisos">
                    {row.notes.length === 0 ? (
                      <span class="pill ok">Listo</span>
                    ) : (
                      <span class="pill next">{row.notes.join(' · ')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    ) : null}
    <p class="muted">Nada se guarda hasta que pulses «Importar jugadores».</p>
  </>
);
