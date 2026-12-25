/**
 * Friendly HTML pages for HTTP errors. They are self-contained (no stylesheet request) so they render even when the
 * asset pipeline or the session is the thing that failed, and they keep the project's dark/gold language.
 */
export interface ErrorPageOptions {
  status: 403 | 404 | 500;
  /** Admin pages link back to the panel; public pages to the site. */
  area?: 'public' | 'admin';
  /** Optional extra line, e.g. which tournament was missing. */
  detail?: string;
  /** Admin only: the secondary links after «Volver al panel» (default: «Ver torneos»). */
  links?: { href: string; label: string }[];
}

const COPY: Record<403 | 404 | 500, { kicker: string; title: string; message: string }> = {
  403: {
    kicker: 'Error 403',
    title: 'No puedes entrar aquí',
    message: 'El enlace es de otro administrador, la sesión ya no es válida o la solicitud vino de otro sitio. Vuelve a entrar y prueba de nuevo.',
  },
  404: {
    kicker: 'Error 404',
    title: 'Esta página no existe',
    message: 'Puede que el enlace haya cambiado, que el torneo se haya archivado o que la dirección esté mal escrita.',
  },
  500: {
    kicker: 'Error 500',
    title: 'Algo se rompió',
    message: 'El servidor no pudo completar la operación. Inténtalo de nuevo en un momento; si sigue pasando, avisa al organizador.',
  },
};

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function errorPage({ status, area = 'public', detail, links }: ErrorPageOptions): string {
  const copy = COPY[status];
  const admin = area === 'admin';
  if (admin) return adminErrorPage(status, detail, links ?? [{ href: '/admin/torneos', label: 'Ver torneos' }]);
  const home = admin ? '/admin' : '/';
  const homeLabel = admin ? 'Volver al panel' : 'Ir a la portada';
  const secondary = admin ? '/admin/torneos' : '/t';
  const secondaryLabel = admin ? 'Ver torneos' : 'Ver torneos';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title} · ${admin ? 'Torneos Admin' : 'Torneo de Dota 2'}</title>
