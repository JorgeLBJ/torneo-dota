import type { Context } from 'hono';
import { Hono } from 'hono';
import { assetUrl } from '../assets.js';
import type { Repository, Tournament } from '../db/repository.js';
import { DRAFT_TEAM_SIZE, draftFreePlayers, draftTeams, type DraftPlayer, type DraftState, type DraftTeam } from '../domain/draft.js';
import { medalForMmr, positionShort, type Medal, type MedalCut } from '../domain/pool.js';
import { errorPage } from '../http-errors.js';

const rankIcon = (medal: keyof typeof RANKS): string => `/assets/ranks/rank-${RANKS[medal]}.png`;
const RANKS = { herald: 1, guardian: 2, crusader: 3, archon: 4, legend: 5, ancient: 6, divine: 7, immortal: 8 } as const;

/** Five dots, the first `star` filled: the star strip shared by the badge and the team cards. */
const starDots = (medal: Medal): string => Array.from({ length: 5 }, (_, index) => `<b class="${index < medal.star ? 'f' : ''}"></b>`).join('');

/** Medal badge for the free-players table: tier icon, its name and one dot per star. */
function medalBadge(medal: Medal | null): string {
  if (!medal) return '<span class="medal empty">Sin medalla</span>';
  return `<span class="medal${medal.medal === 'immortal' ? ' top' : ['herald', 'guardian', 'crusader'].includes(medal.medal) ? '' : ' hi'}">
    <img src="${rankIcon(medal.medal)}" alt="" width="18" height="18" loading="lazy">
    <span>${medal.label}</span>${medal.star > 0 ? `<i>${starDots(medal)}</i>` : ''}
  </span>`;
}

/** Medal column of a team card: the same tier icon, larger, with the star strip under it. */
function medalMark(medal: Medal | null): string {
  if (!medal) return '<span class="md none" aria-label="Sin medalla"></span>';
  return `<span class="md"><img src="${rankIcon(medal.medal)}" alt="Medalla ${medal.label}" width="34" height="34" loading="lazy">${
    medal.star > 0 ? `<i class="pips" aria-hidden="true">${starDots(medal)}</i>` : ''
  }</span>`;
}

const roles = (positions: number[]): string =>
  positions.length === 0 ? '<span class="muted">—</span>' : positions.map((p) => `<span class="role">${positionShort(p)}</span>`).join('');

