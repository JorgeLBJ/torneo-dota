import type { Context } from 'hono';
import { Hono } from 'hono';
import { assetUrl } from '../assets.js';
import type { Repository, Tournament } from '../db/repository.js';
import { draftFreePlayers, draftTeams, type DraftPlayer, type DraftState } from '../domain/draft.js';
import { medalForMmr, positionShort, type Medal, type MedalCut } from '../domain/pool.js';
import { errorPage } from '../http-errors.js';

const rankIcon = (medal: keyof typeof RANKS): string => `/assets/ranks/rank-${RANKS[medal]}.png`;
const RANKS = { herald: 1, guardian: 2, crusader: 3, archon: 4, legend: 5, ancient: 6, divine: 7, immortal: 8 } as const;

/** Medal badge: tier icon, its name and one dot per star. */
function medalBadge(medal: Medal | null): string {
  if (!medal) return '<span class="medal empty">Sin medalla</span>';
  const dots = Array.from({ length: 5 }, (_, index) => `<b class="${index < medal.star ? 'f' : ''}"></b>`).join('');
  return `<span class="medal${medal.medal === 'immortal' ? ' top' : ['herald', 'guardian', 'crusader'].includes(medal.medal) ? '' : ' hi'}">
    <img src="${rankIcon(medal.medal)}" alt="" width="18" height="18" loading="lazy">
    <span>${medal.label}</span>${medal.star > 0 ? `<i>${dots}</i>` : ''}
  </span>`;
}

const roles = (positions: number[]): string =>
  positions.length === 0 ? '<span class="muted">—</span>' : positions.map((p) => `<span class="role">${positionShort(p)}</span>`).join('');

