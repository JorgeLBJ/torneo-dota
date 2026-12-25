import type { FC } from 'hono/jsx';
import type { MedalCutRow, PoolPlayer, PoolRegion, RegistrationRow, Tournament } from '../../db/repository.js';
import type { PlayerSummary } from '../../dota/players.js';
import { DEFAULT_REGION, MEDAL_NAMES, MEDAL_ORDER, POSITIONS, medalBand, medalForMmr, medalFromRankTier, medalLabel, starsApart, type Medal } from '../../domain/pool.js';
import type { Lookup } from '../../services/player-admin.js';
import { Select } from './parts.js';
import { InviteDialog, type InviteShown } from './player-record.js';
import {
  AccountTag,
  CheckTag,
  FieldError,
  MatchNote,
  MedalBadge,
  OwnMmr,
  PlayerWho,
  RegionFlag,
  RegionOptions,
  RegistrationPill,
  RoleChecks,
  RoleTags,
  invalid,
  num,
} from './player-parts.js';

export const VIEWS = ['todos', 'porcorroborar', 'revisar', 'sincuenta'] as const;
export type View = (typeof VIEWS)[number];

export interface PoolFilters {
  q: string;
  region: string;
  role: string;
  account: string;
}

const VIEW_LABELS: Record<View, string> = { todos: 'Todos', porcorroborar: 'Por corroborar', revisar: 'MMR por revisar', sincuenta: 'Sin cuenta' };

export const viewPath = (view: View): string => (view === 'todos' ? '/admin/jugadores' : `/admin/jugadores?ver=${view}`);

/** A row of «Por corroborar» as the admin is filling it in. */
export interface CheckRow {
  id: number;
  accountId: string;
  mmr: string;
  region: string;
  roles: string[];
  errors?: { accountId?: string | undefined; mmr?: string | undefined };
  lookup?: Lookup;
}

export interface ListProps {
  view: View;
  players: PoolPlayer[];
  shown: PoolPlayer[];
  counts: Record<View, number>;
  filters: PoolFilters;
  regions: PoolRegion[];
  cuts: MedalCutRow[];
  tournament: Tournament | undefined;
  registrations: Map<number, RegistrationRow>;
  duplicates: { fresh: PoolPlayer; old: PoolPlayer }[];
  typed?: CheckRow | undefined;
  drift: { since: Map<number, string>; lastSync: string | null; error?: { id: number; text: string; value: string } | undefined };
  invite?: InviteShown | undefined;
}

const filtersQuery = (filters: PoolFilters, patch: Partial<PoolFilters>): string => {
  const params = new URLSearchParams(Object.entries({ ...filters, ...patch }).filter(([, value]) => value !== ''));
  return params.size === 0 ? '/admin/jugadores' : `/admin/jugadores?${params}`;
};