const escape = (text: string | null): string =>
  (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `24 000`: thousands grouped with a narrow non-breaking space (U+202F) so a total never wraps. */
const fmt = (value: number): string => {
  const digits = String(Math.abs(Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  return value < 0 ? `-${digits}` : digits;
};

const teamAnchor = (team: DraftTeam): string => `team-${team.name.replace(/^Team\s+/i, '').toLowerCase()}`;

const tabs = (tab: 'libres' | 'equipos', freeCount: number): string => `
  <nav class="pv-tabs" aria-label="Secciones de la previa">
    <a href="?ver=equipos"${tab === 'equipos' ? ' aria-current="page"' : ''}>Equipos</a>
    <a href="?ver=libres"${tab === 'libres' ? ' aria-current="page"' : ''}>Jugadores libres <span class="n">${freeCount}</span></a>
  </nav>`;

/** «Team E pasa el tope» / «Team C y Team E pasan el tope». */
function overAlert(over: DraftTeam[]): string {
  if (over.length === 0) return '';
  const names = over.map((team) => escape(team.name));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  return `<span class="alert">${list} ${over.length === 1 ? 'pasa' : 'pasan'} el tope</span>`;
}

function teamCard(team: DraftTeam, cap: number, cuts: MedalCut[]): string {
  const over = team.mmr > cap;
  const left = cap - team.mmr;
  const pct = cap > 0 ? Math.min(100, (team.mmr / cap) * 100) : 100;
  const size = team.players.length + team.slotsLeft;
  const rows = team.players
    .map((player) => {
      const isCaptain = player.id === team.captainId;
      const medal = medalForMmr(player.mmr, cuts);
      const tags = player.roles.map((p) => `<span class="tg">${positionShort(p)}</span>`).join('');
      return `
        <li class="tp${isCaptain ? ' cap' : ''}">${medalMark(medal)}
          <div class="who"><div class="nm"><span class="name">${escape(player.name)}</span>${isCaptain ? '<span class="captain">Capitán</span>' : ''}${player.region ? `<span class="reg">${escape(player.region)}</span>` : ''}</div>
            <div class="meta"><span class="ml">${medal ? medal.label : 'Sin medalla'}</span>${tags}</div></div>
          <span class="mmr">${fmt(player.mmr)}</span>
        </li>`;
    })
    .join('');
  // A team without a captain keeps that seat at the top instead of promoting its first pick.
  const noCaptain = team.captainId === null && team.slotsLeft > 0;
  const captainSlot = noCaptain ? '<li class="tp free cap-missing">Capitán por definir</li>' : '';
  const freeSlot = left > 0 ? `<li class="tp free">Cupo libre · hasta <b>${fmt(left)}</b></li>` : '<li class="tp free">Cupo libre</li>';
  const slots = Array.from({ length: team.slotsLeft - (noCaptain ? 1 : 0) }, () => freeSlot).join('');
  const id = teamAnchor(team);
  return `
    <article class="tc${team.full ? ' full' : ''}${over ? ' over' : ''}" id="${id}" aria-labelledby="${id}-h">
      <header>
        <h2 id="${id}-h">${escape(team.name)}</h2>
        <div class="tot"><b>${fmt(team.mmr)}</b>/ ${fmt(cap)}</div>
        <span class="bar" role="img" aria-label="${fmt(team.mmr)} de ${fmt(cap)} MMR"><i style="width:${pct.toFixed(1)}%"></i></span>
        <div class="sub"><span>${team.players.length}/${size} jugadores</span>${over ? `<span class="ov">Excede por ${fmt(-left)}</span>` : `<span>Quedan ${fmt(left)}</span>`}</div>
      </header>
      <ol>${captainSlot}${rows}${slots}</ol>
    </article>`;
}

function documentHtml(tournament: Tournament, state: DraftState, cuts: MedalCut[], tab: 'libres' | 'equipos', role: string, q: string, orden: string): string {
  const free = draftFreePlayers(state);
  const teams = draftTeams(state);
  const cap = state.settings.mmrCap;
  const overTeams = teams.filter((team) => team.mmr > cap);
  const filtered = free
    .filter((player) => (role === '' ? true : player.roles.includes(Number(role))))
    .filter((player) => (q === '' ? true : `${player.name} ${player.dotaNick ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (orden === 'nombre' ? a.name.localeCompare(b.name, 'es') : b.mmr - a.mmr || a.name.localeCompare(b.name, 'es')));
  const playerRow = (player: DraftPlayer): string => `
    <tr>
      <td class="who"><b>${escape(player.name)}</b><small>${player.dotaNick ? `Dota: ${escape(player.dotaNick)}` : 'Sin ID de Dota'}</small></td>
      <td class="reg"><span class="flag">${escape(player.region) || '—'}</span></td>
      <td class="r mmr">${fmt(player.mmr)}</td>
      <td class="med">${medalBadge(medalForMmr(player.mmr, cuts))}</td>
      <td class="rol"><span class="roles">${roles(player.roles)}</span></td>
    </tr>`;
  const roleSuffix = role === '' ? '' : `&amp;rol=${encodeURIComponent(role)}`;
  const ordenSuffix = orden === 'nombre' ? '&amp;orden=nombre' : '';
  const qSuffix = q === '' ? '' : `&amp;q=${encodeURIComponent(q)}`;
  const freeView = `
    <div class="fbar">
      ${['', '1', '2', '3', '4', '5'].map((position) => `<a class="fchip" href="?ver=libres${position ? `&amp;rol=${position}` : ''}${ordenSuffix}${qSuffix}" aria-pressed="${role === position}">${position === '' ? 'Todos' : position}</a>`).join('')}
      <span class="sep" aria-hidden="true"></span>
      <a class="fchip" href="?ver=libres&amp;orden=mmr${roleSuffix}${qSuffix}" aria-pressed="${orden !== 'nombre'}">MMR ↓</a>
      <a class="fchip" href="?ver=libres&amp;orden=nombre${roleSuffix}${qSuffix}" aria-pressed="${orden === 'nombre'}">Nombre</a>
      <form class="find" method="get">
        <input type="hidden" name="ver" value="libres">${role === '' ? '' : `<input type="hidden" name="rol" value="${escape(role)}">`}${orden === 'nombre' ? '<input type="hidden" name="orden" value="nombre">' : ''}
        <input class="search" name="q" value="${escape(q)}" placeholder="Buscar jugador…" aria-label="Buscar jugador">
        <button class="fchip" type="submit">Buscar</button>
      </form>
    </div>
    <div class="tbl-wrap">
      <table class="free">
        <colgroup><col><col class="c-reg"><col class="c-mmr"><col class="c-med"><col class="c-rol"></colgroup>
        <thead><tr><th>Jugador</th><th class="reg">Región</th><th class="r">MMR</th><th>Medalla</th><th>Roles</th></tr></thead>
        <tbody>${filtered.length === 0 ? '<tr><td colspan="5" class="empty">No quedan jugadores libres con ese filtro.</td></tr>' : filtered.map(playerRow).join('')}</tbody>
      </table>
    </div>`;
  const teamsView = `
    <nav class="pv-jump" aria-label="Ir a un equipo">${teams
      .map((team) => `<a href="#${teamAnchor(team)}"${team.mmr > cap ? ' class="over"' : ''}>${escape(team.name)}<b>${fmt(team.mmr)}</b></a>`)
      .join('')}</nav>
    <section class="pv-grid" aria-label="Equipos">${teams.map((team) => teamCard(team, cap, cuts)).join('')}</section>`;
  const open = state.settings.status === 'open';
  const picksTotal = state.settings.teams * (DRAFT_TEAM_SIZE - 1);
  const title = tab === 'equipos' ? 'Equipos' : 'Jugadores libres';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${escape(tournament.name)}</title>
<meta name="description" content="Previa de ${escape(tournament.name)}: ${tab === 'equipos' ? 'equipos y sus integrantes' : 'jugadores libres para elegir'}.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${assetUrl('site.css')}">
<style>
  /* Scoped under body.previa with pv-* names: site.css styles .live, .kicker, .tab, .pl, .tag, h1, td and footer for the other public pages. */
  body.previa{background:radial-gradient(1200px 500px at 50% -120px,rgba(200,170,110,.12),transparent 70%),var(--bg)}
  .previa .num,.previa .mmr,.previa .tot,.previa .pv-jump b{font-variant-numeric:tabular-nums}
  .previa main.pv{width:min(1080px,100%);margin:0 auto;padding:30px 16px 70px}
  .previa .pv-hero{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;padding-bottom:22px;border-bottom:1px solid var(--line)}
  .previa .pv-kicker{display:flex;align-items:center;gap:14px;font:700 13px/1 var(--fl);letter-spacing:.38em;text-transform:uppercase;color:var(--gold)}
  .previa .pv-kicker::before,.previa .pv-kicker::after{content:"";width:44px;height:1px;background:var(--line-2)}
  .previa h1{margin:12px 0 6px;font:900 64px/1 var(--fd);letter-spacing:.02em;text-transform:none;background:none;color:var(--gold-hi);-webkit-text-fill-color:currentColor;text-shadow:0 2px 30px rgba(0,0,0,.4)}
  .previa .pv-hero p{margin:0;color:var(--fg);opacity:.9}
  .previa .pv-live{display:grid;gap:4px;justify-items:end;font:600 14px/1.2 var(--fl);letter-spacing:.12em;text-transform:uppercase;color:var(--muted);white-space:nowrap}
  .previa .pv-live b{display:inline-flex;align-items:center;gap:8px;color:var(--fg);font-size:16px}
  .previa .pv-live b::before{content:"";width:9px;height:9px;border-radius:50%;background:var(--crimson);box-shadow:0 0 0 0 var(--crimson);animation:pv-pulse 1.8s infinite}
  .previa .pv-live.closed b::before{background:var(--gold);animation:none}
  @keyframes pv-pulse{70%{box-shadow:0 0 0 9px rgba(194,60,42,0)}100%{box-shadow:0 0 0 0 rgba(194,60,42,0)}}
  .previa .pv-tabs{position:sticky;top:0;z-index:5;display:flex;gap:6px;margin:0 0 22px;border-bottom:1px solid var(--line);background:rgba(7,8,10,.82);backdrop-filter:blur(10px)}
  .previa .pv-tabs a{position:relative;padding:16px 18px 14px;font:700 15px/1 var(--fl);letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none;display:flex;gap:10px;align-items:center}
  .previa .pv-tabs a:hover{color:var(--fg)}
  .previa .pv-tabs a[aria-current="page"]{color:var(--gold-hi)}
  .previa .pv-tabs a[aria-current="page"]::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;background:linear-gradient(90deg,transparent,var(--gold),transparent)}
  .previa .pv-tabs .n{font-size:12px;letter-spacing:.06em;border:1px solid var(--line-2);padding:3px 6px;color:var(--gold);font-variant-numeric:tabular-nums}
  .previa .pv-rules{display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center;margin-bottom:22px;font:600 14px/1.3 var(--fl);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
  .previa .pv-rules b{color:var(--gold-hi);font-weight:700}
  .previa .pv-rules .alert{color:var(--fg);display:inline-flex;gap:8px;align-items:center}
  .previa .pv-rules .alert::before{content:"";width:10px;height:10px;background:var(--dire);transform:rotate(45deg)}
  .previa .pv-jump{display:none}
  /* Equipos: three team cards per row on desktop. */
  .previa .pv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:26px 22px;align-items:start}
  .previa .tc{background:linear-gradient(180deg,var(--panel-2),var(--panel) 120px);border:1px solid var(--line);display:flex;flex-direction:column;min-width:0;scroll-margin-top:64px}
  .previa .tc.over{border-color:rgba(210,69,47,.6)}
  .previa .tc header{padding:16px 16px 12px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:end;border-bottom:1px solid var(--line-2)}
  .previa .tc h2{margin:0;font:700 24px/1 var(--fd);color:var(--gold-hi);letter-spacing:.04em;overflow-wrap:anywhere}
  .previa .tc .tot{text-align:right;font:700 13px/1 var(--fl);letter-spacing:.06em;color:var(--muted);white-space:nowrap}
  .previa .tc .tot b{font:700 24px/1 var(--fd);color:var(--fg);letter-spacing:0;margin-right:3px}
  .previa .tc.over .tot b{color:var(--dire)}
  .previa .tc .bar{grid-column:1/-1;height:4px;background:var(--line);position:relative}
  .previa .tc .bar i{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,var(--gold),var(--gold-hi))}
  .previa .tc.over .bar i{background:var(--dire)}
  .previa .tc .sub{grid-column:1/-1;display:flex;justify-content:space-between;gap:8px;font:700 12px/1 var(--fl);letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
  .previa .tc .sub .ov{color:var(--fg);display:inline-flex;gap:6px;align-items:center}
  .previa .tc .sub .ov::before{content:"";width:8px;height:8px;background:var(--dire);transform:rotate(45deg)}
  .previa .tc ol{list-style:none;margin:0;padding:6px 8px 10px;display:grid;gap:2px}
  .previa .tp{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:12px;align-items:center;padding:7px 8px;border-bottom:1px solid var(--line)}
  .previa .tp:last-child{border-bottom:0}
  .previa .tp.cap{background:linear-gradient(90deg,rgba(200,170,110,.1),transparent);box-shadow:inset 2px 0 0 var(--gold)}
  .previa .tp .md{display:grid;justify-items:center;gap:3px;color:var(--gold)}
  .previa .tp .md img{display:block;width:34px;height:34px}
  .previa .tp .md.none{width:34px;height:34px;border:1px dashed var(--line-2);border-radius:50%}
  .previa .pips{display:inline-flex;gap:2px}
  .previa .pips b{display:block;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.25}
  .previa .pips b.f{opacity:1}
  .previa .tp .who{min-width:0;overflow:hidden}
  .previa .tp .nm{display:flex;gap:8px;align-items:center;font:700 17px/1.1 var(--fl);letter-spacing:.04em;text-transform:uppercase}
  .previa .tp .name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .previa .tp .reg{flex:none;font:600 11px/1 var(--fl);letter-spacing:.12em;color:var(--muted)}
  .previa .captain{flex:none;font:700 10px/1 var(--fl);letter-spacing:.18em;color:var(--bg);background:var(--gold);padding:3px 6px;text-transform:uppercase}
  .previa .tp .meta{display:flex;gap:6px;align-items:center;margin-top:4px;font:600 12px/1 var(--fl);letter-spacing:.08em;color:var(--muted);text-transform:uppercase;white-space:nowrap}
  .previa .tp .ml{color:var(--fg)}
  .previa .tp .tg{border:1px solid var(--line);padding:2px 4px;font-size:10.5px;letter-spacing:.1em;color:var(--muted)}
  .previa .tp .mmr{font:700 20px/1 var(--fd);color:var(--gold-hi)}
  .previa .tp.free{display:block;border:1px dashed var(--line-2);text-align:center;font:700 12px/1 var(--fl);letter-spacing:.26em;text-transform:uppercase;color:var(--muted);padding:13px 8px;margin-top:4px}
  .previa .tp.free b{color:var(--gold)}
  .previa .tp.free.cap-missing{margin:0 0 4px;color:var(--gold)}
  /* Jugadores libres: filters and table. */
  .previa .fbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
  .previa .fchip{padding:7px 12px;border:1px solid var(--line);color:var(--muted);font:600 12px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;text-decoration:none;background:none;cursor:pointer}
  .previa .fchip[aria-pressed="true"]{border-color:var(--gold);color:var(--gold-hi);background:rgba(200,170,110,.1)}
  .previa .fbar .sep{width:1px;height:20px;background:var(--line);margin:0 4px}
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
  .previa td.mmr{font:700 17px/1 var(--fd);color:var(--gold-hi)}
  .previa .roles{display:inline-flex;flex-wrap:wrap;gap:3px}
  .previa .role{display:inline-block;padding:3px 6px;border:1px solid var(--line);font:700 10px/1 var(--fl);letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
  .previa .medal{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border:1px solid rgba(255,255,255,.12);font:700 11px/1 var(--fl);letter-spacing:.04em;color:var(--muted);white-space:nowrap}
  .previa .medal img{display:block;width:18px;height:18px}
  .previa .medal i{display:inline-flex;gap:2px}
  .previa .medal i b{display:block;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.3}
  .previa .medal i b.f{opacity:1}
  .previa .medal.hi{border-color:rgba(200,170,110,.55);color:var(--gold-hi);background:rgba(200,170,110,.08)}
  .previa .medal.top{background:var(--gold);border-color:var(--gold);color:#1b1408}
  .previa .medal.empty{border-style:dashed}
  .previa td.empty{padding:22px;text-align:center;color:var(--muted);font:500 14px/1.4 var(--fl);letter-spacing:.06em}
  .previa .pv-note{margin:26px 0 0;padding:14px 16px;border:1px solid var(--line-2);background:linear-gradient(90deg,rgba(200,170,110,.08),transparent);font-size:14px}
  .previa footer.pv-foot{display:flex;justify-content:space-between;gap:12px;margin-top:22px;padding:0;border:0;text-align:left;font:700 12px/1.4 var(--fl);letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
  @media(max-width:760px){
    .previa main.pv{padding:18px 14px 50px}
    .previa .pv-hero{flex-direction:column;align-items:flex-start;padding-bottom:14px}
    .previa h1{font-size:40px;margin:8px 0 4px}
    .previa .pv-hero p{font-size:14px}
    .previa .pv-live{justify-items:start}
    .previa .pv-kicker{letter-spacing:.28em;font-size:11px}
    .previa .pv-kicker::before,.previa .pv-kicker::after{width:22px}
    .previa .pv-tabs{margin:0 -14px 14px;padding:0 6px}
    .previa .pv-tabs a{padding:14px 10px 12px;font-size:13px;letter-spacing:.14em}
    .previa .pv-rules{font-size:12px;margin-bottom:12px;gap:4px 14px}
    .previa .pv-jump{display:flex;gap:8px;overflow-x:auto;margin:0 -14px 16px;padding:0 14px 4px;scrollbar-width:none}
    .previa .pv-jump::-webkit-scrollbar{display:none}
    .previa .pv-jump a{flex:none;display:grid;gap:3px;min-width:92px;padding:8px 10px;border:1px solid var(--line);background:var(--panel);text-decoration:none;color:var(--fg);font:700 12px/1 var(--fl);letter-spacing:.12em;text-transform:uppercase}
    .previa .pv-jump a b{font:700 16px/1 var(--fd);color:var(--gold-hi);letter-spacing:0}
    .previa .pv-jump a.over{border-color:rgba(210,69,47,.6)}
    .previa .pv-jump a.over b{color:var(--dire)}
    .previa .pv-grid{grid-template-columns:1fr;gap:16px}
    .previa footer.pv-foot{flex-direction:column}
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
  @media(prefers-reduced-motion:reduce){.previa *,.previa *::before,.previa *::after{animation:none!important}}
</style>
</head>
<body class="previa">
  <main class="pv">
    <header class="pv-hero">
      <div>
        <div class="pv-kicker">Previa · ${escape(tournament.name)}</div>
        <h1>${title}</h1>
        <p>${tab === 'equipos' ? 'Así van quedando los equipos. Se actualiza cada vez que el organizador cierra una elección.' : 'Los que todavía no fueron elegidos ni son capitanes, para que vayas viendo a quién quieres.'}</p>
      </div>
      <div class="pv-live${open ? '' : ' closed'}" role="status"><b>${open ? 'En vivo' : 'Previa cerrada'}</b><span>${state.picks.length} de ${picksTotal} elecciones</span></div>
    </header>
    ${tabs(tab, free.length)}
    <div class="pv-rules"><span>Tope <b>${fmt(cap)}</b> MMR por equipo</span><span>${DRAFT_TEAM_SIZE} jugadores · capitán + ${DRAFT_TEAM_SIZE - 1}</span>${overAlert(overTeams)}</div>
    ${tab === 'libres' ? freeView : teamsView}
    <p class="pv-note">${tab === 'equipos' ? 'Cada equipo tiene cinco jugadores: el capitán y cuatro elegidos en la ruleta. Pasarse del tope está permitido con la confirmación del organizador y queda marcado en rojo.' : 'Solo aparecen los jugadores libres: los capitanes y los ya elegidos no figuran.'}</p>
    <footer class="pv-foot"><span>Previa · ${escape(tournament.name)}</span><span>Disponible hasta que empiecen los playoffs</span></footer>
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