const escape = (text: string | null): string =>
  (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const chips = (tab: 'libres' | 'equipos'): string => `
  <nav class="tabs" aria-label="Secciones">
    <a class="tab" href="?ver=libres" aria-selected="${tab === 'libres'}">Jugadores libres</a>
    <a class="tab" href="?ver=equipos" aria-selected="${tab === 'equipos'}">Equipos</a>
  </nav>`;

function documentHtml(tournament: Tournament, state: DraftState, cuts: MedalCut[], tab: 'libres' | 'equipos', role: string, q: string, orden: string): string {
  const free = draftFreePlayers(state);
  const teams = draftTeams(state);
  const filtered = free
    .filter((player) => (role === '' ? true : player.roles.includes(Number(role))))
    .filter((player) => (q === '' ? true : `${player.name} ${player.dotaNick ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (orden === 'nombre' ? a.name.localeCompare(b.name, 'es') : b.mmr - a.mmr || a.name.localeCompare(b.name, 'es')));
  const playerRow = (player: DraftPlayer): string => `
    <tr>
      <td><b>${escape(player.name)}</b><small>${player.dotaNick ? `Dota: ${escape(player.dotaNick)}` : 'Sin ID de Dota'}</small></td>
      <td><span class="flag">${escape(player.region) || '—'}</span></td>
      <td class="r mmr">${player.mmr.toLocaleString('es-PE')}</td>
      <td>${medalBadge(medalForMmr(player.mmr, cuts))}</td>
      <td>${roles(player.roles)}</td>
    </tr>`;
  const roleSuffix = role === '' ? '' : `&rol=${role}`;
  const qSuffix = q === '' ? '' : `&q=${encodeURIComponent(q)}`;
  const freeTable = `
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Jugador</th><th>Región</th><th class="r">MMR</th><th>Medalla</th><th>Roles</th></tr></thead>
        <tbody>${filtered.length === 0 ? '<tr><td colspan="5" class="empty">No quedan jugadores libres con ese filtro.</td></tr>' : filtered.map(playerRow).join('')}</tbody>
      </table>
    </div>`;
  const teamsHtml = teams
    .map((team) => {
      const over = team.mmr > state.settings.mmrCap;
      const pct = Math.min(100, Math.round((team.mmr / state.settings.mmrCap) * 100));
      const rows = team.players
        .map(
          (player, index) => `
        <tr>
          <td>${index === 0 ? '<span class="captain">Capitán</span>' : ''}</td>
          <td><b>${escape(player.name)}</b><small>${escape(player.region) || '—'}</small></td>
          <td class="r mmr">${player.mmr.toLocaleString('es-PE')}</td>
          <td>${medalBadge(medalForMmr(player.mmr, cuts))}</td>
          <td>${roles(player.roles)}</td>
        </tr>`,
        )
        .join('');
      return `
      <article class="team-card${team.full ? '' : ' open'}">
        <header>
          <h2>${team.name}</h2>
          <span class="${over ? 'over' : ''}">${team.mmr.toLocaleString('es-PE')} / ${state.settings.mmrCap.toLocaleString('es-PE')}</span>
        </header>
        <div class="budget"><i class="${over ? 'over' : ''}" style="width:${pct}%"></i></div>
        <div class="tbl-wrap">
          <table>
            <thead><tr><th></th><th>Jugador</th><th class="r">MMR</th><th>Medalla</th><th>Roles</th></tr></thead>
            <tbody>${rows}${Array.from({ length: team.slotsLeft }, () => '<tr class="empty-row"><td></td><td colspan="4">Cupo libre</td></tr>').join('')}</tbody>
          </table>
        </div>
      </article>`;
    })
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(tournament.name)} · ${tab === 'equipos' ? 'Equipos' : 'Jugadores libres'}</title>
<meta name="description" content="Previa de ${escape(tournament.name)}: ${tab === 'equipos' ? 'equipos y sus integrantes' : 'jugadores libres para elegir'}.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${assetUrl('site.css')}">
<style>
  :root{--medal-bg:#15181c;--medal-line:rgba(255,255,255,.12)}
  body{background:var(--bg)}
  .wrap{width:min(1080px,100%);margin:0 auto;padding:0 16px}
  .head{padding:34px 0 22px;display:grid;gap:6px;border-bottom:1px solid var(--line)}
  .kicker{font:600 12px/1 var(--fl);letter-spacing:.32em;text-transform:uppercase;color:var(--gold)}
  h1{margin:4px 0 0;font:900 clamp(30px,5vw,52px)/1 var(--fd);letter-spacing:.04em;text-transform:uppercase;background:linear-gradient(180deg,#fff 20%,var(--gold-hi) 60%,var(--gold) 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
  .lede{margin:0;color:var(--fg);font:500 15px/1.4 var(--fl);letter-spacing:.04em}
  .tabs{display:flex;gap:4px;margin:18px 0 14px;border-bottom:1px solid var(--line)}
  .tab{padding:12px 18px;color:var(--muted);font:700 14px/1 var(--fl);letter-spacing:.14em;text-transform:uppercase;text-decoration:none}
  .tab[aria-selected="true"]{color:var(--gold-hi);box-shadow:inset 0 -2px 0 var(--gold)}
  .bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
  .chip{padding:7px 12px;border:1px solid var(--line);color:var(--muted);font:600 12px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;text-decoration:none}
  .chip[aria-pressed="true"]{border-color:var(--gold);color:var(--gold-hi);background:rgba(200,170,110,.1)}
  .search{background:var(--panel-2);border:1px solid var(--line);padding:9px 12px;color:var(--fg);font:500 14px/1 var(--fl);min-width:220px}
  .tbl-wrap{border:1px solid var(--line);background:var(--panel);overflow-x:auto}
  table{width:100%;border-collapse:collapse;min-width:620px}
  th{font:600 12px/1 var(--fl);letter-spacing:.16em;text-transform:uppercase;color:var(--muted);text-align:left;padding:12px;border-bottom:1px solid var(--line-2);background:#0b0c0f}
  th.r,td.r{text-align:right}
  td{padding:10px 12px;border-bottom:1px solid var(--line);font:500 14px/1.2 var(--fl);letter-spacing:.03em;vertical-align:middle}
  tr:last-child td{border-bottom:0}
  td b{font-weight:700;text-transform:uppercase;letter-spacing:.04em}
  td small{display:block;margin-top:2px;color:var(--muted);font-size:11.5px}
  .flag{display:inline-grid;place-items:center;min-width:32px;padding:4px 6px;border:1px solid var(--line);font:700 10px/1 var(--fl);letter-spacing:.12em}
  .mmr{font:800 16px/1 var(--fd);color:var(--gold-hi);font-variant-numeric:tabular-nums}
  .role{display:inline-block;padding:3px 6px;border:1px solid var(--line);font:700 10px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
  .role + .role{margin-left:3px}
  .medal{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border:1px solid var(--medal-line);font:700 11px/1 var(--fl);letter-spacing:.04em;color:var(--muted);white-space:nowrap}
  .medal img{display:block;width:18px;height:18px}
  .medal i{display:inline-flex;gap:2px}
  .medal i b{display:block;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.3}
  .medal i b.f{opacity:1}
  .medal.hi{border-color:rgba(200,170,110,.55);color:var(--gold-hi);background:rgba(200,170,110,.08)}
  .medal.top{background:var(--gold);border-color:var(--gold);color:#1b1408}
  .medal.top i b{opacity:.4}.medal.top i b.f{opacity:1}
  .medal.empty{border-style:dashed}
  .empty,td.empty{padding:22px;text-align:center;color:var(--muted);font:500 14px/1.4 var(--fl);letter-spacing:.06em}
  .team-card{border:1px solid var(--line);background:var(--panel);margin-bottom:16px}
  .team-card header{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line)}
  .team-card h2{margin:0;font:800 20px/1 var(--fd);letter-spacing:.06em;text-transform:uppercase}
  .team-card header span{font:700 14px/1 var(--fl);letter-spacing:.08em;color:var(--muted);font-variant-numeric:tabular-nums}
  .team-card header span.over{color:var(--dire);font-weight:800}
  .budget{height:4px;background:#0b0c0f}
  .budget i{display:block;height:100%;background:var(--radiant)}
  .budget i.over{background:var(--dire)}
  .captain{display:inline-block;padding:2px 7px;background:var(--gold);color:#1b1408;font:800 9px/1.4 var(--fl);letter-spacing:.1em;text-transform:uppercase}
  .empty-row td{color:var(--muted);border-bottom-style:dashed}
  .note{margin:14px 0 0;padding:12px 16px;border:1px solid var(--line-2);background:rgba(200,170,110,.06);color:var(--gold-hi);font:500 14px/1.5 var(--fl);letter-spacing:.03em}
  .foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin:18px 0 40px;color:var(--muted);font:600 11px/1.4 var(--fl);letter-spacing:.12em;text-transform:uppercase}
  @media(max-width:760px){table{min-width:0}.tbl-wrap table{font-size:13px}}
</style>
</head>
<body>
  <main class="wrap">
    <header class="head">
      <span class="kicker">Previa · ${escape(tournament.name)}</span>
      <h1>${tab === 'equipos' ? 'Equipos' : 'Jugadores libres'}</h1>
      <p class="lede">${tab === 'equipos' ? 'Así van quedando los equipos. Se actualiza cuando el organizador avanza la ruleta.' : 'Los que todavía no fueron elegidos ni son capitanes, para que vayas viendo a quién quieres.'}</p>
    </header>
    ${chips(tab)}
    ${
      tab === 'libres'
        ? `<div class="bar">
             ${['', '1', '2', '3', '4', '5'].map((position) => `<a class="chip" href="?ver=libres${position ? `&rol=${position}` : ''}" aria-pressed="${role === position}">${position === '' ? 'Todos' : position}</a>`).join('')}
             <a class="chip" href="?ver=libres&amp;orden=mmr${roleSuffix}${qSuffix}" aria-pressed="${orden !== 'nombre'}">MMR ↓</a>
             <a class="chip" href="?ver=libres&amp;orden=nombre${roleSuffix}${qSuffix}" aria-pressed="${orden === 'nombre'}">Nombre</a>
             <form method="get" style="display:flex;gap:8px;margin-left:auto">
               <input type="hidden" name="ver" value="libres">
               <input class="search" name="q" value="${escape(q)}" placeholder="Buscar jugador…" aria-label="Buscar jugador">
               <button class="chip" type="submit">Buscar</button>
             </form>
           </div>
           ${freeTable}`
        : teamsHtml
    }
    <p class="note">${tab === 'equipos' ? `Cada equipo tiene cinco jugadores (capitán + cuatro). El tope es ${state.settings.mmrCap.toLocaleString('es-PE')} MMR.` : 'Solo aparecen los jugadores libres: los capitanes y los ya elegidos no figuran.'}</p>
    <div class="foot"><span>Previa · ${escape(tournament.name)}</span><span>Válido hasta que empiecen los playoffs</span></div>
  </main>
</body>
</html>`;
}

export function freeRoutes({ repo }: { repo: Repository }) {
  const app = new Hono();

  const tournamentOf = (c: Context): Tournament | undefined => {
    const slug = c.req.param('slug');
    return slug ? repo.getTournamentBySlug(slug) : undefined;
  };

  /** True while the previa is worth publishing: the tournament has no playoff result yet. */
  const playoffsStarted = (tournament: Tournament): boolean =>
    repo.listMatches(tournament.id, 'semifinal').some((match) => match.winnerId !== null);

  app.get('/t/:slug/libres', (c) => {
    const tournament = tournamentOf(c);
    if (!tournament || tournament.format !== 'draft_league') return c.html(errorPage({ status: 404, detail: 'La previa de ese torneo no existe.' }), 404);
    const state = repo.getDraftState(tournament.id);
    if (!state || playoffsStarted(tournament)) return c.html(errorPage({ status: 404, detail: 'La previa ya terminó.' }), 404);
    const tab = c.req.query('ver') === 'equipos' ? 'equipos' : 'libres';
    const role = c.req.query('rol') ?? '';
    const q = (c.req.query('q') ?? '').slice(0, 60);
    c.header('Cache-Control', 'no-store');
    const orden = c.req.query('orden') === 'nombre' ? 'nombre' : 'mmr';
    return c.html(documentHtml(tournament, state, repo.listMedalCuts(), tab, role, q, orden));
  });

  return app;
}