const Filters: FC<{ filters: PoolFilters; regions: PoolRegion[] }> = ({ filters, regions }) => (
  <section class="card pl-filters">
    <form method="get" action="/admin/jugadores" class="pool-filters">
      <label class="f grow">
        Buscar
        <input name="q" value={filters.q} placeholder="Nombre, correo o ID de Dota" maxlength="60" />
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
        </Select>
      </label>
      <div class="f">
        <span>Rol</span>
        <div class="chips" role="group" aria-label="Filtrar por rol">
          {[{ position: '', label: 'Todos' }, ...POSITIONS.map((p) => ({ position: String(p.position), label: p.label }))].map(({ position, label }) => (
            <a
              class={`btn sm${filters.role === position ? ' on' : ''}`}
              href={filtersQuery(filters, { role: position })}
              title={label}
              aria-current={filters.role === position ? 'true' : undefined}
            >
              {position || 'Todos'}
            </a>
          ))}
        </div>
      </div>
      <label class="f">
        Cuenta
        <Select name="account">
          {[
            ['', 'Todas'],
            ['con', 'Con cuenta'],
            ['invitado', 'Invitado'],
            ['sin', 'Sin cuenta'],
          ].map(([value, label]) => (
            <option value={value} selected={filters.account === value}>
              {label}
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
);

const PlayerTable: FC<ListProps> = ({ view, shown, players, cuts, tournament, registrations }) => (
  <section class="card pl-card">
    <div class="scroll-x">
      <table class="cards pl-table">
        <caption class="sr-only">Jugadores</caption>
        <thead>
          <tr>
            <th scope="col">Jugador</th>
            <th scope="col">Cuenta e ID de Dota</th>
            <th scope="col">Región</th>
            <th scope="col" class="num">
              MMR
            </th>
            <th scope="col">Medalla</th>
            <th scope="col">Roles</th>
            {tournament ? <th scope="col">{tournament.name}</th> : null}
            <th scope="col">
              <span class="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <tr>
              <td colspan={tournament ? '8' : '7'} class="muted">
                {players.length === 0
                  ? 'Todavía no hay jugadores. Usa «Nuevo jugador» para cargar el primero.'
                  : view === 'sincuenta'
                    ? 'Todos los jugadores ya tienen cuenta.'
                    : 'Ningún jugador coincide con esos filtros. Cambia la búsqueda o elige «Todas».'}
              </td>
            </tr>
          ) : (
            shown.map((player) => (
              <tr>
                <td data-label="Jugador">
                  <PlayerWho player={player} />
                </td>
                <td data-label="Cuenta e ID de Dota">
                  <div>
                    <AccountTag account={player.account} />
                    {player.account === 'con' ? (
                      <span class="id-tag">
                        <CheckTag player={player} />
                      </span>
                    ) : null}
                  </div>
                </td>
                <td data-label="Región">
                  <RegionFlag code={player.region} />
                </td>
                <td data-label="MMR" class="num">
                  {num(player.mmr)}
                  <OwnMmr declared={player.mmrDeclared} />
                </td>
                <td data-label="Medalla">
                  <MedalBadge medal={medalForMmr(player.mmr, cuts)} />
                </td>
                <td data-label="Roles">
                  <RoleTags roles={player.roles} />
                </td>
                {tournament ? (
                  <td data-label={tournament.name}>
                    <RegistrationPill state={registrations.get(player.id)?.state} />
                  </td>
                ) : null}
                <td data-label="Acciones">
                  <div class="pool-actions">
                    {view === 'sincuenta' ? (
                      <form method="post" action={`/admin/jugadores/${player.id}/invitar`}>
                        <input type="hidden" name="desde" value="lista" />
                        <button class="btn sm" type="submit">
                          {player.account === 'invitado' ? 'Reenviar invitación' : 'Invitar'}
                        </button>
                      </form>
                    ) : null}
                    <a class="btn sm ghost" href={`/admin/jugadores/${player.id}`} aria-label={`Ficha de ${player.name}`}>
                      Ficha
                    </a>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </section>
);

const Says: FC<{ summary: PlayerSummary; mmr: string; cuts: MedalCutRow[] }> = ({ summary, mmr, cuts }) => (
  <>
    <span>
      Dota dice: <b>{summary.nick ?? 'sin apodo'}</b>
    </span>
    <MedalBadge medal={medalFromRankTier(summary.rankTier)} />
    <MatchNote mmr={/^\d+$/.test(mmr.trim()) ? Number(mmr) : null} rankTier={summary.rankTier} cuts={cuts} />
  </>
);

const CheckList: FC<ListProps> = ({ shown, registrations, regions, cuts, typed }) => (
  <section class="card verify-card">
    <p class="verify-lead">El jugador indicó su ID de Dota y su MMR al crear su cuenta. Consulta el ID, compara la medalla y corrige lo que haga falta.</p>
    <ul class="verify" aria-label="Cuentas por corroborar">
      {shown.length === 0 ? (
        <li>
          <p class="verify-empty">No queda ninguna cuenta por corroborar.</p>
        </li>
      ) : (
        shown.map((player) => {
          const row: CheckRow =
            typed?.id === player.id
              ? typed
              : {
                  id: player.id,
                  accountId: player.accountId === null ? '' : String(player.accountId),
                  mmr: player.mmr === null ? '' : String(player.mmr),
                  region: player.region ?? DEFAULT_REGION,
                  roles: player.roles.map(String),
                };
          const dota = `dota-${player.id}`;
          const mmr = `mmr-${player.id}`;
          return (
            <li id={`jugador-${player.id}`}>
              <form method="post" action={`/admin/jugadores/${player.id}/corroborar`}>
                <input type="hidden" name="ver" value="porcorroborar" />
                <div class="who-col">
                  <PlayerWho player={player} />
                  <span>
                    <RegionFlag code={player.region} /> <RegistrationPill state={registrations.get(player.id)?.state} />
                  </span>
                </div>
                <div>
                  <label class="f" for={dota}>
                    ID de Dota
                  </label>
                  <div class="row-inline">
                    <input id={dota} name="accountId" value={row.accountId} inputmode="numeric" data-digits maxlength="10" placeholder="86745912" {...invalid(dota, row.errors?.accountId)} />
                    <button class="btn sm" type="submit" name="consultar" value={String(player.id)} formmethod="get" formaction="/admin/jugadores">
                      Consultar
                    </button>
                  </div>
                  <FieldError id={dota} error={row.errors?.accountId} />
                  {row.lookup ? (
                    <div class="dota-says" role="status">
                      {'error' in row.lookup ? <span class="err-text">{row.lookup.error}</span> : <Says summary={row.lookup.summary} mmr={row.mmr} cuts={cuts} />}
                    </div>
                  ) : null}
                </div>
                <div>
                  <label class="f" for={mmr}>
                    MMR
                  </label>
                  <input id={mmr} name="mmr" class="wide-input" value={row.mmr} inputmode="numeric" data-digits maxlength="5" placeholder="Ej. 3200" {...invalid(mmr, row.errors?.mmr)} />
                  <FieldError id={mmr} error={row.errors?.mmr} />
                  {player.mmrDeclared ? <small class="mmr-own">Indicado al crear la cuenta: {num(player.mmr)}</small> : null}
                  <div class="verify-medal">
                    <MedalBadge medal={medalForMmr(player.mmr, cuts)} />
                  </div>
                  <label class="f" for={`region-${player.id}`}>
                    Región
                  </label>
                  <Select id={`region-${player.id}`} name="region" class="region">
                    <RegionOptions regions={regions} value={row.region} />
                  </Select>
                </div>
                <div class="roles-col">
                  <RoleChecks roles={row.roles} label={`Roles de ${player.name}`} />
                </div>
                <div class="pool-actions">
                  <button class="btn sm pri" type="submit">
                    Corroborar
                  </button>
                  <a class="btn sm ghost" href={`/admin/jugadores/${player.id}`} aria-label={`Ficha de ${player.name}`}>
                    Ficha
                  </a>
                </div>
              </form>
            </li>
          );
        })
      )}
    </ul>
  </section>
);

const DriftList: FC<ListProps> = ({ shown, cuts, drift }) => (
  <section class="card verify-card">
    <p class="verify-lead">
      Dota no publica el MMR, pero sí la medalla. Aquí están los jugadores cuya medalla en Dota ya se alejó 2 estrellas o más de su MMR.
      {drift.lastSync ? <span class="muted"> Última consulta: {drift.lastSync}.</span> : null}
    </p>
    <ul class="verify drift" aria-label="MMR por revisar">
      {shown.length === 0 ? (
        <li>
          <p class="verify-empty">
            {drift.lastSync ? 'Todos los MMR van con su medalla en Dota.' : 'Todavía no se consultó Dota. Usa «Actualizar desde Dota».'}
          </p>
        </li>
      ) : (
        shown.map((player) => {
          const apart = starsApart(player.mmr, player.apiRankTier, cuts)!;
          const error = drift.error?.id === player.id ? drift.error : undefined;
          const id = `new-${player.id}`;
          return (
            <li>
              <form method="post" action={`/admin/jugadores/${player.id}/mmr`}>
                <div class="who-col">
                  <PlayerWho player={player} />
                  <span class="small muted">ID de Dota {player.accountId}</span>
                </div>
                <div class="sides">
                  <div>
                    <span class="f">En tu lista</span>
                    <b class="num">{num(player.mmr)} MMR</b>
                    <MedalBadge medal={medalForMmr(player.mmr, cuts)} />
                    {drift.since.has(player.id) ? <small class="muted">Desde el {drift.since.get(player.id)}</small> : null}
                  </div>
                  <div>
                    <span class="f">En Dota</span>
                    <b>
                      {apart > 0 ? 'Subió' : 'Bajó'} {Math.abs(apart)} estrellas
                    </b>
                    <MedalBadge medal={medalFromRankTier(player.apiRankTier)} />
                  </div>
                </div>
                <div>
                  <label class="f" for={id}>
                    MMR nuevo
                  </label>
                  <input id={id} name="mmr" class="wide-input" value={error?.value ?? ''} inputmode="numeric" data-digits maxlength="5" {...invalid(id, error?.text)} />
                  <FieldError id={id} error={error?.text} />
                  <div class="pool-actions">
                    <button class="btn sm pri" type="submit" name="accion" value="guardar">
                      Guardar MMR
                    </button>
                    <button class="btn sm" type="submit" name="accion" value="igual">
                      Dejar igual
                    </button>
                  </div>
                </div>
              </form>
            </li>
          );
        })
      )}
    </ul>
  </section>
);

const Foot: FC<ListProps> = ({ view, shown, players, cuts }) => {
  const count = (test: (player: PoolPlayer) => boolean) => shown.filter(test).length;
  return (
    <div class="foot">
      {view === 'todos' ? (
        <span class="pool-counters">
          <span>
            Mostrando <b>{shown.length}</b> de <b>{players.length}</b> jugadores: <b>{count((p) => medalForMmr(p.mmr, cuts)?.medal === 'immortal')}</b> Inmortal,{' '}
            <b>{count((p) => p.account === 'con' && !p.checkedAt)}</b> por corroborar.
          </span>
        </span>
      ) : (
        <span>
          {view === 'porcorroborar'
            ? 'Cada jugador se corrobora por separado.'
            : view === 'revisar'
              ? 'Cada cambio queda en el historial de MMR de su ficha.'
              : 'La invitación le permite crear su cuenta; sus datos competitivos se conservan.'}
        </span>
      )}
    </div>
  );
};

export const PoolView: FC<ListProps> = (props) => {
  const { view, players, counts, filters, regions, duplicates, invite } = props;
  const withAccount = players.filter((player) => player.accountId !== null);
  return (
    <>
      <div class="head">
        <div>
          <h1>Jugadores</h1>
          <p class="sub">Todas las personas registradas, con o sin cuenta. El jugador indica su MMR al crear su cuenta; después solo lo cambias tú.</p>
        </div>
        <div class="actions">
          {withAccount.length > 0 ? (
            <form method="post" action="/admin/jugadores/actualizar" data-busy-on-submit>
              {withAccount.map((player) => (
                <input type="hidden" name="ids" value={String(player.id)} />
              ))}
              <button class="btn" type="submit">
                Actualizar desde Dota
              </button>
            </form>
          ) : null}
          <a class="btn" href="/admin/jugadores/medallas">
            Medallas
          </a>
          <a class="btn pri" href="/admin/jugadores/nuevo">
            Nuevo jugador
          </a>
        </div>
      </div>

      {view === 'todos' || view === 'sincuenta'
        ? duplicates.map(({ fresh, old }) => (
            <div class="note dup" role="status">
              <span>
                <b>{fresh.name}</b> podría ser <b>{old.name}</b>, que ya estaba en la lista.
              </span>
              <a class="btn sm" href={`/admin/jugadores/unir?cuenta=${fresh.id}&con=${old.id}`}>
                Comparar
              </a>
            </div>
          ))
        : null}

      <nav class="qtabs" aria-label="Vistas de la lista">
        {VIEWS.map((item) => (
          <a href={viewPath(item)} class={item === 'porcorroborar' && counts[item] > 0 ? 'hot' : undefined} aria-current={item === view ? 'page' : undefined}>
            {VIEW_LABELS[item]} <b>{counts[item]}</b>
          </a>
        ))}
      </nav>

      {view === 'todos' ? <Filters filters={filters} regions={regions} /> : null}
      {view === 'porcorroborar' ? <CheckList {...props} /> : view === 'revisar' ? <DriftList {...props} /> : <PlayerTable {...props} />}
      <Foot {...props} />
      {invite ? <InviteDialog {...invite} /> : null}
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
          <a class="btn" href="/admin/jugadores">
            Volver a Jugadores
          </a>
        </div>
      </div>

      <div class="pool-settings">
        <form method="post" action="/admin/jugadores/medallas" class="card stack" data-medals-form>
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
          <form method="get" action="/admin/jugadores/medallas" class="card stack">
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
              Vuelve a los 36 cortes de la tabla de la liga: 0–150, 151–300, …, Divino V hasta 5 619 e Inmortal desde 5 620.
            </p>
            <details class="pool-delete">
              <summary class="btn danger">Restaurar valores por defecto</summary>
              <form method="post" action="/admin/jugadores/medallas/restaurar">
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
                        {inUse === 0 && region.code !== DEFAULT_REGION ? (
                          <form method="post" action={`/admin/jugadores/regiones/${region.code}/eliminar`}>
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
            <form method="post" action="/admin/jugadores/regiones" class="row-form">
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