<meta name="robots" content="noindex">
<style>
  :root{
    --bg:#07080a; --panel:#0f1114; --panel-2:#15181c; --line:rgba(255,255,255,.08); --line-2:rgba(200,170,110,.28);
    --fg:#e8e4dc; --muted:#8c8a86; --gold:#c8aa6e; --gold-hi:#f0dcaa;
    --fd:"Cinzel",Georgia,serif; --fl:"Barlow Condensed","Arial Narrow",sans-serif; --fb:"Barlow","Segoe UI",system-ui,sans-serif;
    color-scheme:dark;
  }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(120% 90% at 50% 0%,#141210 0%,var(--bg) 60%);color:var(--fg);font:15px/1.5 var(--fb)}
  .card{width:min(620px,100%);text-align:center;display:grid;gap:18px;justify-items:center}
  .kicker{font:600 12px/1 var(--fl);letter-spacing:.34em;text-transform:uppercase;color:var(--gold);display:inline-flex;align-items:center;gap:14px}
  .kicker::before,.kicker::after{content:"";width:36px;height:1px;background:linear-gradient(90deg,transparent,var(--gold))}
  .kicker::after{transform:scaleX(-1)}
  .status{font:900 clamp(64px,18vw,140px)/.85 var(--fd);letter-spacing:.04em;background:linear-gradient(180deg,#fff 15%,var(--gold-hi) 60%,var(--gold) 100%);-webkit-background-clip:text;background-clip:text;color:transparent;margin:0}
  h1{margin:0;font:800 clamp(22px,4vw,32px)/1.1 var(--fd);letter-spacing:.06em;text-transform:uppercase}
  p{margin:0;color:var(--muted);font:500 16px/1.5 var(--fl);letter-spacing:.04em;max-width:52ch}
  p.detail{color:var(--gold-hi);font-size:14px}
  .actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:4px}
  .btn{display:inline-flex;align-items:center;justify-content:center;padding:11px 22px;border:1px solid var(--line-2);color:var(--gold-hi);text-decoration:none;font:700 13px/1 var(--fl);letter-spacing:.16em;text-transform:uppercase}
  .btn.pri{background:var(--gold);border-color:var(--gold);color:#1b1408}
  .btn:hover{border-color:var(--gold)}
  .aegis{width:72px;height:86px;opacity:.85;filter:drop-shadow(0 0 16px rgba(240,220,170,.25))}
  footer{margin-top:10px;font:500 11px/1.6 var(--fl);letter-spacing:.18em;text-transform:uppercase;color:#6b6964}
</style>
</head>
<body>
  <main class="card">
    <svg class="aegis" viewBox="0 0 64 76" aria-hidden="true">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0dcaa"/><stop offset="1" stop-color="#8a6d3b"/></linearGradient></defs>
      <path d="M32 2 60 12v22c0 18-12 32-28 40C16 66 4 52 4 34V12Z" fill="none" stroke="url(#g)" stroke-width="3"/>
      <path d="M32 14 48 20v14c0 11-7 20-16 25-9-5-16-14-16-25V20Z" fill="url(#g)" opacity=".8"/>
    </svg>
    <span class="kicker">${copy.kicker}</span>
    <p class="status">${status}</p>
    <h1>${copy.title}</h1>
    <p>${copy.message}</p>
    ${detail ? `<p class="detail">${escape(detail)}</p>` : ''}
    <div class="actions">
      <a class="btn pri" href="${home}">${homeLabel}</a>
      <a class="btn" href="${secondary}">${secondaryLabel}</a>
      ${status === 404 ? '<a class="btn" href="/cuenta" target="_blank" rel="noopener">Mi cuenta</a>' : ''}
    </div>
    <footer>${admin ? 'Torneos Admin' : 'Resultados oficiales del torneo · Dota 2 es una marca de Valve Corporation'}</footer>
  </main>
</body>
</html>`;
}

const ADMIN_FONTS =
  'https://fonts.googleapis.com/css2?family=Saira+Condensed:wght@600;700;800&family=Figtree:wght@400;500;600;700&display=swap';

/**
 * The backoffice variant: the panel's own tokens (dark navy, Saira Condensed + Figtree, gold pill buttons),
 * so an error inside the admin does not look like the public site. Still one self-contained document.
 */
function adminErrorPage(status: 403 | 404 | 500, detail: string | undefined, links: { href: string; label: string }[]): string {
  const copy = COPY[status];
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title} · Torneos Admin</title>
<meta name="robots" content="noindex, nofollow">
<link rel="stylesheet" href="${ADMIN_FONTS}">
<style>
  :root{
    --bg:#0c0e18; --panel:#141726; --panel-2:#1b1f33; --line:#272c45; --fg:#eceef7; --muted:#8d93b0;
    --gold:#e6b65f; --gold-soft:rgba(230,182,95,.14);
    --fd:"Saira Condensed","Arial Narrow",sans-serif; --fb:"Figtree","Segoe UI",system-ui,sans-serif;
    color-scheme:dark;
  }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(900px 600px at 50% 30%,var(--gold-soft),transparent 70%),var(--bg);color:var(--fg);font:14px/1.5 var(--fb)}
  .card{width:min(560px,100%);display:grid;gap:14px;justify-items:start;padding:28px 30px 26px;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.6)}
  .brand{font:800 20px/1 var(--fd);letter-spacing:.04em;text-transform:uppercase}
  .brand em{font-style:normal;color:var(--gold)}
  .kicker{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:99px;border:1px solid color-mix(in srgb,var(--gold) 40%,transparent);background:var(--gold-soft);color:var(--gold);font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
  .status{margin:4px 0 0;font:800 96px/.85 var(--fd);color:var(--gold);letter-spacing:.02em}
  h1{margin:0;font:800 34px/1 var(--fd);text-transform:uppercase}
  p{margin:0;color:var(--muted);max-width:52ch}
  p.detail{color:var(--fg);padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel-2)}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px}
  .btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 18px;border-radius:99px;border:1px solid var(--line);color:var(--fg);text-decoration:none;font-weight:600;white-space:nowrap}
  .btn:hover{border-color:var(--gold);color:var(--gold)}
  .btn.pri{background:var(--gold);border-color:var(--gold);color:#1a1405}
  .btn.pri:hover{filter:brightness(1.07);color:#1a1405}
  .btn:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
</style>
</head>
<body>
  <main class="card">
    <div class="brand">Torneos <em>Admin</em></div>
    <span class="kicker">${copy.kicker}</span>
    <p class="status">${status}</p>
    <h1>${copy.title}</h1>
    <p>${copy.message}</p>
    ${detail ? `<p class="detail">${escape(detail)}</p>` : ''}
    <div class="actions">
      <a class="btn pri" href="/admin">Volver al panel</a>
      ${links.map((link) => `<a class="btn" href="${escape(link.href)}">${escape(link.label)}</a>`).join('')}
    </div>
  </main>
</body>
</html>`;
}
