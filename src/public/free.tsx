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
  const fmt = (value: number): string => value.toLocaleString('es-PE');
  const playerRow = (player: DraftPlayer): string => `
    <tr>
      <td class="who"><b>${escape(player.name)}</b><small>${player.dotaNick ? `Dota: ${escape(player.dotaNick)}` : 'Sin ID de Dota'}</small></td>
      <td class="reg"><span class="flag">${escape(player.region) || '—'}</span></td>
      <td class="r mmr">${fmt(player.mmr)}</td>
      <td class="med">${medalBadge(medalForMmr(player.mmr, cuts))}</td>
      <td class="rol"><span class="roles">${roles(player.roles)}</span></td>
    </tr>`;
  const roleSuffix = role === '' ? '' : `&rol=${role}`;
  const ordenSuffix = orden === 'nombre' ? '&orden=nombre' : '';
  const qSuffix = q === '' ? '' : `&q=${encodeURIComponent(q)}`;
  const freeTable = `
    <div class="tbl-wrap">
      <table class="free">
        <colgroup><col><col class="c-reg"><col class="c-mmr"><col class="c-med"><col class="c-rol"></colgroup>
        <thead><tr><th>Jugador</th><th class="reg">Región</th><th class="r">MMR</th><th>Medalla</th><th>Roles</th></tr></thead>
        <tbody>${filtered.length === 0 ? '<tr><td colspan="5" class="empty">No quedan jugadores libres con ese filtro.</td></tr>' : filtered.map(playerRow).join('')}</tbody>
      </table>
    </div>`;
  const cap = state.settings.mmrCap;
  const teamsHtml = `<div class="teams">${teams
    .map((team) => {
      const over = team.mmr > cap;
      const pct = cap > 0 ? Math.min(100, Math.round((team.mmr / cap) * 100)) : 100;
      const left = cap - team.mmr;
      const rows = team.players
        .map((player) => {
          const isCaptain = player.id === team.captainId;
          return `
          <li class="pl${isCaptain ? ' cap' : ''}">
            <div class="who"><span class="nm"><b>${escape(player.name)}</b>${isCaptain ? '<span class="captain">Capitán</span>' : ''}</span><small>${escape(player.region) || '—'}</small></div>
            <div class="med">${medalBadge(medalForMmr(player.mmr, cuts))}</div>
            <div class="rol">${roles(player.roles)}</div>
            <div class="mmr">${fmt(player.mmr)}</div>
          </li>`;
        })
        .join('');
      // A team without a captain keeps that seat at the top instead of promoting its first pick.
      const noCaptain = team.captainId === null && team.slotsLeft > 0;
      const captainSlot = noCaptain ? '<li class="slot-free cap-missing">Capitán por definir</li>' : '';
      const slots = Array.from({ length: team.slotsLeft - (noCaptain ? 1 : 0) }, () => '<li class="slot-free">Cupo libre</li>').join('');
      return `
      <article class="team-card${team.full ? ' full' : ''}${over ? ' is-over' : ''}">
        <header>
          <h2>${escape(team.name)}</h2>
          <p class="sum"><b class="${over ? 'over' : ''}">${fmt(team.mmr)}</b><span>/ ${fmt(cap)}</span></p>
        </header>
        <div class="budget" role="img" aria-label="${pct}% del tope de MMR"><i class="${over ? 'over' : ''}" style="width:${pct}%"></i></div>
        <p class="meta"><span>${team.players.length}/${team.players.length + team.slotsLeft} jugadores</span><span class="${over ? 'over' : ''}">${over ? `Excede por ${fmt(-left)}` : `Quedan ${fmt(left)} MMR`}</span></p>
        <ul class="roster">${captainSlot}${rows}${slots}</ul>
      </article>`;
    })
    .join('')}</div>`;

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
  /* Scoped under body.previa: site.css centres every td and widens main.wrap for the other public pages. */
  :root{--medal-bg:#15181c;--medal-line:rgba(255,255,255,.12)}
  body.previa{background:var(--bg)}
  .previa main.wrap{width:min(1240px,100%);margin:0 auto;padding:0 16px}
  .previa .head{padding:34px 0 22px;display:grid;gap:6px;border-bottom:1px solid var(--line)}
  .previa .kicker{font:600 12px/1 var(--fl);letter-spacing:.32em;text-transform:uppercase;color:var(--gold)}
  .previa h1{margin:4px 0 0;font:900 clamp(30px,5vw,52px)/1 var(--fd);letter-spacing:.04em;text-transform:uppercase;background:linear-gradient(180deg,#fff 20%,var(--gold-hi) 60%,var(--gold) 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
  .previa .lede{margin:0;color:var(--fg);font:500 15px/1.4 var(--fl);letter-spacing:.04em}
  .previa .tabs{display:flex;justify-content:flex-start;gap:4px;margin:18px 0 16px;padding:0;border-bottom:1px solid var(--line)}
  .previa .tab{padding:12px 18px;color:var(--muted);font:700 14px/1 var(--fl);letter-spacing:.14em;text-transform:uppercase;text-decoration:none}
  .previa .tab[aria-selected="true"]{color:var(--gold-hi)}
  .previa .tab[aria-selected="true"]::after{left:0;right:0}
  .previa .bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
  .previa .chip{padding:7px 12px;border:1px solid var(--line);color:var(--muted);font:600 12px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;text-decoration:none;background:none}
  .previa .chip[aria-pressed="true"]{border-color:var(--gold);color:var(--gold-hi);background:rgba(200,170,110,.1)}
  .previa .bar .sep{width:1px;height:20px;background:var(--line);margin:0 4px}
  .previa .find{display:flex;gap:8px;margin-left:auto}
  .previa .search{background:var(--panel-2);border:1px solid var(--line);padding:9px 12px;color:var(--fg);font:500 14px/1 var(--fl);min-width:220px}
  .previa .tbl-wrap{border:1px solid var(--line);background:var(--panel);overflow-x:auto}
  .previa table{width:100%;border-collapse:collapse;min-width:0;table-layout:fixed}
  .previa col.c-reg{width:90px}.previa col.c-mmr{width:110px}.previa col.c-med{width:190px}.previa col.c-rol{width:170px}
  .previa th{font:600 12px/1 var(--fl);letter-spacing:.16em;text-transform:uppercase;color:var(--muted);text-align:left;padding:12px 16px;border-bottom:1px solid var(--line-2);background:#0b0c0f}
  .previa td{padding:10px 16px;text-align:left;border-bottom:1px solid var(--line);font:500 14px/1.2 var(--fl);letter-spacing:.03em;vertical-align:middle}
  .previa th.r,.previa td.r{text-align:right}
  .previa tr:last-child td{border-bottom:0}
  .previa tbody tr:hover td{background:rgba(255,255,255,.02)}
  .previa td b{font-weight:700;text-transform:uppercase;letter-spacing:.04em}
  .previa td small{display:block;margin-top:3px;color:var(--muted);font-size:11.5px}
  .previa .flag{display:inline-grid;place-items:center;min-width:32px;padding:4px 6px;border:1px solid var(--line);font:700 10px/1 var(--fl);letter-spacing:.12em}
  .previa .mmr{font:800 16px/1 var(--fd);color:var(--gold-hi);font-variant-numeric:tabular-nums}
  .previa .roles{display:inline-flex;flex-wrap:wrap;gap:3px}
  .previa .role{display:inline-block;padding:3px 6px;border:1px solid var(--line);font:700 10px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
  .previa .medal{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border:1px solid var(--medal-line);font:700 11px/1 var(--fl);letter-spacing:.04em;color:var(--muted);white-space:nowrap}
  .previa .medal img{display:block;width:18px;height:18px}
  .previa .medal i{display:inline-flex;gap:2px}
  .previa .medal i b{display:block;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.3}
  .previa .medal i b.f{opacity:1}
  .previa .medal.hi{border-color:rgba(200,170,110,.55);color:var(--gold-hi);background:rgba(200,170,110,.08)}
  .previa .medal.top{background:var(--gold);border-color:var(--gold);color:#1b1408}
  .previa .medal.top i b{opacity:.4}.previa .medal.top i b.f{opacity:1}
  .previa .medal.empty{border-style:dashed}
  .previa td.empty{padding:22px;text-align:center;color:var(--muted);font:500 14px/1.4 var(--fl);letter-spacing:.06em}
  /* Equipos: responsive grid of team cards. */
  .previa .teams{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:16px;align-items:start}
  .previa .team-card{border:1px solid var(--line);background:linear-gradient(180deg,var(--panel-2),var(--panel) 90px);min-width:0}
  .previa .team-card.full{border-color:var(--line-2)}
  .previa .team-card.is-over{border-color:rgba(210,69,47,.55)}
  .previa .team-card header{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:16px 16px 12px}
  .previa .team-card h2{margin:0;font:800 20px/1 var(--fd);letter-spacing:.06em;text-transform:uppercase;color:var(--fg);min-width:0;overflow-wrap:anywhere}
  .previa .sum{margin:0;display:flex;align-items:baseline;gap:5px;white-space:nowrap;font-variant-numeric:tabular-nums}
  .previa .sum b{font:800 20px/1 var(--fd);color:var(--gold-hi)}
  .previa .sum b.over{color:var(--dire)}
  .previa .sum span{font:600 13px/1 var(--fl);letter-spacing:.06em;color:var(--muted)}
  .previa .budget{height:4px;margin:0 16px;background:#0b0c0f;border-radius:2px;overflow:hidden}
  .previa .budget i{display:block;height:100%;background:var(--radiant)}
  .previa .budget i.over{background:var(--dire)}
  .previa .meta{display:flex;justify-content:space-between;gap:8px;margin:8px 16px 10px;font:600 11px/1 var(--fl);letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
  .previa .meta .over{color:var(--dire)}
  .previa .roster{list-style:none;margin:0;padding:0 8px 8px;display:grid;gap:2px}
  .previa .pl{display:grid;grid-template-columns:minmax(0,1fr) 128px 62px;grid-template-areas:"who med mmr" "who rol mmr";align-items:center;gap:4px 12px;padding:9px 8px;border-top:1px solid var(--line)}
  .previa .pl:first-child{border-top:0}
  .previa .pl.cap{background:linear-gradient(90deg,rgba(200,170,110,.09),transparent 70%);box-shadow:inset 2px 0 0 var(--gold)}
  .previa .pl .who{grid-area:who;min-width:0}
  .previa .pl .nm{display:flex;flex-wrap:wrap;align-items:center;gap:4px 7px}
  .previa .pl .nm b{font:700 14px/1.15 var(--fl);letter-spacing:.05em;text-transform:uppercase;overflow-wrap:anywhere;min-width:0}
  .previa .pl small{display:block;margin-top:3px;color:var(--muted);font:600 10.5px/1 var(--fl);letter-spacing:.14em;text-transform:uppercase}
  .previa .pl .med{grid-area:med;min-width:0}
  .previa .pl .rol{grid-area:rol;display:flex;flex-wrap:wrap;gap:3px}
  .previa .pl .mmr{grid-area:mmr;text-align:right;font-size:15px}
  .previa .captain{display:inline-block;padding:2px 6px;border:1px solid var(--gold);background:rgba(200,170,110,.14);color:var(--gold-hi);font:800 9px/1.3 var(--fl);letter-spacing:.12em;text-transform:uppercase;border-radius:2px}
  .previa .slot-free{display:flex;align-items:center;justify-content:center;min-height:44px;margin-top:4px;border:1px dashed rgba(255,255,255,.12);color:var(--muted);font:600 11px/1 var(--fl);letter-spacing:.2em;text-transform:uppercase;opacity:.75}
  .previa .slot-free.cap-missing{margin:0 0 4px;border-color:rgba(200,170,110,.35);color:var(--gold)}
  .previa .note{margin:16px 0 0;padding:12px 16px;border:1px solid var(--line-2);background:rgba(200,170,110,.06);color:var(--gold-hi);font:500 14px/1.5 var(--fl);letter-spacing:.03em}
  .previa .foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin:18px 0 40px;color:var(--muted);font:600 11px/1.4 var(--fl);letter-spacing:.12em;text-transform:uppercase}
  @media(max-width:760px){
    .previa .tabs{justify-content:stretch}
    .previa .tab{flex:1 1 0;text-align:center;padding:12px 4px;font-size:12px;letter-spacing:.1em}
    .previa .find{margin-left:0;width:100%}
    .previa .search{flex:1;min-width:0}
    /* Free players: each row becomes a two-line card so nothing is clipped. */
    .previa table.free thead,.previa table.free colgroup{display:none}
    .previa table.free,.previa table.free tbody{display:block}
    .previa table.free tr{display:grid;grid-template-columns:minmax(0,1fr) auto auto;grid-template-areas:"who reg mmr" "med rol rol";align-items:center;gap:8px 10px;padding:12px 14px;border-bottom:1px solid var(--line)}
    .previa table.free tr:last-child{border-bottom:0}
    .previa table.free td{display:block;padding:0;border:0}
    .previa table.free td.who{grid-area:who}.previa table.free td.mmr{grid-area:mmr}
    .previa table.free td.med{grid-area:med}.previa table.free td.rol{grid-area:rol;text-align:right}
    .previa table.free td.reg{grid-area:reg}
    .previa table.free td.empty{grid-column:1/-1}
  }
  @media(max-width:420px){
    .previa .pl{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"who mmr" "med rol"}
    .previa .pl .rol{justify-content:flex-end}
  }
</style>
</head>
<body class="previa">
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
             ${['', '1', '2', '3', '4', '5'].map((position) => `<a class="chip" href="?ver=libres${position ? `&amp;rol=${position}` : ''}${ordenSuffix}${qSuffix}" aria-pressed="${role === position}">${position === '' ? 'Todos' : position}</a>`).join('')}
             <a class="chip" href="?ver=libres&amp;orden=mmr${roleSuffix}${qSuffix}" aria-pressed="${orden !== 'nombre'}">MMR ↓</a>
             <a class="chip" href="?ver=libres&amp;orden=nombre${roleSuffix}${qSuffix}" aria-pressed="${orden === 'nombre'}">Nombre</a>
             <form class="find" method="get">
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

